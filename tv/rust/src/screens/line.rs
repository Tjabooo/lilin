//! One line: a film by one sentence from it (src/one-line.js picks them). No poster, no title: Right brings another,
//! OK plays it, and only then does the screen say which film it is.
use super::ready;
use crate::gfx::rect;
use crate::pointer::{Hit, Tap};
use crate::text::{body, display};
use crate::ui::{self, Ease};
use crate::util::s;
use crate::{key, t, Cx, Key, Res, Screen};
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::Value;

const LINE: u32 = 1;
const PLAY: u32 = 1;
const OTHER: u32 = 2;
/// The accent under it, and how wide.
const WAVE_Y: f32 = 760.0;
const HALF: f32 = 190.0;

pub struct OneLine {
    sid: u32,
    /// What came up so far: { line, lang, title }. The one after the one on screen is asked for ahead.
    lines: Vec<Value>,
    at: usize,
    asking: bool,
    /// There's nothing to pick from, or it couldn't be asked: these words instead.
    none: String,
    shown: Ease,
}
impl OneLine {
    pub fn new(cx: &mut Cx) -> OneLine {
        let mut s = OneLine { sid: cx.sid(), lines: Vec::new(), at: 0, asking: false, none: String::new(), shown: Ease::at(0.0) };
        s.ask(cx);
        s
    }
    fn ask(&mut self, cx: &mut Cx) {
        if self.asking || self.at + 1 < self.lines.len() {
            return;
        }
        self.asking = true;
        let ids: Vec<String> = self.lines.iter().rev().take(250).map(|l| crate::util::id(&l["title"], "id")).collect();
        cx.get(&alloc::format!("/api/tv/line?not={}", ids.join(",")), self.sid, LINE);
    }
    fn go(&mut self, cx: &mut Cx, ahead: bool) {
        // Past the last one while it's still on its way: it shows when it comes.
        let to = if ahead { (self.at + 1).min(self.lines.len()) } else { self.at.saturating_sub(1) };
        if to != self.at {
            self.at = to;
            self.shown.jump(0.0);
        }
        self.ask(cx);
    }
    fn play(&mut self, cx: &mut Cx) {
        let Some(l) = self.lines.get(self.at) else {
            self.none.clear();
            self.ask(cx);
            return;
        };
        let x = &l["title"];
        let art = String::from(if s(x, "backdrop").is_empty() { s(x, "poster") } else { s(x, "backdrop") });
        let tmdb = crate::util::i(x, "id").unwrap_or(0);
        let x = ready::Target { tv: false, tmdb, season: 0, episode: 0, title: String::from(s(x, "title")), sub: crate::util::i(x, "year").map(|y| y.to_string()).unwrap_or_default(), art, allow_cam: false };
        ready::play_first(cx, x);
    }
}

impl Screen for OneLine {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn idle_ok(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        cx.tx.draw(&mut cx.g, body(31.0, 500), t!("One line"), ui::EDGE, 82.0, ui::dust());
        cx.tx.draw_right(&mut cx.g, body(28.0, 500), t!("A film you haven’t seen"), 1920.0 - ui::EDGE, 84.0, ui::dust());
        let Some(l) = self.lines.get(self.at) else {
            if self.none.is_empty() {
                ui::hold_on(cx, 470.0, t!("Looking for a good one…"), false);
            } else {
                let f = body(34.0, 500);
                for (n, l) in cx.tx.wrap(f, &self.none, 1100.0, 3).iter().enumerate() {
                    cx.tx.draw_center(&mut cx.g, f, l, 960.0, 470.0 + n as f32 * 48.0, ui::paper());
                }
            }
            return;
        };
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 6.0);
        let words = if s(l, "lang") == "sv" { alloc::format!("”{}”", s(l, "line")) } else { alloc::format!("“{}”", s(l, "line")) };
        let mut f = display(92.0, 600);
        let mut lines = cx.tx.wrap(f, &words, 1400.0, 9);
        if lines.len() > 3 {
            f = display(74.0, 600);
            lines = cx.tx.wrap(f, &words, 1400.0, 9);
        }
        // Rows of about the same length: as narrow as it goes without another row.
        let (mut lo, mut hi) = (500.0f32, 1400.0f32);
        while hi - lo > 24.0 && lines.len() > 1 {
            let mid = (lo + hi) / 2.0;
            let try_lines = cx.tx.wrap(f, &words, mid, 9);
            if try_lines.len() > lines.len() || try_lines.iter().any(|l| cx.tx.width(f, l) > mid) {
                lo = mid;
            } else {
                hi = mid;
                lines = try_lines;
            }
        }
        let step = libm::roundf(f.size * 1.14);
        let top = 440.0 - step * lines.len() as f32 / 2.0;
        cx.g.push_alpha(a);
        for (n, l) in lines.iter().enumerate() {
            cx.tx.draw_center(&mut cx.g, f, l, 960.0, top + n as f32 * step + (step - f.line()) / 2.0 + (1.0 - a) * 14.0, ui::paper());
        }
        cx.g.pop_alpha();
        ui::wave(cx, 0.0, 1920.0, WAVE_Y, 10.0, 960.0, HALF);
        cx.spot(rect(960.0 - HALF, WAVE_Y - 40.0, HALF * 2.0, 120.0), PLAY, 0);
        cx.tx.draw_center(&mut cx.g, body(36.0, 700), t!("Play it"), 960.0, WAVE_Y + 26.0, ui::paper());
        let hint = alloc::format!("{}  ·  {}", t!("Right: another line"), t!("The title shows when it starts"));
        let hf = body(28.0, 500);
        let w = cx.tx.width(hf, &hint);
        cx.spot(rect(960.0 - w / 2.0 - 20.0, 950.0, w + 40.0, 70.0), OTHER, 0);
        cx.tx.draw_center(&mut cx.g, hf, &hint, 960.0, 966.0, ui::dust());
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        match hit.zone {
            PLAY => Tap::Ok,
            OTHER => Tap::Key(key::RIGHT),
            _ => Tap::Done,
        }
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        match k.code {
            key::RIGHT => self.go(cx, true),
            key::LEFT => self.go(cx, false),
            key::ENTER | key::PLAY | key::PLAYPAUSE => self.play(cx),
            key::UP | key::DOWN => {}
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, _tag: u32, res: Res) {
        self.asking = false;
        cx.redraw();
        if !res.ok() {
            self.none = res.error();
        } else if s(&res.json, "line").is_empty() {
            self.none = String::from(t!("No film to pick from here: you’ve seen them all, or they have no subtitles saved."));
        } else {
            self.none.clear();
            self.lines.push(res.json.clone());
            self.ask(cx); // the one after the one on screen, so Right answers at once
        }
    }
}
