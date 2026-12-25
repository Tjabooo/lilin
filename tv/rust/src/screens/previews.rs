//! The small picture over the bar while you skip through a video: the server's timeline frames (src/previews.js),
//! 5x5 to a sheet. A film that has no frames yet gets them made in the background the first time it's played, so they
//! fill in as they come; until then the bar shows only the time, as before.
use crate::gfx::rect;
use crate::text::body;
use crate::util::{arr, b, f, s};
use crate::{host, logic, ui, Cx, Res};
use alloc::string::String;
use alloc::vec::Vec;

const W: f32 = 400.0;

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
    /// The frame at `t` (seconds) and its time, standing on `bottom` around `mid`. False: nothing to show.
    pub fn draw(&self, cx: &mut Cx, t: f64, mid: f32, bottom: f32) -> bool {
        let n = self.times.partition_point(|x| *x <= t + 0.05).saturating_sub(1);
        if self.times.is_empty() || n >= self.ready.min(self.times.len()) {
            return false;
        }
        // Not made that far yet: the last frame there is says nothing about this spot.
        if !self.done && n + 1 == self.times.len() && t - self.times[n] > 30.0 {
            return false;
        }
        let per = self.cols * self.rows;
        let (sheet, cell) = (n / per, n % per);
        let h = libm::roundf(W * self.shape);
        let x = (mid - W / 2.0).clamp(ui::EDGE, 1920.0 - ui::EDGE - W);
        let r = rect(x, bottom - h, W, h);
        cx.g.fill(r.grow(3.0), ui::deep());
        let url = alloc::format!("{}{}/{}.jpg?k={}", cx.server, self.base, sheet, self.key);
        if let Some(p) = cx.picture(&url) {
            let (c, l) = ((cell % self.cols) as f32, (cell / self.cols) as f32);
            let (cw, ch) = (1.0 / self.cols as f32, 1.0 / self.rows as f32);
            // Half a pixel in, or the frame next to it shines through along the edge.
            let (ex, ey) = (0.75 / p.w.max(1.0), 0.75 / p.h.max(1.0));
            cx.g.image(p.id, r, [c * cw + ex, l * ch + ey, (c + 1.0) * cw - ex, (l + 1.0) * ch - ey], 0.0, ui::WHITE.alpha(p.fade));
        }
        cx.g.ring(r.grow(3.0), 0.0, 2.0, ui::edge(0.5));
        let tf = body(28.0, 700);
        let words = logic::fmt_time(t);
        let w = cx.tx.width(tf, &words) + 28.0;
        let b = rect(r.x + (r.w - w) / 2.0, r.b() - 24.0, w, 46.0);
        ui::label_box(cx, b, ui::deep());
        cx.tx.draw_center(&mut cx.g, tf, &words, b.x + b.w / 2.0, b.y + (b.h - tf.line()) / 2.0, ui::paper());
        true
    }
}
