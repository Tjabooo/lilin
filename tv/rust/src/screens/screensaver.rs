//! The library screensaver (src/screensaver.js on the server). When a browse screen sits idle for a few minutes, a
//! slow slideshow of backdrops from titles on the server takes over, each with its logo and a short line
//! ("Added on Tuesday", "ebi’s pick"). Only screens that say `idle_ok` (menus, never the player or its pause screen).
//! The logo and the clock move a little with every slide, so nothing stays put on an OLED. OK opens the title on
//! screen; any other key closes it and the screen below is as it was (`passive`: no refresh).
//! A still slide costs nothing: frames come only for the crossfade and once a minute for the clock.
//! The wait (Off, 5 or 15 minutes) is kept on this TV, set in Settings under Who’s watching? (`Settings` below).
use crate::gfx::{hexa, rect, SCREEN};
use crate::host;
use crate::text::display;
use crate::ui::{self, Lit, WHITE};
use crate::util::{arr, f, i, s};
use crate::{key, t, updates, AppJob, Cx, Key, Nav, Res, Screen};
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::json;

/// This TV's choice: "off", "5" or "15" (minutes). Five when never set.
pub const KEY: &str = "lilin:tv-screensaver";
const CHOICES: [&str; 3] = ["off", "5", "15"];
const SLIDE_MS: f64 = 20_000.0;
const FADE_MS: f64 = 2_400.0;
const INTRO_MS: f64 = 1_200.0;
const DAY: f64 = 86_400_000.0;
const MIN: f64 = 60_000.0;

const DECK: u32 = 1;
const NEXT_T: u32 = 2;
const CLOCK_T: u32 = 3;
/// A slide's title page (logo, textless backdrop) comes back tagged PAGE + its place in the deck.
const PAGE: u32 = 1000;
/// Settings: the server's answer to Check for updates.
const VERSION: u32 = 1;
const SLOW_T: u32 = 2;

/// The wait in minutes (0 = off).
pub fn minutes() -> u32 {
    match host::load(KEY).as_deref() {
        Some("off") => 0,
        Some("15") => 15,
        _ => 5,
    }
}

/// When someone last did something (a key, a new screen: lib.rs sets `from`), and the pending idle check.
#[derive(Default)]
pub struct Idle {
    pub from: f64,
    timer: u32,
}

/// (Re)starts the idle check: it comes due when the wait since `idle.from` is up.
pub fn arm(cx: &mut Cx) {
    let old = cx.idle.timer;
    cx.cancel(old);
    cx.idle.timer = 0;
    let m = minutes();
    if m == 0 {
        return;
    }
    let limit = m as f64 * MIN;
    let left = cx.idle.from + limit - host::time();
    let wait = if left > 500.0 { left } else { limit };
    cx.idle.timer = cx.app_timer(wait + 100.0, AppJob::Idle);
}

/// The idle check came due: the screensaver takes over when nobody touched the remote for the whole wait and a
/// browse screen is showing. Otherwise it looks again later (keys don't touch the timer, so typing costs nothing).
pub fn fire(cx: &mut Cx, idle_ok: bool) {
    cx.idle.timer = 0;
    let m = minutes();
    if m == 0 {
        return;
    }
    if idle_ok && !cx.hidden && host::time() - cx.idle.from >= m as f64 * MIN - 1000.0 {
        let sv = Saver::new(cx);
        cx.push(Box::new(sv));
    }
    arm(cx);
}

// ---------- the line under the logo ----------
fn local_day(ms: f64) -> i64 {
    libm::floor((ms + host::tz_minutes() * MIN) / DAY) as i64
}
/// "today", "yesterday", "on Tuesday" for a moment in the last week (the TV's own time zone); None when older.
fn day_phrase(at: f64) -> Option<String> {
    let day = local_day(at);
    let ago = local_day(host::epoch_ms()) - day;
    let words = match ago {
        i64::MIN..=0 => t!("today"),
        1 => t!("yesterday"),
        2..=6 => match (day + 4).rem_euclid(7) {
            // 1 January 1970 was a Thursday.
            0 => t!("on Sunday"),
            1 => t!("on Monday"),
            2 => t!("on Tuesday"),
            3 => t!("on Wednesday"),
            4 => t!("on Thursday"),
            5 => t!("on Friday"),
            _ => t!("on Saturday"),
        },
        _ => return None,
    };
    Some(String::from(words))
}
/// The slide's line from the deck: someone's pick, when it was added, or else the year.
fn line_of(v: &serde_json::Value) -> String {
    if let Some(l) = v.get("line") {
        let at = f(l, "at").unwrap_or(0.0);
        match s(l, "kind") {
            "pick" if !s(l, "name").is_empty() => return t!("{0}’s pick", String::from(s(l, "name"))),
            "added" => {
                if let Some(d) = day_phrase(at) {
                    return t!("Added {0}", d);
                }
            }
            "episode" => {
                if let Some(d) = day_phrase(at) {
                    return t!("New episode {0}", d);
                }
            }
            _ => {}
        }
    }
    crate::util::year(v)
}

/// -1..1 twice, the same for the same slide count: where the words and the clock sit on that slide.
fn drift(k: u32, salt: u64) -> (f32, f32) {
    let mut h = (k as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ salt.wrapping_mul(0xD6E8_FEB8_6659_FD93);
    h ^= h >> 31;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 29;
    let a = (h & 0xFFFF) as f32 / 65535.0 * 2.0 - 1.0;
    let b = ((h >> 16) & 0xFFFF) as f32 / 65535.0 * 2.0 - 1.0;
    (a, b)
}

// ---------- the slideshow ----------
struct Slide {
    ty: String,
    tmdb: i64,
    title: String,
    year: Option<i64>,
    poster: String,
    /// The library's backdrop: used until (or when) the title page has no textless one.
    back: String,
    big: String,
    logo: String,
    line: String,
    asked: bool,
    answered: bool,
    dead: bool,
}

pub struct Saver {
    sid: u32,
    slides: Vec<Slide>,
    loaded: bool,
    cur: Option<usize>,
    prev: Option<usize>,
    /// The slide to bring in next, once its picture is in.
    cand: usize,
    /// Time for the next slide (the timer said so, or nothing is up yet).
    want: bool,
    switched: f64,
    born: f64,
    /// Fading the menu under it to black (drawn as an overlay until then).
    covering: bool,
    /// Slides shown so far: picks where the words and the clock sit.
    count: u32,
    next_t: u32,
    clock_t: u32,
}

impl Saver {
    pub fn new(cx: &mut Cx) -> Saver {
        let sid = cx.sid();
        cx.get("/api/tv/screensaver", sid, DECK);
        let mut sv = Saver {
            sid,
            slides: Vec::new(),
            loaded: false,
            cur: None,
            prev: None,
            cand: 0,
            want: true,
            switched: 0.0,
            born: host::time(),
            covering: true,
            count: 0,
            next_t: 0,
            clock_t: 0,
        };
        sv.tick_clock(cx);
        sv
    }
    /// A frame on the next minute, for the clock.
    fn tick_clock(&mut self, cx: &mut Cx) {
        let local = host::epoch_ms() + host::tz_minutes() * MIN;
        let left = MIN - (local - libm::floor(local / MIN) * MIN);
        self.clock_t = cx.timer(left + 40.0, self.sid, CLOCK_T);
    }
    fn ask(&mut self, cx: &mut Cx, n: usize) {
        let sid = self.sid;
        let Some(sl) = self.slides.get_mut(n) else { return };
        if sl.asked {
            return;
        }
        sl.asked = true;
        cx.get(&alloc::format!("/api/title/{}/{}/page", sl.ty, sl.tmdb), sid, PAGE + n as u32);
    }
    /// The picture for slide n: None while its page is on the way, "" when there's none that works.
    fn url(&self, cx: &Cx, n: usize) -> Option<String> {
        let sl = self.slides.get(n)?;
        if sl.dead {
            return Some(String::new());
        }
        if !sl.answered {
            return None;
        }
        for u in [&sl.big, &sl.back] {
            if !u.is_empty() && !cx.im.failed(u) {
                return Some(u.clone());
            }
        }
        Some(String::new())
    }
    /// Its logo is in, broken or there is none: the slide can go up without a gap where the logo goes.
    fn logo_settled(&self, cx: &mut Cx, n: usize) -> bool {
        let logo = self.slides[n].logo.clone();
        logo.is_empty() || cx.picture(&logo).is_some() || cx.im.failed(&logo)
    }
    fn schedule(&mut self, cx: &mut Cx) {
        cx.cancel(self.next_t);
        self.next_t = cx.timer(SLIDE_MS, self.sid, NEXT_T);
    }
    fn show(&mut self, cx: &mut Cx, c: usize) {
        self.prev = self.cur;
        self.cur = Some(c);
        self.count += 1;
        self.switched = cx.now;
        self.want = false;
        self.cand = (c + 1) % self.slides.len();
        let next = self.cand;
        self.ask(cx, next);
        self.schedule(cx);
    }
    /// Brings in the next slide when it's time and its picture is ready; otherwise asks for what it needs.
    fn step(&mut self, cx: &mut Cx) {
        let n = self.slides.len();
        if n == 0 {
            // Nothing to show (an empty library, or no answer): the clock alone, moving along all the same.
            if self.want && self.loaded {
                self.want = false;
                self.count += 1;
                self.switched = cx.now;
                self.schedule(cx);
            }
            return;
        }
        if !self.want {
            // Load the next one while this one is up.
            let c = self.cand;
            if let Some(u) = self.url(cx, c) {
                if !u.is_empty() {
                    let _ = cx.picture(&u);
                    let _ = self.logo_settled(cx, c);
                }
            }
            return;
        }
        for _ in 0..2 * n + 2 {
            let c = self.cand;
            self.ask(cx, c);
            match self.url(cx, c) {
                None => return, // its page is on the way
                Some(u) if u.is_empty() => {
                    self.slides[c].dead = true;
                    if self.slides.iter().all(|x| x.dead) {
                        self.slides.clear();
                        self.cur = None;
                        self.prev = None;
                        return;
                    }
                    self.cand = (c + 1) % n;
                }
                Some(u) => {
                    if cx.picture(&u).is_some() {
                        if self.logo_settled(cx, c) {
                            self.show(cx, c);
                        }
                        return;
                    }
                    if !cx.im.failed(&u) {
                        return; // still loading: its arrival brings another frame
                    }
                    // Broken: url() offers the library's backdrop next time round, or gives up on the slide.
                }
            }
        }
    }
    fn picture(&self, cx: &mut Cx, n: usize, a: f32) {
        if let Some(u) = self.url(cx, n) {
            if !u.is_empty() {
                ui::backdrop(cx, &u, SCREEN, a * 0.9);
            }
        }
    }
    /// The logo (or the name in big letters) and the line, bottom left, a little off where the last slide had them.
    fn words(&self, cx: &mut Cx, n: usize, k: u32, a: f32) {
        if a <= 0.01 {
            return;
        }
        let Some(sl) = self.slides.get(n) else { return };
        let (dx, dy) = drift(k, 1);
        let x = ui::EDGE + 40.0 + dx * 56.0;
        let bottom = 1080.0 - 132.0 + dy * 30.0;
        let lf = crate::text::plain(32.0, 600).dark();
        let line_y = bottom - lf.line();
        let above = if sl.line.is_empty() { bottom } else { line_y - 22.0 };
        cx.g.push_alpha(a);
        let mut drew = false;
        if !sl.logo.is_empty() {
            if let Some(p) = cx.picture(&sl.logo) {
                let sc = (640.0 / p.w.max(1.0)).min(200.0 / p.h.max(1.0));
                let r = rect(x, above - p.h * sc, p.w * sc, p.h * sc);
                cx.g.glow(r, 40.0, 90.0, hexa(0x000000, 0.32));
                cx.g.image(p.id, r, [0.0, 0.0, 1.0, 1.0], 0.0, WHITE.alpha(p.fade));
                drew = true;
            }
        }
        if !drew {
            let f = display(80.0, 800).dark();
            let lines = cx.tx.wrap(f, &sl.title, 1000.0, 2);
            let lh = 84.0;
            let y0 = above - lines.len() as f32 * lh;
            for (j, l) in lines.iter().enumerate() {
                cx.tx.draw(&mut cx.g, f, l, x - 3.0, y0 + j as f32 * lh, WHITE.alpha(0.95));
            }
        }
        if !sl.line.is_empty() {
            cx.tx.draw(&mut cx.g, lf, &sl.line, x, line_y, WHITE.alpha(0.86));
        }
        if k == 1 {
            // The first slide says what OK does; later ones keep quiet.
            cx.tx.draw(&mut cx.g, crate::text::plain(24.0, 500).dark(), t!("Press OK to open"), x, bottom + 18.0, WHITE.alpha(0.5));
        }
        cx.g.pop_alpha();
    }
    fn clock(&self, cx: &mut Cx, tr: f32) {
        let text = super::live::clock(host::epoch_ms());
        let f = display(64.0, 600).dark();
        let was = drift(self.count.saturating_sub(1), 2);
        let now = drift(self.count, 2);
        if self.slides.is_empty() {
            // The clock alone wanders over the whole screen: out at the old place, in at the new one.
            for (p, a) in [(was, 1.0 - ui::smooth(0.0, 0.5, tr)), (now, ui::smooth(0.5, 1.0, tr))] {
                if a > 0.01 && (self.count > 0 || p == now) {
                    cx.tx.draw_center(&mut cx.g, f, &text, 960.0 + p.0 * 560.0, 500.0 + p.1 * 300.0, WHITE.alpha(0.7 * a));
                }
            }
            return;
        }
        // Bottom right, gliding a little with each slide.
        let mx = was.0 + (now.0 - was.0) * tr;
        let my = was.1 + (now.1 - was.1) * tr;
        let x = 1920.0 - ui::EDGE - 40.0 + mx * 56.0;
        let y = 1080.0 - 132.0 + my * 30.0 - f.line();
        cx.tx.draw_right(&mut cx.g, f, &text, x, y, WHITE.alpha(0.82));
    }
    fn open(&mut self, cx: &mut Cx) -> bool {
        let Some(sl) = self.cur.and_then(|c| self.slides.get(c)) else { return false };
        let v = json!({ "type": sl.ty, "id": sl.tmdb, "title": sl.title, "poster": sl.poster, "backdrop": sl.back, "year": sl.year });
        let page = super::title::TitleScreen::new(cx, v);
        cx.nav.push(Nav::Replace(Box::new(page)));
        true
    }
}

impl Screen for Saver {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn overlay(&self) -> bool {
        self.covering
    }
    fn passive(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        let intro = ui::smooth(0.0, 1.0, ((cx.now - self.born) / INTRO_MS) as f32);
        if intro < 1.0 {
            cx.moving = true;
        }
        if self.covering && intro >= 1.0 {
            self.covering = false;
        }
        cx.g.fill(SCREEN, hexa(0x000000, if self.covering { intro } else { 1.0 }));
        if intro < 1.0 {
            return;
        }
        self.step(cx);
        let tr = if self.switched > 0.0 { ui::smooth(0.0, 1.0, ((cx.now - self.switched) / FADE_MS) as f32) } else { 1.0 };
        if tr < 1.0 {
            cx.moving = true;
        }
        if tr < 1.0 {
            if let Some(p) = self.prev {
                self.picture(cx, p, 1.0);
            }
        }
        if let Some(c) = self.cur {
            self.picture(cx, c, tr);
        }
        if !self.slides.is_empty() {
            // Shade for the words (bottom left) and the clock (bottom right).
            let black = |a: f32| hexa(0x000000, a);
            cx.g.vgrad(SCREEN, &[(0.0, black(0.2)), (0.25, black(0.0)), (0.55, black(0.0)), (1.0, black(0.8))]);
            cx.g.hgrad(SCREEN, &[(0.0, black(0.5)), (0.45, black(0.0)), (1.0, black(0.0))]);
        }
        if tr < 1.0 {
            if let Some(p) = self.prev {
                self.words(cx, p, self.count.saturating_sub(1), 1.0 - ui::smooth(0.0, 0.45, tr));
            }
        }
        if let Some(c) = self.cur {
            self.words(cx, c, self.count, ui::smooth(0.4, 1.0, tr));
        }
        if self.loaded {
            self.clock(cx, tr);
        }
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        if k.code == key::ENTER && self.open(cx) {
            return true;
        }
        cx.back();
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if tag == DECK {
            self.loaded = true;
            if res.ok() {
                for v in arr(&res.json, "slides") {
                    let ty = s(v, "type");
                    let Some(tmdb) = i(v, "tmdbId").filter(|x| *x > 0) else { continue };
                    if ty != "movie" && ty != "tv" {
                        continue;
                    }
                    self.slides.push(Slide {
                        ty: String::from(ty),
                        tmdb,
                        title: String::from(s(v, "title")),
                        year: i(v, "year"),
                        poster: String::from(s(v, "poster")),
                        back: ui::tmdb_size(s(v, "backdrop"), "w1280"),
                        big: String::new(),
                        logo: String::new(),
                        line: line_of(v),
                        asked: false,
                        answered: false,
                        dead: false,
                    });
                }
            }
            self.ask(cx, 0);
            self.ask(cx, 1);
            cx.redraw();
            return;
        }
        if tag >= PAGE {
            if let Some(sl) = self.slides.get_mut((tag - PAGE) as usize) {
                sl.answered = true;
                if let Some(p) = res.json.get("page").filter(|_| res.ok()) {
                    if let Some(l) = p.get("logo") {
                        sl.logo = String::from(s(l, "url"));
                    }
                    let b = s(p, "backdrop");
                    if !b.is_empty() {
                        sl.big = ui::tmdb_size(b, "w1280");
                    }
                }
            }
            cx.redraw();
        }
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        match tag {
            NEXT_T => {
                self.next_t = 0;
                self.want = true;
            }
            CLOCK_T => self.tick_clock(cx),
            _ => {}
        }
        cx.redraw();
    }
    fn on_hidden(&mut self, cx: &mut Cx) {
        cx.back(); // back from another app: where you were, not a slideshow
    }
    fn leave(&mut self, cx: &mut Cx) {
        cx.cancel(self.next_t);
        cx.cancel(self.clock_t);
    }
}

// ---------- Settings (under Who’s watching?, profiles.rs): this TV’s own choices ----------
pub struct Settings {
    sid: u32,
    /// 0: the screensaver's wait, 1: Try it now, 2: hide spoilers, 3: Check for updates.
    row: usize,
    col: usize,
    /// On the spoiler row: the right one of its two choices.
    hide: bool,
    /// How the update is going, beside its button.
    status: String,
    /// Checking, or a newer version is on its way: OK waits.
    busy: bool,
    lit: Lit,
    shown: ui::Ease,
}
impl Settings {
    pub fn new(cx: &mut Cx) -> Settings {
        let col = match minutes() {
            0 => 0,
            15 => 2,
            _ => 1,
        };
        Settings { sid: cx.sid(), row: 0, col, hide: crate::shield::on(), status: String::new(), busy: false, lit: Lit::default(), shown: ui::Ease::at(0.0) }
    }
}
impl Screen for Settings {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn overlay(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 12.0);
        cx.g.fill(SCREEN, ui::deep().alpha(0.9 * a));
        cx.g.push_alpha(a);
        let r = rect(460.0, 50.0 + 20.0 * (1.0 - a), 1000.0, 980.0);
        // The look of Who's watching?, which it opens over (ui::cut_button).
        cx.g.cut(r, 40.0, ui::deep().mix(ui::curtain(), 0.6));
        cx.g.cut_ring(r, 40.0, 2.0, ui::edge(0.2));
        let x = r.x + 64.0;
        let inner = r.w - 128.0;
        let (head, text) = (display(32.0, 700), display(26.0, 500));
        cx.tx.draw(&mut cx.g, display(48.0, 700), t!("Settings"), x, r.y + 40.0, ui::paper());
        cx.tx.draw(&mut cx.g, head, t!("Screensaver"), x, r.y + 122.0, ui::paper());
        cx.tx.para(&mut cx.g, text, t!("When this TV sits on a menu, it shows pictures from the library. OK opens the title; any other button takes you back."),
            x, r.y + 168.0, inner, 2, 36.0, ui::dust());
        let saved = match minutes() {
            0 => 0,
            15 => 2,
            _ => 1,
        };
        let labels = [String::from(t!("Off")), t!("{0} min", "5"), t!("{0} min", "15")];
        self.lit.focus(match self.row {
            0 => self.col as u64 + 1,
            2 => 20 + self.hide as u64,
            n => 9 + n as u64,
        });
        self.lit.step(cx);
        let f = ui::cut_font(true);
        let button = |cx: &mut Cx, x: f32, y: f32, w: f32, label: &str, lit: f32, ticked: bool| {
            let r = rect(x, r.y + y, libm::roundf(w), ui::FOOT_H);
            ui::cut_button(cx, r, label, lit, ticked);
            // The accent's line, under what has focus.
            cx.g.fill(rect(r.x, r.b() + 10.0, r.w, 4.0), ui::bulb().alpha(lit));
        };
        for (n, l) in labels.iter().enumerate() {
            button(cx, x + n as f32 * 200.0, 262.0, 180.0, l, self.lit.get(n as u64 + 1), n == saved);
        }
        let tl = t!("Try it now");
        let w = ui::pill_w(cx, tl, f, 34.0, 220.0);
        button(cx, r.r() - 64.0 - w, 262.0, w, tl, self.lit.get(10), false);

        cx.g.fill(rect(x, r.y + 382.0, inner, 2.0), ui::edge(0.2));
        cx.tx.draw(&mut cx.g, head, t!("Spoilers"), x, r.y + 410.0, ui::paper());
        cx.tx.para(&mut cx.g, text, t!("Hides the pictures and descriptions of episodes you haven’t got to yet, on this TV."), x, r.y + 456.0, inner, 2, 36.0, ui::dust());
        let hiding = crate::shield::on();
        for (n, l) in [t!("Show everything"), t!("Hide spoilers")].iter().enumerate() {
            button(cx, x + n as f32 * 350.0, 552.0, 330.0, l, self.lit.get(20 + n as u64), (n == 1) == hiding);
        }

        cx.g.fill(rect(x, r.y + 672.0, inner, 2.0), ui::edge(0.2));
        cx.tx.draw(&mut cx.g, head, t!("Updates"), x, r.y + 700.0, ui::paper());
        cx.tx.para(&mut cx.g, text, t!("Lilin updates itself while nobody is using it."), x, r.y + 746.0, inner, 1, 36.0, ui::dust());
        let ul = t!("Check for updates");
        let w = ui::pill_w(cx, ul, f, 34.0, 220.0);
        button(cx, x, 814.0, w, ul, self.lit.get(12), false);
        if !self.status.is_empty() {
            let sx = x + w + 30.0;
            let max = r.r() - 64.0 - sx;
            let n = cx.tx.wrap(text, &self.status, max, 3).len() as f32;
            cx.tx.para(&mut cx.g, text, &self.status, sx, r.y + 851.0 - n * 17.0, max, 3, 34.0, ui::paper());
        }
        cx.g.pop_alpha();
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        match k.code {
            key::LEFT if self.row == 0 => self.col = self.col.saturating_sub(1),
            key::RIGHT if self.row == 0 && self.col + 1 < CHOICES.len() => self.col += 1,
            // Off · 5 min · 15 min, then Try it now: one line.
            key::RIGHT if self.row == 0 => self.row = 1,
            key::LEFT if self.row == 1 => self.row = 0,
            key::LEFT if self.row == 2 => self.hide = false,
            key::RIGHT if self.row == 2 => self.hide = true,
            key::DOWN => self.row = if self.row < 2 { 2 } else { 3 },
            key::UP => self.row = if self.row == 3 { 2 } else { 0 },
            key::ENTER if self.row == 2 => crate::shield::set(self.hide),
            key::ENTER if self.row == 3 => {
                if !self.busy {
                    self.busy = true;
                    self.status = String::from(t!("Checking…"));
                    cx.get("/api/tv/version", self.sid, VERSION);
                }
            }
            key::ENTER if self.row == 0 => {
                host::save(KEY, CHOICES[self.col]);
                arm(cx);
            }
            key::ENTER => {
                let sv = Saver::new(cx);
                cx.nav.push(Nav::Replace(Box::new(sv)));
            }
            key::BACK => cx.back(),
            key::LEFT | key::RIGHT => {}
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if tag != VERSION {
            return;
        }
        self.busy = false;
        self.status = String::from(if !res.ok() {
            t!("Couldn’t check. Try again in a moment.")
        } else {
            // The Android app itself first: installing it starts everything over anyway.
            match host::update_android(updates::android(&res)) {
                2 => {
                    self.busy = true;
                    t!("Getting the new version…")
                }
                _ if cx.updates.newer(&res) => {
                    self.busy = true;
                    updates::restart(false, true);
                    cx.timer(12_000.0, self.sid, SLOW_T);
                    t!("Updating…")
                }
                1 => t!("A new version installs by itself when you leave Lilin."),
                _ => t!("You have the newest version."),
            }
        });
        cx.redraw();
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        // Still here: the new version couldn't be fetched, so this one carries on.
        if tag == SLOW_T {
            self.busy = false;
            self.status = String::from(t!("The update didn’t download"));
            cx.redraw();
        }
    }
    /// The Android app downloading and installing its new version (host.js app_update).
    fn on_av(&mut self, cx: &mut Cx, kind: i32, value: f64, text: &str) {
        if kind != 11 {
            return;
        }
        self.busy = matches!(text, "progress" | "allow");
        self.status = match text {
            "progress" => alloc::format!("{} {}%", t!("Getting the new version…"), value as i64),
            "later" => String::from(t!("A new version installs by itself when you leave Lilin.")),
            "installing" => String::from(t!("Confirm with Install on the screen that opens.")),
            "allow" => String::from(t!("Turn on Lilin in the list that opened, then press Back. The update carries on by itself.")),
            "allow-manual" => String::from(t!("In the TV’s settings, allow Lilin to install unknown apps (often under Device preferences → Security). Then update again.")),
            "denied" => String::from(t!("The update was not installed")),
            _ => String::from(t!("The update didn’t download")),
        };
        cx.redraw();
    }
}
