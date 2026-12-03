//! Phishing, malware and Study-focus protection: list downloads and the check before each page loads.

use super::*;

// ---------- phishing, malware and focus protection ----------

pub(crate) fn blocked_page(url: &Url, kind: &str) -> Option<Url> {
    Url::parse_with_params(
        &format!("{LOCAL_ORIGIN}/blocked.html"),
        &[("url", url.as_str()), ("kind", kind)],
    )
    .ok()
}

/// Why this navigation should be stopped, if at all: "phishing", "malware" or "focus".
pub(crate) fn block_reason(app: &AppHandle, tab: Option<u32>, url: &Url) -> Option<&'static str> {
    if url.scheme() != "http" && url.scheme() != "https" {
        return None;
    }
    let host = url.host_str()?;
    // locked by the gate: no "open anyway" for these
    if gate::blocks_site(app, host) {
        return Some("gate");
    }
    let st = app.state::<AppState>();
    if st.allowed.lock().unwrap().contains(host) {
        return None;
    }
    if let Some(kind) = protection::lookup(&st.blocklist.read().unwrap(), host) {
        return Some(kind);
    }
    let in_study = tab.is_some_and(|id| {
        st.browser
            .lock()
            .unwrap()
            .tabs
            .iter()
            .any(|t| t.id == id && parent_of(&t.workspace) == "study")
    });
    if in_study {
        let p = prefs(app);
        if p.focus_block && is_distraction(host, &p.distractions) {
            return Some("focus");
        }
    }
    None
}

pub(crate) fn apply_lists(
    app: &AppHandle,
    lists: &[(&'static str, String)],
    updated: u64,
    status: &str,
) {
    let map = protection::build(lists);
    let st = app.state::<AppState>();
    let n = map.len();
    *st.blocklist.write().unwrap() = map;
    *st.protection.lock().unwrap() = Protection {
        domains: n,
        updated,
        status: status.into(),
    };
    println!("[protection] {n} domains loaded ({status})");
}

pub(crate) fn fetch_text(url: &str) -> Result<String, String> {
    ureq::get(url)
        .timeout(Duration::from_secs(30))
        .call()
        .map_err(|e| e.to_string())?
        .into_string()
        .map_err(|e| e.to_string())
}

/// Loads cached lists right away, then refreshes them from the internet twice a day.
pub(crate) fn protection_loop(app: AppHandle) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let _ = fs::create_dir_all(&dir);
    let cache = |kind: &str| dir.join(format!("blocklist-{kind}.txt"));

    let mut cached = Vec::new();
    let mut oldest: Option<SystemTime> = None;
    for (kind, _) in protection::SOURCES {
        if let Ok(text) = fs::read_to_string(cache(*kind)) {
            if let Ok(m) = fs::metadata(cache(*kind)).and_then(|m| m.modified()) {
                oldest = Some(oldest.map_or(m, |o| o.min(m)));
            }
            cached.push((*kind, text));
        }
    }
    if !cached.is_empty() {
        let ts = oldest
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        apply_lists(&app, &cached, ts, "cached");
    }

    loop {
        let stale = oldest.map_or(true, |t| t.elapsed().map_or(true, |e| e > LIST_MAX_AGE))
            || cached.len() < protection::SOURCES.len();
        if stale {
            let mut fresh = Vec::new();
            for (kind, mirrors) in protection::SOURCES {
                let text = mirrors.iter().find_map(|m| match fetch_text(m) {
                    Ok(t) if t.lines().count() > 10 => Some(t),
                    Ok(_) => None,
                    Err(e) => {
                        println!("[protection] {m}: {e}");
                        None
                    }
                });
                match text {
                    Some(t) => {
                        let _ = fs::write(cache(*kind), &t);
                        fresh.push((*kind, t));
                    }
                    None => {
                        if let Some(c) = cached.iter().find(|(k, _)| k == kind) {
                            fresh.push(c.clone());
                        }
                    }
                }
            }
            if !fresh.is_empty() {
                let complete = fresh.len() == protection::SOURCES.len();
                apply_lists(
                    &app,
                    &fresh,
                    now_ms(),
                    if complete {
                        "up to date"
                    } else {
                        "partly updated"
                    },
                );
                cached = fresh;
                oldest = Some(SystemTime::now());
            } else {
                app.state::<AppState>().protection.lock().unwrap().status =
                    "couldn't download lists".into();
            }
        }
        std::thread::sleep(Duration::from_secs(3600));
    }
}

// ---------- downloads ----------

/// Marks a finished download as coming from the internet, as Safari and Edge do. On the Mac
/// that's the quarantine flag: macOS then checks a downloaded app's signature and asks before
/// opening it for the first time. On Windows it's the Mark of the Web: SmartScreen and Office's
/// Protected View check the file before it runs or opens.
pub(crate) fn mark_from_internet(path: &std::path::Path, url: &str) {
    #[cfg(target_os = "macos")]
    {
        let _ = url;
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let value = format!("0081;{secs:08x};Ascent;");
        match std::process::Command::new("/usr/bin/xattr")
            .args(["-w", "com.apple.quarantine", &value])
            .arg(path)
            .status()
        {
            Ok(s) if s.success() => {}
            other => println!("[download] couldn't mark {path:?} as downloaded: {other:?}"),
        }
    }
    #[cfg(windows)]
    {
        // Zone 3 = Internet. Written as an alternate stream on the file, like browsers do.
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        let host_url = if url.starts_with("http://") || url.starts_with("https://") {
            format!("HostUrl={url}\r\n")
        } else {
            String::new()
        };
        let body = format!("[ZoneTransfer]\r\nZoneId=3\r\n{host_url}");
        if let Err(e) = fs::write(&stream, body) {
            println!("[download] couldn't mark {path:?} as downloaded: {e}");
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (path, url);
    }
}
