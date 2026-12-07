//! Page zoom, per tab: View → Zoom In (⌘=), Zoom Out (⌘−), Actual Size (⌘0).
//!
//! On the Mac, WebKit has no zoom keys of its own, so the menu does it. On Windows, WebView2
//! zooms by itself (Ctrl+= / Ctrl+− / Ctrl+0 and Ctrl+scroll), switched on with
//! zoom_hotkeys_enabled where the tabs are made; only Ctrl+0 comes through here as well.

use super::*;

/// The steps, like Safari and Chrome.
const LEVELS: &[f64] = &[
    0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0,
];
const MIN: f64 = 0.5;
const MAX: f64 = 3.0;

/// Tabs that aren't at 100%: (tab id, zoom).
static ZOOM: Mutex<Vec<(u32, f64)>> = Mutex::new(Vec::new());

/// The next zoom from `current`: up a step (dir > 0), down a step (dir < 0) or back to 100% (0).
pub(crate) fn step(current: f64, dir: i32) -> f64 {
    if dir > 0 {
        LEVELS
            .iter()
            .copied()
            .find(|l| *l > current + 0.001)
            .unwrap_or(MAX)
    } else if dir < 0 {
        LEVELS
            .iter()
            .rev()
            .copied()
            .find(|l| *l < current - 0.001)
            .unwrap_or(MIN)
    } else {
        1.0
    }
}

fn current(id: u32) -> f64 {
    ZOOM.lock()
        .unwrap()
        .iter()
        .find(|(t, _)| *t == id)
        .map(|(_, z)| *z)
        .unwrap_or(1.0)
}

fn remember(id: u32, zoom: f64) {
    let mut z = ZOOM.lock().unwrap();
    z.retain(|(t, _)| *t != id);
    if (zoom - 1.0).abs() > 0.001 {
        z.push((id, zoom));
    }
}

/// Zooms the current tab in (dir > 0), out (dir < 0) or back to 100% (0).
pub(crate) fn zoom_active(app: &AppHandle, dir: i32) {
    let Some(id) = app.state::<AppState>().browser.lock().unwrap().active else {
        return;
    };
    let Some(wv) = app.get_webview(&label(id)) else {
        return;
    };
    let zoom = step(current(id), dir);
    if wv.set_zoom(zoom).is_err() {
        let _ = app.emit_to("ui", "toast", "This page can't be zoomed");
        return;
    }
    remember(id, zoom);
    let _ = app.emit_to(
        "ui",
        "toast",
        format!("Zoom {}%", (zoom * 100.0).round() as i64),
    );
}

/// A sleeping tab that wakes up gets a fresh web view: give it back its zoom.
pub(crate) fn restore(wv: &tauri::Webview, id: u32) {
    let zoom = current(id);
    if (zoom - 1.0).abs() > 0.001 {
        let _ = wv.set_zoom(zoom);
    }
}

/// A closed tab's zoom isn't needed any more.
pub(crate) fn forget(id: u32) {
    remember(id, 1.0);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 0.0001
    }

    #[test]
    fn steps_like_safari() {
        assert!(near(step(1.0, 1), 1.1));
        assert!(near(step(1.1, 1), 1.25));
        assert!(near(step(1.0, -1), 0.9));
        assert!(near(step(0.67, -1), 0.5));
        assert!(near(step(2.0, 0), 1.0));
    }

    #[test]
    fn stops_at_the_ends() {
        assert!(near(step(3.0, 1), 3.0));
        assert!(near(step(0.5, -1), 0.5));
    }

    #[test]
    fn remembers_per_tab() {
        remember(9001, 1.25);
        remember(9002, 0.8);
        assert!(near(current(9001), 1.25));
        assert!(near(current(9002), 0.8));
        forget(9001);
        assert!(near(current(9001), 1.0));
        assert!(near(current(9002), 0.8));
        forget(9002);
    }
}
