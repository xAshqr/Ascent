//! The Study lobby: its saved data, the resources inbox, collecting files you open, Classroom resources.

use super::*;

// ---------- study lobby ----------

/// The lobby's saved data (null the first time) and the pages waiting in the inbox.
/// async: the file can be megabytes, and sync reads it every minute, so not on the window's thread
#[tauri::command]
pub async fn study_load(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AppState>();
    let data = fs::read_to_string(&st.study_path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .unwrap_or(serde_json::Value::Null);
    let inbox = st.store.lock().unwrap().study_inbox.clone();
    serde_json::json!({ "data": data, "inbox": inbox })
}

/// Saves the lobby's data. The previous version is kept as study.prev.json, and the file is
/// written to a temporary name first, so a crash mid-save can't leave a half-written file.
#[tauri::command]
pub async fn study_save(app: AppHandle, data: serde_json::Value) -> Result<(), String> {
    if !data.is_object() {
        return Err("Nothing to save".into());
    }
    // one save at a time: they share the temporary file
    static SAVING: Mutex<()> = Mutex::new(());
    let _one = SAVING.lock().unwrap();
    let st = app.state::<AppState>();
    let path = &st.study_path;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string(&data).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::copy(path, path.with_extension("prev.json"));
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Takes a page out of the inbox once it's filed or discarded, and remembers it so
/// opening it again doesn't bring it back.
#[tauri::command]
pub fn study_inbox_remove(app: AppHandle, url: String) {
    let st = app.state::<AppState>();
    {
        let mut s = st.store.lock().unwrap();
        let keys: Vec<String> = s
            .study_inbox
            .iter()
            .filter(|e| e.url == url)
            .map(|e| e.key.clone())
            .filter(|k| !k.is_empty())
            .collect();
        s.study_inbox.retain(|e| e.url != url);
        for k in keys {
            if !s.study_seen.contains(&k) {
                s.study_seen.push(k);
            }
        }
        let extra = s.study_seen.len().saturating_sub(5000);
        if extra > 0 {
            s.study_seen.drain(0..extra);
        }
    }
    save_store(&st);
}

/// Title of the Classroom/ManageBac page opened in the last 15 minutes, if any.
pub(crate) fn recent_school_page(st: &AppState) -> String {
    st.school_page
        .lock()
        .unwrap()
        .clone()
        .filter(|(_, _, at)| now_ms().saturating_sub(*at) < 15 * 60_000)
        .map(|(t, _, _)| t)
        .unwrap_or_default()
}

/// Called when a page finishes loading in a tab: remembers school pages, and collects
/// Google files and PDFs opened in the Study workspace into the lobby's inbox.
pub(crate) fn study_capture(app: &AppHandle, id: u32, url: &str) {
    let st = app.state::<AppState>();
    let (ws, title) = {
        let b = st.browser.lock().unwrap();
        match b.tabs.iter().find(|t| t.id == id) {
            Some(t) => (t.workspace.clone(), t.title.clone()),
            None => return,
        }
    };
    if capture::is_school_page(url) {
        *st.school_page.lock().unwrap() = Some((title, url.to_string(), now_ms()));
        return;
    }
    if parent_of(&ws) != "study" {
        return;
    }
    let Some(key) = capture::study_key(url) else {
        return;
    };
    let from = recent_school_page(&st);
    {
        let mut s = st.store.lock().unwrap();
        if s.study_seen.contains(&key) || s.study_inbox.iter().any(|e| e.key == key) {
            return;
        }
        s.study_inbox.push(StudyCapture {
            url: url.to_string(),
            title: capture::clean_title(&title),
            at: now_ms(),
            from,
            key,
        });
        let extra = s.study_inbox.len().saturating_sub(300);
        if extra > 0 {
            s.study_inbox.drain(0..extra);
        }
    }
    save_store(&st);
    let _ = app.emit("study_inbox", ());
}

/// A page's real title arrived: pass it on to the inbox and the remembered school page.
pub(crate) fn study_title(app: &AppHandle, url: &str, title: &str) {
    let st = app.state::<AppState>();
    if let Some(p) = st.school_page.lock().unwrap().as_mut() {
        if p.1 == url {
            p.0 = title.to_string();
        }
    }
    let changed = {
        let mut s = st.store.lock().unwrap();
        match s.study_inbox.iter_mut().rev().find(|e| e.url == url) {
            Some(e) => {
                e.title = capture::clean_title(title);
                true
            }
            None => false,
        }
    };
    if changed {
        save_store(&st);
        let _ = app.emit("study_inbox", ());
    }
}

/// Asks your Classroom script (the calendar link on script.google.com) for the files and links
/// teachers posted, with their class and Classroom topic. Runs off the main thread.
#[tauri::command]
pub async fn classroom_resources(app: AppHandle) -> Result<serde_json::Value, String> {
    use std::io::Read;
    let feed = prefs(&app)
        .calendars
        .into_iter()
        .find(|c| c.url.contains("script.google.com"))
        .ok_or("no Classroom script link on the Calendars page")?;
    let sep = if feed.url.contains('?') { '&' } else { '?' };
    let url = format!("{}{}format=resources", feed.url.trim(), sep);
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(60))
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("Google answered {code}"),
            other => other.to_string(),
        })?;
    let mut buf = Vec::new();
    resp.into_reader()
        .take(20_000_000)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    if text.trim_start().starts_with("BEGIN:VCALENDAR") {
        return Err(
            "your Classroom script is the old version: paste the new one and redeploy".into(),
        );
    }
    serde_json::from_str(&text).map_err(|_| {
        let start: String = text.trim().chars().take(80).collect();
        format!("the script answered something unexpected: {start}")
    })
}

/// Shift+Cmd+S: put the current page in the Study lobby's inbox.
pub(crate) fn save_page_to_study(app: &AppHandle) -> &'static str {
    let st = app.state::<AppState>();
    let (url, title) = {
        let b = st.browser.lock().unwrap();
        match b.active.and_then(|id| b.tabs.iter().find(|t| t.id == id)) {
            Some(t) if t.url.starts_with("http") => (t.url.clone(), t.title.clone()),
            _ => return "Open a web page first, then save it",
        }
    };
    let key = capture::study_key(&url).unwrap_or_else(|| format!("u:{url}"));
    let from = recent_school_page(&st);
    {
        let mut s = st.store.lock().unwrap();
        if s.study_inbox.iter().any(|e| e.url == url || e.key == key) {
            return "Already waiting in your Study inbox";
        }
        s.study_seen.retain(|k| *k != key);
        s.study_inbox.push(StudyCapture {
            url,
            title: capture::clean_title(&title),
            at: now_ms(),
            from,
            key,
        });
    }
    save_store(&st);
    let _ = app.emit("study_inbox", ());
    "Saved to Study resources. File it under a subject in the Study lobby"
}
