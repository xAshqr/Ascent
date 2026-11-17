// Ascent, Phase 1: a browser shell.
// One window. A local "ui" webview draws tabs + toolbar along the top;
// every tab is its own child webview filling the space below it.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WindowEvent,
};

/// Height of the tab strip + toolbar, in logical pixels. Must match ui/index.html.
const CHROME_H: f64 = 80.0;
const SEARCH: &str = "https://www.google.com/search";
/// Identify as Safari on Mac so Google Docs and others don't flag an "unsupported browser".
#[cfg(target_os = "macos")]
const SAFARI_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const START_PAGE: &str = "start.html";
const MAX_HISTORY: usize = 3000;

// ---------- state ----------

#[derive(Clone, Serialize)]
struct Tab {
    id: u32,
    url: String,
    title: String,
    loading: bool,
}

#[derive(Default)]
struct Browser {
    tabs: Vec<Tab>,
    active: Option<u32>,
    next_id: u32,
}

#[derive(Clone, Serialize, Deserialize)]
struct Entry {
    url: String,
    title: String,
    at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Download {
    name: String,
    path: String,
    url: String,
    at: u64,
    /// "downloading", "done" or "failed"
    state: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Store {
    bookmarks: Vec<Entry>,
    history: Vec<Entry>,
    #[serde(default)]
    downloads: Vec<Download>,
}

struct AppState {
    browser: Mutex<Browser>,
    store: Mutex<Store>,
    store_path: PathBuf,
}

#[derive(Clone, Serialize)]
struct Snapshot {
    tabs: Vec<Tab>,
    active: Option<u32>,
    bookmarked: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn label(id: u32) -> String {
    format!("tab-{id}")
}

/// A readable tab name from a URL: the host without "www.", or "New tab" for local pages.
fn short_title(url: &str) -> String {
    match Url::parse(url) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u
            .host_str()
            .unwrap_or("")
            .trim_start_matches("www.")
            .to_string(),
        Ok(u) if u.path().ends_with("library.html") => "Library".into(),
        Ok(u) if u.path().ends_with("downloads.html") => "Downloads".into(),
        _ => "New tab".into(),
    }
}

/// Turns what was typed into a URL: a web address if it looks like one, else a Google search.
fn to_url(input: &str) -> Option<Url> {
    let t = input.trim();
    if t.is_empty() {
        return None;
    }
    if t.starts_with("http://") || t.starts_with("https://") {
        return Url::parse(t).ok();
    }
    let looks_like_host = !t.contains(' ') && (t.contains('.') || t.starts_with("localhost"));
    if looks_like_host {
        if let Ok(u) = Url::parse(&format!("https://{t}")) {
            return Some(u);
        }
    }
    Url::parse_with_params(SEARCH, &[("q", t), ("hl", "en")]).ok()
}

/// Sign-in providers whose popups must stay connected to the page that opened them.
fn is_auth_popup(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    let path = url.path();
    host == "accounts.google.com"
        || host == "appleid.apple.com"
        || host.ends_with("login.microsoftonline.com")
        || path.contains("oauth")
        || path.contains("/authorize")
}

/// "file.pdf" -> "file (1).pdf" if it already exists, because macOS refuses to overwrite.
fn unique_path(dir: &std::path::Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let p = std::path::Path::new(name);
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let ext = p
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    (1..1000)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|c| !c.exists())
        .unwrap_or(first)
}

fn save_store(state: &AppState) {
    let store = state.store.lock().unwrap();
    if let Some(dir) = state.store_path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string_pretty(&*store) {
        let _ = fs::write(&state.store_path, json);
    }
}

fn snapshot(app: &AppHandle) -> Snapshot {
    let st = app.state::<AppState>();
    let b = st.browser.lock().unwrap();
    let active_url = b
        .active
        .and_then(|id| b.tabs.iter().find(|t| t.id == id))
        .map(|t| t.url.clone())
        .unwrap_or_default();
    let bookmarked = !active_url.is_empty()
        && st
            .store
            .lock()
            .unwrap()
            .bookmarks
            .iter()
            .any(|e| e.url == active_url);
    Snapshot {
        tabs: b.tabs.clone(),
        active: b.active,
        bookmarked,
    }
}

fn emit_state(app: &AppHandle) {
    let snap = snapshot(app);
    let _ = app.emit_to("ui", "state", snap);
}

// ---------- layout ----------

/// Puts the chrome at the top and the active tab below it; hides the other tabs.
fn layout(app: &AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let size = size.to_logical::<f64>(scale);
    if let Some(ui) = app.get_webview("ui") {
        let _ = ui.set_position(LogicalPosition::new(0.0, 0.0));
        let _ = ui.set_size(LogicalSize::new(size.width, CHROME_H));
    }
    let st = app.state::<AppState>();
    let b = st.browser.lock().unwrap();
    for t in &b.tabs {
        if let Some(wv) = app.get_webview(&label(t.id)) {
            if Some(t.id) == b.active {
                let _ = wv.set_position(LogicalPosition::new(0.0, CHROME_H));
                let _ = wv.set_size(LogicalSize::new(
                    size.width,
                    (size.height - CHROME_H).max(0.0),
                ));
                let _ = wv.show();
            } else {
                let _ = wv.hide();
            }
        }
    }
}

// ---------- tabs ----------

fn open_tab(app: &AppHandle, target: WebviewUrl) -> Result<u32, String> {
    let st = app.state::<AppState>();
    let id = {
        let mut b = st.browser.lock().unwrap();
        b.next_id += 1;
        let id = b.next_id;
        b.tabs.push(Tab {
            id,
            url: String::new(),
            title: "New tab".into(),
            loading: true,
        });
        b.active = Some(id);
        id
    };
    let window = app.get_window("main").ok_or("main window missing")?;

    let new_window_app = app.clone();
    let builder = WebviewBuilder::new(label(id), target)
        // Links and buttons that open a new tab or window (target=_blank, "open in new tab")
        .on_new_window(move |url, _features| {
            // Sign-in popups ("Continue with Google") talk back to the page that opened them,
            // so they get a real popup window instead of a tab.
            if is_auth_popup(&url) {
                println!("[popup] allowing sign-in window: {url}");
                return NewWindowResponse::Allow;
            }
            let h = new_window_app.clone();
            let _ = new_window_app.run_on_main_thread(move || {
                let _ = open_tab(&h, WebviewUrl::External(url));
            });
            NewWindowResponse::Deny
        })
        .on_page_load(move |wv, payload| {
            let app = wv.app_handle().clone();
            let url = payload.url().to_string();
            let finished = matches!(payload.event(), PageLoadEvent::Finished);
            {
                let st = app.state::<AppState>();
                let mut b = st.browser.lock().unwrap();
                if let Some(t) = b.tabs.iter_mut().find(|t| t.id == id) {
                    t.url = url.clone();
                    t.title = short_title(&url);
                    t.loading = !finished;
                }
            }
            if finished && (url.starts_with("http://") || url.starts_with("https://")) {
                let st = app.state::<AppState>();
                {
                    let mut s = st.store.lock().unwrap();
                    s.history.push(Entry {
                        url: url.clone(),
                        title: short_title(&url),
                        at: now_ms(),
                    });
                    let extra = s.history.len().saturating_sub(MAX_HISTORY);
                    if extra > 0 {
                        s.history.drain(0..extra);
                    }
                }
                save_store(&st);
            }
            emit_state(&app);
        })
        .on_download(move |wv, event| match event {
            DownloadEvent::Requested { url, destination } => {
                if let Ok(dir) = wv.app_handle().path().download_dir() {
                    let name = destination
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .filter(|n| !n.is_empty())
                        .or_else(|| {
                            url.path_segments()
                                .and_then(|s| s.last())
                                .map(|s| s.to_string())
                                .filter(|s| !s.is_empty())
                        })
                        .unwrap_or_else(|| "download".into());
                    *destination = unique_path(&dir, &name);
                    println!("[download] {} -> {}", url, destination.display());
                    let app = wv.app_handle();
                    let st = app.state::<AppState>();
                    {
                        let mut s = st.store.lock().unwrap();
                        s.downloads.push(Download {
                            name: destination
                                .file_name()
                                .map(|n| n.to_string_lossy().to_string())
                                .unwrap_or_default(),
                            path: destination.to_string_lossy().to_string(),
                            url: url.to_string(),
                            at: now_ms(),
                            state: "downloading".into(),
                        });
                        let extra = s.downloads.len().saturating_sub(200);
                        if extra > 0 {
                            s.downloads.drain(0..extra);
                        }
                    }
                    save_store(&st);
                    let _ = app.emit("downloads", "started");
                }
                true
            }
            DownloadEvent::Finished {
                url, path, success, ..
            } => {
                println!("[download] finished success={success} path={path:?} url={url}");
                let app = wv.app_handle();
                let st = app.state::<AppState>();
                let planned = {
                    let mut s = st.store.lock().unwrap();
                    let u = url.to_string();
                    match s
                        .downloads
                        .iter_mut()
                        .rev()
                        .find(|d| d.url == u && d.state == "downloading")
                    {
                        Some(d) => {
                            d.state = if success { "done" } else { "failed" }.into();
                            if let Some(p) = &path {
                                d.path = p.to_string_lossy().to_string();
                            }
                            Some(PathBuf::from(&d.path))
                        }
                        None => None,
                    }
                };
                save_store(&st);
                let _ = app.emit("downloads", if success { "done" } else { "failed" });
                let msg = match (success, path.or(planned)) {
                    (true, Some(p)) => format!(
                        "Downloaded {}",
                        p.file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_default()
                    ),
                    (true, None) => "Downloaded to your Downloads folder".to_string(),
                    _ => "Download failed (details in Terminal)".to_string(),
                };
                let _ = wv.app_handle().emit_to("ui", "toast", msg);
                true
            }
            _ => true,
        });
    #[cfg(target_os = "macos")]
    let builder = builder.user_agent(SAFARI_UA);

    window
        .add_child(
            builder,
            LogicalPosition::new(0.0, CHROME_H),
            LogicalSize::new(800.0, 600.0),
        )
        .map_err(|e| e.to_string())?;
    layout(app);
    emit_state(app);
    if let Some(wv) = app.get_webview(&label(id)) {
        let _ = wv.set_focus();
    }
    Ok(id)
}

fn active_webview(app: &AppHandle) -> Option<tauri::Webview> {
    let id = app.state::<AppState>().browser.lock().unwrap().active?;
    app.get_webview(&label(id))
}

fn activate(app: &AppHandle, id: u32) {
    {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        if !b.tabs.iter().any(|t| t.id == id) {
            return;
        }
        b.active = Some(id);
    }
    layout(app);
    emit_state(app);
    if let Some(wv) = app.get_webview(&label(id)) {
        let _ = wv.set_focus();
    }
}

fn close(app: &AppHandle, id: u32) {
    let next = {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        let Some(pos) = b.tabs.iter().position(|t| t.id == id) else {
            return;
        };
        b.tabs.remove(pos);
        if b.active == Some(id) {
            b.active = b.tabs.get(pos).or_else(|| b.tabs.last()).map(|t| t.id);
        }
        b.active
    };
    if let Some(wv) = app.get_webview(&label(id)) {
        let _ = wv.close();
    }
    match next {
        Some(n) => activate(app, n),
        None => {
            let _ = open_tab(app, WebviewUrl::App(START_PAGE.into()));
        }
    }
}

fn cycle(app: &AppHandle, step: i32) {
    let st = app.state::<AppState>();
    let target = {
        let b = st.browser.lock().unwrap();
        let n = b.tabs.len() as i32;
        if n == 0 {
            return;
        }
        let cur = b
            .tabs
            .iter()
            .position(|t| Some(t.id) == b.active)
            .unwrap_or(0) as i32;
        b.tabs[((cur + step).rem_euclid(n)) as usize].id
    };
    activate(app, target);
}

fn focus_address(app: &AppHandle) {
    if let Some(ui) = app.get_webview("ui") {
        let _ = ui.set_focus();
    }
    let _ = app.emit_to("ui", "focus-address", ());
}

fn toggle_bookmark_active(app: &AppHandle) -> bool {
    let st = app.state::<AppState>();
    let (url, title) = {
        let b = st.browser.lock().unwrap();
        match b.active.and_then(|id| b.tabs.iter().find(|t| t.id == id)) {
            Some(t) if t.url.starts_with("http") => (t.url.clone(), t.title.clone()),
            _ => return false,
        }
    };
    let now_marked = {
        let mut s = st.store.lock().unwrap();
        if let Some(i) = s.bookmarks.iter().position(|e| e.url == url) {
            s.bookmarks.remove(i);
            false
        } else {
            s.bookmarks.push(Entry {
                url,
                title,
                at: now_ms(),
            });
            true
        }
    };
    save_store(&st);
    emit_state(app);
    now_marked
}

// ---------- commands (called from ui/*.html) ----------

#[tauri::command]
fn get_state(app: AppHandle) -> Snapshot {
    snapshot(&app)
}

#[tauri::command]
fn new_tab(app: AppHandle, url: Option<String>) -> Result<(), String> {
    let target = match url.as_deref().and_then(to_url) {
        Some(u) => WebviewUrl::External(u),
        None => WebviewUrl::App(START_PAGE.into()),
    };
    open_tab(&app, target).map(|_| ())
}

#[tauri::command]
fn activate_tab(app: AppHandle, id: u32) {
    activate(&app, id);
}

#[tauri::command]
fn close_tab(app: AppHandle, id: u32) {
    close(&app, id);
}

#[tauri::command]
fn navigate(app: AppHandle, input: String) -> Result<(), String> {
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
fn go(app: AppHandle, action: String) {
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
fn toggle_bookmark(app: AppHandle) -> bool {
    toggle_bookmark_active(&app)
}

#[tauri::command]
fn get_library(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AppState>();
    let s = st.store.lock().unwrap();
    let history: Vec<&Entry> = s.history.iter().rev().take(500).collect();
    serde_json::json!({ "bookmarks": s.bookmarks, "history": history })
}

#[tauri::command]
fn remove_bookmark(app: AppHandle, url: String) {
    let st = app.state::<AppState>();
    st.store.lock().unwrap().bookmarks.retain(|e| e.url != url);
    save_store(&st);
    emit_state(&app);
}

#[tauri::command]
fn clear_history(app: AppHandle) {
    let st = app.state::<AppState>();
    st.store.lock().unwrap().history.clear();
    save_store(&st);
}

#[tauri::command]
fn get_downloads(app: AppHandle) -> Vec<Download> {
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
fn open_download(app: AppHandle, path: String, reveal: bool) -> Result<(), String> {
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
    let result = std::process::Command::new("xdg-open").arg(&path).spawn();
    result.map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_downloads(app: AppHandle) {
    let st = app.state::<AppState>();
    st.store
        .lock()
        .unwrap()
        .downloads
        .retain(|d| d.state == "downloading");
    save_store(&st);
}

#[tauri::command]
fn show_downloads(app: AppHandle) {
    open_downloads_tab(&app);
}

/// Focuses an open Downloads tab, or opens one.
fn open_downloads_tab(app: &AppHandle) {
    let existing = {
        let st = app.state::<AppState>();
        let b = st.browser.lock().unwrap();
        b.tabs
            .iter()
            .find(|t| t.url.ends_with("downloads.html"))
            .map(|t| t.id)
    };
    match existing {
        Some(id) => {
            activate(app, id);
            if let Some(wv) = app.get_webview(&label(id)) {
                let _ = wv.eval("location.reload()");
            }
        }
        None => {
            let _ = open_tab(app, WebviewUrl::App("downloads.html".into()));
        }
    }
}

// ---------- menu (Safari-style shortcuts that work even when a website has focus) ----------

fn build_menu(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str, accel: &str| {
        MenuItemBuilder::with_id(id, text)
            .accelerator(accel)
            .build(app)
    };

    let app_menu = SubmenuBuilder::new(app, "Ascent")
        .about(None)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new_tab", "New Tab", "CmdOrCtrl+T")?)
        .item(&item("open_location", "Open Location…", "CmdOrCtrl+L")?)
        .separator()
        .item(&item("close_tab", "Close Tab", "CmdOrCtrl+W")?)
        .separator()
        .item(&item("print", "Print…", "CmdOrCtrl+P")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("reload", "Reload Page", "CmdOrCtrl+R")?)
        .item(&item(
            "show_downloads",
            "Show Downloads",
            "Alt+CmdOrCtrl+L",
        )?)
        .build()?;
    let history = SubmenuBuilder::new(app, "History")
        .item(&item("back", "Back", "CmdOrCtrl+[")?)
        .item(&item("forward", "Forward", "CmdOrCtrl+]")?)
        .separator()
        .item(&item("show_library", "Show All History", "CmdOrCtrl+Y")?)
        .build()?;
    let bookmarks = SubmenuBuilder::new(app, "Bookmarks")
        .item(&item("bookmark", "Add or Remove Bookmark", "CmdOrCtrl+D")?)
        .item(&item(
            "show_bookmarks",
            "Show Bookmarks",
            "Alt+CmdOrCtrl+B",
        )?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .separator()
        .item(&item("next_tab", "Show Next Tab", "CmdOrCtrl+Shift+]")?)
        .item(&item("prev_tab", "Show Previous Tab", "CmdOrCtrl+Shift+[")?)
        .separator()
        .item(&item("tab_1", "Tab 1", "CmdOrCtrl+1")?)
        .item(&item("tab_2", "Tab 2", "CmdOrCtrl+2")?)
        .item(&item("tab_3", "Tab 3", "CmdOrCtrl+3")?)
        .item(&item("tab_4", "Tab 4", "CmdOrCtrl+4")?)
        .item(&item("tab_5", "Tab 5", "CmdOrCtrl+5")?)
        .item(&item("tab_6", "Tab 6", "CmdOrCtrl+6")?)
        .item(&item("tab_7", "Tab 7", "CmdOrCtrl+7")?)
        .item(&item("tab_8", "Tab 8", "CmdOrCtrl+8")?)
        .item(&item("tab_9", "Last Tab", "CmdOrCtrl+9")?)
        .build()?;

    let menu = MenuBuilder::new(app)
        .items(&[
            &app_menu, &file, &edit, &view, &history, &bookmarks, &window,
        ])
        .build()?;
    app.set_menu(menu)?;

    app.on_menu_event(|app, event| match event.id().as_ref() {
        "new_tab" => {
            let _ = open_tab(app, WebviewUrl::App(START_PAGE.into()));
            focus_address(app);
        }
        "open_location" => focus_address(app),
        "close_tab" => {
            // read the id first so the lock is released before closing
            let active = app.state::<AppState>().browser.lock().unwrap().active;
            if let Some(id) = active {
                close(app, id);
            }
        }
        "reload" => go(app.clone(), "reload".into()),
        "back" => go(app.clone(), "back".into()),
        "forward" => go(app.clone(), "forward".into()),
        "bookmark" => {
            let marked = toggle_bookmark_active(app);
            let _ = app.emit_to(
                "ui",
                "toast",
                if marked {
                    "Bookmarked"
                } else {
                    "Bookmark removed"
                },
            );
        }
        "show_library" | "show_bookmarks" => {
            let _ = open_tab(app, WebviewUrl::App("library.html".into()));
        }
        "show_downloads" => open_downloads_tab(app),
        "next_tab" => cycle(app, 1),
        "print" => {
            if let Some(wv) = active_webview(app) {
                if wv.print().is_err() {
                    let _ = app.emit_to("ui", "toast", "Printing isn't available for this page");
                }
            }
        }
        id if id.starts_with("tab_") => {
            let n: usize = id[4..].parse().unwrap_or(1);
            let target = {
                let st = app.state::<AppState>();
                let b = st.browser.lock().unwrap();
                // Safari-style: Cmd+9 always means the last tab
                if n == 9 {
                    b.tabs.last().map(|t| t.id)
                } else {
                    b.tabs.get(n - 1).map(|t| t.id)
                }
            };
            if let Some(t) = target {
                activate(app, t);
            }
        }
        "prev_tab" => cycle(app, -1),
        _ => {}
    });
    Ok(())
}

// ---------- start ----------

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();

            let store_path = handle.path().app_data_dir()?.join("store.json");
            let store: Store = fs::read_to_string(&store_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            handle.manage(AppState {
                browser: Mutex::new(Browser::default()),
                store: Mutex::new(store),
                store_path,
            });

            build_menu(&handle)?;

            let window = WindowBuilder::new(&handle, "main")
                .title("Ascent")
                .inner_size(1280.0, 820.0)
                .min_inner_size(640.0, 400.0)
                .build()?;

            let size = window
                .inner_size()?
                .to_logical::<f64>(window.scale_factor()?);
            window.add_child(
                WebviewBuilder::new("ui", WebviewUrl::App("index.html".into())),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(size.width, CHROME_H),
            )?;

            open_tab(&handle, WebviewUrl::App(START_PAGE.into()))?;

            let resize_handle = handle.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } = event {
                    layout(&resize_handle);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            new_tab,
            activate_tab,
            close_tab,
            navigate,
            go,
            toggle_bookmark,
            get_library,
            remove_bookmark,
            clear_history,
            get_downloads,
            open_download,
            clear_downloads,
            show_downloads
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ascent");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_input_becomes_url_or_search() {
        assert_eq!(to_url("ibo.org").unwrap().as_str(), "https://ibo.org/");
        assert_eq!(
            to_url("https://classroom.google.com").unwrap().host_str(),
            Some("classroom.google.com")
        );
        let s = to_url("thermal physics specific heat").unwrap();
        assert_eq!(s.host_str(), Some("www.google.com"));
        assert!(s.query().unwrap().contains("thermal+physics"));
        assert!(to_url("   ").is_none());
    }

    #[test]
    fn tab_titles_are_short_hosts() {
        assert_eq!(
            short_title("https://www.youtube.com/watch?v=x"),
            "youtube.com"
        );
        assert_eq!(short_title("tauri://localhost/start.html"), "New tab");
    }
}
