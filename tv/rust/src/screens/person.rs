//! Someone from a title page's cast: their photo, a short description and what else they've been in (src/person.js on
//! the server). The titles you have come first; OK on one opens its page. Back goes to the title you came from.
use super::browse::{self, Card, Kind};
use crate::pointer::{Hit, Tap};
use crate::gfx::rect;
use crate::text::{body, display};
use crate::ui::{self, Lit};
use crate::util::{arr, id, join, s, year};
use crate::{key, t, Cx, Key, Res, Screen};
use alloc::string::String;
use alloc::vec::Vec;

const PAGE: u32 = 1;
const TOP: f32 = 68.0;
const PHOTO: (f32, f32) = (330.0, 412.0);
const ROW_Y: f32 = 516.0;

/// The title page it was opened from, and their part there.
pub struct From {
    pub ty: String,
    pub id: String,
    pub title: String,
    pub part: String,
}

pub struct PersonScreen {
    sid: u32,
    name: String,
    /// The cast row's small photo: there at once, the sharp one takes over.
    small: String,
    photo: String,
    facts: String,
    bio: String,
    from: From,
    cards: Vec<Card>,
    at: usize,
    row_x: ui::Ease,
    lit: Lit,
    wave: ui::Wave,
    busy: bool,
    failed: bool,
    alive: bool,
}

fn work_word(w: &str) -> &'static str {
    match w {
        "Acting" => t!("Actor"),
        "Directing" => t!("Director"),
        "Writing" => t!("Writer"),
        "Production" => t!("Producer"),
        _ => "",
    }
}

impl PersonScreen {
    pub fn new(cx: &mut Cx, person: &str, name: &str, small: &str, from: From) -> PersonScreen {
        let sid = cx.sid();
        cx.get(&alloc::format!("/api/person/{}", crate::util::enc(person)), sid, PAGE);
        PersonScreen {
            sid,
            name: String::from(name),
            small: String::from(small),
            photo: String::new(),
            facts: String::new(),
            bio: String::new(),
            from,
            cards: Vec::new(),
            at: 0,
            row_x: ui::Ease::at(0.0),
            lit: Lit::default(),
            wave: ui::Wave::default(),
            busy: true,
            failed: false,
            alive: true,
        }
    }
}

impl Screen for PersonScreen {
    /// A menu: the library screensaver may take over when it sits idle (screens/screensaver.rs).
    fn idle_ok(&self) -> bool {
        true
    }
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        let x = ui::EDGE;
        // The photo; the initial stands in when there is none.
        let r = rect(x, TOP, PHOTO.0, PHOTO.1);
        let k = 36.0;
        let mut shown = false;
        cx.g.cut(r, k, ui::curtain());
        for url in [self.small.clone(), self.photo.clone()] {
            if url.is_empty() {
                continue;
            }
            if let Some(p) = cx.picture(&url) {
                let uv = crate::img::cover_top(p.w, p.h, r.w, r.h);
                cx.g.cut_image(p.id, r, uv, k, ui::WHITE.alpha(p.fade));
                shown = true;
            }
        }
        if !shown {
            let init: String = self.name.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
            let f = display(120.0, 500);
            cx.tx.draw_center(&mut cx.g, f, &init, r.x + r.w / 2.0, r.y + (r.h - f.line()) / 2.0, ui::dust().alpha(0.6));
        }
        cx.g.cut_ring(r, k, 2.0, ui::edge(0.16));

        // Name, facts, description, the part you came from: beside the photo.
        let tx = r.r() + 48.0;
        let w = 1920.0 - ui::EDGE - tx;
        let nf = display(88.0, 600);
        cx.tx.draw_fit(&mut cx.g, nf, &self.name, tx - 3.0, TOP - 8.0, w, ui::paper());
        let mut y = TOP + 118.0;
        if !self.facts.is_empty() {
            cx.tx.draw_fit(&mut cx.g, body(27.0, 500), &self.facts, tx, y, w, ui::dust());
        }
        y += 56.0;
        let bf = body(29.0, 400);
        if !self.bio.is_empty() {
            y += cx.tx.para(&mut cx.g, bf, &self.bio, tx, y, 1120.0, 4, 42.0, ui::dust().mix(ui::paper(), 0.7));
        } else if !self.busy && !self.failed {
            cx.tx.draw(&mut cx.g, bf, t!("No description yet."), tx, y, ui::dust());
            y += 42.0;
        }
        // (Once the rest is there, so it doesn't jump.)
        if !self.busy && !self.from.part.is_empty() && !self.from.title.is_empty() {
            let line = t!("{0} in {1}", self.from.part.replace(" (voice)", ""), self.from.title);
            cx.tx.draw_fit(&mut cx.g, body(26.0, 600), &line, tx, y + 18.0, w, ui::paper());
        }

        if self.cards.is_empty() {
            if self.busy {
                // The page's outline: facts and description beside the photo, the row under it.
                let (a, _) = ui::waiting(cx);
                cx.g.push_alpha(a);
                if self.facts.is_empty() {
                    ui::ghost_line(cx, tx, TOP + 126.0, 420.0, 18.0);
                }
                if self.bio.is_empty() {
                    for (n, bw) in [1100.0, 1060.0, 640.0].iter().enumerate() {
                        ui::ghost_line(cx, tx, TOP + 186.0 + n as f32 * 42.0, *bw, 18.0);
                    }
                }
                ui::ghost_line(cx, x, ROW_Y + 10.0, 200.0, 22.0);
                cx.g.pop_alpha();
                browse::ghost_row(cx, Kind::Poster, x, ROW_Y + display(32.0, 500).line() + 24.0);
            } else {
                let note = if self.failed { t!("Couldn’t load this page.") } else { t!("Nothing else to show yet.") };
                cx.tx.draw(&mut cx.g, body(28.0, 400), note, x, ROW_Y + 20.0, ui::dust());
            }
            return;
        }
        let h2 = display(32.0, 500);
        cx.tx.draw(&mut cx.g, h2, t!("Also in"), x, ROW_Y, ui::paper());
        let y = ROW_Y + h2.line() + 24.0;
        self.lit.focus(self.at as u64 + 1);
        self.lit.step(cx);
        let (cw, _) = Kind::Poster.size();
        let step = cw + browse::CARD_GAP;
        let n = self.cards.len();
        let max_x = (n as f32 * step - browse::CARD_GAP - browse::ROW_WIDTH).max(0.0);
        self.row_x.set(((self.at as f32 - 2.0).max(0.0) * step).min(max_x));
        let sx = self.row_x.step(cx, 13.0);
        for i in 0..n {
            let px = x + i as f32 * step - sx;
            if px > 1920.0 || px + step < 0.0 {
                continue;
            }
            let (w, h) = Kind::Poster.size();
            cx.spot_card(rect(px, y, w, h), Kind::Poster.height(), 1, i);
            let lit = self.lit.get(i as u64 + 1);
            browse::draw_card(cx, &self.cards[i], px, y, lit);
        }
        let mid = x + self.at as f32 * step - self.row_x.to + cw / 2.0;
        self.wave.draw(cx, 1, 0.0, 1920.0, y + Kind::Poster.height() + browse::WAVE_Y, mid, cw / 2.0);
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if hit.zone == 0 {
            return Tap::Done;
        }
        self.at = hit.n;
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        match k.code {
            key::LEFT => self.at = self.at.saturating_sub(1),
            key::RIGHT => self.at = (self.at + 1).min(self.cards.len().saturating_sub(1)),
            key::UP | key::DOWN => {}
            key::ENTER => {
                if let Some(c) = self.cards.get(self.at).cloned() {
                    browse::open(cx, &c);
                }
            }
            _ => return false,
        }
        cx.redraw();
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if !self.alive || tag != PAGE {
            return;
        }
        self.busy = false;
        cx.redraw();
        let p = match res.json.get("person") {
            Some(p) if res.ok() && p.is_object() => p,
            _ => {
                self.failed = true;
                return;
            }
        };
        self.photo = String::from(s(p, "photo"));
        self.bio = String::from(s(p, "bio"));
        self.facts = join(&[work_word(s(p, "work")), s(p, "age"), s(p, "from")], "  ·  ");
        let mut cards = Vec::new();
        for t in arr(p, "credits") {
            if s(t, "type") == self.from.ty && id(t, "id") == self.from.id {
                continue; // the page you came from
            }
            let mut c = browse::title_card(cx, t);
            c.kind = Kind::Poster;
            let role = s(t, "role");
            if !role.is_empty() {
                c.sub = join(&[&year(t), role], " · ");
            }
            cards.push(c);
        }
        // Yours first, each part still best known first.
        cards.sort_by_key(|c| !c.badge);
        self.cards = cards;
    }
    fn leave(&mut self, _cx: &mut Cx) {
        self.alive = false;
    }
    fn refresh(&mut self, cx: &mut Cx) {
        cx.redraw();
    }
}
