//! See all, a genre, a documentary category: a grid that pages in as you move down, with type and sort chips.
use super::browse::{self, Grid, Kind, GRID_MAX};
use crate::pointer::{Hit, Tap};
use crate::gfx::{rect};
use crate::text::{body, display};
use crate::ui::{self, Lit};
use crate::util::{arr, enc, i, s};
use crate::{key, t, Cx, Key, Res, Screen};
use alloc::string::String;
use alloc::vec::Vec;

#[derive(Clone)]
pub enum Source {
    List(String),
    Genre(Option<i64>, Option<i64>),
    Docs(String, bool),
    /// vibes: one mood's titles (one page, both kinds; the type chips filter them here).
    Vibe(String),
}

struct Chip {
    sort: bool,
    value: &'static str,
    label: &'static str,
}

/// The types and orders at the top, for a pointer.
const CHIPS: u32 = 1;

pub struct GridScreen {
    sid: u32,
    title: String,
    src: Source,
    ty: &'static str,
    sort: &'static str,
    chips: Vec<Chip>,
    grid: Grid,
    seq: u32,
    page: u32,
    last: bool,
    busy: bool,
    note: String,
    /// Nothing came: OK asks again.
    failed: bool,
    at_top: bool,
    ci: usize,
    lit: Lit,
}

fn sorts() -> [(&'static str, &'static str); 3] {
    [("popular", t!("Popular")), ("rating", t!("Top rated")), ("newest", t!("Newest"))]
}

impl GridScreen {
    pub fn new(cx: &mut Cx, title: &str, src: Source, ty: &'static str, types: bool, sorts_on: bool) -> GridScreen {
        let sid = cx.sid();
        let mut chips = Vec::new();
        if types {
            for (v, l) in super::discover::types() {
                chips.push(Chip { sort: false, value: v, label: l });
            }
        }
        if sorts_on {
            for (v, l) in sorts() {
                chips.push(Chip { sort: true, value: v, label: l });
            }
        }
        let wide = matches!(src, Source::Docs(_, true));
        let mut grid = if wide { Grid::new(4, Kind::Svt) } else { Grid::new(8, Kind::Tile) };
        // Columns spread over the full width, so the right margin matches the left one (it was 20 px wider).
        let (w, _) = if wide { Kind::Svt.size() } else { Kind::Tile.size() };
        grid.step_x = (browse::ROW_WIDTH - w) / (grid.cols as f32 - 1.0);
        let mut g = GridScreen {
            sid,
            title: String::from(title),
            src,
            ty,
            sort: "popular",
            chips,
            grid,
            seq: 0,
            page: 0,
            last: false,
            busy: false,
            note: String::new(),
            failed: false,
            at_top: false,
            ci: 0,
            lit: Lit::default(),
        };
        g.reload(cx);
        g
    }
    fn reload(&mut self, cx: &mut Cx) {
        self.seq = (self.seq + 1) & 0xfff;
        self.page = 0;
        self.last = false;
        self.busy = false;
        self.failed = false;
        self.grid.clear();
        self.note = String::from(t!("Loading…"));
        self.more(cx);
    }
    fn url(&self, page: u32) -> String {
        match &self.src {
            Source::List(k) => alloc::format!("/api/discover/list?key={}&page={}", enc(k), page),
            Source::Genre(m, tv) => browse::genre_url(*m, *tv, self.ty, self.sort, page),
            Source::Docs(id, _) => browse::docs_url(id, self.ty, self.sort, page),
            Source::Vibe(id) => alloc::format!("/api/vibes/{}", enc(id)),
        }
    }
    fn more(&mut self, cx: &mut Cx) {
        if self.busy || self.last {
            return;
        }
        self.busy = true;
        let url = self.url(self.page + 1);
        cx.get(&url, self.sid, self.seq);
    }
}

impl Screen for GridScreen {
    /// A menu: the library screensaver may take over when it sits idle (screens/screensaver.rs).
    fn idle_ok(&self) -> bool {
        true
    }
    fn sid(&self) -> u32 {
        self.sid
    }
    fn draw(&mut self, cx: &mut Cx) {
        ui::room(cx);
        let top = if self.chips.is_empty() { 170.0 } else { 250.0 };
        let view = rect(ui::EDGE, top, 1920.0 - 2.0 * ui::EDGE, 1080.0 - top);
        self.grid.draw(cx, view, !self.at_top);
        if !self.note.is_empty() {
            if self.grid.cards.is_empty() && self.busy {
                let wide = matches!(self.src, Source::Docs(_, true));
                self.grid.ghosts(cx, view, if wide { Kind::Svt } else { Kind::Tile });
            } else {
                cx.tx.draw(&mut cx.g, body(28.0, 400), &self.note.clone(), ui::EDGE, top + 20.0, ui::dust());
            }
        }
        cx.g.vgrad(rect(0.0, 0.0, 1920.0, top), &[(0.0, ui::velvet()), (0.8, ui::velvet()), (1.0, ui::velvet().alpha(0.0))]);
        cx.tx.draw_fit(&mut cx.g, display(64.0, 700), &self.title, ui::EDGE - 3.0, 52.0, 1700.0, ui::paper());
        if !self.chips.is_empty() {
            let f = body(26.0, 700);
            match (self.at_top, self.chips.get(self.ci)) {
                (true, Some(c)) => self.lit.focus(ui::hash(c.label)),
                _ => self.lit.none(),
            }
            self.lit.step(cx);
            let mut x = ui::EDGE;
            let mut was_sort = false;
            for n in 0..self.chips.len() {
                let c = &self.chips[n];
                if c.sort && !was_sort && n > 0 {
                    x += 42.0;
                }
                was_sort = c.sort;
                let w = ui::pill_w(cx, c.label, f, 28.0, 0.0);
                let active = if c.sort { c.value == self.sort } else { c.value == self.ty };
                let lit = self.lit.get(ui::hash(c.label));
                let kind = if active { ui::Pill::Primary } else { ui::Pill::Quiet };
                let label = c.label;
                let r = rect(x, 150.0, w, 56.0);
                cx.spot(r, CHIPS, n);
                ui::pill(cx, r, label, f, kind, lit);
                x += w + 8.0;
            }
        }
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if self.grid.tap(hit) {
            self.at_top = false;
        } else if hit.zone == CHIPS {
            self.at_top = true;
            self.ci = hit.n;
        } else {
            return Tap::Done;
        }
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        if self.at_top {
            match k.code {
                key::LEFT => self.ci = self.ci.saturating_sub(1),
                key::RIGHT => self.ci = (self.ci + 1).min(self.chips.len().saturating_sub(1)),
                key::DOWN => {
                    if !self.grid.cards.is_empty() {
                        self.at_top = false;
                    }
                }
                key::ENTER => {
                    if let Some(c) = self.chips.get(self.ci) {
                        if c.sort {
                            self.sort = c.value;
                        } else {
                            self.ty = c.value;
                        }
                        self.reload(cx);
                    }
                }
                key::UP => {}
                _ => return false,
            }
            return true;
        }
        match k.code {
            key::ENTER if self.failed => self.reload(cx),
            key::ENTER => {
                if let Some(c) = self.grid.current().cloned() {
                    browse::open(cx, &c);
                }
            }
            key::UP | key::DOWN | key::LEFT | key::RIGHT => {
                if !self.grid.go(k.code) && k.code == key::UP && !self.chips.is_empty() {
                    self.at_top = true;
                }
                if self.grid.near_end() {
                    self.more(cx);
                }
            }
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if tag != self.seq {
            return;
        }
        self.busy = false;
        if !res.ok() {
            if self.grid.cards.is_empty() {
                self.last = true;
                self.failed = true;
                self.at_top = false; // OK tries again
                self.note = alloc::format!("{}. {}", res.error().trim_end_matches('.'), t!("Press OK to try again."));
            } else {
                cx.toast(&res.error()); // what's here stays; the next step down asks again
            }
            cx.redraw();
            return;
        }
        let page = self.page + 1;
        self.page = page;
        let d = &res.json;
        let cards = match &self.src {
            Source::Docs(_, svt) => browse::docs_cards(cx, arr(d, "results"), *svt),
            Source::Vibe(_) => {
                let ty = self.ty;
                arr(d, "results").iter().filter(|t| ty == "all" || s(t, "type") == ty).map(|t| browse::title_card(cx, t)).collect()
            }
            _ => arr(d, "results").iter().map(|t| browse::title_card(cx, t)).collect(),
        };
        let before = self.grid.cards.len();
        let filtered = matches!(self.src, Source::Vibe(_)) && self.ty != "all";
        let raw = arr(d, "results").len();
        self.grid.add(cards);
        // A mood filtered to Films or Shows can get a page with none of that kind: that's not the end, the next may have some.
        let stalled = if filtered { raw == 0 } else { self.grid.cards.len() == before };
        if i(d, "page").unwrap_or(page as i64) >= i(d, "totalPages").unwrap_or(1) || stalled || self.grid.cards.len() >= GRID_MAX {
            self.last = true;
        }
        self.note = if self.grid.cards.is_empty() { String::from(t!("Nothing here yet.")) } else { String::new() };
        if self.grid.cards.is_empty() && !self.chips.is_empty() {
            self.at_top = true;
        }
        if self.grid.near_end() {
            self.more(cx);
        }
        cx.redraw();
    }
    fn refresh(&mut self, cx: &mut Cx) {
        cx.redraw();
    }
}
