//! Discover and Documentaries: the focused title fills the top half (backdrop, title, facts, description),
//! rows that keep loading as you move along them scroll underneath.
use super::browse::{self, Act, Card, Fetch, Kind, Row, Rows};
use super::grid::{GridScreen, Source};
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

/// + the mood's place in the row: its titles, for the hero.
const VIBE_HERO: u32 = 900;
const SEE_ROW: u32 = 1000;
const GENRE_TILE: u32 = 2000;
const GENRE_ALL: u32 = 3000;
const CATEGORY: u32 = 4000;
const CAT_ALL: u32 = 5000;
const VIBE_TILE: u32 = 6000;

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
            ui::backdrop_shaded(cx, url, art, a, seen, across, &[(0.0, 0.0), (0.34 / 0.74, 0.0), (1.0, 1.0)])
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

/// The bar over a hero: the screen's name, then pill tabs on the right.
#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Search,
    Live,
    Type(usize),
    Docs,
    Switch,
}

fn tabs_bar(cx: &mut Cx, name: &str, tabs: &[&str], active: Option<usize>, lit: &mut Lit, focus: Option<usize>) {
    // Dark enough behind the tabs to read them over a face or a bright sky.
    cx.g.vgrad(rect(0.0, 0.0, 1920.0, 200.0), &[(0.0, ui::velvet().alpha(0.9)), (0.62, ui::velvet().alpha(0.74)), (1.0, ui::velvet().alpha(0.0))]);
    ui::brand(cx, name, 64.0);
    let pf = body(26.0, 700);
    let ws: Vec<f32> = tabs.iter().map(|l| ui::pill_w(cx, l, pf, 24.0, 0.0)).collect();
    let total: f32 = ws.iter().sum::<f32>() + 8.0 * (tabs.len() as f32 - 1.0) + if tabs.len() > 1 { 12.0 } else { 0.0 };
    let mut x = 1920.0 - ui::EDGE - total;
    match focus {
        Some(i) => lit.focus(ui::hash(tabs[i])),
        None => lit.none(),
    }
    lit.step(cx);
    for (n, l) in tabs.iter().enumerate() {
        let r = rect(x, 65.0, ws[n], 56.0);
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

pub struct Discover {
    sid: u32,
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
        d
    }
    fn tab_list(&self) -> Vec<Tab> {
        let mut v = alloc::vec![Tab::Search];
        if self.root && self.live {
            v.push(Tab::Live);
        }
        for n in 0..3 {
            v.push(Tab::Type(n));
        }
        v.push(Tab::Docs);
        if self.root {
            v.push(Tab::Switch);
        }
        v
    }
    fn type_tab(&self) -> usize {
        let n = types().iter().position(|x| x.0 == self.ty).unwrap_or(0);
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
        let mut cards: Vec<Card> = crate::logic::play_now_resumes(&st.pending, &st.library, &st.progress, &st.continue_hidden).iter().map(browse::play_now_card).collect();
        cards.extend(data.cont.iter().filter_map(|f| browse::continue_card(cx, f, data.up_next.contains(s(f, "id")))));
        if cards.is_empty() {
            None
        } else {
            let mut row = Row::new(t!("Continue watching"), Kind::Wide, cards);
            row.note = String::from(t!("Hold OK for more"));
            Some(row)
        }
    }
    /// Back from the player: the Continue watching row catches up, the rest stays where it was.
    fn update_cont(&mut self, cx: &mut Cx) {
        let title = String::from(t!("Continue watching"));
        let at = self.rows.rows.iter().position(|r| r.title == title);
        match (self.cont_row(cx), at) {
            (Some(mut row), Some(i)) => {
                row.index = self.rows.rows[i].index.min(row.cards.len().saturating_sub(1));
                row.tag = self.rows.rows[i].tag;
                self.rows.rows[i] = row;
            }
            (Some(row), None) => {
                self.rows.insert(0, row);
            }
            (None, Some(i)) => {
                self.rows.rows.remove(i);
                if self.rows.r > i || self.rows.r >= self.rows.rows.len() {
                    self.rows.r = self.rows.r.saturating_sub(1);
                }
            }
            (None, None) => {}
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
        let cont = String::from(t!("Continue watching"));
        let first = self.rows.rows.first().is_some_and(|r| r.title == cont) as usize;
        (first + 1).min(self.rows.rows.len())
    }
    fn genres(&self, cx: &Cx) -> Vec<Value> {
        cx.state
            .genres
            .iter()
            .filter(|g| match self.ty {
                "movie" => crate::util::i(g, "movie").unwrap_or(0) != 0,
                "tv" => crate::util::i(g, "tv").unwrap_or(0) != 0,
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
                (String::from(t!("Discover is unavailable")), String::from(err))
            } else {
                (String::from(t!("Nothing to discover right now")), String::from(t!("Check that TMDB is configured on the Lilin server.")))
            });
            self.at_top = true;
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
        self.vibes.retain(|v| ty == "all" || arr(v, "types").is_empty() || arr(v, "types").iter().any(|x| x.as_str() == Some(ty)));
        if self.vibes.len() >= 3 {
            let tiles: Vec<Card> = self.vibes.iter().enumerate().map(|(n, v)| browse::vibe_card(v, n, VIBE_TILE + n as u32)).collect();
            rows.insert(rows.len().min(1), Row::new(t!("Moods"), Kind::Genre(0), tiles));
        }
        if let Some(row) = self.cont_row(cx) {
            rows.insert(0, row);
        }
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
        let ts = types();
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
        let Some(t) = arr(&res.json, "results").iter().find(|t| (ty == "all" || s(t, "type") == ty) && !s(t, "backdrop").is_empty()) else { return };
        let key = alloc::format!("vibe:{}", s(&res.json, "id"));
        for c in self.rows.rows.iter_mut().flat_map(|r| r.cards.iter_mut()).filter(|c| c.key == key) {
            c.hero = Some(t.clone());
            c.back = String::from(s(t, "backdrop"));
        }
        cx.redraw();
    }
    fn local(&mut self, cx: &mut Cx, tag: u32) {
        let gs = self.genres(cx);
        if (SEE_ROW..GENRE_TILE).contains(&tag) {
            if let Some((title, k)) = self.data.get((tag - SEE_ROW) as usize).cloned() {
                let g = GridScreen::new(cx, &title, Source::List(k), "all", false, false);
                cx.push(Box::new(g));
            }
        } else if tag >= VIBE_TILE {
            if let Some(v) = self.vibes.get((tag - VIBE_TILE) as usize).cloned() {
                let types = arr(&v, "types");
                let both = types.len() != 1;
                let ty = if both { self.ty } else if types[0].as_str() == Some("tv") { "tv" } else { "movie" };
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
    let ty = if both { ty } else if m.is_some() { "movie" } else { "tv" };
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
            ui::loading(cx, 960.0, 640.0, t!("Loading Discover…"));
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
                    Tab::Switch => {
                        let list = super::profiles::load();
                        let p = super::profiles::Picker::switching(cx, list);
                        cx.push(Box::new(p));
                    }
                    Tab::Type(n) => {
                        let ty = types()[n].0;
                        if ty != self.ty {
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
            if !self.loading {
                self.update_cont(cx);
            }
            return;
        }
        if self.waiting == 0 {
            self.built(cx);
        }
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        match tag {
            BUILD_T if self.loading => self.built(cx),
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
        }
        cx.redraw();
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
    cats: Vec<Value>,
    /// (category, title) for each row's See all.
    sources: Vec<(Value, String)>,
}

impl Docs {
    pub fn new(cx: &mut Cx) -> Docs {
        let sid = cx.sid();
        cx.get("/api/docs/home", sid, HOME);
        Docs { sid, rows: Rows::new(0.0, 40.0, display(32.0, 500)), at_top: false, hero: Hero::default(), lit: Lit::default(), loading: true, empty: None, cats: Vec::new(), sources: Vec::new() }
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
            ui::loading(cx, 960.0, 640.0, t!("Loading documentaries…"));
        }
        if let Some((h, p)) = self.empty.clone() {
            cx.tx.draw(&mut cx.g, display(64.0, 700), &h, ui::EDGE, 560.0, ui::paper());
            cx.tx.para(&mut cx.g, body(34.0, 400), &p, ui::EDGE, 660.0, 1100.0, 3, 44.0, ui::dust());
        }
        tabs_bar(cx, t!("Documentaries"), &[t!("Search")], None, &mut self.lit, if self.at_top { Some(0) } else { None });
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
            self.empty = Some((String::from(t!("Couldn’t load documentaries")), res.error()));
            self.at_top = true;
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
