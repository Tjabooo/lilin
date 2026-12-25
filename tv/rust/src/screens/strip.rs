//! The show's episodes over the player (Up while watching): the seasons, and the chosen one's episodes in a row like on
//! the show's page. The video keeps playing behind it until something else is picked.
use super::browse::{self, Act, Card, Kind};
use super::title::{not_out, today};
use crate::pointer::{Hit, Tap};
use crate::gfx::{hexa, rect};
use crate::text::{body, display};
use crate::ui::{self, Ease, Lit};
use crate::util::{arr, f, s};
use crate::{key, logic, t, Cx, Key, Res};
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::Value;

/// Answers for the strip carry this flag; with SEASON, the season number.
pub const TAG: u32 = 1 << 24;
const SEASON: u32 = 1 << 23;
const STEP: f32 = 400.0 + browse::CARD_GAP;
const CHIP: f32 = 82.0;

pub enum Did {
    Nothing,
    Close,
    Play(i64, i64, String),
}

/// For a pointer.
const SEASONS: u32 = 1;
const EPISODES: u32 = 2;

pub struct Strip {
    sid: u32,
    tmdb: i64,
    now: (i64, i64),
    back: String,
    seasons: Vec<Value>,
    eps: Vec<(i64, Vec<Value>)>,
    asked: Vec<i64>,
    failed: bool,
    /// Your own copies: (season, episode, progress key).
    mine: Vec<(i64, i64, String)>,
    at_seasons: bool,
    si: usize,
    ei: usize,
    x: Ease,
    chips: Ease,
    shown: Ease,
    lit: Lit,
    wave: ui::Wave,
}
impl Strip {
    /// None: a show with nothing to list (not on TMDB, and only this episode here).
    pub fn new(cx: &mut Cx, sid: u32, tmdb: i64, show: &str, now: (i64, i64)) -> Option<Strip> {
        let own = logic::show_seasons(&cx.state.library, show);
        let mine: Vec<(i64, i64, String)> = own
            .iter()
            .flat_map(|se| se.episodes.iter().filter_map(move |e| f(e, "episode").map(|n| (se.number, n as i64, logic::progress_ref(e)))))
            .collect();
        let mut me = Strip {
            sid,
            tmdb,
            now,
            back: String::from(cx.state.show(show).map(|x| s(x, "backdrop")).unwrap_or("")),
            seasons: Vec::new(),
            eps: Vec::new(),
            asked: Vec::new(),
            failed: false,
            mine,
            at_seasons: false,
            si: 0,
            ei: 0,
            x: Ease::at(0.0),
            chips: Ease::at(0.0),
            shown: Ease::at(0.0),
            lit: Lit::default(),
            wave: ui::Wave::default(),
        };
        if tmdb > 0 {
            cx.get(&alloc::format!("/api/tv/{}/seasons", tmdb), sid, TAG);
        } else if me.mine.len() < 2 {
            return None;
        } else {
            for se in &own {
                me.seasons.push(serde_json::json!({ "number": se.number }));
                let list = se.episodes.iter().map(|e| serde_json::json!({ "number": e["episode"], "name": e.get("episodeName"), "still": e.get("still"), "airDate": "2000-01-01" })).collect();
                me.eps.push((se.number, list));
            }
            me.start();
        }
        Some(me)
    }
    fn season(&self) -> Option<i64> {
        self.seasons.get(self.si).and_then(|x| f(x, "number")).map(|n| n as i64)
    }
    fn list(&self) -> Option<&Vec<Value>> {
        let n = self.season()?;
        self.eps.iter().find(|x| x.0 == n).map(|x| &x.1)
    }
    /// On the episode that's playing.
    fn start(&mut self) {
        if let Some(i) = self.seasons.iter().position(|x| f(x, "number").map(|n| n as i64) == Some(self.now.0)) {
            self.si = i;
        }
        self.to_now();
    }
    fn to_now(&mut self) {
        self.ei = 0;
        if self.season() == Some(self.now.0) {
            let now = self.now.1;
            self.ei = self.list().and_then(|l| l.iter().position(|e| f(e, "number").map(|n| n as i64) == Some(now))).unwrap_or(0);
        }
        self.x.jump((self.ei as f32 - 1.0).max(0.0) * STEP);
    }
    fn fetch(&mut self, cx: &mut Cx) {
        if let Some(n) = self.season().filter(|n| self.tmdb > 0 && *n >= 0 && !self.asked.contains(n)) {
            self.asked.push(n);
            cx.get(&alloc::format!("/api/tv/{}/season/{}", self.tmdb, n), self.sid, TAG | SEASON | n as u32);
        }
    }
    pub fn on_http(&mut self, cx: &mut Cx, tag: u32, res: &Res) {
        if tag & SEASON != 0 {
            let n = (tag & (SEASON - 1)) as i64;
            if !res.ok() {
                self.asked.retain(|x| *x != n);
                self.failed = true;
                return;
            }
            self.eps.push((n, arr(&res.json, "episodes").to_vec()));
            if self.season() == Some(n) {
                self.to_now();
            }
            return;
        }
        if !res.ok() {
            self.failed = true;
            return;
        }
        self.seasons = arr(&res.json, "seasons").iter().filter(|x| f(x, "number").is_some()).cloned().collect();
        self.start();
        self.fetch(cx);
    }
    fn to_season(&mut self, cx: &mut Cx, to: usize) {
        if to != self.si && to < self.seasons.len() {
            self.si = to;
            self.failed = false;
            self.to_now();
            self.fetch(cx);
        }
    }
    /// A click: beside the seasons and the cards it closes.
    pub fn tap(&mut self, cx: &mut Cx, hit: Hit) -> Tap {
        match hit.zone {
            SEASONS => {
                self.at_seasons = true;
                self.to_season(cx, hit.n);
                Tap::Done
            }
            EPISODES => {
                self.at_seasons = false;
                self.ei = hit.n;
                Tap::Ok
            }
            _ => Tap::Key(key::BACK),
        }
    }
    pub fn key(&mut self, cx: &mut Cx, k: Key) -> Did {
        let n = self.list().map(|l| l.len()).unwrap_or(0);
        match k.code {
            key::BACK | key::MENU => return Did::Close,
            key::UP if !self.at_seasons && self.seasons.len() > 1 => self.at_seasons = true,
            key::DOWN | key::ENTER if self.at_seasons => {
                if n > 0 {
                    self.at_seasons = false;
                }
            }
            key::DOWN => return Did::Close,
            key::LEFT | key::RIGHT if self.at_seasons => {
                let to = if k.code == key::LEFT { self.si.saturating_sub(1) } else { (self.si + 1).min(self.seasons.len().saturating_sub(1)) };
                self.to_season(cx, to);
            }
            key::LEFT => self.ei = self.ei.saturating_sub(1),
            key::RIGHT => self.ei = (self.ei + 1).min(n.saturating_sub(1)),
            key::ENTER => {
                let (Some(se), Some(e)) = (self.season(), self.list().and_then(|l| l.get(self.ei))) else { return Did::Nothing };
                let ep = f(e, "number").unwrap_or(0.0) as i64;
                if (se, ep) == self.now {
                    return Did::Close;
                }
                if not_out(e, &today()) && !self.mine.iter().any(|m| m.0 == se && m.1 == ep) {
                    cx.toast(t!("This episode isn’t out yet."));
                    return Did::Nothing;
                }
                return Did::Play(se, ep, String::from(s(e, "still")));
            }
            _ => {}
        }
        Did::Nothing
    }
    pub fn draw(&mut self, cx: &mut Cx) {
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 13.0);
        cx.g.push_alpha(a);
        cx.g.vgrad(rect(0.0, 400.0, 1920.0, 680.0), &[(0.0, hexa(0x0A0508, 0.0)), (0.3, hexa(0x0A0508, 0.82)), (1.0, hexa(0x0A0508, 0.96))]);
        let x = ui::EDGE;
        let y = 590.0 + 24.0 * (1.0 - a);
        self.lit.focus(if self.at_seasons { 1000 + self.si as u64 } else { self.ei as u64 + 1 });
        self.lit.step(cx);
        let h = display(36.0, 700);
        let hw = cx.tx.draw(&mut cx.g, h, t!("Episodes"), x, y + (60.0 - h.line()) / 2.0, ui::paper());
        if self.seasons.len() > 1 {
            let lo = x + hw + 48.0;
            let room = 1920.0 - ui::EDGE - lo;
            let fit = libm::floorf((room + 12.0) / CHIP);
            self.chips.set((self.si as f32 - fit + 3.0).max(0.0).min((self.seasons.len() as f32 - fit).max(0.0)) * CHIP);
            let sx = self.chips.step(cx, 14.0);
            for n in 0..self.seasons.len() {
                let r = rect(lo + n as f32 * CHIP - sx, y, 70.0, 60.0);
                let out = (lo - r.x).max(0.0) + (r.r() - (lo + room)).max(0.0);
                let fade = (1.0 - out / 40.0).clamp(0.0, 1.0);
                if fade <= 0.0 {
                    continue;
                }
                let label = crate::util::id(&self.seasons[n], "number");
                let lit = self.lit.get(1000 + n as u64);
                cx.g.push_alpha(fade);
                cx.spot(r, SEASONS, n);
                ui::pill(cx, r, &label, body(26.0, 700), if n == self.si { ui::Pill::Primary } else { ui::Pill::Quiet }, lit);
                cx.g.pop_alpha();
            }
        }
        self.cards(cx, x, y + 90.0);
        let hints = if self.at_seasons {
            [t!("Left / Right: season"), t!("Down: episodes"), t!("Back: close")]
        } else {
            [t!("OK: play"), if self.seasons.len() > 1 { t!("Up: seasons") } else { "" }, t!("Down: close")]
        };
        let hf = body(24.0, 400);
        let mut hx = x;
        for l in hints.iter().filter(|l| !l.is_empty()) {
            hx += cx.tx.draw(&mut cx.g, hf, l, hx, 1026.0, ui::dust().alpha(0.8)) + 40.0;
        }
        cx.g.pop_alpha();
    }
    fn cards(&mut self, cx: &mut Cx, x: f32, y: f32) {
        let Some(list) = self.list().cloned() else {
            if self.failed {
                cx.tx.draw(&mut cx.g, body(28.0, 400), t!("Couldn’t load the episodes. Close this and try again."), x, y + 90.0, ui::dust());
            } else {
                browse::ghost_row(cx, Kind::Svt, x, y);
            }
            return;
        };
        if list.is_empty() {
            cx.tx.draw(&mut cx.g, body(28.0, 400), t!("No episodes listed yet."), x, y + 90.0, ui::dust());
            return;
        }
        let se = self.season().unwrap_or(0);
        let day = today();
        let shield = crate::shield::Shield::of(cx, self.tmdb, &self.seasons, Some(self.now));
        let max_x = (list.len() as f32 * STEP - browse::CARD_GAP - browse::ROW_WIDTH).max(0.0);
        self.x.set(((self.ei as f32 - 1.0).max(0.0) * STEP).min(max_x));
        let sx = self.x.step(cx, 13.0);
        for (i, e) in list.iter().enumerate() {
            let px = x + i as f32 * STEP - sx;
            if px > 1920.0 || px + STEP < 0.0 {
                continue;
            }
            let ep = f(e, "number").unwrap_or(0.0) as i64;
            let mut c = Card::new(alloc::format!("strip{}", ep), Kind::Svt, String::new(), Act::Nothing);
            c.title = match s(e, "name") {
                "" => t!("Episode {0}", alloc::format!("{}", ep)),
                name => alloc::format!("{}. {}", ep, name),
            };
            let own = self.mine.iter().find(|m| m.0 == se && m.1 == ep);
            let out = own.is_some() || !not_out(e, &day);
            let hidden = shield.as_ref().is_some_and(|x| x.hides(se, ep));
            c.img = String::from(if s(e, "still").is_empty() || hidden { self.back.as_str() } else { s(e, "still") });
            c.sub = if (se, ep) == self.now {
                String::from(t!("Playing now"))
            } else if !out {
                match s(e, "airDate") {
                    "" => String::from(t!("Coming soon")),
                    d => browse::soon_sub(&serde_json::json!({ "date": d })),
                }
            } else {
                f(e, "runtime").filter(|m| *m > 0.0).map(|m| t!("{0} min", alloc::format!("{}", m as i64))).unwrap_or_default()
            };
            if let Some(p) = own.and_then(|m| cx.state.progress.get(&m.2)).filter(|p| logic::resumable(Some(p))) {
                c.bar = Some(Some((f(p, "time").unwrap_or(0.0) / f(p, "duration").unwrap_or(1.0)) as f32));
            } else if (se, ep) != self.now && cx.state.seen_episode(self.tmdb, se, ep) {
                c.watched = true;
            }
            let lit = if self.at_seasons { 0.0 } else { self.lit.get(i as u64 + 1) };
            cx.g.push_alpha(if out { 1.0 } else { 0.5 });
            let (w, h) = Kind::Svt.size();
            cx.spot_card(rect(px, y, w, h), Kind::Svt.height(), EPISODES, i);
            browse::draw_card(cx, &c, px, y, lit);
            cx.g.pop_alpha();
        }
        if !self.at_seasons {
            let mid = x + self.ei as f32 * STEP - self.x.to + 200.0;
            self.wave.draw(cx, 1, 0.0, 1920.0, y + Kind::Svt.height() + browse::WAVE_Y - 6.0, mid, 200.0);
        }
    }
}
