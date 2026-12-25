//! A pointer on the screen: LG's Magic Remote held up, an air mouse, or the mouse in View as TV. Everything is painted
//! on one canvas, so each screen says where its things are while it draws them (`Cx::spot`), and a click finds the one
//! under it: the screen moves its focus there (`Screen::tap`) and OK is pressed on it, as the remote's arrows would.
use crate::gfx::{rect, Rect};
use crate::{ui, Cx};
use alloc::vec::Vec;

/// What was clicked: which of the screen's groups of things (0: nothing there), which one in it, and where across.
#[derive(Clone, Copy)]
pub struct Hit {
    pub zone: u32,
    pub n: usize,
    pub x: f32,
}
/// What a click comes to, once the screen has moved its focus.
pub enum Tap {
    /// OK on it (or its menu, when the button is held).
    Ok,
    /// Another button of the remote instead.
    Key(i32),
    /// The screen did it all itself, or there was nothing to do.
    Done,
}

struct Spot {
    r: Rect,
    /// Where the line around it goes while the pointer is over it; None: it shows that itself (the timeline).
    ring: Option<Rect>,
    zone: u32,
    n: usize,
}
#[derive(Default)]
pub struct Pointer {
    spots: Vec<Spot>,
    /// The screen they belong to.
    sid: u32,
    at: Option<(f32, f32)>,
    /// Where it was when the screen last heard it moved, and when that was.
    from: (f32, f32),
    heard: f64,
}

/// The groups that shared pieces draw; a screen's own count from 1.
pub const ROWS: u32 = 100;
pub const GRID: u32 = 101;
pub const BTNS: u32 = 102;
pub const PANEL: u32 = 103;
pub const LINE: u32 = 104;
pub const NOTICE: u32 = 105;
pub const TABS: u32 = 106;
/// One of several values side by side: the line it's on << 8, and which.
pub const PICK: u32 = 107;
/// In a panel, beside everything in it.
pub const INSIDE: u32 = 108;

impl Pointer {
    /// What's drawn from here on covers what was drawn before it.
    pub fn cover(&mut self, sid: u32) {
        self.spots.clear();
        self.sid = sid;
    }
    fn under(&self, x: f32, y: f32) -> Option<&Spot> {
        self.spots.iter().rev().find(|s| x >= s.r.x && x < s.r.r() && y >= s.r.y && y < s.r.b())
    }
    /// What's at (x, y) on the screen `sid`; None when another screen has come up that hasn't been drawn yet.
    pub fn hit(&self, sid: u32, x: f32, y: f32) -> Option<Hit> {
        if self.sid != sid {
            return None;
        }
        Some(self.under(x, y).map_or(Hit { zone: 0, n: 0, x }, |s| Hit { zone: s.zone, n: s.n, x }))
    }
    pub fn over(&self, x: f32, y: f32, w: f32, h: f32) -> bool {
        self.at.is_some_and(|(px, py)| px >= x && px < x + w && py >= y && py < y + h)
    }
    pub fn at(&self) -> Option<(f32, f32)> {
        self.at
    }
    /// The pointer is here now. True when what's on screen should show it.
    pub fn go(&mut self, to: Option<(f32, f32)>) -> bool {
        let key = |p: Option<(f32, f32)>| p.and_then(|(x, y)| self.under(x, y)).map(|s| (s.zone, s.n, s.ring.is_some()));
        let (was, is) = (key(self.at), key(to));
        self.at = to;
        was != is || is.is_some_and(|k| !k.2)
    }
    /// Moved on purpose since last time (a few times a second at most), not just a hand that isn't quite still?
    pub fn moved(&mut self, now: f64) -> bool {
        let Some((x, y)) = self.at else { return false };
        let far = libm::fabsf(x - self.from.0) + libm::fabsf(y - self.from.1) > 12.0 && now - self.heard > 300.0;
        if far {
            self.from = (x, y);
            self.heard = now;
        }
        far
    }
}

impl Cx {
    fn spot_as(&mut self, r: Rect, ring: Option<Rect>, zone: u32, n: usize) {
        let r = self.g.clipped(&r);
        if r.w > 0.0 && r.h > 0.0 && self.g.opacity() > 0.3 {
            self.point.spots.push(Spot { r, ring, zone, n });
        }
    }
    /// Something that can be clicked is in `r`.
    pub fn spot(&mut self, r: Rect, zone: u32, n: usize) {
        self.spot_as(r, Some(r), zone, n);
    }
    /// The same with words under its picture `r`, `h` high together: they count, the line goes around the picture.
    pub fn spot_card(&mut self, r: Rect, h: f32, zone: u32, n: usize) {
        self.spot_as(rect(r.x, r.y, r.w, h), Some(r), zone, n);
    }
    /// The same for something small: `by` px on each side count too.
    pub fn spot_wide(&mut self, r: Rect, by: f32, zone: u32, n: usize) {
        self.spot_as(rect(r.x - by, r.y, r.w + 2.0 * by, r.h), Some(r.grow(4.0)), zone, n);
    }
    /// The same without a line around it.
    pub fn spot_bare(&mut self, r: Rect, zone: u32, n: usize) {
        self.spot_as(r, None, zone, n);
    }
}

/// The line around what the pointer is over, on top of the screen.
pub fn draw(cx: &mut Cx) {
    let Some((x, y)) = cx.point.at else { return };
    let Some(r) = cx.point.under(x, y).and_then(|s| s.ring) else { return };
    let k = libm::roundf((r.h * 0.19).min(26.0));
    let r = rect(libm::roundf(r.x), libm::roundf(r.y), libm::roundf(r.w), libm::roundf(r.h));
    cx.g.cut_ring(r.grow(6.0), k + 3.0, 3.0, ui::paper());
}
