//! Placing the ui, tab and panel webviews in the window.

use super::*;

// ---------- layout ----------

/// Places the ui under everything, the visible tab(s) and the panel on top; hides the rest.
pub(crate) fn layout(app: &AppHandle) {
    let g = window_geometry(app);
    // Windows has no window frame: keep websites a few pixels off the window's edges so the
    // toolbar page underneath can catch the mouse there and resize the window
    let edge = if cfg!(windows)
        && !app
            .get_window("main")
            .and_then(|w| w.is_maximized().ok())
            .unwrap_or(false)
    {
        geometry::RESIZE_EDGE
    } else {
        0.0
    };
    let fit = |x: f64, y: f64, w: f64, h: f64| -> (f64, f64, f64, f64) {
        let (mut x, mut w, mut h) = (x, w, h);
        if x < edge {
            w -= edge - x;
            x = edge;
        }
        if x + w > g.width - edge {
            w = g.width - edge - x;
        }
        if y + h > g.height - edge {
            h = g.height - edge - y;
        }
        (x, y, w.max(1.0), h.max(1.0))
    };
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
                    let (x, y, w, h) = fit(r.x, r.y, r.w, r.h);
                    let _ = wv.set_position(LogicalPosition::new(x, y));
                    let _ = wv.set_size(LogicalSize::new(w, h));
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
                let (x, y, w, h) = fit(r.x, r.y, r.w, r.h);
                let _ = panel.set_position(LogicalPosition::new(x, y));
                let _ = panel.set_size(LogicalSize::new(w, h));
                let _ = panel.show();
            }
            None => {
                let _ = panel.hide();
            }
        }
    }
}

/// Re-layout and tell the ui. Call after anything that changes what's on screen.
pub(crate) fn refresh(app: &AppHandle) {
    layout(app);
    emit_state(app);
}
