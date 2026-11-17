//! Where everything goes in the window. The "ui" webview fills the whole window and draws the
//! tab strip / tab sidebar / toolbar / panel rail; websites sit on top of it in the rectangles
//! computed here. ui/index.html reads the same rectangles from the state it's sent.
//! Pure (std + serde only) so it can be unit-tested.

use serde::Serialize;

pub const TABSTRIP_H: f64 = 36.0;
pub const TOOLBAR_H: f64 = 44.0;
pub const SIDEBAR_W: f64 = 220.0;
pub const PANEL_W: f64 = 420.0;
/// The sidebar of panel icons on the right edge.
pub const RAIL_W: f64 = 44.0;
/// Space between split panes and before the side panel (the ui shows a divider there).
pub const GAP: f64 = 6.0;

#[derive(Debug, Clone, Copy, Serialize, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct Geometry {
    pub width: f64,
    pub height: f64,
    /// Area for web content (one pane, or two when split)
    pub content: Rect,
    /// One rect normally, two when split view is showing
    pub panes: Vec<Rect>,
    pub panel: Option<Rect>,
    pub rail: Option<Rect>,
}

pub fn compute(
    width: f64,
    height: f64,
    vertical: bool,
    panel_open: bool,
    split: bool,
    rail: bool,
) -> Geometry {
    let top = if vertical {
        TOOLBAR_H
    } else {
        TABSTRIP_H + TOOLBAR_H
    };
    let left = if vertical { SIDEBAR_W } else { 0.0 };
    let rail_w = if rail { RAIL_W } else { 0.0 };
    // keep the panel from squeezing the page below a usable width
    let panel_open = panel_open && width - left - rail_w >= PANEL_W + GAP + 360.0;
    let right = rail_w + if panel_open { PANEL_W + GAP } else { 0.0 };
    let h = (height - top).max(0.0);
    let content = Rect {
        x: left,
        y: top,
        w: (width - left - right).max(0.0),
        h,
    };
    let panes = if split && content.w > 2.0 * 280.0 + GAP {
        let half = ((content.w - GAP) / 2.0).floor();
        vec![
            Rect { w: half, ..content },
            Rect {
                x: content.x + half + GAP,
                w: content.w - half - GAP,
                ..content
            },
        ]
    } else {
        vec![content]
    };
    let panel = panel_open.then(|| Rect {
        x: width - rail_w - PANEL_W,
        y: top,
        w: PANEL_W,
        h,
    });
    let rail = rail.then(|| Rect {
        x: width - RAIL_W,
        y: top,
        w: RAIL_W,
        h,
    });
    Geometry {
        width,
        height,
        content,
        panes,
        panel,
        rail,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn horizontal_tabs_leave_room_on_top() {
        let g = compute(1280.0, 800.0, false, false, false, false);
        assert_eq!(
            g.content,
            Rect {
                x: 0.0,
                y: 80.0,
                w: 1280.0,
                h: 720.0
            }
        );
        assert_eq!(g.panes.len(), 1);
        assert!(g.panel.is_none());
    }

    #[test]
    fn vertical_tabs_leave_room_on_the_left() {
        let g = compute(1280.0, 800.0, true, false, false, false);
        assert_eq!(g.content.x, SIDEBAR_W);
        assert_eq!(g.content.y, TOOLBAR_H);
        assert_eq!(g.content.w, 1280.0 - SIDEBAR_W);
    }

    #[test]
    fn split_makes_two_panes_with_a_gap() {
        let g = compute(1280.0, 800.0, false, false, true, false);
        assert_eq!(g.panes.len(), 2);
        let (a, b) = (g.panes[0], g.panes[1]);
        assert_eq!(a.x + a.w + GAP, b.x);
        assert_eq!(b.x + b.w, 1280.0);
    }

    #[test]
    fn panel_takes_the_right_side() {
        let g = compute(1280.0, 800.0, true, true, true, false);
        let p = g.panel.unwrap();
        assert_eq!(p.x + p.w, 1280.0);
        assert_eq!(g.content.x + g.content.w + GAP, p.x);
        assert_eq!(g.panes[1].x + g.panes[1].w, p.x - GAP);
    }

    #[test]
    fn rail_sits_at_the_far_right_with_the_panel_beside_it() {
        let g = compute(1280.0, 800.0, false, true, false, true);
        let r = g.rail.unwrap();
        let p = g.panel.unwrap();
        assert_eq!(r.x + r.w, 1280.0);
        assert_eq!(p.x + p.w, r.x);
        assert_eq!(g.content.x + g.content.w + GAP, p.x);
        let closed = compute(1280.0, 800.0, false, false, false, true);
        assert_eq!(closed.content.w, 1280.0 - RAIL_W);
    }

    #[test]
    fn small_windows_drop_split_and_panel() {
        let g = compute(560.0, 600.0, false, true, true, false);
        assert!(g.panel.is_none());
        assert_eq!(g.panes.len(), 1);
    }
}
