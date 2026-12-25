//! The renderer: every frame is a list of boxes in one vertex buffer, drawn by host.js with one shader
//! (see FS in host.js). A box can be flat, a gradient, rounded, feathered (soft shadows and glows), a ring,
//! a picture or a piece of text from the atlas. Boxes that don't sample a texture join any draw call, so a
//! whole screen is a handful of draw calls.
use alloc::vec::Vec;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Rgba(pub f32, pub f32, pub f32, pub f32);

pub const fn hex(h: u32) -> Rgba {
    Rgba(((h >> 16) & 255) as f32 / 255.0, ((h >> 8) & 255) as f32 / 255.0, (h & 255) as f32 / 255.0, 1.0)
}
pub const fn hexa(h: u32, a: f32) -> Rgba {
    let c = hex(h);
    Rgba(c.0, c.1, c.2, a)
}
impl Rgba {
    pub fn alpha(self, a: f32) -> Rgba {
        Rgba(self.0, self.1, self.2, self.3 * a)
    }
    pub fn mix(self, o: Rgba, t: f32) -> Rgba {
        Rgba(self.0 + (o.0 - self.0) * t, self.1 + (o.1 - self.1) * t, self.2 + (o.2 - self.2) * t, self.3 + (o.3 - self.3) * t)
    }
    /// Premultiplied, as four bytes (r, g, b, a in memory order).
    fn pack(self, ga: f32) -> u32 {
        let a = (self.3 * ga).clamp(0.0, 1.0);
        let r = (self.0 * a * 255.0 + 0.5) as u32;
        let g = (self.1 * a * 255.0 + 0.5) as u32;
        let b = (self.2 * a * 255.0 + 0.5) as u32;
        let a = (a * 255.0 + 0.5) as u32;
        r | (g << 8) | (b << 16) | (a << 24)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}
pub const fn rect(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect { x, y, w, h }
}
impl Rect {
    pub fn r(&self) -> f32 {
        self.x + self.w
    }
    pub fn b(&self) -> f32 {
        self.y + self.h
    }
    pub fn grow(&self, d: f32) -> Rect {
        rect(self.x - d, self.y - d, self.w + 2.0 * d, self.h + 2.0 * d)
    }
    /// Scaled around its centre.
    pub fn scale(&self, s: f32) -> Rect {
        let w = self.w * s;
        let h = self.h * s;
        rect(self.x - (w - self.w) / 2.0, self.y - (h - self.h) / 2.0, w, h)
    }
    pub fn shift(&self, dx: f32, dy: f32) -> Rect {
        rect(self.x + dx, self.y + dy, self.w, self.h)
    }
    pub fn and(&self, o: &Rect) -> Rect {
        let x = self.x.max(o.x);
        let y = self.y.max(o.y);
        rect(x, y, (self.r().min(o.r()) - x).max(0.0), (self.b().min(o.b()) - y).max(0.0))
    }
    pub fn hits(&self, o: &Rect) -> bool {
        self.x < o.r() && o.x < self.r() && self.y < o.b() && o.y < self.b()
    }
}

pub const SCREEN: Rect = rect(0.0, 0.0, 1920.0, 1080.0);

const PLAIN: i32 = 0;
pub const IMAGE: i32 = 1;
pub const TEXT: i32 = 2;

#[derive(Clone, Copy)]
struct Shape {
    r: f32,
    f: f32,
    ring: f32,
    mode: f32,
}
const FLAT: Shape = Shape { r: 0.0, f: 0.0, ring: 0.0, mode: 0.0 };

pub struct Gfx {
    pub v: Vec<u32>,
    pub b: Vec<i32>,
    pub quads: u32,
    kind: i32,
    tex: i32,
    clip: Rect,
    clips: Vec<Rect>,
    alpha: f32,
    alphas: Vec<f32>,
}

impl Gfx {
    pub fn new() -> Gfx {
        Gfx { v: Vec::with_capacity(4096 * 52), b: Vec::new(), quads: 0, kind: -1, tex: -1, clip: SCREEN, clips: Vec::new(), alpha: 1.0, alphas: Vec::new() }
    }
    pub fn begin(&mut self) {
        self.v.clear();
        self.b.clear();
        self.quads = 0;
        self.kind = -1;
        self.tex = -1;
        self.clip = SCREEN;
        self.clips.clear();
        self.alpha = 1.0;
        self.alphas.clear();
    }
    pub fn push_clip(&mut self, r: Rect) {
        self.clips.push(self.clip);
        self.clip = self.clip.and(&r);
    }
    pub fn pop_clip(&mut self) {
        self.clip = self.clips.pop().unwrap_or(SCREEN);
    }
    pub fn push_alpha(&mut self, a: f32) {
        self.alphas.push(self.alpha);
        self.alpha *= a;
    }
    pub fn pop_alpha(&mut self) {
        self.alpha = self.alphas.pop().unwrap_or(1.0);
    }
    /// The part of `r` that would be drawn.
    pub fn clipped(&self, r: &Rect) -> Rect {
        self.clip.and(r)
    }
    pub fn opacity(&self) -> f32 {
        self.alpha
    }
    pub fn visible(&self, r: &Rect) -> bool {
        self.clip.hits(r)
    }

    /// Makes room for one more box in the draw call for this texture; false when the frame is full.
    fn batch(&mut self, kind: i32, tex: i32) -> bool {
        if self.quads >= 15990 {
            return false;
        }
        if kind != PLAIN && (kind != self.kind || tex != self.tex) {
            self.b.extend_from_slice(&[kind, tex, self.quads as i32, 0]);
            self.kind = kind;
            self.tex = tex;
        } else if self.b.is_empty() {
            self.b.extend_from_slice(&[PLAIN, 0, self.quads as i32, 0]);
            self.kind = PLAIN;
            self.tex = 0;
        }
        let n = self.b.len();
        self.b[n - 1] += 1;
        self.quads += 1;
        true
    }

    /// One box. `area`: where it's drawn; `shape_box`: the box the rounded/feathered shape is measured from.
    /// cols: top-left, top-right, bottom-left, bottom-right.
    #[allow(clippy::too_many_arguments)]
    fn quad(&mut self, area: Rect, uv: [f32; 4], cols: [Rgba; 4], shape_box: Rect, s: Shape, kind: i32, tex: i32) {
        // (A gradient's see-through stretch paints nothing, but the GPU would still go over every pixel of it.)
        if self.alpha <= 0.002 || area.w <= 0.0 || area.h <= 0.0 || cols.iter().all(|c| c.3 <= 0.0) {
            return;
        }
        let c = area.and(&self.clip);
        if c.w <= 0.0 || c.h <= 0.0 {
            return;
        }
        if !self.batch(kind, tex) {
            return;
        }
        let tx0 = (c.x - area.x) / area.w;
        let tx1 = (c.r() - area.x) / area.w;
        let ty0 = (c.y - area.y) / area.h;
        let ty1 = (c.b() - area.y) / area.h;
        let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
        let u0 = lerp(uv[0], uv[2], tx0);
        let u1 = lerp(uv[0], uv[2], tx1);
        let v0 = lerp(uv[1], uv[3], ty0);
        let v1 = lerp(uv[1], uv[3], ty1);
        let flat = cols[0] == cols[1] && cols[0] == cols[2] && cols[0] == cols[3];
        let col = |tx: f32, ty: f32| -> u32 {
            if flat {
                return cols[0].pack(self.alpha);
            }
            let top = cols[0].mix(cols[1], tx);
            let bot = cols[2].mix(cols[3], tx);
            top.mix(bot, ty).pack(self.alpha)
        };
        let cx = shape_box.x + shape_box.w / 2.0;
        let cy = shape_box.y + shape_box.h / 2.0;
        let hw = shape_box.w / 2.0;
        let hh = shape_box.h / 2.0;
        let corners = [(c.x, c.y, u0, v0, tx0, ty0), (c.r(), c.y, u1, v0, tx1, ty0), (c.x, c.b(), u0, v1, tx0, ty1), (c.r(), c.b(), u1, v1, tx1, ty1)];
        for (x, y, u, v, tx, ty) in corners {
            let k = col(tx, ty);
            self.v.extend_from_slice(&[
                x.to_bits(),
                y.to_bits(),
                u.to_bits(),
                v.to_bits(),
                cx.to_bits(),
                cy.to_bits(),
                hw.to_bits(),
                hh.to_bits(),
                s.r.to_bits(),
                s.f.to_bits(),
                s.ring.to_bits(),
                s.mode.to_bits(),
                k,
            ]);
        }
    }

    pub fn fill(&mut self, r: Rect, c: Rgba) {
        self.quad(r, [0.0; 4], [c; 4], r, FLAT, PLAIN, 0);
    }
    pub fn round(&mut self, r: Rect, radius: f32, c: Rgba) {
        self.quad(r, [0.0; 4], [c; 4], r, Shape { r: radius, f: 0.0, ring: 0.0, mode: 0.0 }, PLAIN, 0);
    }
    /// A pill: fully rounded ends.
    pub fn pill(&mut self, r: Rect, c: Rgba) {
        self.round(r, r.h / 2.0, c);
    }
    pub fn round_v(&mut self, r: Rect, radius: f32, top: Rgba, bottom: Rgba) {
        self.quad(r, [0.0; 4], [top, top, bottom, bottom], r, Shape { r: radius, f: 0.0, ring: 0.0, mode: 0.0 }, PLAIN, 0);
    }
    pub fn round_diag(&mut self, r: Rect, radius: f32, from: Rgba, to: Rgba) {
        let mid = from.mix(to, 0.5);
        self.quad(r, [0.0; 4], [from, mid, mid, to], r, Shape { r: radius, f: 0.0, ring: 0.0, mode: 0.0 }, PLAIN, 0);
    }
    /// A ring of `width` just inside `r` (a border, or a focus outline when `r` is grown around a box).
    pub fn ring(&mut self, r: Rect, radius: f32, width: f32, c: Rgba) {
        // Only the frame itself: its inside is empty, but as one box the GPU goes over all of it.
        let s = Shape { r: radius, f: 0.0, ring: width, mode: 0.0 };
        self.frame(r, radius.min(r.w.min(r.h) / 2.0).max(width) + 1.0, width + 1.0, r, c, s);
    }
    /// The edge of `area` as four strips, the shape measured from `shape_box`: `cap` high at the top and bottom, `side`
    /// wide between them.
    fn frame(&mut self, area: Rect, cap: f32, side: f32, shape_box: Rect, c: Rgba, s: Shape) {
        if area.h <= 2.0 * cap || area.w <= 2.0 * side {
            self.quad(area, [0.0; 4], [c; 4], shape_box, s, PLAIN, 0);
            return;
        }
        let (cap, side) = (libm::ceilf(area.y + cap) - area.y, libm::ceilf(area.x + side) - area.x); // whole pixels: no seams
        let (low, right) = (libm::floorf(area.b() - cap), libm::floorf(area.r() - side));
        let mid = area.y + cap;
        for q in [
            rect(area.x, area.y, area.w, cap),
            rect(area.x, low, area.w, area.b() - low),
            rect(area.x, mid, side, low - mid),
            rect(right, mid, area.r() - right, low - mid),
        ] {
            self.quad(q, [0.0; 4], [c; 4], shape_box, s, PLAIN, 0);
        }
    }
    /// A soft shadow or glow around `r`, `blur` px wide on each side of its edge.
    pub fn glow(&mut self, r: Rect, radius: f32, blur: f32, c: Rgba) {
        let f = (blur * 0.55).max(1.0);
        self.quad(r.grow(f), [0.0; 4], [c; 4], r, Shape { r: radius, f, ring: 0.0, mode: 0.0 }, PLAIN, 0);
    }
    /// The same around something solid that covers `r`: nothing is painted in the middle, where nobody sees it.
    pub fn glow_around(&mut self, r: Rect, radius: f32, blur: f32, c: Rgba, solid: Rect) {
        let f = (blur * 0.55).max(1.0);
        let area = r.grow(f);
        let s = Shape { r: radius, f, ring: 0.0, mode: 0.0 };
        let hole = solid.grow(-(radius + 1.0)).and(&area);
        let (x0, y0) = (libm::ceilf(hole.x), libm::ceilf(hole.y));
        let (x1, y1) = (libm::floorf(hole.r()), libm::floorf(hole.b()));
        if x1 - x0 < 8.0 || y1 - y0 < 8.0 {
            self.quad(area, [0.0; 4], [c; 4], r, s, PLAIN, 0);
            return;
        }
        for q in [
            rect(area.x, area.y, area.w, y0 - area.y),
            rect(area.x, y1, area.w, area.b() - y1),
            rect(area.x, y0, x0 - area.x, y1 - y0),
            rect(x1, y0, area.r() - x1, y1 - y0),
        ] {
            self.quad(q, [0.0; 4], [c; 4], r, s, PLAIN, 0);
        }
    }
    /// Each stretch in four: two shades together don't fall off in a straight line, and this is under half a step of 255.
    fn steps(s: &[(f32, f32)]) -> Vec<(f32, f32)> {
        const N: usize = 4;
        let mut out = Vec::new();
        for w in s.windows(2) {
            let n = if w[0].1 == w[1].1 { 1 } else { N };
            for k in 0..n {
                let t = k as f32 / n as f32;
                out.push((w[0].0 + (w[1].0 - w[0].0) * t, w[0].1 + (w[1].1 - w[0].1) * t));
            }
        }
        out.extend(s.last());
        out
    }
    /// Two shades of one colour over each other, `across` and `down` (position 0..1, opacity), painted as one.
    pub fn shade(&mut self, r: Rect, c: Rgba, across: &[(f32, f32)], down: &[(f32, f32)]) {
        let (xs, ys) = (Self::steps(across), Self::steps(down));
        let a = |x: f32, y: f32| c.alpha(1.0 - (1.0 - x) * (1.0 - y));
        for v in ys.windows(2) {
            for h in xs.windows(2) {
                // On whole pixels, so neighbours neither overlap nor leave a gap.
                let (x0, x1) = (libm::roundf(r.x + r.w * h[0].0), libm::roundf(r.x + r.w * h[1].0));
                let (y0, y1) = (libm::roundf(r.y + r.h * v[0].0), libm::roundf(r.y + r.h * v[1].0));
                let cell = rect(x0, y0, x1 - x0, y1 - y0);
                self.quad(cell, [0.0; 4], [a(h[0].1, v[0].1), a(h[1].1, v[0].1), a(h[0].1, v[1].1), a(h[1].1, v[1].1)], cell, FLAT, PLAIN, 0);
            }
        }
    }
    /// A picture with two such shades over it in the room's own colour, laid straight on the room: the same pixels as the
    /// picture first and the shades after it, painted once instead of twice. `over`: the box the shades run across.
    #[allow(clippy::too_many_arguments)]
    pub fn image_shaded(&mut self, id: u32, r: Rect, uv: [f32; 4], tint: Rgba, over: Rect, across: &[(f32, f32)], down: &[(f32, f32)]) {
        let (xs, ys) = (Self::steps(across), Self::steps(down));
        let a = |x: f32, y: f32| tint.alpha((1.0 - x) * (1.0 - y));
        for v in ys.windows(2) {
            for h in xs.windows(2) {
                let (x0, x1) = (libm::roundf(over.x + over.w * h[0].0), libm::roundf(over.x + over.w * h[1].0));
                let (y0, y1) = (libm::roundf(over.y + over.h * v[0].0), libm::roundf(over.y + over.h * v[1].0));
                let at = |x: f32, y: f32| (uv[0] + (uv[2] - uv[0]) * (x - r.x) / r.w, uv[1] + (uv[3] - uv[1]) * (y - r.y) / r.h);
                let ((u0, v0), (u1, v1)) = (at(x0, y0), at(x1, y1));
                let cell = rect(x0, y0, x1 - x0, y1 - y0);
                let cols = [a(h[0].1, v[0].1), a(h[1].1, v[0].1), a(h[0].1, v[1].1), a(h[1].1, v[1].1)];
                self.quad(cell, [u0, v0, u1, v1], cols, cell, Shape { r: 0.0, f: 0.0, ring: 0.0, mode: 1.0 }, IMAGE, id as i32);
            }
        }
    }
    /// Light in an ellipse: c in the middle, nothing at the edge of `r`.
    pub fn light(&mut self, r: Rect, c: Rgba) {
        self.quad(r, [0.0; 4], [c; 4], r, Shape { r: 0.0, f: 0.0, ring: 0.0, mode: 2.0 }, PLAIN, 0);
    }
    /// Left-to-right gradient through (position 0..1, colour) stops.
    pub fn hgrad(&mut self, r: Rect, stops: &[(f32, Rgba)]) {
        for w in stops.windows(2) {
            let (p0, c0) = w[0];
            let (p1, c1) = w[1];
            let seg = rect(r.x + r.w * p0, r.y, r.w * (p1 - p0), r.h);
            self.quad(seg, [0.0; 4], [c0, c1, c0, c1], seg, FLAT, PLAIN, 0);
        }
    }
    /// Top-to-bottom gradient.
    pub fn vgrad(&mut self, r: Rect, stops: &[(f32, Rgba)]) {
        for w in stops.windows(2) {
            let (p0, c0) = w[0];
            let (p1, c1) = w[1];
            let seg = rect(r.x, r.y + r.h * p0, r.w, r.h * (p1 - p0));
            self.quad(seg, [0.0; 4], [c0, c0, c1, c1], seg, FLAT, PLAIN, 0);
        }
    }
    /// A picture (texture `id` from host.js), `uv` its crop, clipped to a rounded box.
    pub fn image(&mut self, id: u32, r: Rect, uv: [f32; 4], radius: f32, tint: Rgba) {
        self.quad(r, uv, [tint; 4], r, Shape { r: radius, f: 0.0, ring: 0.0, mode: 1.0 }, IMAGE, id as i32);
    }
    /// A picture whose opacity follows `alpha(x, y)` (0..1 across the box), as a grid of nx × ny boxes, so it
    /// can melt into whatever is under it.
    #[allow(clippy::too_many_arguments)]
    pub fn image_fade(&mut self, id: u32, r: Rect, uv: [f32; 4], tint: Rgba, nx: usize, ny: usize, alpha: &dyn Fn(f32, f32) -> f32) {
        for j in 0..ny {
            for i in 0..nx {
                let (x0, x1) = (i as f32 / nx as f32, (i + 1) as f32 / nx as f32);
                let (y0, y1) = (j as f32 / ny as f32, (j + 1) as f32 / ny as f32);
                let a = [alpha(x0, y0), alpha(x1, y0), alpha(x0, y1), alpha(x1, y1)];
                if a.iter().all(|v| *v <= 0.002) {
                    continue;
                }
                let cell = rect(r.x + r.w * x0, r.y + r.h * y0, r.w * (x1 - x0), r.h * (y1 - y0));
                let cuv = [uv[0] + (uv[2] - uv[0]) * x0, uv[1] + (uv[3] - uv[1]) * y0, uv[0] + (uv[2] - uv[0]) * x1, uv[1] + (uv[3] - uv[1]) * y1];
                let cols = [tint.alpha(a[0]), tint.alpha(a[1]), tint.alpha(a[2]), tint.alpha(a[3])];
                self.quad(cell, cuv, cols, cell, Shape { r: 0.0, f: 0.0, ring: 0.0, mode: 1.0 }, IMAGE, id as i32);
            }
        }
    }
    /// A slice of a picture, `x0..x1` across it (0..1), its opacity following `alpha(x)` linearly between the two
    /// ends. `flat`: only the picture's shape, in the tint's colour (FS mode -1), for light catching lettering.
    #[allow(clippy::too_many_arguments)]
    pub fn image_slice(&mut self, id: u32, r: Rect, x0: f32, x1: f32, alpha: &dyn Fn(f32) -> f32, tint: Rgba, flat: bool) {
        let (x0, x1) = (x0.max(0.0), x1.min(1.0));
        if x1 <= x0 {
            return;
        }
        let (a0, a1) = (alpha(x0).clamp(0.0, 1.0), alpha(x1).clamp(0.0, 1.0));
        if a0 <= 0.002 && a1 <= 0.002 {
            return;
        }
        let s = rect(r.x + r.w * x0, r.y, r.w * (x1 - x0), r.h);
        let cols = [tint.alpha(a0), tint.alpha(a1), tint.alpha(a0), tint.alpha(a1)];
        self.quad(s, [x0, 0.0, x1, 1.0], cols, s, Shape { r: 0.0, f: 0.0, ring: 0.0, mode: if flat { -1.0 } else { 1.0 } }, IMAGE, id as i32);
    }
    pub fn glyphs(&mut self, page: u32, r: Rect, uv: [f32; 4], tint: Rgba) {
        self.quad(r, uv, [tint; 4], r, Shape { r: 0.0, f: 0.0, ring: 0.0, mode: 1.0 }, TEXT, page as i32);
    }

    /// A box with four free corners (top-left, top-right, bottom-left, bottom-right), for slanted edges. It has no soft
    /// edge of its own.
    fn slant(&mut self, at: [(f32, f32); 4], uv: [(f32, f32); 4], cols: [Rgba; 4], mode: f32, kind: i32, tex: i32) {
        if self.alpha <= 0.002 || cols.iter().all(|c| c.3 <= 0.0) {
            return;
        }
        let k = self.clip;
        let out = |p: &(f32, f32)| p.0 < k.x || p.0 > k.r() || p.1 < k.y || p.1 > k.b();
        if !at.iter().any(out) {
            self.put(at, uv, cols, mode, kind, tex);
            return;
        }
        let lo = |f: fn(&(f32, f32)) -> f32| at.iter().map(f).fold(f32::MAX, f32::min);
        let hi = |f: fn(&(f32, f32)) -> f32| at.iter().map(f).fold(f32::MIN, f32::max);
        if hi(|p| p.0) <= k.x || lo(|p| p.0) >= k.r() || hi(|p| p.1) <= k.y || lo(|p| p.1) >= k.b() {
            return;
        }
        // Partly outside: cut along each side of the clip (the corners in order round the shape), then drawn as a fan.
        type P = ((f32, f32), (f32, f32), Rgba);
        let mut poly: Vec<P> = [0usize, 1, 3, 2].iter().map(|&i| (at[i], uv[i], cols[i])).collect();
        let sides: [(bool, f32, f32); 4] = [(true, k.x, 1.0), (true, k.r(), -1.0), (false, k.y, 1.0), (false, k.b(), -1.0)];
        for (across, edge, sign) in sides {
            let d = |p: &P| (if across { p.0 .0 } else { p.0 .1 } - edge) * sign;
            let mut next: Vec<P> = Vec::with_capacity(8);
            for n in 0..poly.len() {
                let (a, b) = (poly[n], poly[(n + 1) % poly.len()]);
                let (da, db) = (d(&a), d(&b));
                if da >= 0.0 {
                    next.push(a);
                }
                if (da >= 0.0) != (db >= 0.0) {
                    let t = da / (da - db);
                    let l = |x: f32, y: f32| x + (y - x) * t;
                    next.push(((l(a.0 .0, b.0 .0), l(a.0 .1, b.0 .1)), (l(a.1 .0, b.1 .0), l(a.1 .1, b.1 .1)), a.2.mix(b.2, t)));
                }
            }
            poly = next;
            if poly.len() < 3 {
                return;
            }
        }
        // Two triangles of the fan per box (the last one twice the same corner when their number is odd).
        let mut n = 1;
        while n + 1 < poly.len() {
            let (o, a, b, c) = (poly[0], poly[n], poly[n + 1], poly[(n + 2).min(poly.len() - 1)]);
            // Corners as (a, b, o, c) make the triangles a-b-o and o-b-c.
            self.put([a.0, b.0, o.0, c.0], [a.1, b.1, o.1, c.1], [a.2, b.2, o.2, c.2], mode, kind, tex);
            n += 2;
        }
    }
    fn put(&mut self, at: [(f32, f32); 4], uv: [(f32, f32); 4], cols: [Rgba; 4], mode: f32, kind: i32, tex: i32) {
        if !self.batch(kind, tex) {
            return;
        }
        for i in 0..4 {
            self.v.extend_from_slice(&[at[i].0.to_bits(), at[i].1.to_bits(), uv[i].0.to_bits(), uv[i].1.to_bits(), 0, 0, 0, 0, 0, 0, 0, mode.to_bits()]);
            self.v.push(cols[i].pack(self.alpha));
        }
    }
    /// The corners of `r` with its top-left and bottom-right cut off `k` px in, moved `d` px inwards; clockwise from
    /// the top edge's left end (so edges 2 and 5 are the slanted ones).
    fn cut_points(r: Rect, k: f32, d: f32) -> [(f32, f32); 6] {
        let r = r.grow(-d);
        let k = (k - d * 0.5858).max(0.0);
        [(r.x + k, r.y), (r.r(), r.y), (r.r(), r.b() - k), (r.r() - k, r.b()), (r.x, r.b()), (r.x, r.y + k)]
    }
    fn cut_box(&mut self, r: Rect, uv: [f32; 4], k: f32, c: Rgba, mode: f32, kind: i32, tex: i32) {
        // One px inside: `cut_ring` covers the edge, slanted steps and all.
        let [a, b, br, bl, l, tl] = Self::cut_points(r, k, 1.0);
        let at = |p: (f32, f32)| (uv[0] + (uv[2] - uv[0]) * (p.0 - r.x) / r.w, uv[1] + (uv[3] - uv[1]) * (p.1 - r.y) / r.h);
        let (tr, lb) = ((b.0, tl.1), (l.0, br.1));
        for q in [[a, b, tl, tr], [tl, tr, lb, br], [lb, br, l, bl]] {
            self.slant(q, [at(q[0]), at(q[1]), at(q[2]), at(q[3])], [c; 4], mode, kind, tex);
        }
    }
    /// A box with its top-left and bottom-right corners cut off (`k` px). Draw `cut_ring` over it: that's its edge.
    pub fn cut(&mut self, r: Rect, k: f32, c: Rgba) {
        self.cut_box(r, [0.0; 4], k, c, 0.0, PLAIN, 0);
    }
    /// A picture in the same shape.
    pub fn cut_image(&mut self, id: u32, r: Rect, uv: [f32; 4], k: f32, tint: Rgba) {
        self.cut_box(r, uv, k, tint, 1.0, IMAGE, id as i32);
    }
    /// The edge of a cut box, `width` px wide just inside `r` (on whole pixels; the slants are smoothed).
    pub fn cut_ring(&mut self, r: Rect, k: f32, width: f32, c: Rgba) {
        let none = c.alpha(0.0);
        // (from, to, colours, for the slants?) A slant fades over a pixel on each side and is as wide as the rest.
        let bands = [(0.0, width, c, c, false), (-0.5, 0.5, none, c, true), (0.5, width - 0.5, c, c, true), (width - 0.5, width + 0.5, c, none, true)];
        for (d0, d1, c0, c1, slants) in bands {
            let (o, i) = (Self::cut_points(r, k, d0), Self::cut_points(r, k, d1));
            for e in 0..6 {
                if slants == (e == 2 || e == 5) {
                    let n = (e + 1) % 6;
                    self.slant([o[e], o[n], i[e], i[n]], [(0.0, 0.0); 4], [c0, c0, c1, c1], 0.0, PLAIN, 0);
                }
            }
        }
    }
    /// A smooth line through points, `w` px wide. For lines that run mostly one way: each stretch is a box of its own.
    pub fn stroke(&mut self, pts: &[(f32, f32)], w: f32, c: Rgba) {
        let none = c.alpha(0.0);
        let normal = |a: (f32, f32), b: (f32, f32)| {
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let l = libm::sqrtf(dx * dx + dy * dy).max(0.001);
            (-dy / l, dx / l)
        };
        let n = pts.len();
        // Each point's own direction, from its neighbours, so stretches share their ends.
        let at = |i: usize, d: f32| {
            let m = normal(pts[i.saturating_sub(1)], pts[(i + 1).min(n - 1)]);
            (pts[i].0 + m.0 * d, pts[i].1 + m.1 * d)
        };
        // Up to 2 px there's hardly a solid middle: two slopes meeting in it look the same and are a box less each.
        let (solid, edge) = (if w <= 2.0 { 0.0 } else { w / 2.0 - 0.5 }, w / 2.0 + 0.5);
        for i in 1..n {
            for (d0, d1, c0, c1) in [(-edge, -solid, none, c), (-solid, solid, c, c), (solid, edge, c, none)] {
                if d1 > d0 {
                    self.slant([at(i - 1, d0), at(i, d0), at(i - 1, d1), at(i, d1)], [(0.0, 0.0); 4], [c0, c0, c1, c1], 0.0, PLAIN, 0);
                }
            }
        }
    }
}
