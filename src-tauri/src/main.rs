// Ascent: a personal study browser.
// One window. A local "ui" webview fills it and draws the tab strip or sidebar and the toolbar;
// every tab is its own webview placed on top, in the rectangles from geometry.rs.
// An optional "panel" webview (Claude) sits on the right.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod favicon;
mod geometry;
mod ics;
mod protection;
mod sheet;
mod suggest;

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

// ---------- site icons ----------

/// "https://www.pinterest.com/x" -> "www.pinterest.com" (websites only)
fn host_of(url: &str) -> Option<String> {
    let u = Url::parse(url).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return None;
    }
    u.host_str()
        .filter(|h| *h != "tauri.localhost")
        .map(|h| h.to_string())
}

fn fetch_bytes(url: &str, cap: u64) -> Option<(Vec<u8>, String)> {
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
fn fetch_icon(host: &str) -> Option<String> {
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
fn ensure_icon(app: &AppHandle, url: &str) {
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

// ---------- calendar feeds (home page week view) ----------

const CAL_COLORS: &[&str] = &[
    "#2f6fd6", "#d52b1e", "#2c7a4b", "#7a4bd6", "#c7781a", "#0f8b8d", "#b8336a",
];

fn fetch_feed(url: &str, name: &str) -> Result<Vec<ics::Item>, String> {
    use std::io::Read;
    let url = url.trim();
    // a homework plan in a Google Sheet
    if url.contains("docs.google.com/spreadsheets/") {
        let export = sheet::export_url(url).ok_or("That doesn't look like a Google Sheets link")?;
        let resp = ureq::get(&export)
            .timeout(Duration::from_secs(20))
            .call()
            .map_err(|e| match e {
                ureq::Error::Status(code, _) => format!("Google answered {code}"),
                other => other.to_string(),
            })?;
        let mut buf = Vec::new();
        resp.into_reader()
            .take(5_000_000)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&buf);
        if text.trim_start().starts_with('<') {
            return Err("the sheet isn't shared as \"Anyone with the link\"".into());
        }
        let today = ics::date_from_ms(now_ms() as i64);
        let t = (
            today[0..4].parse().unwrap_or(2026),
            today[5..7].parse().unwrap_or(1),
            today[8..10].parse().unwrap_or(1),
        );
        let subject = if name.trim().is_empty() {
            "Sheet"
        } else {
            name.trim()
        };
        return Ok(sheet::rows_to_items(&sheet::parse_csv(&text), subject, t)
            .into_iter()
            .map(|r| ics::Item {
                uid: format!("sheet:{}:{}", r.line, r.date),
                title: r.title,
                description: r.detail,
                url: url.to_string(),
                when: ics::When::Date(r.date),
                completed: false,
            })
            .collect());
    }
    let url = match url.strip_prefix("webcal://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    };
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(20))
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("the site answered {code}"),
            other => other.to_string(),
        })?;
    let mut buf = Vec::new();
    resp.into_reader()
        .take(8_000_000)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    if !text.contains("BEGIN:VCALENDAR") {
        // say what came back instead, so it's clear what to fix
        let t = text.trim();
        let lower = t.to_lowercase();
        return Err(if t.starts_with("Not allowed") {
            "the script said \"Not allowed\": the token at the end of the link doesn't match TOKEN in the script (or the deployed version still has CHANGE-ME; deploy a new version after saving)".into()
        } else if lower.contains("accounts.google.com") || lower.contains("sign in") {
            "Google asked for a sign-in: in the script, set Deploy > Manage deployments > Who has access to \"Anyone\"".into()
        } else if lower.contains("authorization is required")
            || lower.contains("authorisation is required")
        {
            "the script hasn't been authorised yet: run the test function once in the script editor and allow access".into()
        } else if lower.contains("script function not found") {
            "the script has no doGet: make sure the whole script was pasted and saved, then deploy a new version".into()
        } else {
            let snippet: String = t.chars().filter(|c| !c.is_control()).take(140).collect();
            format!("that link isn't a calendar feed. It returned: {snippet}")
        });
    }
    Ok(ics::parse(&text))
}

/// Downloads every feed and keeps items from 6 weeks ago to 6 months ahead.
fn refresh_calendars(app: &AppHandle) {
    let feeds = prefs(app).calendars;
    let now = now_ms() as i64;
    let from = ics::date_from_ms(now - 42 * 86_400_000);
    let to = ics::date_from_ms(now + 183 * 86_400_000);
    let mut events = Vec::new();
    let mut errors = HashMap::new();
    let old = app
        .state::<AppState>()
        .calendar
        .lock()
        .unwrap()
        .events
        .clone();
    for f in &feeds {
        match fetch_feed(&f.url, &f.name) {
            Ok(items) => {
                for it in items {
                    let Some(day) = it.when.day() else { continue };
                    if day < from || day > to {
                        continue;
                    }
                    let (utc_ms, local, date) = match it.when {
                        ics::When::UtcMs(ms) => (Some(ms), None, None),
                        ics::When::Local(l) => (None, Some(l), None),
                        ics::When::Date(d) => (None, None, Some(d)),
                        ics::When::None => continue,
                    };
                    events.push(CalEvent {
                        completed: it.completed,
                        feed: f.id.clone(),
                        uid: it.uid,
                        title: it.title,
                        description: it.description,
                        url: it.url,
                        utc_ms,
                        local,
                        date,
                    });
                }
            }
            Err(e) => {
                println!("[calendar] {}: {e}", f.name);
                // keep showing what we had from this feed
                events.extend(old.iter().filter(|e| e.feed == f.id).cloned());
                errors.insert(f.id.clone(), e);
            }
        }
    }
    let cache = CalCache {
        events,
        updated: now_ms(),
        errors,
    };
    let st = app.state::<AppState>();
    if let Ok(j) = serde_json::to_string(&cache) {
        let _ = fs::write(&st.calendar_path, j);
    }
    *st.calendar.lock().unwrap() = cache;
    let _ = app.emit("calendar", ());
}

fn refresh_calendars_soon(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || refresh_calendars(&app));
}

/// Refreshes the feeds every 30 minutes.
fn calendar_loop(app: AppHandle) {
    loop {
        if !prefs(&app).calendars.is_empty() {
            refresh_calendars(&app);
        }
        std::thread::sleep(Duration::from_secs(30 * 60));
    }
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

// ---------- phishing, malware and focus protection ----------

fn blocked_page(url: &Url, kind: &str) -> Option<Url> {
    Url::parse_with_params(
        &format!("{LOCAL_ORIGIN}/blocked.html"),
        &[("url", url.as_str()), ("kind", kind)],
    )
    .ok()
}

/// Why this navigation should be stopped, if at all: "phishing", "malware" or "focus".
fn block_reason(app: &AppHandle, tab: Option<u32>, url: &Url) -> Option<&'static str> {
    if url.scheme() != "http" && url.scheme() != "https" {
        return None;
    }
    let host = url.host_str()?;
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

fn apply_lists(app: &AppHandle, lists: &[(&'static str, String)], updated: u64, status: &str) {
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

fn fetch_text(url: &str) -> Result<String, String> {
    ureq::get(url)
        .timeout(Duration::from_secs(30))
        .call()
        .map_err(|e| e.to_string())?
        .into_string()
        .map_err(|e| e.to_string())
}

/// Loads cached lists right away, then refreshes them from the internet twice a day.
fn protection_loop(app: AppHandle) {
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

// ---------- layout ----------

/// Places the ui under everything, the visible tab(s) and the panel on top; hides the rest.
fn layout(app: &AppHandle) {
    let g = window_geometry(app);
    if let Some(ui) = app.get_webview("ui") {
        let _ = ui.set_position(LogicalPosition::new(0.0, 0.0));
        let _ = ui.set_size(LogicalSize::new(g.width, g.height));
    }
    let st = app.state::<AppState>();
    let b = st.browser.lock().unwrap();
    let dragging = b.dragging;
    let shown: Vec<u32> = match b.showing_split() {
        _ if dragging => Vec::new(),
        Some((l, r)) if g.panes.len() == 2 => vec![l, r],
        _ => b.active.into_iter().collect(),
    };
    for t in &b.tabs {
        if let Some(wv) = app.get_webview(&label(t.id)) {
            match shown.iter().position(|id| *id == t.id) {
                Some(i) => {
                    let r = g.panes[i.min(g.panes.len() - 1)];
                    let _ = wv.set_position(LogicalPosition::new(r.x, r.y));
                    let _ = wv.set_size(LogicalSize::new(r.w, r.h));
                    let _ = wv.show();
                }
                None => {
                    let _ = wv.hide();
                }
            }
        }
    }
    drop(b);
    if let Some(panel) = app.get_webview("panel") {
        match g.panel.filter(|_| !dragging) {
            Some(r) => {
                let _ = panel.set_position(LogicalPosition::new(r.x, r.y));
                let _ = panel.set_size(LogicalSize::new(r.w, r.h));
                let _ = panel.show();
            }
            None => {
                let _ = panel.hide();
            }
        }
    }
}

/// Re-layout and tell the ui. Call after anything that changes what's on screen.
fn refresh(app: &AppHandle) {
    layout(app);
    emit_state(app);
}

// ---------- tabs ----------

fn handle_new_window_from(
    app: &AppHandle,
    url: Url,
    workspace: Option<String>,
    private: bool,
) -> NewWindowResponse<tauri::Wry> {
    if !private || is_auth_popup(&url) {
        return handle_new_window(app, url, workspace);
    }
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = open_tab_with(&h, WebviewUrl::External(url), workspace, true);
    });
    NewWindowResponse::Deny
}

fn handle_new_window(
    app: &AppHandle,
    url: Url,
    workspace: Option<String>,
) -> NewWindowResponse<tauri::Wry> {
    // Sign-in popups ("Continue with Google") talk back to the page that opened them,
    // so they get a real popup window instead of a tab.
    if is_auth_popup(&url) {
        println!("[popup] allowing sign-in window: {url}");
        return NewWindowResponse::Allow;
    }
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = open_tab_in(&h, WebviewUrl::External(url), workspace);
    });
    NewWindowResponse::Deny
}

fn open_tab(app: &AppHandle, target: WebviewUrl) -> Result<u32, String> {
    open_tab_in(app, target, None)
}

/// Opens a tab in the given workspace (default: the current one) and shows it.
fn open_tab_in(
    app: &AppHandle,
    target: WebviewUrl,
    workspace: Option<String>,
) -> Result<u32, String> {
    open_tab_with(app, target, workspace, false)
}

fn tab_is_private(app: &AppHandle, id: u32) -> bool {
    app.state::<AppState>()
        .browser
        .lock()
        .unwrap()
        .tabs
        .iter()
        .any(|t| t.id == id && t.private)
}

/// Opens a tab; a private one keeps its cookies and sign-ins in memory only and leaves no history.
fn open_tab_with(
    app: &AppHandle,
    target: WebviewUrl,
    workspace: Option<String>,
    private: bool,
) -> Result<u32, String> {
    let initial_url = match &target {
        WebviewUrl::External(u) => u.to_string(),
        WebviewUrl::App(p) => p.to_string_lossy().to_string(),
        _ => String::new(),
    };
    let st = app.state::<AppState>();
    let id = {
        let mut b = st.browser.lock().unwrap();
        b.next_id += 1;
        let id = b.next_id;
        let ws = workspace.unwrap_or_else(|| b.workspace.clone());
        b.tabs.push(Tab {
            id,
            title: short_title(&initial_url),
            url: initial_url,
            loading: true,
            workspace: ws,
            private,
        });
        id
    };
    let window = app.get_window("main").ok_or("main window missing")?;

    let new_window_app = app.clone();
    let nav_app = app.clone();
    let builder = WebviewBuilder::new(label(id), target)
        .incognito(private)
        .initialization_script(SHARP_CANVAS_JS)
        // Phishing, malware and Study-focus check before every page loads
        .on_navigation(move |url| {
            match block_reason(&nav_app, Some(id), url).and_then(|k| blocked_page(url, k)) {
                Some(page) => {
                    println!("[protection] blocked {url}");
                    let h = nav_app.clone();
                    let _ = nav_app.run_on_main_thread(move || {
                        if let Some(wv) = h.get_webview(&label(id)) {
                            let _ = wv.navigate(page);
                        }
                    });
                    false
                }
                None => true,
            }
        })
        // Links and buttons that open a new tab or window (target=_blank, "open in new tab")
        .on_new_window(move |url, _features| {
            let ws = new_window_app
                .state::<AppState>()
                .browser
                .lock()
                .unwrap()
                .tabs
                .iter()
                .find(|t| t.id == id)
                .map(|t| t.workspace.clone());
            handle_new_window_from(&new_window_app, url, ws, private)
        })
        // Show the page's own title on its tab, like Safari and Chrome
        .on_document_title_changed(move |wv, title| {
            let title = title.trim().to_string();
            if title.is_empty() {
                return;
            }
            let app = wv.app_handle().clone();
            let url = {
                let st = app.state::<AppState>();
                let mut b = st.browser.lock().unwrap();
                match b.tabs.iter_mut().find(|t| t.id == id) {
                    Some(t) => {
                        t.title = title.clone();
                        t.url.clone()
                    }
                    None => return,
                }
            };
            {
                // give the matching history entry the real title too
                let st = app.state::<AppState>();
                let mut s = st.store.lock().unwrap();
                if let Some(e) = s.history.iter_mut().rev().take(5).find(|e| e.url == url) {
                    e.title = title.clone();
                }
            }
            if !tab_is_private(&app, id) {
                study_title(&app, &url, &title);
            }
            emit_state(&app);
        })
        .on_page_load(move |wv, payload| {
            let app = wv.app_handle().clone();
            let url = payload.url().to_string();
            let finished = matches!(payload.event(), PageLoadEvent::Finished);
            {
                let st = app.state::<AppState>();
                let mut b = st.browser.lock().unwrap();
                if let Some(t) = b.tabs.iter_mut().find(|t| t.id == id) {
                    // a new address shows its host until the page's real title arrives
                    if t.url != url || t.title.is_empty() {
                        t.title = short_title(&url);
                    }
                    t.url = url.clone();
                    t.loading = !finished;
                }
            }
            ensure_icon(&app, &url);
            if finished
                && (url.starts_with("http://") || url.starts_with("https://"))
                && !tab_is_private(&app, id)
            {
                let st = app.state::<AppState>();
                let title = st
                    .browser
                    .lock()
                    .unwrap()
                    .tabs
                    .iter()
                    .find(|t| t.id == id)
                    .map(|t| t.title.clone())
                    .unwrap_or_else(|| short_title(&url));
                {
                    let mut s = st.store.lock().unwrap();
                    s.history.push(Entry {
                        url: url.clone(),
                        title,
                        at: now_ms(),
                    });
                    let extra = s.history.len().saturating_sub(MAX_HISTORY);
                    if extra > 0 {
                        s.history.drain(0..extra);
                    }
                }
                save_store(&st);
                study_capture(&app, id, &url);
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
    let builder = if prefs(app).safari_ua {
        builder.user_agent(SAFARI_UA)
    } else {
        builder
    };

    window
        .add_child(
            builder,
            LogicalPosition::new(0.0, 80.0),
            LogicalSize::new(800.0, 600.0),
        )
        .map_err(|e| e.to_string())?;
    activate(app, id);
    Ok(id)
}

fn active_webview(app: &AppHandle) -> Option<tauri::Webview> {
    let id = app.state::<AppState>().browser.lock().unwrap().active?;
    app.get_webview(&label(id))
}

/// Shows a tab (switching to its workspace if needed) and focuses it.
fn activate(app: &AppHandle, id: u32) {
    {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        let Some(ws) = b
            .tabs
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.workspace.clone())
        else {
            return;
        };
        if b.active != Some(id) {
            b.previous = b.active;
        }
        b.active = Some(id);
        b.workspace = ws.clone();
        b.last_space.insert(parent_of(&ws).to_string(), ws.clone());
        b.last_in.insert(ws, id);
    }
    refresh(app);
    if let Some(wv) = app.get_webview(&label(id)) {
        let _ = wv.set_focus();
    }
}

fn close(app: &AppHandle, id: u32) {
    let (next, ws) = {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        let Some(pos) = b.tabs.iter().position(|t| t.id == id) else {
            return;
        };
        let gone = b.tabs.remove(pos);
        if !gone.url.is_empty() && !gone.url.contains("blocked.html") {
            if !gone.private {
                b.closed.push((gone.url.clone(), gone.workspace.clone()));
            }
            let extra = b.closed.len().saturating_sub(25);
            b.closed.drain(0..extra);
        }
        if let Some((l, r)) = b.split {
            if l == id || r == id {
                b.split = None;
            }
        }
        if b.previous == Some(id) {
            b.previous = None;
        }
        let ws = gone.workspace;
        let next = if b.active == Some(id) {
            // neighbour in the same workspace
            let same: Vec<u32> = b
                .tabs
                .iter()
                .filter(|t| t.workspace == ws)
                .map(|t| t.id)
                .collect();
            let before = b.tabs[..pos.min(b.tabs.len())]
                .iter()
                .filter(|t| t.workspace == ws)
                .count();
            same.get(before).or_else(|| same.last()).copied()
        } else {
            b.active
        };
        if next.is_none() || b.active == Some(id) {
            b.active = None;
        }
        (next, ws)
    };
    if let Some(wv) = app.get_webview(&label(id)) {
        let _ = wv.close();
    }
    match next {
        Some(n) => activate(app, n),
        None => {
            let _ = open_tab_in(app, WebviewUrl::App(START_PAGE.into()), Some(ws));
        }
    }
}

/// Next/previous tab within the current workspace.
fn cycle(app: &AppHandle, step: i32) {
    let target = {
        let st = app.state::<AppState>();
        let b = st.browser.lock().unwrap();
        let ids: Vec<u32> = b.visible().map(|t| t.id).collect();
        if ids.is_empty() {
            return;
        }
        let cur = ids.iter().position(|id| Some(*id) == b.active).unwrap_or(0) as i32;
        ids[((cur + step).rem_euclid(ids.len() as i32)) as usize]
    };
    activate(app, target);
}

fn space_exists(app: &AppHandle, ws: &str) -> bool {
    WORKSPACES.contains(&ws) || prefs(app).spaces.iter().any(|sp| sp.id == ws)
}

/// "Study", "Study · Physics"
fn space_label(app: &AppHandle, ws: &str) -> String {
    let top = if parent_of(ws) == "life" {
        "Life"
    } else {
        "Study"
    };
    match prefs(app).spaces.iter().find(|sp| sp.id == ws) {
        Some(sp) => format!("{top} · {}", sp.name),
        None => top.to_string(),
    }
}

/// Switch to a space. "study" or "life" alone goes back to the space you last used in it.
fn switch_workspace(app: &AppHandle, ws: &str) {
    let ws = if WORKSPACES.contains(&ws) {
        let last = app
            .state::<AppState>()
            .browser
            .lock()
            .unwrap()
            .last_space
            .get(ws)
            .cloned();
        match last {
            Some(l) if space_exists(app, &l) => l,
            _ => ws.to_string(),
        }
    } else if space_exists(app, ws) {
        ws.to_string()
    } else {
        return;
    };
    open_space(app, &ws);
}

/// Shows exactly this space (no "last used" redirect).
fn open_space(app: &AppHandle, ws: &str) {
    if !space_exists(app, ws) {
        return;
    }
    let target = {
        let st = app.state::<AppState>();
        let b = st.browser.lock().unwrap();
        b.last_in
            .get(ws)
            .copied()
            .filter(|id| b.tabs.iter().any(|t| t.id == *id && t.workspace == ws))
            .or_else(|| b.tabs.iter().find(|t| t.workspace == ws).map(|t| t.id))
    };
    match target {
        Some(id) => activate(app, id),
        None => {
            let _ = open_tab_in(
                app,
                WebviewUrl::App(START_PAGE.into()),
                Some(ws.to_string()),
            );
        }
    }
    let _ = app.emit_to("ui", "toast", space_label(app, ws));
}

/// Make a new space inside Study or Life and switch to it. Without a name it's called
/// "Space 1", "Space 2"... and can be renamed afterwards.
fn create_space(app: &AppHandle, parent: &str, name: Option<&str>) -> Result<(), String> {
    if !WORKSPACES.contains(&parent) {
        return Err("Spaces go inside Study or Life".into());
    }
    let existing: Vec<String> = prefs(app)
        .spaces
        .iter()
        .filter(|sp| sp.parent == parent)
        .map(|sp| sp.name.to_lowercase())
        .collect();
    let name = match name.map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => n.chars().take(24).collect::<String>(),
        None => (1..)
            .map(|i| format!("Space {i}"))
            .find(|n| !existing.contains(&n.to_lowercase()))
            .unwrap_or_else(|| "Space".into()),
    };
    let base = match slug(&name) {
        b if b.is_empty() => "space".to_string(),
        b => b,
    };
    let mut id = format!("{parent}:{base}");
    let mut n = 2;
    while space_exists(app, &id) {
        id = format!("{parent}:{base}-{n}");
        n += 1;
    }
    let sp = Space {
        id: id.clone(),
        parent: parent.to_string(),
        name,
    };
    update_prefs(app, |p| p.spaces.push(sp));
    open_space(app, &id);
    Ok(())
}

fn rename_space(app: &AppHandle, id: &str, name: &str) -> Result<(), String> {
    let name: String = name.trim().chars().take(24).collect();
    if name.is_empty() {
        return Err("Give the space a name".into());
    }
    let mut found = false;
    update_prefs(app, |p| {
        if let Some(sp) = p.spaces.iter_mut().find(|sp| sp.id == id) {
            sp.name = name;
            found = true;
        }
    });
    if !found {
        return Err("Main can't be renamed".into());
    }
    emit_state(app);
    Ok(())
}

/// The drop-down list of spaces under the Study or Life button (a native menu, so it can
/// appear over websites).
fn popup_spaces(app: &AppHandle, parent: &str, x: f64, y: f64) -> tauri::Result<()> {
    if !WORKSPACES.contains(&parent) {
        return Ok(());
    }
    let p = prefs(app);
    let cur = app
        .state::<AppState>()
        .browser
        .lock()
        .unwrap()
        .workspace
        .clone();
    let mark = |id: &str, name: &str| {
        if cur == id {
            format!("✓  {name}")
        } else {
            format!("     {name}")
        }
    };
    let mut mb = MenuBuilder::new(app)
        .item(&MenuItemBuilder::with_id(format!("spc|{parent}"), mark(parent, "Main")).build(app)?);
    for sp in p.spaces.iter().filter(|sp| sp.parent == parent) {
        mb = mb.item(
            &MenuItemBuilder::with_id(
                format!("spc|{}", sp.id),
                mark(sp.id.as_str(), sp.name.as_str()),
            )
            .build(app)?,
        );
    }
    mb = mb
        .separator()
        .item(&MenuItemBuilder::with_id(format!("spcnew|{parent}"), "New Space").build(app)?);
    if let Some(sp) = p
        .spaces
        .iter()
        .find(|sp| sp.id == cur && sp.parent == parent)
    {
        mb = mb
            .item(
                &MenuItemBuilder::with_id(
                    format!("spcren|{}", sp.id),
                    format!("Rename “{}”…", sp.name),
                )
                .build(app)?,
            )
            .item(
                &MenuItemBuilder::with_id(
                    format!("spcdel|{}", sp.id),
                    format!("Delete “{}”", sp.name),
                )
                .build(app)?,
            );
    }
    let menu = mb.build()?;
    if let Some(w) = app.get_window("main") {
        w.popup_menu_at(&menu, LogicalPosition::new(x, y))?;
    }
    Ok(())
}

/// Delete a space; its tabs move to the main Study or Life space.
fn delete_space(app: &AppHandle, id: &str) {
    if WORKSPACES.contains(&id) {
        return;
    }
    let parent = parent_of(id).to_string();
    update_prefs(app, |p| p.spaces.retain(|sp| sp.id != id));
    let was_current = {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        for t in b.tabs.iter_mut().filter(|t| t.workspace == id) {
            t.workspace = parent.clone();
        }
        b.last_in.remove(id);
        if b.last_space.get(&parent).map(|s| s.as_str()) == Some(id) {
            b.last_space.remove(&parent);
        }
        b.workspace == id
    };
    if was_current {
        open_space(app, &parent);
    } else {
        emit_state(app);
    }
}

/// Split the current tab with the previous one, or unsplit.
fn toggle_split(app: &AppHandle) {
    let msg = {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        if b.showing_split().is_some() {
            b.split = None;
            None
        } else {
            let act = b.active;
            let ws = b.workspace.clone();
            let partner = b
                .previous
                .filter(|p| {
                    Some(*p) != act && b.tabs.iter().any(|t| t.id == *p && t.workspace == ws)
                })
                .or_else(|| b.visible().map(|t| t.id).find(|id| Some(*id) != act));
            match (act, partner) {
                (Some(a), Some(p)) => {
                    // keep tab-strip order: left pane is the earlier tab
                    let ia = b.tabs.iter().position(|t| t.id == a).unwrap_or(0);
                    let ip = b.tabs.iter().position(|t| t.id == p).unwrap_or(0);
                    b.split = Some(if ip < ia { (p, a) } else { (a, p) });
                    None
                }
                _ => Some("Open another tab to split with"),
            }
        }
    };
    if let Some(m) = msg {
        let _ = app.emit_to("ui", "toast", m);
    }
    refresh(app);
}

/// Opens the side panel showing `url` (creating the panel the first time).
fn show_panel(app: &AppHandle, url: &str) {
    let Ok(target) = Url::parse(url) else {
        return;
    };
    update_prefs(app, |p| {
        p.panel_open = true;
        p.panel_url = url.to_string();
    });
    match app.get_webview("panel") {
        None => {
            if let Some(window) = app.get_window("main") {
                let new_window_app = app.clone();
                let builder = WebviewBuilder::new("panel", WebviewUrl::External(target))
                    .initialization_script(SHARP_CANVAS_JS)
                    .on_new_window(move |url, _| handle_new_window(&new_window_app, url, None));
                #[cfg(target_os = "macos")]
                let builder = builder.user_agent(SAFARI_UA);
                let _ = window.add_child(
                    builder,
                    LogicalPosition::new(0.0, 80.0),
                    LogicalSize::new(geometry::PANEL_W, 600.0),
                );
            }
        }
        Some(panel) => {
            let loaded = app
                .state::<AppState>()
                .browser
                .lock()
                .unwrap()
                .panel_loaded
                .clone();
            if loaded.as_deref() != Some(url) {
                let _ = panel.navigate(target);
            }
        }
    }
    app.state::<AppState>().browser.lock().unwrap().panel_loaded = Some(url.to_string());
    refresh(app);
    if let Some(p) = app.get_webview("panel") {
        let _ = p.set_focus();
    }
}

fn hide_panel(app: &AppHandle) {
    update_prefs(app, |p| p.panel_open = false);
    refresh(app);
}

fn toggle_panel(app: &AppHandle) {
    let p = prefs(app);
    if p.panel_open {
        hide_panel(app);
    } else {
        show_panel(app, &p.panel_url);
    }
}

/// Sidebar icon clicked once: show it in the panel, or close the panel if it's already showing.
fn panel_click(app: &AppHandle, url: &str) {
    let p = prefs(app);
    if p.panel_open && p.panel_url == url {
        hide_panel(app);
    } else {
        show_panel(app, url);
    }
}

/// Pins a page to the sidebar (the current tab if no url is given).
fn add_panel_item(app: &AppHandle, url: Option<String>) -> Result<(), String> {
    let (url, title) = match url {
        Some(u) => {
            let t = short_title(&u);
            (u, t)
        }
        None => {
            let st = app.state::<AppState>();
            let b = st.browser.lock().unwrap();
            let t = b
                .active
                .and_then(|id| b.tabs.iter().find(|t| t.id == id))
                .ok_or("No tab open")?;
            (t.url.clone(), t.title.clone())
        }
    };
    if !url.starts_with("http") {
        return Err("Only websites can go in the sidebar".into());
    }
    let mut added = false;
    update_prefs(app, |p| {
        if !p.panels.iter().any(|x| x.url == url) {
            p.panels.push(PanelItem { url, title });
            added = true;
        }
    });
    let _ = app.emit_to(
        "ui",
        "toast",
        if added {
            "Added to sidebar"
        } else {
            "Already in sidebar"
        },
    );
    emit_state(app);
    Ok(())
}

/// Drag and drop: put tab `id` before tab `before` (or at the end of its workspace).
fn move_tab(app: &AppHandle, id: u32, before: Option<u32>) {
    {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        let Some(from) = b.tabs.iter().position(|t| t.id == id) else {
            return;
        };
        let tab = b.tabs.remove(from);
        let to = match before.and_then(|bid| b.tabs.iter().position(|t| t.id == bid)) {
            Some(i) => i,
            None => b
                .tabs
                .iter()
                .rposition(|t| t.workspace == tab.workspace)
                .map(|i| i + 1)
                .unwrap_or(b.tabs.len()),
        };
        b.tabs.insert(to, tab);
    }
    emit_state(app);
}

/// Drag and drop: a tab dropped on the left or right half of the page opens split view.
fn drop_split(app: &AppHandle, id: u32, side: &str) {
    let ok = {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        let ws = b.workspace.clone();
        let other = if b.active == Some(id) {
            b.previous
                .filter(|p| *p != id && b.tabs.iter().any(|t| t.id == *p && t.workspace == ws))
                .or_else(|| {
                    let found = b.visible().map(|t| t.id).find(|t| *t != id);
                    found
                })
        } else {
            b.active
        };
        match other {
            Some(o) => {
                b.split = Some(if side == "left" { (id, o) } else { (o, id) });
                true
            }
            None => false,
        }
    };
    if ok {
        activate(app, id);
    } else {
        let _ = app.emit_to("ui", "toast", "Open another tab to split with");
    }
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

/// Focuses an open tab showing one of Ascent's pages, or opens it.
fn open_app_page(app: &AppHandle, page: &str) {
    let existing = {
        let st = app.state::<AppState>();
        let b = st.browser.lock().unwrap();
        let found = b.visible().find(|t| t.url.contains(page)).map(|t| t.id);
        found
    };
    match existing {
        Some(id) => {
            activate(app, id);
            if let Some(wv) = app.get_webview(&label(id)) {
                let _ = wv.eval("location.reload()");
            }
        }
        None => {
            let _ = open_tab(app, WebviewUrl::App(page.into()));
        }
    }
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
    open_app_page(&app, "downloads.html");
}

#[tauri::command]
fn suggest(app: AppHandle, input: String) -> Vec<serde_json::Value> {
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
fn home_data(app: AppHandle) -> serde_json::Value {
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
fn allow_site(app: AppHandle, url: String) -> Result<(), String> {
    let u = Url::parse(&url).map_err(|e| e.to_string())?;
    let host = u.host_str().ok_or("No site in that address")?.to_string();
    app.state::<AppState>().allowed.lock().unwrap().insert(host);
    if let Some(wv) = active_webview(&app) {
        wv.navigate(u).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn sidebar(app: AppHandle, action: String, url: Option<String>) -> Result<(), String> {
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
fn space_menu(app: AppHandle, parent: String, x: f64, y: f64) -> Result<(), String> {
    popup_spaces(&app, &parent, x, y).map_err(|e| e.to_string())
}

// ---------- study lobby ----------

/// The lobby's saved data (null the first time) and the pages waiting in the inbox.
#[tauri::command]
fn study_load(app: AppHandle) -> serde_json::Value {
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
fn study_save(app: AppHandle, data: serde_json::Value) -> Result<(), String> {
    if !data.is_object() {
        return Err("Nothing to save".into());
    }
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
fn study_inbox_remove(app: AppHandle, url: String) {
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
fn recent_school_page(st: &AppState) -> String {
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
fn study_capture(app: &AppHandle, id: u32, url: &str) {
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
fn study_title(app: &AppHandle, url: &str, title: &str) {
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
async fn classroom_resources(app: AppHandle) -> Result<serde_json::Value, String> {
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
fn save_page_to_study(app: &AppHandle) -> &'static str {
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

#[tauri::command]
fn calendar_data(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AppState>();
    let cache = st.calendar.lock().unwrap().clone();
    let s = st.store.lock().unwrap();
    serde_json::json!({
        "feeds": s.prefs.calendars,
        "events": cache.events,
        "updated": cache.updated,
        "errors": cache.errors,
        "done": s.done_items,
    })
}

/// Add, remove, rename or recolour a calendar feed; "refresh" re-downloads them all.
#[tauri::command]
fn calendar_feed(
    app: AppHandle,
    action: String,
    id: Option<String>,
    name: Option<String>,
    url: Option<String>,
    color: Option<String>,
) -> Result<(), String> {
    match action.as_str() {
        "add" => {
            let url = url.unwrap_or_default().trim().to_string();
            if !(url.starts_with("https://")
                || url.starts_with("http://")
                || url.starts_with("webcal://"))
            {
                return Err("Paste the full link (it starts with https:// or webcal://)".into());
            }
            let name = name
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| short_title(&url.replace("webcal://", "https://")));
            // check it works before saving it
            fetch_feed(&url, &name)?;
            update_prefs(&app, |p| {
                let color = CAL_COLORS[p.calendars.len() % CAL_COLORS.len()].to_string();
                let id = format!("cal{}", now_ms());
                p.calendars.push(CalFeed {
                    id,
                    name,
                    url,
                    color,
                });
            });
        }
        "remove" => {
            let id = id.unwrap_or_default();
            update_prefs(&app, |p| p.calendars.retain(|c| c.id != id));
            app.state::<AppState>()
                .calendar
                .lock()
                .unwrap()
                .events
                .retain(|e| e.feed != id);
        }
        "edit" => {
            let id = id.unwrap_or_default();
            update_prefs(&app, |p| {
                if let Some(c) = p.calendars.iter_mut().find(|c| c.id == id) {
                    if let Some(n) = name.filter(|n| !n.trim().is_empty()) {
                        c.name = n.trim().chars().take(30).collect();
                    }
                    if let Some(col) = color.filter(|c| c.starts_with('#') && c.len() == 7) {
                        c.color = col;
                    }
                }
            });
        }
        "refresh" => {}
        _ => return Ok(()),
    }
    refresh_calendars_soon(&app);
    let _ = app.emit("calendar", ());
    Ok(())
}

/// The Google Apps Script that turns Classroom into a calendar feed (for the Copy button).
#[tauri::command]
fn classroom_script() -> &'static str {
    include_str!("../../tools/classroom-feed.gs")
}

#[tauri::command]
fn toggle_done(app: AppHandle, uid: String) -> bool {
    let st = app.state::<AppState>();
    let now_done = {
        let mut s = st.store.lock().unwrap();
        if let Some(i) = s.done_items.iter().position(|d| *d == uid) {
            s.done_items.remove(i);
            false
        } else {
            s.done_items.push(uid);
            let extra = s.done_items.len().saturating_sub(2000);
            s.done_items.drain(0..extra);
            true
        }
    };
    save_store(&st);
    now_done
}

/// Spaces inside Study/Life: switch, create, rename, delete.
#[tauri::command]
fn space(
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
fn resize(app: AppHandle, kind: String, value: f64, done: bool) {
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
fn tab_drag(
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
fn ui_action(app: AppHandle, action: String) {
    match action.as_str() {
        "study" | "life" => switch_workspace(&app, &action),
        "split" => toggle_split(&app),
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

// ---------- menu (Safari-style shortcuts that work even when a website has focus) ----------

fn build_menu(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str, accel: &str| {
        MenuItemBuilder::with_id(id, text)
            .accelerator(accel)
            .build(app)
    };
    let plain = |id: &str, text: &str| MenuItemBuilder::with_id(id, text).build(app);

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
        .item(&item(
            "new_private",
            "New Private Tab",
            "Shift+CmdOrCtrl+N",
        )?)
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
        .separator()
        .item(&item("find", "Find…", "CmdOrCtrl+F")?)
        .item(&item("find_next", "Find Next", "CmdOrCtrl+G")?)
        .item(&item("find_prev", "Find Previous", "Shift+CmdOrCtrl+G")?)
        .build()?;
    let mut accent_menu = SubmenuBuilder::new(app, "Accent Colour");
    for (id, name, _) in ACCENTS {
        accent_menu = accent_menu.item(&plain(*id, *name)?);
    }
    let appearance = SubmenuBuilder::new(app, "Appearance")
        .item(&plain("theme_auto", "Match System")?)
        .item(&plain("theme_light", "Light")?)
        .item(&plain("theme_dark", "Dark")?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("reload", "Reload Page", "CmdOrCtrl+R")?)
        .separator()
        .item(&item(
            "split",
            "Split View with Previous Tab",
            "Alt+CmdOrCtrl+S",
        )?)
        .item(&item("vertical", "Vertical Tabs", "Alt+CmdOrCtrl+V")?)
        .item(&item("panel", "Side Panel", "Shift+CmdOrCtrl+L")?)
        .item(&plain("rail", "Show or Hide Sidebar")?)
        .item(&item(
            "add_panel",
            "Add Page to Sidebar",
            "Shift+CmdOrCtrl+D",
        )?)
        .separator()
        .item(&appearance)
        .item(&accent_menu.build()?)
        .separator()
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
        .item(&item(
            "reopen_tab",
            "Reopen Last Closed Tab",
            "CmdOrCtrl+Shift+T",
        )?)
        .item(&item("show_library", "Show All History", "CmdOrCtrl+Y")?)
        .separator()
        .item(&plain("clear_data", "Clear Cache and Website Data…")?)
        .build()?;
    let develop = SubmenuBuilder::new(app, "Develop")
        .item(&plain(
            "toggle_ua",
            "Identify as Safari (on/off, new tabs)",
        )?)
        .build()?;
    let bookmarks = SubmenuBuilder::new(app, "Bookmarks")
        .item(&item("bookmark", "Add or Remove Bookmark", "CmdOrCtrl+D")?)
        .item(&item(
            "save_study",
            "Save Page to Study Resources",
            "Shift+CmdOrCtrl+S",
        )?)
        .item(&item(
            "show_bookmarks",
            "Show Bookmarks",
            "Alt+CmdOrCtrl+B",
        )?)
        .build()?;
    let workspaces = SubmenuBuilder::new(app, "Workspace")
        .item(&item("ws_study", "Study", "Alt+CmdOrCtrl+1")?)
        .item(&item("open_study", "Study Lobby", "Shift+CmdOrCtrl+H")?)
        .item(&item("ws_life", "Life", "Alt+CmdOrCtrl+2")?)
        .separator()
        .item(&plain(
            "focus_toggle",
            "Block Distractions in Study (on/off)",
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
            &app_menu,
            &file,
            &edit,
            &view,
            &history,
            &bookmarks,
            &workspaces,
            &window,
            &develop,
        ])
        .build()?;
    app.set_menu(menu)?;

    app.on_menu_event(|app, event| {
        let id = event.id().as_ref().to_string();
        match id.as_str() {
            "new_tab" => {
                let _ = open_tab(app, WebviewUrl::App(START_PAGE.into()));
                focus_address(app);
            }
            "open_location" => focus_address(app),
            "new_private" => {
                let _ = open_tab_with(app, WebviewUrl::App("private.html".into()), None, true);
                focus_address(app);
            }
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
            "show_library" | "show_bookmarks" => open_app_page(app, "library.html"),
            "show_downloads" => open_app_page(app, "downloads.html"),
            "open_study" => open_app_page(app, "study.html"),
            // Find in page: a small find bar inside the page itself (ui/find.js). Sites with their
            // own Cmd+F (Google Docs, Sheets) handle the key first and keep theirs.
            "find" | "find_next" | "find_prev" => {
                if let Some(wv) = active_webview(app) {
                    let _ = wv.set_focus();
                    let js = match id.as_str() {
                        "find" => FIND_JS.to_string(),
                        "find_next" => format!("window.__ascentFind ? window.__ascentFind.next(1) : (function(){{{FIND_JS}}})()"),
                        _ => format!("window.__ascentFind ? window.__ascentFind.next(-1) : (function(){{{FIND_JS}}})()"),
                    };
                    let _ = wv.eval(js);
                }
            }
            "save_study" => {
                let msg = save_page_to_study(app);
                let _ = app.emit_to("ui", "toast", msg);
            }
            "reopen_tab" => {
                let last = app.state::<AppState>().browser.lock().unwrap().closed.pop();
                match last {
                    Some((u, ws)) => {
                        let _ = open_tab_in(app, restore_target(&u), Some(ws));
                    }
                    None => {
                        let _ = app.emit_to("ui", "toast", "No closed tabs to reopen");
                    }
                }
            }
            "split" => toggle_split(app),
            "vertical" => {
                update_prefs(app, |p| p.vertical_tabs = !p.vertical_tabs);
                refresh(app);
            }
            "panel" => toggle_panel(app),
            "rail" => {
                update_prefs(app, |p| p.rail = !p.rail);
                refresh(app);
            }
            "add_panel" => {
                if let Err(e) = add_panel_item(app, None) {
                    let _ = app.emit_to("ui", "toast", e);
                }
            }
            "ws_study" => switch_workspace(app, "study"),
            "ws_life" => switch_workspace(app, "life"),
            "clear_data" => {
                // ask twice: this signs you out of every site
                let armed = {
                    let st = app.state::<AppState>();
                    let mut b = st.browser.lock().unwrap();
                    let ok = b.clear_armed.is_some_and(|t| now_ms() - t < 6000);
                    b.clear_armed = if ok { None } else { Some(now_ms()) };
                    ok
                };
                if !armed {
                    let _ = app.emit_to(
                        "ui",
                        "toast",
                        "Choose Clear Cache again within 6 s to confirm: it signs you out of every site",
                    );
                } else {
                    let ids: Vec<u32> = app
                        .state::<AppState>()
                        .browser
                        .lock()
                        .unwrap()
                        .tabs
                        .iter()
                        .map(|t| t.id)
                        .collect();
                    // every tab shares one website data store, so one call clears it all
                    let cleared = ids
                        .first()
                        .and_then(|id| app.get_webview(&label(*id)))
                        .map(|wv| wv.clear_all_browsing_data().is_ok())
                        .unwrap_or(false);
                    for id in ids {
                        if let Some(wv) = app.get_webview(&label(id)) {
                            let _ = wv.eval("location.reload()");
                        }
                    }
                    let _ = app.emit_to(
                        "ui",
                        "toast",
                        if cleared { "Cache and website data cleared" } else { "Couldn't clear website data" },
                    );
                }
            }
            "toggle_ua" => {
                let on = !prefs(app).safari_ua;
                update_prefs(app, |p| p.safari_ua = on);
                let _ = app.emit_to(
                    "ui",
                    "toast",
                    if on { "New tabs identify as Safari" } else { "New tabs use WebKit's own identity" },
                );
            }
            "focus_toggle" => {
                let on = !prefs(app).focus_block;
                update_prefs(app, |p| p.focus_block = on);
                let _ = app.emit_to(
                    "ui",
                    "toast",
                    if on {
                        "Distraction blocking on in Study"
                    } else {
                        "Distraction blocking off"
                    },
                );
            }
            "theme_auto" | "theme_light" | "theme_dark" => {
                let t = id.trim_start_matches("theme_").to_string();
                update_prefs(app, |p| p.theme = t);
                apply_theme(app);
                emit_state(app);
            }
            a if a.starts_with("accent_") => {
                if let Some((_, _, hex)) = ACCENTS.iter().find(|(i, _, _)| *i == a) {
                    update_prefs(app, |p| p.accent = hex.to_string());
                    emit_state(app);
                }
            }
            "next_tab" => cycle(app, 1),
            "prev_tab" => cycle(app, -1),
            "print" => {
                if let Some(wv) = active_webview(app) {
                    if wv.print().is_err() {
                        let _ =
                            app.emit_to("ui", "toast", "Printing isn't available for this page");
                    }
                }
            }
            t if t.starts_with("spc|") => open_space(app, &t[4..]),
            t if t.starts_with("spcnew|") => {
                let _ = create_space(app, &t[7..], None);
            }
            t if t.starts_with("spcren|") => {
                let _ = app.emit_to("ui", "rename-space", t[7..].to_string());
            }
            t if t.starts_with("spcdel|") => delete_space(app, &t[7..]),
            t if t.starts_with("tab_") => {
                let n: usize = t[4..].parse().unwrap_or(1);
                let target = {
                    let st = app.state::<AppState>();
                    let b = st.browser.lock().unwrap();
                    let ids: Vec<u32> = b.visible().map(|t| t.id).collect();
                    // Safari-style: Cmd+9 always means the last tab
                    if n == 9 {
                        ids.last().copied()
                    } else {
                        ids.get(n - 1).copied()
                    }
                };
                if let Some(t) = target {
                    activate(app, t);
                }
            }
            _ => {}
        }
    });
    Ok(())
}

// ---------- start ----------

fn main() {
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
            });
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

            build_menu(&handle)?;

            let window = WindowBuilder::new(&handle, "main")
                .title("Ascent")
                .inner_size(1280.0, 820.0)
                .min_inner_size(640.0, 400.0)
                .build()?;
            apply_theme(&handle);

            let size = window
                .inner_size()?
                .to_logical::<f64>(window.scale_factor()?);
            window.add_child(
                WebviewBuilder::new("ui", WebviewUrl::App("index.html".into())),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(size.width, size.height),
            )?;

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

            let resize_handle = handle.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } = event {
                    refresh(&resize_handle);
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
            show_downloads,
            suggest,
            home_data,
            allow_site,
            ui_action,
            sidebar,
            tab_drag,
            resize,
            space,
            space_menu,
            calendar_data,
            calendar_feed,
            toggle_done,
            classroom_script,
            study_load,
            study_save,
            study_inbox_remove,
            classroom_resources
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
