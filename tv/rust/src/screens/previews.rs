//! The film strip over the bar while you skip through a video: the server's timeline frames (src/previews.js),
//! 5x5 to a sheet. A film that has no frames yet gets them made in the background the first time it's played, so they
//! fill in as they come; until then the bar shows only the time, as before.
use crate::gfx::rect;
use crate::util::{arr, b, f, s};
use crate::{host, ui, Cx, Res};
use alloc::string::String;
use alloc::vec::Vec;

/// The picture in the middle (the frames are 240 px wide: larger only gets softer), its neighbours, and between them.
const MID_W: f32 = 480.0;
const SIDE_W: f32 = 312.0;
const GAP: f32 = 20.0;

#[derive(Default)]
pub struct Previews {
    /// "/api/media/lib/<id>/preview"; empty: this video has none (still downloading).
    base: String,
    key: String,
    cols: usize,
    rows: usize,
    shape: f32,
    ready: usize,
    times: Vec<f64>,
    done: bool,
    asked: f64,
    dead: bool,
}
impl Previews {
    pub fn new(media: &str) -> Previews {
        Previews { base: if media.is_empty() { String::new() } else { alloc::format!("{}/preview", media) }, ..Default::default() }
    }
    /// The list of frames, asked for once, and now and then again while they're still being made.
    pub fn ask(&mut self, cx: &mut Cx, sid: u32, tag: u32) {
        let t = host::time();
        if self.base.is_empty() || self.done || self.dead || (self.asked > 0.0 && t - self.asked < 6000.0) {
            return;
        }
        self.asked = t;
        cx.get(&self.base.clone(), sid, tag);
    }
    pub fn answer(&mut self, res: &Res) {
        if !res.ok() {
            self.dead = matches!(res.status, 403 | 404);
            return;
        }
        let j = &res.json;
        self.key = String::from(s(j, "key"));
        self.cols = f(j, "cols").unwrap_or(5.0).max(1.0) as usize;
        self.rows = f(j, "rows").unwrap_or(5.0).max(1.0) as usize;
        self.shape = (f(j, "h").unwrap_or(135.0) / f(j, "w").unwrap_or(240.0).max(1.0)).clamp(0.3, 1.0) as f32;
        self.times = arr(j, "times").iter().filter_map(|x| x.as_f64()).collect();
        self.done = b(j, "done");
        self.ready = f(j, "sheets").unwrap_or(0.0) as usize * self.cols * self.rows;
    }
    /// Which frame shows second `t`; None: there's none for that spot (yet).
    fn frame(&self, t: f64) -> Option<usize> {
        let n = self.times.partition_point(|x| *x <= t + 0.05).saturating_sub(1);
        if self.times.is_empty() || n >= self.ready.min(self.times.len()) {
            return None;
        }
        // Not made that far yet: the last frame there is says nothing about this spot.
        if !self.done && n + 1 == self.times.len() && t - self.times[n] > 30.0 {
            return None;
        }
        Some(n)
    }
    /// The film strip while someone skips: the spot they'd land on (`t`) large in the middle, and what lies a press or
    /// more (`hop` seconds each) before and after it. `slide`: how many places it still has to glide. False: no frames.
    pub fn draw(&self, cx: &mut Cx, t: f64, duration: f64, hop: f64, slide: f32, bottom: f32) -> bool {
        let Some(mid) = self.frame(t) else { return false };
        let hop = hop.max(1.0);
        for k in [-4i32, 4, -3, 3, -2, 2, -1, 1, 0] {
            let at = t + k as f64 * hop;
            if at < 0.0 || (duration > 0.0 && at > duration) {
                continue;
            }
            let Some(n) = self.frame(at) else { continue };
            // Close together (few keyframes): the same picture again says nothing.
            if k != 0 && n == mid {
                continue;
            }
            let p = k as f32 + slide;
            let far = libm::fabsf(p);
            let near = 1.0 - far.min(1.0);
            let w = SIDE_W + (MID_W - SIDE_W) * near;
            let first = (MID_W + SIDE_W) / 2.0 + GAP;
            let off = far.min(1.0) * first + (far - 1.0).max(0.0) * (SIDE_W + GAP);
            let h = libm::roundf(w * self.shape);
            let x = 960.0 + if p < 0.0 { -off } else { off } - w / 2.0;
            let r = rect(x, bottom - h, w, h);
            if !cx.g.visible(&r) {
                continue;
            }
            self.one(cx, n, r, near);
        }
        true
    }
    /// A single one, around `x`: what a pointer on the timeline is over. False: no frame for that spot.
    pub fn peek(&self, cx: &mut Cx, t: f64, x: f32, bottom: f32) -> bool {
        let Some(n) = self.frame(t) else { return false };
        let (w, h) = (SIDE_W, libm::roundf(SIDE_W * self.shape));
        self.one(cx, n, rect((x - w / 2.0).clamp(ui::EDGE, 1920.0 - ui::EDGE - w), bottom - h, w, h), 1.0);
        true
    }
    fn one(&self, cx: &mut Cx, n: usize, r: crate::gfx::Rect, near: f32) {
        let per = self.cols * self.rows;
        let (sheet, cell) = (n / per, n % per);
        let k = libm::roundf(r.w * 0.043);
        cx.g.cut(r, k, ui::deep());
        let url = alloc::format!("{}{}/{}.jpg?k={}", cx.server, self.base, sheet, self.key);
        if let Some(p) = cx.picture(&url) {
            let (c, l) = ((cell % self.cols) as f32, (cell / self.cols) as f32);
            let (cw, ch) = (1.0 / self.cols as f32, 1.0 / self.rows as f32);
            // Half a pixel in, or the frame next to it shines through along the edge.
            let (ex, ey) = (0.75 / p.w.max(1.0), 0.75 / p.h.max(1.0));
            // The neighbours are dimmed by the dark under them.
            cx.g.cut_image(p.id, r, [c * cw + ex, l * ch + ey, (c + 1.0) * cw - ex, (l + 1.0) * ch - ey], k, ui::WHITE.alpha(p.fade * (0.5 + 0.5 * near)));
        }
        cx.g.cut_ring(r, k, 2.0, ui::edge(0.26 + 0.66 * near));
    }
}
