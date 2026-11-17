//! Placing the ui, tab and panel webviews in the window.

use super::*;

// ---------- layout ----------

/// Places the ui under everything, the visible tab(s) and the panel on top; hides the rest.
pub(crate) fn layout(app: &AppHandle) {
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
pub(crate) fn refresh(app: &AppHandle) {
    layout(app);
    emit_state(app);
}
