//! What lies over a video: the row of buttons under the timeline, the small panel that opens above one of them, and the
//! clock. Shared by the player (player.rs) and Watch Together (together.rs).
use super::live::clock;
use crate::pointer;
use crate::gfx::{hexa, rect, Gfx, Rect, Rgba};
use crate::host;
use crate::text::{body, display};
use crate::ui::{self, Lit};
use crate::{t, Cx};
use alloc::string::String;
use alloc::vec::Vec;

/// Where things stand over the video: the title, the timeline, the times under it and the buttons.
pub const TITLE_Y: f32 = 786.0;
pub const LINE_Y: f32 = 874.0;
pub const TIMES_Y: f32 = 894.0;
pub const ROW_Y: f32 = 950.0;
pub const ROW_H: f32 = 68.0;
/// The panel over a button ends here, clear of the title.
const PANEL_B: f32 = 766.0;
const PANEL_W: f32 = 580.0;
/// The lights of the buttons in the player's `Lit`: this and up.
pub const LIT: u64 = 40;

#[derive(Clone, Copy, PartialEq)]
pub enum Btn {
    Subs,
    Audio,
    Episodes,
    Next,
    Quality,
    Sleep,
    Start,
    Leave,
}
impl Btn {
    pub fn label(self, cx: &Cx) -> String {
        String::from(match self {
            Btn::Subs => t!("Subtitles"),
            Btn::Audio => t!("Audio"),
            Btn::Episodes => t!("Episodes"),
            Btn::Next => t!("Next episode"),
            Btn::Quality => t!("Quality"),
            Btn::Sleep => return cx.sleep.label(),
            Btn::Start => t!("From the start"),
            Btn::Leave => t!("Leave the room"),
        })
    }
}

/// ▶ drawn as thin slices (the shader has no triangles).
pub fn play_glyph(g: &mut Gfx, x: f32, y: f32, w: f32, h: f32, c: Rgba) {
    let n = h as usize;
    for k in 0..n {
        let m = 1.0 - libm::fabsf(2.0 * (k as f32 + 0.5) / h - 1.0);
        g.fill(rect(x, y + k as f32, w * m, 1.0), c);
    }
}
fn arc(g: &mut Gfx, x: f32, y: f32, r: f32, from: f32, to: f32, w: f32, c: Rgba) {
    let n = 14;
    let pts: Vec<(f32, f32)> = (0..=n)
        .map(|i| {
            let a = (from + (to - from) * i as f32 / n as f32).to_radians();
            (x + r * libm::cosf(a), y + r * libm::sinf(a))
        })
        .collect();
    g.stroke(&pts, w, c);
}
/// A button's small drawing, 28 px across, its middle at (x, y).
fn icon(g: &mut Gfx, b: Btn, x: f32, y: f32, c: Rgba) {
    let w = 2.6;
    match b {
        Btn::Subs => {
            g.cut_ring(rect(x - 14.0, y - 11.0, 28.0, 22.0), 5.0, 2.6, c);
            g.fill(rect(x - 8.0, y + 2.0, 8.0, 3.0), c);
            g.fill(rect(x + 3.0, y + 2.0, 5.0, 3.0), c);
        }
        Btn::Audio => {
            g.fill(rect(x - 14.0, y - 4.0, 5.0, 8.0), c);
            for k in 0..9 {
                let h = 8.0 + k as f32 * 1.5;
                g.fill(rect(x - 9.0 + k as f32, y - h / 2.0, 1.0, h), c);
            }
            arc(g, x + 1.0, y, 6.0, -48.0, 48.0, w, c);
            arc(g, x + 1.0, y, 12.0, -48.0, 48.0, w, c);
        }
        Btn::Episodes => {
            g.cut_ring(rect(x - 14.0, y - 4.0, 28.0, 16.0), 4.0, 2.6, c);
            g.fill(rect(x - 11.0, y - 9.0, 22.0, 2.6), c);
            g.fill(rect(x - 8.0, y - 14.0, 16.0, 2.6), c);
        }
        Btn::Next => {
            play_glyph(g, x - 10.0, y - 11.0, 15.0, 22.0, c);
            g.fill(rect(x + 7.0, y - 11.0, 3.0, 22.0), c);
        }
        Btn::Quality => {
            for (dy, knob) in [(-8.0, 5.0), (0.0, -6.0), (8.0, 1.0)] {
                g.fill(rect(x - 13.0, y + dy - 1.3, 26.0, 2.6), c);
                g.fill(rect(x + knob - 2.5, y + dy - 4.5, 5.0, 9.0), c);
            }
        }
        Btn::Sleep => {
            // The moon: a big arc and a smaller one that bites into it.
            arc(g, x - 1.0, y, 12.0, 52.0, 308.0, w, c);
            arc(g, x + 6.4, y, 9.5, 92.0, 268.0, w, c);
        }
        Btn::Start => {
            g.fill(rect(x - 10.0, y - 11.0, 3.0, 22.0), c);
            for k in 0..22 {
                let w = 15.0 * (1.0 - libm::fabsf(2.0 * (k as f32 + 0.5) / 22.0 - 1.0));
                g.fill(rect(x + 10.0 - w, y - 11.0 + k as f32, w, 1.0), c);
            }
        }
        Btn::Leave => {
            g.stroke(&[(x + 1.0, y - 12.0), (x - 12.0, y - 12.0)], w, c);
            g.fill(rect(x - 13.0, y - 13.0, 2.6, 26.0), c);
            g.stroke(&[(x - 12.0, y + 12.0), (x + 1.0, y + 12.0)], w, c);
            g.fill(rect(x - 4.0, y - 1.3, 17.0, 2.6), c);
            g.stroke(&[(x + 6.0, y - 7.0), (x + 13.0, y)], w, c);
            g.stroke(&[(x + 13.0, y), (x + 6.0, y + 7.0)], w, c);
        }
    }
}

/// The buttons side by side; returns where each one is. Their lights are `LIT` and up in `lit`.
pub fn row(cx: &mut Cx, items: &[(Btn, String)], lit: &Lit) -> Vec<Rect> {
    let f = body(26.0, 500);
    let mut out = Vec::with_capacity(items.len());
    let need: f32 = items.iter().map(|(_, l)| cx.tx.width(f, l) + 94.0).sum::<f32>();
    // Long words (Swedish, a language's name) get less air around them rather than running off the side.
    let gap = if items.len() > 1 { ((1728.0 - need) / (items.len() - 1) as f32).clamp(4.0, 14.0) } else { 0.0 };
    let mut x = ui::EDGE;
    for (n, (b, label)) in items.iter().enumerate() {
        let w = libm::roundf(cx.tx.width(f, label) + 94.0);
        let r = rect(libm::roundf(x), ROW_Y, w, ROW_H);
        cx.spot(r, pointer::BTNS, n);
        let on = lit.get(LIT + n as u64);
        cx.g.cut(r, 13.0, ui::deep().alpha(0.55 + 0.4 * on));
        cx.g.cut_ring(r, 13.0, 2.0, ui::edge(0.26 + 0.44 * on));
        ui::under(cx, r, on);
        let c = ui::dust().mix(ui::paper(), 0.5 + 0.5 * on);
        icon(&mut cx.g, *b, r.x + 36.0, r.y + ROW_H / 2.0, c);
        cx.tx.draw(&mut cx.g, f, label, r.x + 66.0, r.y + (ROW_H - f.line()) / 2.0, c);
        out.push(r);
        x += w + gap;
    }
    out
}

/// The dark behind all of it, and the clock up on the right with when this ends (`left`: seconds still to play).
pub fn shade(cx: &mut Cx, left: Option<f64>) {
    cx.g.vgrad(rect(0.0, 600.0, 1920.0, 480.0), &[(0.0, hexa(0x0A0508, 0.0)), (0.42, hexa(0x0A0508, 0.7)), (1.0, hexa(0x0A0508, 0.94))]);
    cx.g.vgrad(rect(0.0, 0.0, 1920.0, 220.0), &[(0.0, hexa(0x0A0508, 0.78)), (0.5, hexa(0x0A0508, 0.5)), (1.0, hexa(0x0A0508, 0.0))]);
    let now = host::epoch_ms();
    let r = 1920.0 - ui::EDGE;
    cx.tx.draw_right(&mut cx.g, display(40.0, 700), &clock(now), r, 50.0, ui::paper());
    if let Some(left) = left.filter(|l| *l > 0.0) {
        cx.tx.draw_right(&mut cx.g, body(26.0, 400), &t!("Ends at {0}", clock(now + left * 1000.0)), r, 104.0, ui::dust().mix(ui::paper(), 0.7));
    }
}

/// The timeline: played is a flat line in the accent, what's to come the wave rising from it. Returns where the
/// playhead is.
pub fn timeline(cx: &mut Cx, at: f64, duration: f64, lit: f32, seeking: bool) -> f32 {
    let (x, w) = (ui::EDGE, 1920.0 - 2.0 * ui::EDGE);
    let mid = LINE_Y;
    let fw = if duration > 0.0 { (w * (at / duration) as f32).clamp(0.0, w) } else { 0.0 };
    let x0 = x + fw;
    let n = libm::ceilf((x + w - x0) / 8.0).max(1.0) as usize;
    let pts: Vec<(f32, f32)> = (0..=n)
        .map(|i| {
            let px = x0 + (x + w - x0) * i as f32 / n as f32;
            (px, mid + 6.0 * ui::smooth(8.0, 130.0, px - x0) * ui::smooth(0.0, 60.0, x + w - px) * libm::sinf((px - x) / 22.0))
        })
        .collect();
    cx.g.stroke(&pts, 3.0, ui::paper().alpha(0.42));
    if fw > 0.0 {
        let h = 5.0 + 2.0 * lit;
        cx.g.fill(rect(x, mid - h / 2.0, fw, h), ui::bulb());
    }
    if duration > 0.0 {
        let tall = if seeking { 34.0 } else { 18.0 + 8.0 * lit };
        cx.g.fill(rect(x0 - 2.5, mid - tall / 2.0, 5.0, tall), ui::paper().alpha(0.7 + 0.3 * lit));
    }
    x0
}

/// The timeline for a pointer: a click on it goes there. While the pointer is over it, a mark; returns where and when.
pub fn aim(cx: &mut Cx, duration: f64) -> Option<(f32, f64)> {
    if duration <= 0.0 {
        return None;
    }
    let r = rect(ui::EDGE - 10.0, LINE_Y - 30.0, 1920.0 - 2.0 * ui::EDGE + 20.0, 60.0);
    cx.spot_bare(r, pointer::LINE, 0);
    let (x, y) = cx.point.at()?;
    if !r.hits(&rect(x, y, 1.0, 1.0)) {
        return None;
    }
    let x = x.clamp(ui::EDGE, 1920.0 - ui::EDGE);
    cx.g.fill(rect(x - 1.5, LINE_Y - 20.0, 3.0, 40.0), ui::paper());
    Some((x, when(x, duration)))
}
/// The time at `x` on the timeline.
pub fn when(x: f32, duration: f64) -> f64 {
    ((x - ui::EDGE) / (1920.0 - 2.0 * ui::EDGE)).clamp(0.0, 1.0) as f64 * duration
}
/// That time over the timeline, where there's no picture of the spot to carry it.
pub fn aim_time(cx: &mut Cx, x: f32, t: f64) {
    let f = body(28.0, 700);
    let words = crate::logic::fmt_time(t);
    let w = cx.tx.width(f, &words) + 28.0;
    let b = rect((x - w / 2.0).clamp(ui::EDGE, 1920.0 - ui::EDGE - w), LINE_Y - 74.0, w, 46.0);
    ui::label_box(cx, b, ui::deep());
    cx.tx.draw_center(&mut cx.g, f, &words, b.x + b.w / 2.0, b.y + (b.h - f.line()) / 2.0, ui::paper());
}

pub enum Line<'a> {
    Head(&'a str),
    /// Plain words, not a choice: smaller, dimmer, and as many lines as it takes.
    Note(&'a str),
    Choice(&'a str, bool),
}
/// The panel over a button (`over`: the button's box, None: at the left edge). `sel`: the line with the focus.
pub fn panel(cx: &mut Cx, over: Option<Rect>, lines: &[Line], sel: usize) {
    let nf = body(22.0, 400);
    let notes: Vec<Vec<String>> = lines.iter().map(|m| if let Line::Note(l) = m { cx.tx.wrap(nf, l, PANEL_W - 82.0, 3) } else { Vec::new() }).collect();
    let height = |k: usize| match lines[k] {
        Line::Head(_) => 52.0,
        Line::Note(_) => 32.0 + 30.0 * notes[k].len() as f32,
        Line::Choice(..) => 62.0,
    };
    let total = 44.0 + (0..lines.len()).map(height).sum::<f32>();
    let h = total.min(PANEL_B - 110.0);
    let x = over.map_or(ui::EDGE, |b| b.x).min(1920.0 - ui::EDGE - PANEL_W);
    let r = rect(x, PANEL_B - h, PANEL_W, h);
    ui::panel(cx, r);
    cx.g.push_clip(r);
    let mut y = r.y + 22.0;
    // Only a list taller than the panel scrolls, just enough to keep the focused line in view.
    let before = (0..sel.min(lines.len())).map(height).sum::<f32>();
    if total > h && before > h - 160.0 {
        y -= (before - (h - 160.0)).min(total - h);
    }
    for (k, m) in lines.iter().enumerate() {
        match m {
            Line::Head(l) => {
                cx.tx.draw(&mut cx.g, body(24.0, 500), l, r.x + 32.0, y + 12.0, ui::dust());
            }
            Line::Note(_) => {
                for (n, l) in notes[k].iter().enumerate() {
                    cx.tx.draw(&mut cx.g, nf, l, r.x + 50.0, y + 12.0 + n as f32 * 30.0, ui::dust().alpha(0.75));
                }
            }
            Line::Choice(l, on) => {
                let b = rect(r.x + 24.0, y, r.w - 48.0, 58.0);
                cx.spot(b, pointer::PANEL, k);
                ui::line_item(cx, b, l, body(28.0, 500), if k == sel { 1.0 } else { 0.0 }, *on);
            }
        }
        y += height(k);
    }
    cx.g.pop_clip();
}

/// How far a press of Left or Right goes: 10 s, and further the longer it's held or tapped in a row.
#[derive(Default)]
pub struct Stride {
    n: u32,
    ahead: bool,
    at: f64,
}
impl Stride {
    pub fn step(&mut self, ahead: bool, duration: f64) -> f64 {
        let now = host::time();
        if ahead != self.ahead || now - self.at > 650.0 {
            self.n = 0;
        }
        self.ahead = ahead;
        self.at = now;
        self.n += 1;
        let far = if duration > 3600.0 { 60.0 } else { 30.0 };
        let s = if self.n <= 5 { 10.0 } else if self.n <= 14 { 30.0 } else { far };
        if ahead { s } else { -s }
    }
}
