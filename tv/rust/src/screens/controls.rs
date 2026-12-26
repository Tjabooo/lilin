//! What lies over a video: one row with the title and the bare icons, the thin timeline under it, the small panel over an
//! icon, and the larger sheet on the right (subtitles, audio, quality). Shared by the player (player.rs) and Watch
//! Together (together.rs).
use super::live::clock;
use crate::pointer;
use crate::gfx::{hexa, rect, Gfx, Rect, Rgba};
use crate::host;
use crate::logic;
use crate::text::{body, Font};
use crate::ui::{self, Lit};
use crate::{t, Cx};
use alloc::string::String;
use alloc::vec::Vec;

/// Where things stand over the video: the title with the icons on its right, the timeline and the times under it.
pub const TITLE_Y: f32 = 878.0;
pub const LINE_Y: f32 = 968.0;
pub const TIMES_Y: f32 = 994.0;
/// The middle of the icons, level with the title.
const ICONS_Y: f32 = 904.0;
const ICON_W: f32 = 36.0;
const ICON_GAP: f32 = 46.0;
/// Subtitles stand above all of it.
pub const SUBS_B: f32 = 856.0;
/// The small panel over an icon ends here.
const PANEL_B: f32 = 846.0;
const PANEL_W: f32 = 580.0;
/// The lights of the buttons in the player's `Lit`: this and up.
pub const LIT: u64 = 40;

#[derive(Clone, Copy, PartialEq)]
pub enum Btn {
    /// The pause screen's Continue.
    Play,
    /// The pause screen's Last lines: what was just said.
    Lines,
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
            Btn::Play => t!("Continue"),
            Btn::Lines => t!("Last lines"),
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
/// Draws an icon around a middle, in its own units (28 across), as large as asked.
struct Pen<'a> {
    g: &'a mut Gfx,
    x: f32,
    y: f32,
    s: f32,
    c: Rgba,
}
impl Pen<'_> {
    fn fill(&mut self, x: f32, y: f32, w: f32, h: f32) {
        self.g.fill(rect(self.x + x * self.s, self.y + y * self.s, w * self.s, h * self.s), self.c);
    }
    fn ring(&mut self, x: f32, y: f32, w: f32, h: f32, k: f32) {
        self.g.cut_ring(rect(self.x + x * self.s, self.y + y * self.s, w * self.s, h * self.s), k * self.s, W * self.s, self.c);
    }
    fn line(&mut self, a: (f32, f32), b: (f32, f32)) {
        let at = |p: (f32, f32)| (self.x + p.0 * self.s, self.y + p.1 * self.s);
        self.g.stroke(&[at(a), at(b)], W * self.s, self.c);
    }
    fn arc(&mut self, x: f32, y: f32, r: f32, from: f32, to: f32) {
        let n = 14;
        let pts: Vec<(f32, f32)> = (0..=n)
            .map(|i| {
                let a = (from + (to - from) * i as f32 / n as f32).to_radians();
                (self.x + (x + r * libm::cosf(a)) * self.s, self.y + (y + r * libm::sinf(a)) * self.s)
            })
            .collect();
        self.g.stroke(&pts, W * self.s, self.c);
    }
    /// ▶, or ◀ with its tip on the left.
    fn play(&mut self, x: f32, y: f32, w: f32, h: f32, back: bool) {
        let (x, y, w, h) = (self.x + x * self.s, self.y + y * self.s, w * self.s, h * self.s);
        if !back {
            return play_glyph(self.g, x, y, w, h, self.c);
        }
        for k in 0..h as usize {
            let m = w * (1.0 - libm::fabsf(2.0 * (k as f32 + 0.5) / h - 1.0));
            self.g.fill(rect(x + w - m, y + k as f32, m, 1.0), self.c);
        }
    }
}
/// How thick an icon's lines are.
const W: f32 = 2.4;
/// A button's small drawing with its middle at (x, y), `size` px across.
pub fn icon(g: &mut Gfx, b: Btn, x: f32, y: f32, size: f32, c: Rgba) {
    let mut p = Pen { g, x, y, s: size / 28.0, c };
    match b {
        Btn::Play => p.play(-8.0, -11.0, 18.0, 22.0, false),
        Btn::Lines => {
            for (dy, w) in [(-9.0, 26.0), (0.0, 19.0), (9.0, 23.0)] {
                p.fill(-13.0, dy - W / 2.0, w, W);
            }
        }
        Btn::Subs => {
            p.ring(-14.0, -11.0, 28.0, 22.0, 5.0);
            p.fill(-8.0, 2.0, 8.0, 3.0);
            p.fill(3.0, 2.0, 5.0, 3.0);
        }
        Btn::Audio => {
            p.fill(-14.0, -4.0, 5.0, 8.0);
            let n = (9.0 * p.s) as usize;
            for k in 0..n {
                let h = (8.0 + 13.5 * k as f32 / n as f32) * p.s;
                p.g.fill(rect(x - 9.0 * p.s + k as f32, y - h / 2.0, 1.0, h), c);
            }
            p.arc(1.0, 0.0, 6.0, -48.0, 48.0);
            p.arc(1.0, 0.0, 12.0, -48.0, 48.0);
        }
        Btn::Episodes => {
            p.ring(-14.0, -4.0, 28.0, 16.0, 4.0);
            p.fill(-11.0, -9.0, 22.0, W);
            p.fill(-8.0, -14.0, 16.0, W);
        }
        Btn::Next => {
            p.play(-10.0, -11.0, 15.0, 22.0, false);
            p.fill(7.0, -11.0, 3.0, 22.0);
        }
        Btn::Quality => {
            for (dy, knob) in [(-8.0, 5.0), (0.0, -6.0), (8.0, 1.0)] {
                p.fill(-13.0, dy - W / 2.0, 26.0, W);
                p.fill(knob - 2.5, dy - 4.5, 5.0, 9.0);
            }
        }
        Btn::Sleep => {
            // The moon: a big arc and a smaller one that bites into it.
            p.arc(-1.0, 0.0, 12.0, 52.0, 308.0);
            p.arc(6.4, 0.0, 9.5, 92.0, 268.0);
        }
        Btn::Start => {
            p.fill(-10.0, -11.0, 3.0, 22.0);
            p.play(-5.0, -11.0, 15.0, 22.0, true);
        }
        Btn::Leave => {
            p.line((1.0, -12.0), (-12.0, -12.0));
            p.fill(-13.0, -13.0, W, 26.0);
            p.line((-12.0, 12.0), (1.0, 12.0));
            p.fill(-4.0, -W / 2.0, 17.0, W);
            p.line((6.0, -7.0), (13.0, 0.0));
            p.line((13.0, 0.0), (6.0, 7.0));
        }
    }
}

const NAME_F: Font = body(28.0, 700);
/// Where the row of icons begins once `sel` has its name out: what the title has to stay clear of.
pub fn row_left(cx: &mut Cx, items: &[(Btn, String)], sel: Option<usize>) -> f32 {
    let n = items.len() as f32;
    let name = sel.and_then(|k| items.get(k)).map_or(0.0, |(_, l)| 16.0 + cx.tx.width(NAME_F, l));
    1920.0 - ui::EDGE - n * ICON_W - (n - 1.0).max(0.0) * ICON_GAP - name
}
/// The icons on the right, bare; the one with the focus opens up and says its name, with the accent's line under it.
/// Returns where each one is. Their lights are `LIT` and up in `lit`.
pub fn row(cx: &mut Cx, items: &[(Btn, String)], lit: &Lit) -> Vec<Rect> {
    let mut out = Vec::with_capacity(items.len());
    let mut named = None;
    let mut x = 1920.0 - ui::EDGE;
    for (n, (b, label)) in items.iter().enumerate().rev() {
        let on = lit.get(LIT + n as u64);
        let w = ICON_W + on * (16.0 + cx.tx.width(NAME_F, label));
        x -= w;
        let r = rect(x, ICONS_Y - 30.0, w, 60.0);
        let c = ui::dust().mix(ui::paper(), 0.35 + 0.65 * on);
        icon(&mut cx.g, *b, x + ICON_W / 2.0, ICONS_Y, 33.0, c);
        if on > 0.0 {
            cx.g.push_clip(r);
            cx.tx.draw(&mut cx.g, NAME_F, label, x + ICON_W + 16.0, ICONS_Y - NAME_F.line() / 2.0, c.alpha(on));
            cx.g.pop_clip();
            cx.g.fill(rect(x, ICONS_Y + 32.0, w, 4.0), ui::bulb().alpha(on));
        }
        // (Small and far apart: it counts as hit half the way to the next one.)
        cx.spot_wide(r, 20.0, pointer::BTNS, n);
        // A pointer over it: its name, above it, so the row stays still.
        if on < 0.5 && cx.point.over(r.x - 20.0, r.y, r.w + 40.0, r.h) {
            named = Some((x + ICON_W / 2.0, label));
        }
        out.push(r);
        x -= ICON_GAP;
    }
    if let Some((x, label)) = named {
        tag(cx, x, ICONS_Y - 92.0, label);
    }
    out.reverse();
    out
}

/// The dark behind it, only as high as it has to be. `tall` (0..1): room for the pictures while someone skips.
pub fn shade(cx: &mut Cx, tall: f32) {
    let dark = |a: f32| hexa(0x0A0508, a);
    let top = 700.0 - 340.0 * tall;
    cx.g.vgrad(rect(0.0, top, 1920.0, 1080.0 - top), &[(0.0, dark(0.0)), (0.45, dark(0.66 + 0.14 * tall)), (1.0, dark(0.94))]);
}

/// A timeline: played is a flat line in the accent, the rest a thin one.
#[derive(Clone, Copy)]
pub struct Bar<'a> {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub at: f64,
    pub duration: f64,
    /// It has the focus (0..1): the playhead stands taller.
    pub lit: f32,
    /// Where a skip began: a small mark there, and the stretch between in a paler accent.
    pub from: Option<f64>,
    /// Parts to point out (intro, recap, credits), in seconds.
    pub marks: &'a [(f64, f64)],
}
impl Bar<'_> {
    /// The player's own, across the screen.
    pub fn wide(at: f64, duration: f64) -> Bar<'static> {
        Bar { x: ui::EDGE, y: LINE_Y, w: 1920.0 - 2.0 * ui::EDGE, at, duration, lit: 1.0, from: None, marks: &[] }
    }
    pub fn draw(&self, cx: &mut Cx) {
        let (x, y, w, d) = (self.x, self.y, self.w, self.duration);
        let to = |t: f64| x + if d > 0.0 { (w * (t / d) as f32).clamp(0.0, w) } else { 0.0 };
        cx.g.fill(rect(x, y - 1.0, w, 2.0), ui::paper().alpha(0.42));
        let at = to(self.at);
        let from = self.from.map_or(at, to);
        cx.g.fill(rect(x, y - 3.0, at.min(from) - x, 6.0), ui::bulb());
        for (a, b) in self.marks {
            let (a, b) = (to(*a), to(*b));
            if b - a >= 2.0 {
                cx.g.fill(rect(a, y - 5.0, b - a, 10.0), ui::paper().alpha(0.34));
            }
        }
        if d <= 0.0 {
            return;
        }
        if self.from.is_some() {
            cx.g.fill(rect(at.min(from), y - 3.0, libm::fabsf(at - from), 6.0), ui::bulb().alpha(0.45));
            cx.g.fill(rect(from - 1.5, y - 10.0, 3.0, 20.0), ui::dust());
        }
        let tall = 20.0 + 10.0 * self.lit;
        cx.g.fill(rect(at - 2.5, y - tall / 2.0, 5.0, tall), ui::paper().alpha(0.75 + 0.25 * self.lit));
    }
}
/// "29 min left · ends at 21:43"
pub fn left_words(at: f64, duration: f64) -> String {
    let left = (duration - at).max(0.0);
    let words = logic::minutes_left(&serde_json::json!({ "time": at, "duration": duration }));
    alloc::format!("{} · {}", words, t!("ends at {0}", clock(host::epoch_ms() + left * 1000.0)))
}
/// Under the timeline: where it is, what's left of it, and something to say in the middle.
pub fn times(cx: &mut Cx, at: f64, duration: f64, mid: &str) {
    let f = body(27.0, 500);
    let c = ui::dust().mix(ui::paper(), 0.25);
    cx.tx.draw(&mut cx.g, f, &logic::fmt_time(at), ui::EDGE, TIMES_Y, c);
    if duration > 0.0 {
        cx.tx.draw_right(&mut cx.g, f, &left_words(at, duration), 1920.0 - ui::EDGE, TIMES_Y, c);
    }
    if !mid.is_empty() {
        cx.tx.draw_center(&mut cx.g, body(27.0, 700), mid, 960.0, TIMES_Y, ui::paper());
    }
}

/// One line to choose: filled when it has the focus. `icon` in front, `more` on the right, `on`: the choice in force.
pub fn choice(cx: &mut Cx, r: Rect, pic: Option<Btn>, label: &str, more: &str, lit: f32, on: bool) {
    if lit > 0.0 {
        cx.g.cut(r, 13.0, ui::paper().alpha(lit));
    }
    let f = body(30.0, if lit > 0.5 || on { 700 } else { 500 });
    let c = ui::paper().mix(ui::deep(), lit);
    let mut x = r.x + 26.0;
    if let Some(b) = pic {
        icon(&mut cx.g, b, x + 14.0, r.y + r.h / 2.0, 28.0, c);
        x += 52.0;
    }
    let mut end = r.r() - 26.0;
    if on {
        cx.g.fill(rect(end - 16.0, r.y + r.h / 2.0 - 8.0, 16.0, 16.0), ui::bulb());
        end -= 36.0;
    }
    let y = r.y + (r.h - f.line()) / 2.0;
    let w = cx.tx.draw_fit(&mut cx.g, f, label, x, y, end - x, c);
    if !more.is_empty() {
        let mf = body(28.0, 400);
        let more = cx.tx.fit(mf, more, (end - x - w - 30.0).max(0.0));
        cx.tx.draw_right(&mut cx.g, mf, &more, end, r.y + (r.h - mf.line()) / 2.0, ui::dust().mix(ui::deep(), lit * 0.8));
    }
}

/// What the sheet lists: choices, plain words, and at the bottom rows of a few values side by side.
pub enum Row<'a> {
    Choice(&'a str, bool),
    Note(&'a str),
    Pick(&'a str, Vec<String>, usize),
}
const SHEET: Rect = rect(1200.0, 64.0, 660.0, 952.0);
const SHEET_ROW: f32 = 72.0;
const SHEET_PICK: f32 = 128.0;
/// The sheet on the right: `tabs` across the top, what the open one has below. `a`: how far in it is.
pub fn sheet(cx: &mut Cx, tabs: &[String], tab: usize, rows: &[Row], sel: usize, lit: &Lit, a: f32) {
    let nf = body(26.0, 400);
    let (x, w) = (SHEET.x + 48.0, SHEET.w - 96.0);
    let notes: Vec<Vec<String>> = rows.iter().map(|m| if let Row::Note(l) = m { cx.tx.wrap(nf, l, w, 4) } else { Vec::new() }).collect();
    let height = |k: usize| match rows[k] {
        Row::Choice(..) => SHEET_ROW,
        Row::Note(_) => 28.0 + 36.0 * notes[k].len() as f32,
        Row::Pick(..) => 0.0,
    };
    let picks = rows.iter().filter(|m| matches!(m, Row::Pick(..))).count() as f32;
    let foot = if picks > 0.0 { 30.0 + picks * SHEET_PICK } else { 0.0 };
    let all: f32 = (0..rows.len()).map(height).sum();
    let room = all.min(SHEET.h - 136.0 - 36.0 - foot);
    let dark = |a: f32| hexa(0x0A0508, a);
    cx.g.push_alpha(a);
    // (It begins where the subtitles beside it end.)
    cx.g.hgrad(rect(1130.0, 0.0, 790.0, 1080.0), &[(0.0, dark(0.0)), (0.3, dark(0.5)), (1.0, dark(0.7))]);
    let r = rect(SHEET.x + 40.0 * (1.0 - a), SHEET.y, SHEET.w, 136.0 + room + foot + 36.0);
    let x = x + r.x - SHEET.x;
    cx.g.cut(r, 30.0, ui::deep().mix(ui::curtain(), 0.35));
    cx.g.cut_ring(r, 30.0, 2.0, ui::edge(0.3));
    cx.spot_bare(r, pointer::INSIDE, 0);
    // The tabs
    let mut tx = x;
    cx.g.fill(rect(x, r.y + 107.0, w, 1.0), ui::edge(0.24));
    for (n, l) in tabs.iter().enumerate() {
        let on = n == tab;
        let f = body(33.0, if on { 700 } else { 500 });
        let tw = cx.tx.draw(&mut cx.g, f, l, tx, r.y + 48.0, if on { ui::paper() } else { ui::dust() });
        if on {
            cx.g.fill(rect(tx, r.y + 104.0, tw, 4.0), ui::bulb());
        }
        cx.spot(rect(tx - 14.0, r.y + 40.0, tw + 28.0, 58.0), pointer::TABS, n);
        tx += tw + 46.0;
    }
    // The list: it scrolls only when it's longer than its room, just enough to keep the focused line in view.
    let top = r.y + 126.0;
    let before: f32 = (0..sel.min(rows.len())).map(height).sum();
    let off = (before - (room - 1.6 * SHEET_ROW)).clamp(0.0, all - room);
    cx.g.push_clip(rect(r.x, top, r.w, room + 4.0));
    let mut y = top - off;
    for (k, m) in rows.iter().enumerate() {
        match m {
            Row::Choice(l, on) => {
                let b = rect(r.x + 26.0, y + 3.0, r.w - 52.0, SHEET_ROW - 6.0);
                cx.spot(b, pointer::PANEL, k);
                choice(cx, b, None, l, "", lit.get(LIT + k as u64), *on);
            }
            Row::Note(_) => {
                for (n, l) in notes[k].iter().enumerate() {
                    cx.tx.draw(&mut cx.g, nf, l, x + 4.0, y + 14.0 + n as f32 * 36.0, ui::dust());
                }
            }
            Row::Pick(..) => {}
        }
        y += height(k);
    }
    cx.g.pop_clip();
    // The values side by side
    let mut y = top + room + 16.0;
    if picks > 0.0 {
        cx.g.fill(rect(x, y, w, 1.0), ui::edge(0.24));
        y += 22.0;
    }
    for (k, m) in rows.iter().enumerate() {
        let Row::Pick(name, values, now) = m else { continue };
        let on = lit.get(LIT + k as u64);
        cx.tx.draw(&mut cx.g, body(26.0, 500), name, x, y, ui::dust().mix(ui::paper(), on));
        // As wide as their words ask for, so a long one isn't cut off.
        let f = body(25.0, 700);
        let ws: Vec<f32> = values.iter().map(|v| cx.tx.width(f, v)).collect();
        let pad = ((w - 10.0 * (values.len() as f32 - 1.0) - ws.iter().sum::<f32>()) / values.len() as f32).max(8.0);
        let mut vx = x;
        for (n, v) in values.iter().enumerate() {
            let b = rect(vx, y + 40.0, ws[n] + pad, 58.0);
            cx.spot(b, pointer::PICK, k << 8 | n);
            let picked = n == *now;
            let bg = ui::deep().mix(ui::seat(), if picked { 1.0 } else { 0.45 });
            cx.g.cut(b, 10.0, if picked { bg.mix(ui::paper(), on) } else { bg });
            let vf = body(25.0, if picked { 700 } else { 500 });
            let c = if picked { ui::paper().mix(ui::deep(), on) } else { ui::dust() };
            cx.tx.draw_center(&mut cx.g, vf, v, b.x + b.w / 2.0, b.y + (b.h - vf.line()) / 2.0, c);
            vx += b.w + 10.0;
        }
        y += SHEET_PICK;
    }
    cx.g.pop_alpha();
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
/// That time, over the timeline.
pub fn aim_time(cx: &mut Cx, x: f32, t: f64) {
    tag(cx, x, LINE_Y - 76.0, &logic::fmt_time(t));
}
/// A few words in a small box, around `x`.
fn tag(cx: &mut Cx, x: f32, y: f32, words: &str) {
    let f = body(28.0, 700);
    let w = cx.tx.width(f, words) + 28.0;
    let b = rect((x - w / 2.0).clamp(ui::EDGE, 1920.0 - ui::EDGE - w), y, w, 46.0);
    ui::label_box(cx, b, ui::deep());
    cx.tx.draw_center(&mut cx.g, f, words, b.x + b.w / 2.0, b.y + (b.h - f.line()) / 2.0, ui::paper());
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
    cx.spot_bare(r, pointer::INSIDE, 0);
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

/// The video stopped for good: why, and that OK tries again. `mid`: the card's middle.
pub fn stopped(cx: &mut Cx, mid: f32, words: &str) {
    let (f, hf) = (body(32.0, 400), body(26.0, 700));
    let hint = t!("OK: try again   ·   Back: leave");
    let lines = cx.tx.wrap(f, words, 1100.0, 3);
    let least = cx.tx.width(hf, hint);
    let w = lines.iter().map(|l| cx.tx.width(f, l)).fold(least, f32::max) + 72.0;
    let h = lines.len() as f32 * 42.0 + 96.0;
    let r = rect(960.0 - w / 2.0, mid - h / 2.0, w, h);
    cx.g.cut(r, 18.0, ui::deep().alpha(0.96));
    cx.g.cut_ring(r, 18.0, 2.0, ui::edge(0.2));
    for (n, l) in lines.iter().enumerate() {
        cx.tx.draw_center(&mut cx.g, f, l, 960.0, r.y + 20.0 + n as f32 * 42.0, ui::alert());
    }
    cx.tx.draw_center(&mut cx.g, hf, hint, 960.0, r.b() - 20.0 - hf.line(), ui::dust());
}
