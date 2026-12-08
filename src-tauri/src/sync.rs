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

/// Where the sign-in lives instead of sync.json: the refresh token (which can sign in again for
/// weeks) in the Mac Keychain or Windows Credential Manager, the hour-long access token only in
/// memory. Loaded from the credential store once per run, so macOS asks at most once.
struct Secrets {
    loaded: bool,
    refresh: Option<String>,
    access: Option<String>,
}
static SECRETS: Mutex<Secrets> = Mutex::new(Secrets {
    loaded: false,
    refresh: None,
    access: None,
});

fn keychain_entry() -> Option<keyring::Entry> {
    keyring::Entry::new("com.adibnaufal.ascent.sync", "refresh-token").ok()
}

/// The saved refresh token. Err if the credential store couldn't be read.
fn keychain_get() -> Result<Option<String>, ()> {
    match keychain_entry().ok_or(())?.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => {
            println!("[sync] couldn't read the sign-in from the credential store: {e}");
            Err(())
        }
    }
}

/// Saves (Some) or removes (None) the refresh token. False if the credential store refused.
fn keychain_set(value: Option<&str>) -> bool {
    let Some(entry) = keychain_entry() else {
        return false;
    };
    let result = match value {
        Some(v) => entry.set_password(v),
        None => match entry.delete_credential() {
            Err(keyring::Error::NoEntry) => Ok(()),
            r => r,
        },
    };
    if let Err(e) = &result {
        println!("[sync] couldn't save the sign-in to the credential store: {e}");
    }
    result.is_ok()
}

/// Puts the refresh token in the credential store, or in sync.json if the store refuses.
fn keep_refresh(
    secrets: &mut Secrets,
    state: &mut serde_json::Map<String, serde_json::Value>,
    value: serde_json::Value,
) {
    match value.as_str() {
        Some(token) if keychain_set(Some(token)) => {
            secrets.refresh = Some(token.to_string());
            state.remove("refresh");
        }
        Some(_) => {
            secrets.refresh = None;
            state.insert("refresh".into(), value);
        }
        None => {
            keychain_set(None);
            secrets.refresh = None;
            state.remove("refresh");
        }
    }
}

/// Reads this device's sync state. With `patch`, merges it in first (a null value removes that
/// key), so the sync loop and the Setup page can each update their own keys. The sign-in tokens
/// come back in the answer as before but aren't written to sync.json (see Secrets).
#[tauri::command]
pub async fn sync_state(
    app: AppHandle,
    patch: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let _lock = SYNC_FILE.lock().unwrap();
    let path = sync_path(&app);
    let mut state = read_state(&path);
    let mut secrets = SECRETS.lock().unwrap();
    if !secrets.loaded {
        secrets.loaded = true;
        secrets.refresh = keychain_get().ok().flatten();
    }
    let mut dirty = false;
    // a sign-in saved by an older Ascent: move it out of the file
    if let Some(v) = state.remove("access") {
        secrets.access = v.as_str().map(String::from);
        dirty = true;
    }
    if let Some(v) = state.get("refresh").cloned() {
        if v.is_null() || keychain_set(v.as_str()) {
            secrets.refresh = v.as_str().map(String::from);
            state.remove("refresh");
            dirty = true;
        }
    }
    if let Some(serde_json::Value::Object(p)) = patch {
        for (k, v) in p {
            match k.as_str() {
                "access" => secrets.access = v.as_str().map(String::from),
                "refresh" => keep_refresh(&mut secrets, &mut state, v),
                _ if v.is_null() => {
                    state.remove(&k);
                }
                _ => {
                    state.insert(k, v);
                }
            }
        }
        dirty = true;
    }
    if dirty {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string(&state).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    }
    if let Some(r) = &secrets.refresh {
        state.insert("refresh".into(), r.clone().into());
    }
    if let Some(a) = &secrets.access {
        state.insert("access".into(), a.clone().into());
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

/// Whether a page may send an AI request here: https to Google's Gemini API or Groq, nothing else.
fn allowed_ai_url(url: &str) -> Option<Url> {
    let parsed = Url::parse(url).ok()?;
    if parsed.scheme() != "https" {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host == "generativelanguage.googleapis.com" || host == "api.groq.com" {
        Some(parsed)
    } else {
        None
    }
}

/// One request to the AI marking service (Gemini or Groq), with your own free key. Goes through
/// the app so the page doesn't depend on those services allowing browser requests.
/// Answers { status, body }, error statuses included.
#[tauri::command]
pub async fn ai_http(
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<serde_json::Value, String> {
    let target = allowed_ai_url(&url).ok_or("Ascent only sends AI requests to Gemini or Groq")?;
    let mut req = ureq::request(&method, target.as_str()).timeout(Duration::from_secs(120));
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
        .take(20_000_000)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "status": status, "body": String::from_utf8_lossy(&buf) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ai_requests_only_go_to_gemini_or_groq() {
        assert!(allowed_ai_url(
            "https://generativelanguage.googleapis.com/v1beta/models/x:generateContent"
        )
        .is_some());
        assert!(allowed_ai_url("https://api.groq.com/openai/v1/chat/completions").is_some());
        assert!(allowed_ai_url("http://api.groq.com/openai/v1/models").is_none());
        assert!(allowed_ai_url("https://api.groq.com.evil.com/x").is_none());
        assert!(allowed_ai_url("https://evil.example.com/x").is_none());
    }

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
