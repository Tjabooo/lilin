//! Profiles on this TV (Netflix-style "Who's watching?"): several people stay signed in, each with their own
//! TV session, and the app asks who's watching when it starts. The list lives in localStorage (PROFILES_KEY);
//! the server can hand over profiles someone added for this TV (/api/tv/profiles/inbox, src/tv-profiles.js).
//! The profile in use is the one whose token is in TOKEN_KEY ("home" = the shared Home network account).
use crate::pointer::{Hit, Tap};
use crate::gfx::{rect, Rect, SCREEN};
use crate::host;
use crate::img;
use crate::text::display;
use crate::ui::{self, Ease, Lit};
use crate::util::{i, s};
use crate::{key, t, Cx, Key, Nav, Screen, TOKEN_KEY};
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::{json, Value};

pub const PROFILES_KEY: &str = "lilin:tv-profiles";
pub const DEVICE_KEY: &str = "lilin:tv-device";

#[derive(Clone)]
pub struct Profile {
    pub token: String,
    pub id: i64,
    pub name: String,
    pub avatar: String,
}
impl Profile {
    fn from(v: &Value) -> Option<Profile> {
        let token = String::from(s(v, "token"));
        if token.is_empty() {
            return None;
        }
        Some(Profile { token, id: i(v, "id").unwrap_or(0), name: String::from(s(v, "name")), avatar: String::from(s(v, "avatar")) })
    }
    fn json(&self) -> Value {
        json!({ "token": self.token, "id": self.id, "name": self.name, "avatar": self.avatar })
    }
    pub fn is_home(&self) -> bool {
        self.token == "home"
    }
    fn label(&self) -> String {
        if self.is_home() {
            String::from(t!("Home network"))
        } else if self.name.is_empty() {
            String::from(t!("Profile"))
        } else {
            self.name.clone()
        }
    }
}

pub fn load() -> Vec<Profile> {
    let raw = host::load(PROFILES_KEY).unwrap_or_default();
    match serde_json::from_str::<Value>(&raw) {
        Ok(Value::Array(a)) => a.iter().filter_map(Profile::from).collect(),
        _ => Vec::new(),
    }
}
pub fn save(list: &[Profile]) {
    let v = Value::Array(list.iter().map(|p| p.json()).collect());
    host::save(PROFILES_KEY, &serde_json::to_string(&v).unwrap_or_default());
}
/// Adds a profile, or refreshes the one for the same person (a new sign-in replaces their old token).
pub fn upsert(list: &mut Vec<Profile>, p: Profile) {
    let same = |o: &Profile| o.token == p.token || (p.id > 0 && o.id == p.id && o.is_home() == p.is_home());
    match list.iter().position(same) {
        Some(n) => {
            let mut k = 0;
            list.retain(|o| {
                k += 1;
                k - 1 == n || !same(o)
            });
            list[n] = p;
        }
        None => list.push(p),
    }
}
/// Forgets the profile with this token (its session ended or someone removed it).
pub fn drop_token(token: &str) -> Vec<Profile> {
    let mut list = load();
    list.retain(|p| p.token != token);
    save(&list);
    list
}
/// After the server said who this token is: keep its name and picture fresh, and add it if it's new.
pub fn note_current(token: &str, me: &Value, incoming: &[Value]) -> Vec<Profile> {
    let mut list = load();
    for v in incoming {
        if let Some(p) = Profile::from(v) {
            upsert(&mut list, p);
        }
    }
    if !token.is_empty() {
        let home = token == "home";
        let p = Profile {
            token: String::from(token),
            id: if home { 0 } else { i(me, "id").unwrap_or(0) },
            name: if home { String::new() } else { String::from(s(me, "name")) },
            avatar: if home { String::new() } else { String::from(s(me, "avatar")) },
        };
        upsert(&mut list, p);
    }
    save(&list);
    list
}

/// How far in a tile's corners are cut, as a part of its size.
const CUT: f32 = 0.11;

/// Someone's tile: their photo or their initial; a plus for Add profile.
fn face(cx: &mut Cx, p: Option<&Profile>, r: Rect, lit: f32) {
    let k = libm::roundf(r.w * CUT);
    let ink = ui::dust().mix(ui::paper(), lit);
    match p {
        Some(p) => {
            cx.g.cut(r, k, ui::deep().mix(ui::curtain(), 0.8));
            let url = if p.avatar.is_empty() || p.avatar.starts_with("http") { p.avatar.clone() } else { alloc::format!("{}{}", cx.server, p.avatar) };
            let photo = if url.is_empty() { None } else { cx.picture(&url) };
            match photo {
                Some(i) => {
                    let uv = img::cover(i.w, i.h, r.w, r.h);
                    cx.g.cut_image(i.id, r, uv, k, ui::WHITE.alpha(i.fade * (0.5 + 0.5 * lit)));
                }
                // Their photo is on its way: the bare tile, not a letter that turns into a photo.
                None if !url.is_empty() && !cx.im.failed(&url) => {}
                None => {
                    let first: String = p.label().chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
                    let f = display(r.h * 0.42, 500);
                    cx.tx.draw_center(&mut cx.g, f, &first, r.x + r.w / 2.0, r.y + (r.h - f.line()) / 2.0, ink);
                }
            }
        }
        None => {
            let (mx, my, l) = (r.x + r.w / 2.0, r.y + r.h / 2.0, libm::roundf(r.w * 0.14));
            cx.g.fill(rect(mx - l, my - 1.5, 2.0 * l, 3.0), ink);
            cx.g.fill(rect(mx - 1.5, my - l, 3.0, l - 1.5), ink);
            cx.g.fill(rect(mx - 1.5, my + 1.5, 3.0, l - 1.5), ink);
        }
    }
    cx.g.cut_ring(r, k, 2.0, ui::edge(0.2 + 0.4 * lit));
}
/// The profiles and the buttons under them, for a pointer.
const TILES: u32 = 1;
const FOOT: u32 = 2;

pub struct Picker {
    sid: u32,
    list: Vec<Profile>,
    /// The focused tile (the last one is Add profile); None = the buttons under the row.
    at: Option<usize>,
    /// Which button under the row: 0 Manage profiles, 1 Settings (this TV's own: the screensaver).
    foot: usize,
    managing: bool,
    /// The tile waiting for a second OK to be removed.
    confirm: Option<usize>,
    /// The Home network account works here (we're at home), so it can be added back.
    home_ok: bool,
    /// Opened with Switch profile over the app: Back goes back to it, still as the same profile.
    over: bool,
    /// The tile Up returns to from the buttons below.
    last: usize,
    lit: Lit,
    shown: Ease,
    /// Where the line lies flat: the middle and half the width of what has focus (None until the first frame).
    flat: Option<(Ease, Ease)>,
    /// Coming from the splash: when that began (0 = with the next frame), None once it's done.
    intro: Option<f64>,
}
/// How long the splash takes to become this screen.
const INTRO_MS: f64 = 1400.0;
impl Picker {
    /// Right after the splash, which turns into this screen: its wordmark fades where it is, its line sinks and
    /// stretches out into the wave, and the profiles come in over it.
    pub fn after_splash(cx: &mut Cx, list: Vec<Profile>, home_ok: bool) -> Picker {
        let mut p = Picker::new(cx, list, home_ok);
        p.intro = Some(0.0);
        p.shown = Ease::at(1.0);
        p
    }
    /// How many seconds into that it is (by the clock, so a slow TV takes no longer over it); None once it's done.
    fn arriving(&mut self, cx: &mut Cx) -> Option<f32> {
        let t0 = self.intro?;
        let t0 = if t0 > 0.0 { t0 } else { cx.now };
        let t = cx.now - t0;
        self.intro = if t < INTRO_MS { Some(t0) } else { None };
        self.intro?;
        cx.moving = true;
        Some((t / 1000.0) as f32)
    }
    pub fn new(cx: &mut Cx, list: Vec<Profile>, home_ok: bool) -> Picker {
        let sid = cx.sid();
        let current = cx.token().unwrap_or_default();
        let at = list.iter().position(|p| p.token == current).unwrap_or(0);
        Picker { sid, list, at: Some(at), foot: 0, managing: false, confirm: None, home_ok, over: false, last: at, lit: Lit::default(), shown: Ease::at(0.0), flat: None, intro: None }
    }
    /// Switch profile: Who's watching? over the app, so Back returns to it unchanged.
    pub fn switching(cx: &mut Cx, list: Vec<Profile>) -> Picker {
        let mut p = Picker::new(cx, list, true);
        p.over = true;
        p
    }
    fn tiles(&self) -> usize {
        self.list.len() + if self.managing { 0 } else { 1 }
    }
    fn pick(&mut self, cx: &mut Cx, n: usize) {
        if let Some(p) = self.list.get(n) {
            host::save(TOKEN_KEY, &p.token);
            let b = super::pair::Boot::picked(cx);
            cx.nav.push(Nav::Reset(Box::new(b)));
        } else {
            let has_home = self.list.iter().any(|p| p.is_home());
            let p = super::pair::Pair::adding(cx, self.home_ok && !has_home);
            cx.push(Box::new(p));
        }
    }
    fn remove(&mut self, cx: &mut Cx, n: usize) {
        let gone = self.list.remove(n);
        save(&self.list);
        if !gone.is_home() {
            // End that session on the server too (it was only on this TV).
            cx.post_as("/api/auth/logout", &gone.token);
        }
        if cx.token().as_deref() == Some(gone.token.as_str()) {
            host::forget(TOKEN_KEY);
        }
        cx.toast(&t!("Removed {0}", gone.label()));
        self.confirm = None;
        if self.list.is_empty() {
            let p = super::pair::Pair::new(cx, self.home_ok, None);
            cx.nav.push(Nav::Reset(Box::new(p)));
            return;
        }
        self.at = Some(n.min(self.list.len() - 1));
    }
}
impl Screen for Picker {
    fn calm(&self) -> bool {
        !self.managing
    }
    fn picker(&self) -> bool {
        true
    }
    fn sid(&self) -> u32 {
        self.sid
    }
    fn refresh(&mut self, _cx: &mut Cx) {
        self.list = load();
    }
    fn draw(&mut self, cx: &mut Cx) {
        cx.g.fill(SCREEN, ui::deep());
        self.shown.set(1.0);
        let arriving = self.arriving(cx);
        let a = self.shown.step01(cx, 7.0);
        cx.g.push_alpha(a);
        if let Some(t) = arriving.filter(|t| *t < 0.6) {
            cx.g.push_alpha(1.0 - ui::smooth(0.0, 0.6, t));
            ui::wordmark(cx, 960.0 - ui::wordmark_w(ui::SPLASH_SIZE) / 2.0, ui::SPLASH_Y, ui::SPLASH_SIZE);
            cx.g.pop_alpha();
        }
        cx.g.push_alpha(arriving.map_or(1.0, |t| ui::smooth(0.65, 1.35, t)));
        ui::wordmark(cx, ui::EDGE, 62.0, 46.0);
        let title = if self.managing { t!("Manage profiles") } else { t!("Who’s watching?") };
        cx.tx.draw_center(&mut cx.g, display(64.0, 700), title, 960.0, 242.0, ui::paper());

        match self.at {
            Some(k) => self.lit.focus(1000 + k as u64),
            None => self.lit.focus(1 + if self.managing { 0 } else { self.foot as u64 }),
        }
        self.lit.step(cx);
        let n = self.tiles();
        let size = if n > 5 { 200.0 } else { 240.0 };
        let gap = if n > 5 { 56.0 } else { 72.0 };
        let total = n as f32 * size + (n as f32 - 1.0) * gap;
        let x0 = 960.0 - total / 2.0;
        let y = 420.0;
        let mut focus = (960.0, size / 2.0);
        for k in 0..n {
            let lit = self.lit.get(1000 + k as u64);
            let r = rect(x0 + k as f32 * (size + gap), y, size, size);
            if self.at == Some(k) {
                focus.0 = r.x + size / 2.0;
            }
            cx.spot_card(r, size + 80.0, TILES, k);
            let p = self.list.get(k).cloned();
            face(cx, p.as_ref(), r, lit);
            if self.managing {
                // A remove badge on the corner: OK removes.
                let b = rect(r.r() - 33.0, r.y - 21.0, 54.0, 54.0);
                cx.g.cut(b, 10.0, ui::curtain().mix(ui::paper(), lit));
                cx.g.cut_ring(b, 10.0, 2.0, ui::edge(0.2 + 0.8 * lit));
                let (mx, my, d) = (b.x + 27.0, b.y + 27.0, 10.0);
                let ink = ui::dust().mix(ui::deep(), lit);
                cx.g.stroke(&[(mx - d, my - d), (mx + d, my + d)], 3.0, ink);
                cx.g.stroke(&[(mx - d, my + d), (mx + d, my - d)], 3.0, ink);
            }
            let label = match &p {
                Some(p) => p.label(),
                None => String::from(t!("Add profile")),
            };
            let f = display(36.0, if lit > 0.5 { 700 } else { 500 });
            let max = size + gap - 12.0;
            let label = cx.tx.fit(f, &label, max);
            cx.tx.draw_center(&mut cx.g, f, &label, r.x + size / 2.0, r.b() + 28.0, ui::dust().mix(ui::paper(), lit));
            if self.confirm == Some(k) {
                cx.tx.draw_center(&mut cx.g, display(26.0, 700), t!("OK again removes"), r.x + size / 2.0, r.b() + 78.0, ui::bulb());
            }
        }
        // Manage profiles and this TV's Settings (screens/settings.rs), side by side; or Done.
        let labels: &[&str] = if self.managing { &[t!("Done")] } else { &[t!("Manage profiles"), t!("Settings")] };
        let widths: Vec<f32> = labels.iter().map(|l| libm::roundf(ui::pill_w(cx, l, ui::cut_font(true), 34.0, 220.0))).collect();
        let mut x = libm::roundf(960.0 - (widths.iter().sum::<f32>() + 24.0 * (labels.len() as f32 - 1.0)) / 2.0);
        for (i, (label, w)) in labels.iter().zip(&widths).enumerate() {
            let r = rect(x, ui::FOOT_Y, *w, ui::FOOT_H);
            cx.spot(r, FOOT, i);
            ui::cut_button(cx, r, label, self.lit.get(1 + i as u64), false);
            if self.at.is_none() && (self.managing || self.foot == i) {
                focus = (x + w / 2.0, w / 2.0);
            }
            x += w + 24.0;
        }
        let (mid, half) = self.flat.get_or_insert((Ease::at(focus.0), Ease::at(focus.1)));
        mid.set(focus.0);
        half.set(focus.1);
        let (mid, half) = (mid.step(cx, 14.0), half.step(cx, 14.0));
        cx.g.pop_alpha();
        match arriving {
            Some(t) => ui::signal_from_splash(cx, t, mid, half),
            None => ui::signal(cx, mid, half),
        }
        cx.g.pop_alpha();
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        match hit.zone {
            TILES => {
                if self.confirm != Some(hit.n) {
                    self.confirm = None;
                }
                self.at = Some(hit.n);
            }
            FOOT => {
                if let Some(at) = self.at {
                    self.last = at;
                }
                self.at = None;
                self.confirm = None;
                self.foot = hit.n;
            }
            _ => return Tap::Done,
        }
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        let n = self.tiles();
        match k.code {
            key::LEFT if self.at.is_none() => self.foot = 0,
            key::RIGHT if self.at.is_none() => self.foot = if self.managing { 0 } else { 1 },
            key::LEFT => {
                if let Some(at) = self.at {
                    self.at = Some(at.saturating_sub(1));
                    self.confirm = None;
                }
            }
            key::RIGHT => {
                if let Some(at) = self.at {
                    self.at = Some((at + 1).min(n.saturating_sub(1)));
                    self.confirm = None;
                }
            }
            key::DOWN => {
                if let Some(at) = self.at {
                    self.last = at;
                }
                self.at = None;
                self.confirm = None;
            }
            key::UP => {
                if self.at.is_none() {
                    self.at = Some(self.last.min(n.saturating_sub(1)));
                }
            }
            key::ENTER => match self.at {
                None if self.foot == 1 && !self.managing => {
                    let s = super::settings::Settings::new(cx, false);
                    cx.push(Box::new(s));
                }
                None => {
                    self.managing = !self.managing;
                    self.confirm = None;
                    if !self.managing {
                        self.at = Some(0);
                    }
                }
                Some(at) if self.managing => {
                    if self.confirm == Some(at) {
                        self.remove(cx, at);
                    } else {
                        self.confirm = Some(at);
                    }
                }
                Some(at) => self.pick(cx, at),
            },
            key::BACK if self.managing => {
                self.managing = false;
                self.confirm = None;
                self.at = Some(0);
            }
            key::BACK if self.confirm.is_some() => self.confirm = None,
            key::BACK if self.over => {
                // Back to the app as the same profile; if that profile was just removed, in as the first one left.
                let current = cx.token().unwrap_or_default();
                if self.list.iter().any(|p| p.token == current) {
                    cx.back();
                } else {
                    self.pick(cx, 0);
                }
            }
            _ => return false,
        }
        cx.redraw();
        true
    }
}
