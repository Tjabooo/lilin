//! What else can be done with the card under the remote: hold OK on it (or press Menu). Continue watching: remove it,
//! mark it as watched, open its page. An episode on a show's page: watched or not, or the whole season.
//! The website's ⋯ menus, the same calls.
use super::browse::{self, Act, Card};
use crate::pointer::{Hit, Tap};
use crate::gfx::rect;
use crate::text::{body, display};
use crate::ui::{self, Ease, Lit};
use crate::util::{f, id, s};
use crate::{key, logic, t, Cx, Key, Nav, Res, Screen};
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::Value;

const DONE: u32 = 1;
const LOADED: u32 = 2;

#[derive(Clone)]
pub enum What {
    /// The same as OK on the card.
    Open(Box<Card>),
    Show(Box<Value>),
    Page(Box<Value>),
    /// A call to the server, and what to say once it's done.
    Post(&'static str, Value, &'static str),
}
pub struct Options {
    sid: u32,
    head: String,
    sub: String,
    items: Vec<(String, What)>,
    choice: usize,
    busy: bool,
    said: &'static str,
    lit: Lit,
    shown: Ease,
}
impl Options {
    pub fn new(cx: &mut Cx, head: &str, sub: &str, items: Vec<(String, What)>) -> Options {
        Options { sid: cx.sid(), head: String::from(head), sub: String::from(sub), items, choice: 0, busy: false, said: "", lit: Lit::default(), shown: Ease::at(0.0) }
    }
}

/// Continue watching's cards have options; other cards on Discover don't.
pub fn has(c: &Card) -> bool {
    matches!(c.act, Act::Resume(..) | Act::PlayNow(..))
}
pub fn for_card(cx: &mut Cx, c: &Card) -> bool {
    let mut items = alloc::vec![(String::from(t!("Play")), What::Open(Box::new(c.clone())))];
    let hide: String;
    match &c.act {
        Act::Resume(fid, _) => {
            let Some(file) = cx.state.file(fid).cloned() else { return false };
            let own = logic::progress_ref(&file);
            if crate::util::has(&file, "season") {
                let tmdb = super::player::show_tmdb(cx, &file);
                let show = cx.state.show(s(&file, "show")).cloned();
                let title = show.as_ref().map(|x| String::from(s(x, "title"))).unwrap_or_else(|| c.title.clone());
                if let Some(sh) = show {
                    items.push((String::from(t!("Go to the show")), What::Show(Box::new(sh))));
                }
                hide = if tmdb > 0 { super::doze::show_key(tmdb) } else { alloc::format!("show:{}", s(&file, "show")) };
                if tmdb > 0 {
                    let body = serde_json::json!({ "key": hide, "season": file["season"], "episode": file["episode"], "seen": true, "title": title });
                    items.push((String::from(t!("Mark as watched")), What::Post("/api/me/seen", body, t!("Marked as watched"))));
                }
            } else {
                let tmdb = id(&file, "tmdbId").parse::<i64>().unwrap_or(0);
                if tmdb > 0 {
                    let page = serde_json::json!({ "type": "movie", "id": tmdb, "title": c.title, "poster": file["poster"], "backdrop": file["backdrop"], "year": file["year"], "overview": file["overview"] });
                    items.push((String::from(t!("Go to the film")), What::Page(Box::new(page))));
                }
                let dur = cx.state.progress.get(&own).and_then(|p| f(p, "duration"));
                let body = serde_json::json!({ "ref": own, "time": Value::Null, "duration": dur, "watched": 0,
                    "about": { "titleKey": logic::title_key(&file), "title": c.title, "season": Value::Null, "episode": Value::Null } });
                items.push((String::from(t!("Mark as watched")), What::Post("/api/me/progress", body, t!("Marked as watched"))));
                hide = logic::title_key(&file).unwrap_or(own);
            }
        }
        Act::PlayNow(pk, _, _) => {
            let Some(p) = cx.state.pending.iter().find(|p| &p.key == pk).cloned() else { return false };
            let tmdb = p.tmdb_id.parse::<i64>().unwrap_or(0);
            if tmdb <= 0 {
                return false;
            }
            let ty = if p.tv { "tv" } else { "movie" };
            let page = serde_json::json!({ "type": ty, "id": tmdb, "title": p.title, "poster": p.poster, "backdrop": p.backdrop, "year": p.year.parse::<i64>().ok() });
            items.push((String::from(if p.tv { t!("Go to the show") } else { t!("Go to the film") }), What::Page(Box::new(page))));
            hide = alloc::format!("{}:{}", ty, tmdb);
        }
        _ => return false,
    }
    items.push((String::from(t!("Remove from Continue watching")), What::Post("/api/me/continue/hide", serde_json::json!({ "key": hide }), t!("Removed from Continue watching"))));
    let sub = crate::util::join(&[&c.sub, &c.tail], " · ");
    let o = Options::new(cx, &c.title, &sub, items);
    cx.push(Box::new(o));
    true
}

/// An episode on a show's page. `season`: its episodes that are out.
pub fn for_episode(cx: &mut Cx, tmdb: i64, title: &str, head: &str, se: i64, ep: i64, season: &[i64]) {
    let show = super::doze::show_key(tmdb);
    let seen = cx.state.seen_episode(tmdb, se, ep);
    let all = !season.is_empty() && season.iter().all(|n| cx.state.seen_episode(tmdb, se, *n));
    let call = |body: Value, on: bool| What::Post("/api/me/seen", body, if on { t!("Marked as watched") } else { t!("Marked as not watched") });
    let mut items = alloc::vec![(
        String::from(if seen { t!("Mark as not watched") } else { t!("Mark as watched") }),
        call(serde_json::json!({ "key": show, "season": se, "episode": ep, "seen": !seen, "title": title }), !seen),
    )];
    if season.len() > 1 {
        let label = if all { t!("Mark all of season {0} as not watched", alloc::format!("{}", se)) } else { t!("Mark all of season {0} as watched", alloc::format!("{}", se)) };
        items.push((label, call(serde_json::json!({ "key": show, "season": se, "episodes": season, "seen": !all, "title": title }), !all)));
    }
    let o = Options::new(cx, head, title, items);
    cx.push(Box::new(o));
}

impl Screen for Options {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn overlay(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 13.0);
        cx.g.fill(rect(0.0, 0.0, 1920.0, 1080.0), ui::deep().alpha(0.86 * a));
        cx.g.push_alpha(a);
        let h = 190.0 + self.items.len() as f32 * 84.0 + 32.0;
        let r = rect(560.0, libm::roundf((1080.0 - h) / 2.0) + 20.0 * (1.0 - a), 800.0, h);
        ui::panel(cx, r);
        cx.spot_bare(r, 2, 0);
        let (x, w) = (r.x + 52.0, r.w - 104.0);
        cx.tx.draw_fit(&mut cx.g, display(42.0, 700), &self.head, x, r.y + 44.0, w, ui::paper());
        if !self.sub.is_empty() {
            cx.tx.draw_fit(&mut cx.g, body(26.0, 400), &self.sub, x, r.y + 104.0, w, ui::dust());
        }
        self.lit.focus(self.choice as u64 + 1);
        self.lit.step(cx);
        for (n, (l, _)) in self.items.iter().enumerate() {
            let lit = self.lit.get(n as u64 + 1);
            let b = rect(x, r.y + 166.0 + n as f32 * 84.0, w, 74.0);
            cx.spot(b, 1, n);
            ui::line_item(cx, b, l, body(30.0, 500), lit, false);
        }
        cx.g.pop_alpha();
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        match hit.zone {
            1 => self.choice = hit.n,
            2 => return Tap::Done,
            _ => return Tap::Key(key::MENU), // beside it: closed again
        }
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        match k.code {
            key::UP => self.choice = self.choice.saturating_sub(1),
            key::DOWN => self.choice = (self.choice + 1).min(self.items.len().saturating_sub(1)),
            key::MENU => cx.back(),
            key::ENTER if !self.busy => {
                let Some((_, what)) = self.items.get(self.choice).cloned() else { return true };
                match what {
                    What::Open(c) => {
                        cx.back();
                        browse::open(cx, &c);
                    }
                    What::Show(sh) => {
                        cx.back();
                        browse::open_show(cx, *sh);
                    }
                    What::Page(v) => {
                        let p = super::title::TitleScreen::new(cx, *v);
                        cx.nav.push(Nav::Replace(Box::new(p)));
                    }
                    What::Post(path, body, said) => {
                        self.busy = true;
                        self.said = said;
                        cx.post(path, body, self.sid, DONE);
                    }
                }
            }
            key::LEFT | key::RIGHT | key::ENTER => {}
            _ => return false,
        }
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if tag == LOADED {
            cx.toast(self.said);
            cx.back(); // the screen below draws itself anew with what changed
            return;
        }
        if !res.ok() {
            self.busy = false;
            cx.toast(&t!("Couldn’t save that: {0}", res.error()));
            return;
        }
        cx.load_library(Some((self.sid, LOADED)));
    }
}
