//! Discover and Documentaries: the focused title fills the top half (backdrop, title, facts, description),
//! rows that keep loading as you move along them scroll underneath.
use super::browse::{self, Act, Card, Fetch, Kind, Row, Rows};
use super::together;
use super::grid::{GridScreen, Source};
use crate::pointer::{Hit, Tap};
use crate::gfx::{rect};
use crate::text::{body, display};
use crate::ui::{self, Ambient, Ease, Lit};
use crate::util::{arr, s};
use crate::{key, t, Cx, Key, Res, Screen};
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::Value;

const HOME: u32 = 1;
const GENRES: u32 = 2;
const VIBES: u32 = 3;
const LIB: u32 = 4;
/// Timers: show the rows without what's still loading; ask again after a failed load.
const BUILD_T: u32 = 5;
const AGAIN_T: u32 = 6;
/// For you and Because you watched (src/tv-for-you.js).
const FOR_YOU: u32 = 7;

/// This person's own rows on the first screen: My list, what aired lately in their shows, and rooms to watch in.
const LIST: u32 = 8;
const AIRED: u32 = 9;
const ROOMS: u32 = 10;
const PARTIES: u32 = 11;
/// Asks again who's watching something together, while this screen shows.
const ROOMS_T: u32 = 12;
const ROOMS_EVERY: f64 = 30_000.0;

/// + the mood's place in the row: its titles, for the hero.
const VIBE_HERO: u32 = 900;
const SEE_ROW: u32 = 1000;
const GENRE_TILE: u32 = 2000;
const GENRE_ALL: u32 = 3000;
const CATEGORY: u32 = 4000;
const CAT_ALL: u32 = 5000;
const VIBE_TILE: u32 = 6000;
/// One line (line.rs), first among the moods.
const LINE_TILE: u32 = 6900;
const ROOM_CARD: u32 = 7000;

/// The words follow the focus sooner than the picture (ui::ART_REST).
const WORDS_REST: f64 = 220.0;

/// The hero: what the focused title is. It changes once the focus rests a moment (pictures are slow on
/// the TV), the backdrop crossfading and the words fading in.
#[derive(Default)]
pub struct Hero {
    amb: Ambient,
    title: String,
    meta: String,
    text: String,
    key: String,
    next: Option<(String, Value, String)>,
    since: f64,
    text_in: Ease,
}
impl Hero {
    fn apply(&mut self, cx: &mut Cx, key: String, t: &Value, back: &str, docs: bool, first: bool) {
        self.title = String::from(s(t, "title"));
        self.meta = browse::hero_meta(cx, t, docs);
        self.text = String::from(s(t, "overview"));
        self.key = key;
        if first {
            self.amb.now(back);
            self.text_in = Ease::at(1.0);
        } else {
            self.amb.want(cx, back);
            self.text_in = Ease::at(0.0);
        }
    }
    fn follow(&mut self, cx: &mut Cx, card: Option<&Card>, docs: bool) {
        if let Some(c) = card {
            if let Some(t) = &c.hero {
                if self.key.is_empty() {
                    let t = t.clone();
                    self.apply(cx, c.key.clone(), &t, &c.back, docs, true);
                } else if c.key != self.key && self.next.as_ref().map(|n| &n.0) != Some(&c.key) {
                    self.next = Some((c.key.clone(), t.clone(), c.back.clone()));
                    self.since = cx.now;
                } else if c.key == self.key {
                    self.next = None;
                }
            }
        }
        if let Some((k, t, b)) = self.next.clone() {
            if cx.now - self.since >= WORDS_REST {
                self.next = None;
                self.apply(cx, k, &t, &b, docs, false);
            } else {
                cx.moving = true;
            }
        }
        if self.next.is_some() {
            self.amb.hold(cx); // already on another card: this one's picture isn't wanted any more
        }
        self.amb.step(cx, ui::ART_REST - WORDS_REST); // counted from when the words changed
        self.text_in.set(1.0);
        self.text_in.step01(cx, 9.0);
    }
    fn draw(&mut self, cx: &mut Cx) {
        let art = rect(0.0, 0.0, 1920.0, 900.0);
        // The picture has melted into the room at 74 % (666 px): nothing is painted below that, and its shades are part of
        // it (what a Fire TV's GPU doesn't have to paint, it doesn't have to be slow at).
        let seen = rect(0.0, 0.0, 1920.0, 666.0);
        // Dark text on a light theme gets lost on a dark coat or a night sky sooner than light text on a dark one.
        let across: &[(f32, f32)] = if crate::theme::is_light() { &[(0.0, 1.0), (0.38, 0.86), (0.66, 0.3), (1.0, 0.0)] } else { &[(0.0, 1.0), (0.30, 0.78), (0.64, 0.1), (1.0, 0.0)] };
        self.amb.draw_with(cx, 0.7, &|cx, url, a| {
            ui::sharpen(cx, url, &ui::full_size(url), a, &|cx, url, a| {
                ui::backdrop_shaded(cx, url, art, a, seen, across, &[(0.0, 0.0), (0.34 / 0.74, 0.0), (1.0, 1.0)])
            })
        });
        let a = self.text_in.v;
        cx.g.push_alpha(a);
        let h1 = display(72.0, 700);
        cx.tx.draw_fit(&mut cx.g, h1, &self.title, ui::EDGE - 3.0, 168.0, 1300.0, ui::paper());
        if !self.meta.is_empty() {
            cx.tx.draw_fit(&mut cx.g, body(26.0, 500), &self.meta, ui::EDGE, 263.0, 1100.0, ui::dust().mix(ui::paper(), 0.5));
        }
        cx.tx.para(&mut cx.g, body(27.0, 400), &self.text, ui::EDGE, 314.0, 980.0, 3, 35.0, ui::dust().mix(ui::paper(), 0.35));
        cx.g.pop_alpha();
    }
}

/// A page with a hero and rows on its way: its outline, where everything will be.
fn ghosts(cx: &mut Cx, kinds: &[Kind]) {
    let (a, _) = ui::waiting(cx);
    cx.g.push_alpha(a);
    ui::ghost_line(cx, ui::EDGE, 184.0, 620.0, 54.0);
    ui::ghost_line(cx, ui::EDGE, 272.0, 340.0, 18.0);
    for (n, w) in [980.0, 930.0, 560.0].iter().enumerate() {
        ui::ghost_line(cx, ui::EDGE, 324.0 + n as f32 * 35.0, *w, 16.0);
    }
    cx.g.pop_alpha();
    ui::still_loading(cx, body(27.0, 400), ui::EDGE, 430.0);
    browse::ghost_rows(cx, rect(0.0, 490.0, 1920.0, 590.0), display(32.0, 500), 40.0, kinds);
}

/// The bar over a hero: the screen's name, then pill tabs on the right.
#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Search,
    Live,
    Type(usize),
    Docs,
    Switch,
    Settings,
}

/// The bar's buttons, for a pointer.
const TABS: u32 = 1;
fn tabs_bar(cx: &mut Cx, name: &str, tabs: &[&str], active: Option<usize>, lit: &mut Lit, focus: Option<usize>) {
    // Dark enough behind the tabs to read them over a face or a bright sky.
    cx.g.vgrad(rect(0.0, 0.0, 1920.0, 200.0), &[(0.0, ui::velvet().alpha(0.9)), (0.62, ui::velvet().alpha(0.74)), (1.0, ui::velvet().alpha(0.0))]);
    let pf = body(26.0, 700);
    let gaps = 8.0 * (tabs.len() as f32 - 1.0) + if tabs.len() > 1 { 12.0 } else { 0.0 };
    let words: f32 = tabs.iter().map(|l| cx.tx.width(pf, l)).sum::<f32>() + gaps;
    let brand = ui::wordmark_w(46.0) + 40.0;
    // Many tabs: the screen's name gives way first, then the air around the words.
    let named = brand + cx.tx.width(display(32.0, 500), name) + 28.0;
    let n2 = tabs.len() as f32 * 2.0;
    let name = if words + 24.0 * n2 + named > browse::ROW_WIDTH { "" } else { name };
    ui::brand(cx, name, 64.0);
    let pad = ((browse::ROW_WIDTH - brand - words) / n2).clamp(12.0, 24.0);
    let ws: Vec<f32> = tabs.iter().map(|l| ui::pill_w(cx, l, pf, pad, 0.0)).collect();
    let total: f32 = ws.iter().sum::<f32>() + gaps;
    let mut x = 1920.0 - ui::EDGE - total;
    match focus {
        Some(i) => lit.focus(ui::hash(tabs[i])),
        None => lit.none(),
    }
    lit.step(cx);
    for (n, l) in tabs.iter().enumerate() {
        let r = rect(x, 65.0, ws[n], 56.0);
        cx.spot(r, TABS, n);
        let l_lit = lit.get(ui::hash(l));
        if active == Some(n) {
            // The type you're looking at keeps its box.
            ui::pill(cx, r, l, pf, ui::Pill::Primary, l_lit);
        } else {
            ui::pill(cx, r, l, pf, ui::Pill::Quiet, l_lit);
        }
        x += ws[n] + 8.0;
        if n == 0 && tabs.len() > 1 {
            x += 12.0;
        }
    }
}

pub fn types() -> [(&'static str, &'static str); 3] {
    [("all", t!("All")), ("movie", t!("Films")), ("tv", t!("Shows"))]
}

/// The types in the bar, Anime last: only where it's wanted (`anime`).
fn tab_types() -> [(&'static str, &'static str); 4] {
    let [a, b, c] = types();
    [a, b, c, ("anime", t!("Anime"))]
}
/// Anime in the bar: as Settings says ("on", "off"), else once they've watched some.
fn anime(cx: &Cx) -> bool {
    match cx.state.setting("tvAnime") {
        "on" => return true,
        "off" => return false,
        _ => {}
    }
    let st = &cx.state;
    st.shows.iter().filter(|sh| crate::util::b(sh, "anime")).any(|sh| {
        let k = alloc::format!("tv:{}", crate::util::id(sh, "tmdbId"));
        st.finished.get(&k).is_some_and(|v| v.is_object())
            || st.seen.get(&k).and_then(|v| v.as_array()).is_some_and(|l| !l.is_empty())
            || st.library.iter().any(|f| s(f, "show") == s(sh, "id") && st.progress.get(crate::logic::progress_ref(f)).is_some())
    })
}

pub struct Discover {
    sid: u32,
    /// The Anime tab is in the bar, and what the setting said then (Settings may change it).
    anime: bool,
    anime_set: String,
    /// My list (/api/watchlist), the latest episode of each show they watch (TMDB id -> { season, episode, date }), and
    /// rooms somebody is watching in or has planned.
    list: Vec<Value>,
    aired: Value,
    rooms: Vec<Value>,
    open: Vec<Value>,
    parties: Vec<Value>,
    rooms_t: u32,
    ty: &'static str,
    rows: Rows,
    at_top: bool,
    ti: usize,
    hero: Hero,
    lit: Lit,
    loading: bool,
    empty: Option<(String, String)>,
    data: Vec<(String, String)>,
    waiting: u32,
    /// The tab load For you was asked for with (Rows::seq then): an earlier tab's answer is dropped.
    asked: u32,
    home: Option<Value>,
    /// vibes: the Moods (/api/vibes), for this tab
    vibes: Vec<Value>,
    /// { forYou: [title], because: [{ title, items }] }, once it's in.
    for_you: Value,
    /// Moods whose titles have been asked for (ask_mood).
    moods_asked: Vec<String>,
    /// The app's first screen (play first, no library): Continue watching on top, Live TV and Switch account in the bar.
    root: bool,
    /// Live TV in the bar (off when the server has LIVE_TV=off).
    live: bool,
}

impl Discover {
    pub fn new(cx: &mut Cx) -> Discover {
        let sid = cx.sid();
        let mut d = Discover {
            sid,
            anime: anime(cx),
            anime_set: String::from(cx.state.setting("tvAnime")),
            list: Vec::new(),
            aired: Value::Null,
            rooms: Vec::new(),
            open: Vec::new(),
            parties: Vec::new(),
            rooms_t: 0,
            ty: "all",
            rows: Rows::new(0.0, 40.0, display(32.0, 500)),
            at_top: false,
            ti: 1,
            hero: Hero::default(),
            lit: Lit::default(),
            loading: true,
            empty: None,
            data: Vec::new(),
            waiting: 0,
            asked: 0,
            home: None,
            vibes: Vec::new(),
            for_you: Value::Null,
            moods_asked: Vec::new(),
            root: false,
            live: true,
        };
        d.load(cx);
        d
    }
    pub fn root(cx: &mut Cx) -> Discover {
        let mut d = Discover::new(cx);
        d.root = true;
        d.live = !cx.state.live_off;
        d.ti = d.type_tab();
        d.load_own(cx);
        d.rooms_t = cx.timer(ROOMS_EVERY, d.sid, ROOMS_T);
        d
    }
    /// What the rows of their own need, the first screen only.
    fn load_own(&mut self, cx: &mut Cx) {
        cx.get("/api/watchlist", self.sid, LIST);
        let ids: Vec<String> = self.watched_shows(cx).iter().map(|sh| crate::util::id(sh, "tmdbId")).take(80).collect();
        if !ids.is_empty() {
            cx.get(&alloc::format!("/api/discover/aired?ids={}", ids.join(",")), self.sid, AIRED);
        }
        self.load_rooms(cx);
    }
    fn load_rooms(&mut self, cx: &mut Cx) {
        cx.get("/api/watch/open", self.sid, ROOMS);
        cx.get("/api/watch/parties", self.sid, PARTIES);
    }
    /// Shows they really watch: an episode finished, or a real stretch of one (10 min, or a quarter of a short one), as
    /// the website's New episodes has it (public/app.js newEpisodeItems).
    fn watched_shows<'a>(&self, cx: &'a Cx) -> Vec<&'a Value> {
        let st = &cx.state;
        let mut tried: Vec<&str> = Vec::new();
        for f in &st.library {
            let sh = s(f, "show");
            if sh.is_empty() || tried.contains(&sh) {
                continue;
            }
            let p = st.progress.get(crate::logic::progress_ref(f));
            let (at, len) = (p.and_then(|p| crate::util::f(p, "time")).unwrap_or(0.0), p.and_then(|p| crate::util::f(p, "duration")).unwrap_or(0.0));
            if len > 0.0 && at >= (len * 0.25).min(600.0) {
                tried.push(sh);
            }
        }
        st.shows
            .iter()
            .filter(|sh| {
                let id = crate::util::id(sh, "tmdbId");
                !id.is_empty() && id != "0" && (tried.contains(&s(sh, "id")) || st.finished.get(alloc::format!("tv:{}", id)).is_some_and(|v| v.is_object()))
            })
            .collect()
    }
    /// New episodes: out in the last two weeks, in shows they watch, and not seen. Shows in Continue watching stay there;
    /// one taken out of it stays out until something newer airs.
    fn new_row(&self, cx: &mut Cx) -> Option<Row> {
        if !self.root || self.ty == "movie" || !self.aired.is_object() {
            return None;
        }
        let st = &cx.state;
        let going: Vec<&str> = crate::logic::home_rows(&st.library, &st.shows, &st.progress, &st.continue_hidden, false).cont.iter().map(|f| s(f, "show")).collect();
        let since = crate::logic::day_of(crate::host::epoch_ms() - 14.0 * 86_400_000.0);
        let mut out: Vec<(String, Value, i64, i64)> = Vec::new();
        for sh in self.watched_shows(cx) {
            if going.contains(&s(sh, "id")) || (self.ty == "anime" && !crate::util::b(sh, "anime")) {
                continue;
            }
            let id = crate::util::id(sh, "tmdbId");
            let Some(e) = self.aired.get(&id) else { continue };
            let (se, ep, date) = (crate::util::i(e, "season").unwrap_or(0), crate::util::i(e, "episode").unwrap_or(0), s(e, "date"));
            let k = alloc::format!("tv:{}", id);
            let past = st.finished.get(&k).is_some_and(|x| (crate::util::i(x, "season").unwrap_or(0), crate::util::i(x, "episode").unwrap_or(0)) >= (se, ep));
            let hid = [k.clone(), alloc::format!("show:{}", s(sh, "id"))].iter().filter_map(|k| st.continue_hidden.get(k.as_str()).and_then(|v| v.as_f64())).fold(0.0, f64::max);
            if date < since.as_str() || past || st.seen_episode(id.parse().unwrap_or(0), se, ep) || (hid > 0.0 && crate::logic::day_of(hid).as_str() >= date) {
                continue;
            }
            let idv: Value = id.parse::<i64>().map(Value::from).unwrap_or(Value::Null);
            let v = serde_json::json!({ "type": "tv", "id": idv, "title": s(sh, "title"), "year": sh.get("year"), "poster": s(sh, "poster"), "backdrop": s(sh, "backdrop"), "overview": s(sh, "overview") });
            out.push((String::from(date), v, se, ep));
        }
        out.sort_by(|a, b| b.0.cmp(&a.0));
        let cards: Vec<Card> = out
            .into_iter()
            .take(20)
            .map(|(date, v, se, ep)| {
                let mut c = browse::title_card(cx, &v);
                c.badge = false; // the show is here, this episode may not be
                let day = browse::soon_sub(&serde_json::json!({ "date": date }));
                c.sub = crate::util::join(&[&t!("S{0} E{1}", crate::logic::pad2(se), crate::logic::pad2(ep)), &day], " · ");
                c
            })
            .collect();
        if cards.is_empty() { None } else { Some(Row::new(t!("New episodes"), Kind::Tile, cards)) }
    }
    fn list_row(&self, cx: &mut Cx) -> Option<Row> {
        if !self.root || self.ty == "anime" {
            return None; // (the list doesn't say what's anime)
        }
        let cards: Vec<Card> = self.list.iter().filter(|t| self.ty == "all" || s(t, "type") == self.ty).take(40).map(|t| browse::title_card(cx, t)).collect();
        if cards.is_empty() { None } else { Some(Row::new(t!("My list"), Kind::Tile, cards)) }
    }
    fn rooms_row(&self, cx: &mut Cx) -> Option<Row> {
        if !self.root || self.ty != "all" || self.rooms.is_empty() {
            return None;
        }
        let cards = self.rooms.iter().enumerate().map(|(n, room)| together::card(cx, room, ROOM_CARD + n as u32)).collect();
        Some(Row::new(t!("Watch together"), Kind::Wide, cards))
    }
    /// Their own rows, in the order they stand at the top.
    fn own_names() -> [&'static str; 4] {
        [t!("Continue watching"), t!("Watch together"), t!("New episodes"), t!("My list")]
    }
    fn own_row(&self, cx: &mut Cx, n: usize) -> Option<Row> {
        match n {
            0 => self.cont_row(cx),
            1 => self.rooms_row(cx),
            2 => self.new_row(cx),
            _ => self.list_row(cx),
        }
    }
    fn own_at_top(&self) -> usize {
        let names = Self::own_names();
        self.rows.rows.iter().take_while(|r| names.contains(&r.title.as_str())).count()
    }
    /// The first `types` tabs of the bar.
    fn types(&self) -> usize {
        if self.anime { 4 } else { 3 }
    }
    fn tab_list(&self) -> Vec<Tab> {
        let mut v = alloc::vec![Tab::Search];
        if self.root && self.live {
            v.push(Tab::Live);
        }
        for n in 0..self.types() {
            v.push(Tab::Type(n));
        }
        v.push(Tab::Docs);
        if self.root {
            v.extend([Tab::Switch, Tab::Settings]);
        }
        v
    }
    fn type_tab(&self) -> usize {
        let n = tab_types().iter().position(|x| x.0 == self.ty).unwrap_or(0);
        self.tab_list().iter().position(|t| *t == Tab::Type(n)).unwrap_or(0)
    }
    /// Continue watching (and the episode after one you finished), for the first screen.
    fn cont_row(&self, cx: &Cx) -> Option<Row> {
        if !self.root {
            return None;
        }
        let st = &cx.state;
        let data = crate::logic::home_rows(&st.library, &st.shows, &st.progress, &st.continue_hidden, st.setting("skipFiller") == "skip");
        // Play now videos still downloading first (just watched), then the library's.
        // The Anime tab only has its own.
        let anime = |f: &Value| self.ty != "anime" || st.shows.iter().any(|sh| s(sh, "id") == s(f, "show") && crate::util::b(sh, "anime"));
        let mut cards: Vec<Card> = crate::logic::play_now_resumes(&st.pending, &st.library, &st.progress, &st.continue_hidden).iter().filter(|_| self.ty != "anime").map(browse::play_now_card).collect();
        cards.extend(data.cont.iter().filter(|f| anime(f)).filter_map(|f| browse::continue_card(cx, f, data.up_next.contains(s(f, "id")))));
        if cards.is_empty() {
            None
        } else {
            let mut row = Row::new(t!("Continue watching"), Kind::Wide, cards);
            row.note = String::from(t!("Hold OK for more"));
            Some(row)
        }
    }
    /// Back from the player, or something of theirs came in: their own rows catch up, the rest stays where it was.
    fn update_own(&mut self, cx: &mut Cx) {
        if self.loading || self.empty.is_some() {
            return; // built() puts them in
        }
        let names = Self::own_names();
        let mut place = 0;
        for (n, name) in names.iter().enumerate() {
            let at = self.rows.rows.iter().position(|r| r.title == *name);
            let row = self.own_row(cx, n);
            place += row.is_some() as usize;
            match (row, at) {
                (Some(mut row), Some(i)) => {
                    let old = &self.rows.rows[i];
                    // The same card keeps the focus when others came or went before it.
                    let on = old.cards.get(old.index).map(|c| c.key.clone()).unwrap_or_default();
                    row.index = row.cards.iter().position(|c| c.key == on).unwrap_or(old.index).min(row.cards.len().saturating_sub(1));
                    row.scroll = old.scroll;
                    row.tag = old.tag;
                    self.rows.rows[i] = row;
                }
                (Some(row), None) => {
                    self.rows.insert(place - 1, row);
                    // On the top row with nothing chosen yet: a new first row is where they start.
                    if place == 1 && self.rows.r == 1 && self.at_top {
                        self.rows.move_v(-1);
                    }
                }
                (None, Some(i)) => {
                    self.rows.rows.remove(i);
                    if self.rows.r > i || self.rows.r >= self.rows.rows.len() {
                        self.rows.r = self.rows.r.saturating_sub(1);
                    }
                }
                (None, None) => {}
            }
        }
        self.rows.update(cx, self.sid);
        cx.redraw();
    }
    fn load(&mut self, cx: &mut Cx) {
        self.rows.set(Vec::new());
        self.moods_asked.clear();
        self.loading = true;
        self.empty = None;
        self.home = None;
        self.waiting = 1;
        cx.get(&alloc::format!("/api/discover/home?type={}", self.ty), self.sid, HOME | (self.rows.seq << 12));
        self.for_you = Value::Null;
        self.asked = self.rows.seq;
        cx.get(&alloc::format!("/api/tv/for-you?type={}", self.ty), self.sid, FOR_YOU | (self.rows.seq << 12));
        self.waiting += 1;
        cx.get("/api/vibes", self.sid, VIBES | (self.rows.seq << 12));
        if cx.state.genres.is_empty() {
            self.waiting += 1;
            cx.load_genres(Some((self.sid, GENRES)));
        }
    }
    /// For you, and up to two Because you watched rows: what's in them follows what this person watches.
    fn for_you_rows(&mut self, cx: &mut Cx) -> Vec<Row> {
        let data = core::mem::take(&mut self.for_you);
        let mut rows = Vec::new();
        let mut row = |cx: &mut Cx, title: &str, items: &[Value]| {
            let cards: Vec<Card> = items.iter().map(|t| browse::title_card(cx, t)).collect();
            if cards.len() >= 4 {
                rows.push(Row::new(title, Kind::Tile, cards));
            }
        };
        row(cx, t!("For you"), arr(&data, "forYou"));
        for b in arr(&data, "because") {
            row(cx, &t!("Because you watched {0}", s(b, "title")), arr(b, "items"));
        }
        self.for_you = data;
        rows
    }
    /// They came after the page was built: in under the rows at the top, without moving what has the focus.
    fn add_for_you(&mut self, cx: &mut Cx) {
        let rows = self.for_you_rows(cx);
        let at = self.for_you_at();
        let n = rows.len();
        for (i, r) in rows.into_iter().enumerate() {
            self.rows.insert(at + i, r);
        }
        if n > 0 {
            self.rows.update(cx, self.sid);
            cx.redraw();
        }
    }
    /// Under Continue watching and the first row, as on the website.
    fn for_you_at(&self) -> usize {
        (self.own_at_top() + 1).min(self.rows.rows.len())
    }
    fn genres(&self, cx: &Cx) -> Vec<Value> {
        cx.state
            .genres
            .iter()
            .filter(|g| match self.ty {
                "movie" => crate::util::i(g, "movie").unwrap_or(0) != 0,
                "tv" => crate::util::i(g, "tv").unwrap_or(0) != 0,
                // Everything there is animation.
                "anime" => crate::util::i(g, "tv").unwrap_or(0) != 0 && crate::util::i(g, "tv") != Some(16),
                _ => true,
            })
            .cloned()
            .collect()
    }
    fn built(&mut self, cx: &mut Cx) {
        let Some(home) = self.home.take() else { return };
        self.loading = false;
        let rows_in = arr(&home, "rows");
        if rows_in.is_empty() {
            let err = s(&home, "error");
            self.empty = Some(if !err.is_empty() {
                (String::from(t!("Discover is unavailable")), alloc::format!("{}. {}", err.trim_end_matches('.'), t!("Press OK to try again.")))
            } else {
                (String::from(t!("Nothing to discover right now")), String::from(t!("Check that TMDB is configured on the Lilin server.")))
            });
            if !self.at_top {
                self.at_top = true;
                self.ti = self.type_tab(); // OK there tries again
            }
            cx.redraw();
            return;
        }
        let mut rows: Vec<Row> = Vec::new();
        self.data.clear();
        for (n, r) in rows_in.iter().enumerate() {
            let cards: Vec<Card> = arr(r, "items").iter().map(|t| browse::title_card(cx, t)).collect();
            let k = String::from(s(r, "key"));
            self.data.push((String::from(s(r, "title")), k.clone()));
            rows.push(Row::growing(s(r, "title"), Kind::Tile, cards, Fetch::List(k), Some(SEE_ROW + n as u32)));
        }
        // vibes: the Moods row, after the first row (as on the web)
        let ty = self.ty;
        self.vibes.retain(|v| ty == "all" || (ty == "anime" && s(v, "id").contains("anime")) || arr(v, "types").is_empty() || arr(v, "types").iter().any(|x| x.as_str() == Some(ty)));
        if self.vibes.len() >= 3 {
            let mut tiles: Vec<Card> = self.vibes.iter().enumerate().map(|(n, v)| browse::vibe_card(v, n, VIBE_TILE + n as u32)).collect();
            if matches!(ty, "all" | "movie") {
                tiles.insert(0, browse::line_card(LINE_TILE));
            }
            rows.insert(rows.len().min(1), Row::new(t!("Moods"), Kind::Genre(0), tiles));
        }
        let own: Vec<Row> = (0..4).filter_map(|n| self.own_row(cx, n)).collect();
        rows.splice(0..0, own);
        let gs = self.genres(cx);
        if !gs.is_empty() {
            let tiles = gs.iter().enumerate().map(|(n, g)| browse::genre_card(s(g, "name"), n, GENRE_TILE + n as u32)).collect();
            rows.push(Row::new(t!("Browse by genre"), Kind::Genre(0), tiles));
            for (n, g) in gs.iter().enumerate() {
                let f = Fetch::Genre(crate::util::i(g, "movie"), crate::util::i(g, "tv"), self.ty);
                rows.push(Row::lazy(s(g, "name"), Kind::Tile, f, Some(GENRE_ALL + n as u32)));
            }
        }
        self.rows.set(rows);
        self.rows.update(cx, self.sid);
        self.add_for_you(cx);
    }
    fn tabs(&self, cx: &Cx) -> Vec<String> {
        let ts = tab_types();
        self.tab_list()
            .iter()
            .map(|t| match t {
                Tab::Search => String::from(t!("Search")),
                Tab::Live => {
                    if cx.state.live_name.is_empty() {
                        String::from("Lilin TV")
                    } else {
                        cx.state.live_name.clone()
                    }
                }
                Tab::Type(n) => String::from(ts[*n].1),
                Tab::Docs => String::from(t!("Documentaries")),
                Tab::Switch => String::from(t!("Switch profile")),
                Tab::Settings => String::from(t!("Settings")),
            })
            .collect()
    }
    /// A mood has the focus: its titles are asked for once, so the hero can show one of them.
    fn ask_mood(&mut self, cx: &mut Cx) {
        let Some(id) = self.rows.current().filter(|c| c.hero.is_none()).and_then(|c| c.key.strip_prefix("vibe:")).map(String::from) else { return };
        let Some(n) = self.vibes.iter().position(|v| s(v, "id") == id) else { return };
        if self.at_top || n >= (SEE_ROW - VIBE_HERO) as usize || self.moods_asked.contains(&id) {
            return;
        }
        cx.get(&alloc::format!("/api/vibes/{}", crate::util::enc(&id)), self.sid, VIBE_HERO + n as u32);
        self.moods_asked.push(id);
    }
    /// The first of the mood's titles (of this tab's kind) with a picture goes behind its tile.
    fn mood_hero(&mut self, cx: &mut Cx, tag: u32, res: &Res) {
        if !res.ok() {
            // Asked again the next time it has the focus.
            let id = self.vibes.get((tag - VIBE_HERO) as usize).map(|v| String::from(s(v, "id"))).unwrap_or_default();
            self.moods_asked.retain(|x| *x != id);
            return;
        }
        let ty = self.ty;
        let Some(t) = arr(&res.json, "results").iter().find(|t| (matches!(ty, "all" | "anime") || s(t, "type") == ty) && !s(t, "backdrop").is_empty()) else { return };
        let key = alloc::format!("vibe:{}", s(&res.json, "id"));
        for c in self.rows.rows.iter_mut().flat_map(|r| r.cards.iter_mut()).filter(|c| c.key == key) {
            c.hero = Some(t.clone());
            c.back = String::from(s(t, "backdrop"));
        }
        cx.redraw();
    }
    fn local(&mut self, cx: &mut Cx, tag: u32) {
        if tag >= ROOM_CARD {
            if let Some(room) = self.rooms.get((tag - ROOM_CARD) as usize).cloned() {
                together::join(cx, &room);
            }
            return;
        }
        if tag == LINE_TILE {
            let l = super::line::OneLine::new(cx);
            cx.push(Box::new(l));
            return;
        }
        let gs = self.genres(cx);
        if (SEE_ROW..GENRE_TILE).contains(&tag) {
            if let Some((title, k)) = self.data.get((tag - SEE_ROW) as usize).cloned() {
                let g = GridScreen::new(cx, &title, Source::List(k), "all", false, false);
                cx.push(Box::new(g));
            }
        } else if (VIBE_TILE..ROOM_CARD).contains(&tag) {
            if let Some(v) = self.vibes.get((tag - VIBE_TILE) as usize).cloned() {
                let types = arr(&v, "types");
                let both = types.len() != 1;
                let ty = if both { if self.ty == "anime" { "all" } else { self.ty } } else if types[0].as_str() == Some("tv") { "tv" } else { "movie" };
                let g = GridScreen::new(cx, s(&v, "name"), Source::Vibe(String::from(s(&v, "id"))), ty, both, false);
                cx.push(Box::new(g));
            }
        } else if (GENRE_TILE..CATEGORY).contains(&tag) {
            let n = if tag >= GENRE_ALL { tag - GENRE_ALL } else { tag - GENRE_TILE } as usize;
            if let Some(g) = gs.get(n) {
                genre_grid(cx, g, self.ty);
            }
        }
    }
}

pub fn genre_grid(cx: &mut Cx, g: &Value, ty: &'static str) {
    let m = crate::util::i(g, "movie").filter(|x| *x != 0);
    let tv = crate::util::i(g, "tv").filter(|x| *x != 0);
    let both = m.is_some() && tv.is_some();
    // Anime has shows and films under one roof: no type chips there.
    let both = both && ty != "anime";
    let ty = if both || ty == "anime" { ty } else if m.is_some() { "movie" } else { "tv" };
    let s = GridScreen::new(cx, s(g, "name"), Source::Genre(m, tv), ty, both, true);
    cx.push(Box::new(s));
}

impl Screen for Discover {
    /// A menu: the library screensaver may take over when it sits idle (screens/screensaver.rs).
    fn idle_ok(&self) -> bool {
        true
    }
    fn holds(&self) -> bool {
        !self.at_top && self.rows.current().is_some_and(super::options::has)
    }
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        let cur = if self.at_top { None } else { self.rows.current().cloned() };
        self.hero.follow(cx, cur.as_ref().or_else(|| self.rows.rows.first().and_then(|r| r.cards.first())), false);
        self.hero.draw(cx);
        self.rows.on = !self.at_top;
        self.rows.draw(cx, rect(0.0, 490.0, 1920.0, 590.0));
        if self.loading {
            // Someone in the middle of something gets that row first.
            let first = if self.cont_row(cx).is_some() { Kind::Wide } else { Kind::Tile };
            ghosts(cx, &[first, Kind::Tile]);
        }
        if let Some((h, p)) = self.empty.clone() {
            cx.tx.draw(&mut cx.g, display(64.0, 700), &h, ui::EDGE, 560.0, ui::paper());
            cx.tx.para(&mut cx.g, body(34.0, 400), &p, ui::EDGE, 660.0, 1100.0, 3, 44.0, ui::dust());
        }
        let tabs = self.tabs(cx);
        let refs: Vec<&str> = tabs.iter().map(|x| x.as_str()).collect();
        let active = Some(self.type_tab());
        tabs_bar(cx, t!("Discover"), &refs, active, &mut self.lit, if self.at_top { Some(self.ti) } else { None });
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if self.rows.tap(hit) {
            self.at_top = false;
            return Tap::Ok;
        }
        if hit.zone != TABS {
            return Tap::Done;
        }
        self.at_top = true;
        self.ti = hit.n;
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        let list = self.tab_list();
        let n_tabs = list.len();
        if self.at_top {
            match k.code {
                key::LEFT => self.ti = self.ti.saturating_sub(1),
                key::RIGHT => self.ti = (self.ti + 1).min(n_tabs - 1),
                key::DOWN => {
                    if self.rows.current().is_some() {
                        self.at_top = false;
                    }
                }
                key::ENTER => match list.get(self.ti).copied().unwrap_or(Tab::Search) {
                    Tab::Search => {
                        let s = super::search::Search::new(cx);
                        cx.push(Box::new(s));
                    }
                    Tab::Live => {
                        let s = super::live::Guide::new(cx, None);
                        cx.push(Box::new(s));
                    }
                    Tab::Docs => {
                        let s = Docs::new(cx);
                        cx.push(Box::new(s));
                    }
                    Tab::Settings => {
                        let s = super::settings::Settings::new(cx, true);
                        cx.push(Box::new(s));
                    }
                    Tab::Switch => {
                        let list = super::profiles::load();
                        let p = super::profiles::Picker::switching(cx, list);
                        cx.push(Box::new(p));
                    }
                    Tab::Type(n) => {
                        let ty = tab_types()[n].0;
                        if ty != self.ty || (self.empty.is_some() && !self.loading) {
                            self.ty = ty;
                            self.load(cx);
                        }
                    }
                },
                key::UP => {}
                _ => return false,
            }
            return true;
        }
        match k.code {
            key::UP => {
                if !self.rows.move_v(-1) {
                    self.at_top = true;
                    self.ti = self.type_tab();
                }
            }
            key::DOWN => {
                self.rows.move_v(1);
            }
            // The first screen: Back from the rows goes up to the bar first; only Back there leaves the app
            // (twice: lib.rs asks first)
            // (a Fire TV remote's Back used to close Lilin from anywhere on this screen).
            key::MENU => {
                if let Some(c) = self.rows.current().filter(|c| super::options::has(c)).cloned() {
                    super::options::for_card(cx, &c);
                }
            }
            key::BACK if self.root => {
                while self.rows.move_v(-1) {}
                self.at_top = true;
                self.ti = self.type_tab();
            }
            key::LEFT => self.rows.side(-1),
            key::RIGHT => self.rows.side(1),
            key::ENTER => {
                if let Some(c) = self.rows.current().cloned() {
                    if !browse::open(cx, &c) {
                        if let Act::Local(tag) = c.act {
                            self.local(cx, tag);
                        }
                    }
                }
            }
            _ => return false,
        }
        self.rows.update(cx, self.sid);
        self.ask_mood(cx);
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if self.rows.on_page(cx, self.sid, tag, &res) {
            return;
        }
        if (VIBE_HERO..SEE_ROW).contains(&tag) {
            self.mood_hero(cx, tag, &res);
            return;
        }
        if tag & 0xfff == FOR_YOU {
            // (No such route on a server that hasn't been updated yet: no rows, nothing said.)
            if res.ok() && tag >> 12 == self.asked {
                self.for_you = res.json;
                if !self.loading && self.empty.is_none() {
                    self.add_for_you(cx);
                }
            }
            return;
        }
        if tag & 0xfff == HOME {
            if tag >> 12 != self.rows.seq {
                return;
            }
            if !res.ok() {
                cx.timer(10_000.0, self.sid, AGAIN_T); // Lilin restarting, or the wifi: this screen comes back by itself
            }
            self.home = Some(if res.ok() { res.json } else { serde_json::json!({ "rows": [], "error": res.error() }) });
            self.waiting = self.waiting.saturating_sub(1);
            if self.waiting > 0 {
                cx.timer(3000.0, self.sid, BUILD_T); // the rows don't wait for slow moods or genres
            }
        } else if tag & 0xfff == VIBES {
            if tag >> 12 != self.rows.seq {
                return;
            }
            self.vibes = if res.ok() { arr(&res.json, "vibes").to_vec() } else { Vec::new() };
            self.waiting = self.waiting.saturating_sub(1);
        } else if tag == GENRES {
            self.waiting = self.waiting.saturating_sub(1);
        } else if tag == LIB {
            self.update_own(cx);
            return;
        } else if matches!(tag, LIST | AIRED | ROOMS | PARTIES) {
            // (A server that hasn't been updated yet doesn't answer these: no such rows, nothing said.)
            if !res.ok() {
                return;
            }
            match tag {
                LIST => self.list = arr(&res.json, "items").iter().filter(|x| crate::util::b(x, "saved")).cloned().collect(),
                AIRED => self.aired = res.json.get("items").cloned().unwrap_or(Value::Null),
                ROOMS => self.open = arr(&res.json, "rooms").to_vec(),
                _ => self.parties = arr(&res.json, "parties").to_vec(),
            }
            if matches!(tag, ROOMS | PARTIES) {
                let rooms = together::list(&self.open, &self.parties);
                if rooms == self.rooms {
                    return;
                }
                self.rooms = rooms;
            }
            self.update_own(cx);
            return;
        }
        if self.waiting == 0 {
            self.built(cx);
        }
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        match tag {
            BUILD_T if self.loading => self.built(cx),
            ROOMS_T => {
                if cx.top == self.sid && !cx.hidden {
                    self.load_rooms(cx);
                }
                self.rooms_t = cx.timer(ROOMS_EVERY, self.sid, ROOMS_T);
            }
            AGAIN_T if self.empty.is_some() && !self.loading => {
                if cx.top == self.sid && !cx.hidden {
                    if self.ti == self.type_tab() {
                        self.at_top = false; // back on the rows, unless they moved along the bar meanwhile
                    }
                    self.load(cx);
                } else {
                    cx.timer(10_000.0, self.sid, AGAIN_T);
                }
            }
            _ => {}
        }
    }
    fn refresh(&mut self, cx: &mut Cx) {
        if self.root {
            cx.load_library(Some((self.sid, LIB)));
            self.load_own(cx);
            // Settings was here: the Anime tab comes or goes, and with it what the rows may show.
            let set = String::from(cx.state.setting("tvAnime"));
            if set != self.anime_set {
                self.anime_set = set;
                self.anime = anime(cx);
                if self.ty == "anime" && !self.anime {
                    self.ty = "all";
                }
                self.ti = self.tab_list().iter().position(|t| *t == Tab::Settings).unwrap_or(0);
                self.at_top = true;
                self.load(cx);
            }
        }
        cx.redraw();
    }
    fn leave(&mut self, cx: &mut Cx) {
        cx.cancel(self.rooms_t);
    }
    fn is_home(&self) -> bool {
        self.root
    }
}

// ---------- Documentaries ----------
pub struct Docs {
    sid: u32,
    rows: Rows,
    at_top: bool,
    hero: Hero,
    lit: Lit,
    loading: bool,
    empty: Option<(String, String)>,
    /// The page didn't come: OK asks again.
    failed: bool,
    cats: Vec<Value>,
    /// (category, title) for each row's See all.
    sources: Vec<(Value, String)>,
}

impl Docs {
    pub fn new(cx: &mut Cx) -> Docs {
        let sid = cx.sid();
        cx.get("/api/docs/home", sid, HOME);
        Docs { sid, rows: Rows::new(0.0, 40.0, display(32.0, 500)), at_top: false, hero: Hero::default(), lit: Lit::default(), loading: true, empty: None, failed: false, cats: Vec::new(), sources: Vec::new() }
    }
    fn row_for(&mut self, cx: &mut Cx, c: &Value, title: &str, items: Option<&[Value]>) -> Row {
        let svt = s(c, "source") == "svt";
        let kind = if svt { Kind::Svt } else { Kind::Tile };
        let f = Fetch::Docs(crate::util::id(c, "id"), svt);
        let tag = CAT_ALL + self.sources.len() as u32;
        self.sources.push((c.clone(), String::from(title)));
        match items {
            Some(items) => {
                let cards = browse::docs_cards(cx, items, true);
                Row::growing(title, kind, cards, f, Some(tag))
            }
            None => Row::lazy(title, kind, f, Some(tag)),
        }
    }
}

pub fn docs_grid(cx: &mut Cx, c: &Value, title: &str) {
    let svt = s(c, "source") == "svt";
    let name = if !title.is_empty() { title } else if !s(c, "name").is_empty() { s(c, "name") } else { s(c, "title") };
    let g = GridScreen::new(cx, name, Source::Docs(crate::util::id(c, "id"), svt), "all", true, !svt);
    cx.push(Box::new(g));
}

impl Screen for Docs {
    /// A menu: the library screensaver may take over when it sits idle (screens/screensaver.rs).
    fn idle_ok(&self) -> bool {
        true
    }
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        let cur = if self.at_top { None } else { self.rows.current().cloned() };
        self.hero.follow(cx, cur.as_ref().or_else(|| self.rows.rows.first().and_then(|r| r.cards.first())), true);
        self.hero.draw(cx);
        self.rows.on = !self.at_top;
        self.rows.draw(cx, rect(0.0, 490.0, 1920.0, 590.0));
        if self.loading {
            ghosts(cx, &[Kind::Tile, Kind::Tile]);
        }
        if let Some((h, p)) = self.empty.clone() {
            cx.tx.draw(&mut cx.g, display(64.0, 700), &h, ui::EDGE, 560.0, ui::paper());
            cx.tx.para(&mut cx.g, body(34.0, 400), &p, ui::EDGE, 660.0, 1100.0, 3, 44.0, ui::dust());
        }
        tabs_bar(cx, t!("Documentaries"), &[t!("Search")], None, &mut self.lit, if self.at_top { Some(0) } else { None });
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if self.rows.tap(hit) {
            self.at_top = false;
            return Tap::Ok;
        }
        if hit.zone != TABS {
            return Tap::Done;
        }
        self.at_top = true;
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        if self.at_top {
            match k.code {
                key::DOWN => {
                    if self.rows.current().is_some() {
                        self.at_top = false;
                    }
                }
                key::ENTER => {
                    let s = super::search::Search::new(cx);
                    cx.push(Box::new(s));
                }
                key::UP | key::LEFT | key::RIGHT => {}
                _ => return false,
            }
            return true;
        }
        match k.code {
            key::UP => {
                if !self.rows.move_v(-1) {
                    self.at_top = true;
                }
            }
            key::DOWN => {
                self.rows.move_v(1);
            }
            key::LEFT => self.rows.side(-1),
            key::RIGHT => self.rows.side(1),
            key::ENTER if self.failed => {
                self.failed = false;
                self.empty = None;
                self.loading = true;
                cx.get("/api/docs/home", self.sid, HOME);
            }
            key::ENTER => {
                if let Some(c) = self.rows.current().cloned() {
                    if !browse::open(cx, &c) {
                        if let Act::Local(tag) = c.act {
                            if (CATEGORY..CAT_ALL).contains(&tag) {
                                if let Some(cat) = self.cats.get((tag - CATEGORY) as usize).cloned() {
                                    docs_grid(cx, &cat, "");
                                }
                            } else if let Some((cat, title)) = self.sources.get((tag - CAT_ALL) as usize).cloned() {
                                docs_grid(cx, &cat, &title);
                            }
                        }
                    }
                }
            }
            _ => return false,
        }
        self.rows.update(cx, self.sid);
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if self.rows.on_page(cx, self.sid, tag, &res) {
            return;
        }
        if tag != HOME {
            return;
        }
        self.loading = false;
        if !res.ok() {
            self.empty = Some((String::from(t!("Couldn’t load documentaries")), alloc::format!("{}. {}", res.error().trim_end_matches('.'), t!("Press OK to try again."))));
            self.failed = true;
            self.at_top = false;
            cx.redraw();
            return;
        }
        let data = res.json;
        let mut rows: Vec<Row> = Vec::new();
        for r in arr(&data, "rows") {
            let row = self.row_for(cx, r, s(r, "title"), Some(arr(r, "items")));
            rows.push(row);
        }
        self.cats = arr(&data, "categories").to_vec();
        let tiles: Vec<Card> = self.cats.iter().enumerate().map(|(n, c)| browse::genre_card(s(c, "name"), n, CATEGORY + n as u32)).collect();
        if !tiles.is_empty() {
            let at = rows.len().min(1);
            rows.insert(at, Row::new(t!("Browse documentaries"), Kind::Genre(0), tiles));
        }
        for c in arr(&data, "more") {
            let row = self.row_for(cx, c, s(c, "title"), None);
            rows.push(row);
        }
        if rows.is_empty() {
            self.empty = Some((String::from(t!("Nothing here yet.")), String::new()));
            self.at_top = true;
        }
        self.rows.set(rows);
        self.rows.update(cx, self.sid);
    }
    fn refresh(&mut self, cx: &mut Cx) {
        cx.redraw();
    }
}
