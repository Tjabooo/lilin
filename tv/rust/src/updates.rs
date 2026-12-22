//! Keeping up with the server. The TV loads its screens when the app starts, but a TV app is rarely closed (Home only
//! pauses it), so an old version could stay for days. This asks which version the server has now and starts over with
//! it, on the same profile, when nobody is using the TV: back from Home or standby, or a menu or the screensaver left
//! alone. Never during a video. Settings has Check for updates for right now (screens/screensaver.rs).
use crate::util::{i, s};
use crate::{host, AppJob, Cx, Res, Route};
use alloc::string::{String, ToString};

const TICK: f64 = 10.0 * 60_000.0;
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
    hidden_at: f64,
    /// Back on screen, not checked yet: when, and how long it was away.
    back: Option<(f64, f64)>,
    request: u32,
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
        cx.reqs.remove(&self.request);
        self.request = cx.request("GET", "/api/tv/version", None, Route::App(AppJob::Update, 0));
    }
    /// The server's app differs from the running one.
    pub fn newer(&self, r: &Res) -> bool {
        let app = s(&r.json, "app");
        r.ok() && !app.is_empty() && app != self.running
    }
    pub fn tick(&mut self, cx: &mut Cx, calm: bool) {
        cx.app_timer(TICK, AppJob::UpdateTick);
        if self.running.is_empty() || (calm && !cx.hidden && cx.now - cx.idle.from >= IDLE) {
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
            }
            return;
        }
        if !self.newer(r) || !calm || cx.hidden {
            return;
        }
        // Someone already pressed something since they came back: they're using it, so it waits.
        let returned = back.is_some_and(|(at, away)| cx.idle.from <= at && (first || away >= AWAY));
        if returned || cx.now - cx.idle.from >= IDLE {
            restart(!picker, false);
        }
    }
}

/// The Android app's own version in an answer (0 = none).
pub fn android(r: &Res) -> i32 {
    i(&r.json, "android").unwrap_or(0) as i32
}
