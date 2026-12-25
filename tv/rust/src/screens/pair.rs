//! Starting up and signing the TV in: a QR code to scan with a signed-in phone, or a code typed on the phone
//! (You › Devices and notifications), or the shared Home network account.
use crate::pointer::{Hit, Tap};
use crate::gfx::{hexa, rect, SCREEN};
use crate::host;
use crate::text::{body, display, Font};
use crate::ui::{self, Ease};
use crate::util::{f, s};
use super::profiles;
use crate::{key, t, Cx, Key, Nav, Res, Screen, TOKEN_KEY};
use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::Value;

const STATUS: u32 = 1;
const READY: u32 = 2;
const RETRY: u32 = 3;
const INBOX: u32 = 4;
const HELD: u32 = 5;
/// host.js fades the app in over the page's splash: a quick answer waits that long before the splash moves on, or both
/// would show at once.
const HANDOVER_MS: f64 = 400.0;

pub struct Boot {
    sid: u32,
    note: String,
    waiting: u32,
    shown: Ease,
    /// Someone just picked (or signed in) the profile: don't ask Who's watching again.
    picked: bool,
    has_me: bool,
    me: Value,
    /// The app's first screen, taking over from the page's splash: when it was first drawn (0 = not yet).
    first: Option<f64>,
    held: Option<Res>,
}
impl Boot {
    pub fn new(cx: &mut Cx, note: Option<String>) -> Boot {
        let sid = cx.sid();
        cx.get("/api/status", sid, STATUS);
        // The app's first screen carries on from the page's splash; later on (a profile picked) it comes in.
        let first = if cx.im.frame == 0 { Some(0.0) } else { None };
        let shown = Ease::at(if first.is_some() { 1.0 } else { 0.0 });
        Boot { sid, note: note.unwrap_or_default(), waiting: 0, shown, picked: false, has_me: false, me: Value::Null, first, held: None }
    }
    pub fn picked(cx: &mut Cx) -> Boot {
        let mut b = Boot::new(cx, None);
        b.picked = true;
        b
    }
    /// This profile's session ended: forget it, then the other profiles or a new sign-in.
    fn signed_out(&mut self, cx: &mut Cx, note: Option<String>) {
        let token = cx.token().unwrap_or_default();
        host::forget(TOKEN_KEY);
        let rest = profiles::drop_token(&token);
        if rest.is_empty() {
            let p = Pair::new(cx, self.has_me, note);
            cx.nav.push(Nav::Reset(Box::new(p)));
        } else {
            if let Some(n) = note {
                cx.toast(&n);
            }
            let p = profiles::Picker::after_splash(cx, rest, self.has_me);
            cx.nav.push(Nav::Reset(Box::new(p)));
        }
    }
}
fn splash(cx: &mut Cx, note: &str, a: f32) {
    ui::room(cx);
    cx.g.push_alpha(a);
    let w = ui::wordmark_w(ui::SPLASH_SIZE);
    ui::wordmark(cx, 960.0 - w / 2.0, ui::SPLASH_Y, ui::SPLASH_SIZE);
    ui::signal_line(cx, 960.0, ui::SPLASH_LINE, w + 80.0, 1.0);
    ui::running_light(cx, 960.0, ui::SPLASH_LINE, w + 80.0);
    if !note.is_empty() {
        let lines = cx.tx.wrap(body(32.0, 400), note, 1100.0, 3);
        for (n, l) in lines.iter().enumerate() {
            cx.tx.draw_center(&mut cx.g, body(32.0, 400), l, 960.0, 640.0 + n as f32 * 42.0, ui::dust());
        }
    }
    cx.g.pop_alpha();
}
impl Screen for Boot {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 6.0);
        if self.first == Some(0.0) {
            self.first = Some(cx.now);
        }
        splash(cx, &self.note, a);
    }
    fn key(&mut self, _cx: &mut Cx, _k: Key) -> bool {
        false
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        match tag {
            STATUS => {
                if res.status == 401 {
                    self.has_me = false;
                    self.signed_out(cx, None);
                    return;
                }
                if !res.ok() {
                    // No answer, or a bare error page from the way in (Cloudflare's 502): no code worth showing.
                    self.note = if res.status == 0 || (res.status >= 500 && s(&res.json, "error").is_empty()) {
                        String::from(t!("Can’t reach Lilin right now. Trying again…"))
                    } else {
                        t!("Can’t reach Lilin right now ({0}). Trying again…", res.error())
                    };
                    cx.timer(5000.0, self.sid, RETRY);
                    cx.redraw();
                    return;
                }
                if crate::theme::apply(&res.json) {
                    cx.redraw();
                }
                let me = res.json.get("me").cloned().unwrap_or(Value::Null);
                cx.state.live_name = String::from(s(&res.json, "liveName"));
                cx.state.tv_reports = crate::util::b(&res.json, "tvReports");
                cx.state.live_off = res.json.get("liveTv").and_then(|v| v.as_bool()) == Some(false);
                self.has_me = me.get("id").map(|x| !x.is_null()).unwrap_or(false);
                if let Some(tk) = cx.token() {
                    if tk != "home" && s(&me, "via") != "session" {
                        // This profile's session ended (signed out elsewhere, password changed, or a year passed).
                        self.signed_out(cx, Some(String::from(t!("This TV was signed out. Sign it in again."))));
                        return;
                    }
                }
                self.me = me;
                // Profiles someone added for this TV, then Who's watching (or straight in).
                cx.get("/api/tv/profiles/inbox", self.sid, INBOX);
            }
            INBOX => {
                if let Some(t0) = self.first.take() {
                    let left = if t0 > 0.0 { t0 + HANDOVER_MS - cx.now } else { HANDOVER_MS };
                    if left > 0.0 {
                        self.held = Some(res);
                        cx.timer(left, self.sid, HELD);
                        return;
                    }
                }
                let device = String::from(s(&res.json, "device"));
                if res.ok() && !device.is_empty() {
                    host::save(profiles::DEVICE_KEY, &device);
                }
                let incoming: Vec<Value> = if res.ok() { crate::util::arr(&res.json, "profiles").to_vec() } else { Vec::new() };
                let token = cx.token().unwrap_or_default();
                let list = profiles::note_current(&token, &self.me, &incoming);
                if !incoming.is_empty() {
                    let names: Vec<&str> = incoming.iter().map(|v| s(v, "name")).collect();
                    cx.toast(&t!("New profiles on this TV: {0}", names.join(", ")));
                }
                if token.is_empty() || (!self.picked && list.len() > 1) {
                    if list.is_empty() {
                        let p = Pair::new(cx, self.has_me, None);
                        cx.nav.push(Nav::Reset(Box::new(p)));
                    } else {
                        let p = profiles::Picker::after_splash(cx, list, self.has_me);
                        cx.nav.push(Nav::Reset(Box::new(p)));
                    }
                    return;
                }
                cx.forget_person();
                cx.state.me = core::mem::take(&mut self.me);
                self.waiting = 2;
                cx.load_library(Some((self.sid, READY)));
                cx.load_genres(Some((self.sid, READY)));
            }
            READY => {
                self.waiting = self.waiting.saturating_sub(1);
                if self.waiting == 0 {
                    // Play first: no library screen; the app opens on Discover (Continue watching on top).
                    let h = super::discover::Discover::root(cx);
                    cx.nav.push(Nav::Reset(Box::new(h)));
                }
            }
            _ => {}
        }
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        if tag == RETRY {
            cx.get("/api/status", self.sid, STATUS);
        }
        if tag == HELD {
            if let Some(res) = self.held.take() {
                self.on_http(cx, INBOX, res);
            }
        }
    }
}

const START: u32 = 10;
const POLL: u32 = 11;
const POLL_T: u32 = 12;
const NEW_T: u32 = 13;

pub struct Pair {
    sid: u32,
    /// Adding a profile from Who's watching (Back goes back there).
    adding: bool,
    home: bool,
    home_on: bool,
    code: String,
    poll: String,
    /// The QR code (rows of dark modules) that opens Lilin on a phone to approve this TV.
    qr: Vec<Vec<bool>>,
    note: String,
    fixed_note: Option<String>,
    timer: u32,
    alive: bool,
    lit: Ease,
    shown: Ease,
    /// Where the line lies flat (the middle, half the width).
    flat: Option<(Ease, Ease)>,
}
impl Pair {
    pub fn new(cx: &mut Cx, home: bool, note: Option<String>) -> Pair {
        let sid = cx.sid();
        let mut p = Pair {
            sid,
            adding: false,
            home,
            home_on: false,
            code: String::new(),
            poll: String::new(),
            qr: Vec::new(),
            note: note.clone().unwrap_or_default(),
            fixed_note: note,
            timer: 0,
            alive: true,
            lit: Ease::at(0.0),
            shown: Ease::at(0.0),
            flat: None,
        };
        p.new_code(cx);
        p
    }
    /// Adding another profile to this TV.
    pub fn adding(cx: &mut Cx, home: bool) -> Pair {
        let mut p = Pair::new(cx, home, None);
        p.adding = true;
        p
    }
    /// The QR code on a white card on the right.
    fn draw_qr(&mut self, cx: &mut Cx) {
        let size = 440.0;
        let card = rect(1920.0 - ui::EDGE - size, 262.0, size, size);
        if self.qr.is_empty() {
            // Still on its way: a quiet box, not a big white one.
            cx.g.cut(card, 28.0, ui::deep().mix(ui::curtain(), 0.8));
            cx.g.cut_ring(card, 28.0, 2.0, ui::edge(0.2));
            return;
        }
        // A small cut: the code needs its white margin.
        cx.g.cut(card, 28.0, hexa(0xFFFFFF, 1.0));
        cx.g.cut_ring(card, 28.0, 2.0, hexa(0xFFFFFF, 1.0));
        let n = self.qr.len();
        // Whole pixels per module (crisp edges), quiet zone inside the card's padding.
        let m = libm::floor(((size - 56.0) / n as f32) as f64) as f32;
        let x0 = libm::round((card.x + (size - m * n as f32) / 2.0) as f64) as f32;
        let y0 = libm::round((card.y + (size - m * n as f32) / 2.0) as f64) as f32;
        let ink = hexa(0x000000, 1.0);
        for (y, row) in self.qr.iter().enumerate() {
            let mut x = 0;
            while x < row.len() {
                if !row[x] {
                    x += 1;
                    continue;
                }
                let start = x;
                while x < row.len() && row[x] {
                    x += 1;
                }
                cx.g.fill(rect(x0 + start as f32 * m, y0 + y as f32 * m, (x - start) as f32 * m, m), ink);
            }
        }
        cx.tx.draw_center(&mut cx.g, display(30.0, 700), t!("Scan with your phone"), card.x + size / 2.0, card.b() + 20.0, ui::paper());
    }
    fn new_code(&mut self, cx: &mut Cx) {
        if self.alive {
            cx.post("/api/tv/pair/start", Value::Object(Default::default()), self.sid, START);
        }
    }
    fn check(&mut self, cx: &mut Cx) {
        if self.alive {
            self.timer = cx.timer(2000.0, self.sid, POLL_T);
        }
    }
    fn signed_in(&mut self, cx: &mut Cx, token: Option<&str>, name: &str) {
        self.alive = false;
        let token = token.filter(|t| !t.is_empty()).unwrap_or("home");
        host::save(TOKEN_KEY, token);
        // Every sign-in becomes a profile on this TV (Boot fills in the picture once the server says who it is).
        let mut list = profiles::load();
        let name_kept = if token == "home" { String::new() } else { String::from(name) };
        profiles::upsert(&mut list, profiles::Profile { token: String::from(token), id: 0, name: name_kept, avatar: String::new() });
        profiles::save(&list);
        cx.toast(&t!("Signed in as {0}", if name.is_empty() { String::from(t!("you")) } else { String::from(name) }));
        let b = Boot::picked(cx);
        cx.nav.push(Nav::Reset(Box::new(b)));
    }
}

/// Text in several styles on one line.
pub fn rich(cx: &mut Cx, x: f32, y: f32, parts: &[(&str, Font, crate::gfx::Rgba)]) -> f32 {
    let mut x = x;
    for (s, f, c) in parts {
        x += cx.tx.draw(&mut cx.g, *f, s, x, y, *c);
    }
    x
}

impl Screen for Pair {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        // The look of Who's watching? (ui::cut_button and ui::signal).
        cx.g.fill(SCREEN, ui::deep());
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 7.0);
        cx.g.push_alpha(a);
        ui::wordmark(cx, ui::EDGE, 62.0, 46.0);
        cx.tx.draw(&mut cx.g, display(64.0, 700), if self.adding { t!("Add a profile") } else { t!("Sign in this TV") }, ui::EDGE - 3.0, 242.0, ui::paper());
        let step = display(36.0, 500);
        let bold = display(36.0, 700);
        for (n, y) in [("1", 352.0), ("2", 406.0)] {
            cx.tx.draw(&mut cx.g, bold, n, ui::EDGE, y, ui::paper());
        }
        rich(cx, ui::EDGE + 44.0, 352.0, &[(t!("Scan the QR code with your phone’s camera,"), step, ui::dust())]);
        rich(cx, ui::EDGE + 44.0, 406.0, &[(t!("or enter this code in Lilin under "), step, ui::dust()), (t!("You › Devices"), bold, ui::paper()), (":", step, ui::dust())]);
        self.draw_qr(cx);
        let mut x = ui::EDGE;
        let y = 494.0;
        let chars: Vec<char> = self.code.chars().collect();
        let n = if chars.is_empty() { 6 } else { chars.len() };
        for i in 0..n {
            if i == 3 {
                x += 40.0;
            }
            let r = rect(x, y, 128.0, 160.0);
            cx.g.cut(r, 16.0, ui::deep().mix(ui::curtain(), 0.8));
            cx.g.cut_ring(r, 16.0, 2.0, ui::edge(0.2));
            if let Some(c) = chars.get(i) {
                let f = display(96.0, 700);
                let mut b = [0u8; 4];
                let s = c.encode_utf8(&mut b);
                cx.tx.draw_center(&mut cx.g, f, s, r.x + 64.0, r.y + (r.h - f.line()) / 2.0, ui::paper());
            } else {
                // The code is on its way: a short flat line walks through the boxes.
                let ph = ((cx.now / 300.0) as usize + i) % n;
                cx.g.fill(rect(r.x + 48.0, r.y + 78.0, 32.0, 3.0), ui::dust().alpha(if ph == 0 { 1.0 } else { 0.3 }));
                cx.ambient = true;
            }
            x += 128.0 + 16.0;
        }
        cx.tx.draw_fit(&mut cx.g, display(28.0, 500), &self.note, ui::EDGE, 682.0, 1180.0, ui::dust());
        // The line lies flat under the QR code (what to do here), or by the button once that has focus.
        let mut focus = (1920.0 - ui::EDGE - 220.0, 220.0);
        if self.home {
            self.lit.set(if self.home_on { 1.0 } else { 0.0 });
            let lit = self.lit.step01(cx, 16.0);
            let f = display(28.0, 500);
            let hw = cx.tx.draw(&mut cx.g, f, t!("No account? Press Down for"), ui::EDGE, ui::FOOT_Y + (ui::FOOT_H - f.line()) / 2.0, ui::dust());
            let label = t!("Use the shared Home network account");
            let w = libm::roundf(ui::pill_w(cx, label, ui::cut_font(true), 34.0, 220.0));
            let r = rect(libm::roundf(ui::EDGE + hw + 28.0), ui::FOOT_Y, w, ui::FOOT_H);
            cx.spot(r, 1, 0);
            ui::cut_button(cx, r, label, lit, false);
            if self.home_on {
                focus = (r.x + w / 2.0, w / 2.0);
            }
        }
        let (mid, half) = self.flat.get_or_insert((Ease::at(focus.0), Ease::at(focus.1)));
        mid.set(focus.0);
        half.set(focus.1);
        let (mid, half) = (mid.step(cx, 14.0), half.step(cx, 14.0));
        ui::signal(cx, mid, half);
        cx.g.pop_alpha();
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if hit.zone == 0 {
            return Tap::Done;
        }
        self.home_on = true;
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        if !self.home {
            return false;
        }
        match k.code {
            key::DOWN | key::UP => {
                // Nothing is focused at first, so a stray OK can't sign the TV in as the shared account.
                self.home_on = k.code == key::DOWN;
                cx.redraw();
                true
            }
            key::ENTER if self.home_on => {
                self.signed_in(cx, None, t!("Home network"));
                true
            }
            _ => false,
        }
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if !self.alive {
            return;
        }
        match tag {
            START => {
                if !res.ok() {
                    let e = res.error();
                    let stop = if e.ends_with('.') || e.ends_with('…') || e.ends_with('!') { "" } else { "." };
                    self.note = alloc::format!("{}{} {}", e, stop, t!("Trying again…"));
                    self.timer = cx.timer(5000.0, self.sid, NEW_T);
                    return;
                }
                self.poll = crate::util::id(&res.json, "poll");
                self.code = String::from(s(&res.json, "code"));
                self.qr = match res.json.get("qr") {
                    Some(Value::Array(rows)) => rows.iter().map(|r| r.as_str().unwrap_or("").bytes().map(|b| b == b'1').collect()).collect(),
                    _ => Vec::new(),
                };
                let mins = libm::round(f(&res.json, "expiresIn").unwrap_or(600.0) / 60.0) as i64;
                self.note = match &self.fixed_note {
                    Some(n) => n.clone(),
                    None => t!("The code changes every {0} minutes.", mins.to_string()),
                };
                self.check(cx);
            }
            POLL => {
                if res.ok() {
                    match s(&res.json, "state") {
                        "approved" => {
                            let g = res.json.get("grant").cloned().unwrap_or(Value::Null);
                            let token = String::from(s(&g, "token"));
                            let name = String::from(s(&g, "name"));
                            self.signed_in(cx, Some(&token), &name);
                            return;
                        }
                        "expired" => {
                            self.new_code(cx);
                            return;
                        }
                        _ => {}
                    }
                }
                self.check(cx);
            }
            _ => {}
        }
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        match tag {
            POLL_T => cx.get(&alloc::format!("/api/tv/pair/poll?id={}", crate::util::enc(&self.poll)), self.sid, POLL),
            NEW_T => self.new_code(cx),
            _ => {}
        }
    }
    fn leave(&mut self, cx: &mut Cx) {
        self.alive = false;
        cx.cancel(self.timer);
    }
}
