//! Tabs: opening, closing, switching, workspaces and spaces, split view, the side panel and sidebar.

use super::*;

// ---------- tabs ----------

/// Runs `f` on the window's thread after whatever is running now has returned. Plain
/// run_on_main_thread runs it immediately when called on that thread, and inside a WebView2
/// callback (new-window requests, shortcuts, navigation) creating a webview then deadlocks
/// on Windows.
pub(crate) fn later(app: &AppHandle, f: impl FnOnce() + Send + 'static) {
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = app.run_on_main_thread(f);
    });
}

pub(crate) fn handle_new_window_from(
    app: &AppHandle,
    url: Url,
    workspace: Option<String>,
    private: bool,
) -> NewWindowResponse<tauri::Wry> {
    if !private || is_auth_popup(&url) {
        return handle_new_window(app, url, workspace);
    }
    let h = app.clone();
    later(app, move || {
        let _ = open_tab_with(&h, WebviewUrl::External(url), workspace, true);
    });
    NewWindowResponse::Deny
}

pub(crate) fn handle_new_window(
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
    later(app, move || {
        let _ = open_tab_in(&h, WebviewUrl::External(url), workspace);
    });
    NewWindowResponse::Deny
}

pub(crate) fn open_tab(app: &AppHandle, target: WebviewUrl) -> Result<u32, String> {
    open_tab_in(app, target, None)
}

/// Opens a tab in the given workspace (default: the current one) and shows it.
pub(crate) fn open_tab_in(
    app: &AppHandle,
    target: WebviewUrl,
    workspace: Option<String>,
) -> Result<u32, String> {
    open_tab_with(app, target, workspace, false)
}

pub(crate) fn tab_is_private(app: &AppHandle, id: u32) -> bool {
    app.state::<AppState>()
        .browser
        .lock()
        .unwrap()
        .tabs
        .iter()
        .any(|t| t.id == id && t.private)
}

/// Opens a tab; a private one keeps its cookies and sign-ins in memory only and leaves no history.
pub(crate) fn open_tab_with(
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
            asleep: false,
            seen: now_ms(),
        });
        id
    };
    build_tab_webview(app, id, target, private)?;
    activate(app, id);
    Ok(id)
}

/// Makes the web view for an existing tab: a new one, or a sleeping one waking up.
pub(crate) fn build_tab_webview(
    app: &AppHandle,
    id: u32,
    target: WebviewUrl,
    private: bool,
) -> Result<(), String> {
    let window = app.get_window("main").ok_or("main window missing")?;

    let new_window_app = app.clone();
    let nav_app = app.clone();
    let builder = WebviewBuilder::new(label(id), target)
        .incognito(private)
        // Windows: WebView2's own Ctrl+= / Ctrl+- / Ctrl+0 and Ctrl+scroll zoom (zoom.rs). Not on
        // the Mac, where this would add a script that can't reach Ascent from websites anyway
        .zoom_hotkeys_enabled(cfg!(windows))
        .initialization_script(SHARP_CANVAS_JS)
        // Phishing, malware and Study-focus check before every page loads
        .on_navigation(move |url| {
            match block_reason(&nav_app, Some(id), url).and_then(|k| blocked_page(url, k)) {
                Some(page) => {
                    println!("[protection] blocked {url}");
                    let h = nav_app.clone();
                    later(&nav_app, move || {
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
                                .and_then(|mut s| s.next_back())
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
                if success {
                    if let Some(p) = path.as_ref().or(planned.as_ref()) {
                        mark_from_internet(p, url.as_str());
                    }
                }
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

    let wv = window
        .add_child(
            builder,
            LogicalPosition::new(0.0, 80.0),
            LogicalSize::new(800.0, 600.0),
        )
        .map_err(|e| e.to_string())?;
    winkeys::hook(app, &wv);
    adblock::hook(app, &wv);
    zoom::restore(&wv, id);
    Ok(())
}

pub(crate) fn active_webview(app: &AppHandle) -> Option<tauri::Webview> {
    let id = app.state::<AppState>().browser.lock().unwrap().active?;
    app.get_webview(&label(id))
}

/// Shows a tab (switching to its workspace if needed) and focuses it.
pub(crate) fn activate(app: &AppHandle, id: u32) {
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
        let now = now_ms();
        let was = b.active;
        let mut wake = None;
        for t in b.tabs.iter_mut() {
            if Some(t.id) == was || t.id == id {
                t.seen = now;
            }
            if t.id == id && t.asleep {
                t.asleep = false;
                wake = Some((t.url.clone(), t.private));
            }
        }
        if let Some((url, private)) = wake {
            // after whatever called this returns (it may be a WebView2 callback, where making a
            // web view deadlocks on Windows)
            let h = app.clone();
            later(app, move || {
                if h.get_webview(&label(id)).is_none() {
                    let _ = build_tab_webview(&h, id, restore_target(&url), private);
                }
                refresh(&h);
                if let Some(wv) = h.get_webview(&label(id)) {
                    let _ = wv.set_focus();
                }
            });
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

pub(crate) fn close(app: &AppHandle, id: u32) {
    let (next, ws) = {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        let Some(pos) = b.tabs.iter().position(|t| t.id == id) else {
            return;
        };
        let gone = b.tabs.remove(pos);
        zoom::forget(id);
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
            neighbour_after_close(&b.tabs, pos, &ws)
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
pub(crate) fn cycle(app: &AppHandle, step: i32) {
    let target = {
        let st = app.state::<AppState>();
        let b = st.browser.lock().unwrap();
        let ids: Vec<u32> = b.visible().map(|t| t.id).collect();
        cycle_target(&ids, b.active, step)
    };
    if let Some(t) = target {
        activate(app, t);
    }
}

pub(crate) fn space_exists(app: &AppHandle, ws: &str) -> bool {
    WORKSPACES.contains(&ws) || prefs(app).spaces.iter().any(|sp| sp.id == ws)
}

/// "Study", "Study · Physics"
pub(crate) fn space_label(app: &AppHandle, ws: &str) -> String {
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
pub(crate) fn switch_workspace(app: &AppHandle, ws: &str) {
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
pub(crate) fn open_space(app: &AppHandle, ws: &str) {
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
pub(crate) fn create_space(
    app: &AppHandle,
    parent: &str,
    name: Option<&str>,
) -> Result<(), String> {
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

pub(crate) fn rename_space(app: &AppHandle, id: &str, name: &str) -> Result<(), String> {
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
pub(crate) fn popup_spaces(app: &AppHandle, parent: &str, x: f64, y: f64) -> tauri::Result<()> {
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
pub(crate) fn delete_space(app: &AppHandle, id: &str) {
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
pub(crate) fn toggle_split(app: &AppHandle) {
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
pub(crate) fn show_panel(app: &AppHandle, url: &str) {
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
                    .zoom_hotkeys_enabled(cfg!(windows))
                    .initialization_script(SHARP_CANVAS_JS)
                    .on_new_window(move |url, _| handle_new_window(&new_window_app, url, None));
                #[cfg(target_os = "macos")]
                let builder = builder.user_agent(SAFARI_UA);
                if let Ok(wv) = window.add_child(
                    builder,
                    LogicalPosition::new(0.0, 80.0),
                    LogicalSize::new(geometry::PANEL_W, 600.0),
                ) {
                    winkeys::hook(app, &wv);
                }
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

pub(crate) fn hide_panel(app: &AppHandle) {
    update_prefs(app, |p| p.panel_open = false);
    refresh(app);
}

pub(crate) fn toggle_panel(app: &AppHandle) {
    let p = prefs(app);
    if p.panel_open {
        hide_panel(app);
    } else {
        show_panel(app, &p.panel_url);
    }
}

/// Sidebar icon clicked once: show it in the panel, or close the panel if it's already showing.
pub(crate) fn panel_click(app: &AppHandle, url: &str) {
    let p = prefs(app);
    if p.panel_open && p.panel_url == url {
        hide_panel(app);
    } else {
        show_panel(app, url);
    }
}

/// Pins a page to the sidebar (the current tab if no url is given).
pub(crate) fn add_panel_item(app: &AppHandle, url: Option<String>) -> Result<(), String> {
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
pub(crate) fn move_tab(app: &AppHandle, id: u32, before: Option<u32>) {
    {
        let st = app.state::<AppState>();
        let mut b = st.browser.lock().unwrap();
        reorder(&mut b.tabs, id, before);
    }
    emit_state(app);
}

/// Drag and drop: a tab dropped on the left or right half of the page opens split view.
pub(crate) fn drop_split(app: &AppHandle, id: u32, side: &str) {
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

pub(crate) fn focus_address(app: &AppHandle) {
    if let Some(ui) = app.get_webview("ui") {
        let _ = ui.set_focus();
    }
    let _ = app.emit_to("ui", "focus-address", ());
}

pub(crate) fn toggle_bookmark_active(app: &AppHandle) -> bool {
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
pub(crate) fn open_app_page(app: &AppHandle, page: &str) {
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

// ---------- pure tab-strip rules (tested below) ----------

/// After closing the tab that was at `pos` (already removed from `tabs`): the tab to show next,
/// the neighbour in the same workspace (the one that slid into its place, else the one before).
pub(crate) fn neighbour_after_close(tabs: &[Tab], pos: usize, ws: &str) -> Option<u32> {
    let same: Vec<u32> = tabs
        .iter()
        .filter(|t| t.workspace == ws)
        .map(|t| t.id)
        .collect();
    let before = tabs[..pos.min(tabs.len())]
        .iter()
        .filter(|t| t.workspace == ws)
        .count();
    same.get(before).or_else(|| same.last()).copied()
}

/// Ctrl+Tab / Ctrl+Shift+Tab: the next or previous of `ids`, wrapping around.
pub(crate) fn cycle_target(ids: &[u32], active: Option<u32>, step: i32) -> Option<u32> {
    if ids.is_empty() {
        return None;
    }
    let cur = ids.iter().position(|id| Some(*id) == active).unwrap_or(0) as i32;
    Some(ids[(cur + step).rem_euclid(ids.len() as i32) as usize])
}

/// Drag to reorder: puts tab `id` before tab `before`, or last in its workspace.
pub(crate) fn reorder(tabs: &mut Vec<Tab>, id: u32, before: Option<u32>) {
    let Some(from) = tabs.iter().position(|t| t.id == id) else {
        return;
    };
    let tab = tabs.remove(from);
    let to = match before.and_then(|bid| tabs.iter().position(|t| t.id == bid)) {
        Some(i) => i,
        None => tabs
            .iter()
            .rposition(|t| t.workspace == tab.workspace)
            .map(|i| i + 1)
            .unwrap_or(tabs.len()),
    };
    tabs.insert(to, tab);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(id: u32, ws: &str) -> Tab {
        Tab {
            id,
            url: format!("https://example.com/{id}"),
            title: String::new(),
            loading: false,
            workspace: ws.into(),
            private: false,
            asleep: false,
            seen: 0,
        }
    }
    fn ids(tabs: &[Tab]) -> Vec<u32> {
        tabs.iter().map(|t| t.id).collect()
    }

    #[test]
    fn closing_shows_the_neighbour_in_the_same_workspace() {
        // study: 1 2 3, life: 4. Close 2 (at 1): 3 slides in.
        let tabs = vec![t(1, "study"), t(3, "study"), t(4, "life")];
        assert_eq!(neighbour_after_close(&tabs, 1, "study"), Some(3));
        // close the last study tab (3 at 2): the one before it
        let tabs = vec![t(1, "study"), t(2, "study"), t(4, "life")];
        assert_eq!(neighbour_after_close(&tabs, 2, "study"), Some(2));
        // tabs of another workspace in between don't count
        let tabs = vec![t(1, "study"), t(4, "life"), t(5, "study")];
        assert_eq!(neighbour_after_close(&tabs, 1, "study"), Some(5));
        // nothing left in that workspace
        let tabs = vec![t(4, "life")];
        assert_eq!(neighbour_after_close(&tabs, 0, "study"), None);
    }

    #[test]
    fn cycling_wraps_around() {
        assert_eq!(cycle_target(&[1, 2, 3], Some(3), 1), Some(1));
        assert_eq!(cycle_target(&[1, 2, 3], Some(1), -1), Some(3));
        assert_eq!(cycle_target(&[1, 2, 3], Some(2), 1), Some(3));
        assert_eq!(cycle_target(&[1, 2, 3], None, 1), Some(2));
        assert_eq!(cycle_target(&[], Some(1), 1), None);
    }

    #[test]
    fn reordering_by_drag() {
        let mut tabs = vec![t(1, "study"), t(2, "study"), t(3, "life"), t(4, "study")];
        reorder(&mut tabs, 4, Some(1));
        assert_eq!(ids(&tabs), vec![4, 1, 2, 3]);
        // dropped at the end: last in its own workspace, not after another workspace's tabs
        reorder(&mut tabs, 4, None);
        assert_eq!(ids(&tabs), vec![1, 2, 4, 3]);
        reorder(&mut tabs, 99, Some(1)); // unknown tab: nothing happens
        assert_eq!(ids(&tabs), vec![1, 2, 4, 3]);
    }
}
