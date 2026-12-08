// Ascent: a personal study browser.
// One window. A local "ui" webview fills it and draws the tab strip or sidebar and the toolbar;
// every tab is its own webview placed on top, in the rectangles from geometry.rs.
// An optional "panel" webview (Claude) sits on the right.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adblock;
mod calendar;
mod capture;
mod commands;
mod diag;
mod favicon;
mod gate;
mod geometry;
mod guard;
mod icons;
mod ics;
mod layout;
mod menu;
#[cfg(not(windows))]
mod paste;
mod protection;
mod sheet;
mod sleep;
mod study;
mod suggest;
mod sync;
mod tabs;
mod updates;
mod winkeys;
mod zoom;

use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{Mutex, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Theme, Url, WebviewUrl, WindowEvent,
};

use calendar::*;
use commands::*;
use guard::*;
use icons::*;
use layout::*;
use menu::*;
use study::*;
use tabs::*;
use updates::*;
const SEARCH: &str = "https://www.google.com/search";
/// Identify as Safari on Mac so Google Docs and others don't flag an "unsupported browser".
#[cfg(target_os = "macos")]
const SAFARI_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const START_PAGE: &str = "start.html";
/// Google Docs, Sheets and Slides draw the document text into a canvas sized by
/// window.devicePixelRatio. Inside an app's web view that can come out too low, so the text
/// looks blurry while the toolbars stay sharp. Report at least 2 there, so the canvas is
/// drawn at Retina resolution (on a non-Retina screen it's simply drawn extra-sharp).
const SHARP_CANVAS_JS: &str = r#"(function () {
  if (!/(^|\.)docs\.google\.com$/.test(location.hostname)) return;
  // Google draws Docs/Sheets/Slides text on a canvas whose resolution comes from the pixel ratio
  // and from a zoom guess (outer vs inner window size). An embedded webview can get both wrong,
  // so Google draws low-res text. Report at least Retina, and a window no smaller than the page.
  function getter(name, fix) {
    var d = Object.getOwnPropertyDescriptor(Window.prototype, name) || Object.getOwnPropertyDescriptor(window, name);
    if (!d || !d.get) return;
    try { Object.defineProperty(window, name, { configurable: true, get: function () { return fix(d.get.call(window)); } }); } catch (e) {}
  }
  getter("devicePixelRatio", function (v) { return Math.max(v || 1, 2); });
  getter("outerWidth", function (v) { return Math.max(v || 0, window.innerWidth); });
  getter("outerHeight", function (v) { return Math.max(v || 0, window.innerHeight); });
})();"#;
/// The find bar (Cmd+F), run inside the current tab.
const FIND_JS: &str = include_str!("../../ui/find.js");
const PANEL_URL: &str = "https://claude.ai/new";
const MAX_HISTORY: usize = 3000;
/// Where Ascent's own pages are served from.
#[cfg(windows)]
const LOCAL_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const LOCAL_ORIGIN: &str = "tauri://localhost";
/// Refresh the phishing/malware lists after this long.
const LIST_MAX_AGE: Duration = Duration::from_secs(12 * 3600);
const WORKSPACES: &[&str] = &["study", "life"];
const ACCENTS: &[(&str, &str, &str)] = &[
    ("accent_red", "Swiss Red", "#d52b1e"),
    ("accent_blue", "Glacier Blue", "#2f6fd6"),
    ("accent_green", "Pine Green", "#2c7a4b"),
    ("accent_violet", "Violet", "#7a4bd6"),
    ("accent_amber", "Amber", "#c7781a"),
    ("accent_graphite", "Graphite", "#4a525c"),
];

// ---------- state ----------

#[derive(Clone, Serialize)]
struct Tab {
    id: u32,
    url: String,
    title: String,
    loading: bool,
    workspace: String,
    /// Private tab: nothing saved (cookies, history, session, Study resources)
    private: bool,
    /// Unloaded to save memory after a while in the background (sleep.rs); reloads when shown
    asleep: bool,
    /// When this tab was last shown or left (ms), for sleeping
    #[serde(skip)]
    seen: u64,
}

struct Browser {
    tabs: Vec<Tab>,
    active: Option<u32>,
    /// The tab shown before the current one, for pairing into split view
    previous: Option<u32>,
    split: Option<(u32, u32)>,
    workspace: String,
    /// Last active tab per workspace
    last_in: HashMap<String, u32>,
    /// Last used space inside Study and inside Life
    last_space: HashMap<String, String>,
    next_id: u32,
    /// Recently closed tabs (url, workspace), newest last, for Cmd+Shift+T
    closed: Vec<(String, String)>,
    /// "Clear website data" was chosen once; a second choice within 6 s confirms it
    clear_armed: Option<u64>,
    /// A tab is being dragged over the page area: websites are hidden so drop zones show
    dragging: bool,
    /// What the side panel webview currently has loaded
    panel_loaded: Option<String>,
}

impl Default for Browser {
    fn default() -> Self {
        Browser {
            tabs: Vec::new(),
            active: None,
            previous: None,
            split: None,
            workspace: "study".into(),
            last_in: HashMap::new(),
            last_space: HashMap::new(),
            next_id: 0,
            closed: Vec::new(),
            clear_armed: None,
            dragging: false,
            panel_loaded: None,
        }
    }
}

impl Browser {
    fn visible(&self) -> impl Iterator<Item = &Tab> + '_ {
        self.tabs
            .iter()
            .filter(move |t| t.workspace == self.workspace)
    }
    /// The split pair, if the active tab is part of it
    fn showing_split(&self) -> Option<(u32, u32)> {
        let (a, b) = self.split?;
        let act = self.active?;
        (act == a || act == b).then_some((a, b))
    }
}

/// A page waiting in the Study lobby's inbox: saved with Shift+Cmd+S, or collected when
/// you opened a Google file or PDF in the Study workspace.
#[derive(Clone, Default, Serialize, Deserialize)]
struct StudyCapture {
    url: String,
    title: String,
    at: u64,
    /// Title of the Classroom or ManageBac page you came from, if any (names the class)
    #[serde(default)]
    from: String,
    #[serde(default)]
    key: String,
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

/// A space inside Study or Life (e.g. Study > Physics). Its id is "study:physics".
#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct Space {
    id: String,
    parent: String,
    name: String,
}

/// "study:physics" -> "study"
fn parent_of(ws: &str) -> &str {
    ws.split(':').next().unwrap_or(ws)
}

/// "physics & chem!" -> "physics-chem"
fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_string()
}

/// A calendar feed (iCal link) whose deadlines show on the home page.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct CalFeed {
    id: String,
    name: String,
    url: String,
    color: String,
}

/// One deadline or event from a feed, as the home page shows it.
#[derive(Clone, Serialize, Deserialize)]
struct CalEvent {
    feed: String,
    uid: String,
    title: String,
    description: String,
    url: String,
    /// exactly one of these is set (see ics.rs)
    utc_ms: Option<i64>,
    local: Option<String>,
    date: Option<String>,
    /// the source says it's finished (e.g. turned in on Classroom)
    #[serde(default)]
    completed: bool,
}

#[derive(Clone, Serialize, Deserialize, Default)]
struct CalCache {
    events: Vec<CalEvent>,
    updated: u64,
    /// feed id -> what went wrong last time
    errors: HashMap<String, String>,
}

/// A site pinned to the sidebar: one click opens it in the side panel, double-click in a tab.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
struct PanelItem {
    url: String,
    title: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct Prefs {
    /// Show the sidebar of panel icons on the right
    rail: bool,
    /// Spaces inside Study and Life
    spaces: Vec<Space>,
    /// Calendar feeds for the home page's week view
    calendars: Vec<CalFeed>,
    panels: Vec<PanelItem>,
    /// What the side panel shows
    panel_url: String,
    /// "auto", "light" or "dark"
    theme: String,
    accent: String,
    vertical_tabs: bool,
    panel_open: bool,
    /// Block distracting sites in the Study workspace
    focus_block: bool,
    /// Tell websites Ascent is Safari (fixes Google Docs warnings). Off = WebKit's own identity.
    safari_ua: bool,
    /// Block requests to ad and tracking servers (Windows; adblock.rs). Applies to new tabs.
    ad_block: bool,
    /// Share of the page the left split pane gets (dragged by the user)
    split_ratio: f64,
    /// Side panel width (dragged by the user)
    panel_w: f64,
    distractions: Vec<String>,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs {
            rail: true,
            spaces: Vec::new(),
            calendars: Vec::new(),
            panels: vec![PanelItem {
                url: PANEL_URL.into(),
                title: "Claude".into(),
            }],
            panel_url: PANEL_URL.into(),
            theme: "auto".into(),
            accent: "#d52b1e".into(),
            vertical_tabs: false,
            panel_open: false,
            focus_block: true,
            safari_ua: true,
            ad_block: true,
            split_ratio: 0.5,
            panel_w: geometry::PANEL_W,
            distractions: [
                "instagram.com",
                "tiktok.com",
                "reddit.com",
                "x.com",
                "twitter.com",
                "facebook.com",
                "netflix.com",
                "twitch.tv",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Store {
    bookmarks: Vec<Entry>,
    history: Vec<Entry>,
    #[serde(default)]
    downloads: Vec<Download>,
    /// Open tabs, restored on the next launch
    #[serde(default)]
    session: Vec<String>,
    #[serde(default)]
    session_ws: Vec<String>,
    #[serde(default)]
    session_active: usize,
    #[serde(default)]
    workspace: Option<String>,
    #[serde(default)]
    prefs: Prefs,
    /// Calendar items ticked off as done (by uid)
    #[serde(default)]
    done_items: Vec<String>,
    /// Pages saved with Shift+Cmd+S, waiting to be filed under a subject in the Study lobby
    #[serde(default)]
    study_inbox: Vec<StudyCapture>,
    /// Resources already filed or discarded, so opening them again doesn't re-collect them
    #[serde(default)]
    study_seen: Vec<String>,
}

#[derive(Clone, Serialize, Default)]
struct Protection {
    domains: usize,
    updated: u64,
    status: String,
}

struct AppState {
    browser: Mutex<Browser>,
    store: Mutex<Store>,
    store_path: PathBuf,
    blocklist: RwLock<HashMap<String, &'static str>>,
    protection: Mutex<Protection>,
    /// Sites the user chose to open anyway this session
    allowed: Mutex<HashSet<String>>,
    /// Site icons as data: URIs, by host
    icons: Mutex<HashMap<String, String>>,
    icons_pending: Mutex<HashSet<String>>,
    icons_path: PathBuf,
    calendar: Mutex<CalCache>,
    calendar_path: PathBuf,
    /// The Study lobby's data: setup, sessions, cards, resources
    study_path: PathBuf,
    /// The last Classroom or ManageBac page opened: (title, url, when)
    school_page: Mutex<Option<(String, String, u64)>>,
    /// Whether a newer Ascent is on GitHub, and how installing it is going
    update: Mutex<UpdateState>,
}

#[derive(Clone, Serialize)]
struct Snapshot {
    tabs: Vec<Tab>,
    active: Option<u32>,
    bookmarked: bool,
    workspace: String,
    split: Option<(u32, u32)>,
    prefs: Prefs,
    geometry: geometry::Geometry,
    /// Icons (data: URIs) for the sites in open tabs and the sidebar, by host
    icons: HashMap<String, String>,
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

/// A readable tab name from a URL: the host without "www.", or a name for Ascent's own pages.
fn short_title(url: &str) -> String {
    match Url::parse(url) {
        Ok(u)
            if (u.scheme() == "http" || u.scheme() == "https")
                && u.host_str() != Some("tauri.localhost") =>
        {
            u.host_str()
                .unwrap_or("")
                .trim_start_matches("www.")
                .to_string()
        }
        _ if url.contains("library.html") => "Library".into(),
        _ if url.contains("downloads.html") => "Downloads".into(),
        _ if url.contains("blocked.html") => "Blocked".into(),
        _ if url.contains("tests.html") => "Phase 1 tests".into(),
        _ if url.contains("calendars.html") => "Calendars".into(),
        _ if url.contains("study.html") => "Study".into(),
        _ if url.contains("private.html") => "Private tab".into(),
        _ if url.contains("gate.html") => "Gate".into(),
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

/// Is this host (or a parent domain) on the distraction list?
fn is_distraction(host: &str, list: &[String]) -> bool {
    let host = host.trim_start_matches("www.");
    list.iter()
        .any(|d| host == d || host.ends_with(&format!(".{d}")))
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

fn prefs(app: &AppHandle) -> Prefs {
    app.state::<AppState>().store.lock().unwrap().prefs.clone()
}

fn update_prefs(app: &AppHandle, f: impl FnOnce(&mut Prefs)) {
    let st = app.state::<AppState>();
    f(&mut st.store.lock().unwrap().prefs);
    save_store(&st);
}

fn window_geometry(app: &AppHandle) -> geometry::Geometry {
    let p = prefs(app);
    let split = app
        .state::<AppState>()
        .browser
        .lock()
        .unwrap()
        .showing_split()
        .is_some();
    let (w, h) = app
        .get_window("main")
        .and_then(|win| {
            let size = win.inner_size().ok()?;
            let scale = win.scale_factor().ok()?;
            let s = size.to_logical::<f64>(scale);
            Some((s.width, s.height))
        })
        .unwrap_or((1280.0, 820.0));
    geometry::compute(
        w,
        h,
        geometry::Layout {
            vertical: p.vertical_tabs,
            panel_open: p.panel_open,
            split,
            rail: p.rail,
            split_ratio: p.split_ratio,
            panel_w: p.panel_w,
        },
    )
}

fn snapshot(app: &AppHandle) -> Snapshot {
    let geometry = window_geometry(app);
    let st = app.state::<AppState>();
    let b = st.browser.lock().unwrap();
    let active_url = b
        .active
        .and_then(|id| b.tabs.iter().find(|t| t.id == id))
        .map(|t| t.url.clone())
        .unwrap_or_default();
    let s = st.store.lock().unwrap();
    let bookmarked = !active_url.is_empty() && s.bookmarks.iter().any(|e| e.url == active_url);
    let wanted: HashSet<String> = b
        .tabs
        .iter()
        .map(|t| t.url.as_str())
        .chain(s.prefs.panels.iter().map(|p| p.url.as_str()))
        .filter_map(host_of)
        .collect();
    let icons = {
        let all = st.icons.lock().unwrap();
        wanted
            .into_iter()
            .filter_map(|h| all.get(&h).map(|v| (h, v.clone())))
            .collect()
    };
    Snapshot {
        icons,
        tabs: b.tabs.clone(),
        active: b.active,
        bookmarked,
        workspace: b.workspace.clone(),
        split: b.split,
        prefs: s.prefs.clone(),
        geometry,
    }
}

fn emit_state(app: &AppHandle) {
    let snap = snapshot(app);
    let _ = app.emit_to("ui", "state", snap);
    persist_session(app);
}

/// Remembers open tabs so they come back after quitting.
fn persist_session(app: &AppHandle) {
    let st = app.state::<AppState>();
    let (urls, wss, active, ws) = {
        let b = st.browser.lock().unwrap();
        let kept: Vec<&Tab> = b
            .tabs
            .iter()
            .filter(|t| !t.url.is_empty() && !t.private)
            .collect();
        let urls: Vec<String> = kept.iter().map(|t| t.url.clone()).collect();
        let wss: Vec<String> = kept.iter().map(|t| t.workspace.clone()).collect();
        let active = kept
            .iter()
            .position(|t| Some(t.id) == b.active)
            .unwrap_or(0);
        (urls, wss, active, b.workspace.clone())
    };
    let changed = {
        let mut s = st.store.lock().unwrap();
        if s.session != urls
            || s.session_ws != wss
            || s.session_active != active
            || s.workspace.as_deref() != Some(ws.as_str())
        {
            s.session = urls;
            s.session_ws = wss;
            s.session_active = active;
            s.workspace = Some(ws);
            true
        } else {
            false
        }
    };
    if changed {
        save_store(&st);
    }
}

/// Turns a saved tab address back into something a tab can open.
fn restore_target(u: &str) -> WebviewUrl {
    if let Ok(p) = Url::parse(u) {
        if (p.scheme() == "http" || p.scheme() == "https")
            && p.host_str() != Some("tauri.localhost")
        {
            return WebviewUrl::External(p);
        }
        if let Some(name) = p
            .path_segments()
            .and_then(|mut s| s.next_back())
            .filter(|n| n.ends_with(".html") && *n != "blocked.html")
        {
            return WebviewUrl::App(name.into());
        }
    } else if u.ends_with(".html") && !u.contains('/') {
        return WebviewUrl::App(u.into());
    }
    WebviewUrl::App(START_PAGE.into())
}

// ---------- appearance ----------

fn apply_theme(app: &AppHandle) {
    let theme = match prefs(app).theme.as_str() {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    };
    if let Some(win) = app.get_window("main") {
        let _ = win.set_theme(theme);
    }
}

// ---------- start ----------

fn main() {
    // the gate's watchdog, or a second copy of Ascent: these stop here
    if gate::early_start() {
        return;
    }
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();

            let store_path = handle.path().app_data_dir()?.join("store.json");
            let icons_path = handle.path().app_data_dir()?.join("icons.json");
            let calendar_path = handle.path().app_data_dir()?.join("calendar.json");
            let study_path = handle.path().app_data_dir()?.join("study.json");
            let store: Store = fs::read_to_string(&store_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let saved_tabs = store.session.clone();
            let saved_ws = store.session_ws.clone();
            let saved_active = store.session_active;
            let saved_workspace = store.workspace.clone().unwrap_or_else(|| "study".into());
            let panel_was_open = store.prefs.panel_open;
            handle.manage(AppState {
                browser: Mutex::new(Browser {
                    workspace: saved_workspace,
                    ..Default::default()
                }),
                store: Mutex::new(store),
                store_path,
                blocklist: RwLock::new(HashMap::new()),
                protection: Mutex::new(Protection {
                    status: "loading".into(),
                    ..Default::default()
                }),
                allowed: Mutex::new(HashSet::new()),
                icons: Mutex::new(
                    fs::read_to_string(&icons_path)
                        .ok()
                        .and_then(|s| serde_json::from_str(&s).ok())
                        .unwrap_or_default(),
                ),
                icons_pending: Mutex::new(HashSet::new()),
                icons_path,
                calendar: Mutex::new(
                    fs::read_to_string(&calendar_path)
                        .ok()
                        .and_then(|s| serde_json::from_str(&s).ok())
                        .unwrap_or_default(),
                ),
                calendar_path,
                study_path,
                school_page: Mutex::new(None),
                update: Mutex::new(UpdateState::default()),
            });
            handle.manage(gate::Gate::load(&handle.path().app_data_dir()?));
            let calendar_handle = handle.clone();
            std::thread::spawn(move || calendar_loop(calendar_handle));
            {
                // a space deleted last time falls back to its Study/Life parent
                let ws = handle
                    .state::<AppState>()
                    .browser
                    .lock()
                    .unwrap()
                    .workspace
                    .clone();
                if !space_exists(&handle, &ws) {
                    let p = if WORKSPACES.contains(&parent_of(&ws)) {
                        parent_of(&ws)
                    } else {
                        "study"
                    };
                    handle.state::<AppState>().browser.lock().unwrap().workspace = p.to_string();
                }
            }
            let protection_handle = handle.clone();
            std::thread::spawn(move || protection_loop(protection_handle));
            let sleep_handle = handle.clone();
            std::thread::spawn(move || sleep::sleep_loop(sleep_handle));
            let ads_handle = handle.clone();
            std::thread::spawn(move || adblock::ads_loop(ads_handle));
            let update_handle = handle.clone();
            std::thread::spawn(move || update_loop(update_handle));

            build_menu(&handle)?;

            let window = WindowBuilder::new(&handle, "main")
                .title("Ascent")
                .inner_size(1280.0, 820.0)
                .min_inner_size(640.0, 400.0)
                // Windows: no title bar or menu bar; the tab strip has its own window buttons
                .decorations(!cfg!(windows))
                .build()?;
            apply_theme(&handle);

            let size = window
                .inner_size()?
                .to_logical::<f64>(window.scale_factor()?);
            let ui = window.add_child(
                WebviewBuilder::new("ui", WebviewUrl::App("index.html".into())),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(size.width, size.height),
            )?;
            winkeys::hook(&handle, &ui);

            // Bring back the tabs from last time, or open the home page
            if saved_tabs.is_empty() {
                open_tab(&handle, WebviewUrl::App(START_PAGE.into()))?;
            } else {
                let mut ids = Vec::new();
                for (i, u) in saved_tabs.iter().enumerate() {
                    let ws = saved_ws
                        .get(i)
                        .map(|w| {
                            if space_exists(&handle, w) {
                                w.clone()
                            } else {
                                parent_of(w).to_string()
                            }
                        })
                        .filter(|w| WORKSPACES.contains(&parent_of(w)));
                    ids.push(open_tab_in(&handle, restore_target(u), ws)?);
                }
                if let Some(id) = ids.get(saved_active) {
                    activate(&handle, *id);
                }
            }
            if panel_was_open {
                let url = prefs(&handle).panel_url;
                show_panel(&handle, &url);
            }

            // the gate: closes games until today's plan is done (gate.rs)
            gate::start(&handle);
            diag::start(&handle);
            if gate::launched_at_login() {
                // started with Windows: straight into the Study lobby, before anything else
                let _ = window.maximize();
                let _ = window.set_focus();
                open_app_page(&handle, "study.html");
            }

            let resize_handle = handle.clone();
            window.on_window_event(move |event| match event {
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                    refresh(&resize_handle);
                }
                WindowEvent::CloseRequested { api, .. } if !gate::may_quit(&resize_handle) => {
                    api.prevent_close();
                }
                _ => {}
            });
            Ok(())
        })
        .invoke_handler({
            let handler: Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> =
                Box::new(tauri::generate_handler![
                    commands::get_state,
                    commands::new_tab,
                    commands::activate_tab,
                    commands::close_tab,
                    commands::navigate,
                    commands::go,
                    commands::toggle_bookmark,
                    commands::get_library,
                    commands::remove_bookmark,
                    commands::clear_history,
                    commands::get_downloads,
                    commands::open_download,
                    commands::clear_downloads,
                    commands::show_downloads,
                    commands::suggest,
                    commands::home_data,
                    commands::allow_site,
                    commands::ui_action,
                    commands::sidebar,
                    commands::tab_drag,
                    commands::resize,
                    commands::space,
                    commands::space_menu,
                    calendar::calendar_data,
                    calendar::calendar_feed,
                    calendar::toggle_done,
                    calendar::classroom_script,
                    study::study_load,
                    study::study_save,
                    study::study_inbox_remove,
                    study::classroom_resources,
                    sync::sync_state,
                    sync::sync_http,
                    sync::ai_http,
                    updates::update_action,
                    gate::gate_state,
                    gate::gate_plan,
                    gate::gate_rules,
                    gate::gate_cancel_pending,
                    gate::gate_unlock,
                    diag::diag_page_stall
                ]);
            // every command is noted for the freeze recorder (diag.rs)
            move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
                diag::note(invoke.message.command());
                handler(invoke)
            }
        })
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
        assert_eq!(short_title("downloads.html"), "Downloads");
        assert_eq!(short_title("tauri://localhost/study.html"), "Study");
        assert_eq!(
            short_title("http://tauri.localhost/library.html"),
            "Library"
        );
    }

    #[test]
    fn saved_tabs_restore_to_the_right_place() {
        assert!(matches!(
            restore_target("https://drive.google.com/x"),
            WebviewUrl::External(_)
        ));
        assert!(
            matches!(restore_target("tauri://localhost/downloads.html"), WebviewUrl::App(p) if p.to_string_lossy() == "downloads.html")
        );
        assert!(
            matches!(restore_target("start.html"), WebviewUrl::App(p) if p.to_string_lossy() == "start.html")
        );
        assert!(
            matches!(restore_target("tauri://localhost/blocked.html?url=x"), WebviewUrl::App(p) if p.to_string_lossy() == START_PAGE)
        );
    }

    #[test]
    fn space_ids_are_tidy() {
        assert_eq!(slug("Physics HL"), "physics-hl");
        assert_eq!(slug("  Maths & Stats! "), "maths-stats");
        assert_eq!(parent_of("study:physics"), "study");
        assert_eq!(parent_of("life"), "life");
    }

    #[test]
    fn distractions_match_subdomains_only() {
        let list = vec!["reddit.com".to_string(), "x.com".to_string()];
        assert!(is_distraction("www.reddit.com", &list));
        assert!(is_distraction("old.reddit.com", &list));
        assert!(is_distraction("x.com", &list));
        assert!(!is_distraction("dropbox.com", &list));
        assert!(!is_distraction("notreddit.com", &list));
    }
}
