//! How a sitting on one video went, for House → Pulse: the same small record the website's player sends
//! (public/pulse-beacon.js, src/pulse-rules.js): how long the first picture took, stalls, errors, how much was
//! played. A TV that hangs in someone else's living room is otherwise only a guess. Sent only when the server asks for
//! it (TV_REPORTS=on, `tvReports` in /api/status); why the TV's player stopped goes to the server's log as well.
use crate::host;
use crate::util::{f, id, s};
use crate::Cx;
use alloc::string::String;
use serde_json::{json, Value};

/// Shorter than this nobody sees; one interruption counts at most two minutes (someone walked off at the error).
const MIN_STALL: f64 = 250.0;
const MAX_GAP: f64 = 120_000.0;

#[derive(Default)]
pub struct Health {
    sid: String,
    seq: u32,
    opened: f64,
    wall: f64,
    start: Option<f64>,
    stalls: u32,
    stall_ms: f64,
    longest: f64,
    /// A stall, or a stream that broke off and is being opened again, going on since.
    waiting: Option<f64>,
    broke: bool,
    errors: u32,
    code: u32,
    recovered: u32,
    fatal: bool,
    played: f64,
    ticked: Option<f64>,
    logged: u32,
    closed: bool,
}

impl Health {
    /// `pressed`: when Play was pressed, when that was before the player opened (Getting it ready).
    pub fn new(pressed: Option<f64>) -> Health {
        let now = host::time();
        let opened = pressed.filter(|p| *p > 0.0 && *p <= now).unwrap_or(now);
        let wall = host::epoch_ms() - (now - opened);
        // The clock to the millisecond and how long the app has run: no two sittings share both.
        let sid = alloc::format!("tv{:011x}{:08x}", wall as u64, (now * 1000.0) as u64 & 0xffff_ffff);
        Health { sid, opened, wall, ..Default::default() }
    }
    fn end_wait(&mut self, now: f64) {
        let Some(from) = self.waiting.take() else { return };
        let ms = (now - from).min(MAX_GAP);
        if ms >= MIN_STALL {
            self.stalls += 1;
            self.stall_ms += ms;
            self.longest = self.longest.max(ms);
        }
    }
    /// The picture moves. True when that ended an interruption (worth telling the server now, so it makes room).
    pub fn playing(&mut self, now: f64) -> bool {
        if self.start.is_none() {
            self.start = Some(now - self.opened);
            self.waiting = None;
            self.broke = false;
            return false;
        }
        let before = self.stalls;
        self.end_wait(now);
        if core::mem::take(&mut self.broke) {
            self.recovered += 1;
        }
        self.stalls > before
    }
    /// It stopped to fetch more. Buffering before the first picture, or right after a jump, isn't a stall.
    pub fn waits(&mut self, now: f64) {
        if self.start.is_some() && self.waiting.is_none() {
            self.waiting = Some(now);
        }
    }
    /// Paused, or a jump: whatever wait was going on isn't one any more.
    pub fn calm(&mut self, now: f64) {
        if !self.broke {
            self.end_wait(now);
        }
    }
    /// The stream is being opened again.
    pub fn broke(&mut self, now: f64) {
        self.waits(now);
        self.broke = self.start.is_some();
    }
    pub fn error(&mut self, text: &str) {
        self.errors += 1;
        // The browser's own numbers: 2 the line, 3 the decoder, 4 a format it can't play.
        self.code = if text.contains("DECOD") {
            3
        } else if text.contains("FORMAT") || text.contains("SUPPORTED") || text.contains("PARSING") {
            4
        } else {
            2
        };
    }
    pub fn gave_up(&mut self, now: f64) {
        self.end_wait(now);
        self.broke = false;
        self.fatal = true;
    }
    pub fn again(&mut self) {
        self.fatal = false;
    }
    /// Twice a second from the player: counts what's actually watched.
    pub fn tick(&mut self, now: f64, moving: bool) {
        if let (Some(t), true) = (self.ticked, moving && self.waiting.is_none()) {
            self.played += (now - t).min(2000.0);
        }
        self.ticked = Some(now);
    }
    /// Why the TV's player stopped, in the server's log (the first few of a sitting).
    pub fn log(&mut self, cx: &mut Cx, what: &str) {
        if !cx.state.tv_reports || self.logged >= 4 {
            return;
        }
        self.logged += 1;
        cx.post_quiet("/api/client/report", json!({ "kind": "tv-play", "detail": what }));
    }
    pub fn send(&mut self, cx: &mut Cx, file: &Value, adaptive: bool, done: bool) {
        if !cx.state.tv_reports || self.closed {
            return;
        }
        let now = host::time();
        if done {
            self.end_wait(now);
            self.closed = true;
        }
        let waited = if self.start.is_none() { now - self.opened } else { 0.0 };
        // Opened and closed again before anything could have gone wrong: not worth a request.
        if self.start.is_none() && self.errors == 0 && !self.fatal && waited < 3000.0 {
            return;
        }
        self.seq += 1;
        let part = crate::util::b(file, "part");
        let tv = crate::util::has(file, "season");
        let title = if !s(file, "filmTitle").is_empty() { s(file, "filmTitle") } else { s(file, "title") };
        let tmdb = if tv { f(file, "showTmdb").map(|v| alloc::format!("tv:{}", v as i64)) } else { Some(alloc::format!("movie:{}", id(file, "tmdbId"))) };
        let mut r = json!({
            "sid": self.sid, "seq": self.seq, "age": (host::epoch_ms() - self.wall).max(0.0),
            "kind": if part { "part" } else { "lib" }, "id": s(file, "id"),
            "about": { "title": title, "season": file.get("season"), "episode": file.get("episode"), "titleKey": tmdb },
            "src": if part { "partial" } else if adaptive { "stream" } else { "direct" },
            "waited": waited, "stalls": self.stalls, "stallMs": self.stall_ms, "longest": self.longest,
            "errors": self.errors, "code": self.code, "fatal": self.fatal, "recovered": self.recovered,
            "played": libm::round(self.played / 1000.0), "done": done,
        });
        if let Some(ms) = self.start {
            r["start"] = Value::from(libm::round(ms));
        }
        cx.post_quiet("/api/pulse/beacon", json!({ "sessions": [r] }));
    }
}
