//! Commands the browser chrome and Ascent's own pages call (invoke).

use super::*;

// ---------- commands (called from ui/*.html) ----------

#[tauri::command]
pub fn get_state(app: AppHandle) -> Snapshot {
    snapshot(&app)
}

// Commands that can create a webview are async: on Windows, creating one inside a synchronous
// command deadlocks the window (WebView2 waits for the thread the command is blocking).
#[tauri::command]
pub async fn new_tab(app: AppHandle, url: Option<String>) -> Result<(), String> {
    let blank = url.as_deref().and_then(to_url).is_none();
    let target = match url.as_deref().and_then(to_url) {
        Some(u) => WebviewUrl::External(u),
        None => WebviewUrl::App(START_PAGE.into()),
    };
    open_tab(&app, target)?;
    if blank {
        focus_address(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn activate_tab(app: AppHandle, id: u32) {
    activate(&app, id);
}

#[tauri::command]
pub async fn close_tab(app: AppHandle, id: u32) {
    close(&app, id);
}

#[tauri::command]
pub async fn navigate(app: AppHandle, input: String) -> Result<(), String> {
    let url = to_url(&input).ok_or("Nothing to open")?;
    match active_webview(&app) {
        Some(wv) => {
            wv.navigate(url).map_err(|e| e.to_string())?;
            let _ = wv.set_focus();
            Ok(())
        }
        None => open_tab(&app, WebviewUrl::External(url)).map(|_| ()),
    }
}

#[tauri::command]
pub fn go(app: AppHandle, action: String) {
    if let Some(wv) = active_webview(&app) {
        let js = match action.as_str() {
            "back" => "history.back()",
            "forward" => "history.forward()",
            "reload" => "location.reload()",
            _ => return,
        };
        let _ = wv.eval(js);
    }
}

#[tauri::command]
pub fn toggle_bookmark(app: AppHandle) -> bool {
    toggle_bookmark_active(&app)
}

#[tauri::command]
pub fn get_library(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AppState>();
    let s = st.store.lock().unwrap();
    let history: Vec<&Entry> = s.history.iter().rev().take(500).collect();
    serde_json::json!({ "bookmarks": s.bookmarks, "history": history })
}

#[tauri::command]
pub fn remove_bookmark(app: AppHandle, url: String) {
    let st = app.state::<AppState>();
    st.store.lock().unwrap().bookmarks.retain(|e| e.url != url);
    save_store(&st);
    emit_state(&app);
}

#[tauri::command]
pub fn clear_history(app: AppHandle) {
    let st = app.state::<AppState>();
    st.store.lock().unwrap().history.clear();
    save_store(&st);
}

#[tauri::command]
pub fn get_downloads(app: AppHandle) -> Vec<Download> {
    let st = app.state::<AppState>();
    let s = st.store.lock().unwrap();
    s.downloads
        .iter()
        .rev()
        .map(|d| {
            let mut d = d.clone();
            if d.state == "done" && !std::path::Path::new(&d.path).exists() {
                d.state = "missing".into();
            }
            d
        })
        .collect()
}

/// Opens a downloaded file, or shows it in Finder / Explorer. Only paths Ascent downloaded.
#[tauri::command]
pub fn open_download(app: AppHandle, path: String, reveal: bool) -> Result<(), String> {
    let known = app
        .state::<AppState>()
        .store
        .lock()
        .unwrap()
        .downloads
        .iter()
        .any(|d| d.path == path);
    if !known {
        return Err("Not a file Ascent downloaded".into());
    }
    #[cfg(target_os = "macos")]
    let result = if reveal {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&path)
            .spawn()
    } else {
        std::process::Command::new("open").arg(&path).spawn()
    };
    #[cfg(target_os = "windows")]
    let result = if reveal {
        std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn()
    } else {
        std::process::Command::new("explorer").arg(&path).spawn()
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = {
        let _ = reveal;
        std::process::Command::new("xdg-open").arg(&path).spawn()
    };
    result.map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_downloads(app: AppHandle) {
    let st = app.state::<AppState>();
    st.store
        .lock()
        .unwrap()
        .downloads
        .retain(|d| d.state == "downloading");
    save_store(&st);
}

#[tauri::command]
pub async fn show_downloads(app: AppHandle) {
    open_app_page(&app, "downloads.html");
}

#[tauri::command]
pub fn suggest(app: AppHandle, input: String) -> Vec<serde_json::Value> {
    let st = app.state::<AppState>();
    let s = st.store.lock().unwrap();
    let hist: Vec<(&str, u64)> = s.history.iter().map(|e| (e.url.as_str(), e.at)).collect();
    let bms: Vec<&str> = s.bookmarks.iter().map(|e| e.url.as_str()).collect();
    suggest::suggest(&hist, &bms, &input, now_ms(), 8)
        .into_iter()
        .map(|x| serde_json::json!({ "url": x.url, "display": x.display, "inline": x.inline }))
        .collect()
}

#[tauri::command]
pub fn home_data(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AppState>();
    let protection = st.protection.lock().unwrap().clone();
    let workspace = st.browser.lock().unwrap().workspace.clone();
    let s = st.store.lock().unwrap();
    let hist: Vec<(&str, u64)> = s.history.iter().map(|e| (e.url.as_str(), e.at)).collect();
    let bms: Vec<&str> = s.bookmarks.iter().map(|e| e.url.as_str()).collect();
    let top: Vec<serde_json::Value> = suggest::top_sites(&hist, &bms, now_ms(), 8)
        .into_iter()
        .map(|x| serde_json::json!({ "url": x.url, "display": x.display }))
        .collect();
    let bookmarks: Vec<&Entry> = s.bookmarks.iter().rev().take(12).collect();
    let icons: HashMap<String, String> = {
        let all = st.icons.lock().unwrap();
        top.iter()
            .filter_map(|t| t["url"].as_str())
            .chain(bookmarks.iter().map(|b| b.url.as_str()))
            .filter_map(host_of)
            .filter_map(|h| all.get(&h).map(|v| (h, v.clone())))
            .collect()
    };
    serde_json::json!({
        "icons": icons,
        "top": top,
        "bookmarks": bookmarks,
        "protection": protection,
        "workspace": workspace,
        "accent": s.prefs.accent,
        "focusBlock": s.prefs.focus_block
    })
}

/// "Open anyway" on the blocked page: allow this site until Ascent quits.
#[tauri::command]
pub fn allow_site(app: AppHandle, url: String) -> Result<(), String> {
    let u = Url::parse(&url).map_err(|e| e.to_string())?;
    let host = u.host_str().ok_or("No site in that address")?.to_string();
    app.state::<AppState>().allowed.lock().unwrap().insert(host);
    if let Some(wv) = active_webview(&app) {
        wv.navigate(u).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn sidebar(app: AppHandle, action: String, url: Option<String>) -> Result<(), String> {
    match action.as_str() {
        "open" => panel_click(&app, url.as_deref().unwrap_or(PANEL_URL)),
        "tab" => {
            let u = url
                .as_deref()
                .and_then(|u| Url::parse(u).ok())
                .ok_or("Bad address")?;
            open_tab(&app, WebviewUrl::External(u))?;
        }
        "add" => add_panel_item(&app, url)?,
        "remove" => {
            let u = url.unwrap_or_default();
            update_prefs(&app, |p| p.panels.retain(|x| x.url != u));
            emit_state(&app);
        }
        _ => {}
    }
    Ok(())
}

#[tauri::command]
pub fn space_menu(app: AppHandle, parent: String, x: f64, y: f64) -> Result<(), String> {
    popup_spaces(&app, &parent, x, y).map_err(|e| e.to_string())
}

/// Spaces inside Study/Life: switch, create, rename, delete.
#[tauri::command]
pub async fn space(
    app: AppHandle,
    action: String,
    id: Option<String>,
    name: Option<String>,
) -> Result<(), String> {
    let id = id.unwrap_or_default();
    match action.as_str() {
        "switch" => open_space(&app, &id),
        "create" => create_space(&app, &id, name.as_deref())?,
        "rename" => rename_space(&app, &id, name.as_deref().unwrap_or(""))?,
        "delete" => delete_space(&app, &id),
        _ => {}
    }
    Ok(())
}

/// Dragging the divider between split panes ("split", value = left share) or the side panel's
/// edge ("panel", value = width). Updates live; saved to disk when the drag ends.
#[tauri::command]
pub fn resize(app: AppHandle, kind: String, value: f64, done: bool) {
    {
        let st = app.state::<AppState>();
        let mut s = st.store.lock().unwrap();
        match kind.as_str() {
            "split" => s.prefs.split_ratio = value.clamp(0.2, 0.8),
            "panel" => s.prefs.panel_w = value.clamp(geometry::PANEL_MIN, geometry::PANEL_MAX),
            _ => return,
        }
    }
    layout(&app);
    if done {
        save_store(&app.state::<AppState>());
        emit_state(&app);
    }
}

/// Tab drag and drop from the ui.
#[tauri::command]
pub fn tab_drag(
    app: AppHandle,
    action: String,
    id: Option<u32>,
    before: Option<u32>,
    side: Option<String>,
) {
    match action.as_str() {
        // hide websites so the drop zones on the page area are visible (or show them again)
        "over_page" | "end" => {
            let on = action == "over_page";
            let changed = {
                let st = app.state::<AppState>();
                let mut b = st.browser.lock().unwrap();
                let changed = b.dragging != on;
                b.dragging = on;
                changed
            };
            if changed {
                refresh(&app);
            }
        }
        "move" => {
            if let Some(id) = id {
                move_tab(&app, id, before);
            }
        }
        "split" => {
            if let Some(id) = id {
                drop_split(&app, id, side.as_deref().unwrap_or("right"));
            }
        }
        "sidebar" => {
            if let Some(id) = id {
                let url = app
                    .state::<AppState>()
                    .browser
                    .lock()
                    .unwrap()
                    .tabs
                    .iter()
                    .find(|t| t.id == id)
                    .map(|t| t.url.clone());
                let _ = add_panel_item(&app, url);
            }
        }
        _ => {}
    }
}

/// Toolbar and sidebar actions: workspaces, split, panel, vertical tabs.
#[tauri::command]
pub async fn ui_action(app: AppHandle, action: String) {
    match action.as_str() {
        "study" | "life" => switch_workspace(&app, &action),
        "split" => toggle_split(&app),
        "address" => focus_address(&app),
        "panel" => toggle_panel(&app),
        "rail" => {
            update_prefs(&app, |p| p.rail = !p.rail);
            refresh(&app);
        }
        "vertical" => {
            update_prefs(&app, |p| p.vertical_tabs = !p.vertical_tabs);
            refresh(&app);
        }
        _ => {}
    }
}
