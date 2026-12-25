//! Pick for me: how much time there is, and three things that fit it, one to start, one you're in the middle of and one
//! from My list when there are such (src/time-plan.js works out what fits and what suits this person). Others with one
//! press.
use crate::gfx::rect;
use crate::text::{body, display};
use crate::ui::{self, Lit};
use crate::util::{arr, f, i, s};
use crate::{host, key, logic, t, Cx, Key, Res, Screen};
use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::{json, Value};

/// Minutes, as the server knows them (LENGTHS in public/time-plan.js).
const LENGTHS: [u32; 4] = [20, 45, 90, 150];
/// What was picked last on this TV.
const KEY: &str = "lilin:tv-pick-min";
const W: f32 = 554.0;
const GAP: f32 = 33.0;
const ART_H: f32 = 312.0;

#[derive(Clone, Copy, PartialEq)]
enum At {
    Time(usize),
    Card(usize),
    Others,
}
pub struct Pick {
    sid: u32,
    len: usize,
    at: At,
    items: Vec<Value>,
    from: usize,
    seq: u32,
    note: String,
    lit: Lit,
}
impl Pick {
    pub fn new(cx: &mut Cx) -> Pick {
        let saved = host::load(KEY).and_then(|v| v.trim().parse::<u32>().ok());
        let len = LENGTHS.iter().position(|x| Some(*x) == saved).unwrap_or(2);
        let mut p = Pick { sid: cx.sid(), len, at: At::Time(len), items: Vec::new(), from: 0, seq: 0, note: String::new(), lit: Lit::default() };
        p.load(cx);
        p
    }
    fn load(&mut self, cx: &mut Cx) {
        self.seq += 1;
        self.items.clear();
        self.from = 0;
        self.note.clear();
        let m = LENGTHS[self.len];
        // tz: minutes behind UTC, as a browser counts them.
        cx.get(&alloc::format!("/api/me/fits?min={}&or={}&tz={}&type=all", m, m, -host::tz_minutes() as i64), self.sid, self.seq);
    }
    fn shown(&self) -> usize {
        (self.items.len() - self.from.min(self.items.len())).min(3)
    }
    fn label(n: usize) -> String {
        match LENGTHS[n] {
            90 => String::from(t!("An hour and a half")),
            150 => String::from(t!("All evening")),
            m => t!("{0} minutes", m.to_string()),
        }
    }
}
/// One of each kind in turn, so the three aren't all the show they're halfway through.
fn mixed(items: &[Value]) -> Vec<Value> {
    let group = |x: &Value| match s(x, "kind") {
        "finish" | "next" => 1,
        "list" => 2,
        _ => 0,
    };
    let mut groups: Vec<Vec<Value>> = (0..3).map(|g| items.iter().filter(|x| group(x) == g).cloned().collect::<Vec<_>>()).collect();
    let mut out = Vec::new();
    while groups.iter().any(|g| !g.is_empty()) {
        for g in groups.iter_mut().filter(|g| !g.is_empty()) {
            out.push(g.remove(0));
        }
    }
    out
}
fn why(x: &Value) -> &'static str {
    match s(x, "kind") {
        "finish" => t!("Finish it"),
        "next" => t!("Your next episode"),
        "list" => t!("From My list"),
        "here" => t!("Ready to play"),
        _ => t!("Your kind of thing"),
    }
}
fn facts(x: &Value) -> String {
    let mins = i(x, "minutes").filter(|m| *m > 0).map(|m| t!("{0} min", m.to_string())).unwrap_or_default();
    let n = i(x, "episodes").unwrap_or(0);
    let what = if n > 1 {
        t!("{0} episodes", n.to_string())
    } else if let (Some(se), Some(ep)) = (i(x, "season"), i(x, "episode")) {
        t!("S{0} E{1}", logic::pad2(se), logic::pad2(ep))
    } else {
        crate::util::year(x)
    };
    let stars = f(x, "rating").filter(|r| *r > 0.0).map(|r| alloc::format!("★ {}", super::browse::fmt_rating(r))).unwrap_or_default();
    crate::util::join(&[&what, &mins, &stars], "  ·  ")
}

impl Screen for Pick {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn idle_ok(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        ui::brand(cx, t!("Pick for me"), 64.0);
        cx.tx.draw(&mut cx.g, display(58.0, 700), t!("How much time have you got?"), ui::EDGE, 164.0, ui::paper());
        self.lit.focus(match self.at {
            At::Time(n) => 1 + n as u64,
            At::Card(n) => 100 + (self.from + n) as u64,
            At::Others => 50,
        });
        self.lit.step(cx);
        let pf = body(30.0, 700);
        let mut x = ui::EDGE;
        for n in 0..LENGTHS.len() {
            let l = Self::label(n);
            let w = ui::pill_w(cx, &l, pf, 32.0, 170.0);
            let lit = self.lit.get(1 + n as u64);
            ui::pill(cx, rect(x, 262.0, w, 70.0), &l, pf, if n == self.len { ui::Pill::Primary } else { ui::Pill::Plain }, lit);
            x += w + 16.0;
        }
        if self.items.is_empty() {
            if self.note.is_empty() {
                ui::hold_on(cx, 580.0, t!("Looking for something that fits…"), false);
            } else {
                let n = self.note.clone();
                cx.tx.para(&mut cx.g, body(32.0, 400), &n, ui::EDGE, 440.0, 1200.0, 3, 44.0, ui::dust());
            }
            return;
        }
        for n in 0..self.shown() {
            let item = self.items[self.from + n].clone();
            let lit = self.lit.get(100 + (self.from + n) as u64);
            let r = rect(ui::EDGE + n as f32 * (W + GAP), 396.0, W, ART_H);
            let pic = if s(&item, "still").is_empty() { s(&item, "backdrop") } else { s(&item, "still") };
            let pic = if pic.is_empty() { String::from(s(&item, "poster")) } else { ui::tmdb_size(pic, "w780") };
            ui::picture(cx, &pic, r, 30.0, Some(ui::deep().mix(ui::curtain(), 1.0)), 0.78 + 0.22 * lit);
            cx.g.cut_ring(r, 30.0, 2.0 + lit, ui::edge(0.16 + 0.8 * lit));
            ui::under(cx, r, lit);
            let y = r.b() + 30.0;
            cx.tx.draw_fit(&mut cx.g, body(24.0, 500), why(&item), r.x, y, W, ui::dust());
            let tf = display(38.0, 700);
            let mut ty = y + 36.0;
            for l in cx.tx.wrap(tf, s(&item, "title"), W, 2) {
                cx.tx.draw(&mut cx.g, tf, &l, r.x, ty, ui::dust().mix(ui::paper(), 0.6 + 0.4 * lit));
                ty += 46.0;
            }
            cx.tx.draw_fit(&mut cx.g, body(26.0, 400), &facts(&item), r.x, ty + 8.0, W, ui::dust().mix(ui::paper(), 0.3));
        }
        if self.items.len() > 3 {
            let l = t!("Show others");
            let w = ui::pill_w(cx, l, pf, 34.0, 240.0);
            let lit = self.lit.get(50);
            ui::pill(cx, rect(ui::EDGE, 950.0, w, 74.0), l, pf, ui::Pill::Plain, lit);
        }
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        let n = self.shown();
        match (k.code, self.at) {
            (key::LEFT, At::Time(i)) => self.at = At::Time(i.saturating_sub(1)),
            (key::RIGHT, At::Time(i)) => self.at = At::Time((i + 1).min(LENGTHS.len() - 1)),
            (key::DOWN, At::Time(i)) if n > 0 => self.at = At::Card(i.min(n - 1)),
            (key::ENTER, At::Time(i)) => {
                if i != self.len || !self.note.is_empty() {
                    self.len = i;
                    host::save(KEY, &LENGTHS[i].to_string());
                    self.load(cx);
                } else if n > 0 {
                    self.at = At::Card(0);
                }
            }
            (key::LEFT, At::Card(i)) => self.at = At::Card(i.saturating_sub(1)),
            (key::RIGHT, At::Card(i)) => self.at = At::Card((i + 1).min(n.saturating_sub(1))),
            (key::UP, At::Card(_)) => self.at = At::Time(self.len),
            (key::DOWN, At::Card(_)) if self.items.len() > 3 => self.at = At::Others,
            (key::ENTER, At::Card(i)) => {
                if let Some(x) = self.items.get(self.from + i) {
                    let t = json!({ "type": s(x, "type"), "id": x.get("id"), "title": s(x, "title"), "year": x.get("year"), "poster": s(x, "poster"), "backdrop": s(x, "backdrop"), "rating": x.get("rating") });
                    let page = super::title::TitleScreen::new(cx, t);
                    cx.push(Box::new(page));
                }
            }
            (key::UP, At::Others) => self.at = At::Card(0),
            (key::ENTER, At::Others) => {
                // Round to the first ones again at the end.
                self.from = if self.from + 3 >= self.items.len() { 0 } else { self.from + 3 };
            }
            (key::LEFT | key::RIGHT | key::UP | key::DOWN, _) => {}
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if tag != self.seq {
            return;
        }
        if res.ok() {
            self.items = mixed(arr(&res.json, "items"));
        }
        if self.items.is_empty() {
            self.note = if res.ok() { String::from(t!("Nothing fits that right now. Try another length.")) } else { res.error() };
        } else if self.at == At::Time(self.len) {
            self.at = At::Card(0);
        }
        cx.redraw();
    }
}
