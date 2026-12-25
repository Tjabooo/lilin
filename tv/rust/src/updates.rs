//! Keeping up with the server. The TV loads its screens when the app starts, but a TV app is rarely closed (Home only
//! pauses it), so an old version could stay for days. This asks which version the server has now and starts over with
//! it, on the same profile, when nobody is using the TV: back from Home or standby, or a menu or the screensaver left
//! alone. Never during a video. Settings has Check for updates for right now (screens/screensaver.rs).
//! An owner can also tell every TV to update now (House → Server rules → Update the TVs): the server's answer then says
//! `now`, and a menu starts over as soon as nobody has pressed anything for a few seconds.
use crate::util::{i, s};
use crate::{host, AppJob, Cx, Res, Route};
use alloc::string::{String, ToString};

/// How often it asks, so an owner's Update now reaches a menu within a minute. During a video too: that's how the
/// owners see that this TV is on and which version it has (House → Machines). It never starts over then.
const ASK: f64 = 60_000.0;
/// How often it looks whether it's time to ask: soon after a video, or once the remote is put down.
const TICK: f64 = 10_000.0;
/// Update now waits this long after the last press.
const SETTLE: f64 = 5_000.0;
/// A menu nobody touched for this long may start over.
const IDLE: f64 = 15.0 * 60_000.0;
/// Away for longer than this: starting over doesn't lose anyone's place. Shorter, only the first screen does.
const AWAY: f64 = 5.0 * 60_000.0;
/// Set just before starting over: when, whether the profile stays, and whether someone asked for it.
const KEY: &str = "lilin:tv-refreshed";

#[derive(Default)]
pub struct Updates {
    /// The version this TV runs: the server's first answer after the start.
    running: String,
    /// Its number, the one people see (0: the server hasn't said).
    pub number: i64,
    hidden_at: f64,
    /// Back on screen, not checked yet: when, and how long it was away.
    back: Option<(f64, f64)>,
    request: u32,
    asked_at: f64,
    /// The server said "now", but someone was busy with the remote or a video: ask again at the next look.
    due: bool,
    playing: bool,
}

/// Starts over with the server's version. `keep`: straight in as the same profile, not Who's watching?.
pub fn restart(keep: bool, asked: bool) {
    host::save(KEY, &alloc::format!("{} {} {}", host::epoch_ms() as i64, keep as i32, asked as i32));
    host::restart();
}
/// Did this start come from `restart`? (keep the profile, someone asked for it)
pub fn restarted() -> (bool, bool) {
    let Some(v) = host::load(KEY) else { return (false, false) };
    host::forget(KEY);
    let mut p = v.split(' ');
    let at: i64 = p.next().and_then(|x| x.parse().ok()).unwrap_or(0);
    let fresh = (0..120_000).contains(&(host::epoch_ms() as i64 - at));
    let keep = p.next() == Some("1");
    let asked = p.next() == Some("1");
    (fresh && keep, fresh && asked)
}

impl Updates {
    pub fn start(&mut self, cx: &mut Cx) {
        self.ask(cx);
        cx.app_timer(TICK, AppJob::UpdateTick);
    }
    fn ask(&mut self, cx: &mut Cx) {
        self.asked_at = host::time();
        self.due = false;
        cx.reqs.remove(&self.request);
        let path = alloc::format!("/api/tv/version?app={}&on={}", self.running, if self.playing { "video" } else { "menu" });
        self.request = cx.request("GET", &path, None, Route::App(AppJob::Update, 0));
    }
    /// The server's app differs from the running one.
    pub fn newer(&self, r: &Res) -> bool {
        let app = s(&r.json, "app");
        r.ok() && !app.is_empty() && app != self.running
    }
    pub fn tick(&mut self, cx: &mut Cx, calm: bool, playing: bool) {
        cx.app_timer(TICK, AppJob::UpdateTick);
        self.playing = playing;
        let now = host::time(); // cx.now is the last frame's, and a still menu draws none
        let soon = self.due && calm && now - cx.idle.from >= SETTLE;
        if !cx.hidden && now - self.asked_at >= if soon { SETTLE } else { ASK } {
            self.ask(cx);
        }
    }
    pub fn visible(&mut self, cx: &mut Cx, hidden: bool) {
        if hidden {
            self.hidden_at = host::epoch_ms(); // the wall clock: the other one may stop in standby
        } else if self.hidden_at > 0.0 {
            self.back = Some((cx.now, host::epoch_ms() - self.hidden_at));
            self.hidden_at = 0.0;
            self.ask(cx);
        }
    }
    /// `calm`: a screen that may be started over is on top. `first`: nothing is under it. `picker`: it's Who's watching?.
    pub fn answer(&mut self, cx: &mut Cx, r: &Res, calm: bool, first: bool, picker: bool) {
        let back = self.back.take();
        if self.running.is_empty() {
            if r.ok() {
                self.running = s(&r.json, "app").to_string();
                self.number = number(r);
            }
            return;
        }
        if !self.newer(r) {
            if r.ok() && s(&r.json, "app") == self.running {
                self.number = number(r).max(self.number);
            }
            return;
        }
        let forced = r.json.get("now").and_then(|v| v.as_bool()).unwrap_or(false);
        if !calm || cx.hidden {
            self.due = forced;
            return;
        }
        if forced {
            if host::time() - cx.idle.from >= SETTLE {
                restart(!picker, true);
            } else {
                self.due = true;
            }
            return;
        }
        // Someone already pressed something since they came back: they're using it, so it waits.
        let returned = back.is_some_and(|(at, away)| cx.idle.from <= at && (first || away >= AWAY));
        if returned || host::time() - cx.idle.from >= IDLE {
            restart(!picker, false);
        }
    }
}

/// The number of the server's version in an answer (0 = none).
pub fn number(r: &Res) -> i64 {
    i(&r.json, "number").unwrap_or(0)
}
/// The Android app's own version in an answer (0 = none).
pub fn android(r: &Res) -> i32 {
    i(&r.json, "android").unwrap_or(0) as i32
}
