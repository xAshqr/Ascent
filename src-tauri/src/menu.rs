//! The menu bar and its shortcuts (Safari-style, working even when a website has focus).

use super::*;

// ---------- menu (Safari-style shortcuts that work even when a website has focus) ----------

pub(crate) fn build_menu(app: &AppHandle) -> tauri::Result<()> {
    winkeys::MENU_KEYS.lock().unwrap().clear();
    let item = |id: &str, text: &str, accel: &str| {
        // the same shortcuts as Ctrl keys inside webviews on Windows (winkeys.rs)
        winkeys::MENU_KEYS
            .lock()
            .unwrap()
            .push((id.to_string(), accel.to_string()));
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
        // not the built-in Quit: the gate decides whether Ascent may close (gate.rs)
        .item(&item("quit", "Quit Ascent", "CmdOrCtrl+Q")?)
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
        .paste();
    // WebView2 does Ctrl+Shift+V by itself on Windows (paste.rs)
    #[cfg(not(windows))]
    let edit = edit.item(&item(
        "paste_plain",
        "Paste and Match Style",
        "Shift+CmdOrCtrl+V",
    )?);
    let edit = edit
        .select_all()
        .separator()
        .item(&item("find", "Find…", "CmdOrCtrl+F")?)
        .item(&item("find_next", "Find Next", "CmdOrCtrl+G")?)
        .item(&item("find_prev", "Find Previous", "Shift+CmdOrCtrl+G")?)
        .build()?;
    let mut accent_menu = SubmenuBuilder::new(app, "Accent Colour");
    for (id, name, _) in ACCENTS {
        accent_menu = accent_menu.item(&plain(id, name)?);
    }
    let appearance = SubmenuBuilder::new(app, "Appearance")
        .item(&plain("theme_auto", "Match System")?)
        .item(&plain("theme_light", "Light")?)
        .item(&plain("theme_dark", "Dark")?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("reload", "Reload Page", "CmdOrCtrl+R")?)
        .separator()
        // zoom.rs; with no shortcut rather than no menu if a key name isn't understood
        .item(&item("zoom_in", "Zoom In", "CmdOrCtrl+=").or_else(|_| plain("zoom_in", "Zoom In"))?)
        .item(
            &item("zoom_out", "Zoom Out", "CmdOrCtrl+-")
                .or_else(|_| plain("zoom_out", "Zoom Out"))?,
        )
        .item(&item("zoom_reset", "Actual Size", "CmdOrCtrl+0")?)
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
        .item(&plain("toggle_ads", "Block Ads (on/off, new tabs)")?)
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
        .item(&item("ws_study", "Study", "Shift+CmdOrCtrl+1")?)
        .item(&item("open_study", "Study Lobby", "Shift+CmdOrCtrl+H")?)
        .item(&item("ws_life", "Life", "Shift+CmdOrCtrl+2")?)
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
    // On Windows the menu bar isn't shown (it looks out of place there); its shortcuts still work
    // through winkeys.rs
    #[cfg(not(windows))]
    app.set_menu(menu)?;
    #[cfg(windows)]
    let _ = menu;

    app.on_menu_event(|app, event| run_action(app, event.id().as_ref()));
    Ok(())
}

/// What a menu item (or its shortcut) does.
pub(crate) fn run_action(app: &AppHandle, id: &str) {
    {
        match id {
            "quit" => {
                if gate::may_quit(app) {
                    app.exit(0);
                }
            }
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
            "zoom_in" => zoom::zoom_active(app, 1),
            "zoom_out" => zoom::zoom_active(app, -1),
            "zoom_reset" => zoom::zoom_active(app, 0),
            #[cfg(not(windows))]
            "paste_plain" => paste::paste_plain(app),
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
                    let js = match id {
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
                        if cleared {
                            "Cache and website data cleared"
                        } else {
                            "Couldn't clear website data"
                        },
                    );
                }
            }
            "toggle_ua" => {
                let on = !prefs(app).safari_ua;
                update_prefs(app, |p| p.safari_ua = on);
                let _ = app.emit_to(
                    "ui",
                    "toast",
                    if on {
                        "New tabs identify as Safari"
                    } else {
                        "New tabs use WebKit's own identity"
                    },
                );
            }
            "toggle_ads" => {
                let on = !prefs(app).ad_block;
                update_prefs(app, |p| p.ad_block = on);
                let _ = app.emit_to(
                    "ui",
                    "toast",
                    if !cfg!(windows) {
                        "Ad blocking only works on Windows for now"
                    } else if on {
                        "Ads blocked in new tabs"
                    } else {
                        "Ads allowed in new tabs"
                    },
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
    }
}
