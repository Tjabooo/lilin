//! Watch Together on the TV: the rooms somebody is watching in (a row on the first screen) and a room on the TV's own
//! player. The room keeps the time (src/watch.js): the TV joins it, tells it every second how it's doing (`polls`: a TV
//! can't open the room's event stream) and follows its play, pause and place. Whoever hosts has the remote; when the
//! host leaves and this TV takes over, the remote is here.
use super::browse::{Act, Card, Kind};
use super::controls::{self, Btn, Line};
use super::live::{clock, tv_client};
use crate::pointer::{self, Hit, Tap};
use crate::gfx::{rect, Rect};
use crate::host::{self, av};
use crate::logic::{self, Cue};
use crate::text::{body, display};
use crate::ui::{self, Ease, Lit};
use crate::util::{arr, b, f, i, id, s};
use crate::{key, t, Cx, Key, Res, Screen};
use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::{json, Value};

// ---------- the row ----------
/// Rooms going on now, then parties still to come.
pub fn list(open: &[Value], parties: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = open.iter().filter(|r| !b(r, "full")).cloned().collect();
    for p in parties {
        let going = b(p, "started") && i(p, "viewers").unwrap_or(0) == 0;
        if !going && !out.iter().any(|r| s(r, "token") == s(p, "token")) {
            out.push(p.clone());
        }
    }
    out
}
fn what(media: &Value) -> String {
    let title = if s(media, "filmTitle").is_empty() { s(media, "title") } else { s(media, "filmTitle") };
    crate::util::join(&[title, &logic::episode_label(media)], " · ")
}
pub fn card(cx: &mut Cx, room: &Value, tag: u32) -> Card {
    let media = room.get("media").cloned().unwrap_or(Value::Null);
    let starts = f(room, "startsAt").filter(|_| !b(room, "started"));
    let host = String::from(s(room, "host"));
    let mut c = Card::new(alloc::format!("room:{}", s(room, "token")), Kind::Wide, what(&media), Act::Local(tag));
    let own = cx.state.file(&id(&media, "id")).map(|x| String::from(s(x, "backdrop"))).unwrap_or_default();
    let pic = room.get("card").map(|x| String::from(if s(x, "backdrop").is_empty() { s(x, "poster") } else { s(x, "backdrop") })).unwrap_or_default();
    c.back = if pic.is_empty() { own } else { pic };
    c.img = ui::tmdb_size(&c.back, "w500");
    c.sub = match starts {
        Some(at) => t!("{0} starts it {1}", host, when(at)),
        None => {
            let others = i(room, "viewers").unwrap_or(1) - 1;
            if others > 0 { t!("{0} and {1} more are watching", host, others.to_string()) } else { t!("{0} is watching", host) }
        }
    };
    c.hero = Some(json!({ "title": c.title, "overview": if starts.is_some() { t!("Press OK to join. It starts by itself, for everyone at the same time.") } else { t!("Press OK to join and watch at the same time.") },
        "type": if crate::util::has(&media, "season") { "tv" } else { "movie" } }));
    c
}
/// "at 21:00", with the date unless it's today.
fn when(at: f64) -> String {
    let day = |ms: f64| logic::day_of(ms + host::tz_minutes() * 60_000.0);
    if day(at) == day(host::epoch_ms()) {
        return t!("at {0}", clock(at));
    }
    crate::util::join(&[&super::browse::soon_sub(&json!({ "date": day(at) })), &clock(at)], " ")
}
pub fn join(cx: &mut Cx, room: &Value) {
    if !av::ok() {
        cx.toast(t!("This TV can’t play videos from here."));
        return;
    }
    let p = RoomPlayer::new(cx, s(room, "token"));
    cx.push(Box::new(p));
}

// ---------- a room on the player ----------
const CLOCK: u32 = 1;
const JOIN: u32 = 2;
const BEAT: u32 = 3;
const CONTROL: u32 = 4;
const MENU_LANGS: u32 = 5;
// For one video: its number is above the low byte, so an answer for an earlier one is dropped.
const LINK: u32 = 16;
const PREF_LANGS: u32 = 17;
const SUB_FETCH: u32 = 18;
const SUB_FILE: u32 = 19;

const BEAT_T: u32 = 30;
const TICK_T: u32 = 31;
const OSD_T: u32 = 32;
const SEEK_T: u32 = 33;

pub struct RoomPlayer {
    sid: u32,
    token: String,
    client: String,
    room: Value,
    /// kind + id of what's open, and how many videos have been.
    media: String,
    gen: u32,
    closed: bool,
    /// The server's clock: samples of (round trip, offset), the quickest one counts.
    offset: f64,
    samples: Vec<(f64, f64)>,
    sent_at: f64,
    beat_busy: bool,
    /// The video is being opened and moved to the room's place.
    opening: bool,
    running: bool,
    seeking: bool,
    seek_t0: f64,
    seeked_at: f64,
    /// What a jump takes on this TV: the next one aims that much ahead.
    lead: f64,
    buffering_since: f64,
    pos: f64,
    duration: f64,
    tries: u32,
    ended: bool,
    cues: Vec<Cue>,
    sub_lang: String,
    osd_on: bool,
    osd: Ease,
    btn: Option<usize>,
    lit: Lit,
    spots: Vec<Rect>,
    menu: Option<Vec<(String, String)>>,
    menu_i: usize,
    stride: controls::Stride,
    /// The host skipping: where to, before it's told to the room.
    target_to: Option<f64>,
    spinner: Option<String>,
    failed: bool,
    chat: Vec<(String, String, f64)>,
    chat_after: f64,
    last_save: f64,
    played: f64,
    timers: [u32; 4],
    sig: String,
}

impl RoomPlayer {
    fn new(cx: &mut Cx, token: &str) -> RoomPlayer {
        let sid = cx.sid();
        let mut p = RoomPlayer {
            sid,
            token: String::from(token),
            client: tv_client(),
            room: Value::Null,
            media: String::new(),
            gen: 0,
            closed: false,
            offset: 0.0,
            samples: Vec::new(),
            sent_at: host::epoch_ms(),
            beat_busy: false,
            opening: false,
            running: false,
            seeking: false,
            seek_t0: 0.0,
            seeked_at: 0.0,
            lead: 0.25,
            buffering_since: 0.0,
            pos: 0.0,
            duration: 0.0,
            tries: 0,
            ended: false,
            cues: Vec::new(),
            sub_lang: String::from(cx.state.setting("subLang")),
            osd_on: true,
            osd: Ease::at(0.0),
            btn: None,
            lit: Lit::default(),
            spots: Vec::new(),
            menu: None,
            menu_i: 0,
            stride: Default::default(),
            target_to: None,
            spinner: Some(String::from(t!("Joining…"))),
            failed: false,
            chat: Vec::new(),
            chat_after: 0.0,
            last_save: host::time(),
            played: 0.0,
            timers: [0; 4],
            sig: String::new(),
        };
        p.show_osd(cx);
        // The server's clock first (three round trips), then in.
        cx.get("/api/watch/clock", sid, CLOCK);
        p
    }
    fn server_now(&self) -> f64 {
        host::epoch_ms() + self.offset
    }
    fn add_sample(&mut self, server: f64) {
        let (start, end) = (self.sent_at, host::epoch_ms());
        self.samples.push((end - start, server - (start + end) / 2.0));
        if self.samples.len() > 10 {
            self.samples.remove(0);
        }
        self.offset = self.samples.iter().fold((f64::MAX, 0.0), |best, x| if x.0 < best.0 { *x } else { best }).1;
    }
    fn path(&self, end: &str) -> String {
        alloc::format!("/api/watch/{}/{}", self.token, end)
    }
    fn join(&mut self, cx: &mut Cx) {
        cx.post(&alloc::format!("/api/watch/{}/join", self.token), json!({ "clientId": self.client }), self.sid, JOIN);
    }
    fn hosting(&self) -> bool {
        s(&self.room, "host") == self.client
    }
    fn host_name(&self) -> String {
        let h = s(&self.room, "host");
        arr(&self.room, "members").iter().find(|m| s(m, "id") == h).map(|m| String::from(s(m, "name"))).unwrap_or_default()
    }
    /// Where the room is now, in the video's seconds.
    fn target(&self) -> f64 {
        let at = f(&self.room, "position").unwrap_or(0.0);
        if !b(&self.room, "playing") {
            return at;
        }
        at + (self.server_now() - f(&self.room, "at").unwrap_or(0.0)).max(0.0) / 1000.0
    }
    fn show_osd(&mut self, cx: &mut Cx) {
        self.osd_on = true;
        cx.cancel(self.timers[2]);
        self.timers[2] = cx.timer(if self.btn.is_some() { 9000.0 } else { 5000.0 }, self.sid, OSD_T);
        cx.redraw();
    }
    fn receive(&mut self, cx: &mut Cx, room: Value) {
        if self.closed || (!self.room.is_null() && i(&room, "revision").unwrap_or(0) < i(&self.room, "revision").unwrap_or(0)) {
            return;
        }
        let was = (b(&self.room, "intentPlaying"), self.hosting(), arr(&self.room, "members").len(), self.room.is_null());
        self.room = room;
        let m = self.room.get("media").cloned().unwrap_or(Value::Null);
        let now = alloc::format!("{}:{}", s(&m, "kind"), id(&m, "id"));
        if now != self.media {
            self.media = now;
            self.tries = 0;
            self.open(cx);
        }
        if !was.3 && !was.1 && self.hosting() {
            cx.toast(t!("You have the remote now."));
        }
        if was != (b(&self.room, "intentPlaying"), self.hosting(), arr(&self.room, "members").len(), false) {
            self.show_osd(cx); // somebody came, left, paused or started it
        }
        self.follow();
        cx.redraw();
    }
    fn open(&mut self, cx: &mut Cx) {
        self.gen = (self.gen + 1) & 0xff_ffff;
        av::close();
        self.cues.clear();
        self.opening = true;
        self.running = false;
        self.seeking = false;
        self.failed = false;
        self.ended = false;
        self.buffering_since = 0.0;
        self.spinner = Some(String::from(t!("Loading…")));
        let (kind, mid) = self.media_ref();
        cx.get(&alloc::format!("{}?clientId={}&variant={}", self.path("play-link"), self.client, crate::platform::play_variant()), self.sid, LINK | (self.gen << 8));
        if !self.sub_lang.is_empty() {
            cx.get(&alloc::format!("/api/subs/langs?kind={}&id={}", kind, crate::util::enc(&mid)), self.sid, PREF_LANGS | (self.gen << 8));
        }
    }
    fn media_ref(&self) -> (String, String) {
        let m = self.room.get("media").cloned().unwrap_or(Value::Null);
        (String::from(if s(&m, "kind") == "part" { "part" } else { "lib" }), id(&m, "id"))
    }
    fn jump(&mut self, to: f64) {
        self.seeking = true;
        self.seek_t0 = host::time();
        self.seeked_at = self.seek_t0;
        if !av::seek(libm::floor(to.max(0.0) * 1000.0)) {
            self.seeking = false;
        }
    }
    /// Does what the room does: starts at its moment, pauses with it, and steps back in when it's off.
    fn follow(&mut self) {
        if self.opening || self.failed || self.ended || self.room.is_null() || self.seeking || self.target_to.is_some() {
            return;
        }
        let target = self.target();
        let ms = av::time_ms();
        if ms >= 0.0 {
            self.pos = ms / 1000.0;
        }
        let off = libm::fabs(target - self.pos);
        if !b(&self.room, "playing") {
            if self.running && av::pause() {
                self.running = false;
            }
            if off > 0.6 && host::time() - self.seeked_at > 1500.0 {
                self.jump(target);
            }
            return;
        }
        if self.server_now() < f(&self.room, "at").unwrap_or(0.0) {
            return; // it starts for everyone at that moment
        }
        if !self.running {
            if off > 0.6 && host::time() - self.seeked_at > 4000.0 {
                self.jump(target + self.lead);
                return; // started once it's there
            }
            self.running = av::play();
        } else if off > 0.8 && self.buffering_since == 0.0 && host::time() - self.seeked_at > 5000.0 {
            self.jump(target + self.lead);
        }
    }
    fn heartbeat(&mut self, cx: &mut Cx) {
        if self.closed || self.room.is_null() || self.beat_busy {
            return;
        }
        self.beat_busy = true;
        self.sent_at = host::epoch_ms();
        // A moment of loading (a jump back into step does that) holds nobody up; a real wait does, but not for ever.
        let waited = if self.buffering_since > 0.0 { host::time() - self.buffering_since } else { 0.0 };
        let body = json!({ "clientId": self.client, "polls": true, "ready": !self.opening && !self.failed, "buffering": waited > 2000.0 && waited < 20_000.0,
            "blocked": false, "rtt": self.samples.last().map(|x| x.0).unwrap_or(0.0), "chatAfter": self.chat_after });
        cx.post(&self.path("heartbeat"), body, self.sid, BEAT);
    }
    fn control(&mut self, cx: &mut Cx, action: &str, at: f64) {
        cx.post(&self.path("control"), json!({ "clientId": self.client, "action": action, "position": at.max(0.0) }), self.sid, CONTROL);
        self.show_osd(cx);
    }
    fn not_yours(&mut self, cx: &mut Cx) {
        let n = self.host_name();
        cx.toast(&if n.is_empty() { String::from(t!("The host has the remote.")) } else { t!("{0} has the remote.", n) });
        self.show_osd(cx);
    }
    /// The resume point and the time watched, as the player keeps them.
    fn save(&mut self, cx: &mut Cx, last: bool) {
        let t = host::time();
        if self.duration <= 0.0 || self.pos < 1.0 || (!last && t - self.last_save < 15_000.0) {
            return;
        }
        self.last_save = t;
        let (kind, mid) = self.media_ref();
        let m = self.room.get("media").cloned().unwrap_or(Value::Null);
        let x = cx.state.file(&mid).cloned().unwrap_or_else(|| m.clone());
        let done = self.ended || self.duration - self.pos < logic::DONE_SECONDS;
        let body = json!({ "ref": logic::progress_ref(&x), "time": if done { Value::Null } else { Value::from(self.pos) }, "duration": self.duration,
            "watched": libm::round(self.played * 10.0) / 10.0, "room": self.token, "kind": kind, "id": mid,
            "about": { "titleKey": logic::title_key(&x), "title": s(&m, "title"), "season": m.get("season"), "episode": m.get("episode") } });
        self.played = 0.0;
        cx.post_quiet("/api/me/progress", body);
    }
    fn close(&mut self, cx: &mut Cx) {
        if self.closed {
            return;
        }
        self.save(cx, true);
        self.closed = true;
        for t in self.timers {
            cx.cancel(t);
        }
        av::close();
        cx.post_quiet(&self.path("leave"), json!({ "clientId": self.client }));
    }
    fn leave_room(&mut self, cx: &mut Cx) {
        self.close(cx);
        cx.back();
    }
    fn fail(&mut self, cx: &mut Cx, words: String) {
        self.opening = false;
        self.failed = true;
        self.spinner = Some(words);
        cx.redraw();
    }
    fn add_chat(&mut self, room: &Value) {
        let now = host::epoch_ms();
        for c in arr(room, "chat") {
            self.chat_after = self.chat_after.max(f(c, "id").unwrap_or(0.0));
            if now + self.offset - f(c, "at").unwrap_or(0.0) < 120_000.0 {
                self.chat.push((String::from(s(c, "name")), String::from(s(c, "text")), now));
            }
        }
        self.chat.retain(|m| now - m.2 < 15_000.0);
        while self.chat.len() > 4 {
            self.chat.remove(0);
        }
    }
    fn set_subs(&mut self, cx: &mut Cx, lang: &str) {
        self.sub_lang = String::from(lang);
        self.cues.clear();
        if !lang.is_empty() {
            let (kind, mid) = self.media_ref();
            cx.post("/api/subs/fetch", json!({ "kind": kind, "id": mid, "lang": lang }), self.sid, SUB_FETCH | (self.gen << 8));
        }
    }
    /// What the room is waiting for, or how it's going: the line under the title.
    fn state_line(&self) -> String {
        let r = &self.room;
        if let Some(at) = f(r, "startsAt") {
            let left = ((at - self.server_now()) / 1000.0).max(0.0);
            return t!("Starts in {0}", logic::fmt_time(left));
        }
        if b(r, "waitingForDownload") {
            return String::from(t!("Waiting for the download to catch up…"));
        }
        let wait: Vec<&str> = arr(r, "waitingFor").iter().filter_map(|x| x.as_str()).collect();
        if !b(r, "playing") && b(r, "intentPlaying") && !wait.is_empty() {
            return t!("Waiting for {0}", wait.join(", "));
        }
        if !b(r, "intentPlaying") {
            return if self.hosting() { String::from(t!("Paused. OK starts it for everyone.")) } else { t!("Paused by {0}", self.host_name()) };
        }
        let mut names: Vec<&str> = Vec::new();
        for m in arr(r, "members") {
            if s(m, "id") != self.client && !names.contains(&s(m, "name")) {
                names.push(s(m, "name"));
            }
        }
        if names.is_empty() { String::from(t!("Only you are here so far")) } else { t!("With {0}", names.join(", ")) }
    }
    fn signature(&self) -> String {
        let sub = if self.cues.is_empty() { String::new() } else { logic::cue_text(&self.cues, self.pos) };
        let line = if self.osd_on { alloc::format!("{}{}", self.pos as i64, self.state_line()) } else { String::new() };
        alloc::format!("{}|{}|{}|{}", sub, line, self.spinner.is_some(), self.chat.len())
    }
    fn draw_chat(&mut self, cx: &mut Cx) {
        let (fnt, bold, w) = (body(26.0, 400), body(26.0, 700), 560.0);
        let mut y = 720.0;
        for (name, text, _) in self.chat.clone().iter().rev() {
            let lines = cx.tx.wrap(fnt, text, w - 44.0, 3);
            let h = lines.len() as f32 * 34.0 + 62.0;
            y -= h;
            let r = rect(1920.0 - ui::EDGE - w, y, w, h);
            cx.g.cut(r, 14.0, ui::deep().alpha(0.86));
            cx.tx.draw_fit(&mut cx.g, bold, name, r.x + 22.0, r.y + 12.0, w - 44.0, ui::dust());
            for (n, l) in lines.iter().enumerate() {
                cx.tx.draw(&mut cx.g, fnt, l, r.x + 22.0, r.y + 48.0 + n as f32 * 34.0, ui::paper());
            }
            y -= 12.0;
        }
    }
}

const BUTTONS: [Btn; 2] = [Btn::Subs, Btn::Leave];

impl Screen for RoomPlayer {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn video(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        // While nothing plays the controls stay: they say what the room is waiting for.
        let idle = !b(&self.room, "playing");
        self.osd.set(if self.osd_on || self.menu.is_some() || idle { 1.0 } else { 0.0 });
        let o = self.osd.step01(cx, 12.0);
        if o > 0.0 && !self.room.is_null() {
            cx.g.push_alpha(o);
            let at = self.target_to.unwrap_or(self.pos);
            controls::shade(cx, if self.duration > 0.0 { Some(self.duration - at) } else { None });
            let m = self.room.get("media").cloned().unwrap_or(Value::Null);
            let tf = display(44.0, 700);
            let w = cx.tx.draw_fit(&mut cx.g, tf, &what(&m), ui::EDGE, controls::TITLE_Y, 1000.0, ui::paper());
            let line = self.state_line();
            cx.tx.draw_fit(&mut cx.g, body(30.0, 500), &line, ui::EDGE + w + 28.0, controls::TITLE_Y + 13.0, 1700.0 - w, ui::dust().mix(ui::paper(), 0.4));
            controls::timeline(cx, at, self.duration, if self.btn.is_none() && self.hosting() { 1.0 } else { 0.0 }, self.target_to.is_some());
            if self.hosting() && self.menu.is_none() {
                if let Some((x, t)) = controls::aim(cx, self.duration) {
                    controls::aim_time(cx, x, t);
                }
            }
            let nf = body(28.0, 400);
            cx.tx.draw(&mut cx.g, nf, &logic::fmt_time(at), ui::EDGE, controls::TIMES_Y, ui::dust());
            if self.duration > 0.0 {
                cx.tx.draw_right(&mut cx.g, nf, &alloc::format!("−{}", logic::fmt_time((self.duration - at).max(0.0))), 1920.0 - ui::EDGE, controls::TIMES_Y, ui::dust());
            }
            self.lit.focus(self.btn.map_or(0, |n| controls::LIT + n as u64));
            self.lit.step(cx);
            let items: Vec<(Btn, String)> = BUTTONS.iter().map(|b| (*b, b.label(cx))).collect();
            self.spots = controls::row(cx, &items, &self.lit);
            cx.g.pop_alpha();
        }
        if self.menu.is_none() {
            self.draw_chat(cx);
        }
        if !self.cues.is_empty() && !self.opening {
            let text = logic::cue_text(&self.cues, self.pos);
            crate::subs::draw(cx, &text, if o > 0.5 { 760.0 } else { 990.0 });
        }
        if let Some(items) = &self.menu {
            let mut lines = alloc::vec![Line::Head(t!("Subtitles"))];
            lines.extend(items.iter().map(|(code, name)| Line::Choice(name, *code == self.sub_lang)));
            controls::panel(cx, self.spots.first().copied(), &lines, self.menu_i + 1);
        }
        if let Some(sp) = self.spinner.clone().filter(|_| !self.failed) {
            ui::hold_on(cx, 440.0, &sp, true);
        } else if let Some(sp) = self.spinner.clone() {
            let fnt = body(32.0, 400);
            let lines = cx.tx.wrap(fnt, &sp, 1100.0, 3);
            let w = lines.iter().map(|l| cx.tx.width(fnt, l)).fold(0.0f32, f32::max) + 72.0;
            let h = lines.len() as f32 * 42.0 + 40.0;
            let r = rect(960.0 - w / 2.0, 480.0 - h / 2.0, w, h);
            cx.g.cut(r, 18.0, ui::deep().alpha(0.96));
            cx.g.cut_ring(r, 18.0, 2.0, ui::edge(0.2));
            for (n, l) in lines.iter().enumerate() {
                cx.tx.draw_center(&mut cx.g, fnt, l, 960.0, r.y + 20.0 + n as f32 * 42.0, ui::alert());
            }
        }
    }
    fn tap(&mut self, cx: &mut Cx, hit: Hit) -> Tap {
        if self.menu.is_some() {
            if hit.zone != pointer::PANEL {
                return Tap::Key(key::BACK);
            }
            self.menu_i = hit.n.saturating_sub(1); // (the heading is a line too)
            return Tap::Ok;
        }
        if self.failed || self.room.is_null() {
            return Tap::Ok;
        }
        match hit.zone {
            pointer::BTNS => self.btn = Some(hit.n.min(BUTTONS.len() - 1)),
            pointer::LINE => {
                self.btn = None;
                self.target_to = Some(controls::when(hit.x, self.duration).min(self.duration - 2.0).max(0.0));
                cx.cancel(self.timers[3]);
                self.timers[3] = cx.timer(1.0, self.sid, SEEK_T);
                self.show_osd(cx);
                return Tap::Done;
            }
            _ => self.btn = None,
        }
        Tap::Ok
    }
    fn pointed(&mut self, cx: &mut Cx) {
        if self.menu.is_none() && !self.failed {
            self.show_osd(cx);
        }
    }
    fn wheels(&self) -> bool {
        self.menu.is_some()
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        if let Some(n) = self.menu.as_ref().map(|m| m.len()) {
            match k.code {
                key::UP => self.menu_i = self.menu_i.saturating_sub(1),
                key::DOWN => self.menu_i = (self.menu_i + 1).min(n.saturating_sub(1)),
                key::ENTER => {
                    if let Some((code, name)) = self.menu.take().and_then(|m| m.get(self.menu_i).cloned()) {
                        if !code.is_empty() {
                            cx.toast(&t!("Getting {0} subtitles…", name));
                        }
                        self.set_subs(cx, &code);
                    }
                    self.show_osd(cx);
                }
                key::STOP => self.leave_room(cx),
                _ => self.menu = None,
            }
            return true;
        }
        if self.failed || self.room.is_null() {
            match k.code {
                key::ENTER if self.failed && !self.room.is_null() => {
                    self.tries = 0;
                    self.open(cx);
                }
                key::BACK | key::STOP => self.leave_room(cx),
                _ => {}
            }
            return true;
        }
        if let Some(n) = self.btn {
            match k.code {
                key::LEFT => self.btn = Some(0),
                key::RIGHT => self.btn = Some(1),
                key::UP | key::BACK => self.btn = None,
                key::ENTER if BUTTONS[n] == Btn::Leave => {
                    self.leave_room(cx);
                    return true;
                }
                key::ENTER => {
                    let (kind, mid) = self.media_ref();
                    cx.get(&alloc::format!("/api/subs/langs?kind={}&id={}", kind, crate::util::enc(&mid)), self.sid, MENU_LANGS);
                }
                key::STOP => {
                    self.leave_room(cx);
                    return true;
                }
                _ => {}
            }
            self.show_osd(cx);
            return true;
        }
        match k.code {
            key::DOWN | key::MENU => {
                self.btn = Some(0);
                self.show_osd(cx);
            }
            key::ENTER | key::PLAYPAUSE | key::PLAY | key::PAUSE => {
                if self.hosting() {
                    let on = match k.code {
                        key::PLAY => true,
                        key::PAUSE => false,
                        _ => !b(&self.room, "intentPlaying"),
                    };
                    let at = if on { self.target() } else { self.pos };
                    self.control(cx, if on { "play" } else { "pause" }, at);
                } else if k.code == key::ENTER && !self.osd_on {
                    self.show_osd(cx); // the first press only asks what's going on
                } else {
                    self.not_yours(cx);
                }
            }
            key::LEFT | key::RIGHT | key::FF | key::RW => {
                if !self.hosting() {
                    self.not_yours(cx);
                } else if self.duration > 0.0 {
                    let by = self.stride.step(matches!(k.code, key::RIGHT | key::FF), self.duration);
                    self.target_to = Some((self.target_to.unwrap_or(self.pos) + by).clamp(0.0, self.duration - 2.0));
                    cx.cancel(self.timers[3]);
                    self.timers[3] = cx.timer(700.0, self.sid, SEEK_T);
                    self.show_osd(cx);
                }
            }
            key::UP => self.show_osd(cx),
            key::BACK | key::STOP => self.leave_room(cx),
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if self.closed {
            return;
        }
        let base = tag & 0xff;
        if base >= LINK && tag >> 8 != self.gen {
            return; // for an earlier video
        }
        match base {
            CLOCK => {
                if let Some(sn) = f(&res.json, "serverNow").filter(|_| res.ok()) {
                    self.add_sample(sn);
                }
                if res.ok() && self.samples.len() < 3 {
                    self.sent_at = host::epoch_ms();
                    cx.get("/api/watch/clock", self.sid, CLOCK);
                } else {
                    self.join(cx);
                }
            }
            JOIN => {
                if !res.ok() {
                    let e = res.error();
                    self.fail(cx, e);
                    return;
                }
                self.receive(cx, res.json);
                if self.timers[0] == 0 {
                    self.timers[0] = cx.timer(1000.0, self.sid, BEAT_T);
                    self.timers[1] = cx.timer(250.0, self.sid, TICK_T);
                }
            }
            BEAT => {
                self.beat_busy = false;
                if res.ok() {
                    if let Some(sn) = f(&res.json, "serverNow") {
                        self.add_sample(sn);
                    }
                    self.add_chat(&res.json);
                    self.receive(cx, res.json);
                } else if res.status == 403 {
                    self.join(cx); // dropped after a silence: back in as the same viewer
                } else if res.status == 410 {
                    cx.toast(t!("This room has ended."));
                    self.leave_room(cx);
                    return;
                }
            }
            CONTROL => {
                self.target_to = None;
                if res.ok() {
                    self.receive(cx, res.json);
                } else {
                    cx.toast(&res.error());
                }
            }
            MENU_LANGS => {
                let mut items = alloc::vec![(String::new(), String::from(t!("Off")))];
                items.extend(arr(&res.json, "languages").iter().filter(|l| !s(l, "code").is_empty()).map(|l| (String::from(s(l, "code")), String::from(s(l, "name")))));
                self.menu_i = items.iter().position(|x| x.0 == self.sub_lang).unwrap_or(0);
                if self.btn.is_some() {
                    self.menu = Some(items);
                }
            }
            LINK => {
                if !res.ok() {
                    let e = res.error();
                    self.fail(cx, e);
                    return;
                }
                let url = alloc::format!("{}{}", cx.server, s(&res.json, "url"));
                if !av::open(&url) {
                    self.fail(cx, String::from(t!("This video can’t play on the TV.")));
                    return;
                }
            }
            PREF_LANGS => {
                let lang = self.sub_lang.clone();
                if arr(&res.json, "languages").iter().any(|l| s(l, "code") == lang) {
                    self.set_subs(cx, &lang);
                }
            }
            SUB_FETCH => {
                if res.ok() {
                    cx.get(&alloc::format!("{}{}", cx.server, s(&res.json, "url")), self.sid, SUB_FILE | (self.gen << 8));
                } else {
                    cx.toast(&t!("Couldn’t get those subtitles: {0}", res.error()));
                }
            }
            SUB_FILE => {
                if res.ok() {
                    self.cues = logic::parse_vtt(&res.body);
                }
            }
            _ => {}
        }
        cx.redraw();
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        if self.closed {
            return;
        }
        match tag {
            BEAT_T => {
                self.heartbeat(cx);
                if self.running && self.buffering_since == 0.0 {
                    self.played += 1.0;
                }
                self.save(cx, false);
                self.timers[0] = cx.timer(1000.0, self.sid, BEAT_T);
            }
            TICK_T => {
                self.follow();
                let sig = self.signature();
                if sig != self.sig {
                    self.sig = sig;
                    cx.redraw();
                }
                self.timers[1] = cx.timer(250.0, self.sid, TICK_T);
            }
            OSD_T => {
                if self.menu.is_none() {
                    self.osd_on = false;
                    self.btn = None;
                    cx.redraw();
                }
            }
            SEEK_T => {
                if let Some(to) = self.target_to {
                    self.control(cx, "seek", to);
                }
            }
            _ => {}
        }
    }
    fn on_av(&mut self, cx: &mut Cx, kind: i32, value: f64, text: &str) {
        if self.closed {
            return;
        }
        match kind {
            1 => {
                if self.buffering_since == 0.0 {
                    self.buffering_since = host::time();
                }
                if !self.opening && !self.failed {
                    self.spinner = Some(String::from(t!("Loading…")));
                }
            }
            2 => {
                self.buffering_since = 0.0;
                if !self.opening && !self.failed {
                    self.spinner = None;
                }
            }
            3 => {
                self.pos = value / 1000.0;
                return;
            }
            4 => {
                self.ended = true;
                self.leave_room(cx);
                return;
            }
            5 | 7 => {
                self.tries += 1;
                if self.tries <= 3 {
                    self.open(cx); // a fresh link, back at the room's place
                } else {
                    self.fail(cx, alloc::format!("{} {}", t!("This video can’t play on the TV."), text));
                }
            }
            6 => {
                self.duration = value / 1000.0;
                let want = String::from(s(&self.room, "audioLang"));
                if !want.is_empty() {
                    let audio: Value = serde_json::from_str(&av::audio()).unwrap_or(Value::Null);
                    if let Some(n) = arr(&audio, "tracks").iter().find(|t| logic::audio_code(s(t, "language")) == want).and_then(|t| i(t, "index")) {
                        av::select_audio(n as i32);
                    }
                }
                let to = self.target() + if b(&self.room, "playing") { self.lead } else { 0.0 };
                if to < 1.0 {
                    self.settled();
                } else {
                    self.jump(to);
                    if !self.seeking {
                        self.settled();
                    }
                }
            }
            8 | 9 => {
                if kind == 8 && self.seeking {
                    self.lead = ((host::time() - self.seek_t0) / 1000.0).min(3.0);
                }
                self.seeking = false;
                if self.opening {
                    self.settled();
                }
            }
            _ => {}
        }
        cx.redraw();
    }
    fn on_hidden(&mut self, cx: &mut Cx) {
        self.leave_room(cx);
    }
    fn leave(&mut self, cx: &mut Cx) {
        self.close(cx);
    }
}
impl RoomPlayer {
    /// Open and at the room's place: ready, and from here on `follow` does the rest.
    fn settled(&mut self) {
        self.opening = false;
        self.spinner = None;
        self.seeking = false;
        self.follow();
    }
}
