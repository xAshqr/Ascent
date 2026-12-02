//! Sync across devices: this device's sign-in and sync bookkeeping (sync.json), and the web
//! requests to your Supabase project. The syncing itself is in ui/sync-logic.js and ui/sync.js.

use super::*;
use std::io::Read;

/// Only one read-modify-write of sync.json at a time.
static SYNC_FILE: Mutex<()> = Mutex::new(());

fn sync_path(app: &AppHandle) -> PathBuf {
    app.state::<AppState>()
        .study_path
        .with_file_name("sync.json")
}

fn read_state(path: &std::path::Path) -> serde_json::Map<String, serde_json::Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| match v {
            serde_json::Value::Object(m) => Some(m),
            _ => None,
        })
        .unwrap_or_default()
}

/// Reads this device's sync state. With `patch`, merges it in first (a null value removes that
/// key), so the sync loop and the Setup page can each update their own keys.
#[tauri::command]
pub fn sync_state(
    app: AppHandle,
    patch: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let _lock = SYNC_FILE.lock().unwrap();
    let path = sync_path(&app);
    let mut state = read_state(&path);
    if let Some(serde_json::Value::Object(p)) = patch {
        for (k, v) in p {
            if v.is_null() {
                state.remove(&k);
            } else {
                state.insert(k, v);
            }
        }
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string(&state).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    }
    Ok(serde_json::Value::Object(state))
}

/// Whether a page may send requests to this address: https, on supabase.co or the project
/// address saved in Setup. Keeps this command from being used to reach anything else.
fn allowed_sync_url(url: &str, saved_project: Option<&str>) -> Option<Url> {
    let parsed = Url::parse(url).ok()?;
    if parsed.scheme() != "https" {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    let saved_host = saved_project
        .and_then(|u| Url::parse(u).ok())
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()));
    if host.ends_with(".supabase.co") || saved_host.as_deref() == Some(host.as_str()) {
        Some(parsed)
    } else {
        None
    }
}

/// One request to your Supabase project. Answers { status, body }, error statuses included.
#[tauri::command]
pub async fn sync_http(
    app: AppHandle,
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<serde_json::Value, String> {
    let saved = {
        let _lock = SYNC_FILE.lock().unwrap();
        read_state(&sync_path(&app))
            .get("url")
            .and_then(|v| v.as_str())
            .map(String::from)
    };
    let target = allowed_sync_url(&url, saved.as_deref())
        .ok_or("Ascent only sends sync requests to your Supabase project")?;
    let mut req = ureq::request(&method, target.as_str()).timeout(Duration::from_secs(60));
    for (k, v) in &headers {
        req = req.set(k, v);
    }
    let result = match body {
        Some(b) => req.send_string(&b),
        None => req.call(),
    };
    let resp = match result {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(e) => return Err(e.to_string()),
    };
    let status = resp.status();
    let mut buf = Vec::new();
    resp.into_reader()
        .take(50_000_000)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "status": status, "body": String::from_utf8_lossy(&buf) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_requests_only_go_to_supabase() {
        assert!(allowed_sync_url("https://abcd.supabase.co/rest/v1/items", None).is_some());
        assert!(allowed_sync_url("http://abcd.supabase.co/rest/v1/items", None).is_none());
        assert!(allowed_sync_url("https://evil.example.com/x", None).is_none());
        assert!(allowed_sync_url("https://supabase.co.evil.com/x", None).is_none());
        assert!(
            allowed_sync_url("https://db.mysite.ch/rest", Some("https://db.mysite.ch")).is_some()
        );
    }
}
