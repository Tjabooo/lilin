//! A film's or show's page from Discover or Search. Play first: Play is the one gold button; yours plays, anything
//! else gets ready (ready.rs, src/tv-play.js on the server). Downloads are started on the website, not here.
//! Reviews people wrote on Lilin (src/reviews.js) sit in a row under the hero; OK on one reads it in full.
//! They're read-only here: writing one is the website's job.
use super::browse::{self, Mine};
use crate::pointer::{Hit, Tap};
use crate::gfx::rect;
use crate::logic::Pending;
use crate::text::{body, display};
use crate::ui::{self, Lit};
use crate::util::{arr, b, f, id, s, year};
use crate::{key, t, Cx, Key, Res, Screen};
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::Value;

const LOGO: u32 = 1;
const SEASONS: u32 = 3;
const FOLLOW_T: u32 = 7;
const FOLLOWED: u32 = 8;
const COPIES: u32 = 9;
const EP_T: u32 = 10;
/// No connection when the seasons were asked for: again.
const SEASONS_T: u32 = 19;
const REVIEWS: u32 = 11;
/// Is it on My list; and the answer to putting it there or taking it off.
const LISTED: u32 = 12;
const LISTING: u32 = 13;
/// A season's episodes come back tagged EPS + its number.
const EPS: u32 = 1000;
const EP_STEP: f32 = 400.0 + browse::CARD_GAP;

/// Where the remote is on the page: the hero (seasons, buttons) or one of the rows under it.
#[derive(Clone, Copy, PartialEq)]
enum Zone {
    Hero,
    /// A show: the chosen season's episodes, in a row under the season chips.
    Episodes,
    Reviews,
    Cast,
    Similar,
}
/// Someone in the cast: TMDB id, name, part, photo. OK opens their page (person.rs).
struct Person {
    id: String,
    name: String,
    part: String,
    photo: String,
}
/// A written review from /api/reviews (stars 0 = none given).
struct Review {
    name: String,
    avatar: String,
    stars: f32,
    text: String,
    spoiler: bool,
    mine: bool,
    friend: bool,
}
const REVIEW_W: f32 = 600.0;
const REVIEW_H: f32 = 296.0;
const REVIEW_STEP: f32 = REVIEW_W + browse::CARD_GAP;
const READ_LINES: usize = 13;
const PAGE_X: f32 = ui::EDGE;
const FACE: f32 = 196.0;
const FACE_H: f32 = 236.0;
const FACE_STEP: f32 = FACE + browse::CARD_GAP;

#[derive(Clone, Copy, PartialEq)]
enum Do {
    Play,
    Soon,
    Mine,
    /// On or off My list.
    List,
}

/// A show's button at the top: where you are in it.
enum Go {
    /// Not known yet (the seasons, or the episodes of that season, are on their way): its place is kept.
    Wait,
    /// Nothing to play: you're caught up, or it isn't out.
    Nothing,
    /// Season, episode, and the resume point when it's partway.
    To(i64, i64, Option<Value>),
}

/// What's on the page, for a pointer.
const ON_TOP: u32 = 1;
const ON_SEASONS: u32 = 2;
const ON_EPISODES: u32 = 3;
const ON_REVIEWS: u32 = 4;
const ON_CAST: u32 = 5;
const ON_SIMILAR: u32 = 6;

pub struct TitleScreen {
    sid: u32,
    t: Value,
    tv: bool,
    tid: String,
    mine: Option<Mine>,
    logo: String,
    cast: Vec<Person>,
    similar: Vec<browse::Card>,
    /// From the title's own page: minutes, seasons, age rating (facts()).
    runtime: i64,
    n_seasons: i64,
    cert: String,
    tagline: String,
    /// A film's scene during or after the credits (crate::stinger): one quiet line under the facts.
    stinger: u8,
    zone: Zone,
    ci: usize,
    mi: usize,
    scroll: ui::Ease,
    cast_x: ui::Ease,
    sim_x: ui::Ease,
    /// Where the rows start on the page, before scrolling (set while drawing).
    cast_top: f32,
    sim_top: f32,
    seasons: Vec<Value>,
    seasons_note: String,
    seasons_err: bool,
    /// Not answered yet.
    seasons_wait: bool,
    si: usize,
    at_seasons: bool,
    actions: Vec<Do>,
    /// On My list? None: not known (or a server that doesn't say): no button.
    listed: Option<bool>,
    listing: bool,
    ai: usize,
    status: String,
    status_err: bool,
    on_way: Option<Pending>,
    alive: bool,
    follow: u32,
    lit: Lit,
    wave: ui::Wave,
    chip_scroll: ui::Ease,
    /// copy-check (src/copy-check.js): "cam" = only cinema recordings so far, "soon" = not out to stream yet.
    copies: String,
    /// When a film that isn't out yet can be expected ("In cinemas now · streaming expected around 18 Mar 2027").
    out_when: String,
    /// A show's episodes by season number (TMDB, /api/tv/:id/season/:n), fetched once the remote rests on a season.
    eps: Vec<(i64, Vec<Value>)>,
    /// Seasons whose episodes have been asked for, and those that couldn't be had.
    eps_asked: Vec<i64>,
    eps_failed: Vec<i64>,
    go: Go,
    /// Something of the show has been finished.
    begun: bool,
    ei: usize,
    ep_x: ui::Ease,
    ep_top: f32,
    ep_timer: u32,
    /// Episodes you have here (season, episode, file): they play straight away with Resume.
    lib_eps: Vec<(i64, i64, Value)>,
    /// Where you are in the show (your copy), as season and episode numbers.
    start: Option<(i64, i64)>,
    reviews: Vec<Review>,
    /// "★ 4,2 · 5 ratings · 3 reviews"; empty when nobody rated it.
    rv_summary: String,
    ri: usize,
    rv_x: ui::Ease,
    rv_top: f32,
    /// The review open in full, and how many lines it's scrolled down.
    reading: Option<usize>,
    read_at: usize,
}

/// "★★★★½" for 4.5 stars.
fn star_text(n: f32) -> String {
    let mut out = String::new();
    for _ in 0..(n as usize) {
        out.push('★');
    }
    if n - libm::floorf(n) >= 0.5 {
        out.push('½');
    }
    out
}
fn one_decimal(n: f64) -> String {
    let v = alloc::format!("{:.1}", n);
    if crate::platform::swedish() {
        v.replace('.', ",")
    } else {
        v
    }
}
/// The line next to the Reviews heading, as on the website (public/reviews.js summaryText).
fn review_summary(j: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    let ratings = f(j, "ratings").unwrap_or(0.0) as i64;
    let count = f(j, "count").unwrap_or(0.0) as i64;
    if let Some(a) = f(j, "average") {
        parts.push(alloc::format!("★ {}", one_decimal(a)));
        parts.push(if ratings == 1 { String::from(t!("1 rating")) } else { t!("{0} ratings", alloc::format!("{}", ratings)) });
    }
    if count > 0 {
        parts.push(if count == 1 { String::from(t!("1 review")) } else { t!("{0} reviews", alloc::format!("{}", count)) });
    }
    parts.join("  ·  ")
}
/// A round face: the picture, else the first letter.
fn face(cx: &mut Cx, url: &str, name: &str, r: crate::gfx::Rect) {
    let k = r.w * 0.17;
    cx.g.cut(r, k, ui::deep().mix(ui::paper(), 0.12));
    let full = if url.is_empty() || url.starts_with("http") { String::from(url) } else { alloc::format!("{}{}", cx.server, url) };
    let got = if full.is_empty() || !cx.g.visible(&r) { None } else { cx.picture(&full) };
    match got {
        Some(p) => {
            let uv = crate::img::cover_top(p.w, p.h, r.w, r.h);
            cx.g.cut_image(p.id, r, uv, k, ui::WHITE.alpha(p.fade));
        }
        None => {
            let init: String = name.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
            let f0 = display(r.h * 0.46, 600);
            cx.tx.draw_center(&mut cx.g, f0, &init, r.x + r.w / 2.0, r.y + (r.h - f0.line()) / 2.0, ui::dust());
        }
    }
}

/// Today as YYYY-MM-DD (UTC), for telling aired episodes from coming ones.
pub fn today() -> String {
    crate::logic::day_of(crate::host::epoch_ms())
}
pub fn not_out(e: &Value, today: &str) -> bool {
    let d = s(e, "airDate");
    d.is_empty() || d > today
}


impl TitleScreen {
    pub fn new(cx: &mut Cx, t: Value) -> TitleScreen {
        let sid = cx.sid();
        let ty = String::from(s(&t, "type"));
        let tv = ty == "tv";
        let tid = id(&t, "id");
        let mine = browse::library_entry(cx, &ty, &tid);
        let on_way = browse::pending_for(cx, &ty, &tid);
        if !tid.is_empty() && (ty == "movie" || ty == "tv") {
            cx.get(&alloc::format!("/api/title/{}/{}/page", ty, tid), sid, LOGO);
        }
        if tv {
            cx.get(&alloc::format!("/api/tv/{}/seasons", crate::util::enc(&tid)), sid, SEASONS);
        }
        let soon = !tv && t.get("soon").map(|x| !s(x, "date").is_empty()).unwrap_or(false);
        let mut actions = Vec::new();
        match mine {
            Some(Mine::Film(_)) => actions.push(Do::Mine),
            _ if !soon => actions.push(Do::Play),
            _ => {}
        }
        if tv {
            // A show has one button of its own (Go: Continue or Play); under it, hover a season, its episodes show
            // underneath, Down and Enter plays one.
            actions.clear();
        }
        let mut lib_eps = Vec::new();
        let mut start = None;
        if let Some(Mine::Show(show_id)) = &mine {
            let ls = crate::logic::show_seasons(&cx.state.library, show_id);
            let watched = crate::watched(cx, &ls);
            for se in &ls {
                for e in &se.episodes {
                    if let Some(n) = f(e, "episode") {
                        lib_eps.push((se.number, n as i64, (*e).clone()));
                    }
                }
            }
            if !ls.is_empty() {
                let (si, ei) = crate::logic::start_episode(&ls, &cx.state.progress, &watched);
                if let Some(e) = ls.get(si).and_then(|se| se.episodes.get(ei)) {
                    start = Some((ls[si].number, f(e, "episode").unwrap_or(1.0) as i64));
                }
            }
        }
        if soon && actions.is_empty() {
            actions.push(Do::Soon);
        }
        let mut me = TitleScreen {
            sid,
            t,
            tv,
            tid,
            at_seasons: false,
            mine,
            logo: String::new(),
            cast: Vec::new(),
            similar: Vec::new(),
            runtime: 0,
            n_seasons: 0,
            cert: String::new(),
            tagline: String::new(),
            stinger: crate::stinger::NONE,
            zone: Zone::Hero,
            ci: 0,
            mi: 0,
            scroll: ui::Ease::at(0.0),
            cast_x: ui::Ease::at(0.0),
            sim_x: ui::Ease::at(0.0),
            cast_top: 0.0,
            sim_top: 0.0,
            seasons: Vec::new(),
            seasons_note: String::from(t!("No episodes listed yet.")),
            seasons_err: false,
            seasons_wait: true,
            si: 0,
            actions,
            listed: None,
            listing: false,
            ai: 0,
            status: String::new(),
            status_err: false,
            on_way,
            alive: true,
            follow: 0,
            lit: Lit::default(),
            wave: ui::Wave::default(),
            chip_scroll: ui::Ease::at(0.0),
            copies: String::new(),
            out_when: String::from(t!("Not out to stream or buy yet.")),
            eps: Vec::new(),
            eps_asked: Vec::new(),
            eps_failed: Vec::new(),
            go: Go::Wait,
            begun: false,
            ei: 0,
            ep_x: ui::Ease::at(0.0),
            ep_top: 0.0,
            ep_timer: 0,
            lib_eps,
            start,
            reviews: Vec::new(),
            rv_summary: String::new(),
            ri: 0,
            rv_x: ui::Ease::at(0.0),
            rv_top: 0.0,
            reading: None,
            read_at: 0,
        };
        if !me.tid.is_empty() && (ty == "movie" || ty == "tv") {
            cx.post("/api/watchlist", me.list_body(None), sid, LISTED);
            let key = alloc::format!("{}:{}", ty, me.tid);
            cx.get(&alloc::format!("/api/reviews?key={}&all=1", crate::util::enc(&key)), sid, REVIEWS);
        }
        if !me.tv && me.mine.is_none() && me.actions.contains(&Do::Play) {
            cx.get(&alloc::format!("/api/title/movie/{}/copies", crate::util::enc(&me.tid)), sid, COPIES);
        }
        me.follow = cx.timer(5000.0, sid, FOLLOW_T);
        me.find_go(cx);
        me
    }
    fn list_body(&self, on: Option<bool>) -> Value {
        let mut b = serde_json::json!({ "type": if self.tv { "tv" } else { "movie" }, "tmdbId": self.tid.parse::<i64>().unwrap_or(0) });
        if let Some(on) = on {
            b["saved"] = Value::from(on);
        }
        b
    }
    /// Shown as done at once; put back if the server says no.
    fn toggle_list(&mut self, cx: &mut Cx) {
        let Some(on) = self.listed.filter(|_| !self.listing) else { return };
        self.listing = true;
        self.listed = Some(!on);
        cx.post("/api/watchlist", self.list_body(Some(!on)), self.sid, LISTING);
    }
    /// The My list button at (x, y): a plus, or a tick once it's there. Returns its width.
    fn draw_list(&mut self, cx: &mut Cx, x: f32, y: f32, lit: f32) -> f32 {
        let on = self.listed == Some(true);
        let gf = body(30.0, if lit > 0.5 { 700 } else { 500 });
        let label = t!("My list");
        let w = cx.tx.width(body(30.0, 700), label) + 112.0;
        ui::pill(cx, rect(x, y, w, 78.0), "", gf, ui::Pill::Plain, lit);
        let c = ui::dust().mix(ui::paper(), 0.6 + 0.4 * lit);
        let (mx, my) = (x + 42.0, y + 39.0);
        if on {
            ui::tick(cx, mx, my, 24.0, ui::paper());
        } else {
            cx.g.fill(rect(mx - 11.0, my - 1.5, 22.0, 3.0), c);
            cx.g.fill(rect(mx - 1.5, my - 11.0, 3.0, 22.0), c);
        }
        cx.tx.draw(&mut cx.g, gf, label, x + 70.0, y + (78.0 - gf.line()) / 2.0, c);
        w
    }
    /// A show's buttons: is there anything over the seasons to stand on?
    fn has_top(&self) -> bool {
        matches!(self.go, Go::To(..)) || self.listed.is_some()
    }
    fn label(&self, a: Do) -> String {
        match a {
            Do::Play if self.copies == "soon" => String::from(t!("Coming soon")),
            Do::Play => String::from(t!("Play")),
            Do::Soon => match self.t.get("soon") {
                Some(x) => browse::soon_sub(x),
                None => String::from(t!("Coming soon")),
            },
            Do::Mine => String::from(t!("Play")),
            Do::List => String::from(t!("My list")),
        }
    }
    fn act(&mut self, cx: &mut Cx) {
        let Some(a) = self.actions.get(self.ai).copied() else { return };
        match a {
            Do::Play => self.play(cx),
            Do::List => self.toggle_list(cx),
            Do::Soon => cx.toast(t!("This film isn’t out yet.")),
            Do::Mine => {
                if let Some(Mine::Film(fid)) = &self.mine {
                    if let Some(file) = cx.state.file(fid).cloned() {
                        super::player::play_asked(cx, &file, false);
                    }
                }
            }
        }
    }
    fn play(&mut self, cx: &mut Cx) {
        let title = String::from(s(&self.t, "title"));
        let art = String::from(if !s(&self.t, "backdrop").is_empty() { s(&self.t, "backdrop") } else { s(&self.t, "poster") });
        let tmdb = f(&self.t, "id").unwrap_or(0.0) as i64;
        {
            let x = super::ready::Target { tv: false, tmdb, season: 0, episode: 0, title, sub: String::new(), art, allow_cam: false };
            match self.copies.as_str() {
                "soon" => cx.toast(&self.out_when),
                "cam" => {
                    let a = super::ready::CamAsk::new(cx, x);
                    cx.push(Box::new(a));
                }
                _ => super::ready::play_first(cx, x),
            }
        }
    }
    /// Where you are in the show, as on the website (public/app.js nextUp, showNextTarget): the newest of an episode
    /// you're partway through and the one after the last you finished; nothing watched yet: the first one.
    fn spot(&self, cx: &Cx) -> Go {
        let show = alloc::format!("tv:{}", self.tid);
        let fin = cx.state.finished.get(show.as_str()).filter(|x| x.is_object());
        let fin_at = fin.and_then(|x| f(x, "at")).unwrap_or(0.0);
        let fin = fin.map(|x| (f(x, "season").unwrap_or(0.0) as i64, f(x, "episode").unwrap_or(0.0) as i64));
        let list: Vec<Value> = self.seasons.iter().filter(|x| f(x, "number").unwrap_or(0.0) > 0.0).cloned().collect();
        let next = fin.and_then(|(se, ep)| self.next_ep(cx, &list, se, ep));
        // Partway: your copies, then a Play now video still on its way.
        let mut part: Option<(i64, i64, Value)> = None;
        let mut offer = |se: i64, ep: i64, p: &Value| {
            // A shuffled episode left partway isn't the show's place while it has one.
            if fin.is_some() && b(p, "loose") {
                return;
            }
            let at = f(p, "at").unwrap_or(0.0);
            if part.as_ref().map(|x| at > f(&x.2, "at").unwrap_or(0.0)).unwrap_or(true) {
                part = Some((se, ep, p.clone()));
            }
        };
        for (se, ep, file) in &self.lib_eps {
            let p = cx.state.progress.get(crate::logic::progress_ref(file));
            if crate::logic::resumable(p) {
                offer(*se, *ep, p.unwrap());
            }
        }
        for r in crate::logic::play_now_resumes(&cx.state.pending, &cx.state.library, &cx.state.progress, &Value::Null) {
            if r.pending.tv && r.pending.tmdb_id == self.tid && r.season > 0 {
                offer(r.season, r.episode, &r.progress);
            }
        }
        if let Some((se, ep, p)) = part {
            if fin.is_none() || fin == Some((se, ep)) || next == Some((se, ep)) || f(&p, "at").unwrap_or(0.0) >= fin_at {
                return Go::To(se, ep, Some(p));
            }
        }
        let own = || self.lib_eps.iter().filter(|x| x.0 > 0).chain(self.lib_eps.iter()).next().map(|x| (x.0, x.1));
        if fin.is_none() {
            if let Some((se, ep)) = own() {
                return Go::To(se, ep, None);
            }
        }
        if list.is_empty() {
            return if self.seasons_err || !self.seasons.is_empty() { Go::Nothing } else { Go::Wait };
        }
        let to = if fin.is_some() { next } else { list.first().map(|x| (f(x, "number").unwrap_or(1.0) as i64, f(x, "first").filter(|v| *v >= 1.0).unwrap_or(1.0) as i64)) };
        match to {
            Some((se, ep)) => Go::To(se, ep, None),
            None => Go::Nothing,
        }
    }
    /// The episode after this one, past filler when the account skips it.
    fn next_ep(&self, cx: &Cx, list: &[Value], season: i64, episode: i64) -> Option<(i64, i64)> {
        if list.is_empty() {
            return None;
        }
        let skip = cx.state.setting("skipFiller") == "skip";
        let show = match &self.mine {
            Some(Mine::Show(x)) => cx.state.show(x),
            _ => None,
        };
        let mut at = crate::logic::next_after(list, season, episode)?;
        for _ in 0..1000 {
            if !(skip && crate::logic::filler_kind(show, at.0, at.1) == "filler") {
                break;
            }
            at = crate::logic::next_after(list, at.0, at.1)?;
        }
        Some(at)
    }
    /// Settles the button: an episode you'd have to fetch is only offered once it's known to be out.
    fn find_go(&mut self, cx: &mut Cx) {
        if !self.tv {
            return;
        }
        self.begun = cx.state.finished.get(alloc::format!("tv:{}", self.tid).as_str()).map(|x| x.is_object()).unwrap_or(false);
        self.go = match self.spot(cx) {
            Go::To(se, ep, None) if self.file_of(se, ep).is_none() && !self.eps_failed.contains(&se) => {
                let out = self.eps.iter().find(|(k, _)| *k == se).map(|(_, l)| {
                    let day = today();
                    l.iter().any(|e| f(e, "number").map(|v| v as i64) == Some(ep) && !not_out(e, &day))
                });
                match out {
                    Some(true) => Go::To(se, ep, None),
                    Some(false) => Go::Nothing,
                    None => {
                        self.ask_season(cx, se);
                        Go::Wait
                    }
                }
            }
            x => x,
        };
        // The season and episode rows start there too.
        if let Go::To(se, ep, _) = &self.go {
            self.start = Some((*se, *ep));
        }
        if matches!(self.go, Go::Nothing) && !self.seasons.is_empty() {
            self.at_seasons = true;
        }
    }
    fn ask_season(&mut self, cx: &mut Cx, n: i64) {
        if n >= 0 && !self.eps_asked.contains(&n) {
            self.eps_asked.push(n);
            cx.get(&alloc::format!("/api/tv/{}/season/{}", crate::util::enc(&self.tid), n), self.sid, EPS + n as u32);
        }
    }
    fn go_label(&self) -> Option<String> {
        let Go::To(se, ep, p) = &self.go else { return None };
        let name = t!("S{0} E{1}", crate::logic::pad2(*se), crate::logic::pad2(*ep));
        Some(match p {
            Some(p) => alloc::format!("{} · {}", t!("Continue {0}", name), crate::logic::minutes_left(p)),
            None if self.new_to_it() => t!("Play {0}", name),
            None => t!("Continue {0}", name),
        })
    }
    /// Nothing of the show finished yet: the button says Play, not Continue.
    fn new_to_it(&self) -> bool {
        !self.begun
    }
    fn go_play(&mut self, cx: &mut Cx) {
        let Go::To(se, ep, p) = &self.go else { return };
        let (se, ep, at) = (*se, *ep, p.as_ref().and_then(|p| f(p, "time")).unwrap_or(0.0));
        if let Some(file) = self.file_of(se, ep) {
            super::player::play_from(cx, &file, at);
            return;
        }
        let still = self.eps.iter().find(|(k, _)| *k == se).and_then(|(_, l)| l.iter().find(|e| f(e, "number").map(|v| v as i64) == Some(ep))).map(|e| String::from(s(e, "still"))).unwrap_or_default();
        self.fetch_episode(cx, se, ep, &still);
    }
    fn season_no(&self) -> Option<i64> {
        self.seasons.get(self.si).map(|se| f(se, "number").unwrap_or(1.0) as i64)
    }
    /// How long it is, how many seasons, the age rating. A show's own page counts seasons that aren't out and gives the
    /// length of its latest episode (Severance: "80 min · 3 seasons", from a long finale and an announced season), so
    /// those two come from the seasons and episodes listed below; its page only when they can't be had.
    fn facts(&self) -> Vec<String> {
        let (mut mins, mut seasons) = (self.runtime, self.n_seasons);
        if self.tv && !self.seasons_err {
            seasons = self.seasons.len() as i64;
            let list = self.episodes().or_else(|| self.eps.first().map(|(_, l)| l));
            let day = today();
            let mut all: Vec<i64> = list.map(|l| l.iter().filter(|e| !not_out(e, &day)).filter_map(|e| f(e, "runtime")).map(|m| m as i64).filter(|m| *m > 0).collect()).unwrap_or_default();
            all.sort();
            match all.get(all.len() / 2) {
                Some(m) => mins = *m, // the one in the middle: a double-length finale doesn't count
                None if list.is_none() => mins = 0, // on its way
                None => {}
            }
        }
        let mut out = Vec::new();
        if mins > 0 {
            out.push(if mins >= 60 && !self.tv {
                t!("{0} h {1} min", alloc::format!("{}", mins / 60), alloc::format!("{}", mins % 60))
            } else {
                t!("{0} min", alloc::format!("{}", mins))
            });
        }
        if seasons > 0 {
            out.push(if seasons == 1 { String::from(t!("1 season")) } else { t!("{0} seasons", alloc::format!("{}", seasons)) });
        }
        if !self.cert.is_empty() {
            out.push(self.cert.clone());
        }
        out
    }
    /// The chosen season's episodes, once fetched.
    fn episodes(&self) -> Option<&Vec<Value>> {
        let n = self.season_no()?;
        self.eps.iter().find(|(k, _)| *k == n).map(|(_, v)| v)
    }
    /// A new season under the remote: back to its first episode (or where you are in it), fetch it if new.
    fn season_moved(&mut self, cx: &mut Cx, now: bool) {
        self.ei = 0;
        self.ep_x.jump(0.0);
        self.pick_start();
        cx.cancel(self.ep_timer);
        if self.season_no().is_some() && self.episodes().is_none() {
            self.ep_timer = cx.timer(if now { 0.0 } else { 250.0 }, self.sid, EP_T);
        }
    }
    fn pick_start(&mut self) {
        let (Some(n), Some((sn, en))) = (self.season_no(), self.start) else { return };
        if n != sn {
            return;
        }
        if let Some(i) = self.episodes().and_then(|list| list.iter().position(|e| f(e, "number").map(|v| v as i64) == Some(en))) {
            self.ei = i;
        }
    }
    fn play_episode(&mut self, cx: &mut Cx) {
        let Some(n) = self.season_no() else { return };
        let Some(e) = self.episodes().and_then(|l| l.get(self.ei)).cloned() else { return };
        if not_out(&e, &today()) {
            cx.toast(t!("This episode isn’t out yet."));
            return;
        }
        let en = f(&e, "number").unwrap_or(1.0) as i64;
        if let Some(file) = self.file_of(n, en) {
            super::player::play_asked(cx, &file, false);
            return;
        }
        self.fetch_episode(cx, n, en, s(&e, "still"));
    }
    /// Watched or not, for the episode under the remote (hold OK, or Menu).
    fn episode_options(&mut self, cx: &mut Cx) {
        let (Some(se), Some(list)) = (self.season_no(), self.episodes()) else { return };
        let day = today();
        let out: Vec<i64> = list.iter().filter(|e| !not_out(e, &day)).filter_map(|e| f(e, "number")).map(|n| n as i64).collect();
        let Some(e) = list.get(self.ei) else { return };
        let ep = f(e, "number").unwrap_or(0.0) as i64;
        if !out.contains(&ep) {
            cx.toast(t!("This episode isn’t out yet."));
            return;
        }
        let head = if s(e, "name").is_empty() { t!("Episode {0}", alloc::format!("{}", ep)) } else { alloc::format!("{}. {}", ep, s(e, "name")) };
        let tmdb = f(&self.t, "id").unwrap_or(0.0) as i64;
        let title = String::from(s(&self.t, "title"));
        super::options::for_episode(cx, tmdb, &title, &head, se, ep, &out);
    }
    fn shield(&self, cx: &Cx) -> Option<crate::shield::Shield> {
        crate::shield::Shield::of(cx, f(&self.t, "id").unwrap_or(0.0) as i64, &self.seasons, None)
    }
    /// Your own copy of an episode, ready to play.
    fn file_of(&self, season: i64, episode: i64) -> Option<Value> {
        self.lib_eps.iter().find(|(a, b2, file)| *a == season && *b2 == episode && !b(file, "converting")).map(|x| x.2.clone())
    }
    fn fetch_episode(&self, cx: &mut Cx, n: i64, en: i64, still: &str) {
        let title = String::from(s(&self.t, "title"));
        let back = if !s(&self.t, "backdrop").is_empty() { s(&self.t, "backdrop") } else { s(&self.t, "poster") };
        let art = String::from(if still.is_empty() { back } else { still });
        let tmdb = f(&self.t, "id").unwrap_or(0.0) as i64;
        let sub = alloc::format!("{} · {}", t!("Season {0}", alloc::format!("{}", n)), t!("Episode {0}", alloc::format!("{}", en)));
        let x = super::ready::Target { tv: true, tmdb, season: n, episode: en, title, sub, art, allow_cam: false };
        if let Err(super::doze::Then::Fetch(x)) = super::doze::asks(cx, tmdb, n, en, super::doze::Then::Fetch(x), false) {
            super::ready::play_first(cx, x);
        }
    }
}

/// A long bar with its words above (a download on its way).
pub fn strip(cx: &mut Cx, p: &Pending, x: f32, y: f32, w: f32) -> f32 {
    let f = body(28.0, 700);
    cx.tx.draw_fit(&mut cx.g, f, &browse::pending_text(p), x, y, w, ui::paper());
    let r = rect(x, y + f.line() + 12.0, w, 6.0);
    ui::bar(cx, r, p.progress.map(|v| v as f32), ui::edge(0.18));
    f.line() + 22.0
}

/// The big backdrop of a title page, with the room's shadows over its left side and bottom.
pub fn page_backdrop(cx: &mut Cx, url: &str, alpha: f32) {
    ui::room(cx);
    let full = rect(0.0, 0.0, 1920.0, 1080.0);
    let shaded = |cx: &mut Cx, url: &str, alpha: f32| {
        ui::backdrop_shaded(cx, url, full, alpha, full, &[(0.0, 1.0), (0.32, 0.93), (0.66, 0.48), (1.0, 0.12)], &[(0.0, 0.0), (0.45, 0.0), (0.94, 1.0), (1.0, 1.0)])
    };
    ui::sharpen(cx, url, &ui::full_size(url), alpha, &shaded);
}

/// A title as its logo art when TMDB has one, else in big letters. Returns the height used.
pub fn heading(cx: &mut Cx, logo: &str, name: &str, x: f32, y: f32, size: f32, max_w: f32) -> f32 {
    if !logo.is_empty() {
        if let Some(b) = ui::contain(cx, logo, rect(x, y, 820.0f32.min(max_w), 210.0), 1.0) {
            return b.h + 18.0;
        }
        if !cx.im.failed(logo) {
            // Waiting for the logo: keep the space, show the name faintly.
        }
    }
    let f = display(size, 700);
    let lines = cx.tx.wrap(f, name, max_w, 2);
    let lh = size * 1.02;
    for (n, l) in lines.iter().enumerate() {
        cx.tx.draw(&mut cx.g, f, l, x - 3.0, y + n as f32 * lh, ui::paper());
    }
    lines.len() as f32 * lh + 16.0
}

impl TitleScreen {
    /// The rows under the hero that are on the page, top to bottom.
    fn rows(&self) -> Vec<Zone> {
        let mut v = Vec::new();
        if self.tv && self.episodes().map(|l| !l.is_empty()).unwrap_or(false) {
            v.push(Zone::Episodes);
        }
        if !self.reviews.is_empty() {
            v.push(Zone::Reviews);
        }
        if !self.cast.is_empty() {
            v.push(Zone::Cast);
        }
        if !self.similar.is_empty() {
            v.push(Zone::Similar);
        }
        v
    }
    /// The row under `z` (None at the bottom). From the hero's buttons the episode row is above, not below.
    fn below(&self, z: Zone) -> Option<Zone> {
        let rows = self.rows();
        match z {
            Zone::Hero => rows.into_iter().find(|r| *r != Zone::Episodes),
            _ => rows.iter().position(|r| *r == z).and_then(|i| rows.get(i + 1).copied()),
        }
    }
    /// The row above `z`, else the hero.
    fn above(&self, z: Zone) -> Zone {
        let rows = self.rows();
        rows.iter().position(|r| *r == z).and_then(|i| i.checked_sub(1)).and_then(|i| rows.get(i).copied()).unwrap_or(Zone::Hero)
    }
    /// The reviews row; returns the y under it.
    fn draw_reviews(&mut self, cx: &mut Cx, x: f32, y: f32, sy: f32) -> f32 {
        let h2 = display(32.0, 500);
        self.rv_top = y + sy;
        let w = cx.tx.draw(&mut cx.g, h2, t!("Reviews"), x, y, ui::paper());
        if !self.rv_summary.is_empty() {
            let sm = self.rv_summary.clone();
            let sf = body(26.0, 400);
            cx.tx.draw_fit(&mut cx.g, sf, &sm, x + w + 28.0, y + (h2.line() - sf.line()) / 2.0 + 2.0, 1100.0, ui::dust());
        }
        let y = y + h2.line() + 24.0;
        if self.reviews.is_empty() {
            cx.tx.draw(&mut cx.g, body(25.0, 400), t!("No written reviews yet."), x, y, ui::dust());
            return y + 80.0;
        }
        let row_w = 1920.0 - 2.0 * x;
        let n = self.reviews.len();
        let max_x = (n as f32 * REVIEW_STEP - browse::CARD_GAP - row_w).max(0.0);
        self.rv_x.set(((self.ri as f32 - 1.0).max(0.0) * REVIEW_STEP).min(max_x));
        let sx = self.rv_x.step(cx, 13.0);
        let nf = body(26.0, 700);
        let sf = body(24.0, 700);
        let tf = body(25.0, 400);
        let card_h = self.review_h(cx, tf);
        for i in 0..n {
            let px = x + i as f32 * REVIEW_STEP - sx;
            if px > 1920.0 || px + REVIEW_STEP < 0.0 {
                continue;
            }
            let lit = self.lit.get(5000 + i as u64);
            let r = rect(px, y, REVIEW_W, card_h);
            cx.spot(r, ON_REVIEWS, i);
            cx.g.cut(r, browse::CUT, ui::deep().mix(ui::curtain(), 0.4 + 0.6 * lit));
            cx.g.cut_ring(r, browse::CUT, 2.0, ui::edge(0.2 + 0.5 * lit));
            let (ix, iy, iw) = (r.x + 30.0, r.y + 26.0, r.w - 60.0);
            let rv = &self.reviews[i];
            let (name, avatar, text, stars) = (rv.name.clone(), rv.avatar.clone(), rv.text.clone(), rv.stars);
            let hidden = rv.spoiler && !rv.mine;
            let who = if rv.mine { String::from(t!("You")) } else { name.clone() };
            let tag = if rv.friend && !rv.mine { t!("Friend") } else { "" };
            face(cx, &avatar, &name, rect(ix, iy, 60.0, 60.0));
            let nx = ix + 80.0;
            let room = iw - 80.0 - if tag.is_empty() { 0.0 } else { 120.0 };
            let nw = cx.tx.draw_fit(&mut cx.g, nf, &who, nx, iy, room, ui::paper());
            if !tag.is_empty() {
                cx.tx.draw(&mut cx.g, body(20.0, 700), &tag.to_uppercase(), nx + nw + 16.0, iy + 5.0, ui::dust());
            }
            if stars > 0.0 {
                cx.tx.draw(&mut cx.g, sf, &star_text(stars), nx, iy + nf.line() + 2.0, ui::paper());
            }
            let ty = iy + 86.0;
            if hidden {
                cx.tx.draw(&mut cx.g, body(26.0, 700), t!("Contains spoilers"), ix, ty, ui::paper().alpha(0.9));
                cx.tx.draw(&mut cx.g, tf, t!("Press OK to read"), ix, ty + 40.0, ui::dust());
            } else {
                cx.tx.para(&mut cx.g, tf, &text, ix, ty, iw, 4, 36.0, ui::paper().mix(ui::dust(), 0.3));
            }
        }
        if self.zone == Zone::Reviews {
            let mid = x + self.ri as f32 * REVIEW_STEP - self.rv_x.to + REVIEW_W / 2.0;
            self.wave.draw(cx, 2, 0.0, 1920.0, y + card_h + browse::WAVE_Y, mid, REVIEW_W / 2.0);
        }
        y + card_h + 84.0
    }
    /// The review cards' height: as tall as the longest text in the row needs (up to four lines), so a
    /// one-word review isn't a big empty box.
    fn review_h(&mut self, cx: &mut Cx, tf: crate::text::Font) -> f32 {
        let iw = REVIEW_W - 60.0;
        let mut lines = 0usize;
        for rv in &self.reviews {
            let n = if rv.spoiler && !rv.mine { 2 } else { cx.tx.wrap(tf, &rv.text, iw, 4).len() };
            lines = lines.max(n);
        }
        // 26 above the face, 86 for the name and stars, the text, 30 under it
        (26.0 + 86.0 + lines as f32 * 36.0 + 30.0).clamp(26.0 + 60.0 + 30.0, REVIEW_H)
    }
    /// One review over the page, in full.
    fn draw_reader(&mut self, cx: &mut Cx, i: usize) {
        let Some(rv) = self.reviews.get(i) else { return };
        let (name, avatar, text, stars) = (rv.name.clone(), rv.avatar.clone(), rv.text.clone(), rv.stars);
        let who = if rv.mine { String::from(t!("You")) } else { name.clone() };
        cx.g.fill(rect(0.0, 0.0, 1920.0, 1080.0), ui::velvet().alpha(0.88));
        // As tall as the longest review here needs (the panel keeps its size while ◀ ▶ moves between them).
        let tf = body(30.0, 400);
        let iw = 1320.0 - 128.0;
        let most = self.reviews.iter().map(|r| cx.tx.wrap(tf, &r.text, iw, 400).len()).max().unwrap_or(1).clamp(1, READ_LINES);
        let h = 56.0 + 130.0 + most as f32 * 46.0 + 40.0 + 64.0;
        let r = rect(300.0, ((1080.0 - h) / 2.0).max(90.0), 1320.0, h.min(900.0));
        ui::panel(cx, r);
        let ix = r.x + 64.0;
        let y = r.y + 56.0;
        face(cx, &avatar, &name, rect(ix, y, 84.0, 84.0));
        let nf = display(40.0, 700);
        cx.tx.draw_fit(&mut cx.g, nf, &who, ix + 108.0, y, iw - 108.0, ui::paper());
        let title = String::from(s(&self.t, "title"));
        let sub = if stars > 0.0 { alloc::format!("{}   {}", star_text(stars), title) } else { title };
        cx.tx.draw_fit(&mut cx.g, body(28.0, 700), &sub, ix + 108.0, y + nf.line() + 2.0, iw - 108.0, ui::dust());
        let y = y + 130.0;
        let lines = cx.tx.wrap(tf, &text, iw, 400);
        let max_at = lines.len().saturating_sub(READ_LINES);
        self.read_at = self.read_at.min(max_at);
        for (n, l) in lines.iter().skip(self.read_at).take(READ_LINES).enumerate() {
            cx.tx.draw(&mut cx.g, tf, l, ix, y + n as f32 * 46.0, ui::paper().mix(ui::dust(), 0.2));
        }
        let mut hint: Vec<String> = Vec::new();
        if max_at > 0 {
            hint.push(String::from(t!("▲ ▼ scroll")));
        }
        if self.reviews.len() > 1 {
            hint.push(t!("◀ ▶ {0} of {1}", alloc::format!("{}", i + 1), alloc::format!("{}", self.reviews.len())));
        }
        hint.push(String::from(t!("OK to close")));
        cx.tx.draw_center(&mut cx.g, body(24.0, 700), &hint.join("   ·   "), r.x + r.w / 2.0, r.y + r.h - 64.0, ui::dust());
    }
    /// The chosen season's episodes as a row of stills; returns the y under it.
    fn draw_episodes(&mut self, cx: &mut Cx, x: f32, y: f32) -> f32 {
        self.ep_top = y + self.scroll.v;
        let Some(list) = self.episodes().cloned() else {
            // As tall as the row will be, so what's under it stays put.
            browse::ghost_row(cx, browse::Kind::Svt, x, y);
            return y + browse::Kind::Svt.height() + 48.0;
        };
        if list.is_empty() {
            cx.tx.draw(&mut cx.g, body(25.0, 400), t!("No episodes listed yet."), x, y, ui::dust());
            return y + 60.0;
        }
        let n = self.season_no().unwrap_or(0);
        let day = today();
        let row_w = 1920.0 - 2.0 * x;
        let max_x = (list.len() as f32 * EP_STEP - browse::CARD_GAP - row_w).max(0.0);
        self.ep_x.set(((self.ei as f32 - 1.0).max(0.0) * EP_STEP).min(max_x));
        let sx = self.ep_x.step(cx, 13.0);
        let back = String::from(if !s(&self.t, "backdrop").is_empty() { s(&self.t, "backdrop") } else { s(&self.t, "poster") });
        let progress = cx.state.progress.clone();
        let show_id = f(&self.t, "id").unwrap_or(0.0) as i64;
        let shield = self.shield(cx);
        for (i, e) in list.iter().enumerate() {
            let px = x + i as f32 * EP_STEP - sx;
            if px > 1920.0 || px + EP_STEP < 0.0 {
                continue;
            }
            let en = f(e, "number").unwrap_or(0.0) as i64;
            let mut c = browse::Card::new(alloc::format!("ep{}", en), browse::Kind::Svt, String::new(), browse::Act::Nothing);
            let name = s(e, "name");
            c.title = if name.is_empty() { t!("Episode {0}", alloc::format!("{}", en)) } else { alloc::format!("{}. {}", en, name) };
            let out = !not_out(e, &day);
            c.sub = if !out {
                let d = s(e, "airDate");
                if d.is_empty() { String::from(t!("Coming soon")) } else { browse::soon_sub(&serde_json::json!({ "date": d })) }
            } else if let Some(m) = f(e, "runtime").filter(|m| *m > 0.0) {
                t!("{0} min", alloc::format!("{}", m as i64))
            } else {
                String::new()
            };
            let hidden = shield.as_ref().is_some_and(|x| x.hides(n, en));
            c.img = String::from(if s(e, "still").is_empty() || hidden { back.as_str() } else { s(e, "still") });
            if let Some((_, _, file)) = self.lib_eps.iter().find(|(a, b2, _)| *a == n && *b2 == en) {
                let p = progress.get(crate::logic::progress_ref(file));
                if crate::logic::resumable(p) {
                    let p = p.unwrap();
                    c.bar = Some(Some((f(p, "time").unwrap_or(0.0) / f(p, "duration").unwrap_or(1.0)) as f32));
                }
            }
            // Finished before (any device): a tick, unless a rewatch is partway (its bar says more).
            if c.bar.is_none() && cx.state.seen_episode(show_id, n, en) {
                c.watched = true;
                c.sub = if c.sub.is_empty() { String::from(t!("Watched")) } else { alloc::format!("{} · {}", t!("Watched"), c.sub) };
            }
            let lit = self.lit.get(4000 + i as u64);
            cx.g.push_alpha(if out { 1.0 } else { 0.5 });
            let (w, h) = browse::Kind::Svt.size();
            cx.spot_card(rect(px, y, w, h), browse::Kind::Svt.height(), ON_EPISODES, i);
            browse::draw_card(cx, &c, px, y, lit);
            cx.g.pop_alpha();
        }
        let (w, h) = (browse::Kind::Svt.size().0, browse::Kind::Svt.height());
        if self.zone == Zone::Episodes {
            let mid = x + self.ei as f32 * EP_STEP - self.ep_x.to + w / 2.0;
            self.wave.draw(cx, 1, 0.0, 1920.0, y + h + browse::WAVE_Y, mid, w / 2.0);
        }
        y + h + 48.0
    }
}

impl Screen for TitleScreen {
    /// A menu: the library screensaver may take over when it sits idle (screens/screensaver.rs).
    fn idle_ok(&self) -> bool {
        true
    }
    fn holds(&self) -> bool {
        self.zone == Zone::Episodes && self.reading.is_none()
    }
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        let back = String::from(if !s(&self.t, "backdrop").is_empty() { s(&self.t, "backdrop") } else { s(&self.t, "poster") });
        let sy = self.scroll.step(cx, 12.0);
        // Further down the page the picture steps back behind the rows.
        page_backdrop(cx, &back, 0.62 * (1.0 - (sy / 520.0).min(1.0) * 0.72));
        let x = PAGE_X;
        let mut y = 112.0 - sy;
        let name = String::from(s(&self.t, "title"));
        let logo = self.logo.clone();
        y += heading(cx, &logo, &name, x, y, 80.0, 1080.0);
        // facts: year · Film · 2 h 45 min · 15 · ★ 8 · genres
        let mut parts: Vec<String> = Vec::new();
        let yr = year(&self.t);
        if !yr.is_empty() {
            parts.push(yr);
        }
        parts.push(String::from(browse::type_word(self.tv)));
        parts.extend(self.facts());
        if let Some(r) = f(&self.t, "rating") {
            if r > 0.0 {
                parts.push(alloc::format!("★ {}", browse::fmt_rating(r)));
            }
        }
        for g in cx.state.genre_names(self.tv, arr(&self.t, "genres")) {
            parts.push(g);
        }
        for g in arr(&self.t, "genre_names").iter().filter_map(|g| g.as_str()) {
            parts.push(String::from(g));
        }
        let ff = body(27.0, 500);
        let facts = cx.tx.fit_parts(ff, &parts, "  ·  ", 1300.0);
        cx.tx.draw(&mut cx.g, ff, &facts, x, y, ui::dust().mix(ui::paper(), 0.5));
        y += 58.0;
        let note = crate::stinger::scene_note(self.stinger);
        if !note.is_empty() {
            cx.tx.draw_fit(&mut cx.g, body(26.0, 500), note, x, y, 1100.0, ui::dust());
            y += 48.0;
        }
        if !self.tagline.is_empty() {
            let tl = self.tagline.clone();
            cx.tx.draw_fit(&mut cx.g, body(28.0, 500), &tl, x, y, 1100.0, ui::paper());
            y += 50.0;
        }
        let on_eps = self.zone == Zone::Episodes;
        let ep_text = match self.episodes().and_then(|l| l.get(self.ei)).filter(|_| on_eps) {
            Some(e) if self.shield(cx).is_some_and(|x| x.hides(self.season_no().unwrap_or(0), f(e, "number").unwrap_or(0.0) as i64)) => String::from(t!("Hidden until you get there.")),
            Some(e) => String::from(s(e, "overview")),
            None => String::new(),
        };
        let overview = if !ep_text.is_empty() {
            ep_text
        } else if s(&self.t, "overview").is_empty() {
            String::from(t!("No description available."))
        } else {
            String::from(s(&self.t, "overview"))
        };
        // On the episode row the text keeps three lines' room, so the page doesn't jump between episodes.
        // A show keeps its blurb to three lines so the episode row (and its date line) stays on screen.
        let h = cx.tx.para(&mut cx.g, body(28.0, 400), &overview, x, y, 1060.0, if on_eps || self.season_no().is_some() { 3 } else { 5 }, 40.0, ui::dust().mix(ui::paper(), 0.4));
        y += if on_eps { h.max(120.0) } else { h } + 34.0;
        let focus = match self.zone {
            Zone::Hero if self.at_seasons => 1000 + self.si as u64,
            Zone::Hero if self.tv && !matches!(self.go, Go::To(..)) => 2, // only My list is there
            Zone::Hero => self.ai as u64 + 1,
            Zone::Episodes => 4000 + self.ei as u64,
            Zone::Cast => 2000 + self.ci as u64,
            Zone::Similar => 3000 + self.mi as u64,
            Zone::Reviews => 5000 + self.ri as u64,
        };
        self.lit.focus(focus);
        self.lit.step(cx);
        // A show's button. Its place is kept while it isn't known yet, so nothing below it jumps.
        if self.tv && (!matches!(self.go, Go::Nothing) || self.listed.is_some()) {
            let mut bx = x;
            if let Some(label) = self.go_label() {
                let gf = body(30.0, 700);
                let w = ui::pill_w(cx, &label, gf, 34.0, 270.0);
                let lit = self.lit.get(1);
                let r = rect(x, y, w, 78.0);
                cx.spot(r, ON_TOP, 0);
                ui::pill(cx, r, &label, gf, ui::Pill::Gold, lit);
                bx += w + 18.0;
            } else if matches!(self.go, Go::Wait) {
                let (a, _) = ui::waiting(cx);
                cx.g.push_alpha(a);
                ui::ghost_box(cx, rect(x, y, 270.0, 78.0), 15.0);
                cx.g.pop_alpha();
            }
            // (Beside the first one, so it waits until that one is known.)
            if self.listed.is_some() && !matches!(self.go, Go::Wait) {
                let lit = self.lit.get(2);
                let w = self.draw_list(cx, bx, y, lit);
                cx.spot(rect(bx, y, w, 78.0), ON_TOP, 1);
            }
            y += 106.0;
        }
        // seasons
        if self.tv {
            if self.seasons.is_empty() && self.seasons_wait {
                let (a, _) = ui::waiting(cx);
                cx.g.push_alpha(a);
                ui::ghost_line(cx, x, y + 6.0, 90.0, 16.0);
                for n in 0..4 {
                    ui::ghost_box(cx, rect(x + n as f32 * 86.0, y + 42.0, 70.0, 60.0), 12.0);
                }
                cx.g.pop_alpha();
                y += 42.0 + 94.0;
                browse::ghost_row(cx, browse::Kind::Svt, x, y);
                y += browse::Kind::Svt.height() + 48.0;
            } else if self.seasons.is_empty() {
                let note = self.seasons_note.clone();
                cx.tx.draw(&mut cx.g, body(25.0, 400), &note, x, y, if self.seasons_err { ui::alert() } else { ui::dust() });
                y += 60.0;
            } else {
                let sw = cx.tx.draw(&mut cx.g, body(24.0, 500), t!("Season"), x, y, ui::dust());
                if on_eps {
                    cx.tx.draw(&mut cx.g, body(24.0, 400), t!("Hold OK to mark as watched"), x + sw + 28.0, y, ui::dust().alpha(0.85));
                }
                y += 42.0;
                self.chip_scroll.set(self.si.saturating_sub(5) as f32 * 86.0);
                let sx = self.chip_scroll.step(cx, 14.0);
                // Nine chips fit; one sliding out of the strip fades away rather than being cut in half.
                let (lo_x, hi_x) = (x, x + 9.0 * 86.0 - 16.0);
                for (n, se) in self.seasons.clone().iter().enumerate() {
                    let r = rect(x + n as f32 * 86.0 - sx, y, 70.0, 60.0);
                    let out = (lo_x - r.x).max(0.0) + (r.r() - hi_x).max(0.0);
                    let fade = (1.0 - out / 50.0).clamp(0.0, 1.0);
                    if fade <= 0.0 {
                        continue;
                    }
                    let lit = self.lit.get(1000 + n as u64);
                    let up = b(se, "upcoming");
                    let label = crate::util::id(se, "number");
                    let kind = if n == self.si { ui::Pill::Primary } else { ui::Pill::Quiet };
                    // A season not out yet is dimmed, but not while it has the focus (the ring went muddy).
                    cx.g.push_alpha(fade * if up { 0.45 + 0.55 * lit } else { 1.0 });
                    cx.spot(r, ON_SEASONS, n);
                    ui::pill(cx, r, &label, body(26.0, 700), kind, lit);
                    cx.g.pop_alpha();
                }
                y += 94.0;
                y = self.draw_episodes(cx, x, y);
            }
        }
        // actions (films)
        let pf = body(30.0, 700);
        let mut ax = x;
        for (n, a) in self.actions.clone().iter().enumerate() {
            if *a == Do::List {
                let lit = self.lit.get(n as u64 + 1);
                let w = self.draw_list(cx, ax, y, lit);
                cx.spot(rect(ax, y, w, 78.0), ON_TOP, n);
                ax += w + 18.0;
                continue;
            }
            let label = self.label(*a);
            let w = ui::pill_w(cx, &label, pf, 34.0, 270.0);
            let kind = match a {
                Do::Play if self.copies == "soon" => ui::Pill::Plain,
                Do::Play => ui::Pill::Gold,
                Do::Mine if matches!(self.mine, Some(Mine::Film(_))) => ui::Pill::Gold,
                _ => ui::Pill::Plain,
            };
            let lit = self.lit.get(n as u64 + 1);
            let r = rect(ax, y, w, 78.0);
            cx.spot(r, ON_TOP, n);
            ui::pill(cx, r, &label, pf, kind, lit);
            ax += w + 18.0;
        }
        if !self.actions.is_empty() {
            y += 106.0;
        }
        let note = match self.copies.as_str() {
            "cam" => t!("Only cinema recordings so far: filmed in a cinema, poor picture and sound."),
            "soon" => self.out_when.as_str(),
            _ => "",
        };
        if !note.is_empty() {
            cx.tx.draw_fit(&mut cx.g, body(26.0, 400), note, x, y, 1100.0, ui::alert());
            y += 48.0;
        }
        if let Some(p) = self.on_way.clone() {
            y += strip(cx, &p, x, y, 760.0) + 10.0;
        }
        if !self.status.is_empty() {
            let st = self.status.clone();
            y += cx.tx.para(&mut cx.g, body(24.0, 400), &st, x, y, 1100.0, 2, 32.0, if self.status_err { ui::alert() } else { ui::dust() }) + 10.0;
        }
        // The rows under the hero; the first one peeks in from the bottom.
        y = y.max(700.0 - sy) + 12.0;
        if !self.reviews.is_empty() || !self.rv_summary.is_empty() {
            y = self.draw_reviews(cx, x, y, sy);
        }
        let h2 = display(32.0, 500);
        let row_w = 1920.0 - 2.0 * x;
        if !self.cast.is_empty() {
            self.cast_top = y + sy;
            cx.tx.draw(&mut cx.g, h2, t!("Cast"), x, y, ui::paper());
            y += h2.line() + 22.0;
            let n = self.cast.len();
            let max_x = (n as f32 * FACE_STEP - browse::CARD_GAP - row_w).max(0.0);
            self.cast_x.set(((self.ci as f32 - 3.0).max(0.0) * FACE_STEP).min(max_x));
            let sx = self.cast_x.step(cx, 13.0);
            let nf = body(24.0, 700);
            let pf2 = body(21.0, 400);
            for i in 0..n {
                let px = x + i as f32 * FACE_STEP - sx;
                if px > 1920.0 || px + FACE_STEP < 0.0 {
                    continue;
                }
                let lit = self.lit.get(2000 + i as u64);
                let r = rect(px, y, FACE, FACE_H);
                cx.spot_card(r, FACE_H + 80.0, ON_CAST, i);
                let k = browse::CUT;
                let photo = self.cast[i].photo.clone();
                // Portrait photos: keep the top of the picture so faces stay in it.
                cx.g.cut(r, k, ui::deep().mix(ui::curtain(), 1.0));
                let got = if photo.is_empty() || !cx.g.visible(&r) { None } else { cx.picture(&photo) };
                let shown = match got {
                    Some(p) => {
                        let uv = crate::img::cover_top(p.w, p.h, r.w, r.h);
                        cx.g.cut_image(p.id, r, uv, k, ui::WHITE.alpha(p.fade * (0.78 + 0.22 * lit)));
                        true
                    }
                    None => false,
                };
                if !shown {
                    let init: String = self.cast[i].name.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
                    let f0 = display(56.0, 500);
                    cx.tx.draw_center(&mut cx.g, f0, &init, r.x + r.w / 2.0, r.y + (r.h - f0.line()) / 2.0, ui::dust().alpha(0.6));
                }
                cx.g.cut_ring(r, k, 2.0 + lit, ui::edge(0.16 + 0.8 * lit));
                let ty = y + FACE_H + 14.0;
                let nm = self.cast[i].name.clone();
                let nf = body(24.0, if lit > 0.5 { 700 } else { 500 });
                cx.tx.draw_fit(&mut cx.g, nf, &nm, px, ty, FACE, ui::dust().mix(ui::paper(), 0.35 + 0.65 * lit));
                let part = self.cast[i].part.clone();
                if !part.is_empty() {
                    cx.tx.draw_fit(&mut cx.g, pf2, &part, px, ty + nf.line(), FACE, ui::dust());
                }
            }
            let under = y + FACE_H + 14.0 + nf.line() + pf2.line() + browse::WAVE_Y;
            if self.zone == Zone::Cast {
                let mid = x + self.ci as f32 * FACE_STEP - self.cast_x.to + FACE / 2.0;
                self.wave.draw(cx, 3, 0.0, 1920.0, under, mid, FACE / 2.0);
            }
            y = under + 34.0;
        }
        if !self.similar.is_empty() {
            self.sim_top = y + sy;
            cx.tx.draw(&mut cx.g, h2, t!("More like this"), x, y, ui::paper());
            y += h2.line() + 26.0;
            let kind = browse::Kind::Poster;
            let step = kind.size().0 + browse::CARD_GAP;
            let n = self.similar.len();
            let max_x = (n as f32 * step - browse::CARD_GAP - row_w).max(0.0);
            self.sim_x.set(((self.mi as f32 - 2.0).max(0.0) * step).min(max_x));
            let sx = self.sim_x.step(cx, 13.0);
            for i in 0..n {
                let px = x + i as f32 * step - sx;
                if px > 1920.0 || px + step < 0.0 {
                    continue;
                }
                let lit = self.lit.get(3000 + i as u64);
                let c = self.similar[i].clone();
                let (w, h) = kind.size();
                cx.spot_card(rect(px, y, w, h), kind.height(), ON_SIMILAR, i);
                browse::draw_card(cx, &c, px, y, lit);
            }
            if self.zone == Zone::Similar {
                let mid = x + self.mi as f32 * step - self.sim_x.to + kind.size().0 / 2.0;
                self.wave.draw(cx, 4, 0.0, 1920.0, y + kind.height() + browse::WAVE_Y, mid, kind.size().0 / 2.0);
            }
        }
        if self.zone == Zone::Hero {
            self.wave.draw(cx, 0, 0.0, 0.0, 0.0, 0.0, 0.0);
        }
        // Follow the remote down the page.
        let target = match self.zone {
            // Choosing a season: its episodes come into view with their names.
            Zone::Hero if self.at_seasons => (self.ep_top - 755.0).max(0.0),
            Zone::Hero => 0.0,
            Zone::Episodes => (self.ep_top - 600.0).max(0.0),
            Zone::Reviews => (self.rv_top - 380.0).max(0.0),
            Zone::Cast => (self.cast_top - 420.0).max(0.0),
            Zone::Similar => (self.sim_top - if self.cast.is_empty() { 420.0 } else { 300.0 }).max(0.0),
        };
        self.scroll.set(target);
        if let Some(i) = self.reading {
            cx.point.cover(self.sid);
            self.draw_reader(cx, i);
        }
    }
    fn tap(&mut self, cx: &mut Cx, hit: Hit) -> Tap {
        if self.reading.is_some() {
            return Tap::Ok; // closes it
        }
        match hit.zone {
            ON_TOP => {
                self.zone = Zone::Hero;
                self.at_seasons = false;
                self.ai = hit.n;
            }
            ON_SEASONS => {
                self.zone = Zone::Hero;
                self.at_seasons = true;
                if hit.n != self.si && hit.n < self.seasons.len() {
                    self.si = hit.n;
                    self.season_moved(cx, false);
                }
                return Tap::Done;
            }
            ON_EPISODES => {
                self.zone = Zone::Episodes;
                self.ei = hit.n;
            }
            ON_REVIEWS => {
                self.zone = Zone::Reviews;
                self.ri = hit.n;
            }
            ON_CAST => {
                self.zone = Zone::Cast;
                self.ci = hit.n;
            }
            ON_SIMILAR => {
                self.zone = Zone::Similar;
                self.mi = hit.n;
            }
            _ => return Tap::Done,
        }
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        if let Some(i) = self.reading {
            match k.code {
                key::UP => self.read_at = self.read_at.saturating_sub(4),
                key::DOWN => self.read_at += 4,
                key::LEFT if i > 0 => {
                    self.reading = Some(i - 1);
                    self.ri = i - 1;
                    self.read_at = 0;
                }
                key::RIGHT if i + 1 < self.reviews.len() => {
                    self.reading = Some(i + 1);
                    self.ri = i + 1;
                    self.read_at = 0;
                }
                key::ENTER | key::BACK | key::ESC | key::BACKSPACE => self.reading = None,
                _ => {}
            }
            return true;
        }
        match self.zone {
            Zone::Episodes => {
                let n = self.episodes().map(|l| l.len()).unwrap_or(0);
                match k.code {
                    key::LEFT => self.ei = self.ei.saturating_sub(1),
                    key::RIGHT => self.ei = (self.ei + 1).min(n.saturating_sub(1)),
                    key::UP | key::BACK | key::ESC | key::BACKSPACE => self.zone = Zone::Hero,
                    key::DOWN => {
                        if let Some(z) = self.below(Zone::Episodes) {
                            self.zone = z;
                        }
                    }
                    key::ENTER => self.play_episode(cx),
                    key::MENU => self.episode_options(cx),
                    _ => return false,
                }
                return true;
            }
            Zone::Reviews => {
                match k.code {
                    key::LEFT => self.ri = self.ri.saturating_sub(1),
                    key::RIGHT => self.ri = (self.ri + 1).min(self.reviews.len().saturating_sub(1)),
                    key::UP => self.zone = self.above(Zone::Reviews),
                    key::DOWN => {
                        if let Some(z) = self.below(Zone::Reviews) {
                            self.zone = z;
                        }
                    }
                    key::ENTER => {
                        if self.ri < self.reviews.len() {
                            self.reading = Some(self.ri);
                            self.read_at = 0;
                        }
                    }
                    key::BACK | key::ESC | key::BACKSPACE => self.zone = Zone::Hero,
                    _ => return false,
                }
                return true;
            }
            Zone::Cast => {
                match k.code {
                    key::LEFT => self.ci = self.ci.saturating_sub(1),
                    key::RIGHT => self.ci = (self.ci + 1).min(self.cast.len().saturating_sub(1)),
                    key::UP => self.zone = self.above(Zone::Cast),
                    key::DOWN if !self.similar.is_empty() => self.zone = Zone::Similar,
                    key::DOWN => {}
                    key::ENTER => {
                        if let Some(p) = self.cast.get(self.ci).filter(|p| !p.id.is_empty()) {
                            let from = super::person::From { ty: String::from(if self.tv { "tv" } else { "movie" }), id: self.tid.clone(), title: String::from(s(&self.t, "title")), part: p.part.clone() };
                            let page = super::person::PersonScreen::new(cx, &p.id, &p.name, &p.photo, from);
                            cx.push(Box::new(page));
                        }
                    }
                    key::BACK | key::ESC | key::BACKSPACE => self.zone = Zone::Hero,
                    _ => return false,
                }
                return true;
            }
            Zone::Similar => {
                match k.code {
                    key::LEFT => self.mi = self.mi.saturating_sub(1),
                    key::RIGHT => self.mi = (self.mi + 1).min(self.similar.len().saturating_sub(1)),
                    key::UP => self.zone = self.above(Zone::Similar),
                    key::DOWN => {}
                    key::ENTER => {
                        if let Some(c) = self.similar.get(self.mi).cloned() {
                            browse::open(cx, &c);
                        }
                    }
                    key::BACK | key::ESC | key::BACKSPACE => self.zone = Zone::Hero,
                    _ => return false,
                }
                return true;
            }
            Zone::Hero => {}
        }
        let down = self.below(Zone::Hero);
        if self.at_seasons {
            match k.code {
                key::LEFT if self.si > 0 => {
                    self.si -= 1;
                    self.season_moved(cx, false);
                }
                key::RIGHT if self.si + 1 < self.seasons.len() => {
                    self.si += 1;
                    self.season_moved(cx, false);
                }
                key::DOWN | key::ENTER => {
                    if self.episodes().map(|l| !l.is_empty()).unwrap_or(false) {
                        self.zone = Zone::Episodes;
                    } else if !self.actions.is_empty() {
                        self.at_seasons = false;
                        self.ai = 0;
                    } else if let Some(z) = down {
                        self.zone = z;
                    }
                }
                key::UP if self.has_top() => self.at_seasons = false,
                key::UP | key::LEFT | key::RIGHT => {}
                _ => return false,
            }
            return true;
        }
        if self.tv && (!self.seasons.is_empty() || self.listed.is_some()) {
            let go = matches!(self.go, Go::To(..));
            match k.code {
                key::ENTER if self.listed.is_some() && (self.ai == 1 || !go) => self.toggle_list(cx),
                key::ENTER => self.go_play(cx),
                key::DOWN if !self.seasons.is_empty() => self.at_seasons = true,
                key::DOWN => {
                    if let Some(z) = down {
                        self.zone = z;
                    }
                }
                key::LEFT => self.ai = 0,
                key::RIGHT if self.listed.is_some() => self.ai = 1,
                key::UP | key::RIGHT => {}
                _ => return false,
            }
            return true;
        }
        match k.code {
            // The seasons didn't load (yet): the button works all the same.
            key::ENTER if self.tv => self.go_play(cx),
            // No buttons (a show whose seasons didn't load): Down still reaches the rows under it.
            key::DOWN if self.actions.is_empty() => {
                if let Some(z) = down {
                    self.zone = z;
                }
            }
            _ if self.actions.is_empty() => return k.code == key::UP,
            key::LEFT => self.ai = self.ai.saturating_sub(1),
            key::RIGHT => self.ai = (self.ai + 1).min(self.actions.len().saturating_sub(1)),
            key::ENTER => self.act(cx),
            key::DOWN => {
                if let Some(z) = down {
                    self.zone = z;
                }
            }
            key::UP => {}
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if !self.alive {
            return;
        }
        match tag {
            LOGO => {
                let Some(p) = res.json.get("page") else { return };
                if let Some(u) = p.get("logo").map(|l| s(l, "url")) {
                    self.logo = String::from(u);
                }
                self.tagline = String::from(s(p, "tagline"));
                // Opened from the library or a download (no TMDB card behind it): the page fills in the
                // description, rating and genres instead of "No description available".
                if let Some(t) = self.t.as_object_mut() {
                    if !s(p, "overview").is_empty() && t.get("overview").and_then(|v| v.as_str()).map(|v| v.trim().is_empty()).unwrap_or(true) {
                        t.insert(String::from("overview"), p["overview"].clone());
                    }
                    if f(p, "rating").unwrap_or(0.0) > 0.0 && t.get("rating").and_then(|v| v.as_f64()).unwrap_or(0.0) <= 0.0 {
                        t.insert(String::from("rating"), p["rating"].clone());
                    }
                    if t.get("genres").and_then(|g| g.as_array()).map(|g| g.is_empty()).unwrap_or(true) {
                        if let Some(g) = p.get("genres").and_then(|g| g.as_array()) {
                            t.insert(String::from("genre_names"), Value::Array(g.clone()));
                        }
                    }
                }
                self.stinger = if self.tv { crate::stinger::NONE } else { crate::stinger::kind(s(p, "stinger")) };
                if let Some(rel) = p.get("release").filter(|r| r.is_object()) {
                    self.out_when = browse::out_when(rel, &today());
                }
                self.runtime = f(p, "runtime").unwrap_or(0.0) as i64;
                self.n_seasons = f(p, "seasons").unwrap_or(0.0) as i64;
                self.cert = String::from(s(p, "certification"));
                self.cast = arr(p, "cast")
                    .iter()
                    .filter(|c| !s(c, "name").is_empty())
                    .take(50)
                    .map(|c| Person { id: id(c, "id"), name: String::from(s(c, "name")), part: String::from(s(c, "character")), photo: String::from(s(c, "photo")) })
                    .collect();
                let list: Vec<Value> = arr(p, "similar").to_vec();
                self.similar = list
                    .iter()
                    .take(20)
                    .map(|t| {
                        let mut c = browse::title_card(cx, t);
                        c.kind = browse::Kind::Poster;
                        c
                    })
                    .collect();
            }
            SEASONS => {
                self.seasons_wait = false;
                if !res.ok() {
                    self.seasons_note = t!("Couldn’t load seasons: {0}", res.error());
                    self.seasons_err = true;
                    if res.status == 0 {
                        cx.timer(10_000.0, self.sid, SEASONS_T); // the connection comes back: so does the Play button
                    }
                    self.at_seasons = false;
                    self.find_go(cx);
                } else {
                    self.seasons_err = false;
                    let all = arr(&res.json, "seasons");
                    let mut list: Vec<Value> = all.iter().filter(|x| !b(x, "upcoming")).cloned().collect();
                    if list.is_empty() {
                        list = all.to_vec();
                    }
                    self.seasons = list.clone();
                    self.find_go(cx);
                    if let Go::Wait = self.go {
                        if let Go::To(se, ep, _) = self.spot(cx) {
                            self.start = Some((se, ep));
                        }
                    }
                    // Start on the season you're watching, else the first.
                    let at = self.start.and_then(|(sn, _)| list.iter().position(|x| f(x, "number").map(|v| v as i64) == Some(sn)));
                    self.si = at.unwrap_or(0);
                    if self.seasons.is_empty() {
                        self.at_seasons = false;
                    } else {
                        self.season_moved(cx, true);
                    }
                }
            }
            t if t >= EPS => {
                let n = (t - EPS) as i64;
                if !res.ok() {
                    self.eps_asked.retain(|x| *x != n);
                    self.eps_failed.push(n);
                    self.find_go(cx);
                    if self.season_no() == Some(n) {
                        cx.toast(t!("Couldn’t load the episodes."));
                    }
                    return;
                }
                if !self.eps.iter().any(|(k, _)| *k == n) {
                    self.eps.push((n, arr(&res.json, "episodes").to_vec()));
                }
                self.eps_failed.retain(|x| *x != n);
                if !matches!(self.go, Go::To(..)) {
                    self.find_go(cx);
                }
                if self.season_no() == Some(n) {
                    self.pick_start();
                }
            }
            REVIEWS => {
                if !res.ok() || b(&res.json, "restricted") {
                    return;
                }
                self.rv_summary = review_summary(&res.json);
                self.reviews = arr(&res.json, "reviews")
                    .iter()
                    .filter(|r| !s(r, "text").trim().is_empty())
                    .take(30)
                    .map(|r| Review {
                        name: String::from(s(r, "name")),
                        avatar: String::from(s(r, "avatar")),
                        stars: f(r, "stars").unwrap_or(0.0) as f32,
                        text: String::from(s(r, "text").trim()),
                        spoiler: b(r, "spoiler"),
                        mine: b(r, "mine"),
                        friend: b(r, "friend"),
                    })
                    .collect();
            }
            LISTED => {
                if res.ok() {
                    self.listed = Some(res.json.get("item").is_some_and(|x| b(x, "saved") || b(x, "follow")));
                    if !self.tv && !self.actions.contains(&Do::List) {
                        self.actions.push(Do::List);
                    }
                }
            }
            LISTING => {
                self.listing = false;
                if res.ok() {
                    cx.toast(if self.listed == Some(true) { t!("On My list") } else { t!("Removed from My list") });
                } else {
                    self.listed = self.listed.map(|x| !x);
                    cx.toast(&res.error());
                }
            }
            COPIES => {
                if res.ok() {
                    self.copies = String::from(s(&res.json, "verdict"));
                }
            }
            FOLLOWED => {
                let was = self.on_way.is_some();
                self.on_way = browse::pending_for(cx, s(&self.t, "type"), &self.tid);
                if self.on_way.is_some() && !was {
                    self.status.clear();
                }
                self.follow = cx.timer(5000.0, self.sid, FOLLOW_T);
            }
            _ => {}
        }
        cx.redraw();
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        if !self.alive {
            return;
        }
        match tag {
            SEASONS_T => cx.get(&alloc::format!("/api/tv/{}/seasons", crate::util::enc(&self.tid)), self.sid, SEASONS),
            // What's on its way, while this page is the one showing (not under a playing film for hours).
            FOLLOW_T if cx.top != self.sid => self.follow = cx.timer(5000.0, self.sid, FOLLOW_T),
            FOLLOW_T => cx.load_pending(Some((self.sid, FOLLOWED))),
            EP_T => {
                if let Some(n) = self.season_no() {
                    if self.episodes().is_none() {
                        self.ask_season(cx, n);
                    }
                }
            }
            _ => {}
        }
    }
    fn leave(&mut self, cx: &mut Cx) {
        self.alive = false;
        cx.cancel(self.follow);
        cx.cancel(self.ep_timer);
    }
    fn refresh(&mut self, cx: &mut Cx) {
        // Back from the player: the button goes on from where that ended.
        self.find_go(cx);
        if self.zone != Zone::Episodes {
            self.pick_start();
        }
        cx.redraw();
    }
}
