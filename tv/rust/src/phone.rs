//! Open on TV: a title someone sends from their phone or computer opens here (src/tv-open.js).
//! While a menu or the screensaver is up, one request waits at the server for something to open; the next one says it
//! did. Nothing is asked during a video, on Who's watching? or while the app is away, so nothing interrupts those.
use crate::screens::title::TitleScreen;
use crate::util::s;
use crate::{host, AppJob, Cx, Nav, Res, Route};
use alloc::boxed::Box;
use alloc::string::String;

/// The server holds the question for a while; an answer sooner than this with nothing in it means it can't (an older
/// server, a restart): ask again later, not at once.
const HELD: f64 = 5_000.0;
const LATER: f64 = 20_000.0;

#[derive(Default)]
pub struct Phone {
    request: u32,
    timer: u32,
    asked_at: f64,
}

impl Phone {
    pub fn listening(&mut self, cx: &mut Cx, on: bool) {
        if !on {
            cx.reqs.remove(&self.request);
            cx.cancel(self.timer);
            *self = Self::default();
        } else if self.request == 0 && self.timer == 0 {
            self.ask(cx, "");
        }
    }
    fn ask(&mut self, cx: &mut Cx, got: &str) {
        cx.cancel(self.timer);
        self.timer = 0;
        self.asked_at = host::time();
        let path = if got.is_empty() { String::from("/api/tv/open") } else { alloc::format!("/api/tv/open?got={}", crate::util::enc(got)) };
        self.request = cx.request("GET", &path, None, Route::App(AppJob::Phone, 0));
    }
    /// `over`: the screensaver is on top; it goes first.
    pub fn update(&mut self, cx: &mut Cx, res: Option<Res>, over: bool) {
        self.timer = 0;
        let Some(r) = res else {
            self.ask(cx, "");
            return;
        };
        self.request = 0;
        let t = &r.json["open"];
        let id = s(t, "id_sent");
        if r.ok() && !id.is_empty() {
            if over {
                cx.nav.push(Nav::Back);
            }
            let page = TitleScreen::new(cx, t.clone());
            cx.push(Box::new(page));
            cx.idle.from = cx.now;
            self.ask(cx, id);
        } else if r.ok() && host::time() - self.asked_at > HELD {
            self.ask(cx, "");
        } else {
            self.timer = cx.app_timer(LATER, AppJob::Phone);
        }
    }
}
