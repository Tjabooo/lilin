//! Lilin's look on the TV (docs/design/revamp.md): a velvet room lit from above, Bricolage Grotesque for
//! titles, the gold bulb for focus and progress only. Shared pieces every screen draws with.
use crate::t;
use crate::gfx::{hex, rect, Rect, Rgba, SCREEN};
use crate::img;
use crate::text::{body, display, Font};
use crate::Cx;
use alloc::collections::BTreeMap;

// The palette: Lilin's own (ink, bone and signal red) unless the person picked another theme in
// Settings → Appearance (theme.rs maps the web's themes onto these names). Read through the functions below.
pub use crate::theme::{alert, bulb, curtain, deep, dust, hair, line, on_bulb, paper, seat};
/// The room itself: flat, near black (or near white), the same behind every screen.
pub fn velvet() -> Rgba {
    deep()
}
pub const WHITE: Rgba = hex(0xFFFFFF);
pub const EDGE: f32 = 96.0;

pub const F_BODY: Font = body(30.0, 400);

/// Eases toward a target; frames keep coming until it gets there.
#[derive(Clone, Copy, Default)]
pub struct Ease {
    pub v: f32,
    pub to: f32,
}
impl Ease {
    pub fn at(v: f32) -> Ease {
        Ease { v, to: v }
    }
    pub fn set(&mut self, to: f32) {
        self.to = to;
    }
    pub fn jump(&mut self, to: f32) {
        self.v = to;
        self.to = to;
    }
    /// Steps and returns the value. `speed`: higher is snappier (14 ≈ 0.25 s).
    pub fn step(&mut self, cx: &mut Cx, speed: f32) -> f32 {
        let d = self.to - self.v;
        if libm::fabsf(d) < 0.35 && libm::fabsf(d) < libm::fabsf(self.to) * 0.002 + 0.35 {
            self.v = self.to;
        } else {
            self.v += d * (1.0 - libm::expf(-cx.dt * speed));
            cx.moving = true;
        }
        self.v
    }
    /// Same for values between 0 and 1 (opacity, scale amounts).
    pub fn step01(&mut self, cx: &mut Cx, speed: f32) -> f32 {
        let d = self.to - self.v;
        if libm::fabsf(d) < 0.004 {
            self.v = self.to;
        } else {
            self.v += d * (1.0 - libm::expf(-cx.dt * speed));
            cx.moving = true;
        }
        self.v
    }
}

/// How lit each recently focused thing is (0..1), so focus grows in and fades out instead of jumping.
#[derive(Default)]
pub struct Lit {
    vals: BTreeMap<u64, f32>,
    on: u64,
}
pub fn hash(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h | 1
}
impl Lit {
    pub fn focus(&mut self, k: u64) {
        self.on = k;
    }
    pub fn none(&mut self) {
        self.on = 0;
    }
    /// Steps every value once per frame (call before drawing).
    pub fn step(&mut self, cx: &mut Cx) {
        let a = 1.0 - libm::expf(-cx.dt * 16.0);
        let on = self.on;
        if on != 0 {
            self.vals.entry(on).or_insert(0.0);
        }
        let mut moving = false;
        self.vals.retain(|k, v| {
            let to = if *k == on { 1.0 } else { 0.0 };
            *v += (to - *v) * a;
            if libm::fabsf(to - *v) < 0.01 {
                *v = to;
            } else {
                moving = true;
            }
            *v > 0.0 || *k == on
        });
        if moving {
            cx.moving = true;
        }
    }
    pub fn get(&self, k: u64) -> f32 {
        self.vals.get(&k).copied().unwrap_or(0.0)
    }
}

/// The room: one flat colour. Full screen, drawn under everything.
pub fn room(cx: &mut Cx) {
    cx.g.fill(SCREEN, deep());
}

/// Lilin's wordmark (the drawn LiLiN capitals, public/tv-rs/wordmark.png: white, tinted here), in the text's
/// colour. Placed like a line of display text `size` px big starting at (x, y); returns its width.
pub fn wordmark(cx: &mut Cx, x: f32, y: f32, size: f32) -> f32 {
    let h = size * 0.82;
    let w = h * 2098.0 / 1016.0;
    let url = wordmark_url(cx);
    match cx.picture(&url) {
        Some(p) => {
            let c = paper().alpha(p.fade);
            cx.g.image(p.id, rect(x, y + size * 0.24, w, h), [0.0, 0.0, 1.0, 1.0], 0.0, c);
        }
        // Typed only when the drawing can't be had at all: while it loads, letters of another shape would flash by.
        None if cx.im.failed(&url) => {
            let f = display(size, 800);
            cx.tx.draw(&mut cx.g, f, "LILIN", x, y, paper());
        }
        None => {}
    }
    w
}
fn wordmark_url(cx: &Cx) -> alloc::string::String {
    alloc::format!("{}/tv-rs/wordmark.png", cx.server)
}
/// Asked for as the app starts: host.js has it decoded by then and hands it over before the first frame, so the app's
/// splash takes over from the page's without a change.
pub fn wordmark_first(cx: &mut Cx) {
    let url = wordmark_url(cx);
    cx.picture(&url);
    cx.im.pump();
}
/// A tick, `size` px wide, in the middle of (x, y).
pub fn tick(cx: &mut Cx, x: f32, y: f32, size: f32, c: Rgba) {
    let k = size / 23.0;
    let w = (3.0 * k).max(2.0);
    cx.g.stroke(&[(x - 11.5 * k, y + 1.0 * k), (x - 3.5 * k, y + 9.0 * k)], w, c);
    cx.g.stroke(&[(x - 4.5 * k, y + 9.0 * k), (x + 11.5 * k, y - 8.0 * k)], w, c);
}
/// A tick in a small cut badge (an episode you've watched), size px wide, top-left at (x, y).
pub fn tick_badge(cx: &mut Cx, x: f32, y: f32, size: f32) {
    let r = rect(x, y, size, size);
    cx.g.cut(r, size * 0.2, deep());
    cx.g.cut_ring(r, size * 0.2, 2.0, edge(0.35));
    tick(cx, x + size / 2.0, y + size / 2.0, size * 0.44, paper());
}
/// A screen's heading: the wordmark and the section's name (Discover, Search…).
pub fn brand(cx: &mut Cx, name: &str, y: f32) {
    let w = wordmark(cx, EDGE, y, 46.0);
    cx.tx.draw(&mut cx.g, display(32.0, 500), name, EDGE + w + 28.0, y + 9.0, dust());
}
/// The screen's light: a thin line in the accent, glowing (the icon's horizon, under the wordmark).
pub fn signal_line(cx: &mut Cx, mid: f32, y: f32, w: f32, lit: f32) {
    let r = rect(mid - w / 2.0, y - 1.5, w, 3.0);
    cx.g.glow(r, 1.5, 22.0, bulb().alpha(0.45 * lit));
    cx.g.round(r, 1.5, bulb().alpha(lit));
}

/// A dark or light veil under words on a picture.
pub fn label_box(cx: &mut Cx, r: Rect, c: Rgba) {
    cx.g.cut(r, 7.0, c);
    cx.g.cut_ring(r, 7.0, 2.0, edge(0.25));
}

#[derive(Clone, Copy, PartialEq)]
pub enum Pill {
    Plain,
    Primary,
    Quiet,
    /// Play: the one gold button (outlined in gold until it has focus).
    Gold,
}
/// A button in the quiet look: cut corners, a thin edge, brighter with focus (lit 0..1) and the accent's line under
/// it. `Primary`: the choice in force among several. `Gold`: the main thing to do here, filled.
pub fn pill(cx: &mut Cx, r: Rect, label: &str, f: Font, kind: Pill, lit: f32) {
    let r = rect(libm::roundf(r.x), libm::roundf(r.y), libm::roundf(r.w), libm::roundf(r.h));
    let k = libm::roundf((r.h * 0.19).min(16.0));
    if kind == Pill::Quiet {
        // At rest only its words; the box comes with the focus.
        cx.g.push_alpha(lit);
        cx.g.cut(r, k, deep().mix(curtain(), 1.0));
        cx.g.cut_ring(r, k, 2.0, edge(0.6));
        cx.g.pop_alpha();
    } else {
        let (bg, e) = match kind {
            Pill::Gold => (deep().mix(paper(), 0.88 + 0.12 * lit), 0.88 + 0.12 * lit),
            Pill::Primary => (deep().mix(curtain(), 1.0), 0.34 + 0.26 * lit),
            _ => (deep().mix(curtain(), 0.4 + 0.6 * lit), 0.2 + 0.4 * lit),
        };
        cx.g.cut(r, k, bg);
        cx.g.cut_ring(r, k, 2.0, edge(e));
    }
    let fg = match kind {
        Pill::Gold => deep(),
        Pill::Primary => paper(),
        Pill::Plain => dust().mix(paper(), 0.6 + 0.4 * lit),
        Pill::Quiet => dust().mix(paper(), 0.4 + 0.6 * lit),
    };
    under(cx, r, lit);
    let f = Font { weight: if lit > 0.5 || matches!(kind, Pill::Primary | Pill::Gold) { 700 } else { 500 }, ..f };
    let max = r.w - 24.0;
    let label = cx.tx.fit(f, label, max);
    cx.tx.draw_center(&mut cx.g, f, &label, r.x + r.w / 2.0, r.y + (r.h - f.line()) / 2.0, fg);
}
/// The accent's line under something with focus.
pub fn under(cx: &mut Cx, r: Rect, lit: f32) {
    if lit > 0.0 {
        cx.g.fill(rect(r.x, r.b() + 8.0, r.w, 4.0), bulb().alpha(lit));
    }
}
/// One line of a list or a dialog: its words on the left, the same edges as a button. `ticked`: the choice in force.
pub fn line_item(cx: &mut Cx, r: Rect, label: &str, f: Font, lit: f32, ticked: bool) {
    let k = libm::roundf((r.h * 0.19).min(16.0));
    if lit > 0.0 {
        cx.g.cut(r, k, deep().mix(seat(), 0.8 * lit));
        cx.g.cut_ring(r, k, 2.0, edge(0.12 + 0.48 * lit));
        cx.g.fill(rect(r.x, r.y + k, 4.0, r.h - k), bulb().alpha(lit));
    }
    let f = Font { weight: if lit > 0.5 || ticked { 700 } else { 500 }, ..f };
    cx.tx.draw_fit(&mut cx.g, f, label, r.x + 26.0, r.y + (r.h - f.line()) / 2.0, r.w - 84.0, dust().mix(paper(), if ticked { 1.0 } else { lit }));
    if ticked {
        tick(cx, r.r() - 32.0, r.y + r.h / 2.0, 22.0, paper());
    }
}
/// The width a pill needs for its label.
pub fn pill_w(cx: &mut Cx, label: &str, f: Font, pad: f32, min: f32) -> f32 {
    (cx.tx.width(f, label) + pad * 2.0).max(min)
}

// The quiet look of the screens around Who's watching? (ebi's pick, 2026-12): cut corners, thin edges, no glow. The
// accent is only on a line, which lies flat by whatever has focus.
/// Where the line across the screen runs, and the row of buttons under it.
pub const LINE_Y: f32 = 802.0;
pub const FOOT_Y: f32 = 860.0;
pub const FOOT_H: f32 = 74.0;

/// An edge in the text's colour, `a` strong. Not see-through: it hides the steps of the slanted edge under it.
pub fn edge(a: f32) -> Rgba {
    deep().mix(paper(), a)
}
pub fn cut_font(lit: bool) -> Font {
    display(30.0, if lit { 700 } else { 500 })
}
/// A button with cut corners, brighter with focus (lit 0..1). `ticked`: the choice in force, among several.
pub fn cut_button(cx: &mut Cx, r: Rect, label: &str, lit: f32, ticked: bool) {
    cx.g.cut(r, 14.0, deep().mix(curtain(), 0.4 + 0.6 * lit));
    cx.g.cut_ring(r, 14.0, 2.0, edge(0.2 + 0.4 * lit));
    let f = cut_font(lit > 0.5);
    let c = dust().mix(paper(), if ticked { 1.0 } else { lit });
    let (w, tick) = (cx.tx.width(f, label), if ticked { 38.0 } else { 0.0 });
    let (x, y) = (r.x + (r.w - w - tick) / 2.0, r.y + r.h / 2.0);
    if ticked {
        cx.g.stroke(&[(x, y + 1.0), (x + 8.0, y + 9.0)], 3.0, c);
        cx.g.stroke(&[(x + 7.0, y + 9.0), (x + 23.0, y - 8.0)], 3.0, c);
    }
    cx.tx.draw(&mut cx.g, f, label, x + tick, y - f.line() / 2.0, c);
}
/// The line across the screen: a quiet wave that settles flat, in the accent, `half` px each way around `mid`.
pub fn signal(cx: &mut Cx, mid: f32, half: f32) {
    wave(cx, 0.0, 1920.0, LINE_Y, 15.0, mid, half);
}

/// Where the splash has its wordmark (y and size, in the middle) and its line: the same as in the shells' pages.
pub const SPLASH_Y: f32 = 380.0;
pub const SPLASH_SIZE: f32 = 150.0;
pub const SPLASH_LINE: f32 = 560.0;
/// How wide the wordmark comes out at `size`.
pub fn wordmark_w(size: f32) -> f32 {
    size * 0.82 * 2098.0 / 1016.0
}
/// The splash's line, `t` seconds into turning into the one `signal` draws: it sinks straight down and stretches out
/// into the wave, and the accent comes up under what has focus.
pub fn signal_from_splash(cx: &mut Cx, t: f32, mid: f32, half: f32) {
    let e = soft((t - 0.1) / 1.0);
    let y = SPLASH_LINE + (LINE_Y - SPLASH_LINE) * e;
    let from = wordmark_w(SPLASH_SIZE) / 2.0 + 40.0;
    let h = from + (1000.0 - from) * e;
    let calm = smooth(0.35, 1.0, e);
    if calm < 1.0 {
        let r = rect(960.0 - h, y - 1.5, h * 2.0, 3.0);
        cx.g.glow(r, 1.5, 22.0, bulb().alpha(0.45 * (1.0 - e) * (1.0 - calm)));
        cx.g.fill(r, bulb().alpha(1.0 - calm));
    }
    if t < 0.35 {
        cx.g.push_alpha(1.0 - smooth(0.0, 0.35, t));
        running_light(cx, 960.0, y, from * 2.0);
        cx.g.pop_alpha();
    }
    cx.g.push_alpha(calm);
    wave_line(cx, 0.0, 1920.0, y, 15.0 * smooth(0.5, 1.0, e), mid, half);
    cx.g.pop_alpha();
    let lit = half * soft((t - 0.8) / 0.6);
    cx.g.fill(rect(mid - lit, y - 2.0, lit * 2.0, 4.0), bulb());
}
/// 0..1 with a slow start and a slow stop (softer than `smooth`).
fn soft(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * x * (x * (x * 6.0 - 15.0) + 10.0)
}
/// The light that runs along the splash's line while things load. host.js runs the same one on the page's splash
/// (same clock, same pace), so it carries on without a jump when the app takes over.
pub fn running_light(cx: &mut Cx, mid: f32, y: f32, w: f32) {
    const LONG: f32 = 120.0;
    const PIECES: usize = 24;
    let at = (cx.now % 1600.0 / 1600.0) as f32;
    let x0 = mid - w / 2.0;
    let head = x0 - LONG + (w + LONG) * at;
    let step = LONG / PIECES as f32;
    for i in 0..PIECES {
        let a = (head + i as f32 * step).max(x0);
        let b = (head + (i + 1) as f32 * step).min(x0 + w);
        if b > a {
            let far = libm::fabsf((i as f32 + 0.5) / PIECES as f32 * 2.0 - 1.0);
            cx.g.fill(rect(a, y - 1.5, b - a, 3.0), paper().alpha(1.0 - far));
        }
    }
    cx.moving = true;
}

/// A thin progress bar; `None` = nobody knows yet (a stripe moves back and forth).
pub fn bar(cx: &mut Cx, r: Rect, p: Option<f32>, track: Rgba) {
    cx.g.fill(r, track);
    match p {
        Some(p) => {
            let w = r.w * p.clamp(0.0, 1.0);
            if w > 0.5 {
                cx.g.fill(rect(r.x, r.y, w, r.h), bulb());
            }
        }
        None => {
            let phase = (cx.now / 1800.0) % 2.0;
            let t = if phase > 1.0 { 2.0 - phase } else { phase } as f32;
            let t = t * t * (3.0 - 2.0 * t);
            let w = r.w * 0.3;
            cx.g.push_clip(r);
            cx.g.fill(rect(r.x + (r.w - w) * t, r.y, w, r.h), bulb());
            cx.g.pop_clip();
            cx.ambient = true;
        }
    }
}

/// A picture covering `r`, rounded, fading in when it arrives. Placeholder: `bg` (None = nothing).
pub fn picture(cx: &mut Cx, url: &str, r: Rect, radius: f32, bg: Option<Rgba>, alpha: f32) -> bool {
    // `radius` 0: a plain box; anything else: how far in the corners are cut.
    let got = if url.is_empty() || !cx.g.visible(&r) { None } else { cx.picture(url) };
    // (Once the picture is all there, nothing is painted under it.)
    if let (Some(bg), true) = (bg, got.as_ref().map(|p| p.fade < 1.0).unwrap_or(true)) {
        if radius > 0.0 {
            cx.g.cut(r, radius, bg.alpha(alpha));
        } else {
            cx.g.fill(r, bg.alpha(alpha));
        }
    }
    match got {
        Some(p) => {
            let uv = img::cover(p.w, p.h, r.w, r.h);
            if radius > 0.0 {
                cx.g.cut_image(p.id, r, uv, radius, WHITE.alpha(p.fade * alpha));
            } else {
                cx.g.image(p.id, r, uv, 0.0, WHITE.alpha(p.fade * alpha));
            }
            true
        }
        None => false,
    }
}
/// A big backdrop anchored to the top (faces stay in).
pub fn backdrop(cx: &mut Cx, url: &str, r: Rect, alpha: f32) -> bool {
    if url.is_empty() {
        return false;
    }
    match cx.picture(url) {
        Some(p) => {
            let uv = img::cover_top(p.w, p.h, r.w, r.h);
            cx.g.image(p.id, r, uv, 0.0, WHITE.alpha(p.fade * alpha));
            true
        }
        None => false,
    }
}
/// A backdrop that melts into the room: `alpha(x, y)` over the box (0..1 each way).
pub fn backdrop_fade(cx: &mut Cx, url: &str, r: Rect, alpha: f32, shape: &dyn Fn(f32, f32) -> f32) -> bool {
    if url.is_empty() {
        return false;
    }
    match cx.picture(url) {
        Some(p) => {
            let uv = img::cover_top(p.w, p.h, r.w, r.h);
            cx.g.image_fade(p.id, r, uv, WHITE.alpha(p.fade * alpha), 8, 6, shape);
            true
        }
        None => false,
    }
}
/// A backdrop with the room's own shades over it (gfx.rs image_shaded): `over` is the box they run across, and nothing
/// is painted outside it.
#[allow(clippy::too_many_arguments)]
pub fn backdrop_shaded(cx: &mut Cx, url: &str, r: Rect, alpha: f32, over: Rect, across: &[(f32, f32)], down: &[(f32, f32)]) -> bool {
    if url.is_empty() {
        return false;
    }
    match cx.picture(url) {
        Some(p) => {
            let uv = img::cover_top(p.w, p.h, r.w, r.h);
            cx.g.image_shaded(p.id, r, uv, WHITE.alpha(p.fade * alpha), over, across, down);
            true
        }
        None => false,
    }
}
/// Smooth 0→1 between a and b.
pub fn smooth(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// A picture fitted inside `r` (logo art), top-left aligned. Returns the box it took.
pub fn contain(cx: &mut Cx, url: &str, r: Rect, alpha: f32) -> Option<Rect> {
    let p = cx.picture(url)?;
    let s = (r.w / p.w).min(r.h / p.h);
    let w = p.w * s;
    let h = p.h * s;
    let b = rect(r.x, r.y, w, h);
    // White lettering would vanish on a light page: there it's drawn dark, as on the website.
    let ink = if p.white && crate::theme::is_light() { Rgba(0.0, 0.0, 0.0, 0.88) } else { WHITE };
    cx.g.image(p.id, b, [0.0, 0.0, 1.0, 1.0], 0.0, ink.alpha(p.fade * alpha));
    Some(b)
}

/// The TMDB picture in another size (w300 → w780…).
pub fn tmdb_size(url: &str, size: &str) -> alloc::string::String {
    for from in ["/w92/", "/w154/", "/w185/", "/w300/", "/w342/", "/w500/", "/w780/"] {
        if url.contains("image.tmdb.org") && url.contains(from) {
            return url.replacen(from, &alloc::format!("/{}/", size), 1);
        }
    }
    alloc::string::String::from(url)
}

/// A backdrop as sharp as the screen can show it. The app is drawn at 1920 × 1080 (the TV scales it up to 4K), so
/// that's the size to have: TMDB's w1280 is soft on a big TV, and its original is up to 33 MB of the TV's memory.
/// Only for what arrives as a backdrop (w780): a poster standing in for one would be cropped to 16:9.
pub fn full_size(url: &str) -> alloc::string::String {
    if url.contains("image.tmdb.org") && url.contains("/w780/") {
        return url.replacen("/w780/", "/w1920_and_h1080_bestv2/", 1);
    }
    tmdb_size(url, "w1280")
}
/// Paints `small` at once and `big` over it when it has come: `paint(cx, url, opacity)` draws one of them. The big one
/// is asked for once the small one is in, so a title that's only passed by never loads it.
pub fn sharpen(cx: &mut Cx, small: &str, big: &str, alpha: f32, paint: &dyn Fn(&mut Cx, &str, f32) -> bool) -> bool {
    if small == big {
        return paint(cx, small, alpha);
    }
    // Asked for even when it isn't painted: it stays in memory, for coming back from a video (which drops the big one).
    let small_in = cx.picture(small).map(|p| p.fade >= 1.0).unwrap_or(false) || cx.im.failed(small);
    let f = if small_in || cx.im.has(big) { cx.picture(big).map(|p| p.fade).unwrap_or(0.0) } else { 0.0 };
    if f >= 1.0 {
        return paint(cx, big, alpha);
    }
    // While the big one fades in over it, the small one thins out just enough for the two together to stay at `alpha`.
    let under = paint(cx, small, alpha * (1.0 - f) / (1.0 - alpha * f).max(0.001));
    let over = f > 0.0 && paint(cx, big, alpha);
    under || over
}

/// The little notice that drops in at the top.
pub fn toast(cx: &mut Cx) {
    let Some((text, at)) = cx.toast.clone() else { return };
    let age = (cx.now - at) as f32;
    let a = if age < 200.0 {
        age / 200.0
    } else if age > 3500.0 {
        1.0 - (age - 3500.0) / 200.0
    } else {
        1.0
    };
    if a <= 0.0 && age > 3500.0 {
        cx.toast = None;
        return;
    }
    if age < 200.0 || age > 3500.0 {
        cx.moving = true;
    }
    let a = a.clamp(0.0, 1.0);
    let f = body(28.0, 700);
    let w = cx.tx.width(f, &text).min(1500.0) + 72.0;
    let y = 64.0 - 20.0 * (1.0 - a);
    let r = rect(960.0 - w / 2.0, y, w, 72.0);
    cx.g.push_alpha(a);
    cx.g.cut(r, 14.0, deep().mix(curtain(), 0.8));
    cx.g.cut_ring(r, 14.0, 2.0, edge(0.35));
    cx.g.fill(rect(r.x, r.b() + 8.0, r.w, 4.0), bulb());
    cx.tx.draw_fit(&mut cx.g, f, &text, r.x + 36.0, r.y + (72.0 - f.line()) / 2.0, 1500.0, paper());
    cx.g.pop_alpha();
}

/// A panel over a screen or a video (dialogs, menus, cards): flat, cut corners, a thin edge.
pub fn panel(cx: &mut Cx, r: Rect) {
    cx.g.cut(r, 32.0, deep().mix(curtain(), 0.6));
    cx.g.cut_ring(r, 32.0, 2.0, edge(0.2));
}

// ---------- waiting ----------
/// How long the light takes from one side of the screen to the other, in ms.
const LIGHT_MS: f64 = 2400.0;
/// How far from its middle it still shines, in px.
const LIGHT_WIDE: f32 = 460.0;
/// After this long, a wait says so in words.
const LONG_WAIT: f64 = 6000.0;

/// Something is being waited for: how far in its drawing is (0..1), and for how long (ms). Nothing shows for the first
/// moment, so what comes at once doesn't flash by. One clock for the whole screen: everything that waits moves together.
pub fn waiting(cx: &mut Cx) -> (f32, f64) {
    let (since, seen) = cx.wait;
    let since = if cx.now - seen > 1000.0 { cx.now } else { since };
    cx.wait = (since, cx.now);
    let age = cx.now - since;
    // Smooth while it's likely to be over soon, then at a calm rate.
    if age < 45_000.0 {
        cx.moving = true;
    } else {
        cx.ambient = true;
    }
    (smooth(120.0, 480.0, age as f32), age)
}
/// Where the middle of the light is.
fn light_x(cx: &Cx) -> f32 {
    let at = ((cx.now - cx.wait.0).max(0.0) % LIGHT_MS / LIGHT_MS) as f32;
    -LIGHT_WIDE + (1920.0 + 2.0 * LIGHT_WIDE) * at
}
/// How much of the light falls on something with its middle at `x`, 0..1.
fn lit_at(cx: &Cx, x: f32) -> f32 {
    1.0 - smooth(0.0, LIGHT_WIDE, libm::fabsf(x - light_x(cx)))
}
/// A line of words that isn't here yet.
pub fn ghost_line(cx: &mut Cx, x: f32, y: f32, w: f32, h: f32) {
    let l = lit_at(cx, x + w / 2.0);
    cx.g.cut(rect(x, y, w, h), (h * 0.3).min(12.0), edge(0.08 + 0.10 * l));
}
/// A picture or a button that isn't here yet: its shape, brighter as the light passes.
pub fn ghost_box(cx: &mut Cx, r: Rect, k: f32) {
    if !cx.g.visible(&r) {
        return;
    }
    let l = lit_at(cx, r.x + r.w / 2.0);
    cx.g.cut(r, k, deep().mix(curtain(), 0.35 + 0.65 * l));
    cx.g.cut_ring(r, k, 2.0, edge(0.10 + 0.24 * l));
}
/// The wave under a row that's on its way, with the light running along it. Once the row is here it's the same wave, and
/// the light has settled under the card with the focus.
pub fn ghost_wave(cx: &mut Cx, x0: f32, x1: f32, y: f32, high: f32) {
    let at = |x: f32| (x, y + high * libm::sinf(x / 30.0));
    let n = libm::ceilf((x1 - x0) / 12.0).max(1.0) as usize;
    let pts: alloc::vec::Vec<(f32, f32)> = (0..=n).map(|i| at(x0 + (x1 - x0) * i as f32 / n as f32)).collect();
    cx.g.stroke(&pts, 2.0, edge(0.2));
    let mid = light_x(cx);
    run(cx, mid, 210.0, x0, x1, bulb(), &at);
}
/// The same line across the screen when it's known how far along things are: flat and in the accent up to `p`, a wave
/// from there, and the light runs along all of it (`live`: still going).
pub fn fill_wave(cx: &mut Cx, y: f32, high: f32, p: f32, live: bool) {
    let end = 1920.0 * p.clamp(0.0, 1.0);
    let at = |x: f32| (x, y + high * smooth(end + 12.0, end + 200.0, x) * libm::sinf(x / 30.0));
    let n = libm::ceilf((1920.0 - end) / 12.0).max(1.0) as usize;
    let pts: alloc::vec::Vec<(f32, f32)> = (0..=n).map(|i| at(end + (1920.0 - end) * i as f32 / n as f32)).collect();
    cx.g.stroke(&pts, 2.0, edge(0.2));
    cx.g.fill(rect(0.0, y - 2.0, end, 4.0), bulb());
    if live {
        let mid = light_x(cx);
        run(cx, mid, 210.0, 0.0, end, paper().alpha(0.85), &at);
        run(cx, mid, 210.0, end, 1920.0, bulb(), &at);
    }
}
/// The lit stretch of a wave: `half` px each way around `mid`, fading out at both ends.
fn run(cx: &mut Cx, mid: f32, half: f32, x0: f32, x1: f32, c: Rgba, at: &dyn Fn(f32) -> (f32, f32)) {
    const PIECES: usize = 28;
    let step = half * 2.0 / PIECES as f32;
    for i in 0..PIECES {
        let a = (mid - half + i as f32 * step).max(x0);
        let b = (mid - half + (i + 1) as f32 * step).min(x1);
        if b > a {
            let far = libm::fabsf((i as f32 + 0.5) / PIECES as f32 * 2.0 - 1.0);
            cx.g.stroke(&[at(a), at(b)], 4.0, c.alpha(1.0 - far * far));
        }
    }
}
/// A long wait's own words, at (x, y): nothing before that.
pub fn still_loading(cx: &mut Cx, f: Font, x: f32, y: f32) {
    let a = smooth(0.0, 400.0, (cx.now - cx.wait.0 - LONG_WAIT) as f32);
    if a > 0.0 {
        cx.tx.draw(&mut cx.g, f, t!("Still loading…"), x, y, dust().alpha(a));
    }
}
/// Waiting with nothing to draw the outline of (a video that has stopped to load): a wave with the light running along
/// it, and what it's doing in words, in the middle at `y`. `over`: there's a picture behind it, which steps back.
pub fn hold_on(cx: &mut Cx, y: f32, words: &str, over: bool) {
    let (a, _) = waiting(cx);
    let f = body(30.0, 500);
    let lines = cx.tx.wrap(f, words, 1000.0, 3);
    cx.g.push_alpha(a);
    if over {
        // A soft band across the picture, so it reads over a bright scene. It ends above the player's timeline.
        let mid = y + 28.0 + lines.len() as f32 * 21.0;
        let (none, dark) = (deep().alpha(0.0), deep().alpha(0.7));
        cx.g.vgrad(rect(0.0, mid - 260.0, 1920.0, 520.0), &[(0.0, none), (0.18, dark.alpha(0.3)), (0.38, dark), (0.62, dark), (0.82, dark.alpha(0.3)), (1.0, none)]);
    }
    let (x0, x1) = (960.0 - 150.0, 960.0 + 150.0);
    let swing = |x: f32| (x, y + 20.0 + 9.0 * smooth(0.0, 60.0, (x - x0).min(x1 - x)) * libm::sinf((x - x0) / 15.0));
    let pts: alloc::vec::Vec<(f32, f32)> = (0..=50).map(|i| swing(x0 + 6.0 * i as f32)).collect();
    cx.g.stroke(&pts, 2.0, edge(0.4));
    let at = ((cx.now - cx.wait.0).max(0.0) % 1500.0 / 1500.0) as f32;
    run(cx, x0 - 70.0 + 440.0 * at, 70.0, x0, x1, bulb(), &swing);
    for (n, l) in lines.iter().enumerate() {
        cx.tx.draw_center(&mut cx.g, f, l, 960.0, y + 52.0 + n as f32 * 42.0, paper());
    }
    cx.g.pop_alpha();
}

/// The wave under the row in use: it lies flat, in the accent, below whatever has focus and slides along with it.
#[derive(Default)]
pub struct Wave {
    row: u64,
    mid: Ease,
    half: Ease,
    shown: Ease,
}
impl Wave {
    /// `row`: which row it's under (0: none); on another one it fades in anew. From `x0` to `x1`, at `y`.
    #[allow(clippy::too_many_arguments)]
    pub fn draw(&mut self, cx: &mut Cx, row: u64, x0: f32, x1: f32, y: f32, mid: f32, half: f32) {
        if row == 0 {
            self.row = 0;
            return;
        }
        if row != self.row {
            self.row = row;
            self.mid.jump(mid);
            self.half.jump(half);
            self.shown.jump(0.0);
        }
        self.mid.set(mid);
        self.half.set(half);
        self.shown.set(1.0);
        let (m, h, a) = (self.mid.step(cx, 14.0), self.half.step(cx, 14.0), self.shown.step01(cx, 9.0));
        cx.g.push_alpha(a);
        wave(cx, x0, x1, y, 8.0, m, h);
        cx.g.pop_alpha();
    }
}
pub fn wave(cx: &mut Cx, x0: f32, x1: f32, y: f32, high: f32, mid: f32, half: f32) {
    wave_line(cx, x0, x1, y, high, mid, half);
    cx.g.fill(rect(mid - half, y - 2.0, half * 2.0, 4.0), bulb());
}
/// Only its quiet part: flat around `mid`, without the accent.
fn wave_line(cx: &mut Cx, x0: f32, x1: f32, y: f32, high: f32, mid: f32, half: f32) {
    let flat = half + 12.0;
    // A point every 12 px where it swings, none along the straight stretch: it's drawn anew on every frame that moves.
    let n = libm::ceilf((x1 - x0) / 12.0).max(1.0) as usize;
    let pts: alloc::vec::Vec<(f32, f32)> = (0..=n)
        .map(|i| x0 + (x1 - x0) * i as f32 / n as f32)
        .filter(|x| libm::fabsf(x - mid) > flat - 24.0 || *x <= x0 || *x >= x1)
        .map(|x| (x, y + high * smooth(flat, flat + 190.0, libm::fabsf(x - mid)) * libm::sinf((x - mid * 0.2) / 30.0)))
        .collect();
    cx.g.stroke(&pts, 2.0, edge(0.26));
}

/// How long the focus rests on a card before its big backdrop is loaded, in ms: going along a row card by card, each one
/// used to be fetched, decoded and crossfaded over most of the screen while the row was sliding.
pub const ART_REST: f64 = 550.0;

/// A backdrop that follows the focus: it switches once the focus has rested a moment (pictures are slow
/// on the TV) and crossfades from the last one.
#[derive(Default)]
pub struct Ambient {
    pub cur: alloc::string::String,
    prev: alloc::string::String,
    want: alloc::string::String,
    since: f64,
    t: Ease,
    /// The text that goes with it fades in with it.
    pub text_in: f32,
}
impl Ambient {
    pub fn want(&mut self, cx: &mut Cx, url: &str) {
        if url != self.want {
            self.want = alloc::string::String::from(url);
            self.since = cx.now;
        }
    }
    /// The focus has moved on, to something not known here yet: what was wanted waits (its rest starts over).
    pub fn hold(&mut self, cx: &Cx) {
        self.since = cx.now;
    }
    /// Switches straight away (first draw of a screen).
    pub fn now(&mut self, url: &str) {
        self.want = alloc::string::String::from(url);
        self.cur = self.want.clone();
        self.prev.clear();
        self.t = Ease::at(1.0);
    }
    /// True when it just switched (so the screen can switch its text too).
    pub fn step(&mut self, cx: &mut Cx, delay: f64) -> bool {
        let mut switched = false;
        if self.want != self.cur {
            if cx.now - self.since >= delay {
                self.prev = core::mem::take(&mut self.cur);
                self.cur = self.want.clone();
                self.t = Ease::at(0.0);
                switched = true;
            } else {
                cx.moving = true;
            }
        }
        self.t.set(1.0);
        self.text_in = self.t.step01(cx, 9.0);
        switched
    }
    /// `paint(cx, url, opacity)` draws one picture: the one before while the new one comes in, then only the new one.
    pub fn draw_with(&mut self, cx: &mut Cx, alpha: f32, paint: &dyn Fn(&mut Cx, &str, f32) -> bool) {
        let cur = self.cur.clone();
        // Drop the old picture before this frame is painted once the new one is fully in: cleared after painting,
        // the last frame drawn (nothing moves after it) kept the old one showing through the new (a double exposure,
        // plain to see on the light themes).
        let cur_in = !cur.is_empty() && cx.picture(&cur).map(|p| p.fade >= 1.0).unwrap_or(false);
        if self.t.v >= 1.0 && (cur_in || cur.is_empty()) {
            self.prev.clear();
        }
        if !self.prev.is_empty() {
            let prev = self.prev.clone();
            paint(cx, &prev, alpha);
        }
        paint(cx, &cur, alpha * self.t.v);
    }
}
