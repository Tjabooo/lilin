//! Only poll while a profile is browsing. Drop the request route as soon as the menu
//! closes so a late reply can never appear over playback or on another profile.
use crate::gfx::{hexa, rect, SCREEN};
use crate::text::{body, display, Font};
use crate::util::s;
use crate::{key, platform, t, ui, AppJob, Cx, Res, Route};
use alloc::string::String;
use alloc::vec::Vec;
use serde_json::{json, Value};

const POLL: f64 = 20_000.0;
const ROWS: usize = 10;
/// OK does nothing this soon after a message appears: that press was meant for the menu under it.
const SETTLE: f64 = 900.0;
const WIDTH: f32 = 994.0;

#[derive(Default)]
pub struct Inbox {
    timer: u32,
    request: u32,
    card: Option<Card>,
}

struct Card {
    id: String,
    title_rows: usize,
    lines: Vec<String>,
    offset: usize,
    since: f64,
}

fn pick(pair: &Value) -> &str {
    let (a, b) = if platform::swedish() { ("sv", "en") } else { ("en", "sv") };
    let text = s(pair, a);
    if text.is_empty() { s(pair, b) } else { text }
}

// The usual title wrapper shortens the last line. Messages need every character,
// including long links with no spaces. Split those before word wrapping.
fn lines(cx: &mut Cx, font: Font, text: &str) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    let mut wrapped = String::new();
    for word in text.split_inclusive([' ', '\n']) {
        let mut rest = word;
        while cx.tx.width(font, rest.trim_end()) > WIDTH {
            let mut end = 0;
            for (i, _) in rest.char_indices().skip(1) {
                if cx.tx.width(font, &rest[..i]) > WIDTH {
                    break;
                }
                end = i;
            }
            if end == 0 { break; }
            wrapped.push_str(&rest[..end]);
            wrapped.push('\n');
            rest = &rest[end..];
        }
        wrapped.push_str(rest);
    }
    cx.tx.wrap(font, &wrapped, WIDTH, 4096)
}

impl Inbox {
    pub fn browsing(&mut self, cx: &mut Cx, active: bool) {
        if active && self.timer == 0 {
            self.poll(cx);
        } else if !active && self.timer != 0 {
            cx.cancel(self.timer);
            cx.reqs.remove(&self.request);
            *self = Self::default();
        }
    }

    fn poll(&mut self, cx: &mut Cx) {
        cx.cancel(self.timer);
        cx.reqs.remove(&self.request);
        self.timer = cx.app_timer(POLL, AppJob::Notices);
        self.request = cx.request("GET", "/api/notices/pending", None, Route::App(AppJob::Notices, 0));
    }

    pub fn update(&mut self, cx: &mut Cx, job: AppJob, res: Option<Res>) {
        let Some(r) = res else {
            self.poll(cx);
            return;
        };
        if !r.ok() {
            if r.status == 401 || r.status == 403 {
                self.card = None;
            }
            return; // the timer retries even after an unsuccessful OK
        }
        if job == AppJob::NoticeSeen {
            self.poll(cx);
            return;
        }
        let n = &r.json["next"];
        let id = s(n, "id");
        if id.len() != 8 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
            self.card = None; // removed, or read on another device
        } else if !self.card.as_ref().is_some_and(|c| c.id == id) {
            let mut rows = lines(cx, display(44.0, 700), pick(&n["title"]));
            let title_rows = rows.len();
            rows.extend(lines(cx, body(34.0, 400), pick(&n["text"])));
            self.card = Some(Card {
                id: String::from(id),
                title_rows,
                lines: rows,
                offset: 0,
                since: cx.now,
            });
        }
    }

    /// A message is up over the screen: the remote is its.
    pub fn up(&self) -> bool {
        self.card.is_some()
    }
    pub fn key(&mut self, cx: &mut Cx, code: i32) -> bool {
        let Some(c) = &mut self.card else { return false };
        match code {
            key::UP => c.offset = c.offset.saturating_sub(1),
            key::DOWN => c.offset = (c.offset + 1).min(c.lines.len().saturating_sub(ROWS)),
            key::ENTER if cx.now - c.since < SETTLE => {}
            key::ENTER => {
                let path = alloc::format!("/api/notices/{}/seen", c.id);
                self.card = None;
                cx.reqs.remove(&self.request);
                cx.cancel(self.timer);
                self.timer = cx.app_timer(POLL, AppJob::Notices);
                self.request = cx.request("POST", &path, Some(&json!({})), Route::App(AppJob::NoticeSeen, 0));
            }
            _ => {}
        }
        true
    }

    pub fn draw(&self, cx: &mut Cx) {
        let Some(c) = &self.card else { return };
        let h = 246.0 + c.title_rows.min(ROWS) as f32 * 10.0 + c.lines.len().min(ROWS) as f32 * 46.0;
        let y = (1080.0 - h) / 2.0;
        cx.point.cover(cx.top);
        cx.g.fill(SCREEN, hexa(0x000000, 0.72));
        ui::panel(cx, rect(400.0, y, 1120.0, h));
        cx.tx.draw(&mut cx.g, body(27.0, 600), t!("Message from Lilin"), 463.0, y + 42.0, ui::dust());
        let mut top = y + 96.0;
        for (i, line) in c.lines.iter().enumerate().skip(c.offset).take(ROWS) {
            let title = i < c.title_rows;
            let font = if title { display(44.0, 700) } else { body(34.0, 400) };
            cx.tx.draw(&mut cx.g, font, line, 463.0, top, ui::paper());
            top += if title { 56.0 } else { 46.0 };
        }
        if c.lines.len() > ROWS {
            let hint = alloc::format!("{}   {}–{} / {}", t!("▲ ▼ scroll"), c.offset + 1, c.offset + ROWS, c.lines.len());
            cx.tx.draw(&mut cx.g, body(26.0, 500), &hint, 463.0, y + h - 89.0, ui::dust());
        }
        let ok = rect(1287.0, y + h - 116.0, 170.0, 68.0);
        cx.spot(ok, crate::pointer::NOTICE, 0);
        ui::pill(cx, ok, t!("OK"), body(30.0, 700), ui::Pill::Gold, 1.0);
    }
}
