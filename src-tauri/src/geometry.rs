//! Where everything goes in the window. The "ui" webview fills the whole window and draws the
//! tab strip / tab sidebar / toolbar / panel rail; websites sit on top of it in the rectangles
//! computed here. ui/index.html reads the same rectangles from the state it's sent.
//! Pure (std + serde only) so it can be unit-tested.

use serde::Serialize;

pub const TABSTRIP_H: f64 = 36.0;
pub const TOOLBAR_H: f64 = 44.0;
pub const SIDEBAR_W: f64 = 220.0;
/// Default side panel width; the user can drag it between PANEL_MIN and PANEL_MAX.
pub const PANEL_W: f64 = 420.0;
pub const PANEL_MIN: f64 = 300.0;
pub const PANEL_MAX: f64 = 760.0;
/// Narrowest a split pane may get.
pub const PANE_MIN: f64 = 240.0;
/// The sidebar of panel icons on the right edge.
pub const RAIL_W: f64 = 44.0;
/// Space between split panes and before the side panel (the ui shows a divider there).
pub const GAP: f64 = 6.0;
/// Windows: the strip along the window's edges where the mouse resizes the window
pub const RESIZE_EDGE: f64 = 5.0;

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

/// What the user has set: layout switches plus the two draggable sizes.
#[derive(Debug, Clone, Copy)]
pub struct Layout {
    pub vertical: bool,
    pub panel_open: bool,
    pub split: bool,
    pub rail: bool,
    /// Share of the page area the left split pane gets (0.2 to 0.8)
    pub split_ratio: f64,
    pub panel_w: f64,
}

impl Default for Layout {
    fn default() -> Self {
        Layout {
            vertical: false,
            panel_open: false,
            split: false,
            rail: false,
            split_ratio: 0.5,
            panel_w: PANEL_W,
        }
    }
}

pub fn compute(width: f64, height: f64, l: Layout) -> Geometry {
    let Layout {
        vertical,
        panel_open,
        split,
        rail,
        split_ratio,
        panel_w,
    } = l;
    let panel_w = panel_w.clamp(PANEL_MIN, PANEL_MAX);
    let top = if vertical {
        TOOLBAR_H
    } else {
        TABSTRIP_H + TOOLBAR_H
    };
    let left = if vertical { SIDEBAR_W } else { 0.0 };
    let rail_w = if rail { RAIL_W } else { 0.0 };
    // keep the panel from squeezing the page below a usable width
    let panel_open = panel_open && width - left - rail_w >= panel_w + GAP + 360.0;
    let right = rail_w + if panel_open { panel_w + GAP } else { 0.0 };
    let h = (height - top).max(0.0);
    let content = Rect {
        x: left,
        y: top,
        w: (width - left - right).max(0.0),
        h,
    };
    let panes = if split && content.w > 2.0 * PANE_MIN + GAP {
        let usable = content.w - GAP;
        let half = (usable * split_ratio.clamp(0.2, 0.8))
            .clamp(PANE_MIN, usable - PANE_MIN)
            .floor();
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
    let panel = panel_open.then_some(Rect {
        x: width - rail_w - panel_w,
        y: top,
        w: panel_w,
        h,
    });
    let rail = rail.then_some(Rect {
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
        let g = compute(
            1280.0,
            800.0,
            Layout {
                vertical: false,
                panel_open: false,
                split: false,
                rail: false,
                ..Default::default()
            },
        );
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
        let g = compute(
            1280.0,
            800.0,
            Layout {
                vertical: true,
                panel_open: false,
                split: false,
                rail: false,
                ..Default::default()
            },
        );
        assert_eq!(g.content.x, SIDEBAR_W);
        assert_eq!(g.content.y, TOOLBAR_H);
        assert_eq!(g.content.w, 1280.0 - SIDEBAR_W);
    }

    #[test]
    fn split_makes_two_panes_with_a_gap() {
        let g = compute(
            1280.0,
            800.0,
            Layout {
                vertical: false,
                panel_open: false,
                split: true,
                rail: false,
                ..Default::default()
            },
        );
        assert_eq!(g.panes.len(), 2);
        let (a, b) = (g.panes[0], g.panes[1]);
        assert_eq!(a.x + a.w + GAP, b.x);
        assert_eq!(b.x + b.w, 1280.0);
    }

    #[test]
    fn panel_takes_the_right_side() {
        let g = compute(
            1280.0,
            800.0,
            Layout {
                vertical: true,
                panel_open: true,
                split: true,
                rail: false,
                ..Default::default()
            },
        );
        let p = g.panel.unwrap();
        assert_eq!(p.x + p.w, 1280.0);
        assert_eq!(g.content.x + g.content.w + GAP, p.x);
        assert_eq!(g.panes[1].x + g.panes[1].w, p.x - GAP);
    }

    #[test]
    fn rail_sits_at_the_far_right_with_the_panel_beside_it() {
        let g = compute(
            1280.0,
            800.0,
            Layout {
                vertical: false,
                panel_open: true,
                split: false,
                rail: true,
                ..Default::default()
            },
        );
        let r = g.rail.unwrap();
        let p = g.panel.unwrap();
        assert_eq!(r.x + r.w, 1280.0);
        assert_eq!(p.x + p.w, r.x);
        assert_eq!(g.content.x + g.content.w + GAP, p.x);
        let closed = compute(
            1280.0,
            800.0,
            Layout {
                vertical: false,
                panel_open: false,
                split: false,
                rail: true,
                ..Default::default()
            },
        );
        assert_eq!(closed.content.w, 1280.0 - RAIL_W);
    }

    #[test]
    fn dragged_sizes_are_respected_and_clamped() {
        let l = Layout {
            split: true,
            split_ratio: 0.3,
            ..Default::default()
        };
        let g = compute(1280.0, 800.0, l);
        assert_eq!(g.panes[0].w, ((1280.0 - GAP) * 0.3f64).floor());
        let extreme = Layout {
            split: true,
            split_ratio: 0.99,
            ..Default::default()
        };
        let g = compute(1280.0, 800.0, extreme);
        assert!(g.panes[1].w >= PANE_MIN);
        let wide = Layout {
            panel_open: true,
            panel_w: 5000.0,
            ..Default::default()
        };
        assert_eq!(compute(1600.0, 800.0, wide).panel.unwrap().w, PANEL_MAX);
    }

    #[test]
    fn small_windows_drop_split_and_panel() {
        let g = compute(
            470.0,
            600.0,
            Layout {
                vertical: false,
                panel_open: true,
                split: true,
                rail: false,
                ..Default::default()
            },
        );
        assert!(g.panel.is_none());
        assert_eq!(g.panes.len(), 1);
    }
}
