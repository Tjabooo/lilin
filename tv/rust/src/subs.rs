//! How subtitles look on this TV: size and style, picked in the player's menu (Down) and kept here.
use crate::gfx::{rect, Rgba};
use crate::text::plain;
use crate::{host, t, ui, Cx};


const KEY: &str = "lilin:tv-subs-look";
/// Small, Medium (what they always were), Large, Extra large.
const SIZES: [f32; 4] = [42.0, 52.0, 65.0, 80.0];

#[derive(Clone, Copy, PartialEq)]
pub struct Look {
    pub size: usize,
    pub style: usize,
}
impl Default for Look {
    fn default() -> Look {
        Look { size: 1, style: 0 }
    }
}
impl Look {
    pub fn load() -> Look {
        let saved = host::load(KEY).unwrap_or_default();
        let mut n = saved.split(',').map(|x| x.trim().parse::<usize>().ok());
        let d = Look::default();
        Look { size: n.next().flatten().filter(|x| *x < 4).unwrap_or(d.size), style: n.next().flatten().filter(|x| *x < 3).unwrap_or(d.style) }
    }
    fn save(self) {
        host::save(KEY, &alloc::format!("{},{}", self.size, self.style));
    }
    pub fn next_size(&mut self) {
        self.size = (self.size + 1) % SIZES.len();
        self.save();
    }
    pub fn next_style(&mut self) {
        self.style = (self.style + 1) % 3;
        self.save();
    }
    /// Settings: this size or style, picked from the list.
    pub fn pick(&mut self, size: Option<usize>, style: Option<usize>) {
        self.size = size.unwrap_or(self.size).min(3);
        self.style = style.unwrap_or(self.style).min(2);
        self.save();
    }
    pub fn size_name(self) -> &'static str {
        size_name(self.size)
    }
    pub fn style_name(self) -> &'static str {
        style_name(self.style)
    }
}
fn size_name(n: usize) -> &'static str {
    match n {
        0 => t!("Small"),
        2 => t!("Large"),
        3 => t!("Extra large"),
        _ => t!("Medium"),
    }
}
fn style_name(n: usize) -> &'static str {
    match n {
        1 => t!("Outline"),
        2 => t!("Box"),
        _ => t!("Shadow"),
    }
}
/// Every size and style, in order (Settings).
pub fn sizes() -> alloc::vec::Vec<alloc::string::String> {
    (0..4).map(|n| size_name(n).into()).collect()
}
pub fn styles() -> alloc::vec::Vec<alloc::string::String> {
    (0..3).map(|n| style_name(n).into()).collect()
}

/// The lines of one cue, centred, the last one standing on `bottom`.
pub fn draw(cx: &mut Cx, text: &str, bottom: f32) {
    draw_at(cx, text, 960.0, 1600.0, bottom);
}
/// The same around `mid`, at most `max` wide (left of the open menu).
pub fn draw_at(cx: &mut Cx, text: &str, mid: f32, max: f32, bottom: f32) {
    if text.is_empty() {
        return;
    }
    let look = cx.subs;
    let size = SIZES[look.size];
    let plain = plain(size, 700);
    let f = if look.style == 0 { plain.dark() } else { plain };
    let lines = cx.tx.wrap(f, text, max, 4);
    let lh = libm::roundf(size * 1.25);
    let mut y = bottom - lines.len() as f32 * lh;
    let black = Rgba(0.0, 0.0, 0.0, 1.0);
    for l in &lines {
        match look.style {
            1 => {
                let o = (size / 17.0).max(2.5);
                let d = o * 0.71;
                for (dx, dy) in [(-o, 0.0), (o, 0.0), (0.0, -o), (0.0, o), (-d, -d), (d, -d), (-d, d), (d, d)] {
                    cx.tx.draw_center(&mut cx.g, f, l, mid + dx, y + dy, black);
                }
            }
            2 => {
                let w = cx.tx.width(f, l) + size * 0.7;
                let top = y + (f.line() - lh) / 2.0;
                cx.g.fill(rect(mid - w / 2.0, top, w, lh), black.alpha(0.78));
            }
            _ => {}
        }
        cx.tx.draw_center(&mut cx.g, f, l, mid, y, ui::WHITE);
        y += lh;
    }
}
