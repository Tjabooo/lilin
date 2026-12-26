//! Lilin's Samsung TV app, in Rust. host.js (public/tv-rs) loads this as WebAssembly 1.0 (the 2020 TV runs
//! Chrome 69) and gives it a WebGL canvas, fetch, timers, storage and AVPlay. Rust keeps every screen's state,
//! handles the remote, talks to the Lilin API, and draws each frame as one vertex buffer.
//! Frames are drawn only when something changed or is moving; a still screen costs nothing.
#![no_std]
extern crate alloc;

pub mod gfx;
pub mod health;
pub mod host;
pub mod i18n;
pub mod img;
pub mod logic;
mod notices;
mod phone;
pub mod platform;
pub mod pointer;
pub mod screens;
pub mod shield;
pub mod sleep;
pub mod stinger;
pub mod subs;
pub mod text;
pub mod theme;
pub mod ui;
pub mod updates;
pub mod util;

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use gfx::Gfx;
use img::Images;
use pointer::{Hit, Tap};
use serde_json::Value;
use text::Text;

#[global_allocator]
static ALLOC: dlmalloc::GlobalDlmalloc = dlmalloc::GlobalDlmalloc;

#[panic_handler]
fn panic(info: &core::panic::PanicInfo) -> ! {
    let msg = alloc::format!("panic: {}", info);
    host::console(&msg);
    host::old_app();
    core::arch::wasm32::unreachable()
}

// ---------- keys ----------
pub mod key {
    pub const LEFT: i32 = 37;
    pub const UP: i32 = 38;
    pub const RIGHT: i32 = 39;
    pub const DOWN: i32 = 40;
    pub const ENTER: i32 = 13;
    pub const BACK: i32 = 10009;
    pub const BACKSPACE: i32 = 8;
    pub const ESC: i32 = 27;
    /// Android's DPAD_CENTER (the Fire TV remote's Select) when a WebView passes it on as it is: OK.
    pub const SELECT: i32 = 23;
    pub const PLAYPAUSE: i32 = 10252;
    pub const PLAY: i32 = 415;
    pub const PAUSE: i32 = 19;
    pub const STOP: i32 = 413;
    pub const FF: i32 = 417;
    pub const RW: i32 = 412;
    /// The remote's Menu (≡) key: Samsung's Tools code; the Android app sends Menu as it (MainActivity), and a
    /// keyboard's ContextMenu (93) counts too.
    pub const MENU: i32 = 10135;
}

#[derive(Clone, Copy)]
pub struct Key {
    /// Back, Backspace and Escape all arrive as BACK here.
    pub code: i32,
    pub raw: i32,
    /// The character typed on a real keyboard (or the remote's digits), if any.
    pub ch: Option<char>,
}
impl Key {
    pub fn is_arrow(&self) -> bool {
        matches!(self.code, key::LEFT | key::RIGHT | key::UP | key::DOWN)
    }
}

// ---------- the network ----------
pub struct Res {
    pub status: i32,
    pub body: String,
    pub json: Value,
}
impl Res {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
    pub fn error(&self) -> String {
        if self.status == 0 {
            // The request never got an answer: the browser's own words ("Failed to fetch") mean nothing on a TV.
            return String::from(t!("No connection"));
        }
        let e = util::s(&self.json, "error");
        if !e.is_empty() {
            return String::from(e);
        }
        t!("Lilin answered {0}.", self.status.to_string())
    }
    pub fn done() -> Res {
        Res { status: 200, body: String::new(), json: Value::Null }
    }
}

#[derive(Clone, Copy)]
pub enum Route {
    Screen(u32, u32),
    App(AppJob, u32),
}
#[derive(Clone, Copy, PartialEq)]
pub enum AppJob {
    Library,
    Progress,
    Downloads,
    Genres,
    Redraw,
    Toast,
    Ignore,
    Notices,
    NoticeSeen,
    /// Something to open from someone's phone? (phone.rs)
    Phone,
    /// Something typed on someone's phone for the search field? (phone.rs)
    Typed,
    /// A newer version of this app on the server? (updates.rs)
    Update,
    UpdateTick,
    /// The library screensaver's idle check (screens/screensaver.rs).
    Idle,
}

pub enum Nav {
    Push(Box<dyn Screen>),
    Back,
    Replace(Box<dyn Screen>),
    Reset(Box<dyn Screen>),
}

pub trait Screen {
    fn sid(&self) -> u32;
    fn draw(&mut self, cx: &mut Cx);
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool;
    /// A click with a pointer (pointer.rs): move the focus to what was hit, and say what to press on it.
    fn tap(&mut self, _cx: &mut Cx, _hit: Hit) -> Tap {
        Tap::Done
    }
    /// The pointer moved (a video shows its controls).
    fn pointed(&mut self, _cx: &mut Cx) {}
    /// The pointer's wheel is Up and Down here. Not over a video, where they change channel or open something.
    fn wheels(&self) -> bool {
        !self.video()
    }
    fn on_http(&mut self, _cx: &mut Cx, _tag: u32, _res: Res) {}
    fn on_timer(&mut self, _cx: &mut Cx, _tag: u32) {}
    fn on_av(&mut self, _cx: &mut Cx, _kind: i32, _value: f64, _text: &str) {}
    fn on_hidden(&mut self, _cx: &mut Cx) {}
    /// What has the focus has more to do than OK: host.js then waits to see whether OK is held (Key MENU) or let go (OK).
    fn holds(&self) -> bool {
        false
    }
    /// Leaving for good (popped, replaced or reset).
    fn leave(&mut self, _cx: &mut Cx) {}
    /// Back on top after the screen above it closed.
    fn refresh(&mut self, _cx: &mut Cx) {}
    /// What's in this screen's search field: a phone may type in it (phone.rs), and `typed` hears what.
    fn typing(&self) -> Option<&str> {
        None
    }
    fn typed(&mut self, _cx: &mut Cx, _text: &str) {}
    /// Drawn over the screen below it (dialogs).
    fn overlay(&self) -> bool {
        false
    }
    /// The page is see-through (a video plays under it).
    fn video(&self) -> bool {
        false
    }
    fn is_home(&self) -> bool {
        false
    }
    /// A browse screen (a menu, never the player): the library screensaver may take over when it sits idle.
    fn idle_ok(&self) -> bool {
        false
    }
    /// The app may start over with a newer version while this is on top and nobody is using it (updates.rs).
    fn calm(&self) -> bool {
        self.idle_ok() || self.passive()
    }
    /// Who's watching?: starting over comes back to it, not in as the last profile.
    fn picker(&self) -> bool {
        false
    }
    /// Closing it leaves the screen below as it was (no `refresh`): the screensaver.
    fn passive(&self) -> bool {
        false
    }
}

// ---------- shared state ----------
pub struct Owned {
    pub films: BTreeMap<String, usize>,
    pub shows: BTreeMap<String, usize>,
    pub show_ids: BTreeMap<String, usize>,
}
pub struct State {
    pub me: Value,
    pub library: Vec<Value>,
    pub shows: Vec<Value>,
    pub progress: Value,
    /// Titles taken out of Continue watching (title key -> when), from /api/me/progress.
    pub continue_hidden: Value,
    /// Episodes finished at some point, per show ("tv:1399" -> ["1:2", …]), from /api/me/progress.
    pub seen: Value,
    /// The last episode finished of each show ("tv:1399" -> { season, episode, at }), from /api/me/progress.
    pub finished: Value,
    /// Shows they may have fallen asleep in ("tv:1399" -> { season, episode, time, episodes }), screens/doze.rs.
    pub doze: Value,
    pub genres: Vec<Value>,
    pub pending: Vec<logic::Pending>,
    pub focus_pending: bool,
    pub version: u64,
    owned: Option<(u64, Owned)>,
    /// Live TV's name (the owner picks it) and what the guide and the player share.
    pub live_name: String,
    /// The server has Live TV parked (LIVE_TV=off): no Live TV in the bar.
    pub live_off: bool,
    /// The server wants to hear how videos play on this TV (health.rs).
    pub tv_reports: bool,
    pub live: screens::live::LiveState,
}
impl State {
    pub fn owned(&mut self) -> &Owned {
        if self.owned.as_ref().map(|o| o.0) != Some(self.version) {
            let mut films = BTreeMap::new();
            let mut shows = BTreeMap::new();
            let mut show_ids = BTreeMap::new();
            for (n, x) in self.library.iter().enumerate() {
                if !util::has(x, "season") {
                    let t = util::id(x, "tmdbId");
                    if !t.is_empty() && t != "0" {
                        films.entry(t).or_insert(n);
                    }
                } else if !util::s(x, "show").is_empty() {
                    show_ids.insert(String::from(util::s(x, "show")), n);
                }
            }
            for (n, sh) in self.shows.iter().enumerate() {
                let sid = util::s(sh, "id");
                if !show_ids.contains_key(sid) {
                    continue;
                }
                let t = util::id(sh, "tmdbId");
                if !t.is_empty() {
                    shows.insert(t, n);
                }
                if let Some(num) = sid.strip_prefix("tv-") {
                    shows.insert(String::from(num), n);
                }
            }
            self.owned = Some((self.version, Owned { films, shows, show_ids }));
        }
        &self.owned.as_ref().unwrap().1
    }
    pub fn show(&self, id: &str) -> Option<&Value> {
        self.shows.iter().find(|s| util::s(s, "id") == id)
    }
    pub fn file(&self, id: &str) -> Option<&Value> {
        self.library.iter().find(|f| util::s(f, "id") == id)
    }
    pub fn is_owner(&self) -> bool {
        self.me.get("isOwner").and_then(|v| v.as_bool()) == Some(true)
    }
    pub fn can_download(&self) -> bool {
        self.me.get("canDownload").and_then(|v| v.as_bool()) != Some(false)
    }
    pub fn setting(&self, k: &str) -> &str {
        self.me.get("settings").map(|s| util::s(s, k)).unwrap_or("")
    }
    /// Finished this episode of the show (TMDB id) at some point, on any device?
    pub fn seen_episode(&self, tmdb: i64, season: i64, episode: i64) -> bool {
        let key = alloc::format!("tv:{}", tmdb);
        let want = alloc::format!("{}:{}", season, episode);
        self.seen.get(&key).and_then(|v| v.as_array()).is_some_and(|l| l.iter().any(|x| x.as_str() == Some(want.as_str())))
    }
    pub fn genre_names(&self, tv: bool, ids: &[Value]) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for gid in ids {
            let Some(gid) = gid.as_i64() else { continue };
            for g in &self.genres {
                if util::i(g, if tv { "tv" } else { "movie" }) == Some(gid) {
                    let n = String::from(util::s(g, "name"));
                    if !out.contains(&n) {
                        out.push(n);
                    }
                }
            }
        }
        out
    }
}

struct Join {
    left: u32,
    then: Option<(u32, u32)>,
}

pub const TOKEN_KEY: &str = "lilin:tv-session";
/// What this person finished on this TV. (One list for the whole TV until 2026-12-25: a show then opened where somebody
/// else had got to. That list is left alone: nobody can say whose it was.)
pub fn watched_key(cx: &Cx) -> String {
    alloc::format!("lilin:tv-watched:{}", util::id(&cx.state.me, "id"))
}
/// The same as `logic::start_episode` wants it, with the server's own "last finished" for this person on top.
pub fn watched(cx: &Cx, seasons: &[logic::Season]) -> Value {
    let mut all: Value = host::load(&watched_key(cx)).and_then(|w| serde_json::from_str(&w).ok()).filter(|w: &Value| w.is_object()).unwrap_or(Value::Object(Default::default()));
    for e in seasons.iter().flat_map(|s| s.episodes.iter()) {
        let Some(fin) = logic::title_key(e).and_then(|k| cx.state.finished.get(k.as_str())).filter(|x| x.is_object()) else { continue };
        if util::i(fin, "season") == util::i(e, "season") && util::i(fin, "episode") == util::i(e, "episode") {
            let r = logic::progress_ref(e);
            let at = util::f(fin, "at").unwrap_or(0.0);
            if all.get(r.as_str()).and_then(|v| v.as_f64()).unwrap_or(0.0) < at {
                all[r.as_str()] = Value::from(at);
            }
        }
    }
    all
}

pub struct Cx {
    pub server: String,
    pub g: Gfx,
    pub tx: Text,
    pub im: Images,
    /// The pointer, and what it can click (pointer.rs).
    pub point: pointer::Pointer,
    pub now: f64,
    /// Seconds since the last frame (for easing).
    pub dt: f32,
    pub state: State,
    next_sid: u32,
    reqs: BTreeMap<u32, Route>,
    next_req: u32,
    timers: BTreeMap<u32, Route>,
    next_timer: u32,
    joins: BTreeMap<u32, Join>,
    next_join: u32,
    pub nav: Vec<Nav>,
    mail: Vec<(u32, u32, Res)>,
    dirty: bool,
    /// Something is moving: draw the next frame too.
    pub moving: bool,
    /// Something slow and endless is moving (an unknown-progress stripe): redraw at a calm rate.
    pub ambient: bool,
    /// Something is being waited for: since when, and when that was last drawn (ui::waiting).
    pub wait: (f64, f64),
    toast: Option<(String, f64)>,
    pub auto_chain: u32,
    /// Where the last button was pressed in the video that's being swapped for another copy of itself (player.rs).
    pub touch: Option<Option<(f64, f64)>>,
    /// The next player opens straight after another episode: its number and name fill the screen meanwhile.
    pub next_card: bool,
    /// How subtitles look (subs.rs).
    pub subs: subs::Look,
    /// Films whose sharper version playback already moved to (or tried) this session (player.rs).
    pub upgraded: Vec<String>,
    pub hidden: bool,
    /// The screen on top (screens that poll check they're the one showing).
    pub top: u32,
    /// When someone last pressed a key or the screen changed (screens/screensaver.rs).
    pub idle: screens::screensaver::Idle,
    /// When Back on the first screen last asked "Press Back again to leave Lilin" (0 = not asked).
    leave_asked: f64,
    pub updates: updates::Updates,
    /// The sleep timer (the player's button), across episodes.
    pub sleep: sleep::Sleep,
}

impl Cx {
    pub fn sid(&mut self) -> u32 {
        self.next_sid += 1;
        self.next_sid
    }
    pub fn redraw(&mut self) {
        if !self.dirty {
            self.dirty = true;
            host::frame();
        }
    }
    pub fn token(&self) -> Option<String> {
        host::load(TOKEN_KEY)
    }
    fn request(&mut self, method: &str, path: &str, body: Option<&Value>, route: Route) -> u32 {
        let token = self.token();
        self.request_as(method, path, body, route, token)
    }
    fn request_as(&mut self, method: &str, path: &str, body: Option<&Value>, route: Route, token: Option<String>) -> u32 {
        self.next_req += 1;
        let id = self.next_req;
        self.reqs.insert(id, route);
        let mut headers = alloc::format!("X-Lilin-TV: 1\nX-Lilin-Lang: {}\n", if platform::swedish() { "sv" } else { "en" });
        // This TV's device key (profiles added for it from elsewhere: screens/profiles.rs).
        if let Some(d) = host::load(screens::profiles::DEVICE_KEY) {
            if !d.is_empty() {
                headers.push_str("X-Lilin-TV-Device: ");
                headers.push_str(&d);
                headers.push('\n');
            }
        }
        if let Some(t) = token {
            if t != "home" && !t.is_empty() {
                headers.push_str("X-Lilin-Session: ");
                headers.push_str(&t);
                headers.push('\n');
            }
        }
        let body = match body {
            Some(b) => {
                headers.push_str("Content-Type: application/json\n");
                serde_json::to_string(b).unwrap_or_default()
            }
            None => String::new(),
        };
        let url = if path.starts_with("http") { String::from(path) } else { alloc::format!("{}{}", self.server, path) };
        host::fetch(id, method, &url, &headers, &body);
        id
    }
    pub fn get(&mut self, path: &str, sid: u32, tag: u32) {
        self.request("GET", path, None, Route::Screen(sid, tag));
    }
    pub fn post(&mut self, path: &str, body: Value, sid: u32, tag: u32) {
        self.request("POST", path, Some(&body), Route::Screen(sid, tag));
    }
    /// Fire and forget, as another profile on this TV (its session token).
    pub fn post_as(&mut self, path: &str, token: &str) {
        self.request_as("POST", path, Some(&Value::Object(Default::default())), Route::App(AppJob::Ignore, 0), Some(String::from(token)));
    }
    /// Fire and forget.
    pub fn post_quiet(&mut self, path: &str, body: Value) {
        self.request("POST", path, Some(&body), Route::App(AppJob::Ignore, 0));
    }
    pub fn timer(&mut self, ms: f64, sid: u32, tag: u32) -> u32 {
        self.next_timer += 1;
        let id = self.next_timer;
        self.timers.insert(id, Route::Screen(sid, tag));
        host::timer(id, ms);
        id
    }
    pub fn cancel(&mut self, id: u32) {
        if id != 0 && self.timers.remove(&id).is_some() {
            host::untimer(id);
        }
    }
    fn app_timer(&mut self, ms: f64, job: AppJob) -> u32 {
        self.next_timer += 1;
        let id = self.next_timer;
        self.timers.insert(id, Route::App(job, 0));
        host::timer(id, ms);
        id
    }
    /// Somebody else is in: nothing of the last person's stays, not even an answer still on its way (with no connection
    /// the new one never came, and the old resume points stood there under the new name).
    pub fn forget_person(&mut self) {
        self.reqs.retain(|_, r| !matches!(r, Route::App(AppJob::Library | AppJob::Progress | AppJob::Downloads, _)));
        let st = &mut self.state;
        for v in [&mut st.progress, &mut st.continue_hidden, &mut st.seen, &mut st.finished] {
            *v = Value::Object(Default::default());
        }
        st.doze = Value::Null;
        st.library.clear();
        st.shows.clear();
        st.pending.clear();
        st.live.sub_lang = None;
        self.upgraded.clear();
        self.touch = None;
        self.next_card = false;
    }
    /// Library, resume points and downloads; `then` hears about it when all three are in.
    pub fn load_library(&mut self, then: Option<(u32, u32)>) {
        self.next_join += 1;
        let j = self.next_join;
        self.joins.insert(j, Join { left: 3, then });
        self.request("GET", "/api/library", None, Route::App(AppJob::Library, j));
        self.request("GET", "/api/me/progress", None, Route::App(AppJob::Progress, j));
        self.request("GET", "/api/downloads", None, Route::App(AppJob::Downloads, j));
    }
    /// Just the downloads (what's on its way).
    pub fn load_pending(&mut self, then: Option<(u32, u32)>) {
        self.next_join += 1;
        let j = self.next_join;
        self.joins.insert(j, Join { left: 1, then });
        self.request("GET", "/api/downloads", None, Route::App(AppJob::Downloads, j));
    }
    pub fn load_genres(&mut self, then: Option<(u32, u32)>) {
        self.next_join += 1;
        let j = self.next_join;
        self.joins.insert(j, Join { left: 1, then });
        self.request("GET", "/api/discover/genres", None, Route::App(AppJob::Genres, j));
    }
    fn joined(&mut self, j: u32) {
        let finished = match self.joins.get_mut(&j) {
            Some(join) => {
                join.left = join.left.saturating_sub(1);
                join.left == 0
            }
            None => false,
        };
        if finished {
            if let Some(Join { then: Some((sid, tag)), .. }) = self.joins.remove(&j) {
                self.mail.push((sid, tag, Res::done()));
            }
        }
    }
    pub fn push(&mut self, s: Box<dyn Screen>) {
        self.nav.push(Nav::Push(s));
    }
    pub fn back(&mut self) {
        self.nav.push(Nav::Back);
    }
    pub fn toast(&mut self, s: &str) {
        self.toast = Some((String::from(s), self.now));
        self.app_timer(3800.0, AppJob::Toast);
        self.redraw();
    }
    pub fn picture(&mut self, url: &str) -> Option<img::Got> {
        self.im.get(url, self.now)
    }
}

// ---------- the app ----------
pub struct App {
    pub cx: Cx,
    stack: Vec<Box<dyn Screen>>,
    last_frame: f64,
    ambient_timer: bool,
    inbox: notices::Inbox,
    phone: phone::Phone,
    typing: phone::Typing,
    video: bool,
    pace: Pace,
}

/// How smoothly the menus move on this TV: the time between frames and the app's own share of it, in whole ms. Told to
/// the server's log once per start (TV_REPORTS), because a real Fire TV is the only place to find that out.
struct Pace {
    gap: [u16; 200],
    own: [u16; 200],
    n: u32,
}
impl Pace {
    const FRAMES: u32 = 900;
    fn add(&mut self, cx: &mut Cx, gap: f64, own: f64) {
        if !cx.state.tv_reports || self.n >= Self::FRAMES {
            return;
        }
        self.n += 1;
        self.gap[(gap.max(0.0) as usize).min(199)] += 1;
        self.own[(own.max(0.0) as usize).min(199)] += 1;
        if self.n == Self::FRAMES {
            let at = |h: &[u16; 200], share: f32| {
                let mut left = (Self::FRAMES as f32 * share) as i32;
                h.iter().position(|c| { left -= *c as i32; left < 0 }).unwrap_or(199)
            };
            let (g, o) = (&self.gap, &self.own);
            let what = alloc::format!("nothing, this is how the menus move: ms per frame {} typical, {} worst tenth, {} worst hundredth; of that the app {}, {}, {}",
                at(g, 0.5), at(g, 0.9), at(g, 0.99), at(o, 0.5), at(o, 0.9), at(o, 0.99));
            cx.post_quiet("/api/client/report", serde_json::json!({ "kind": "tv-pace", "detail": what }));
        }
    }
}

static mut APP: Option<App> = None;

#[allow(static_mut_refs)]
fn app() -> &'static mut App {
    unsafe { APP.as_mut().unwrap() }
}

impl App {
    /// Delivers queued results and applies navigation until nothing is left.
    fn settle(&mut self) {
        for _ in 0..64 {
            if !self.cx.mail.is_empty() {
                let mail = core::mem::take(&mut self.cx.mail);
                for (sid, tag, res) in mail {
                    if let Some(i) = self.stack.iter().position(|s| s.sid() == sid) {
                        let s = &mut self.stack[i];
                        s.on_http(&mut self.cx, tag, res);
                    }
                }
                continue;
            }
            if self.cx.nav.is_empty() {
                break;
            }
            let nav = core::mem::take(&mut self.cx.nav);
            for n in nav {
                self.apply(n);
            }
        }
        let top = self.stack.last().map(|s| s.sid()).unwrap_or(0);
        if top != self.cx.top {
            self.cx.idle.from = self.cx.now; // a new screen: the screensaver's wait starts over
        }
        self.cx.top = top;
        let browsing = !self.cx.hidden && self.stack.last().is_some_and(|s| s.idle_ok());
        self.inbox.browsing(&mut self.cx, browsing);
        // A menu, or the screensaver over one, with somebody's profile in.
        let phone = !self.cx.hidden && self.stack.last().is_some_and(|s| s.idle_ok() || s.passive()) && !self.stack.iter().any(|s| s.picker());
        self.phone.listening(&mut self.cx, phone);
        let field = if self.cx.hidden { None } else { self.stack.last().and_then(|s| s.typing()) };
        self.typing.listening(&mut self.cx, field);
        let video = self.stack.last().map(|s| s.video()).unwrap_or(false);
        if video != self.video {
            self.video = video;
            host::see_through(video);
            self.cx.im.video(video);
        }
        self.cx.redraw();
    }
    fn apply(&mut self, n: Nav) {
        match n {
            Nav::Push(s) => self.stack.push(s),
            Nav::Back => {
                if self.stack.len() <= 1 {
                    // Leaving is deliberate: a stray Back on the first screen only asks, the second one leaves.
                    if self.cx.leave_asked > 0.0 && self.cx.now - self.cx.leave_asked < 3600.0 {
                        self.cx.leave_asked = 0.0;
                        host::quit();
                    } else {
                        self.cx.leave_asked = self.cx.now;
                        self.cx.toast(t!("Press Back again to leave Lilin"));
                    }
                    return;
                }
                let mut passive = false;
                if let Some(mut s) = self.stack.pop() {
                    passive = s.passive();
                    s.leave(&mut self.cx);
                }
                if let Some(t) = self.stack.last_mut() {
                    if !passive {
                        t.refresh(&mut self.cx);
                    }
                }
            }
            Nav::Replace(s) => {
                if let Some(mut old) = self.stack.pop() {
                    old.leave(&mut self.cx);
                }
                self.stack.push(s);
            }
            Nav::Reset(s) => {
                while let Some(mut old) = self.stack.pop() {
                    old.leave(&mut self.cx);
                }
                self.stack.push(s);
            }
        }
    }

    fn frame(&mut self, t: f64) {
        let (began, gap) = (host::time(), if self.last_frame > 0.0 { t - self.last_frame } else { 0.0 });
        let cx = &mut self.cx;
        cx.now = t;
        let dt = if self.last_frame > 0.0 { ((t - self.last_frame) / 1000.0) as f32 } else { 1.0 / 60.0 };
        // After a pause the first step is a normal one, so easing starts smoothly instead of jumping.
        // (That's last_frame = 0. A slow TV's long frames step the time they took, so nothing moves in slow motion there.)
        cx.dt = dt.clamp(0.001, 0.07);
        self.last_frame = t;
        cx.dirty = false;
        cx.im.frame += 1;
        for _attempt in 0..2 {
            let cx = &mut self.cx;
            cx.moving = false;
            cx.ambient = false;
            cx.im.fading = false;
            cx.tx.redo = false;
            cx.g.begin();
            let n = self.stack.len();
            if n >= 2 && self.stack[n - 1].overlay() {
                let video = self.stack[n - 2].video();
                if video {
                    theme::dark();
                }
                self.stack[n - 2].draw(&mut self.cx);
                if video {
                    theme::undark();
                }
            }
            let video = self.stack.last().map(|s| s.video()).unwrap_or(false);
            if video {
                theme::dark();
            }
            if let Some(s) = self.stack.last_mut() {
                self.cx.point.cover(s.sid());
                s.draw(&mut self.cx);
            }
            if !self.inbox.up() {
                pointer::draw(&mut self.cx);
            }
            ui::toast(&mut self.cx);
            self.inbox.draw(&mut self.cx);
            if video {
                theme::undark();
            }
            if !self.cx.tx.redo {
                break;
            }
        }
        let cx = &mut self.cx;
        host::draw(&cx.g.v, cx.g.quads, &cx.g.b);
        cx.im.pump();
        if gap > 0.0 && !self.stack.iter().any(|s| s.video()) {
            self.pace.add(cx, gap, host::time() - began);
        }
        if cx.moving || cx.im.fading {
            cx.redraw();
        } else if cx.ambient && !self.ambient_timer {
            self.ambient_timer = true;
            cx.app_timer(66.0, AppJob::Redraw);
        }
        if !cx.moving {
            self.last_frame = 0.0;
        }
    }

    fn app_job(&mut self, job: AppJob, j: u32, res: Option<Res>) {
        let idle_ok = self.stack.last().map(|s| s.idle_ok()).unwrap_or(false);
        let calm = self.stack.last().is_some_and(|s| s.calm());
        let picker = self.stack.iter().any(|s| s.picker());
        let first = self.stack.len() == 1;
        let playing = self.stack.iter().any(|s| s.video());
        let cx = &mut self.cx;
        match job {
            AppJob::Library => {
                if let Some(r) = res {
                    if r.ok() {
                        cx.state.library = util::arr(&r.json, "items").to_vec();
                        cx.state.shows = util::arr(&r.json, "shows").to_vec();
                        cx.state.version += 1;
                    }
                }
                cx.joined(j);
            }
            AppJob::Progress => {
                if let Some(r) = res {
                    if r.ok() {
                        cx.state.progress = r.json.get("progress").cloned().unwrap_or(Value::Object(Default::default()));
                        cx.state.continue_hidden = r.json.get("hidden").cloned().unwrap_or(Value::Object(Default::default()));
                        cx.state.seen = r.json.get("seen").cloned().unwrap_or(Value::Object(Default::default()));
                        cx.state.finished = r.json.get("finished").cloned().unwrap_or(Value::Object(Default::default()));
                        screens::doze::take(cx, r.json.get("doze"));
                    }
                }
                cx.joined(j);
            }
            AppJob::Downloads => {
                if let Some(r) = res {
                    cx.state.pending = if r.ok() { logic::pending_titles(util::arr(&r.json, "items")) } else { Vec::new() };
                }
                cx.joined(j);
            }
            AppJob::Genres => {
                if let Some(r) = res {
                    if r.ok() {
                        cx.state.genres = util::arr(&r.json, "genres").to_vec();
                    }
                }
                cx.joined(j);
            }
            AppJob::Redraw => {
                self.ambient_timer = false;
                cx.redraw();
            }
            AppJob::Toast => {
                if let Some((_, at)) = &cx.toast {
                    if host::time() - *at > 3500.0 {
                        cx.redraw();
                    }
                }
            }
            AppJob::Ignore => {}
            AppJob::Notices | AppJob::NoticeSeen => self.inbox.update(cx, job, res),
            AppJob::Phone => {
                let over = self.stack.last().is_some_and(|s| s.passive());
                self.phone.update(cx, res, over);
            }
            AppJob::Typed => {
                if let Some(top) = self.stack.last_mut() {
                    self.typing.update(cx, res, top.as_mut());
                }
            }
            AppJob::Update => {
                if let Some(r) = res {
                    let mut u = core::mem::take(&mut cx.updates);
                    u.answer(cx, &r, calm, first, picker);
                    cx.updates = u;
                }
            }
            AppJob::UpdateTick => {
                let mut u = core::mem::take(&mut cx.updates);
                u.tick(cx, calm, playing);
                cx.updates = u;
            }
            AppJob::Idle => screens::screensaver::fire(cx, idle_ok),
        }
    }
}

// ---------- what host.js calls ----------
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n);
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

#[no_mangle]
pub extern "C" fn scratch() -> *const f64 {
    core::ptr::addr_of!(host::SCRATCH) as *const f64
}

fn take(p: *mut u8, n: usize) -> String {
    if n == 0 || p.is_null() {
        return String::new();
    }
    let v = unsafe { Vec::from_raw_parts(p, n, n) };
    match String::from_utf8(v) {
        Ok(s) => s,
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    }
}

#[no_mangle]
pub extern "C" fn start(p: *mut u8, n: usize) {
    let server = take(p, n);
    platform::read();
    theme::restore();
    let cx = Cx {
        server,
        g: Gfx::new(),
        tx: Text::new(),
        im: Images::new(),
        point: Default::default(),
        now: host::time(),
        dt: 1.0 / 60.0,
        state: State {
            me: Value::Null,
            library: Vec::new(),
            shows: Vec::new(),
            progress: Value::Object(Default::default()),
            continue_hidden: Value::Object(Default::default()),
            seen: Value::Object(Default::default()),
            finished: Value::Object(Default::default()),
            doze: Value::Null,
            genres: Vec::new(),
            pending: Vec::new(),
            focus_pending: false,
            version: 0,
            owned: None,
            live_name: String::new(),
            live_off: false,
            tv_reports: false,
            live: Default::default(),
        },
        next_sid: 0,
        reqs: BTreeMap::new(),
        next_req: 0,
        timers: BTreeMap::new(),
        next_timer: 0,
        joins: BTreeMap::new(),
        next_join: 0,
        nav: Vec::new(),
        mail: Vec::new(),
        dirty: false,
        moving: false,
        ambient: false,
        wait: (0.0, f64::MIN),
        toast: None,
        auto_chain: 0,
        touch: None,
        next_card: false,
        subs: subs::Look::load(),
        upgraded: Vec::new(),
        hidden: false,
        top: 0,
        idle: Default::default(),
        leave_asked: 0.0,
        updates: Default::default(),
        sleep: Default::default(),
    };
    unsafe {
        APP = Some(App { cx, inbox: Default::default(), phone: Default::default(), typing: Default::default(), stack: Vec::new(), last_frame: 0.0, ambient_timer: false, video: false, pace: Pace { gap: [0; 200], own: [0; 200], n: 0 } });
    }
    let a = app();
    // Started over for a newer version: in as the same profile.
    let (kept, asked) = updates::restarted();
    if asked {
        a.cx.toast(t!("Lilin is up to date"));
    }
    let boot = if kept { screens::pair::Boot::picked(&mut a.cx) } else { screens::pair::Boot::new(&mut a.cx, None) };
    a.stack.push(Box::new(boot));
    ui::wordmark_first(&mut a.cx);
    a.settle();
    screens::screensaver::arm(&mut a.cx);
    let mut u = updates::Updates::default();
    u.start(&mut a.cx);
    a.cx.updates = u;
}

#[no_mangle]
pub extern "C" fn frame(t: f64) {
    app().frame(t);
}

#[no_mangle]
pub extern "C" fn key(code: i32, ch: u32) -> i32 {
    app().cx.point.go(None); // the arrows have it now
    pressed(code, ch)
}

/// The pointer is at (x, y); outside the screen: it's gone.
#[no_mangle]
pub extern "C" fn point(x: f64, y: f64) {
    let a = app();
    a.cx.now = host::time();
    let on = (0.0..1920.0).contains(&x) && (0.0..1080.0).contains(&y);
    if a.cx.point.go(if on { Some((x as f32, y as f32)) } else { None }) {
        a.cx.redraw();
    }
    if on && a.cx.point.moved(a.cx.now) {
        a.cx.idle.from = a.cx.now; // someone is there: the screensaver waits
        if let Some(s) = a.stack.last_mut() {
            s.pointed(&mut a.cx);
        }
    }
}

/// A click at (x, y); `held`: the button stayed down, which is holding OK.
#[no_mangle]
pub extern "C" fn tap(x: f64, y: f64, held: i32) {
    let a = app();
    a.cx.now = host::time();
    a.cx.idle.from = a.cx.now;
    a.cx.auto_chain = 0;
    a.cx.leave_asked = 0.0;
    let Some(s) = a.stack.last_mut() else { return };
    // (A screen that came up since the last frame has said nothing about where its things are.)
    let Some(hit) = a.cx.point.hit(s.sid(), x as f32, y as f32) else { return };
    if a.inbox.up() {
        if hit.zone == pointer::NOTICE {
            pressed(key::ENTER, 0);
        }
        return;
    }
    a.cx.redraw();
    let code = match s.tap(&mut a.cx, hit) {
        Tap::Ok if held != 0 && s.holds() => key::MENU,
        Tap::Ok => key::ENTER,
        Tap::Key(k) => k,
        Tap::Done => {
            a.settle();
            return;
        }
    };
    pressed(code, 0);
}

/// The pointer's wheel, a notch at a time.
#[no_mangle]
pub extern "C" fn wheel(down: i32) {
    let a = app();
    if a.inbox.up() || a.stack.last().is_some_and(|s| s.wheels()) {
        pressed(if down != 0 { key::DOWN } else { key::UP }, 0);
    }
}

fn pressed(code: i32, ch: u32) -> i32 {
    let a = app();
    a.cx.auto_chain = 0; // someone is there: Up next may chain again
    a.cx.now = host::time();
    a.cx.idle.from = a.cx.now; // and the screensaver waits again
    let norm = match code {
        key::BACKSPACE | key::ESC => key::BACK,
        key::SELECT => key::ENTER,
        93 => key::MENU,
        _ => code,
    };
    if norm != key::BACK {
        a.cx.leave_asked = 0.0; // only Back twice in a row leaves
    }
    let k = Key { code: norm, raw: code, ch: if ch > 0 { char::from_u32(ch) } else { None } };
    if a.inbox.key(&mut a.cx, norm) {
        a.settle();
        return 1;
    }
    let handled = match a.stack.last_mut() {
        Some(s) => s.key(&mut a.cx, k),
        None => false,
    };
    let mut out = handled;
    if !handled && norm == key::BACK {
        a.cx.back();
        out = true;
    }
    a.settle();
    out as i32
}

/// Does holding OK do something else than pressing it right now? (host.js onKey)
#[no_mangle]
pub extern "C" fn holds() -> i32 {
    let a = app();
    (!a.inbox.up() && a.stack.last().is_some_and(|s| s.holds())) as i32
}

#[no_mangle]
pub extern "C" fn timer(id: u32) {
    let a = app();
    a.cx.now = host::time();
    match a.cx.timers.remove(&id) {
        Some(Route::Screen(sid, tag)) => {
            if let Some(s) = a.stack.iter_mut().find(|s| s.sid() == sid) {
                s.on_timer(&mut a.cx, tag);
            }
        }
        Some(Route::App(job, j)) => a.app_job(job, j, None),
        None => {}
    }
    a.settle();
}

#[no_mangle]
pub extern "C" fn http_done(id: u32, status: i32, p: *mut u8, n: usize) {
    let a = app();
    a.cx.now = host::time();
    let body = take(p, n);
    let json = if status > 0 { serde_json::from_str(&body).unwrap_or(Value::Null) } else { Value::Null };
    let res = Res { status, body, json };
    match a.cx.reqs.remove(&id) {
        Some(Route::Screen(sid, tag)) => {
            if let Some(s) = a.stack.iter_mut().find(|s| s.sid() == sid) {
                s.on_http(&mut a.cx, tag, res);
            }
        }
        Some(Route::App(job, j)) => a.app_job(job, j, Some(res)),
        None => {}
    }
    a.settle();
}

#[no_mangle]
pub extern "C" fn image_done(id: u32, ok: i32, w: i32, h: i32) {
    let a = app();
    a.cx.now = host::time();
    a.cx.im.done(id, ok != 0, ok == 2, w as f32, h as f32, a.cx.now);
    a.cx.im.pump();
    a.cx.redraw();
}

#[no_mangle]
pub extern "C" fn av_event(kind: i32, value: f64, p: *mut u8, n: usize) {
    let a = app();
    a.cx.now = host::time();
    let text = take(p, n);
    if let Some(s) = a.stack.last_mut() {
        s.on_av(&mut a.cx, kind, value, &text);
    }
    a.settle();
}

/// The GPU context was lost and is back (host.js built its side again): the text atlas and every picture are
/// gone, so lines are rasterised and pictures loaded again as the next frames ask for them.
#[no_mangle]
pub extern "C" fn gl_restored() {
    let a = app();
    a.cx.now = host::time();
    a.cx.tx.forget();
    a.cx.im = img::Images::new();
    a.cx.im.video(a.video);
    a.settle();
}

#[no_mangle]
pub extern "C" fn visibility(hidden: i32) {
    let a = app();
    a.cx.hidden = hidden != 0;
    a.cx.now = host::time();
    let mut u = core::mem::take(&mut a.cx.updates);
    u.visible(&mut a.cx, hidden != 0);
    a.cx.updates = u;
    if hidden != 0 {
        if let Some(s) = a.stack.last_mut() {
            s.on_hidden(&mut a.cx);
        }
    }
    a.settle();
}
