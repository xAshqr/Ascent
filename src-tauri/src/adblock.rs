//! Ad blocking: requests to known ad and tracking servers are answered with an empty 403 before
//! they leave the computer, so ads don't load (and don't use memory, data or battery).
//!
//! List: Peter Lowe's ad and tracking server list (pgl.yoyo.org), about 3,500 domains, kept
//! small on purpose so it rarely breaks a site. Downloaded once a day and cached.
//!
//! Windows only for now: WebView2 lets Ascent see every request a page makes. On the Mac,
//! WKWebView needs a compiled content-rule list instead, which can't be built and tested
//! on GitHub's Linux and Windows checks, so it waits until it can be tried on the Mac itself.

use super::*;

const SOURCES: &[&str] = &[
    "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0&mimetype=plaintext",
];
const MAX_AGE: Duration = Duration::from_secs(24 * 3600);

/// The ad domains (None until a list has loaded).
static ADS: RwLock<Option<HashSet<String>>> = RwLock::new(None);

/// Is this host, or a parent domain of it, an ad or tracking server?
pub(crate) fn is_ad_host(set: &HashSet<String>, host: &str) -> bool {
    let host = host.trim_end_matches('.').to_lowercase();
    let mut rest = host.as_str();
    loop {
        if set.contains(rest) {
            return true;
        }
        match rest.split_once('.') {
            Some((_, parent)) if parent.contains('.') => rest = parent,
            _ => return false,
        }
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
/// Should a request to this address be blocked? Pages that are themselves on an ad domain
/// (someone opened it on purpose) aren't touched: only what pages load from them.
pub(crate) fn blocks(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else {
        return false;
    };
    if u.scheme() != "http" && u.scheme() != "https" {
        return false;
    }
    let Some(host) = u.host_str() else {
        return false;
    };
    ADS.read()
        .ok()
        .and_then(|g| g.as_ref().map(|s| is_ad_host(s, host)))
        .unwrap_or(false)
}

fn load(text: &str) -> usize {
    let set: HashSet<String> = protection::parse_list(text).collect();
    let n = set.len();
    if let Ok(mut g) = ADS.write() {
        *g = Some(set);
    }
    n
}

/// Loads the cached list right away, then refreshes it from the internet once a day.
pub(crate) fn ads_loop(app: AppHandle) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let cache = dir.join("blocklist-ads.txt");
    let mut age = fs::metadata(&cache)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok());
    if let Ok(text) = fs::read_to_string(&cache) {
        println!("[ads] {} domains loaded (cached)", load(&text));
    }
    loop {
        if age.is_none_or(|a| a > MAX_AGE) {
            let fresh = SOURCES.iter().find_map(|u| match fetch_text(u) {
                Ok(t) if t.lines().count() > 100 => Some(t),
                Ok(_) => None,
                Err(e) => {
                    println!("[ads] {u}: {e}");
                    None
                }
            });
            if let Some(t) = fresh {
                let _ = fs::create_dir_all(&dir);
                let _ = fs::write(&cache, &t);
                println!("[ads] {} domains loaded", load(&t));
                age = Some(Duration::ZERO);
            }
        }
        std::thread::sleep(Duration::from_secs(3600));
        age = age.map(|a| a + Duration::from_secs(3600));
    }
}

/// Starts blocking ad requests in a tab. Does nothing outside Windows.
#[cfg(not(windows))]
pub(crate) fn hook(_app: &AppHandle, _wv: &tauri::Webview) {}

#[cfg(windows)]
pub(crate) fn hook(app: &AppHandle, wv: &tauri::Webview) {
    use webview2_com::{
        take_pwstr, Microsoft::Web::WebView2::Win32::*, WebResourceRequestedEventHandler,
    };
    use windows::core::{w, PWSTR};

    if !prefs(app).ad_block {
        return;
    }
    let _ = wv.with_webview(move |pw| unsafe {
        let Ok(core) = pw.controller().CoreWebView2() else {
            return;
        };
        let env = pw.environment();
        if core
            .AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)
            .is_err()
        {
            return;
        }
        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut ctx = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
            args.ResourceContext(&mut ctx)?;
            // the page itself loads as usual; only what it pulls in is checked
            if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT {
                return Ok(());
            }
            let request = args.Request()?;
            let mut uri = PWSTR::null();
            request.Uri(&mut uri)?;
            if blocks(&take_pwstr(uri)) {
                let response = env.CreateWebResourceResponse(
                    None::<&windows::Win32::System::Com::IStream>,
                    403,
                    w!("Blocked by Ascent"),
                    w!(""),
                )?;
                args.SetResponse(&response)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_WebResourceRequested(&handler, &mut token);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ad_hosts_and_their_subdomains() {
        let set: HashSet<String> =
            protection::parse_list("doubleclick.net\nads.example.com\n").collect();
        assert!(is_ad_host(&set, "doubleclick.net"));
        assert!(is_ad_host(&set, "stats.g.doubleclick.net"));
        assert!(is_ad_host(&set, "ADS.example.com."));
        assert!(!is_ad_host(&set, "example.com"));
        assert!(!is_ad_host(&set, "notdoubleclick.net"));
        assert!(!is_ad_host(&set, "classroom.google.com"));
    }
}
