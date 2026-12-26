//! Settings, a page of its own: the parts on the left, the chosen part's choices on the right, each one in force as soon
//! as it's picked. Opened from Who's watching? (this TV's own choices only) or from the bar of the start page, where the
//! person's own come along (kept in their account: POST /api/tv/settings).
use super::player;
use super::screensaver::{self, Saver};
use crate::pointer::{Hit, Tap};
use crate::gfx::{rect};
use crate::host;
use crate::text::{body, display};
use crate::ui::{self, Ease, Lit};
use crate::{key, t, updates, Cx, Key, Res, Screen};
use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::{json, Value};

/// The server's answer to Check for updates, and to a changed account setting.
const VERSION: u32 = 1;
const SAVED: u32 = 2;
const SLOW_T: u32 = 1;

const LEFT_W: f32 = 400.0;
const RIGHT_X: f32 = 600.0;
const TOP: f32 = 180.0;

#[derive(Clone, Copy, PartialEq)]
enum Part {
    Watching,
    Subtitles,
    Discover,
    Screensaver,
    Updates,
}
#[derive(Clone, Copy, PartialEq)]
enum What {
    SkipIntro,
    Autoplay,
    Still,
    Filler,
    SubSize,
    SubStyle,
    Echo,
    Anime,
    Spoilers,
    Wait,
    TryIt,
    Check,
}
struct Opt {
    what: What,
    name: &'static str,
    help: String,
    choices: Vec<String>,
    /// The choice in force (None: a button that does something).
    on: Option<usize>,
}

/// The parts on the left and the choices on the right, for a pointer.
const PARTS: u32 = 1;
const CHOICES: u32 = 2;

pub struct Settings {
    sid: u32,
    /// Somebody's profile is in: their own settings show too.
    mine: bool,
    part: usize,
    /// On the right: which option and which of its choices.
    at: Option<(usize, usize)>,
    status: String,
    /// Checking, or a newer version is on its way: OK waits.
    busy: bool,
    lit: Lit,
    shown: Ease,
    /// The account setting being saved, and what it was (put back when the server says no).
    was: Option<(&'static str, Value)>,
}
impl Settings {
    pub fn new(cx: &mut Cx, mine: bool) -> Settings {
        Settings { sid: cx.sid(), mine, part: 0, at: None, status: String::new(), busy: false, lit: Lit::default(), shown: Ease::at(0.0), was: None }
    }
    fn parts(&self) -> Vec<(Part, &'static str)> {
        alloc::vec![
            (Part::Watching, t!("Watching")),
            (Part::Subtitles, t!("Subtitles")),
            (Part::Discover, t!("Discover")),
            (Part::Screensaver, t!("Screensaver")),
            (Part::Updates, t!("Updates")),
        ]
    }
    fn options(&self, cx: &Cx) -> Vec<Opt> {
        let words = |l: &[&str]| l.iter().map(|x| String::from(*x)).collect::<Vec<_>>();
        let mut out = Vec::new();
        match self.parts()[self.part].0 {
            Part::Watching => {
                if self.mine {
                    out.push(Opt { what: What::SkipIntro, name: t!("Skip intro"), help: String::from(t!("A button while the opening titles play, or straight past them.")),
                        choices: words(&[t!("Show the button"), t!("Skip by itself")]), on: Some((cx.state.setting("skipIntro") == "auto") as usize) });
                }
                out.push(Opt { what: What::Autoplay, name: t!("Autoplay next episode"), help: String::from(t!("On this TV. Off: the next one waits until you press OK.")),
                    choices: words(&[t!("On"), t!("Off")]), on: Some(!player::autoplay_on() as usize) });
                if self.mine {
                    let n = cx.state.me.get("settings").and_then(|v| crate::util::i(v, "stillWatching")).unwrap_or(3);
                    out.push(Opt { what: What::Still, name: t!("Still watching?"), help: String::from(t!("Asks when this many episodes have played on their own.")),
                        choices: alloc::vec![2.to_string(), 3.to_string(), 4.to_string(), String::from(t!("Never"))], on: Some(match n { 2 => 0, 4 => 2, 0 => 3, _ => 1 }) });
                    out.push(Opt { what: What::Filler, name: t!("Filler in anime"), help: String::from(t!("Filler episodes aren’t part of the main story.")),
                        choices: words(&[t!("Play them"), t!("Skip them")]), on: Some((cx.state.setting("skipFiller") == "skip") as usize) });
                }
            }
            Part::Subtitles => {
                out.push(Opt { what: What::SubSize, name: t!("Size"), help: String::new(), choices: crate::subs::sizes(), on: Some(cx.subs.size) });
                out.push(Opt { what: What::SubStyle, name: t!("Style"), help: String::new(), choices: crate::subs::styles(), on: Some(cx.subs.style) });
                out.push(Opt { what: What::Echo, name: t!("What did they say?"), help: String::from(t!("With subtitles off: skip back 30 seconds or less and they show until you’re back where you were.")),
                    choices: words(&[t!("Show them"), t!("Leave them off")]), on: Some(!player::echo_on() as usize) });
            }
            Part::Discover => {
                if self.mine {
                    let on = match cx.state.setting("tvAnime") {
                        "on" => 1,
                        "off" => 2,
                        _ => 0,
                    };
                    out.push(Opt { what: What::Anime, name: t!("Anime tab"), help: String::from(t!("Never keeps anime out of the other rows on the TV too. Search still finds it.")),
                        choices: words(&[t!("If I watch anime"), t!("Always"), t!("Never")]), on: Some(on) });
                }
                out.push(Opt { what: What::Spoilers, name: t!("Spoilers"), help: String::from(t!("Hides the pictures and descriptions of episodes you haven’t got to yet, on this TV.")),
                    choices: words(&[t!("Show everything"), t!("Hide spoilers")]), on: Some(crate::shield::on() as usize) });
            }
            Part::Screensaver => {
                out.push(Opt { what: What::Wait, name: t!("Screensaver"), help: String::from(t!("When this TV sits on a menu, it shows pictures from the library. OK opens the title; any other button takes you back.")),
                    choices: alloc::vec![String::from(t!("Off")), t!("{0} min", "5"), t!("{0} min", "15")],
                    on: Some(match screensaver::minutes() { 0 => 0, 15 => 2, _ => 1 }) });
                out.push(Opt { what: What::TryIt, name: "", help: String::new(), choices: words(&[t!("Try it now")]), on: None });
            }
            Part::Updates => {
                out.push(Opt { what: What::Check, name: t!("Updates"), help: match cx.updates.number {
                    0 => String::from(t!("Lilin updates itself while nobody is using it.")),
                    n => t!("Version {0}. Lilin updates itself while nobody is using it.", n.to_string()),
                }, choices: words(&[t!("Check for updates")]), on: None });
            }
        }
        out
    }
    /// The account's own setting: in force here at once, and saved on the server.
    fn save(&mut self, cx: &mut Cx, k: &'static str, v: Value) {
        if !cx.state.me.is_object() {
            return;
        }
        if !cx.state.me["settings"].is_object() {
            cx.state.me["settings"] = json!({});
        }
        self.was = Some((k, cx.state.me["settings"][k].clone()));
        cx.state.me["settings"][k] = v.clone();
        let mut body = json!({});
        body[k] = v;
        cx.post("/api/tv/settings", body, self.sid, SAVED);
    }
    fn choose(&mut self, cx: &mut Cx, what: What, n: usize) {
        match what {
            What::SkipIntro => self.save(cx, "skipIntro", json!(["button", "auto"][n.min(1)])),
            What::Filler => self.save(cx, "skipFiller", json!(["play", "skip"][n.min(1)])),
            What::Still => self.save(cx, "stillWatching", json!([2, 3, 4, 0][n.min(3)])),
            What::Anime => self.save(cx, "tvAnime", json!(["auto", "on", "off"][n.min(2)])),
            What::Autoplay => host::save(player::AUTOPLAY_KEY, if n == 0 { "true" } else { "false" }),
            What::SubSize => cx.subs.pick(Some(n), None),
            What::SubStyle => cx.subs.pick(None, Some(n)),
            What::Echo => host::save(player::ECHO_KEY, if n == 0 { "true" } else { "false" }),
            What::Spoilers => crate::shield::set(n == 1),
            What::Wait => {
                host::save(screensaver::KEY, screensaver::CHOICES[n.min(2)]);
                screensaver::arm(cx);
            }
            What::TryIt => {
                let sv = Saver::new(cx);
                cx.push(Box::new(sv));
            }
            What::Check => {
                if !self.busy {
                    self.busy = true;
                    self.status = String::from(t!("Checking…"));
                    cx.get("/api/tv/version", self.sid, VERSION);
                }
            }
        }
    }
    fn key_of(o: usize, c: usize) -> u64 {
        100 + o as u64 * 10 + c as u64
    }
    fn enter(&self, cx: &Cx, o: usize) -> (usize, usize) {
        (o, self.options(cx).get(o).and_then(|x| x.on).unwrap_or(0))
    }
}

impl Screen for Settings {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn idle_ok(&self) -> bool {
        self.mine && !self.busy
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 12.0);
        cx.g.push_alpha(a);
        ui::brand(cx, t!("Settings"), 60.0);
        self.lit.focus(match self.at {
            None => 1 + self.part as u64,
            Some((o, c)) => Self::key_of(o, c),
        });
        self.lit.step(cx);
        let parts = self.parts();
        for (n, (_, name)) in parts.iter().enumerate() {
            let r = rect(ui::EDGE, TOP + n as f32 * 92.0, LEFT_W, 76.0);
            cx.spot(r, PARTS, n);
            let lit = self.lit.get(1 + n as u64);
            // The part that's open keeps its box and its weight while the focus is on the right.
            if n == self.part {
                cx.g.cut(r, 14.0, ui::deep().mix(ui::curtain(), 0.7));
                cx.g.cut_ring(r, 14.0, 2.0, ui::edge(0.26));
                ui::line_item(cx, r, "", body(32.0, 700), lit, false);
                let f = body(32.0, 700);
                cx.tx.draw(&mut cx.g, f, name, r.x + 26.0, r.y + (r.h - f.line()) / 2.0, ui::paper());
            } else {
                ui::line_item(cx, r, name, body(32.0, 500), lit, false);
            }
        }
        cx.g.fill(rect(RIGHT_X - 56.0, TOP, 2.0, 780.0), ui::edge(0.16));

        let w = 1920.0 - ui::EDGE - RIGHT_X;
        let mut y = TOP;
        if parts[self.part].0 == Part::Subtitles {
            // On a dark picture's stand-in, as they'd look over a film.
            let r = rect(RIGHT_X, y, w, 250.0);
            cx.g.cut(r, 24.0, ui::deep().mix(ui::seat(), 0.7));
            cx.g.cut_ring(r, 24.0, 2.0, ui::edge(0.2));
            crate::subs::draw_at(cx, t!("This is how subtitles look."), r.x + w / 2.0, w - 80.0, r.b() - 60.0);
            y += 292.0;
        }
        let (hf, tf) = (display(34.0, 700), body(26.0, 400));
        for (o, opt) in self.options(cx).iter().enumerate() {
            if !opt.name.is_empty() {
                cx.tx.draw(&mut cx.g, hf, opt.name, RIGHT_X, y, ui::paper());
                y += 50.0;
            }
            if !opt.help.is_empty() {
                let n = cx.tx.wrap(tf, &opt.help, w, 2).len() as f32;
                cx.tx.para(&mut cx.g, tf, &opt.help, RIGHT_X, y, w, 2, 36.0, ui::dust());
                y += n * 36.0 + 4.0;
            }
            y += 14.0;
            let mut x = RIGHT_X;
            for (c, l) in opt.choices.iter().enumerate() {
                let bw = libm::roundf(ui::pill_w(cx, l, ui::cut_font(true), 34.0, 150.0) + if opt.on.is_some() { 30.0 } else { 0.0 });
                let r = rect(x, y, bw, 70.0);
                cx.spot(r, CHOICES, o << 8 | c);
                let lit = self.lit.get(Self::key_of(o, c));
                ui::cut_button(cx, r, l, lit, opt.on == Some(c));
                ui::under(cx, r, lit);
                x += bw + 18.0;
            }
            if opt.what == What::Check && !self.status.is_empty() {
                let max = 1920.0 - ui::EDGE - x - 12.0;
                let n = cx.tx.wrap(tf, &self.status, max, 3).len() as f32;
                cx.tx.para(&mut cx.g, tf, &self.status, x + 12.0, y + 35.0 - n * 17.0, max, 3, 34.0, ui::paper());
            }
            y += 70.0 + 44.0;
        }
        cx.g.pop_alpha();
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        match hit.zone {
            PARTS => {
                self.at = None;
                self.part = hit.n;
                Tap::Done
            }
            CHOICES => {
                self.at = Some((hit.n >> 8, hit.n & 0xff));
                Tap::Ok
            }
            _ => Tap::Done,
        }
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        let opts = self.options(cx);
        match (k.code, self.at) {
            (key::UP, None) => self.part = self.part.saturating_sub(1),
            (key::DOWN, None) => self.part = (self.part + 1).min(self.parts().len() - 1),
            (key::RIGHT | key::ENTER, None) => self.at = Some(self.enter(cx, 0)),
            (key::LEFT, None) => {}
            (key::BACK, None) => cx.back(),
            (key::LEFT, Some((_, 0))) | (key::BACK, Some(_)) => self.at = None,
            (key::LEFT, Some((o, c))) => self.at = Some((o, c - 1)),
            (key::RIGHT, Some((o, c))) => {
                if opts.get(o).is_some_and(|x| c + 1 < x.choices.len()) {
                    self.at = Some((o, c + 1));
                }
            }
            (key::UP, Some((o, _))) => {
                if o > 0 {
                    self.at = Some(self.enter(cx, o - 1));
                }
            }
            (key::DOWN, Some((o, _))) => {
                if o + 1 < opts.len() {
                    self.at = Some(self.enter(cx, o + 1));
                }
            }
            (key::ENTER, Some((o, c))) => {
                if let Some(x) = opts.get(o).map(|x| x.what) {
                    self.choose(cx, x, c);
                }
            }
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        cx.redraw();
        if tag == SAVED {
            let was = self.was.take();
            if !res.ok() {
                if let Some((k, v)) = was {
                    cx.state.me["settings"][k] = v;
                }
                cx.toast(&t!("Couldn’t save that: {0}", res.error()));
            }
            return;
        }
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
                    updates::restart(self.mine, true);
                    cx.timer(12_000.0, self.sid, SLOW_T);
                    t!("Updating…")
                }
                1 => t!("A new version installs by itself when you leave Lilin."),
                _ => t!("You have the newest version."),
            }
        });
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
