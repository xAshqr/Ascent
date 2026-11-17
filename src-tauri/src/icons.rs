//! Site icons (favicons) for tabs and the sidebar, fetched once and cached.

use super::*;

// ---------- site icons ----------

/// "https://www.pinterest.com/x" -> "www.pinterest.com" (websites only)
pub(crate) fn host_of(url: &str) -> Option<String> {
    let u = Url::parse(url).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return None;
    }
    u.host_str()
        .filter(|h| *h != "tauri.localhost")
        .map(|h| h.to_string())
}

pub(crate) fn fetch_bytes(url: &str, cap: u64) -> Option<(Vec<u8>, String)> {
    use std::io::Read;
    let resp = ureq::get(url)
        .timeout(Duration::from_secs(8))
        .set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15")
        .call()
        .ok()?;
    let final_url = resp.get_url().to_string();
    let mut buf = Vec::new();
    resp.into_reader().take(cap).read_to_end(&mut buf).ok()?;
    Some((buf, final_url))
}

/// Tries /favicon.ico, then the <link rel="icon"> on the site's front page.
pub(crate) fn fetch_icon(host: &str) -> Option<String> {
    use base64::Engine;
    let to_uri = |bytes: &[u8]| {
        favicon::sniff(bytes).map(|mime| {
            format!(
                "data:{mime};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            )
        })
    };
    let origin = format!("https://{host}");
    if let Some((bytes, _)) = fetch_bytes(&format!("{origin}/favicon.ico"), 150_000) {
        if bytes.len() > 40 {
            if let Some(uri) = to_uri(&bytes) {
                return Some(uri);
            }
        }
    }
    let (html, page_url) = fetch_bytes(&format!("{origin}/"), 400_000)?;
    let href = favicon::find_icon_href(&String::from_utf8_lossy(&html))?;
    let icon_url = Url::parse(&page_url).ok()?.join(&href).ok()?;
    if icon_url.scheme() == "data" {
        return Some(icon_url.to_string());
    }
    let (bytes, _) = fetch_bytes(icon_url.as_str(), 150_000)?;
    to_uri(&bytes)
}

/// Fetches a site's icon in the background the first time it's seen.
pub(crate) fn ensure_icon(app: &AppHandle, url: &str) {
    let Some(host) = host_of(url) else {
        return;
    };
    let st = app.state::<AppState>();
    if st.icons.lock().unwrap().contains_key(&host)
        || !st.icons_pending.lock().unwrap().insert(host.clone())
    {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let icon = fetch_icon(&host);
        let st = app.state::<AppState>();
        st.icons_pending.lock().unwrap().remove(&host);
        let Some(uri) = icon else {
            return;
        };
        let json = {
            let mut icons = st.icons.lock().unwrap();
            icons.insert(host.clone(), uri.clone());
            // keep the cache file a sensible size
            if icons.len() > 600 {
                let drop: Vec<String> = icons.keys().take(icons.len() - 600).cloned().collect();
                for k in drop {
                    icons.remove(&k);
                }
            }
            serde_json::to_string(&*icons).ok()
        };
        if let Some(j) = json {
            let _ = fs::write(&st.icons_path, j);
        }
        let _ = app.emit("icon", serde_json::json!({ "host": host, "icon": uri }));
    });
}
