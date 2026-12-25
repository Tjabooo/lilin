//! "You may have fallen asleep in S01 E05 around 23:40": the server (src/doze.js) keeps where someone last pressed a
//! button and which episodes played on their own after that. Playing one of those episodes asks first: go back to that
//! spot, or say they were watched. Words and answers as on the website (public/doze.js).
use super::ready::Target;
use crate::pointer::{Hit, Tap};
use crate::gfx::rect;
use crate::text::{body, display};
use crate::ui::{self, Ease, Lit};
use crate::util::{arr, f, s};
use crate::{key, logic, t, Cx, Key, Nav, Res, Screen};
use alloc::boxed::Box;
use alloc::string::String;
use serde_json::Value;

const BACK: u32 = 1;
const KEEP: u32 = 2;

/// What was about to play.
pub enum Then {
    /// A file, at a spot (None: Resume or Start over is asked as usual).
    File(Box<Value>, Option<f64>),
    Fetch(Target),
}
impl Then {
    fn go(self, cx: &mut Cx) {
        match self {
            Then::File(x, None) => super::player::play_asked(cx, &x, true),
            Then::File(x, Some(at)) => super::player::play(cx, &x, at, true),
            Then::Fetch(x) => super::ready::replace_with(cx, x),
        }
    }
}

pub fn show_key(tmdb: i64) -> String {
    alloc::format!("tv:{}", tmdb)
}
/// What GET /api/me/progress and /api/me/doze say about it: { offers: { "tv:ID": offer } }.
pub fn take(cx: &mut Cx, doze: Option<&Value>) {
    cx.state.doze = doze.and_then(|d| d.get("offers")).cloned().unwrap_or(Value::Null);
}
pub fn offer(cx: &Cx, tmdb: i64) -> Option<&Value> {
    cx.state.doze.get(show_key(tmdb)).filter(|x| tmdb > 0 && f(x, "season").is_some() && f(x, "episode").is_some())
}
/// Is this episode one the offer is about: from the one they dozed off in to the last that played on its own?
fn about(offer: &Value, season: i64, episode: i64) -> bool {
    let n = |v: &Value, k: &str| f(v, k).unwrap_or(0.0) as i64;
    let last = arr(offer, "episodes").last().map(|e| {
        let at = |i: usize| e.get(i).and_then(|x| x.as_f64()).unwrap_or(0.0) as i64;
        (at(0), at(1))
    });
    (season, episode) >= (n(offer, "season"), n(offer, "episode")) && last.map_or(true, |l| (season, episode) <= l)
}
pub fn line(offer: &Value) -> String {
    let ep = logic::episode_label(offer);
    match f(offer, "time").filter(|x| *x >= 1.0) {
        Some(at) => t!("You may have fallen asleep in {0} around {1}.", ep, logic::fmt_time(at)),
        None => t!("You may have fallen asleep around {0}.", ep),
    }
}
/// The question in place of playing that episode straight away. False: nothing to ask.
pub fn asks(cx: &mut Cx, tmdb: i64, season: i64, episode: i64, then: Then, replace: bool) -> Result<(), Then> {
    let Some(o) = offer(cx, tmdb).filter(|o| about(o, season, episode)).cloned() else { return Err(then) };
    let d = Box::new(Dozed::new(cx, tmdb, o, Some(then)));
    if replace {
        cx.nav.push(Nav::Replace(d));
    } else {
        cx.push(d);
    }
    Ok(())
}

pub struct Dozed {
    sid: u32,
    tmdb: i64,
    offer: Value,
    then: Option<Then>,
    choice: usize,
    busy: bool,
    lit: Lit,
    shown: Ease,
}
impl Dozed {
    fn new(cx: &mut Cx, tmdb: i64, offer: Value, then: Option<Then>) -> Dozed {
        Dozed { sid: cx.sid(), tmdb, offer, then, choice: 0, busy: false, lit: Lit::default(), shown: Ease::at(0.0) }
    }
    /// Go back was picked already (the player's own card).
    pub fn going_back(cx: &mut Cx, tmdb: i64, offer: Value) -> Dozed {
        let mut d = Dozed::new(cx, tmdb, offer, None);
        d.answer(cx, true);
        d
    }
    fn answer(&mut self, cx: &mut Cx, back: bool) {
        self.busy = true;
        let body = serde_json::json!({ "key": show_key(self.tmdb), "answer": if back { "back" } else { "keep" } });
        cx.post("/api/me/doze", body, self.sid, if back { BACK } else { KEEP });
    }
    /// The episode and spot the server says to go back to.
    fn resume(&mut self, cx: &mut Cx, r: &Value) {
        let (se, ep, at) = (f(r, "season").unwrap_or(1.0) as i64, f(r, "episode").unwrap_or(1.0) as i64, f(r, "time").unwrap_or(0.0));
        let tmdb = self.tmdb;
        let same = |x: &&Value| f(x, "season").map(|n| n as i64) == Some(se) && f(x, "episode").map(|n| n as i64) == Some(ep) && super::player::show_tmdb(cx, x) == tmdb;
        let file = cx.state.library.iter().find(|x| logic::progress_ref(x) == s(r, "ref")).or_else(|| cx.state.library.iter().find(same)).cloned();
        match file {
            Some(x) if !crate::util::b(&x, "converting") => super::player::play(cx, &x, at, true),
            _ => {
                let sh = cx.state.shows.iter().find(|x| crate::util::id(x, "tmdbId") == alloc::format!("{}", tmdb));
                let (title, art) = sh.map(|x| (String::from(s(x, "title")), String::from(s(x, "backdrop")))).unwrap_or_default();
                let sub = logic::episode_label(r);
                super::ready::replace_with(cx, Target { tv: true, tmdb, season: se, episode: ep, title, sub, art, allow_cam: false });
            }
        }
    }
}
impl Screen for Dozed {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn overlay(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 12.0);
        cx.g.fill(rect(0.0, 0.0, 1920.0, 1080.0), ui::deep().alpha(0.9 * a));
        cx.g.push_alpha(a);
        let r = rect(460.0, 320.0 + 20.0 * (1.0 - a), 1000.0, 440.0);
        ui::panel(cx, r);
        let (x, w) = (r.x + 60.0, r.w - 120.0);
        cx.tx.draw(&mut cx.g, body(26.0, 500), t!("Dozed off?"), x, r.y + 48.0, ui::dust());
        let words = alloc::format!("{} {}", line(&self.offer), t!("Go back to there?"));
        cx.tx.para(&mut cx.g, display(38.0, 700), &words, x, r.y + 96.0, w, 3, 48.0, ui::paper());
        if self.busy {
            ui::hold_on(cx, r.b() - 130.0, t!("Loading…"), false);
        } else {
            self.lit.focus(self.choice as u64 + 1);
            self.lit.step(cx);
            let bw = (w - 24.0) / 2.0;
            for (n, l) in [t!("Go back"), t!("I watched them")].iter().enumerate() {
                let lit = self.lit.get(n as u64 + 1);
                let b = rect(x + n as f32 * (bw + 24.0), r.b() - 140.0, bw, 84.0);
                cx.spot(b, 1, n);
                ui::pill(cx, b, l, body(30.0, 700), ui::Pill::Plain, lit);
            }
        }
        cx.g.pop_alpha();
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if hit.zone == 0 {
            return Tap::Done;
        }
        self.choice = hit.n;
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        match k.code {
            key::LEFT | key::UP => self.choice = 0,
            key::RIGHT | key::DOWN => self.choice = 1,
            key::ENTER if !self.busy => self.answer(cx, self.choice == 0),
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if res.ok() {
            for (k, to) in [("progress", 0), ("finished", 1), ("seen", 2)] {
                if let Some(v) = res.json.get(k).filter(|v| v.is_object()) {
                    match to {
                        0 => cx.state.progress = v.clone(),
                        1 => cx.state.finished = v.clone(),
                        _ => cx.state.seen = v.clone(),
                    }
                }
            }
            take(cx, res.json.get("doze"));
        }
        // Answered, here or on another device meanwhile, or no answer to be had: it isn't asked again this time.
        if let Some(m) = cx.state.doze.as_object_mut() {
            m.remove(&show_key(self.tmdb));
        }
        if tag == BACK {
            let r = res.json.get("resume").filter(|r| res.ok() && r.is_object()).cloned();
            // Nothing from the server: the offer itself says where.
            let r = r.unwrap_or_else(|| self.offer.clone());
            self.resume(cx, &r);
            return;
        }
        match self.then.take() {
            Some(x) => x.go(cx),
            None => cx.back(),
        }
    }
}
