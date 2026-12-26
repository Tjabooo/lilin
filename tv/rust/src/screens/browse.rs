//! Cards, rows of cards and grids: what Home, Discover, Documentaries, See all and Search are made of.
//! Rows grow while you move along them (a page at a time, up to ROW_MAX), load their first page only when
//! they come near the screen, and draw only the cards that are on it.
use crate::pointer::{self, Hit};
use crate::gfx::{rect, Rect, Rgba};
use crate::logic::{self, Pending};
use crate::text::{body, display, Font};
use crate::ui::{self, Ease, Lit};
use crate::util::{arr, f, i, id, s, year};
use crate::{t, Cx, Res};
use alloc::collections::BTreeSet;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::Value;

pub const ROW_MAX: usize = 60;
pub const GRID_MAX: usize = 300;
/// A wide picture in TMDB's size for a Kind::Wide card (448 px across): w780 is 2.4 times the pixels to decode and hold.
fn wide_art(url: &str) -> String {
    if url.contains("/w780/") { ui::tmdb_size(url, "w500") } else { String::from(url) }
}
pub const CARD_GAP: f32 = 32.0;
pub const ROW_WIDTH: f32 = 1920.0 - 2.0 * ui::EDGE;

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Wide,
    Poster,
    Tile,
    Genre(u8),
    Svt,
}
impl Kind {
    pub fn size(&self) -> (f32, f32) {
        match self {
            Kind::Wide => (448.0, 252.0),
            Kind::Poster => (236.0, 354.0),
            Kind::Tile => (196.0, 294.0),
            Kind::Genre(_) => (320.0, 180.0),
            Kind::Svt => (400.0, 225.0),
        }
    }
    fn fonts(&self) -> (Font, Font, f32) {
        match self {
            Kind::Tile => (body(25.0, 500), body(21.0, 400), 12.0),
            Kind::Svt => (body(26.0, 500), body(22.0, 400), 12.0),
            _ => (body(28.0, 500), body(24.0, 400), 14.0),
        }
    }
    /// Height of the whole card: art plus its name and the line under it.
    pub fn height(&self) -> f32 {
        let (_, h) = self.size();
        if matches!(self, Kind::Genre(_)) {
            return h;
        }
        let (nf, sf, gap) = self.fonts();
        h + gap + nf.line() + sf.line()
    }
}

#[derive(Clone)]
pub enum Act {
    /// A TMDB film or show: its page (download or play).
    Title(Value),
    Show(String),
    Film(String),
    Resume(String, f64),
    Pending(String),
    /// Continue watching a Play now video still downloading: (pending key, season, episode) through Play.
    PlayNow(String, i64, i64),
    Svt(Value),
    /// Handled by the screen that owns the card (genre tiles, categories, See all).
    Local(u32),
    Nothing,
}

#[derive(Clone)]
pub struct Card {
    pub key: String,
    pub kind: Kind,
    pub title: String,
    pub sub: String,
    /// The end of the line under the name, always shown in full (the time left): `sub` is shortened to make room.
    pub tail: String,
    pub img: String,
    /// Drawn over img once it has loaded (Continue watching's sharp frame where you stopped); img stays if it fails.
    pub frame: String,
    /// A wide picture for the screen's backdrop while this card has focus.
    pub back: String,
    pub badge: bool,
    pub svt: bool,
    pub see_all: bool,
    /// Some(progress) shows a bar; Some(None) = progress unknown.
    pub bar: Option<Option<f32>>,
    pub pct: String,
    pub act: Act,
    /// The title behind the card, for a hero to show.
    pub hero: Option<Value>,
    /// vibes: a mood tile's own two colours (else the genre colours).
    pub tint: Option<(u32, u32)>,
    /// An episode you've finished (any device): a tick on the picture, which steps back a little.
    pub watched: bool,
}
impl Card {
    pub fn new(key: String, kind: Kind, title: String, act: Act) -> Card {
        Card { key, kind, title, sub: String::new(), tail: String::new(), img: String::new(), frame: String::new(), back: String::new(), badge: false, svt: false, see_all: false, bar: None, pct: String::new(), act, hero: None, tint: None, watched: false }
    }
    pub fn hash(&self) -> u64 {
        ui::hash(&self.key)
    }
}

pub fn type_word(tv: bool) -> &'static str {
    if tv {
        t!("Series")
    } else {
        t!("Film")
    }
}
pub fn title_sub(year: &str, tv: bool) -> String {
    crate::util::join(&[year, type_word(tv)], " · ")
}

/// What this person owns, for a TMDB title: Some(film id) / Some(show id).
pub enum Mine {
    Film(String),
    Show(String),
}
pub fn library_entry(cx: &mut Cx, ty: &str, tmdb: &str) -> Option<Mine> {
    let st = &mut cx.state;
    if ty == "movie" {
        let n = *st.owned().films.get(tmdb)?;
        Some(Mine::Film(String::from(s(&st.library[n], "id"))))
    } else {
        let n = *st.owned().shows.get(tmdb)?;
        Some(Mine::Show(String::from(s(&st.shows[n], "id"))))
    }
}
pub fn pending_for(cx: &Cx, ty: &str, tmdb: &str) -> Option<Pending> {
    let key = if ty == "tv" { alloc::format!("tv:tv-{}", tmdb) } else { alloc::format!("movie:{}", tmdb) };
    cx.state.pending.iter().find(|p| p.key == key).cloned()
}
pub fn pending_for_path(cx: &Cx, path: &str) -> Option<Pending> {
    cx.state.pending.iter().find(|p| p.items.iter().any(|d| s(d, "svtPath") == path)).cloned()
}
pub fn pending_named(cx: &Cx, name: &str) -> Option<Pending> {
    let k = crate::util::search_key(name);
    cx.state.pending.iter().find(|p| crate::util::search_key(&p.title) == k).cloned()
}
pub fn pending_percent(p: &Pending) -> String {
    match p.progress {
        Some(x) if x < 1.0 => alloc::format!("{} %", libm::floor(x * 100.0) as i64),
        _ => String::new(),
    }
}
pub fn pending_text(p: &Pending) -> String {
    crate::util::join(&[&pending_percent(p), &p.word], " · ")
}

// ---------- cards from data ----------
const MONTHS_EN: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_SV: [&str; 12] = ["jan.", "feb.", "mars", "apr.", "maj", "juni", "juli", "aug.", "sep.", "okt.", "nov.", "dec."];
/// "2027-03-18" as "18 Mar 2027", in the app's language. Anything else: empty.
pub fn day_text(date: &str) -> String {
    let month = date.get(5..7).and_then(|m| m.parse::<usize>().ok()).filter(|m| (1..=12).contains(m));
    let day = date.get(8..10).and_then(|d| d.parse::<u32>().ok());
    let (Some(m), Some(d), Some(y)) = (month, day, date.get(..4)) else { return String::new() };
    let sv = crate::i18n::tr("Play") != "Play";
    alloc::format!("{} {} {}", d, if sv { MONTHS_SV[m - 1] } else { MONTHS_EN[m - 1] }, y)
}
/// When a film that isn't out can be expected, from the title page's `release` (src/watchlist.js filmOut). The same
/// words as the website's comingSoonText.
pub fn out_when(rel: &Value, today: &str) -> String {
    let (date, cinema) = (s(rel, "date"), s(rel, "cinema"));
    let (on, there, expect) = (day_text(date), day_text(cinema), day_text(s(rel, "expect")));
    match s(rel, "kind") {
        "digital" if !on.is_empty() && date > today => t!("Out to stream {0}", on),
        "disc" if !on.is_empty() && date > today => t!("Out on disc {0}", on),
        _ if !there.is_empty() && cinema > today => t!("In cinemas {0}", there),
        _ if !there.is_empty() && !expect.is_empty() => t!("In cinemas now · streaming expected around {0}", expect),
        _ => String::from(t!("Not out to stream or buy yet.")),
    }
}
/// comingsoon: what comes out when ("In cinemas · 21 Nov"), from a Discover title's `soon` (public/tv/tv.js soonSub).
pub fn soon_sub(soon: &Value) -> String {
    let date = s(soon, "date");
    let sv = crate::i18n::tr("Play") != "Play";
    let month = date.get(5..7).and_then(|m| m.parse::<usize>().ok()).filter(|m| (1..=12).contains(m));
    let day = date.get(8..10).and_then(|d| d.parse::<u32>().ok());
    let when = match (month, day) {
        (Some(m), Some(d)) => alloc::format!("{} {}", d, if sv { MONTHS_SV[m - 1] } else { MONTHS_EN[m - 1] }),
        _ => String::from(date),
    };
    let kind = match s(soon, "kind") {
        "cinema" => String::from(t!("In cinemas")),
        "digital" => String::from(t!("Streaming")),
        "disc" => String::from(t!("On disc")),
        "premiere" => String::from(t!("New series")),
        "season" => t!("Season {0}", id(soon, "season")),
        _ => String::new(),
    };
    crate::util::join(&[&kind, &when], " · ")
}
pub fn title_card(cx: &mut Cx, t: &Value) -> Card {
    let ty = s(t, "type");
    let tv = ty == "tv";
    let tid = id(t, "id");
    let mut c = Card::new(alloc::format!("{}:{}", ty, tid), Kind::Tile, String::from(s(t, "title")), Act::Title(t.clone()));
    c.sub = match t.get("soon") {
        Some(x) if !s(x, "date").is_empty() => soon_sub(x),
        _ => title_sub(&year(t), tv),
    };
    c.img = String::from(s(t, "poster"));
    c.back = String::from(s(t, "backdrop"));
    c.badge = library_entry(cx, ty, &tid).is_some();
    c.bar = pending_for(cx, ty, &tid).map(|p| p.progress.map(|x| x as f32));
    c.hero = Some(t.clone());
    c
}
pub fn show_card(cx: &Cx, sh: &Value, kind: Kind) -> Card {
    let tm = id(sh, "tmdbId");
    let key = if !tm.is_empty() { alloc::format!("tv:{}", tm) } else { String::from(s(sh, "id")) };
    let mut c = Card::new(key, kind, String::from(s(sh, "title")), Act::Show(String::from(s(sh, "id"))));
    c.img = String::from(s(sh, "poster"));
    c.back = String::from(s(sh, "backdrop"));
    if kind == Kind::Tile {
        c.badge = true;
        c.sub = title_sub(&year(sh), true);
    }
    let _ = cx;
    c
}
pub fn film_card(f: &Value, kind: Kind) -> Card {
    let tm = id(f, "tmdbId");
    let key = if !tm.is_empty() && tm != "0" { alloc::format!("movie:{}", tm) } else { String::from(s(f, "id")) };
    let name = if !s(f, "filmTitle").is_empty() { s(f, "filmTitle") } else { s(f, "title") };
    let mut c = Card::new(key, kind, String::from(name), Act::Film(String::from(s(f, "id"))));
    c.img = String::from(if !s(f, "poster").is_empty() { s(f, "poster") } else { s(f, "backdrop") });
    c.back = String::from(s(f, "backdrop"));
    c.sub = year(f);
    c.badge = kind == Kind::Tile;
    c
}
pub fn pending_card(p: &Pending) -> Card {
    let mut c = Card::new(p.key.clone(), Kind::Poster, p.title.clone(), Act::Pending(p.key.clone()));
    c.img = if !p.poster.is_empty() { p.poster.clone() } else { p.backdrop.clone() };
    c.back = p.backdrop.clone();
    c.sub = p.word.clone();
    c.pct = pending_percent(p);
    c.bar = Some(p.progress.map(|x| x as f32));
    c
}
pub fn update_pending_card(c: &mut Card, p: &Pending) {
    c.sub = p.word.clone();
    c.pct = pending_percent(p);
    c.bar = Some(p.progress.map(|x| x as f32));
}
/// up_next: the episode after one you finished (it starts from the beginning, no bar).
pub fn continue_card(cx: &Cx, f: &Value, up_next: bool) -> Option<Card> {
    let p = cx.state.progress.get(logic::progress_ref(f));
    if p.is_none() && !up_next {
        return None;
    }
    let time = if up_next { 0.0 } else { p.and_then(|p| crate::util::f(p, "time")).unwrap_or(0.0) };
    let dur = if up_next { 1.0 } else { p.and_then(|p| crate::util::f(p, "duration")).unwrap_or(1.0) };
    let show = cx.state.show(s(f, "show"));
    let img = if crate::util::has(f, "season") {
        let still = s(f, "still");
        if !still.is_empty() {
            ui::tmdb_size(still, "w780")
        } else {
            String::from(show.map(|x| s(x, "backdrop")).unwrap_or(""))
        }
    } else if !s(f, "backdrop").is_empty() {
        String::from(s(f, "backdrop"))
    } else {
        String::from(s(f, "poster"))
    };
    let title = match show {
        Some(sh) => String::from(s(sh, "title")),
        None => String::from(if !s(f, "filmTitle").is_empty() { s(f, "filmTitle") } else { s(f, "title") }),
    };
    let mut c = Card::new(String::from(s(f, "id")), Kind::Wide, title, Act::Resume(String::from(s(f, "id")), time));
    c.back = match show {
        Some(sh) if !s(sh, "backdrop").is_empty() => String::from(s(sh, "backdrop")),
        _ => img.clone(),
    };
    c.img = wide_art(&img);
    let left = match p {
        Some(p) if !up_next => logic::minutes_left(p),
        _ => String::from(t!("Up next")),
    };
    c.sub = crate::util::join(&[&logic::episode_label(f), s(f, "episodeName")], " · ");
    c.tail = left;
    // On Discover (the first screen) the hero shows what this card is.
    let over = if !s(f, "overview").is_empty() { s(f, "overview") } else { show.map(|x| s(x, "overview")).unwrap_or("") };
    let ty = if crate::util::has(f, "season") { "tv" } else { "movie" };
    c.hero = Some(serde_json::json!({ "title": c.title, "overview": over, "type": ty, "year": show.map(|x| x.get("year").cloned().unwrap_or(Value::Null)).unwrap_or_else(|| f.get("year").cloned().unwrap_or(Value::Null)) }));
    if !up_next {
        c.bar = Some(Some((time / dur).min(1.0) as f32));
        if time > 30.0 {
            let at = (libm::floor(time / 10.0) * 10.0) as i64;
            c.frame = alloc::format!("{}/api/media/lib/{}/still?t={}", cx.server, crate::util::enc(s(f, "id")), at);
        }
    }
    Some(c)
}
/// Continue watching for a Play now video that hasn't reached the library yet (logic::play_now_resumes).
pub fn play_now_card(r: &crate::logic::PlayNowResume) -> Card {
    let p = &r.pending;
    let mut c = Card::new(alloc::format!("playnow:{}", p.key), Kind::Wide, p.title.clone(), Act::PlayNow(p.key.clone(), r.season, r.episode));
    c.img = if !p.backdrop.is_empty() { p.backdrop.clone() } else { p.poster.clone() };
    c.back = c.img.clone();
    c.img = wide_art(&c.img);
    let ep = if p.tv && r.season > 0 { t!("S{0} E{1}", logic::pad2(r.season), logic::pad2(r.episode)) } else { String::new() };
    c.sub = ep;
    c.tail = logic::minutes_left(&r.progress);
    let time = crate::util::f(&r.progress, "time").unwrap_or(0.0);
    let dur = crate::util::f(&r.progress, "duration").unwrap_or(1.0).max(1.0);
    c.bar = Some(Some((time / dur).min(1.0) as f32));
    c.hero = Some(serde_json::json!({ "title": c.title, "overview": "", "type": if p.tv { "tv" } else { "movie" }, "year": p.year.parse::<i64>().ok() }));
    c
}
pub fn svt_owned(cx: &mut Cx, title: &str) -> bool {
    let k = crate::util::search_key(title);
    let st = &mut cx.state;
    let ids: Vec<String> = st.owned().show_ids.keys().cloned().collect();
    st.shows.iter().any(|sh| ids.iter().any(|x| x == s(sh, "id")) && crate::util::search_key(s(sh, "title")) == k)
        || st.library.iter().any(|f| {
            !crate::util::has(f, "season") && crate::util::search_key(if !s(f, "filmTitle").is_empty() { s(f, "filmTitle") } else { s(f, "title") }) == k
        })
}
pub fn svt_card(cx: &mut Cx, t: &Value, tile: bool) -> Card {
    let path = s(t, "path");
    let mut c = Card::new(alloc::format!("svt:{}", path), if tile { Kind::Tile } else { Kind::Svt }, String::from(s(t, "title")), Act::Svt(t.clone()));
    let (a, b) = if tile { ("poster", "wide") } else { ("wide", "poster") };
    c.img = String::from(if !s(t, a).is_empty() { s(t, a) } else { s(t, b) });
    c.back = String::from(if !s(t, "backdrop").is_empty() { s(t, "backdrop") } else { s(t, "wide") });
    c.svt = true;
    c.badge = svt_owned(cx, s(t, "title"));
    let p = pending_for_path(cx, path).or_else(|| pending_named(cx, s(t, "title")));
    c.bar = p.map(|p| p.progress.map(|x| x as f32));
    c.sub = title_sub(&year(t), s(t, "kind") == "series");
    c.hero = Some(t.clone());
    c
}
pub fn see_all_card(kind: Kind, tag: u32) -> Card {
    let mut c = Card::new(String::from("~see-all"), kind, String::from(t!("See all")), Act::Local(tag));
    c.see_all = true;
    c
}
/// "#7A3B1E" -> 0x7A3B1E
fn css_hex(c: &str) -> Option<u32> {
    let h = c.trim().strip_prefix('#')?;
    if h.len() != 6 {
        return None;
    }
    u32::from_str_radix(h, 16).ok()
}
/// vibes: a mood ("Slow-burn rainy day thriller") as a tile in its own colours.
pub fn vibe_card(v: &Value, n: usize, tag: u32) -> Card {
    let mut c = Card::new(alloc::format!("vibe:{}", s(v, "id")), Kind::Genre((n % 6) as u8), String::from(s(v, "name")), Act::Local(tag));
    let cols = arr(v, "colors");
    if let (Some(a), Some(b)) = (cols.first().and_then(|x| x.as_str()).and_then(css_hex), cols.get(1).and_then(|x| x.as_str()).and_then(css_hex)) {
        c.tint = Some((a, b));
    }
    c
}
/// One line, among the moods: grey, it has no mood of its own.
pub fn line_card(tag: u32) -> Card {
    let mut c = Card::new(String::from("line"), Kind::Genre(0), String::from(t!("One line")), Act::Local(tag));
    c.tint = Some((0x8A8090, 0x4A4450));
    c.hero = Some(serde_json::json!({ "title": t!("One line"), "overview": t!("One sentence from a film you haven’t seen. No title, no poster.") }));
    c
}
pub fn genre_card(name: &str, n: usize, tag: u32) -> Card {
    Card::new(alloc::format!("genre:{}", name), Kind::Genre((n % 6) as u8), String::from(name), Act::Local(tag))
}

// ---------- drawing a card ----------
/// How far in a card's top-left and bottom-right corners are cut.
pub const CUT: f32 = 26.0;
/// How bright a picture is without the focus.
const REST: f32 = 0.78;
/// From the bottom of a card to the wave under its row.
pub const WAVE_Y: f32 = 26.0;
const GENRE_FROM: [u32; 6] = [0x7A3B1E, 0x6A2741, 0x7A5A1C, 0x4B2C5F, 0x7A2A2A, 0x3E3A5A];

pub fn draw_card(cx: &mut Cx, c: &Card, x: f32, y: f32, lit: f32) {
    let (w, h) = c.kind.size();
    let r = rect(x, y, w, h);
    let k = CUT;
    if let Kind::Genre(n) = c.kind {
        // Its own colour, held back until it has the focus.
        let own = crate::gfx::hex(c.tint.map(|t| t.0).unwrap_or(GENRE_FROM[n as usize % 6]));
        let (rest, on) = if crate::theme::is_light() { (0.14, 0.26) } else { (0.26, 0.5) };
        cx.g.cut(r, k, ui::deep().mix(own, rest + (on - rest) * lit));
        cx.g.cut_ring(r, k, 2.0 + lit, ui::edge(0.16 + 0.74 * lit));
        // Long mood names ("Slow-burn rainy day thriller") step down to three smaller lines, not an ellipsis.
        let weight = if lit > 0.5 { 700 } else { 500 };
        let mut f = display(34.0, weight);
        let mut lines = cx.tx.wrap(f, &c.title, r.w - 52.0, 2);
        if lines.last().map(|l| l.ends_with('…')).unwrap_or(false) {
            f = display(29.0, weight);
            lines = cx.tx.wrap(f, &c.title, r.w - 52.0, 3);
        }
        let lh = f.size * 1.08;
        let mut ly = r.b() - 22.0 - lines.len() as f32 * lh - (f.line() - lh) / 2.0;
        for l in &lines {
            cx.tx.draw(&mut cx.g, f, l, r.x + 26.0, ly, ui::dust().mix(ui::paper(), 0.45 + 0.55 * lit));
            ly += lh;
        }
        return;
    }
    if c.see_all {
        cx.g.cut(r, k, ui::deep().mix(ui::curtain(), 0.4 + 0.6 * lit));
        cx.g.cut_ring(r, k, 2.0 + lit, ui::edge(0.2 + 0.7 * lit));
        let f = body(28.0, if lit > 0.5 { 700 } else { 500 });
        let lh = f.line();
        cx.tx.draw_center(&mut cx.g, f, &c.title, r.x + r.w / 2.0, r.y + (r.h - lh) / 2.0, ui::dust().mix(ui::paper(), lit));
        return;
    }
    // Pictures without the focus step back into the room.
    let full = REST + (1.0 - REST) * lit;
    // The frame where you stopped takes over from the picture under it as it fades in. Once it's all there that one is left
    // alone: it isn't painted (it shone through a card without the focus) and its memory can go.
    let framed = if c.frame.is_empty() || !cx.g.visible(&r) { 0.0 } else { cx.picture(&c.frame).map(|p| p.fade).unwrap_or(0.0) };
    let under = full * (1.0 - framed) / (1.0 - full * framed).max(0.001); // together they stay as bright as one picture
    let mut shown = framed < 1.0 && ui::picture(cx, &c.img, r, k, Some(ui::deep().mix(ui::curtain(), 1.0)), under);
    if !c.frame.is_empty() {
        shown |= ui::picture(cx, &c.frame, r, k, None, full);
    }
    if !shown {
        // No picture (yet): the title, quietly, so the card is never just a blank box.
        let f = display(26.0, 500);
        let lines = cx.tx.wrap(f, &c.title, r.w - 36.0, 3);
        let mut ly = r.y + r.h / 2.0 - lines.len() as f32 * 17.0;
        for l in &lines {
            cx.tx.draw_center(&mut cx.g, f, l, r.x + r.w / 2.0, ly, ui::dust().alpha(0.55));
            ly += 34.0;
        }
    }
    if c.watched {
        cx.g.cut(r, k, ui::deep().alpha(0.42));
        ui::tick_badge(cx, r.r() - 14.0 - 42.0, r.y + 14.0, 42.0);
    }
    if c.svt {
        let f = body(18.0, 600);
        let tw = cx.tx.width(f, "SVT Play");
        let b = rect(r.r() - 12.0 - tw - 22.0, r.y + 12.0, tw + 22.0, 34.0);
        ui::label_box(cx, b, ui::deep());
        cx.tx.draw(&mut cx.g, f, "SVT Play", b.x + 11.0, b.y + (34.0 - f.line()) / 2.0, ui::paper());
    }
    if c.badge {
        let f = body(18.0, 600);
        let label = t!("In library");
        let tw = cx.tx.width(f, label);
        let b = rect(r.x + 12.0, r.b() - 12.0 - 34.0 - if c.bar.is_some() { 14.0 } else { 0.0 }, tw + 22.0, 34.0);
        ui::label_box(cx, b, ui::deep());
        cx.tx.draw(&mut cx.g, f, label, b.x + 11.0, b.y + (34.0 - f.line()) / 2.0, ui::paper());
    }
    if !c.pct.is_empty() {
        let f = body(22.0, 600);
        let tw = cx.tx.width(f, &c.pct);
        let b = rect(r.x + 14.0, r.b() - 24.0 - 36.0, tw + 22.0, 36.0);
        ui::label_box(cx, b, ui::deep());
        cx.tx.draw(&mut cx.g, f, &c.pct, b.x + 11.0, b.y + (36.0 - f.line()) / 2.0, ui::paper());
    }
    if let Some(p) = c.bar {
        // Along the picture's foot, up to the cut corner.
        ui::bar(cx, rect(r.x, r.b() - 7.0, r.w - k, 7.0), p, ui::deep().mix(ui::paper(), 0.24));
    }
    cx.g.cut_ring(r, k, 2.0 + lit, ui::edge(0.16 + 0.8 * lit));
    let (nf, sf, gap) = c.kind.fonts();
    let ty = r.b() + gap;
    let nf = Font { weight: if lit > 0.5 { 700 } else { nf.weight }, ..nf };
    cx.tx.draw_fit(&mut cx.g, nf, &c.title, x, ty, w, ui::dust().mix(ui::paper(), 0.35 + 0.65 * lit));
    let sy = ty + nf.line();
    if c.tail.is_empty() {
        cx.tx.draw_fit(&mut cx.g, sf, &c.sub, x, sy, w, ui::dust());
    } else {
        let tail = if c.sub.is_empty() { c.tail.clone() } else { alloc::format!(" · {}", c.tail) };
        let room = w - cx.tx.width(sf, &tail);
        let sw = if c.sub.is_empty() { 0.0 } else { cx.tx.draw_fit(&mut cx.g, sf, &c.sub, x, sy, room, ui::dust()) };
        cx.tx.draw(&mut cx.g, sf, &tail, x + sw, sy, ui::dust());
    }
}

// ---------- rows ----------
#[derive(Clone)]
pub enum Fetch {
    List(String),
    /// TMDB genre (film genre, show genre) for a type ("all", "movie", "tv").
    Genre(Option<i64>, Option<i64>, &'static str),
    Docs(String, bool),
}
impl Fetch {
    pub fn url(&self, page: u32) -> String {
        match self {
            Fetch::List(k) => alloc::format!("/api/discover/list?key={}&page={}", crate::util::enc(k), page),
            Fetch::Genre(m, tv, ty) => genre_url(*m, *tv, ty, "popular", page),
            Fetch::Docs(c, _) => docs_url(c, "all", "popular", page),
        }
    }
    pub fn parse(&self, cx: &mut Cx, d: &Value, page: u32) -> (Vec<Card>, bool) {
        let last = i(d, "page").unwrap_or(page as i64) >= i(d, "totalPages").unwrap_or(1);
        let cards = match self {
            Fetch::Docs(_, _) => docs_cards(cx, arr(d, "results"), true),
            _ => arr(d, "results").iter().map(|t| title_card(cx, t)).collect(),
        };
        (cards, last)
    }
}
pub fn genre_url(movie: Option<i64>, tv: Option<i64>, ty: &str, sort: &str, page: u32) -> String {
    let mut u = alloc::format!("/api/discover/genre?type={}", ty);
    if let (Some(m), true) = (movie, ty != "tv") {
        if m != 0 {
            u.push_str(&alloc::format!("&movie={}", m));
        }
    }
    if let (Some(t), true) = (tv, ty != "movie") {
        if t != 0 {
            u.push_str(&alloc::format!("&tv={}", t));
        }
    }
    u.push_str(&alloc::format!("&sort={}&page={}", sort, page));
    u
}
pub fn docs_url(id: &str, ty: &str, sort: &str, page: u32) -> String {
    alloc::format!("/api/docs/category?id={}&type={}&sort={}&page={}", crate::util::enc(id), ty, sort, page)
}
pub fn docs_cards(cx: &mut Cx, items: &[Value], wide: bool) -> Vec<Card> {
    items.iter().map(|t| if s(t, "type") == "svt" { svt_card(cx, t, !wide) } else { title_card(cx, t) }).collect()
}

pub struct Row {
    pub title: String,
    /// Said beside the title while the row has the focus.
    pub note: String,
    pub kind: Kind,
    pub cards: Vec<Card>,
    pub index: usize,
    pub scroll: Ease,
    pub fetch: Option<Fetch>,
    pub page: u32,
    pub busy: bool,
    pub done: bool,
    pub lazy: bool,
    pub skip: bool,
    pub see_all: Option<u32>,
    seen: BTreeSet<String>,
    pub tag: u32,
}
impl Row {
    pub fn new(title: &str, kind: Kind, cards: Vec<Card>) -> Row {
        let mut r = Row {
            title: String::from(title),
            note: String::new(),
            kind,
            cards: Vec::new(),
            index: 0,
            scroll: Ease::at(0.0),
            fetch: None,
            page: 1,
            busy: false,
            done: true,
            lazy: false,
            skip: false,
            see_all: None,
            seen: BTreeSet::new(),
            tag: 0,
        };
        r.add(cards);
        r
    }
    /// A row that grows as you move along it.
    pub fn growing(title: &str, kind: Kind, cards: Vec<Card>, fetch: Fetch, see_all: Option<u32>) -> Row {
        let mut r = Row::new(title, kind, Vec::new());
        r.fetch = Some(fetch);
        r.done = false;
        r.see_all = see_all;
        r.add_end();
        r.add(cards);
        r
    }
    /// A row that loads its first page when it comes near the screen.
    pub fn lazy(title: &str, kind: Kind, fetch: Fetch, see_all: Option<u32>) -> Row {
        let mut r = Row::new(title, kind, Vec::new());
        r.fetch = Some(fetch);
        r.done = false;
        r.lazy = true;
        r.page = 0;
        r.see_all = see_all;
        r
    }
    fn add_end(&mut self) {
        if let Some(tag) = self.see_all {
            if !self.cards.iter().any(|c| c.see_all) {
                let k = if matches!(self.kind, Kind::Tile | Kind::Svt) { self.kind } else { Kind::Poster };
                self.cards.push(see_all_card(k, tag));
            }
        }
    }
    pub fn count(&self) -> usize {
        self.cards.iter().filter(|c| !c.see_all).count()
    }
    pub fn add(&mut self, cards: Vec<Card>) {
        let has_end = self.cards.last().map(|c| c.see_all).unwrap_or(false);
        let mut n = self.count();
        for c in cards {
            if n >= ROW_MAX || !self.seen.insert(c.key.clone()) {
                continue;
            }
            if has_end {
                let at = self.cards.len() - 1;
                self.cards.insert(at, c);
            } else {
                self.cards.push(c);
            }
            n += 1;
        }
        if n >= ROW_MAX {
            self.done = true;
        }
    }
    pub fn step(&self) -> f32 {
        self.kind.size().0 + CARD_GAP
    }
}

/// The focus key of a card in the row with tag `n`.
fn row_key(n: u32, c: &Card) -> u64 {
    c.hash() ^ (n as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

/// Up/Down between rows, Left/Right along one.
pub struct Rows {
    pub rows: Vec<Row>,
    pub r: usize,
    pub on: bool,
    pub y: Ease,
    pub lit: Lit,
    pub seq: u32,
    tags: u32,
    /// Where the focused row's top sits, from the top of the view.
    pub top: f32,
    pub gap: f32,
    pub h2: Font,
    wave: ui::Wave,
}

pub const TAG_ROWS: u32 = 1 << 20;

impl Rows {
    pub fn new(top: f32, gap: f32, h2: Font) -> Rows {
        Rows { rows: Vec::new(), r: 0, on: true, y: Ease::at(0.0), lit: Lit::default(), seq: 0, tags: 0, top, gap, h2, wave: ui::Wave::default() }
    }
    pub fn set(&mut self, rows: Vec<Row>) {
        self.seq = (self.seq + 1) & 0x3ff;
        self.rows = rows;
        self.tags = 0;
        for n in 0..self.rows.len() {
            self.rows[n].tag = self.next_tag();
        }
        self.r = self.find(0, 1).unwrap_or(0);
    }
    fn find(&self, from: isize, dir: isize) -> Option<usize> {
        let mut i = from;
        while i >= 0 && (i as usize) < self.rows.len() {
            if !self.rows[i as usize].skip {
                return Some(i as usize);
            }
            i += dir;
        }
        None
    }
    /// A row that arrives late: the one with the focus keeps it, and stays where it is on the screen.
    pub fn insert(&mut self, at: usize, mut row: Row) {
        let at = at.min(self.rows.len());
        let h = self.row_h(&row);
        row.tag = self.next_tag();
        self.rows.insert(at, row);
        if at <= self.r && self.r + 1 < self.rows.len() {
            self.r += 1;
            self.y.jump(self.y.v + h);
        }
    }
    /// A row's own number: its pages are asked for under it, so they find it again when a row came in above.
    fn next_tag(&mut self) -> u32 {
        self.tags = (self.tags + 1) & 0x3ff;
        self.tags
    }
    pub fn current(&self) -> Option<&Card> {
        let row = self.rows.get(self.r)?;
        if row.skip {
            return None;
        }
        row.cards.get(row.index)
    }
    pub fn move_v(&mut self, dir: isize) -> bool {
        match self.find(self.r as isize + dir, dir) {
            Some(i) => {
                self.r = i;
                true
            }
            None => false,
        }
    }
    /// A click: the focus goes to the card that was hit. False when it wasn't one of these.
    pub fn tap(&mut self, hit: Hit) -> bool {
        let (r, k) = (hit.n >> 16, hit.n & 0xffff);
        match self.rows.get_mut(r) {
            Some(row) if hit.zone == pointer::ROWS && !row.skip && k < row.cards.len() => {
                row.index = k;
                self.r = r;
                true
            }
            _ => false,
        }
    }
    pub fn side(&mut self, dir: isize) {
        if let Some(row) = self.rows.get_mut(self.r) {
            if row.cards.is_empty() {
                return;
            }
            row.index = (row.index as isize + dir).clamp(0, row.cards.len() as isize - 1) as usize;
        }
    }
    fn row_h(&self, row: &Row) -> f32 {
        if row.lazy && row.cards.is_empty() && !row.skip {
            return self.h2.line() + 14.0 + 36.0 + row.kind.height() + self.gap;
        }
        self.h2.line() + 14.0 + 36.0 + row.kind.height() + self.gap
    }
    /// Loads rows near the focus and the next page of the focused row. Call after every move.
    pub fn update(&mut self, cx: &mut Cx, sid: u32) {
        let lo = self.r.saturating_sub(1);
        let hi = (self.r + 3).min(self.rows.len());
        for n in lo..hi {
            let row = &mut self.rows[n];
            if row.lazy && !row.busy && !row.skip {
                row.lazy = false;
                row.busy = true;
                let url = row.fetch.as_ref().unwrap().url(1);
                cx.get(&url, sid, TAG_ROWS | (self.seq << 10) | row.tag);
            }
        }
        if let Some(row) = self.rows.get_mut(self.r) {
            let count = row.count();
            if !row.done && !row.busy && !row.lazy && row.fetch.is_some() && row.index + 8 >= count {
                row.busy = true;
                let url = row.fetch.as_ref().unwrap().url(row.page + 1);
                cx.get(&url, sid, TAG_ROWS | (self.seq << 10) | row.tag);
            }
        }
        cx.redraw();
    }
    /// A page for one of the rows arrived. True when the tag was one of ours.
    pub fn on_page(&mut self, cx: &mut Cx, sid: u32, tag: u32, res: &Res) -> bool {
        if tag & TAG_ROWS == 0 {
            return false;
        }
        if (tag >> 10) & 0x3ff != self.seq {
            return true;
        }
        let Some(n) = self.rows.iter().position(|r| r.tag != 0 && r.tag == tag & 0x3ff) else { return true };
        let row = &mut self.rows[n];
        row.busy = false;
        if !res.ok() {
            if row.page == 0 {
                row.skip = true;
            }
            row.done = true;
        } else {
            let fetch = row.fetch.clone().unwrap();
            let page = row.page + 1;
            let (cards, last) = fetch.parse(cx, &res.json, page);
            let row = &mut self.rows[n];
            let first = row.page == 0;
            row.page = page;
            let before = row.cards.len();
            if first {
                row.add_end();
            }
            row.add(cards);
            if last || (!first && row.cards.len() == before) {
                row.done = true;
            }
            if row.count() == 0 {
                row.skip = true;
            }
        }
        if self.rows.get(self.r).map(|r| r.skip).unwrap_or(false) {
            if let Some(i) = self.find(self.r as isize, 1).or_else(|| self.find(self.r as isize, -1)) {
                self.r = i;
            }
        }
        self.update(cx, sid);
        true
    }

    /// Draws the rows inside `view`, the focused one `top` px down.
    pub fn draw(&mut self, cx: &mut Cx, view: Rect) {
        let mut ys: Vec<f32> = Vec::with_capacity(self.rows.len());
        let mut y = 0.0;
        for row in &self.rows {
            ys.push(y);
            if !row.skip {
                y += self.row_h(row);
            }
        }
        let target = if self.on { (ys.get(self.r).copied().unwrap_or(0.0) - self.top).max(0.0) } else { 0.0 };
        self.y.set(target);
        let scroll = self.y.step(cx, 13.0);
        // A title can be in two rows at once (Action and Adventure): the ring goes by row and card, so only the
        // row you're on lights up.
        let focus = if self.on { self.rows.get(self.r).and_then(|row| self.current().map(|c| row_key(row.tag, c))) } else { None };
        match focus {
            Some(k) => self.lit.focus(k),
            None => self.lit.none(),
        }
        self.lit.step(cx);
        if !self.on {
            self.wave.draw(cx, 0, 0.0, 0.0, 0.0, 0.0, 0.0);
        }
        cx.g.push_clip(view);
        for (n, row) in self.rows.iter_mut().enumerate() {
            if row.skip {
                continue;
            }
            let ry = view.y + ys[n] - scroll;
            let rh = self.h2.line() + 14.0 + 36.0 + row.kind.height() + self.gap;
            if ry > view.b() + 40.0 || ry + rh < view.y - 40.0 {
                continue;
            }
            let tw = cx.tx.draw(&mut cx.g, self.h2, &row.title, ui::EDGE, ry, if self.on && n == self.r { ui::paper() } else { ui::dust() });
            if self.on && n == self.r && !row.note.is_empty() {
                let nf = body(24.0, 400);
                cx.tx.draw(&mut cx.g, nf, &row.note, ui::EDGE + tw + 28.0, ry + (self.h2.line() - nf.line()) / 2.0 + 2.0, ui::dust().alpha(0.85));
            }
            let art_y = ry + self.h2.line() + 14.0 + 18.0;
            if row.cards.is_empty() {
                if row.busy || row.lazy {
                    ghost_row(cx, row.kind, ui::EDGE, art_y);
                }
                continue;
            }
            let stepw = row.step();
            let visible = libm::floorf(ROW_WIDTH / stepw).max(1.0) as usize;
            let first = row.index.saturating_sub(1).min(row.cards.len().saturating_sub(visible));
            row.scroll.set(first as f32 * stepw);
            let sx = row.scroll.step(cx, 14.0);
            let lo = libm::floorf(sx / stepw).max(0.0) as usize;
            let hi = (lo + visible + 2).min(row.cards.len());
            for k in lo..hi {
                let c = &row.cards[k];
                let x = ui::EDGE + k as f32 * stepw - sx;
                let (w, h) = c.kind.size();
                cx.spot_card(rect(x, art_y, w, h), c.kind.height(), pointer::ROWS, n << 16 | k);
                let lit = self.lit.get(row_key(row.tag, c));
                if lit > 0.0 {
                    continue; // drawn last, over its neighbours
                }
                draw_card(cx, c, x, art_y, 0.0);
            }
            for k in lo..hi {
                let c = &row.cards[k];
                let lit = self.lit.get(row_key(row.tag, c));
                if lit > 0.0 {
                    let x = ui::EDGE + k as f32 * stepw - sx;
                    draw_card(cx, c, x, art_y, lit);
                }
            }
            if self.on && n == self.r {
                let mid = ui::EDGE + (row.index - first) as f32 * stepw + row.kind.size().0 / 2.0;
                self.wave.draw(cx, row.tag as u64 + 1, 0.0, 1920.0, art_y + row.kind.height() + WAVE_Y, mid, row.kind.size().0 / 2.0);
            }
            // The next few pictures start loading before they scroll in.
            for c in row.cards.iter().skip(hi).take(3) {
                if !c.img.is_empty() {
                    let _ = cx.picture(&c.img);
                }
            }
        }
        cx.g.pop_clip();
    }
}

// ---------- grids ----------
/// A card that isn't here yet, where it will be.
fn ghost_card(cx: &mut Cx, kind: Kind, x: f32, y: f32) {
    let (w, h) = kind.size();
    ui::ghost_box(cx, rect(x, y, w, h), CUT);
    if !matches!(kind, Kind::Genre(_)) {
        let (nf, sf, gap) = kind.fonts();
        let ty = y + h + gap;
        ui::ghost_line(cx, x, ty + (nf.line() - 16.0) / 2.0, w * 0.68, 16.0);
        ui::ghost_line(cx, x, ty + nf.line() + (sf.line() - 12.0) / 2.0, w * 0.4, 12.0);
    }
}
/// A row's cards on their way, from `x` with their tops at `y`, and the wave under them.
pub fn ghost_row(cx: &mut Cx, kind: Kind, x: f32, y: f32) {
    let (a, _) = ui::waiting(cx);
    cx.g.push_alpha(a);
    let mut px = x;
    while px < 1920.0 {
        ghost_card(cx, kind, px, y);
        px += kind.size().0 + CARD_GAP;
    }
    ui::ghost_wave(cx, 0.0, 1920.0, y + kind.height() + WAVE_Y, 8.0);
    cx.g.pop_alpha();
}
/// Whole rows on their way, headings and all, laid out as `Rows` does it.
pub fn ghost_rows(cx: &mut Cx, view: Rect, h2: Font, gap: f32, kinds: &[Kind]) {
    let (a, _) = ui::waiting(cx);
    cx.g.push_clip(view);
    let mut y = view.y;
    for k in kinds {
        cx.g.push_alpha(a);
        ui::ghost_line(cx, ui::EDGE, y + (h2.line() - 22.0) / 2.0, 260.0, 22.0);
        cx.g.pop_alpha();
        ghost_row(cx, *k, ui::EDGE, y + h2.line() + 14.0 + 18.0);
        y += h2.line() + 14.0 + 36.0 + k.height() + gap;
    }
    cx.g.pop_clip();
}

pub struct Grid {
    pub cols: usize,
    pub cards: Vec<Card>,
    pub i: usize,
    pub scroll: Ease,
    pub lit: Lit,
    seen: BTreeSet<String>,
    pub step_x: f32,
    pub step_y: f32,
    wave: ui::Wave,
}
impl Grid {
    pub fn new(cols: usize, kind: Kind) -> Grid {
        let (w, _) = kind.size();
        Grid { cols, cards: Vec::new(), i: 0, scroll: Ease::at(0.0), lit: Lit::default(), seen: BTreeSet::new(), step_x: w + 20.0, step_y: kind.height() + 60.0, wave: ui::Wave::default() }
    }
    pub fn clear(&mut self) {
        self.cards.clear();
        self.seen.clear();
        self.i = 0;
        self.scroll.jump(0.0);
    }
    pub fn add(&mut self, cards: Vec<Card>) {
        for c in cards {
            if self.seen.insert(c.key.clone()) {
                self.cards.push(c);
            }
        }
    }
    pub fn current(&self) -> Option<&Card> {
        self.cards.get(self.i)
    }
    /// Its cards on their way, where they will be.
    pub fn ghosts(&self, cx: &mut Cx, view: Rect, kind: Kind) {
        let (a, _) = ui::waiting(cx);
        cx.g.push_alpha(a);
        let mut y = view.y + 18.0;
        while y < view.b() {
            for c in 0..self.cols {
                ghost_card(cx, kind, view.x + c as f32 * self.step_x, y);
            }
            let last = view.x + (self.cols - 1) as f32 * self.step_x + kind.size().0;
            ui::ghost_wave(cx, view.x, last, y + kind.height() + WAVE_Y, 8.0);
            y += self.step_y;
        }
        cx.g.pop_alpha();
    }
    /// A click: the focus goes to the card that was hit. False when it wasn't one of these.
    pub fn tap(&mut self, hit: Hit) -> bool {
        let ours = hit.zone == pointer::GRID && hit.n < self.cards.len();
        if ours {
            self.i = hit.n;
        }
        ours
    }
    /// False at an edge, so the screen can move focus elsewhere.
    pub fn go(&mut self, code: i32) -> bool {
        let n = self.cards.len();
        let cols = self.cols;
        let i = self.i;
        let col = i % cols;
        let next = match code {
            crate::key::LEFT if col > 0 => i - 1,
            crate::key::RIGHT if col + 1 < cols && i + 1 < n => i + 1,
            crate::key::UP if i >= cols => i - cols,
            crate::key::DOWN if n > 0 && i / cols < (n - 1) / cols => (i + cols).min(n - 1),
            _ => return false,
        };
        self.i = next;
        true
    }
    /// True when the focus is within a couple of rows of the end (time to ask for more).
    pub fn near_end(&self) -> bool {
        !self.cards.is_empty() && self.i / self.cols + 2 >= (self.cards.len() - 1) / self.cols
    }
    pub fn draw(&mut self, cx: &mut Cx, view: Rect, on: bool) {
        let row = self.i / self.cols;
        self.scroll.set(if row > 0 { (row - 1) as f32 * self.step_y } else { 0.0 });
        let sy = self.scroll.step(cx, 13.0);
        match (on, self.cards.get(self.i)) {
            (true, Some(c)) => self.lit.focus(c.hash()),
            _ => self.lit.none(),
        }
        self.lit.step(cx);
        cx.g.push_clip(rect(view.x - 40.0, view.y, view.w + 80.0, view.h));
        match (on, self.cards.get(self.i)) {
            (true, Some(c)) => {
                let (w, h) = (c.kind.size().0, c.kind.height());
                let x = view.x + (self.i % self.cols) as f32 * self.step_x;
                let last = view.x + (self.cols - 1) as f32 * self.step_x + w;
                self.wave.draw(cx, row as u64 + 1, view.x, last, view.y + 18.0 + row as f32 * self.step_y - sy + h + WAVE_Y, x + w / 2.0, w / 2.0);
            }
            _ => self.wave.draw(cx, 0, 0.0, 0.0, 0.0, 0.0, 0.0),
        }
        let first_row = libm::floorf((sy - 40.0).max(0.0) / self.step_y) as usize;
        let rows_vis = libm::ceilf(view.h / self.step_y) as usize + 2;
        let lo = first_row * self.cols;
        let hi = ((first_row + rows_vis) * self.cols).min(self.cards.len());
        let mut lit_one: Option<(usize, f32)> = None;
        for k in lo..hi {
            let c = &self.cards[k];
            let lit = self.lit.get(c.hash());
            let x = view.x + (k % self.cols) as f32 * self.step_x;
            let y = view.y + 18.0 + (k / self.cols) as f32 * self.step_y - sy;
            let (w, h) = c.kind.size();
            cx.spot_card(rect(x, y, w, h), c.kind.height(), pointer::GRID, k);
            if lit > 0.0 {
                lit_one = Some((k, lit));
                continue;
            }
            draw_card(cx, c, x, y, 0.0);
        }
        // Several can be lit while focus moves; draw all of them on top.
        for k in lo..hi {
            let c = &self.cards[k];
            let lit = self.lit.get(c.hash());
            if lit > 0.0 && Some(k) != lit_one.map(|x| x.0) {
                draw_card(cx, c, view.x + (k % self.cols) as f32 * self.step_x, view.y + 18.0 + (k / self.cols) as f32 * self.step_y - sy, lit);
            }
        }
        if let Some((k, lit)) = lit_one {
            let c = &self.cards[k];
            draw_card(cx, c, view.x + (k % self.cols) as f32 * self.step_x, view.y + 18.0 + (k / self.cols) as f32 * self.step_y - sy, lit);
        }
        cx.g.pop_clip();
    }
}

/// Opens what a card points at. False for cards the screen handles itself.
pub fn open(cx: &mut Cx, c: &Card) -> bool {
    match &c.act {
        Act::Title(t) => {
            let s = super::title::TitleScreen::new(cx, t.clone());
            cx.push(alloc::boxed::Box::new(s));
        }
        Act::Show(sid) => {
            if let Some(sh) = cx.state.show(sid).cloned() {
                open_show(cx, sh);
            }
        }
        Act::Film(fid) => {
            if let Some(file) = cx.state.file(fid).cloned() {
                super::player::play_asked(cx, &file, false);
            }
        }
        Act::Resume(fid, at) => {
            if let Some(file) = cx.state.file(fid).cloned() {
                super::player::play_from(cx, &file, *at);
            }
        }
        Act::PlayNow(key, season, episode) => {
            let Some(p) = cx.state.pending.iter().find(|p| &p.key == key).cloned() else { return true };
            let tmdb = p.tmdb_id.parse::<i64>().unwrap_or(0);
            if tmdb > 0 {
                let art = if !p.backdrop.is_empty() { p.backdrop.clone() } else { p.poster.clone() };
                let sub = if p.tv { t!("S{0} E{1}", logic::pad2(*season), logic::pad2(*episode)) } else { String::new() };
                super::ready::play_first(cx, super::ready::Target { tv: p.tv, tmdb, season: *season, episode: *episode, title: p.title.clone(), sub, art, allow_cam: false });
            }
        }
        Act::Pending(key) => {
            let Some(p) = cx.state.pending.iter().find(|p| &p.key == key).cloned() else { return true };
            if p.tv {
                if let Some(sh) = cx.state.show(&p.show_id).cloned() {
                    open_show(cx, sh);
                    return true;
                }
            }
            let path = p.items.first().map(|d| String::from(s(d, "svtPath"))).unwrap_or_default();
            if !path.is_empty() {
                let v = serde_json::json!({ "type": "svt", "path": path, "title": p.title, "backdrop": p.backdrop, "kind": if p.tv { "series" } else { "film" } });
                let s = super::svt::SvtScreen::new(cx, v);
                cx.push(alloc::boxed::Box::new(s));
                return true;
            }
            if !p.tmdb_id.is_empty() {
                let idv: Value = p.tmdb_id.parse::<i64>().map(Value::from).unwrap_or(Value::from(p.tmdb_id.clone()));
                let v = serde_json::json!({ "type": if p.tv { "tv" } else { "movie" }, "id": idv, "title": p.title, "poster": p.poster, "backdrop": p.backdrop, "year": p.year.parse::<i64>().ok() });
                let s = super::title::TitleScreen::new(cx, v);
                cx.push(alloc::boxed::Box::new(s));
                return true;
            }
            cx.toast(&p.word);
        }
        Act::Svt(t) => {
            let s = super::svt::SvtScreen::new(cx, t.clone());
            cx.push(alloc::boxed::Box::new(s));
        }
        Act::Local(_) => return false,
        Act::Nothing => {}
    }
    true
}

/// A show in your library opens on its full title page (every TMDB season; episodes you have play at once, the rest
/// get ready like anything else). Only shows TMDB doesn't know keep the library-only page.
pub fn open_show(cx: &mut Cx, sh: Value) {
    let tm = id(&sh, "tmdbId");
    if tm.is_empty() || tm == "0" {
        let s = super::show::ShowScreen::new(cx, sh);
        cx.push(alloc::boxed::Box::new(s));
        return;
    }
    let idv: Value = tm.parse::<i64>().map(Value::from).unwrap_or(Value::from(tm.clone()));
    let yr = year(&sh).parse::<i64>().ok();
    let v = serde_json::json!({ "type": "tv", "id": idv, "title": s(&sh, "title"), "poster": s(&sh, "poster"), "backdrop": s(&sh, "backdrop"), "overview": s(&sh, "overview"), "year": yr });
    let t = super::title::TitleScreen::new(cx, v);
    cx.push(alloc::boxed::Box::new(t));
}

/// Hero text for a title: "2024 · Film · ★ 8 · Drama · Crime".
pub fn hero_meta(cx: &Cx, t: &Value, docs: bool) -> String {
    let tv = s(t, "type") == "tv" || s(t, "kind") == "series";
    let y = year(t);
    let mut parts: Vec<String> = Vec::new();
    if !y.is_empty() {
        parts.push(y);
    }
    parts.push(String::from(type_word(tv)));
    if docs && s(t, "type") == "svt" {
        parts.push(String::from(t!("Free on SVT Play")));
    }
    if let Some(r) = f(t, "rating") {
        if r > 0.0 {
            parts.push(alloc::format!("★ {}", fmt_rating(r)));
        }
    }
    if !docs {
        for g in cx.state.genre_names(tv, arr(t, "genres")).into_iter().take(3) {
            parts.push(g);
        }
    }
    parts.join("  ·  ")
}
pub fn fmt_rating(r: f64) -> String {
    if libm::floor(r) == r {
        (r as i64).to_string()
    } else {
        alloc::format!("{:.1}", r)
    }
}

/// The colour a card title has against `bg` when not focused.
pub fn dim(c: Rgba) -> Rgba {
    c.alpha(0.86)
}
