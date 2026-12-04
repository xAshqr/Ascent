//! Shortcuts on Windows.
//!
//! On the Mac, the menu bar's shortcuts work even while a website has focus. On Windows the
//! keys go to the WebView2 page instead and the menu never sees them, so every webview (the
//! toolbar, each tab, the side panel) gets a handler for WebView2's AcceleratorKeyPressed event
//! that runs the same actions as the menu. Cmd becomes Ctrl: the shortcuts come from the menu
//! itself ("CmdOrCtrl+T" is Ctrl+T here), plus a few Windows habits like Ctrl+Tab and F5.
//! Copy, paste, undo and select all aren't touched: the page handles those as usual.

use super::*;

/// (ctrl, shift, alt, virtual key) for an accelerator like "Shift+CmdOrCtrl+G", or None for keys
/// this doesn't handle.
pub(crate) fn parse_accel(accel: &str) -> Option<(bool, bool, bool, u32)> {
    let (mut ctrl, mut shift, mut alt) = (false, false, false);
    let mut key = None;
    for part in accel.split('+') {
        match part.trim().to_ascii_lowercase().as_str() {
            "cmdorctrl" | "commandorcontrol" | "ctrl" | "control" | "cmd" | "command" => {
                ctrl = true
            }
            "shift" => shift = true,
            "alt" | "option" => alt = true,
            k => key = Some(k.to_string()),
        }
    }
    let k = key?;
    let vk = match k.as_str() {
        s if s.len() == 1 && s.as_bytes()[0].is_ascii_alphanumeric() => {
            s.as_bytes()[0].to_ascii_uppercase() as u32
        }
        "[" => 0xDB,   // VK_OEM_4
        "]" => 0xDD,   // VK_OEM_6
        "tab" => 0x09, // VK_TAB
        "f4" => 0x73,
        "f5" => 0x74,
        "left" => 0x25,
        "right" => 0x27,
        _ => return None,
    };
    Some((ctrl, shift, alt, vk))
}

/// Windows habits on top of the menu's shortcuts.
const EXTRA: &[(&str, &str)] = &[
    ("next_tab", "Ctrl+Tab"),
    ("prev_tab", "Ctrl+Shift+Tab"),
    ("reload", "F5"),
    ("close_tab", "Ctrl+F4"),
    ("back", "Alt+Left"),
    ("forward", "Alt+Right"),
    ("show_library", "Ctrl+H"),
    ("show_downloads", "Ctrl+J"),
];

/// Which menu action a key press means, given the menu's (id, accelerator) list.
pub(crate) fn action_for(
    menu: &[(String, String)],
    ctrl: bool,
    shift: bool,
    alt: bool,
    vk: u32,
) -> Option<String> {
    menu.iter()
        .map(|(id, a)| (id.as_str(), a.as_str()))
        .chain(EXTRA.iter().copied())
        .find(|(_, a)| parse_accel(a) == Some((ctrl, shift, alt, vk)))
        .map(|(id, _)| id.to_string())
}

/// Every (id, accelerator) the menu was built with (filled in by build_menu).
pub(crate) static MENU_KEYS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

/// Adds the shortcut handler to a webview. Does nothing outside Windows.
#[cfg(not(windows))]
pub(crate) fn hook(_app: &AppHandle, _wv: &tauri::Webview) {}

#[cfg(windows)]
pub(crate) fn hook(app: &AppHandle, wv: &tauri::Webview) {
    use webview2_com::{AcceleratorKeyPressedEventHandler, Microsoft::Web::WebView2::Win32::*};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};

    let app = app.clone();
    let label = wv.label().to_string();
    let _ = wv.with_webview(move |pw| unsafe {
        let controller = pw.controller();
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            args.KeyEventKind(&mut kind)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN
            {
                return Ok(());
            }
            let mut vk = 0u32;
            args.VirtualKey(&mut vk)?;
            let down = |k: u16| GetKeyState(k as i32) < 0;
            let (ctrl, shift, alt) = (down(VK_CONTROL.0), down(VK_SHIFT.0), down(VK_MENU.0));
            if !ctrl && !alt && vk != 0x74 {
                return Ok(());
            }
            let menu = MENU_KEYS.lock().unwrap().clone();
            let Some(id) = action_for(&menu, ctrl, shift, alt, vk) else {
                return Ok(());
            };
            // Google Docs and Sheets have their own Find: let them keep Ctrl+F
            if id.starts_with("find") {
                let own_find = app
                    .get_webview(&label)
                    .and_then(|w| w.url().ok())
                    .and_then(|u| u.host_str().map(|h| h == "docs.google.com"))
                    .unwrap_or(false);
                if own_find {
                    return Ok(());
                }
            }
            args.SetHandled(true)?;
            // holding the keys down: don't open twenty tabs
            let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
            args.PhysicalKeyStatus(&mut status)?;
            if status.WasKeyDown.as_bool() && !id.ends_with("_tab") {
                return Ok(());
            }
            // Queue the action from another thread so it runs after this WebView2 callback has
            // returned. Called from here, run_on_main_thread runs it immediately, inside the
            // callback, and creating a webview there (Ctrl+T) deadlocks WebView2.
            let app2 = app.clone();
            std::thread::spawn(move || {
                let app3 = app2.clone();
                let _ = app2.run_on_main_thread(move || menu::run_action(&app3, &id));
            });
            Ok(())
        }));
        let mut token = 0i64;
        let _ = controller.add_AcceleratorKeyPressed(&handler, &mut token);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmd_becomes_ctrl() {
        assert_eq!(
            parse_accel("CmdOrCtrl+T"),
            Some((true, false, false, 'T' as u32))
        );
        assert_eq!(
            parse_accel("Shift+CmdOrCtrl+1"),
            Some((true, true, false, '1' as u32))
        );
        assert_eq!(
            parse_accel("Alt+CmdOrCtrl+L"),
            Some((true, false, true, 'L' as u32))
        );
        assert_eq!(parse_accel("CmdOrCtrl+["), Some((true, false, false, 0xDB)));
        assert_eq!(parse_accel("F5"), Some((false, false, false, 0x74)));
    }

    #[test]
    fn finds_menu_and_windows_extras() {
        let menu = vec![
            ("new_tab".to_string(), "CmdOrCtrl+T".to_string()),
            ("reopen_tab".to_string(), "CmdOrCtrl+Shift+T".to_string()),
            ("ws_study".to_string(), "Shift+CmdOrCtrl+1".to_string()),
        ];
        assert_eq!(
            action_for(&menu, true, false, false, 'T' as u32).as_deref(),
            Some("new_tab")
        );
        assert_eq!(
            action_for(&menu, true, true, false, 'T' as u32).as_deref(),
            Some("reopen_tab")
        );
        assert_eq!(
            action_for(&menu, true, true, false, '1' as u32).as_deref(),
            Some("ws_study")
        );
        assert_eq!(
            action_for(&menu, true, false, false, 0x09).as_deref(),
            Some("next_tab")
        );
        assert_eq!(
            action_for(&menu, false, false, false, 0x74).as_deref(),
            Some("reload")
        );
        // Ctrl+C is the page's
        assert_eq!(action_for(&menu, true, false, false, 'C' as u32), None);
    }
}
