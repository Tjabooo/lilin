//! The player: the TV's own AVPlay (MKV, HEVC, surround) under a see-through page, with Skip intro, Up next,
//! subtitles and audio tracks, resume points, and a watchdog that reopens a stalled stream.
//! While a video plays a frame is drawn only when something on top of it changes.
use super::controls::{self, play_glyph, Btn, Line, Row};
use crate::pointer::{self, Hit, Tap};
use crate::gfx::{hexa, rect};
use crate::host::{self, av};
use crate::logic::{self, Cue};
use crate::sleep::{self, Sleep};
use crate::text::{body, display};
use crate::ui::{self, Ease, Lit};
use crate::util::{arr, f, i, s};
use crate::{key, t, Cx, Key, Nav, Res, Screen, watched_key};
use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::Value;

const LINK: u32 = 1;
const INTRO: u32 = 2;
const CREDITS: u32 = 3;
const LANGS_PREF: u32 = 4;
const SEASONS_NEXT: u32 = 8;
const PAGE: u32 = 9;
const SONG: u32 = 10;
const UPGRADE_LINK: u32 = 11;
const ADAPT_LINK: u32 = 12;
const RECAP: u32 = 13;
const SUB_STATE: u32 = 14;
/// Flag on a SUB_FILE tag: a background re-read, no toast when it fails.
const SUB_QUIET: u32 = 1 << 20;
/// Flag on a SUB_FILE tag: the file was replaced or retimed on the server, so this copy is taken even when shorter.
const SUB_NEW: u32 = 1 << 21;
const LANGS_MENU: u32 = 5;
const SUB_FETCH: u32 = 6;
const SUB_FILE: u32 = 7;
/// The forced track (only the lines spoken in another language, and signs), shown while subtitles are off.
const FORCED_FILE: u32 = 15;
/// Play now: the same stream again with another audio track (its tag carries the track's stream index).
const PART_AUDIO: u32 = 16;
/// Quality → Get a sharper copy: the download request, then its progress.
const SHARPER: u32 = 17;
const SHARPER_JOB: u32 = 18;
/// Play now: the download's state, asked every 30 s (PART_POLL) or when the stream is in trouble (PART_CHECK); a
/// fresh signed link for it (PART_FRESH); a fresh link for a library video (FRESH_LINK); the library loaded again
/// to find the finished file (LIB_READY).
const PART_POLL: u32 = 29;
const PART_CHECK: u32 = 30;
const PART_FRESH: u32 = 31;
const FRESH_LINK: u32 = 32;
const LIB_READY: u32 = 33;
/// The timeline's frames (previews.rs), and what the server knows about dozing off (doze.rs).
const PREVIEW: u32 = 34;
const DOZE: u32 = 35;
/// The season the episode is in: what it's about, for the pause screen.
const ABOUT: u32 = 37;

const TICK_T: u32 = 20;
const OSD_T: u32 = 21;
const SEEK_T: u32 = 22;
const AUTO_T: u32 = 23;
const REOPEN_T: u32 = 24;
const PART_T: u32 = 25;
const REST_T: u32 = 26;
const SONG_T: u32 = 27;
/// Quality → Get a sharper copy: asks how the search went (every 5 s, up to 2 minutes).
const SHARPER_T: u32 = 28;
/// Still watching?: nobody answered for a minute.
const ASK_T: u32 = 36;
const ASK_SECONDS: f64 = 60.0;
/// No connection: is Lilin back? (lost)
const LOST_T: u32 = 38;
const LOST: u32 = 39;
/// The lines nobody asked to see (subtitles are off): for Last lines and for a short skip back.
const QUIET: u32 = 40;
const QUIET_FILE: u32 = 41;

/// While the credits card shows, the picture sits here (16:9, right of the card).
const CREDITS_RECT: (f32, f32, f32, f32) = (1000.0, 210.0, 824.0, 464.0);
const UPGRADE_RANK: &[(&str, i32)] = &[("2160p", 4), ("1440p", 3), ("1080p", 2), ("720p", 1), ("SD", 0)];
fn upgrade_rank(q: &str) -> Option<i32> {
    UPGRADE_RANK.iter().find(|(k, _)| *k == q).map(|(_, v)| *v)
}

/// Resume or start over, when there's a resume point.
pub fn play_asked(cx: &mut Cx, f: &Value, replace: bool) {
    if crate::util::b(f, "converting") {
        cx.toast(t!("This one is still being prepared. Try again in a little while."));
        return;
    }
    if !dozed(cx, f, None, replace) {
        return;
    }
    let p = cx.state.progress.get(logic::progress_ref(f)).cloned();
    if !logic::resumable(p.as_ref()) {
        play(cx, f, 0.0, replace);
        return;
    }
    let d = Resume::new(cx, f.clone(), crate::util::f(p.as_ref().unwrap(), "time").unwrap_or(0.0));
    if replace {
        cx.nav.push(Nav::Replace(Box::new(d)));
    } else {
        cx.push(Box::new(d));
    }
}

/// Someone picked this video, to go on from `at` (Continue watching, a show's button).
pub fn play_from(cx: &mut Cx, f: &Value, at: f64) {
    if dozed(cx, f, Some(at), false) {
        play(cx, f, at, false);
    }
}
/// False: they may have fallen asleep in this episode, and are asked about that first (doze.rs).
fn dozed(cx: &mut Cx, x: &Value, at: Option<f64>, replace: bool) -> bool {
    let (Some(se), Some(ep)) = (i(x, "season"), i(x, "episode")) else { return true };
    let tmdb = show_tmdb(cx, x);
    super::doze::asks(cx, tmdb, se, ep, super::doze::Then::File(Box::new(x.clone()), at), replace).is_err()
}
pub fn play(cx: &mut Cx, f: &Value, at: f64, replace: bool) {
    if !av::ok() {
        cx.toast(t!("This TV can’t play videos from here."));
        return;
    }
    let p = Player::new(cx, f.clone(), at);
    if replace {
        cx.nav.push(Nav::Replace(Box::new(p)));
    } else {
        cx.push(Box::new(p));
    }
}

/// The show's TMDB id for an episode (library show, a Play now stream's showTmdb, or a tv-<id> show id).
pub fn show_tmdb(cx: &Cx, f: &Value) -> i64 {
    if let Some(v) = crate::util::f(f, "showTmdb") {
        return v as i64;
    }
    if let Some(sh) = cx.state.show(s(f, "show")) {
        if let Ok(v) = crate::util::id(sh, "tmdbId").parse::<i64>() {
            return v;
        }
    }
    s(f, "show").strip_prefix("tv-").and_then(|x| x.parse::<i64>().ok()).unwrap_or(0)
}
fn file_title(cx: &Cx, f: &Value) -> String {
    match cx.state.show(s(f, "show")) {
        Some(sh) => String::from(s(sh, "title")),
        None => String::from(if !s(f, "filmTitle").is_empty() { s(f, "filmTitle") } else { s(f, "title") }),
    }
}
fn episode_line(f: &Value) -> String {
    crate::util::join(&[&logic::episode_label(f), s(f, "episodeName")], " · ")
}

/// Where this TV keeps that a person turned subtitles off themselves.
fn subs_off_key(cx: &Cx) -> String {
    alloc::format!("lilin:tv-subs-off:{}", crate::util::id(&cx.state.me, "id"))
}

// ---------- resume dialog ----------
pub struct Resume {
    sid: u32,
    f: Value,
    at: f64,
    choice: usize,
    lit: Lit,
    shown: Ease,
}
impl Resume {
    fn new(cx: &mut Cx, f: Value, at: f64) -> Resume {
        Resume { sid: cx.sid(), f, at, choice: 0, lit: Lit::default(), shown: Ease::at(0.0) }
    }
}
impl Screen for Resume {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn overlay(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        self.shown.set(1.0);
        let a = self.shown.step01(cx, 12.0);
        cx.g.fill(rect(0.0, 0.0, 1920.0, 1080.0), ui::deep().alpha(0.9 * a));
        cx.g.push_alpha(a);
        let r = rect(500.0, 330.0 + 20.0 * (1.0 - a), 920.0, 420.0);
        ui::panel(cx, r);
        let title = if crate::util::has(&self.f, "season") { episode_line(&self.f) } else { file_title(cx, &self.f) };
        cx.tx.draw_fit(&mut cx.g, display(46.0, 700), &title, r.x + 56.0, r.y + 52.0, r.w - 112.0, ui::paper());
        self.lit.focus(self.choice as u64 + 1);
        self.lit.step(cx);
        let labels = [t!("Resume from {0}", logic::fmt_time(self.at)), String::from(t!("Start over"))];
        let f = body(32.0, 700);
        for (n, l) in labels.iter().enumerate() {
            let b = rect(r.x + 56.0, r.y + 150.0 + n as f32 * 112.0, r.w - 112.0, 84.0);
            let lit = self.lit.get(n as u64 + 1);
            cx.spot(b, 1, n);
            ui::pill(cx, b, l, f, ui::Pill::Plain, lit);
        }
        cx.g.pop_alpha();
    }
    fn tap(&mut self, _cx: &mut Cx, hit: Hit) -> Tap {
        if hit.zone == 0 {
            return Tap::Done;
        }
        self.choice = hit.n;
        Tap::Ok
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        match k.code {
            key::UP | key::LEFT => self.choice = 0,
            key::DOWN | key::RIGHT => self.choice = 1,
            key::ENTER => {
                let at = if self.choice == 0 { self.at } else { 0.0 };
                let f = self.f.clone();
                play(cx, &f, at, true);
            }
            _ => return false,
        }
        true
    }
}

// ---------- the player ----------
struct MenuItem {
    head: bool,
    /// Plain words, not a choice: the focus passes it by.
    note: bool,
    label: String,
    on: bool,
    act: MenuAct,
}
enum MenuAct {
    None,
    Subs(String, String),
    Audio(i32),
    /// Play now: a stream index of the downloading file (the server makes the stream with that track).
    PartAudio(i64),
    Autoplay(bool),
    /// Quality: another copy of this film (an index into Player::versions).
    Version(usize),
    /// Quality: the best picture follows as another version (the website's "Get a sharper copy").
    Sharper,
    /// How subtitles look (subs.rs): each press takes the next size or style, and the menu stays.
    SubSize,
    SubStyle,
    Sleep(Sleep),
}

/// Up next's countdown, per TV like the website's switch in the player cog (Off: the card waits for a press).
/// Same key and JSON as the JavaScript app.
pub const AUTOPLAY_KEY: &str = "lilin:tv-autoplay";
pub fn autoplay_on() -> bool {
    host::load(AUTOPLAY_KEY).map_or(true, |v| v.trim() != "false")
}

/// Still watching?: after as many episodes in a row on their own as the account says (Settings → Watching on the
/// website, 3 unless changed, 0 = never asked).
fn ask_after(cx: &Cx) -> u32 {
    let n = cx.state.me.get("settings").and_then(|v| i(v, "stillWatching")).unwrap_or(3);
    match n {
        0 => u32::MAX,
        2..=4 => n as u32,
        _ => 3,
    }
}
struct Asking {
    since: f64,
    choice: usize,
    /// Nobody answered: paused, and the server's offer to go back is asked for.
    paused: bool,
    chain: u32,
    shown: Ease,
    /// The sleep timer's question (it runs out in a minute) rather than Still watching?.
    sleep: bool,
}

/// What's over the video, for a pointer.
const ASK: u32 = 1;
const SKIP: u32 = 2;
const PICTURE: u32 = 3;
const NEXT: u32 = 4;
const PAUSE: u32 = 5;
const LINES: u32 = 6;
/// Settings: subtitles come along on a short skip back ('false': they don't), on this TV.
pub const ECHO_KEY: &str = "lilin:tv-echo";
pub fn echo_on() -> bool {
    host::load(ECHO_KEY).as_deref() != Some("false")
}
/// How many lines Last lines goes back.
const LINES_MOST: usize = 40;

pub struct Player {
    asking: Option<Asking>,
    /// Nobody answered and nobody has pressed anything since: saves say so.
    resting: bool,
    /// Where the video was, and when, at the last press (None: this episode started on its own).
    touch: Option<(f64, f64)>,
    /// Leaving for the spot they dozed off at: a last save here would bring this one's place back.
    unsaved: bool,
    strip: Option<super::strip::Strip>,
    previews: super::previews::Previews,
    /// The credits card: on, put away with Up/Keep watching, the song (why, title, by) and how many asks are left.
    credits_on: bool,
    credits_dismissed: bool,
    song: Option<(String, String, String)>,
    song_tries: i32,
    /// The 4K switch: ticks since start, library reloads, and the version being opened.
    upgrade_ticks: u32,
    /// Play now: subtitles read from the still-downloading video grow as it arrives; checked every minute and
    /// loaded again while the server says they're growing (once more when they stop).
    /// Any video: a download's timing is checked on the server in the background (it can move every line by many
    /// seconds, or swap the file for one that fits); the TV kept showing the copy from before the fix for the whole
    /// film. While that check runs the state is asked every 10 s, and the file loaded again when it has changed.
    sub_url: String,
    /// The file's version (size + time) the server gave with the copy on screen.
    sub_stamp: String,
    /// The audio language to start on ('en'): the server's pick when a dub comes first, or the track chosen in
    /// the menu. Applied whenever the stream opens (a reopen starts on the file's default track again).
    want_audio: String,
    /// The file's audio tracks as the server read them (language, channels, title): not every TV tells channels itself.
    file_audio: Value,
    sub_watch: bool,
    sub_growing: bool,
    sub_ticks: u32,
    upgrade_looks: u32,
    upgrading: Option<Value>,
    /// The version being opened was picked in the Quality menu (its toast says so, not "finished downloading").
    picked: bool,
    /// The Quality menu: this film's copies (best first), and Get a sharper copy's state (job id, polls, what it said).
    versions: Vec<Value>,
    sharper_job: String,
    sharper_polls: u32,
    sharper_note: String,
    /// It found one: an episode moves to it too once it's here (films always do).
    sharper_coming: bool,
    sid: u32,
    f: Value,
    start_at: f64,
    time: f64,
    duration: f64,
    playing: bool,
    ended: bool,
    intro: Option<(f64, f64)>,
    /// The "Previously on…" recap: the same button says Skip recap while it plays (never skipped on its own).
    recap: Option<(f64, f64)>,
    intro_done: bool,
    credits_at: Option<f64>,
    dismissed: bool,
    auto_left: Option<f64>,
    auto_last: f64,
    cues: Vec<Cue>,
    forced: Vec<Cue>,
    sub_lang: String,
    sub_name: String,
    /// The languages saved beside this video, and the lines read quietly while the subtitles are off (how many times,
    /// and when last: the timing check may have moved them since).
    saved: Vec<String>,
    quiet: Vec<Cue>,
    quiet_asks: u32,
    quiet_at: f64,
    /// After a short skip back those lines show until here.
    echo: f64,
    /// Last lines is open, on this one.
    reading: Option<usize>,
    /// One episode straight after another: its number and name fill the screen while it opens.
    card: bool,
    last_save: f64,
    played: f64,
    play_tick: Option<f64>,
    closed: bool,
    busy: bool,
    osd_on: bool,
    osd: Ease,
    card_focus: usize,
    menu: Option<Vec<MenuItem>>,
    menu_i: usize,
    /// Which button's panel `menu` is, and the button with the focus (None: the timeline has it, as it does while
    /// nothing is on screen: OK pauses, Left and Right skip).
    menu_for: Btn,
    btn: Option<Btn>,
    /// The buttons this video has now, and where they were drawn (the panels open above them).
    buttons: Vec<Btn>,
    spots: Vec<crate::gfx::Rect>,
    stride: controls::Stride,
    seek_target: Option<f64>,
    /// Where the skipping began: marked on the timeline, and Back goes there as long as the bar is up.
    came_from: Option<f64>,
    /// Skipping: how far the film strip is in, how far apart its pictures are (s), and the places it has yet to glide.
    skim: Ease,
    hop: f64,
    slide: Ease,
    /// The pause screen's choice, and what this film or episode is about.
    pause_i: usize,
    about: String,
    asked_about: bool,
    /// The subtitle languages, as last heard (None: not asked yet), and whether someone has moved in the open menu.
    langs: Option<Vec<Value>>,
    menu_moved: bool,
    sheet: Ease,
    menu_lit: Lit,
    timers: [u32; 6],
    /// No connection: how many more times it looks for Lilin by itself (lost).
    lost_asks: u32,
    stream: String,
    buffering_since: f64,
    moved_at: f64,
    last_ms: f64,
    retries: u32,
    reopening: bool,
    pending_go: bool,
    open_at: f64,
    spinner: Option<String>,
    failed: bool,
    sig: String,
    next: Option<Value>,
    lit: Lit,
    line_lit: Ease,
    btn_lit: Lit,
    /// Someone moved between the Up next buttons: no countdown until the card closes.
    held: bool,
    /// The pause screen: when the video was paused (or a key pressed while paused); it shows 3 s later.
    rest_since: f64,
    logo: String,
    /// The title's big textless backdrop (title page), behind the credits card.
    backdrop: String,
    /// A scene during or after the credits (crate::stinger, from the title page): the pause screen and credits card say so.
    stinger: u8,
    asked_page: bool,
    /// The title page has answered (or there's none to ask): what's known of the logo is all there is.
    page_in: bool,
    /// The picture has moved: from here on a wait is a wait in the middle of something, not the video opening.
    seen: bool,
    /// The opening screen (`draw_opening`), and when it was first drawn.
    cover: Ease,
    cover_at: f64,
    /// It took over from Getting it ready: how far it still has to go from that page's layout (1..0), and how far along that was.
    cover_from: Ease,
    cover_fill: f32,
    // Android (ExoPlayer) rebuffers and retries by itself, so reopening only throws its buffer away. There the
    // original file plays until the line proves too slow for it (a slow first load, a long or repeated stall, or
    // the player's bandwidth estimate under the video's bitrate); then it moves once to the adaptive stream
    // (1080p/720p, which ExoPlayer switches between itself). Only 90 s with nothing moving reopens it.
    exo: bool,
    adaptive: bool,
    framed: bool,
    opened: f64,
    stall_times: Vec<f64>,
    /// The last `net` report from the Android app: (bandwidth, buffered ms, bitrate, when).
    net: Option<(f64, f64, f64, f64)>,
    /// A stream is being opened (until it plays from `open_at`): the player's clock says 0 then (Android starts every
    /// stream at 0 before the seek), so the time on screen, the resume point and a reopen keep `open_at` instead.
    /// (Leon 12-21: a stall reopened at 0:00, played to 1:36 and stalled again, round and round.)
    opening: bool,
    /// Play now: the last /api/part/status answer (download progress, done, the finished file's library id).
    part_status: Value,
    /// Play now: the finished file being looked for in the library (its id, or "" for the same mediaKey/episode),
    /// and whether the stream is in trouble (then a miss carries on with a fresh link).
    lib_wanted: Option<(String, bool)>,
    /// How it went, for House → Pulse (health.rs), and when it last jumped (the wait after that isn't a stall).
    health: crate::health::Health,
    jumped: f64,
}

impl Player {
    fn new(cx: &mut Cx, f: Value, at: f64) -> Player {
        let sid = cx.sid();
        let fid = String::from(s(&f, "id"));
        let variant = crate::platform::play_variant();
        // Play now (ready.rs): a stream of a video that's still downloading, already signed; subtitles (kept where
        // the finished file lands) but no intro marks until it's whole.
        let part = crate::util::b(&f, "part");
        let mut stream = String::new();
        if part {
            stream = alloc::format!("{}{}", cx.server, s(&f, "url"));
            cx.timer(1.0, sid, PART_T);
            // Asked without a language of their own too: an anime's English ones, and the lines for foreign speech and signs.
            cx.get(&alloc::format!("/api/subs/langs?kind=part&id={}", crate::util::enc(&fid)), sid, LANGS_PREF);
        } else {
            // `at`: after a day away the server says where the talking last paused before it ("soft").
            let from = if at > 0.0 { alloc::format!("&at={}", libm::floor(at)) } else { String::new() };
            cx.get(&alloc::format!("/api/play-link?kind=lib&id={}&variant={}{}", crate::util::enc(&fid), variant, from), sid, LINK);
            let base = alloc::format!("/api/media/lib/{}", crate::util::enc(&fid));
            cx.get(&alloc::format!("{}/intro", base), sid, INTRO);
            cx.get(&alloc::format!("{}/recap", base), sid, RECAP);
            cx.get(&alloc::format!("{}/credits", base), sid, CREDITS);
            cx.get(&alloc::format!("/api/subs/langs?kind=lib&id={}", crate::util::enc(&fid)), sid, LANGS_PREF);
        }
        // Skip filler (public/filler.js): a long anime's filler episodes are passed over; the card says how many.
        let skip_filler = cx.state.setting("skipFiller") == "skip";
        let (found, skipped) = logic::next_episode_skipping(&fid, &cx.state.library, &cx.state.shows, skip_filler);
        let mut next = found.cloned();
        if let Some(n) = next.as_mut().filter(|_| skipped > 0) {
            n["skipped"] = serde_json::json!(skipped);
        }
        // No next one here: the one after it on TMDB (play first fetches it; cold-start follow-ups have usually
        // started it already).
        if next.is_none() && crate::util::has(&f, "season") {
            let tm = show_tmdb(cx, &f);
            if tm > 0 {
                cx.get(&alloc::format!("/api/tv/{}/seasons", tm), sid, SEASONS_NEXT);
            }
        }
        if cx.sleep.due() {
            cx.sleep = Sleep::Off; // it ran out while nothing was playing
        }
        let logo = String::from(s(&f, "logo"));
        let filled = crate::util::f(&f, "filled").map(|v| v as f32);
        let health = crate::health::Health::new(crate::util::f(&f, "pressedAt"));
        let media = if part { String::new() } else { alloc::format!("/api/media/lib/{}", crate::util::enc(s(&f, "id"))) };
        let card = core::mem::take(&mut cx.next_card) && !part;
        let touch = cx.touch.take().unwrap_or(if cx.auto_chain == 0 { Some((at, host::time())) } else { None });
        let mut p = Player {
            asking: None,
            resting: false,
            touch,
            unsaved: false,
            strip: None,
            previews: super::previews::Previews::new(&media),
            health,
            jumped: -1.0e9,
            credits_on: false,
            credits_dismissed: false,
            song: None,
            song_tries: -1,
            upgrade_ticks: 0,
            sub_url: String::new(),
            sub_stamp: String::new(),
            want_audio: String::new(),
            file_audio: Value::Null,
            sub_watch: false,
            sub_growing: false,
            sub_ticks: 0,
            upgrade_looks: 0,
            upgrading: None,
            picked: false,
            versions: Vec::new(),
            sharper_job: String::new(),
            sharper_polls: 0,
            sharper_note: String::new(),
            sharper_coming: false,
            sid,
            f,
            start_at: at,
            time: at,
            duration: 0.0,
            playing: false,
            ended: false,
            intro: None,
            recap: None,
            intro_done: false,
            credits_at: None,
            dismissed: false,
            auto_left: None,
            auto_last: 0.0,
            cues: Vec::new(),
            forced: Vec::new(),
            sub_lang: String::new(),
            sub_name: String::new(),
            saved: Vec::new(),
            quiet: Vec::new(),
            quiet_asks: 0,
            quiet_at: 0.0,
            echo: 0.0,
            reading: None,
            card,
            last_save: 0.0,
            played: 0.0,
            play_tick: None,
            closed: false,
            busy: false,
            osd_on: false,
            osd: Ease::at(0.0),
            card_focus: 0,
            menu: None,
            menu_i: 0,
            menu_for: Btn::Subs,
            btn: None,
            buttons: Vec::new(),
            spots: Vec::new(),
            stride: Default::default(),
            seek_target: None,
            came_from: None,
            skim: Ease::default(),
            hop: 10.0,
            slide: Ease::default(),
            pause_i: 0,
            about: String::new(),
            asked_about: false,
            langs: None,
            menu_moved: false,
            sheet: Ease::default(),
            menu_lit: Lit::default(),
            timers: [0; 6],
            lost_asks: 0,
            stream,
            buffering_since: 0.0,
            moved_at: 0.0,
            last_ms: -1.0,
            retries: 0,
            reopening: false,
            pending_go: false,
            open_at: 0.0,
            spinner: Some(String::from(t!("Loading…"))),
            failed: false,
            sig: String::new(),
            next,
            lit: Lit::default(),
            line_lit: Ease::at(1.0),
            btn_lit: Lit::default(),
            held: false,
            rest_since: 0.0,
            logo,
            backdrop: String::new(),
            stinger: crate::stinger::NONE,
            asked_page: false,
            page_in: false,
            seen: false,
            cover: Ease::at(1.0),
            cover_at: 0.0,
            cover_from: Ease::at(if filled.is_some() { 1.0 } else { 0.0 }),
            cover_fill: filled.unwrap_or(0.0),
            exo: crate::platform::android(),
            adaptive: false,
            framed: false,
            opened: host::time(),
            stall_times: Vec::new(),
            net: None,
            opening: false,
            part_status: Value::Null,
            lib_wanted: None,
        };
        p.timers[0] = cx.timer(500.0, sid, TICK_T);
        p
    }
    fn now_time(&self) -> f64 {
        if self.opening {
            return self.time;
        }
        let ms = av::time_ms();
        if ms >= 0.0 {
            ms / 1000.0
        } else {
            self.time
        }
    }
    fn show_osd(&mut self, cx: &mut Cx, stay: bool) {
        if !self.osd_on || self.buttons.is_empty() {
            self.find_buttons(cx);
        }
        self.osd_on = true;
        cx.cancel(self.timers[1]);
        if !stay {
            // On the buttons there's something to read and choose.
            self.timers[1] = cx.timer(if self.btn.is_some() { 9000.0 } else { 4000.0 }, self.sid, OSD_T);
        }
        cx.redraw();
    }
    /// Which buttons this video has: only those with something to do.
    fn find_buttons(&mut self, cx: &mut Cx) {
        let episode = crate::util::has(&self.f, "season");
        let mut out = alloc::vec![Btn::Subs];
        let tracks = if self.part() {
            arr(&self.f, "tracks").len()
        } else {
            arr(&serde_json::from_str::<Value>(&av::audio()).unwrap_or(Value::Null), "tracks").len()
        };
        if tracks > 1 {
            out.push(Btn::Audio);
        }
        if episode {
            out.push(Btn::Episodes);
        }
        if self.next.is_some() {
            out.push(Btn::Next);
        }
        let mut quality = Vec::new();
        self.quality_items(cx, &mut quality);
        if !quality.is_empty() {
            out.push(Btn::Quality);
        }
        out.push(Btn::Sleep);
        out.push(Btn::Start);
        self.buttons = out;
        if self.btn.is_some_and(|b| !self.buttons.contains(&b)) {
            self.btn = Some(Btn::Subs);
        }
    }
    /// Down (or Menu): from the timeline to the buttons.
    fn to_buttons(&mut self, cx: &mut Cx) {
        self.find_buttons(cx);
        self.btn = Some(Btn::Subs);
        // The Up next card doesn't run away with the video while someone is choosing.
        if self.up_next_on() {
            self.held = true;
            self.stop_countdown(cx);
        }
        self.show_osd(cx, !self.playing);
        self.settle(cx);
    }
    fn press(&mut self, cx: &mut Cx, b: Btn) {
        match b {
            Btn::Subs | Btn::Audio | Btn::Quality | Btn::Sleep => {
                self.show_osd(cx, true);
                self.sheet.jump(0.0);
                self.open_menu(cx, b);
            }
            Btn::Episodes => {
                self.btn = None;
                self.open_strip(cx);
            }
            Btn::Next => self.go_next(cx, false),
            Btn::Start => {
                self.btn = None;
                self.dismissed = false;
                self.credits_dismissed = false;
                self.seek_to(cx, 0.0);
                if self.playing {
                    self.show_osd(cx, false);
                } else {
                    self.toggle(cx, Some(false));
                }
            }
            Btn::Play => self.toggle(cx, Some(false)),
            Btn::Lines => self.reading = Some(self.script().len().saturating_sub(1)),
            Btn::Leave => {}
        }
    }
    /// Opens the panel of button `b`. The languages are asked for each time (a new one may have come); what was heard
    /// last shows meanwhile.
    fn open_menu(&mut self, cx: &mut Cx, b: Btn) {
        if b == Btn::Subs {
            cx.get(&alloc::format!("/api/subs/langs?kind={}&id={}", self.media_kind(), crate::util::enc(s(&self.f, "id"))), self.sid, LANGS_MENU);
        }
        self.menu_moved = false;
        self.menu_lit = Lit::default();
        self.build_menu(cx, b);
    }
    /// What the sheet on the right has tabs for.
    fn tabs(&self) -> Vec<Btn> {
        self.buttons.iter().copied().filter(|b| matches!(b, Btn::Subs | Btn::Audio | Btn::Quality)).collect()
    }
    /// The open menu is the sheet (the sleep timer has a small panel over its icon).
    fn sheet_on(&self) -> bool {
        self.menu.is_some() && self.menu_for != Btn::Sleep
    }
    /// Left and Right in the sheet: the next value on a row of them, else the next tab.
    fn sheet_step(&mut self, cx: &mut Cx, ahead: bool) {
        let step = |n: usize, most: usize| if ahead { (n + 1).min(most) } else { n.saturating_sub(1) };
        match self.menu.as_ref().and_then(|m| m.get(self.menu_i)).map(|m| &m.act) {
            Some(MenuAct::SubSize) => cx.subs.pick(Some(step(cx.subs.size, 3)), None),
            Some(MenuAct::SubStyle) => cx.subs.pick(None, Some(step(cx.subs.style, 2))),
            _ => {
                let tabs = self.tabs();
                let at = tabs.iter().position(|b| *b == self.menu_for).unwrap_or(0);
                let to = step(at, tabs.len().saturating_sub(1));
                if to != at {
                    if self.btn.is_some() {
                        self.btn = Some(tabs[to]);
                    }
                    self.open_menu(cx, tabs[to]);
                }
            }
        }
    }
    /// What the pause screen offers: only what this video has.
    fn pause_items(&self) -> Vec<Btn> {
        let mut v = alloc::vec![Btn::Play];
        if self.has_script() {
            v.push(Btn::Lines);
        }
        v.extend([Btn::Episodes, Btn::Subs, Btn::Audio].into_iter().filter(|b| self.buttons.contains(b)));
        v.push(Btn::Start);
        v
    }
    /// What the episode is about (a film's comes with its title page), asked for at the first pause.
    fn ask_about(&mut self, cx: &mut Cx) {
        if self.asked_about {
            return;
        }
        self.asked_about = true;
        if let Some(se) = i(&self.f, "season") {
            let tmdb = show_tmdb(cx, &self.f);
            if tmdb > 0 {
                cx.get(&alloc::format!("/api/tv/{}/season/{}", tmdb, se), self.sid, ABOUT);
            }
        }
    }
    /// What has been said: the subtitles on screen, or the ones read quietly while they're off.
    fn heard(&self) -> &[Cue] {
        if self.sub_lang.is_empty() { &self.quiet } else { &self.cues }
    }
    /// The last lines before where the video stands (its clock is a hair behind what was just heard).
    fn script(&self) -> Vec<(f64, String)> {
        logic::spoken(self.heard(), self.time + 0.2, LINES_MOST)
    }
    fn has_script(&self) -> bool {
        !logic::spoken(self.heard(), self.time + 0.2, 1).is_empty()
    }
    /// Subtitles off: the lines saved beside the video are read anyway, without a word and without touching anyone's
    /// setting. Only ones already there; read again later on, since the timing check may have moved them.
    fn listen(&mut self, cx: &mut Cx) {
        if !self.sub_lang.is_empty() || self.quiet_asks >= 4 || (self.quiet_at > 0.0 && host::time() - self.quiet_at < 60_000.0) {
            return;
        }
        let audio: Value = serde_json::from_str(&av::audio()).unwrap_or(Value::Null);
        let current = i(&audio, "current").unwrap_or(-1);
        let tag = arr(&audio, "tracks").iter().find(|t| i(t, "index") == Some(current)).map(|t| logic::audio_code(s(t, "language"))).unwrap_or_default();
        let tag = if tag.is_empty() { self.want_audio.clone() } else { tag };
        let Some(lang) = logic::quiet_language(&self.saved, &tag, if crate::platform::swedish() { "sv" } else { "en" }) else { return };
        self.quiet_asks += 1;
        self.quiet_at = host::time();
        let body = serde_json::json!({ "kind": self.media_kind(), "id": s(&self.f, "id"), "lang": lang, "remember": false, "quiet": true });
        cx.post("/api/subs/fetch", body, self.sid, QUIET);
    }
    /// A short skip back from `from` to `to` brings the lines along until they're back there; any other jump ends that.
    fn echo_from(&mut self, from: f64, to: f64) {
        if !self.sub_lang.is_empty() || !echo_on() {
            self.echo = 0.0;
            return;
        }
        if let Some(end) = logic::echo_end(&self.quiet, from, to) {
            self.echo = self.echo.max(end);
        }
    }
    fn count_played(&mut self) {
        let t = host::time();
        if let Some(tick) = self.play_tick {
            self.played += (t - tick) / 1000.0;
        }
        self.play_tick = if self.playing { Some(t) } else { None };
    }
    fn save(&mut self, cx: &mut Cx, force: bool) {
        self.save_as(cx, force, false);
    }
    /// Near the end, or at the closing credits (the credits card / Up next): leaving there counts as watched.
    fn done(&self) -> bool {
        self.ended || self.duration - self.time < logic::DONE_SECONDS || logic::is_next_time(self.time, self.duration, self.credits_at, false)
    }
    /// What this is, for the server's own lists (watch time, Activity).
    fn about(&self) -> Value {
        let f = &self.f;
        let title = ["filmTitle", "canonicalTitle", "title"].into_iter().map(|k| s(f, k)).find(|x| !x.is_empty()).unwrap_or("");
        serde_json::json!({
            "titleKey": logic::title_key(f),
            "title": title,
            "season": f.get("season").cloned().unwrap_or(Value::Null),
            "episode": f.get("episode").cloned().unwrap_or(Value::Null),
        })
    }
    /// Activity's "stopped watching", with where. A finished one is said by its save; 90 % in is finished, as the server
    /// counts it (FINISHED_SHARE).
    fn say_left(&self, cx: &mut Cx) {
        if self.duration <= 0.0 || self.done() || (cx.auto_chain == 0 && self.time / self.duration >= 0.9) {
            return;
        }
        let exit = serde_json::json!({ "ref": logic::progress_ref(&self.f), "about": self.about(), "time": self.time, "duration": self.duration, "loaded": true });
        cx.post_quiet("/api/activity/exit", exit);
    }
    /// `closing`: the player closes with this save, so Activity takes them off "Watching now" and says where they left.
    fn save_as(&mut self, cx: &mut Cx, force: bool, closing: bool) {
        if self.duration <= 0.0 || self.unsaved {
            return;
        }
        let t = host::time();
        if !force && t - self.last_save < 15000.0 {
            return;
        }
        self.last_save = t;
        self.count_played();
        let done = self.done();
        let key = logic::progress_ref(&self.f);
        let wall = host::epoch_ms();
        if let Value::Object(m) = &mut cx.state.progress {
            if done {
                m.remove(&key);
            } else {
                m.insert(key.clone(), serde_json::json!({ "time": self.time, "duration": self.duration, "at": wall }));
            }
        }
        if done {
            let mut watched: Value = host::load(&watched_key(cx)).and_then(|w| serde_json::from_str(&w).ok()).unwrap_or(Value::Object(Default::default()));
            if let Value::Object(m) = &mut watched {
                m.insert(key.clone(), Value::from(wall));
            }
            host::save(&watched_key(cx), &serde_json::to_string(&watched).unwrap_or_default());
            // The show's page goes on from here at once (title.rs Go), before the server's list is read again.
            if let (Some(k), Some(se), Some(ep), Value::Object(m)) = (logic::title_key(&self.f), i(&self.f, "season"), i(&self.f, "episode"), &mut cx.state.finished) {
                m.insert(k, serde_json::json!({ "season": se, "episode": ep.max(i(&self.f, "episodeEnd").unwrap_or(0)), "at": wall }));
            }
        }
        let watched_secs = libm::round(self.played * 10.0) / 10.0;
        self.played = 0.0;
        let mut body = serde_json::json!({
            "ref": key,
            "time": if done { Value::Null } else { Value::from(self.time) },
            "duration": self.duration,
            "watched": watched_secs,
            // Up next started it and nobody has pressed a key since (asleep?): not marked finished on the server.
            "auto": cx.auto_chain > 0,
            "about": self.about(),
        });
        // Who's there (src/doze.js): the last press and how long ago, or that nobody answered.
        if self.resting {
            body["rest"] = Value::from("asked");
        } else if let Some((pos, at)) = self.touch.filter(|_| cx.auto_chain == 0) {
            body["touch"] = serde_json::json!({ "pos": pos, "ago": (t - at).max(0.0) / 1000.0 });
        }
        // Activity's "Watching now" (the website's nowFacts): paused, or gone. Without it a pause looked like a lost signal.
        if closing {
            body["closing"] = Value::from(true);
        } else if !self.playing {
            body["paused"] = Value::from(true);
        }
        cx.post_quiet("/api/me/progress", body);
    }
    /// The same video goes on in another copy: where the last press was goes along.
    fn swap(&mut self, cx: &mut Cx, item: &Value, at: f64) {
        self.close_as(cx, false); // they're still watching it
        cx.touch = Some(self.touch);
        play(cx, item, at, true);
    }
    fn seek_to(&mut self, cx: &mut Cx, sec: f64) {
        let hi = if self.duration > 0.0 { self.duration - 2.0 } else { sec };
        let sec = sec.min(hi).max(0.0);
        self.time = sec;
        if sec >= self.echo || self.echo - sec > logic::ECHO_BACK + 6.0 {
            self.echo = 0.0;
        }
        self.jumped = host::time();
        self.health.calm(self.jumped);
        av::seek(libm::floor(sec * 1000.0));
        cx.redraw();
    }
    fn nudge(&mut self, cx: &mut Cx, delta: f64) {
        self.btn = None;
        if self.duration <= 0.0 {
            return;
        }
        if self.seek_target.is_none() && !self.osd_on {
            self.came_from = None;
        }
        self.came_from.get_or_insert(self.time);
        let from = self.seek_target.unwrap_or(self.time);
        let to = (from + delta).clamp(0.0, self.duration - 2.0);
        self.seek_target = Some(to);
        // The strip glides one picture along. (Bigger steps spread its pictures further apart.)
        self.hop = libm::fabs(delta);
        if self.skim.to > 0.0 {
            self.slide.v = (self.slide.v + ((to - from) / self.hop) as f32).clamp(-1.6, 1.6);
        }
        self.previews.ask(cx, self.sid, PREVIEW);
        if delta < 0.0 {
            self.listen(cx); // the lines are here by the time it lands
        }
        self.show_osd(cx, true);
        cx.cancel(self.timers[2]);
        self.timers[2] = cx.timer(1000.0, self.sid, SEEK_T);
    }
    /// The end of the skipping: on to the spot it stopped at.
    fn land(&mut self, cx: &mut Cx) {
        cx.cancel(self.timers[2]);
        if let Some(t) = self.seek_target.take() {
            self.echo_from(self.came_from.unwrap_or(self.time), t);
            self.seek_to(cx, t);
            self.show_osd(cx, !self.playing);
            if !self.playing {
                self.rest(cx, true);
            }
        }
    }
    /// Where Back goes after a longer skip, while the bar still says so.
    fn way_back(&self) -> Option<f64> {
        self.came_from.filter(|t| self.osd_on && self.btn.is_none() && self.seek_target.is_none() && !self.ended && libm::fabs(self.time - t) >= 30.0)
    }
    fn toggle(&mut self, cx: &mut Cx, want_pause: Option<bool>) {
        let pause = want_pause.unwrap_or(self.playing);
        let ok = if pause { av::pause() } else { av::play() };
        if !ok {
            return;
        }
        self.playing = !pause;
        self.moved_at = host::time();
        self.count_played();
        if pause {
            self.health.calm(self.moved_at);
            self.pause_i = 0;
        }
        if pause || !self.ended {
            self.save(cx, true); // playing again too, so Activity doesn't go on saying "Paused"
        }
        self.show_osd(cx, pause);
        self.rest(cx, pause);
    }
    /// Starts (or stops) the wait for the pause screen.
    /// Someone is here, at this spot (doze.rs): a click did something.
    fn someone(&mut self, cx: &mut Cx) {
        self.resting = false;
        self.touch = Some((self.time, host::time()));
        self.settle(cx);
    }
    fn rest(&mut self, cx: &mut Cx, on: bool) {
        self.reading = None;
        if !on {
            self.rest_since = 0.0;
            return;
        }
        self.rest_since = host::time();
        cx.timer(self.rest_after() + 50.0, self.sid, REST_T);
        self.ask_page(cx);
        self.ask_about(cx);
        self.listen(cx);
    }
    /// The title page (logo, big textless backdrop): for the pause screen and the credits card, asked once.
    fn ask_page(&mut self, cx: &mut Cx) {
        if self.asked_page {
            return;
        }
        self.asked_page = true;
        let tv = crate::util::has(&self.f, "season");
        let id = if tv { show_tmdb(cx, &self.f) } else { crate::util::id(&self.f, "tmdbId").parse::<i64>().unwrap_or(0) };
        if id > 0 {
            cx.get(&alloc::format!("/api/title/{}/{}/page", if tv { "tv" } else { "movie" }, id), self.sid, PAGE);
        } else {
            self.page_in = true;
        }
    }
    /// How long a paused video keeps its controls before the pause screen: longer while someone is on the buttons.
    fn rest_after(&self) -> f64 {
        if self.btn.is_some() { 15_000.0 } else { 3000.0 }
    }
    fn resting(&self) -> bool {
        !self.playing && !self.ended && !self.closed && self.seek_target.is_none() && self.menu.is_none() && self.strip.is_none() && self.asking.is_none() && self.rest_since > 0.0 && host::time() - self.rest_since >= self.rest_after()
    }
    fn skip_intro(&mut self, cx: &mut Cx) {
        if let (true, Some((_, end))) = (self.recap_on(), self.recap) {
            self.seek_to(cx, end);
            return;
        }
        let Some((_, end)) = self.intro else { return };
        self.intro_done = true;
        self.seek_to(cx, end);
    }
    fn intro_on(&self) -> bool {
        !self.ended && logic::intro_showing(self.time, self.intro)
    }
    fn recap_on(&self) -> bool {
        !self.ended && logic::intro_showing(self.time, self.recap)
    }
    /// The skip button is up: during the recap or the opening titles.
    fn skip_on(&self) -> bool {
        self.recap_on() || self.intro_on()
    }
    fn up_next_on(&self) -> bool {
        self.next.is_some() && !self.dismissed && self.strip.is_none() && logic::is_next_time(self.time, self.duration, self.credits_at, self.ended)
    }
    /// The credits card (like the website's): from the closing credits until Up/Keep watching, the end or a menu.
    fn credits_rolling(&self) -> bool {
        let Some(at) = self.credits_at else { return false };
        !self.closed && !self.ended && !self.dismissed && !self.credits_dismissed && self.menu.is_none() && self.btn.is_none() && self.strip.is_none() && self.seek_target.is_none()
            && at > 0.0 && self.time >= at && logic::next_prompt_at(self.duration, self.credits_at).is_some()
            && !crate::stinger::put_away(self.stinger, self.next.is_some(), at, self.time)
    }
    fn sync_credits(&mut self, cx: &mut Cx) {
        let on = self.credits_rolling();
        if on == self.credits_on {
            return;
        }
        self.credits_on = on;
        if on {
            av::rect(CREDITS_RECT.0, CREDITS_RECT.1, CREDITS_RECT.2, CREDITS_RECT.3);
            self.osd_on = false;
            self.ask_page(cx);
            if self.song_tries < 0 {
                self.song_tries = 3;
                self.ask_song(cx);
            }
        } else {
            av::rect(0.0, 0.0, 1920.0, 1080.0);
        }
        cx.redraw();
    }
    fn ask_song(&mut self, cx: &mut Cx) {
        let tv = crate::util::has(&self.f, "season");
        let id = if tv { show_tmdb(cx, &self.f) } else { crate::util::id(&self.f, "tmdbId").parse::<i64>().unwrap_or(0) };
        if id > 0 {
            cx.get(&alloc::format!("/api/title/{}/{}/song", if tv { "tv" } else { "movie" }, id), self.sid, SONG);
        }
    }
    /// A first watch starts on a quick 1080p copy and the 4K one downloads as another version (like the website):
    /// once it's in the library, playback moves to it at the same spot, once per film, never to Dolby Vision without HDR.
    /// The link is asked for first (the TV may have to wait for a relabelled copy), so the picture stops only then.
    fn upgrade_key(&self) -> String {
        let k = s(&self.f, "versionKey");
        if !k.is_empty() {
            return String::from(k);
        }
        let t = crate::util::id(&self.f, "tmdbId");
        if !crate::util::has(&self.f, "season") && !t.is_empty() && t != "0" { alloc::format!("film:{}", t) } else { String::new() }
    }
    fn try_upgrade(&mut self, cx: &mut Cx) {
        let key = self.upgrade_key();
        let uhd = crate::platform::play_variant().split('&').next() == Some("browser-hevc");
        if key.is_empty() || self.strip.is_some() || self.asking.is_some() || !uhd || self.adaptive || (crate::util::has(&self.f, "season") && !self.sharper_coming) || !self.playing || self.ended || self.upgrading.is_some() || cx.upgraded.contains(&key) {
            return;
        }
        let Some(item) = cx.state.library.iter().find(|x| s(x, "versionKey") == key).cloned() else {
            self.upgrade_looks += 1;
            if self.upgrade_looks % 3 == 0 {
                cx.load_library(None);
            }
            return;
        };
        let here = upgrade_rank(s(&self.f, "versionQuality")).unwrap_or(2);
        let list: Vec<Value> = match item.get("versions").and_then(|v| v.as_array()) {
            Some(vs) if !vs.is_empty() => vs.clone(),
            _ => alloc::vec![item.clone()],
        };
        let lower = |v: &Value| crate::util::lower(&alloc::format!("{} {} {}", s(v, "file"), s(v, "name"), s(v, "versionLabel")));
        let pick = list.into_iter().find(|v| {
            let n = lower(v);
            let dv = ["dv", "dovi", "dolby vision", "dolbyvision"].iter().any(|w| crate::util::has_word(&n, w));
            let hdr = crate::util::has_word(&n, "hdr") || crate::util::has_word(&n, "hdr10");
            s(v, "mediaKey") != s(&self.f, "mediaKey") && s(v, "id") != s(&self.f, "id") && !crate::util::b(v, "converting")
                && upgrade_rank(s(v, "versionQuality")).is_some_and(|r| r > here) && !(dv && !hdr)
        });
        let Some(v) = pick else {
            // Asked for a sharper copy: look now and then whether it's here (every 2 minutes).
            if self.sharper_coming {
                self.upgrade_looks += 1;
                if self.upgrade_looks % 6 == 0 {
                    cx.load_library(None);
                }
            }
            return;
        };
        cx.upgraded.push(key);
        cx.get(&alloc::format!("/api/play-link?kind=lib&id={}&variant={}", crate::util::enc(s(&v, "id")), crate::platform::play_variant()), self.sid, UPGRADE_LINK);
        self.upgrading = Some(v);
    }
    /// Starts or stops the Up next countdown to match what's on screen; auto-skips intros when asked to.
    fn settle(&mut self, cx: &mut Cx) {
        self.sync_credits(cx);
        if self.intro_on() && !self.recap_on() && !self.intro_done && self.playing && cx.state.setting("skipIntro") == "auto" {
            self.skip_intro(cx);
        }
        let on = self.up_next_on();
        let due = on && !self.busy && !self.held && self.asking.is_none() && !self.resting && autoplay_on() && cx.sleep != Sleep::End;
        let counting = due && cx.auto_chain < ask_after(cx);
        if due && !counting && self.menu.is_none() {
            self.ask_still(cx);
        }
        if counting && self.auto_left.is_none() {
            self.auto_left = Some(logic::AUTOPLAY_SECONDS);
            self.auto_last = host::time();
            self.timers[3] = cx.timer(250.0, self.sid, AUTO_T);
        } else if !on {
            self.stop_countdown(cx);
        }
    }
    /// The next one waits behind a question; a minute without an answer pauses.
    fn ask_still(&mut self, cx: &mut Cx) {
        self.asking = Some(Asking { since: host::time(), choice: 0, paused: false, chain: cx.auto_chain, shown: Ease::at(0.0), sleep: false });
        cx.timer(ASK_SECONDS * 1000.0, self.sid, ASK_T);
        cx.redraw();
    }
    /// The sleep timer has run out: it asks for a minute, over the video, and stops if nobody is there.
    fn time_to_sleep(&mut self, cx: &mut Cx) {
        if !cx.sleep.due() || self.asking.is_some() || self.resting {
            return;
        }
        if !self.playing {
            cx.sleep = Sleep::Off; // paused: whoever starts it again is awake
            return;
        }
        self.menu = None;
        self.btn = None;
        self.strip = None;
        self.osd_on = false;
        self.stop_countdown(cx);
        self.asking = Some(Asking { since: host::time(), choice: 0, paused: false, chain: 0, shown: Ease::at(0.0), sleep: true });
        cx.timer(ASK_SECONDS * 1000.0, self.sid, ASK_T);
        cx.redraw();
    }
    fn unanswered(&mut self, cx: &mut Cx) {
        let Some(a) = self.asking.as_mut().filter(|a| !a.paused && host::time() - a.since > ASK_SECONDS * 1000.0 - 200.0) else { return };
        if a.sleep {
            // Asleep, as asked for: the place is saved as one nobody was awake for.
            cx.sleep = Sleep::Off;
            self.asking = None;
            self.resting = true;
            self.leave_player(cx);
            return;
        }
        a.paused = true;
        self.resting = true;
        if self.playing && av::pause() {
            self.playing = false;
            self.moved_at = host::time();
            self.count_played();
            self.health.calm(self.moved_at);
        }
        self.save(cx, true);
        cx.timer(1500.0, self.sid, DOZE); // once that save is in, the server knows where they dozed off
        cx.redraw();
    }
    /// The answers on the card, the first one with the focus.
    fn ask_choices(&self, cx: &Cx) -> Vec<(&'static str, u8)> {
        if self.asking.as_ref().is_some_and(|a| a.sleep) {
            return alloc::vec![(t!("30 more minutes"), 3), (t!("Stop now"), 4)];
        }
        let paused = self.asking.as_ref().is_some_and(|a| a.paused);
        if paused && super::doze::offer(cx, show_tmdb(cx, &self.f)).is_some() {
            return alloc::vec![(t!("Go back"), 2), (t!("Keep watching"), 0)];
        }
        alloc::vec![(t!("Keep watching"), 0), (t!("Stop for now"), 1)]
    }
    fn answer_still(&mut self, cx: &mut Cx, what: u8) {
        let sleep = self.asking.take().is_some_and(|a| a.sleep);
        self.resting = false;
        if sleep {
            if what == 4 || what == 1 {
                cx.sleep = Sleep::Off;
                self.leave_player(cx);
                return;
            }
            sleep::set(cx, Sleep::after(30));
            self.touch = Some((self.time, host::time()));
            // It ended behind the question, with nothing after it.
            if self.ended && self.next.is_none() {
                self.leave_player(cx);
            }
            return;
        }
        let tmdb = show_tmdb(cx, &self.f);
        match what {
            // Someone is here and says they watched: the episodes that played on their own count.
            0 => {
                if tmdb > 0 {
                    cx.post_quiet("/api/me/doze", serde_json::json!({ "key": super::doze::show_key(tmdb), "answer": "keep" }));
                    if let Some(m) = cx.state.doze.as_object_mut() {
                        m.remove(&super::doze::show_key(tmdb));
                    }
                }
                self.play_next(cx);
            }
            2 => {
                if let Some(o) = super::doze::offer(cx, tmdb).cloned() {
                    self.unsaved = true;
                    self.close(cx);
                    let d = super::doze::Dozed::going_back(cx, tmdb, o);
                    cx.nav.push(Nav::Replace(Box::new(d)));
                }
            }
            _ => {
                // Nobody has said they watched these: this save must not count as a press here either.
                self.resting = true;
                self.leave_player(cx);
            }
        }
    }
    /// Up: the show's episodes over the picture.
    fn open_strip(&mut self, cx: &mut Cx) {
        let (Some(se), Some(ep)) = (i(&self.f, "season"), i(&self.f, "episode")) else {
            self.show_osd(cx, false);
            return;
        };
        let tmdb = show_tmdb(cx, &self.f);
        self.strip = super::strip::Strip::new(cx, self.sid, tmdb, s(&self.f, "show"), (se, ep));
        match self.strip {
            Some(_) => self.osd_on = false,
            None => self.show_osd(cx, false),
        }
    }
    /// Another episode, picked in the strip: yours at once (from where it was left), any other gets ready first.
    fn play_picked(&mut self, cx: &mut Cx, se: i64, ep: i64, still: String) {
        self.strip = None;
        self.close(cx);
        let show = String::from(s(&self.f, "show"));
        let tmdb = show_tmdb(cx, &self.f);
        let same = |x: &&Value| f(x, "season").map(|n| n as i64) == Some(se) && f(x, "episode").map(|n| n as i64) == Some(ep) && !crate::util::b(x, "converting")
            && ((!show.is_empty() && s(x, "show") == show) || (tmdb > 0 && show_tmdb(cx, x) == tmdb));
        if let Some(x) = cx.state.library.iter().find(same).cloned() {
            let p = cx.state.progress.get(logic::progress_ref(&x)).cloned();
            let at = if logic::resumable(p.as_ref()) { f(p.as_ref().unwrap(), "time").unwrap_or(0.0) } else { 0.0 };
            play(cx, &x, at, true);
            return;
        }
        let sub = t!("S{0} E{1}", logic::pad2(se), logic::pad2(ep));
        let title = file_title(cx, &self.f);
        super::ready::replace_with(cx, super::ready::Target { tv: true, tmdb, season: se, episode: ep, title, sub, art: still, allow_cam: false });
    }
    fn stop_countdown(&mut self, cx: &mut Cx) {
        cx.cancel(self.timers[3]);
        self.auto_left = None;
    }
    fn close(&mut self, cx: &mut Cx) {
        self.close_as(cx, true);
    }
    /// `gone`: they left this video; false when the same one goes on in another copy.
    fn close_as(&mut self, cx: &mut Cx, gone: bool) {
        if self.closed {
            return;
        }
        if gone {
            self.say_left(cx);
        }
        self.save_as(cx, true, gone);
        self.closed = true;
        self.health.send(cx, &self.f, self.adaptive, true);
        for t in self.timers {
            cx.cancel(t);
        }
        self.auto_left = None;
        av::close();
    }
    fn leave_player(&mut self, cx: &mut Cx) {
        self.close(cx);
        cx.back();
    }
    fn play_next(&mut self, cx: &mut Cx) {
        self.go_next(cx, true);
    }
    /// `watched`: this one counts as watched (Up next). The Next episode button leaves it where it was.
    fn go_next(&mut self, cx: &mut Cx, watched: bool) {
        let Some(next) = self.next.clone() else { return };
        if self.busy {
            return;
        }
        self.busy = true;
        self.ended |= watched;
        self.close(cx);
        cx.next_card = !crate::util::b(&next, "fetch");
        if crate::util::b(&next, "fetch") {
            let tmdb = show_tmdb(cx, &self.f);
            let sub = logic::episode_label(&next);
            let x = super::ready::Target { tv: true, tmdb, season: f(&next, "season").unwrap_or(1.0) as i64, episode: f(&next, "episode").unwrap_or(1.0) as i64,
                title: file_title(cx, &self.f), sub, art: String::from(s(&next, "still")), allow_cam: false };
            super::ready::replace_with(cx, x);
            return;
        }
        let p = cx.state.progress.get(logic::progress_ref(&next)).cloned();
        let at = if logic::resumable(p.as_ref()) { f(p.as_ref().unwrap(), "time").unwrap_or(0.0) } else { 0.0 };
        play(cx, &next, at, true);
    }
    /// One line for the server's log: what happened, where in the video, on what, and how the line and buffer were.
    fn report(&mut self, cx: &mut Cx, what: &str, msg: &str) {
        let kind = if self.part() { "Play now" } else { "library" };
        let net = self.net.map(|(bw, buf, br, _)| alloc::format!(", line {:.1} Mbit/s, video {:.1}, buffered {:.0} s", bw / 1e6, br / 1e6, buf / 1000.0)).unwrap_or_default();
        let line = alloc::format!("{} at {} ({}{}, try {}{}): {}", what, logic::fmt_time(self.time), kind, if self.adaptive { ", adaptive" } else { "" }, self.retries, net, msg);
        self.health.log(cx, &line);
    }
    fn fail(&mut self, cx: &mut Cx, msg: &str) {
        self.failed = true;
        self.health.gave_up(host::time());
        self.report(cx, "gave up", msg);
        self.health.send(cx, &self.f, self.adaptive, false);
        self.opening = false;
        self.reopening = false;
        self.spinner = Some(fail_words(msg));
        cx.redraw();
    }
    /// Lilin doesn't answer at all (asked three times): said right away, with OK to try again, instead of minutes of
    /// "Reconnecting…". Meanwhile the app looks for the way back itself, for ten minutes.
    fn lost(&mut self, cx: &mut Cx) {
        self.fail(cx, "no connection");
        self.spinner = Some(String::from(t!("Can’t reach Lilin. Check this TV’s internet connection.")));
        self.lost_asks = 60;
        self.look_again(cx);
    }
    fn look_again(&mut self, cx: &mut Cx) {
        if self.failed && self.lost_asks > 0 {
            self.lost_asks -= 1;
            cx.cancel(self.timers[5]);
            self.timers[5] = cx.timer(10_000.0, self.sid, LOST_T);
        }
    }
    /// OK on the error: the same spot again, on a fresh link.
    fn retry(&mut self, cx: &mut Cx) {
        self.lost_asks = 0;
        cx.cancel(self.timers[5]);
        self.failed = false;
        self.health.again();
        self.health.broke(host::time());
        self.retries = 0;
        self.stall_times.clear();
        self.spinner = Some(String::from(t!("Loading…")));
        av::close();
        self.open_at = self.time;
        self.reopening = true;
        self.fresh_link(cx);
        cx.redraw();
    }
    fn open_stream(&mut self, cx: &mut Cx, at: f64) {
        self.moved_at = host::time();
        self.opened = self.moved_at;
        self.framed = false;
        self.buffering_since = 0.0;
        self.open_at = at;
        self.time = at;
        self.opening = true;
        if !av::open(&self.stream) {
            self.fail(cx, "");
        }
    }
    fn go(&mut self, cx: &mut Cx) {
        self.opening = false;
        if av::play() {
            self.playing = true;
            self.play_tick = Some(host::time());
            self.spinner = None;
            self.show_osd(cx, false);
        } else {
            self.fail(cx, "");
        }
    }
    fn playing_at(&self) -> f64 {
        // Still opening (or about to): the spot it is opening at, not the new stream's 0.
        if self.opening || self.reopening {
            return self.open_at;
        }
        let mut at = self.time;
        let ms = av::time_ms();
        if ms >= 0.0 {
            let live = ms / 1000.0;
            if live > 5.0 || at <= 5.0 {
                at = live;
            }
        }
        at
    }
    /// Android: once, from the file to the adaptive stream at the same spot.
    fn go_adaptive(&mut self, cx: &mut Cx) -> bool {
        let part = crate::util::b(&self.f, "part");
        if self.adaptive || self.reopening || self.closed || (part && s(&self.f, "adaptiveUrl").is_empty()) {
            return false;
        }
        let at = self.playing_at();
        self.report(cx, "moved to the adaptive stream", "");
        self.health.broke(host::time());
        self.adaptive = true;
        self.reopening = true;
        self.opening = false;
        self.time = at;
        self.save(cx, true);
        self.spinner = Some(String::from(t!("Slow connection: switching to a stream that adapts to it…")));
        av::close();
        self.open_at = at;
        self.stall_times.clear();
        self.net = None;
        if part {
            // (Asks how the download is first, like a reopen: one that was removed isn't opened a second time.)
            self.stream = alloc::format!("{}{}", cx.server, s(&self.f, "adaptiveUrl"));
            self.retries = 0;
            self.fresh_link(cx);
        } else {
            let base = crate::platform::play_variant().split('&').next().unwrap_or("browser");
            let url = alloc::format!("/api/play-link?kind=lib&id={}&variant={}&quality=abr", crate::util::enc(s(&self.f, "id")), base);
            cx.get(&url, self.sid, ADAPT_LINK);
        }
        cx.redraw();
        true
    }
    /// AVPlay on older Tizen can sit in "Loading…" forever after a dropped connection: reopen where it stopped.
    fn reopen(&mut self, cx: &mut Cx) -> bool {
        if self.closed || self.reopening || self.stream.is_empty() || self.retries >= 5 {
            return false;
        }
        if self.exo && !self.adaptive && self.retries >= 1 && self.go_adaptive(cx) {
            return true; // the file failed twice: the adaptive stream instead
        }
        let at = self.playing_at();
        self.retries += 1;
        self.report(cx, "reopened", "");
        self.health.broke(host::time());
        self.reopening = true;
        self.opening = false;
        self.time = at;
        self.save(cx, true);
        self.spinner = Some(String::from(t!("Reconnecting…")));
        av::close();
        self.open_at = at;
        self.fresh_link(cx);
        cx.redraw();
        true
    }
    /// Reopening: a fresh link rather than the one that failed (a new signature is a new live stream on the server, so
    /// a stuck one isn't met again). Play now asks how the download is first: finished, it hands over to the file.
    fn fresh_link(&mut self, cx: &mut Cx) {
        let id = crate::util::enc(s(&self.f, "id"));
        if self.part() {
            cx.get(&alloc::format!("/api/part/status?id={}", id), self.sid, PART_CHECK);
            return;
        }
        let variant = crate::platform::play_variant();
        let url = if self.adaptive {
            alloc::format!("/api/play-link?kind=lib&id={}&variant={}&quality=abr", id, variant.split('&').next().unwrap_or("browser"))
        } else {
            alloc::format!("/api/play-link?kind=lib&id={}&variant={}", id, variant)
        };
        cx.get(&url, self.sid, FRESH_LINK);
    }
    /// The reopen itself, once the fresh link is in (or on the old one when the server didn't give one).
    fn reopen_now(&mut self, cx: &mut Cx) {
        self.reopening = false;
        let at = self.open_at;
        self.open_stream(cx, at);
    }
    fn part(&self) -> bool {
        crate::util::b(&self.f, "part")
    }
    /// Play now: a new signed link to the same download (another live stream on the server).
    fn part_fresh(&mut self, cx: &mut Cx) {
        let mut url = alloc::format!("/api/part/open?id={}", crate::util::enc(s(&self.f, "id")));
        if let Some(a) = i(&self.f, "audio").filter(|a| *a >= 0) {
            url.push_str(&alloc::format!("&audio={}", a));
        }
        cx.get(&url, self.sid, PART_FRESH);
    }
    /// Play now: the download is past the spot being played, so the picture waits for it (nothing to reopen).
    fn waiting_download(&self) -> bool {
        let st = &self.part_status;
        if !self.part() || st.is_null() || crate::util::b(st, "done") || crate::util::b(st, "assisted") {
            return false;
        }
        let dur = f(st, "duration").unwrap_or(self.duration);
        dur > 0.0 && self.time > f(st, "inOrder").unwrap_or(0.0) * dur + 5.0
    }
    /// Play now: the finished file in this person's library (by its library id, else the same file by mediaKey; in
    /// trouble also another copy of the same episode or film).
    fn finished_item(&self, cx: &Cx, lib_id: &str, trouble: bool) -> Option<Value> {
        let mk = s(&self.f, "mediaKey");
        let playable = |v: &Value| !crate::util::b(v, "converting") && !crate::util::b(v, "part") && !s(v, "id").is_empty();
        let same = |v: &Value| (!lib_id.is_empty() && crate::util::id(v, "id") == lib_id) || (!mk.is_empty() && s(v, "mediaKey") == mk);
        let tv = crate::util::has(&self.f, "season");
        let sibling = |v: &Value| {
            if tv {
                let show = show_tmdb(cx, v);
                show > 0 && show == show_tmdb(cx, &self.f) && f(v, "season") == f(&self.f, "season") && f(v, "episode") == f(&self.f, "episode")
            } else {
                let t = crate::util::id(&self.f, "tmdbId");
                !t.is_empty() && t != "0" && !crate::util::has(v, "season") && crate::util::id(v, "tmdbId") == t
            }
        };
        let mut all: Vec<&Value> = Vec::new();
        for x in &cx.state.library {
            all.push(x);
            if let Some(vs) = x.get("versions").and_then(|v| v.as_array()) {
                all.extend(vs.iter());
            }
        }
        if let Some(v) = all.iter().find(|v| playable(v) && same(v)) {
            return Some((*v).clone());
        }
        if trouble {
            return all.iter().find(|v| playable(v) && sibling(v)).map(|v| (*v).clone());
        }
        None
    }
    /// Play now: hands over to the finished file (looked for in the library, loaded again when it isn't there yet).
    fn find_finished(&mut self, cx: &mut Cx, lib_id: &str, trouble: bool) {
        if let Some(item) = self.finished_item(cx, lib_id, trouble) {
            self.hand_over(cx, item);
            return;
        }
        if let Some(w) = self.lib_wanted.as_mut() {
            w.1 |= trouble;
            return;
        }
        self.lib_wanted = Some((String::from(lib_id), trouble));
        cx.load_library(Some((self.sid, LIB_READY)));
    }
    /// The download finished while it played: the library file carries on from the same spot (subtitles, Skip intro and
    /// Up next come with it). Leon 12-21: the stream of a download that had finished and left stalled for good instead.
    fn hand_over(&mut self, cx: &mut Cx, item: Value) {
        let at = self.playing_at();
        self.time = at;
        self.swap(cx, &item, at);
        cx.toast(t!("The download finished: playing the full file now."));
    }
    fn watch_stall(&mut self, cx: &mut Cx) {
        if self.reopening || self.ended || self.seek_target.is_some() || self.failed {
            return;
        }
        let t = host::time();
        // Play now, past what has downloaded: reopening or a lighter stream can't help, the download has to catch up
        // (for up to 5 minutes; then it's treated as stuck after all).
        if self.buffering_since > 0.0 && t - self.buffering_since < 300_000.0 && self.waiting_download() {
            return;
        }
        // A stream that never got as far as playing (no picture, no error, no buffering report: Android's player only
        // reports buffering once the video is open): a minute of that is stuck too.
        if self.opening && t - self.opened > 60_000.0 {
            self.reopen(cx);
            return;
        }
        if self.exo {
            if !self.adaptive {
                // (Counted from the video's own link: before that there is nothing a lighter stream could be better than.)
                let slow_start = !self.framed && !self.stream.is_empty() && t - self.opened > 25000.0;
                let long_stall = self.framed && self.buffering_since > 0.0 && t - self.buffering_since > 6000.0;
                let slow_net = self.framed
                    && self.net.is_some_and(|(bw, buf, br, at)| t - at < 5000.0 && bw > 0.0 && br > 0.0 && bw < br * 1.2 && buf < 15000.0);
                if (slow_start || long_stall || self.stall_times.len() >= 2 || slow_net) && self.go_adaptive(cx) {
                    return;
                }
            }
            // ExoPlayer retries a failed piece by itself for about 25 s before it gives up; 45 s of nothing is stuck.
            if (self.buffering_since > 0.0 && t - self.buffering_since > 45000.0) || (self.playing && t - self.moved_at > 90000.0) {
                self.reopen(cx);
            }
            return;
        }
        if (self.buffering_since > 0.0 && t - self.buffering_since > 12000.0) || (self.playing && t - self.moved_at > 12000.0) {
            self.reopen(cx);
        }
    }
    /// A language picked in the menu becomes the account's subtitle language (the server keeps it when the
    /// subtitles are fetched; Off is saved here), so the next episode starts with it, or without after Off.
    fn remember_subs(&mut self, cx: &mut Cx, lang: &str) {
        // Off is also what someone who never picked has; this TV remembers which it was (see LANGS_PREF).
        let key = subs_off_key(cx);
        if lang.is_empty() {
            crate::host::save(&key, "1");
        } else {
            crate::host::forget(&key);
        }
        if cx.state.setting("subLang") == lang {
            return;
        }
        if let Some(settings) = cx.state.me.get_mut("settings").and_then(|v| v.as_object_mut()) {
            settings.insert(String::from("subLang"), Value::String(String::from(lang)));
        }
        if lang.is_empty() {
            cx.post_quiet("/api/subs/off", serde_json::json!({}));
        }
    }
    /// `remember`: it's this person's language from now on (the server keeps it), not only this video's.
    fn set_subs(&mut self, cx: &mut Cx, lang: &str, name: &str, remember: bool) {
        self.sub_lang = String::from(lang);
        self.sub_name = String::from(name);
        self.echo = 0.0;
        self.cues.clear();
        self.sub_url.clear();
        self.sub_stamp.clear();
        self.sub_watch = false;
        self.sub_growing = false;
        if lang.is_empty() {
            return;
        }
        let body = serde_json::json!({ "kind": self.media_kind(), "id": s(&self.f, "id"), "lang": lang, "remember": remember });
        cx.post("/api/subs/fetch", body, self.sid, SUB_FETCH);
    }
    /// The subtitles on screen: the chosen language, or with subtitles off the forced track's foreign-language lines.
    /// A short skip back shows the quiet ones for a moment.
    fn shown_cues(&self) -> &[Cue] {
        if !self.sub_lang.is_empty() {
            &self.cues
        } else if self.time < self.echo && !self.quiet.is_empty() {
            &self.quiet
        } else {
            &self.forced
        }
    }
    /// Starts on the wanted audio language when the file has it and isn't already playing it (a Russian
    /// voice-over first on an English film).
    fn apply_audio(&mut self) {
        if self.want_audio.is_empty() || crate::util::b(&self.f, "part") {
            return;
        }
        let audio: Value = serde_json::from_str(&av::audio()).unwrap_or(Value::Null);
        let current = i(&audio, "current").unwrap_or(-1);
        let tracks = arr(&audio, "tracks");
        if tracks.iter().any(|t| i(t, "index") == Some(current) && logic::audio_code(s(t, "language")) == self.want_audio) {
            return;
        }
        if let Some(idx) = tracks.iter().find(|t| logic::audio_code(s(t, "language")) == self.want_audio).and_then(|t| i(t, "index")) {
            av::select_audio(idx as i32);
        }
    }
    /// Play now videos (still downloading) are "part" to the subtitle endpoints.
    fn media_kind(&self) -> &'static str {
        if crate::util::b(&self.f, "part") { "part" } else { "lib" }
    }
    /// What the panel above button `b` offers.
    fn build_menu(&mut self, cx: &mut Cx, b: Btn) {
        let item = |label: String, on: bool, act: MenuAct| MenuItem { head: false, note: false, label, on, act };
        let head = |label: &str| MenuItem { head: true, note: false, label: String::from(label), on: false, act: MenuAct::None };
        let mut items = Vec::new();
        match b {
            Btn::Audio => self.audio_items(&mut items),
            Btn::Quality => self.quality_items(cx, &mut items),
            Btn::Sleep => {
                let episode = crate::util::has(&self.f, "season");
                items.push(head(t!("Stop playing")));
                items.push(item(String::from(t!("Never")), cx.sleep == Sleep::Off, MenuAct::Sleep(Sleep::Off)));
                items.push(item(String::from(if episode { t!("After this episode") } else { t!("After this film") }), cx.sleep == Sleep::End, MenuAct::Sleep(Sleep::End)));
                for m in sleep::MINUTES {
                    let on = matches!(cx.sleep, Sleep::At(_, x) if x == m);
                    items.push(item(t!("In {0} minutes", m.to_string()), on, MenuAct::Sleep(Sleep::At(0.0, m))));
                }
                if episode {
                    let auto = autoplay_on();
                    items.push(head(t!("Autoplay next episode")));
                    items.push(item(String::from(t!("On")), auto, MenuAct::Autoplay(true)));
                    items.push(item(String::from(t!("Off")), !auto, MenuAct::Autoplay(false)));
                }
            }
            _ => {
                items.push(item(String::from(t!("Off")), self.sub_lang.is_empty(), MenuAct::Subs(String::new(), String::new())));
                let langs = self.langs.clone();
                for l in langs.iter().flatten().filter(|l| !s(l, "code").is_empty()) {
                    let code = String::from(s(l, "code"));
                    let name = String::from(if s(l, "name").is_empty() { s(l, "code") } else { s(l, "name") });
                    items.push(item(name.clone(), self.sub_lang == code, MenuAct::Subs(code, name)));
                }
                if items.len() == 1 {
                    let words = if langs.is_some() { t!("None found for this one yet") } else { t!("Loading…") };
                    items.push(MenuItem { head: false, note: true, label: String::from(words), on: false, act: MenuAct::None });
                }
                items.push(item(String::from(t!("Size")), false, MenuAct::SubSize));
                items.push(item(String::from(t!("Style")), false, MenuAct::SubStyle));
            }
        }
        // Quality with one copy: straight to the button that looks for a sharper one.
        let look = if self.versions.len() == 1 && b == Btn::Quality { items.iter().position(|m| matches!(m.act, MenuAct::Sharper)) } else { None };
        self.menu_i = look.or_else(|| items.iter().position(|m| m.on && !m.head)).or_else(|| items.iter().position(|m| !m.head && !m.note)).unwrap_or(0);
        self.menu_for = b;
        self.menu = Some(items);
    }
    fn audio_items(&self, items: &mut Vec<MenuItem>) {
        // Play now streams carry one track, made on the server: its menu lists the file's tracks instead.
        if self.part() {
            let current = i(&self.f, "audio").unwrap_or(-1);
            for (n, tr) in arr(&self.f, "tracks").iter().enumerate() {
                let idx = i(tr, "index").unwrap_or(-1);
                let lang = s(tr, "language");
                let name_lang = if lang.is_empty() { t!("Track {0}", (n + 1).to_string()) } else { language_name(lang) };
                let ch = channels_name(i(tr, "channels").unwrap_or(0));
                let label = crate::util::join(&[&name_lang, s(tr, "title"), &ch], " · ");
                items.push(MenuItem { head: false, note: false, label, on: idx == current, act: MenuAct::PartAudio(idx) });
            }
            return;
        }
        let audio: Value = serde_json::from_str(&av::audio()).unwrap_or(Value::Null);
        let current = i(&audio, "current").unwrap_or(-1);
        let tracks = arr(&audio, "tracks");
        // The server's list only when it is clearly the same one: as many tracks, in the same languages.
        let known: &[Value] = self.file_audio.as_array().map(|k| k.as_slice()).unwrap_or(&[]);
        let same = known.len() == tracks.len()
            && known.iter().zip(tracks).all(|(k, t)| {
                let (a, b) = (logic::audio_code(s(k, "language")), logic::audio_code(s(t, "language")));
                a.is_empty() || b.is_empty() || a == b
            });
        let mut labels: Vec<String> = Vec::new();
        for (n, tr) in tracks.iter().enumerate() {
            let more = if same { &known[n] } else { &Value::Null };
            let lang = if s(tr, "language").is_empty() { s(more, "language") } else { s(tr, "language") };
            let name_lang = if lang.is_empty() { t!("Track {0}", (n + 1).to_string()) } else { language_name(lang) };
            let ch = channels_name(i(tr, "channels").filter(|c| *c > 0).or_else(|| i(more, "channels")).unwrap_or(0));
            labels.push(crate::util::join(&[&name_lang, s(more, "title"), &ch, s(tr, "codec")], " · "));
        }
        for (n, tr) in tracks.iter().enumerate() {
            let idx = i(tr, "index").unwrap_or(0);
            // Still the same words twice: at least say which is which.
            let twin = labels.iter().filter(|l| **l == labels[n]).count() > 1;
            let label = if twin { crate::util::join(&[&labels[n], &t!("Track {0}", (n + 1).to_string())], " · ") } else { labels[n].clone() };
            items.push(MenuItem { head: false, note: false, label, on: idx == current, act: MenuAct::Audio(idx as i32) });
        }
    }
    /// Quality lists the copies of this film or episode (when there's more than one) and Get a sharper copy (below 4K).
    fn quality_items(&mut self, cx: &mut Cx, items: &mut Vec<MenuItem>) {
        self.versions.clear();
        let key = self.upgrade_key();
        if key.is_empty() || crate::util::b(&self.f, "part") {
            return;
        }
        if let Some(item) = cx.state.library.iter().find(|x| s(x, "versionKey") == key) {
            self.versions = match item.get("versions").and_then(|v| v.as_array()) {
                Some(vs) if !vs.is_empty() => vs.clone(),
                _ => alloc::vec![item.clone()],
            };
        }
        let rank = |v: &Value| if i(v, "sourceHeight").unwrap_or(0) >= 2000 { 4 } else { upgrade_rank(s(v, "versionQuality")).unwrap_or(2) };
        let best = self.versions.iter().map(rank).max().unwrap_or(2).max(rank(&self.f));
        // An episode's sharper copy comes without the dub and in 4K: not offered on a dubbed one, or on a TV that can't play it.
        let uhd = crate::platform::play_variant().split('&').next() == Some("browser-hevc");
        let no_more = !cx.state.can_download() || crate::util::b(&self.f, "versionDubbed")
            || crate::util::has(&self.f, "season") && (!uhd || crate::util::b(&self.f, "hasDub") || crate::util::b(&self.f, "dubGrafted"));
        // One copy and nothing to do about it. (One 4K copy: the panel says it doesn't get sharper than that.)
        if self.versions.len() < 2 && (no_more && best < 4 || best >= 4 && self.versions.is_empty()) {
            return;
        }
        // What's here, the one playing ticked: also when it's the only one, so the panel says what you're watching.
        {
            let here = String::from(s(&self.f, "mediaKey"));
            let id = String::from(s(&self.f, "id"));
            for (n, v) in self.versions.iter().enumerate() {
                let label = if s(v, "versionLabel").is_empty() { t!("Version {0}", (n + 1).to_string()) } else { String::from(s(v, "versionLabel")) };
                let on = self.versions.len() == 1 || (!here.is_empty() && s(v, "mediaKey") == here) || s(v, "id") == id;
                items.push(MenuItem { head: false, note: false, label, on, act: MenuAct::Version(n) });
            }
        }
        if best < 4 && !no_more {
            if self.sharper_note.is_empty() {
                // The button says what it looks for, the words under it what happens then.
                let label = if crate::util::has(&self.f, "season") && best < 2 { t!("Look for a 1080p copy") } else if uhd && best >= 2 { t!("Look for a 4K copy") } else { t!("Look for a sharper copy") };
                items.push(MenuItem { head: false, note: false, label: String::from(label), on: false, act: MenuAct::Sharper });
                let then = if uhd { t!("It downloads while you keep watching. Lilin switches to it when it’s ready.") } else { t!("It downloads while you keep watching.") };
                items.push(MenuItem { head: false, note: true, label: String::from(then), on: false, act: MenuAct::None });
            } else {
                items.push(MenuItem { head: false, note: true, label: self.sharper_note.clone(), on: false, act: MenuAct::None });
            }
        } else if best >= 4 && self.versions.len() == 1 {
            items.push(MenuItem { head: false, note: true, label: String::from(t!("It doesn’t get sharper than this.")), on: false, act: MenuAct::None });
        }
    }
    /// The Quality button says what's playing: "Quality · 4K".
    fn quality_label(&self) -> String {
        let q = match s(&self.f, "versionQuality") {
            "2160p" => "4K",
            _ if i(&self.f, "sourceHeight").unwrap_or(0) >= 2000 => "4K",
            q => q,
        };
        crate::util::join(&[t!("Quality"), q], " · ")
    }
    fn get_sharper(&mut self, cx: &mut Cx) {
        let episode = crate::util::has(&self.f, "season");
        let tmdb = if episode { show_tmdb(cx, &self.f) } else { crate::util::id(&self.f, "tmdbId").parse::<i64>().unwrap_or(0) };
        if tmdb <= 0 {
            cx.toast(if episode { t!("Lilin doesn’t know which show this is, so it can’t look for another copy.") } else { t!("Lilin doesn’t know which film this is, so it can’t look for another copy.") });
            return;
        }
        self.sharper_note = String::from(t!("Looking for a sharper copy…"));
        cx.toast(&self.sharper_note.clone());
        // An episode: just this one, as another version beside the copy that's here (server.js sharperEpisode).
        let body = if episode {
            serde_json::json!({ "type": "tv", "tmdbId": tmdb, "season": i(&self.f, "season"), "episodes": [i(&self.f, "episode")], "sharper": true, "screen": "uhd" })
        } else {
            serde_json::json!({ "type": "movie", "tmdbId": tmdb, "upgrade": true, "screen": "uhd" })
        };
        cx.post("/api/downloads/smart", body, self.sid, SHARPER);
    }
    fn menu_move(&mut self, d: isize) {
        let Some(items) = &self.menu else { return };
        let mut i = self.menu_i as isize;
        loop {
            i += d;
            if i < 0 || i as usize >= items.len() {
                return;
            }
            if !items[i as usize].head && !items[i as usize].note {
                break;
            }
        }
        self.menu_i = i as usize;
        self.menu_moved = true;
    }
    /// What's on screen, as text: a frame is drawn only when this changes.
    fn signature(&self) -> String {
        let t = self.seek_target.unwrap_or(self.time);
        let pos = if self.osd_on { logic::fmt_time(t) } else { String::new() };
        let sub = if self.shown_cues().is_empty() { String::new() } else { logic::cue_text(self.shown_cues(), self.time) };
        alloc::format!("{}|{}|{}|{}|{}|{:?}|{}|{}|{}", pos, sub, self.skip_on() as u8 + self.recap_on() as u8, self.up_next_on(), self.playing, self.auto_left.map(|x| libm::ceil(x) as i64), self.osd_on, self.credits_on, self.song.is_some() as u8 + 2 * self.stinger)
    }
}

impl Player {
    /// The menu's focus is on the subtitles' size or style: a sample line shows it when nobody is speaking.
    fn menu_on_look(&self) -> bool {
        self.menu.as_ref().and_then(|m| m.get(self.menu_i)).is_some_and(|m| matches!(m.act, MenuAct::SubSize | MenuAct::SubStyle))
    }
    /// The bar over the video: the title and the icons over the timeline. While someone skips, the film strip instead.
    fn draw_bar(&mut self, cx: &mut Cx, skipping: bool) {
        self.skim.set(if skipping { 1.0 } else { 0.0 });
        let sk = self.skim.step01(cx, 14.0);
        self.slide.set(0.0);
        let slide = self.slide.step01(cx, 13.0);
        let at = self.seek_target.unwrap_or(self.time);
        let from = self.came_from;
        controls::shade(cx, sk);
        // The timeline has the focus unless a button does.
        self.line_lit.set(if self.btn.is_some() || self.up_next_on() || (self.skip_on() && !skipping) { 0.0 } else { 1.0 });
        let lit = self.line_lit.step01(cx, 16.0);
        let mut marks: Vec<(f64, f64)> = self.recap.into_iter().chain(self.intro).collect();
        if let Some(c) = self.credits_at.filter(|c| *c > 0.0) {
            marks.push((c, self.duration));
        }
        let shown_from = if skipping { from } else { self.way_back() };
        controls::Bar { lit: lit + 0.6 * sk, from: shown_from, marks: &marks, ..controls::Bar::wide(at, self.duration) }.draw(cx);
        if sk < 1.0 {
            cx.g.push_alpha(1.0 - sk);
            let sel = self.btn.and_then(|b| self.buttons.iter().position(|x| *x == b));
            self.btn_lit.focus(sel.map_or(0, |n| controls::LIT + n as u64));
            self.btn_lit.step(cx);
            // Subtitles say which (the language, once one is on), and quality what's playing.
            let items: Vec<(Btn, String)> = self
                .buttons
                .iter()
                .map(|b| {
                    let name = match b {
                        Btn::Subs => crate::util::join(&[&b.label(cx), &self.sub_name], " · "),
                        Btn::Quality => self.quality_label(),
                        _ => b.label(cx),
                    };
                    (*b, name)
                })
                .collect();
            let room = controls::row_left(cx, &items, sel) - 48.0 - ui::EDGE;
            self.spots = controls::row(cx, &items, &self.btn_lit);
            let tf = display(40.0, 700);
            let title = file_title(cx, &self.f);
            let y = controls::TITLE_Y;
            if crate::util::has(&self.f, "season") {
                // Both have to be told apart when it's tight: the show's name gives way first, but never under half.
                let ef = body(34.0, 500);
                let ep = episode_line(&self.f);
                let most = (room - cx.tx.width(ef, &ep) - 22.0).max(room * 0.5);
                let w = cx.tx.draw_fit(&mut cx.g, tf, &title, ui::EDGE, y, most, ui::paper());
                cx.tx.draw_fit(&mut cx.g, ef, &ep, ui::EDGE + w + 22.0, y + (tf.line() - ef.line()) / 2.0 + 1.0, room - w - 22.0, ui::dust());
            } else {
                cx.tx.draw_fit(&mut cx.g, tf, &title, ui::EDGE, y, room, ui::paper());
            }
            let mid = match self.way_back() {
                Some(t) => t!("Back: return to {0}", logic::fmt_time(t)),
                None if !self.playing && !self.ended => String::from(t!("Paused")),
                None => String::new(),
            };
            controls::times(cx, at, self.duration, &mid);
            cx.g.pop_alpha();
        }
        if sk > 0.0 {
            cx.g.push_alpha(sk);
            self.previews.draw(cx, at, self.duration, self.hop, slide, 806.0);
            let f = display(60.0, 700);
            let now = logic::fmt_time(at);
            let w = cx.tx.width(f, &now);
            let y = 826.0;
            cx.tx.draw(&mut cx.g, f, &now, 960.0 - w / 2.0, y, ui::paper());
            if let Some(from) = from {
                let by = at - from;
                let more = alloc::format!("{}{}", if by < 0.0 { "−" } else { "+" }, logic::fmt_time(libm::fabs(by)));
                let mf = body(32.0, 500);
                cx.tx.draw(&mut cx.g, mf, &more, 960.0 + w / 2.0 + 22.0, y + (f.line() - mf.line()) / 2.0 + 4.0, ui::dust());
                let hint = t!("OK: play from here   ·   Back: return to {0}", logic::fmt_time(from));
                cx.tx.draw_center(&mut cx.g, body(27.0, 500), &hint, 960.0, controls::TIMES_Y, ui::dust().mix(ui::paper(), 0.4));
            }
            let f = body(27.0, 500);
            cx.tx.draw(&mut cx.g, f, &logic::fmt_time(0.0), ui::EDGE, controls::TIMES_Y, ui::dust());
            cx.tx.draw_right(&mut cx.g, f, &logic::fmt_time(self.duration), 1920.0 - ui::EDGE, controls::TIMES_Y, ui::dust());
            cx.g.pop_alpha();
        }
    }
    /// Subtitles, audio and quality, in one place on the right.
    fn draw_sheet(&mut self, cx: &mut Cx) {
        self.sheet.set(1.0);
        let a = self.sheet.step01(cx, 13.0);
        self.menu_lit.focus(controls::LIT + self.menu_i as u64);
        self.menu_lit.step(cx);
        let tabs = self.tabs();
        let names: Vec<String> = tabs.iter().map(|b| b.label(cx)).collect();
        let tab = tabs.iter().position(|b| *b == self.menu_for).unwrap_or(0);
        let rows: Vec<Row> = self
            .menu
            .iter()
            .flatten()
            .map(|m| match m.act {
                MenuAct::SubSize => Row::Pick(&m.label, crate::subs::sizes(), cx.subs.size),
                MenuAct::SubStyle => Row::Pick(&m.label, crate::subs::styles(), cx.subs.style),
                _ if m.note => Row::Note(&m.label),
                _ => Row::Choice(&m.label, m.on),
            })
            .collect();
        controls::sheet(cx, &names, tab, &rows, self.menu_i, &self.menu_lit, a);
    }
    /// Paused for a moment: what this is, how much is left, and what you can do, beside the picture it stopped at.
    fn draw_paused(&mut self, cx: &mut Cx) {
        let dark = |a: f32| hexa(0x0A0508, a);
        cx.g.hgrad(rect(0.0, 0.0, 1920.0, 1080.0), &[(0.0, dark(0.95)), (0.24, dark(0.92)), (0.46, dark(0.72)), (0.8, dark(0.12)), (1.0, dark(0.06))]);
        cx.g.vgrad(rect(0.0, 0.0, 1920.0, 220.0), &[(0.0, dark(0.55)), (1.0, dark(0.0))]);
        cx.tx.draw_right(&mut cx.g, display(42.0, 700), &super::live::clock(host::epoch_ms()), 1920.0 - ui::EDGE, 60.0, ui::paper());
        const WIDE: f32 = 740.0;
        let x = ui::EDGE;
        let mut y = 92.0;
        if self.reading.is_some() {
            return self.draw_lines(cx);
        }
        cx.tx.draw(&mut cx.g, body(27.0, 500), t!("Paused"), x, y, ui::dust());
        y += 50.0;
        let logo = self.logo.clone();
        match (!logo.is_empty()).then(|| ui::contain(cx, &logo, rect(x, y, 660.0, 150.0), 1.0)).flatten() {
            Some(b) => y += b.h + 24.0,
            None => {
                let f = display(72.0, 700);
                for l in cx.tx.wrap(f, &file_title(cx, &self.f), 820.0, 2) {
                    cx.tx.draw(&mut cx.g, f, &l, x - 2.0, y, ui::paper());
                    y += 74.0;
                }
                y += 14.0;
            }
        }
        if crate::util::has(&self.f, "season") {
            cx.tx.draw_fit(&mut cx.g, body(32.0, 700), &episode_line(&self.f), x, y, WIDE, ui::paper());
            y += 52.0;
        }
        if !self.about.is_empty() {
            let c = ui::dust().mix(ui::paper(), 0.35);
            y += cx.tx.para(&mut cx.g, body(26.0, 400), &self.about, x, y, WIDE, 3, 37.0, c) + 14.0;
        }
        // A scene during or after the credits: one quiet line.
        let note = crate::stinger::scene_note(self.stinger);
        if !note.is_empty() {
            cx.tx.draw_fit(&mut cx.g, body(26.0, 700), note, x, y, WIDE, ui::paper());
            y += 48.0;
        }
        if self.duration > 0.0 {
            y += 20.0;
            controls::Bar { x, y, w: WIDE, ..controls::Bar::wide(self.time, self.duration) }.draw(cx);
            let f = body(26.0, 500);
            cx.tx.draw(&mut cx.g, f, &logic::fmt_time(self.time), x, y + 24.0, ui::dust());
            cx.tx.draw_right(&mut cx.g, f, &controls::left_words(self.time, self.duration), x + WIDE, y + 24.0, ui::dust());
            y += 96.0;
        }
        let items = self.pause_items();
        self.pause_i = self.pause_i.min(items.len() - 1);
        self.lit.focus(controls::LIT + self.pause_i as u64);
        self.lit.step(cx);
        for (n, b) in items.iter().enumerate() {
            let more = match b {
                Btn::Subs if self.sub_name.is_empty() => String::from(t!("Off")),
                Btn::Subs => self.sub_name.clone(),
                Btn::Audio => {
                    let mut tracks = Vec::new();
                    self.audio_items(&mut tracks);
                    tracks.into_iter().find(|m| m.on).map(|m| m.label).unwrap_or_default()
                }
                _ => String::new(),
            };
            let r = rect(x, y, WIDE, 66.0);
            cx.spot(r, PAUSE, n);
            controls::choice(cx, r, Some(*b), &b.label(cx), &more, self.lit.get(controls::LIT + n as u64), false);
            y += 72.0;
        }
    }
    /// Last lines, in the pause screen's place: what was just said, as a script. OK plays from the lit one.
    fn draw_lines(&mut self, cx: &mut Cx) {
        const WIDE: f32 = 860.0;
        const TOP: f32 = 306.0;
        const ROW: f32 = 80.0;
        const STEP: f32 = 38.0;
        const HIGH: f32 = 640.0;
        let x = ui::EDGE;
        cx.tx.draw(&mut cx.g, body(27.0, 500), t!("Paused"), x, 92.0, ui::dust());
        cx.tx.draw(&mut cx.g, display(60.0, 700), t!("Last lines"), x - 2.0, 134.0, ui::paper());
        let mut name = file_title(cx, &self.f);
        if crate::util::has(&self.f, "season") {
            name = crate::util::join(&[&name, &episode_line(&self.f)], "  ");
        }
        cx.tx.draw_fit(&mut cx.g, body(28.0, 500), &name, x, 224.0, WIDE, ui::dust());
        let lines = self.script();
        let at = self.reading.unwrap_or(0).min(lines.len().saturating_sub(1));
        self.reading = Some(at);
        let (thin, bold, when) = (body(32.0, 500), body(32.0, 700), body(25.0, 500));
        let shown: Vec<Vec<String>> = lines.iter().map(|(_, w)| cx.tx.wrap(bold, w, WIDE - 126.0 - 30.0, 3)).collect();
        let high = |n: usize| ROW + STEP * (shown[n].len().max(1) - 1) as f32;
        // As many as fit, the lit one among them: from the end while it's there, else moved up with it.
        let (mut first, mut last, mut sum) = (lines.len(), lines.len(), 0.0);
        while first > 0 && sum + high(first - 1) <= HIGH && last - first < 6 {
            first -= 1;
            sum += high(first);
        }
        while first > at {
            first -= 1;
            sum += high(first);
            while sum > HIGH || last - first > 6 {
                last -= 1;
                sum -= high(last);
            }
        }
        self.lit.focus(controls::LIT + at as u64);
        self.lit.step(cx);
        let mut y = TOP;
        for n in first..last {
            let r = rect(x, y, WIDE, high(n) - 6.0);
            cx.spot(r, LINES, n);
            let lit = self.lit.get(controls::LIT + n as u64);
            if lit > 0.0 {
                cx.g.cut(r, 14.0, ui::paper().alpha(lit));
            }
            let c = ui::paper().mix(ui::deep(), lit);
            cx.tx.draw(&mut cx.g, when, &logic::fmt_time(lines[n].0), x + 26.0, y + (r.h - when.line()) / 2.0, ui::dust().mix(ui::deep(), lit * 0.7));
            let f = if n == at { bold } else { thin };
            let top = y + (r.h - STEP * shown[n].len() as f32) / 2.0 + (STEP - f.line()) / 2.0;
            for (k, l) in shown[n].iter().enumerate() {
                cx.tx.draw(&mut cx.g, f, l, x + 136.0, top + k as f32 * STEP, c);
            }
            y += high(n);
        }
        cx.tx.draw(&mut cx.g, body(28.0, 500), t!("OK: play from this line  ·  Back: menu"), x, 984.0, ui::dust());
    }
    /// One episode straight after another (`draw_opening` for those): black, its number and its name as large as they go,
    /// and the same line with the light running along it. With spoilers hidden the season stands where the name would.
    fn draw_card(&mut self, cx: &mut Cx) {
        cx.g.fill(rect(0.0, 0.0, 1920.0, 1080.0), hexa(0x000000, 1.0));
        let x = ui::EDGE;
        let show = file_title(cx, &self.f);
        cx.tx.draw_fit(&mut cx.g, display(40.0, 600), &show, x, 82.0, 1200.0, ui::paper());
        let num = i(&self.f, "episode").unwrap_or(0).to_string();
        const NARROW: f32 = 0.8;
        let mut nf = display(500.0, 800);
        if num.len() > 3 {
            nf = display(340.0, 800);
        }
        let w = cx.tx.width(nf, &num) * NARROW;
        cx.tx.draw_narrow(&mut cx.g, nf, &num, 1920.0 - ui::EDGE + 6.0 - w, 236.0 - nf.line() / 2.0, NARROW, ui::paper());
        let name = String::from(s(&self.f, "episodeName"));
        let name = if crate::shield::on() || logic::numbered(&name) {
            t!("Season {0}", i(&self.f, "season").unwrap_or(1).to_string())
        } else {
            name
        };
        // As large as it fits: two lines, then smaller with three. (One line can't be wider than the page the letters are on.)
        const SLIM: f32 = 0.74;
        let mut words = Vec::new();
        let mut nf = display(236.0, 800);
        for (size, most) in [(236.0, 2), (176.0, 2), (150.0, 3), (112.0, 3)] {
            nf = display(size, 800);
            words = cx.tx.wrap(nf, &name, 1880.0, most);
            if !words.iter().any(|l| l.ends_with('…')) {
                break;
            }
        }
        let step = nf.size * 0.86;
        let foot = 872.0;
        for (n, l) in words.iter().enumerate() {
            let line = foot - step * (words.len() - n) as f32;
            cx.tx.draw_narrow(&mut cx.g, nf, l, x - 6.0, line + (step - nf.line()) / 2.0, SLIM, ui::paper());
        }
        if !self.failed {
            let (w, _) = ui::waiting(cx);
            cx.g.push_alpha(w);
            ui::ghost_wave(cx, 0.0, 1920.0, 960.0, 10.0);
            if let Some(l) = self.spinner.as_deref().filter(|l| *l != t!("Loading…")).map(String::from) {
                cx.tx.draw_fit(&mut cx.g, body(28.0, 400), &l, x, 994.0, 1700.0, ui::dust());
            }
            cx.g.pop_alpha();
        }
    }
    /// While the video opens: what you're about to watch, over its own backdrop, and the light running along the wave.
    /// It melts into the picture as that starts.
    fn draw_opening(&mut self, cx: &mut Cx) {
        let on = !self.seen && self.spinner.is_some();
        self.cover.set(if on { 1.0 } else { 0.0 });
        let a = self.cover.step01(cx, 7.0);
        if a <= 0.0 {
            return;
        }
        if self.cover_at == 0.0 {
            self.cover_at = cx.now;
        }
        self.ask_page(cx);
        if self.card {
            cx.g.push_alpha(a);
            self.draw_card(cx);
            cx.g.pop_alpha();
            return;
        }
        let age = cx.now - self.cover_at;
        let full = rect(0.0, 0.0, 1920.0, 1080.0);
        cx.g.push_alpha(a);
        cx.g.fill(full, ui::deep());
        let back = if !self.backdrop.is_empty() {
            self.backdrop.clone()
        } else {
            String::from(cx.state.show(s(&self.f, "show")).map(|x| s(x, "backdrop")).unwrap_or(""))
        };
        let still = String::from(s(&self.f, "still"));
        if self.cover_fill > 0.0 && !still.is_empty() {
            // The picture Getting it ready had, as it had it.
            super::title::page_backdrop(cx, &still, 0.45);
        } else if !back.is_empty() {
            // The size the page before this one already has in memory: a TV about to play a film has better things to load.
            ui::backdrop_shaded(cx, &ui::tmdb_size(&back, "w780"), full, 0.6, full, &[(0.0, 0.72), (0.5, 0.3), (1.0, 0.1)], &[(0.0, 0.1), (0.45, 0.1), (0.86, 1.0), (1.0, 1.0)]);
        }
        // The words go first: the player's own title comes up in the same corner.
        cx.g.push_alpha(ui::smooth(0.6, 1.0, a));
        self.cover_from.set(0.0);
        let was = self.cover_from.step01(cx, 5.0);
        let line = 920.0 + (super::ready::LINE_Y - 920.0) * was;
        let x = ui::EDGE;
        // The name waits a moment for the logo, so it isn't first the one and then the other.
        let logo = self.logo.clone();
        let logo_in = !logo.is_empty() && cx.picture(&logo).is_some();
        let none = self.page_in && (logo.is_empty() || cx.im.failed(&logo));
        if logo_in || none || age > 2500.0 {
            let name = file_title(cx, &self.f);
            let episode = crate::util::has(&self.f, "season");
            let foot = line - if episode { 108.0 } else { 54.0 };
            let h = match cx.picture(&logo) {
                Some(p) if p.w > 0.0 && p.h > 0.0 => p.h * (820.0 / p.w).min(210.0 / p.h),
                _ => cx.tx.wrap(display(76.0, 700), &name, 1000.0, 2).len() as f32 * 76.0 * 1.02,
            };
            super::title::heading(cx, if logo_in { &logo } else { "" }, &name, x, foot - h, 76.0, 1000.0);
            if episode {
                cx.tx.draw_fit(&mut cx.g, body(32.0, 700), &episode_line(&self.f), x, foot + 20.0, 1400.0, ui::paper());
            }
        }
        if !self.failed {
            let (w, _) = ui::waiting(cx);
            if was > 0.0 {
                cx.g.push_alpha(was);
                ui::fill_wave(cx, line, 12.0, self.cover_fill, false);
                cx.g.pop_alpha();
            }
            cx.g.push_alpha(w * (1.0 - was));
            ui::ghost_wave(cx, 0.0, 1920.0, line, 12.0);
            let from = self.start_at.max(self.open_at);
            let words = match self.spinner.as_deref() {
                Some(l) if l != t!("Loading…") => String::from(l),
                _ if from > 30.0 => t!("Picking up at {0}…", logic::fmt_time(from)),
                _ => String::from(t!("Loading…")),
            };
            cx.tx.draw_fit(&mut cx.g, body(28.0, 400), &words, x, line + 38.0, 1700.0, ui::dust());
            cx.g.pop_alpha();
        }
        cx.g.pop_alpha();
        cx.g.pop_alpha();
    }
    fn draw_asking(&mut self, cx: &mut Cx) {
        let choices = self.ask_choices(cx);
        let words = if self.asking.as_ref().is_some_and(|a| a.paused) { super::doze::offer(cx, show_tmdb(cx, &self.f)).map(super::doze::line) } else { None };
        let Some(a) = self.asking.as_mut() else { return };
        a.shown.set(1.0);
        let al = a.shown.step01(cx, 9.0);
        cx.g.fill(rect(0.0, 0.0, 1920.0, 1080.0), ui::deep().alpha(if a.paused { 0.94 } else if a.sleep { 0.6 } else { 0.84 } * al));
        cx.g.push_alpha(al);
        let r = rect(460.0, 310.0 + 20.0 * (1.0 - al), 1000.0, 460.0);
        ui::panel(cx, r);
        let (x, w) = (r.x + 60.0, r.w - 120.0);
        cx.tx.draw(&mut cx.g, display(52.0, 700), if a.sleep { t!("Time to sleep?") } else { t!("Still watching?") }, x, r.y + 48.0, ui::paper());
        let text = match words {
            Some(l) => alloc::format!("{} {}", t!("Nobody answered, so Lilin paused here."), l),
            _ if a.sleep => String::from(t!("Your sleep timer has run out. Lilin stops in a minute and remembers where you were.")),
            None if a.paused => String::from(t!("Nobody answered, so Lilin paused here.")),
            None if a.chain == 1 => String::from(t!("An episode has played on its own.")),
            None => t!("{0} episodes have played on their own.", a.chain.to_string()),
        };
        cx.tx.para(&mut cx.g, body(30.0, 400), &text, x, r.y + 132.0, w, 3, 42.0, ui::dust().mix(ui::paper(), 0.4));
        let bw = (w - 24.0) / 2.0;
        for (n, (l, _)) in choices.iter().enumerate() {
            let lit = if a.choice == n { 1.0 } else { 0.0 };
            let b = rect(x + n as f32 * (bw + 24.0), r.b() - 172.0, bw, 84.0);
            cx.spot(b, ASK, n);
            ui::pill(cx, b, l, body(30.0, 700), if n == 0 { ui::Pill::Gold } else { ui::Pill::Plain }, lit);
        }
        if !a.paused {
            // The minute, running out.
            let p = ((host::time() - a.since) / (ASK_SECONDS * 1000.0)).clamp(0.0, 1.0) as f32;
            let b = rect(x, r.b() - 40.0, w, 4.0);
            cx.g.fill(b, ui::edge(0.2));
            cx.g.fill(rect(b.x, b.y, b.w * (1.0 - p), b.h), ui::bulb());
            cx.ambient = true;
        }
        cx.g.pop_alpha();
    }
}

/// An audio track's language in words ("eng" → English); a language not listed here as its code in capitals.
fn language_name(tag: &str) -> String {
    let name = match logic::audio_code(tag).as_str() {
        "en" => t!("English"),
        "sv" => t!("Swedish"),
        "da" => t!("Danish"),
        "no" => t!("Norwegian"),
        "fi" => t!("Finnish"),
        "de" => t!("German"),
        "nl" => t!("Dutch"),
        "fr" => t!("French"),
        "es" => t!("Spanish"),
        "it" => t!("Italian"),
        "pt" => t!("Portuguese"),
        "pl" => t!("Polish"),
        "ru" => t!("Russian"),
        "uk" => t!("Ukrainian"),
        "tr" => t!("Turkish"),
        "ar" => t!("Arabic"),
        "hi" => t!("Hindi"),
        "ja" => t!("Japanese"),
        "ko" => t!("Korean"),
        "zh" => t!("Chinese"),
        _ => "",
    };
    if name.is_empty() { tag.to_uppercase() } else { String::from(name) }
}
/// Mono, Stereo, 5.1 surround, 7.1 surround (else "N ch"); "" when unknown.
fn channels_name(n: i64) -> String {
    match n {
        n if n <= 0 => String::new(),
        1 => String::from(t!("Mono")),
        2 => String::from(t!("Stereo")),
        6 => String::from(t!("5.1 surround")),
        8 => String::from(t!("7.1 surround")),
        n => alloc::format!("{} ch", n),
    }
}

/// The error card's words: the player's own error codes (ExoPlayer's ERROR_CODE_…, Samsung's PLAYER_ERROR_…) say what
/// went wrong in plain words, with the code kept for whoever helps; anything else is the server's own sentence.
pub fn fail_words(msg: &str) -> String {
    let msg = msg.trim();
    if msg.is_empty() {
        return String::from(t!("This video can’t play on the TV."));
    }
    let code = msg.split_whitespace().next().unwrap_or("");
    if !(code.starts_with("ERROR_CODE_") || code.starts_with("PLAYER_ERROR")) {
        return alloc::format!("{} {}", t!("This video can’t play on the TV."), msg);
    }
    let has = |w: &str| msg.contains(w);
    let words = if has("HTTP_STATUS 404") || has("HTTP_STATUS 410") || has("FILE_NOT_FOUND") || has("INVALID_URI") {
        t!("The video isn’t on the server any more, or its link has run out.")
    } else if has("DECOD") || has("FORMAT") || has("NOT_SUPPORTED") || has("UNSUPPORTED") || has("AUDIO_TRACK") {
        t!("This TV can’t play this video’s picture or sound.")
    } else if has("PARSING") || has("MALFORMED") {
        t!("The video file looks damaged.")
    } else if has("NETWORK") || has("TIMEOUT") || has("CONNECTION") || has("IO_") || has("HTTP") {
        t!("The connection to Lilin keeps dropping.")
    } else {
        t!("This video can’t play on the TV.")
    };
    alloc::format!("{} ({})", words, msg)
}

impl Screen for Player {
    fn sid(&self) -> u32 {
        self.sid
    }
    fn video(&self) -> bool {
        true
    }
    fn draw(&mut self, cx: &mut Cx) {
        if self.resting() {
            self.osd_on = false;
            self.came_from = None;
            return self.draw_paused(cx);
        }
        self.draw_opening(cx);
        let sheet = self.sheet_on();
        self.osd.set(if (self.osd_on || self.menu.is_some()) && !sheet && self.strip.is_none() && self.asking.is_none() { 1.0 } else { 0.0 });
        let o = self.osd.step01(cx, 12.0);
        let skipping = self.seek_target.is_some();
        let mut aiming = false;
        if o > 0.0 {
            cx.g.push_alpha(o);
            self.draw_bar(cx, skipping);
            // A pointer over the timeline: the picture and the time where a click would go.
            if !skipping && self.menu.is_none() {
                if let Some((x, t)) = controls::aim(cx, self.duration) {
                    self.previews.ask(cx, self.sid, PREVIEW);
                    aiming = self.previews.peek(cx, t, x, controls::LINE_Y - 88.0);
                    controls::aim_time(cx, x, t);
                }
            }
            cx.g.pop_alpha();
        }
        // Subtitles
        if !self.shown_cues().is_empty() && !skipping && !aiming && self.asking.is_none() {
            let text = logic::cue_text(self.shown_cues(), self.time);
            // Out of the way of the episode strip and the bar.
            let bottom = if self.strip.is_some() { 560.0 } else if o > 0.5 { controls::SUBS_B } else { 990.0 };
            if sheet {
                // Beside the sheet.
                if !self.menu_on_look() {
                    crate::subs::draw_at(cx, &text, 610.0, 1040.0, 990.0);
                }
            } else {
                crate::subs::draw(cx, &text, bottom);
            }
        }
        if self.menu_on_look() {
            crate::subs::draw_at(cx, t!("This is how subtitles look."), 610.0, 1040.0, 990.0);
        }
        if let Some(st) = self.strip.as_mut() {
            st.draw(cx);
        }
        let menu_open = self.menu.is_some();
        let k = if menu_open || self.btn.is_some() { 0 } else if self.up_next_on() { 10 + self.card_focus as u64 } else if self.skip_on() { 1 } else { 0 };
        self.lit.focus(k);
        self.lit.step(cx);
        // Skip intro / Skip recap
        if self.skip_on() && !self.up_next_on() && self.strip.is_none() && !skipping && !sheet {
            let f = body(34.0, 700);
            let label = if self.recap_on() { t!("Skip recap") } else { t!("Skip intro") };
            let w = cx.tx.width(f, label) + 38.0 * 2.0 + 46.0;
            let r = rect(1920.0 - ui::EDGE - w, 1080.0 - 300.0 - 88.0, w, 88.0);
            cx.spot(r, SKIP, 0);
            let lit = self.lit.get(1);
            cx.g.cut(r, 16.0, ui::deep().alpha(0.9));
            cx.g.cut_ring(r, 16.0, 2.0, ui::edge(0.3 + 0.3 * lit));
            ui::under(cx, r, lit);
            let c = ui::paper();
            cx.tx.draw(&mut cx.g, f, label, r.x + 38.0, r.y + (88.0 - f.line()) / 2.0, c);
            let gx = r.r() - 38.0 - 30.0;
            play_glyph(&mut cx.g, gx, r.y + 29.0, 15.0, 30.0, c);
            play_glyph(&mut cx.g, gx + 15.0, r.y + 29.0, 15.0, 30.0, c);
        }
        // The credits card: the picture is on the right (av::rect), the title, the song and Up next on the left.
        if self.credits_on {
            // The show's big backdrop fills the screen around the cornered picture (never over it: the video is
            // under this page), dimmed, with the left side darkened for the text.
            let hole = rect(CREDITS_RECT.0, CREDITS_RECT.1, CREDITS_RECT.2, CREDITS_RECT.3);
            cx.spot(hole, PICTURE, 0);
            let back = if !self.backdrop.is_empty() {
                self.backdrop.clone()
            } else {
                String::from(cx.state.show(s(&self.f, "show")).map(|x| s(x, "backdrop")).unwrap_or(""))
            };
            let mut has_back = false;
            if !back.is_empty() {
                if let Some(p) = cx.picture(&back) {
                    has_back = true;
                    let uv = crate::img::cover(p.w, p.h, 1920.0, 1080.0);
                    let tint = crate::gfx::Rgba(0.42 * p.fade, 0.42 * p.fade, 0.42 * p.fade, p.fade);
                    let sub = |r: crate::gfx::Rect| -> [f32; 4] {
                        let u = |x: f32| uv[0] + (uv[2] - uv[0]) * x / 1920.0;
                        let v = |y: f32| uv[1] + (uv[3] - uv[1]) * y / 1080.0;
                        [u(r.x), v(r.y), u(r.r()), v(r.b())]
                    };
                    for r in [
                        rect(0.0, 0.0, 1920.0, hole.y),
                        rect(0.0, hole.b(), 1920.0, 1080.0 - hole.b()),
                        rect(0.0, hole.y, hole.x, hole.h),
                        rect(hole.r(), hole.y, 1920.0 - hole.r(), hole.h),
                    ] {
                        cx.g.image(p.id, r, sub(r), 0.0, tint);
                    }
                    cx.g.ring(hole.grow(1.0), 0.0, 2.0, ui::WHITE.alpha(0.14 * p.fade));
                }
            }
            let full = rect(0.0, 0.0, 1000.0, 1080.0);
            if has_back {
                cx.g.hgrad(full, &[(0.0, hexa(0x0A0508, 0.82)), (0.75, hexa(0x0A0508, 0.55)), (1.0, hexa(0x0A0508, 0.0))]);
            } else {
                cx.g.hgrad(full, &[(0.0, hexa(0x120A10, 0.94)), (0.7, hexa(0x120A10, 0.92)), (1.0, hexa(0x120A10, 0.0))]);
            }
            let x = ui::EDGE;
            let mut y = 150.0;
            cx.tx.draw(&mut cx.g, body(26.0, 500), t!("End credits"), x, y, ui::dust());
            y += 54.0;
            let name = file_title(cx, &self.f);
            let logo = self.logo.clone();
            match (!logo.is_empty()).then(|| ui::contain(cx, &logo, rect(x, y, 640.0, 150.0), 1.0)).flatten() {
                Some(b) => y += b.h + 26.0,
                None => {
                    cx.tx.draw_fit(&mut cx.g, display(52.0, 700), &name, x, y, 760.0, ui::paper());
                    y += display(52.0, 700).line() + 26.0;
                }
            }
            // A scene during or after the credits: what the card is there to say, in the bulb's light.
            let stay = crate::stinger::stay_line(self.stinger);
            if !stay.is_empty() {
                let sf = body(30.0, 700);
                let r = rect(x, y, (cx.tx.width(sf, stay) + 64.0).min(760.0), 72.0);
                cx.g.cut(r, 14.0, ui::deep().mix(ui::curtain(), 0.6));
                cx.g.cut_ring(r, 14.0, 2.0, ui::edge(0.35));
                cx.tx.draw_fit(&mut cx.g, sf, stay, x + 32.0, y + (72.0 - sf.line()) / 2.0, 760.0 - 64.0, ui::paper());
                y += 72.0 + 30.0;
            }
            if let Some((why, title, by)) = self.song.clone() {
                cx.tx.draw(&mut cx.g, body(22.0, 400), &why, x, y, ui::dust());
                cx.tx.draw_fit(&mut cx.g, body(34.0, 700), &title, x, y + 32.0, 760.0, ui::paper());
                cx.tx.draw_fit(&mut cx.g, body(24.0, 400), &by, x, y + 82.0, 760.0, ui::dust());
                y += 118.0 + 26.0;
            }
            cx.tx.draw(&mut cx.g, body(22.0, 400), t!("Up: the picture full size"), x, y, ui::dust().alpha(0.8));
        }
        // Up next
        if self.up_next_on() && self.asking.is_none() && !skipping && !sheet {
            if let Some(next) = self.next.clone() {
                let (r, art_h) = if self.credits_on {
                    (rect(ui::EDGE, 1080.0 - 78.0 - 432.0, 660.0, 432.0), 150.0)
                } else {
                    (rect(1920.0 - ui::EDGE - 660.0, 1080.0 - 300.0 - 532.0, 660.0, 532.0), 250.0)
                };
                ui::panel(cx, r);
                let art = rect(r.x + 30.0, r.y + 30.0, 600.0, art_h);
                let still = String::from(s(&next, "still"));
                let pic = if !still.is_empty() { ui::tmdb_size(&still, "w780") } else { String::from(cx.state.show(s(&next, "show")).map(|x| s(x, "backdrop")).unwrap_or("")) };
                ui::picture(cx, &pic, art, 22.0, Some(ui::curtain()), 1.0);
                cx.g.cut_ring(art, 22.0, 2.0, ui::edge(0.16));
                let mut heading = String::from(t!("Up next"));
                match crate::util::i(&next, "skipped").unwrap_or(0) {
                    0 => {}
                    1 => heading = alloc::format!("{} · {}", heading, t!("Skipping 1 filler episode")),
                    n => heading = alloc::format!("{} · {}", heading, t!("Skipping {0} filler episodes", n.to_string())),
                }
                cx.tx.draw_fit(&mut cx.g, body(24.0, 500), &heading, r.x + 30.0, art.b() + 18.0, 600.0, ui::dust());
                cx.tx.draw_fit(&mut cx.g, body(34.0, 700), &episode_line(&next), r.x + 30.0, art.b() + 52.0, 600.0, ui::paper());
                // In the credits card: the next episode's synopsis (when TMDB had one), above the buttons.
                let overview = String::from(s(&next, "overview"));
                if self.credits_on && !overview.is_empty() {
                    let of = body(22.0, 400);
                    for (n, l) in cx.tx.wrap(of, &overview, 600.0, 2).iter().enumerate() {
                        cx.tx.draw(&mut cx.g, of, l, r.x + 30.0, art.b() + 100.0 + n as f32 * 29.0, ui::dust());
                    }
                }
                let by = r.b() - 42.0 - 72.0;
                let left = self.auto_left.map(|l| libm::ceil(l).max(1.0) as i64);
                let label = if self.busy {
                    String::from(t!("Starting…"))
                } else if let Some(l) = left {
                    t!("Next episode in {0}", l.to_string())
                } else {
                    String::from(t!("Next episode"))
                };
                let b1 = rect(r.x + 30.0, by, 292.0, 72.0);
                let b2 = rect(b1.r() + 16.0, by, 292.0, 72.0);
                let f = body(28.0, 700);
                let l1 = self.lit.get(10);
                let l2 = self.lit.get(11);
                cx.spot(b1, NEXT, 0);
                cx.spot(b2, NEXT, 1);
                ui::pill(cx, b1, &label, f, ui::Pill::Gold, l1);
                if let Some(al) = self.auto_left {
                    // The countdown: the accent's line grows under the button until the next one starts.
                    let p = (1.0 - al / logic::AUTOPLAY_SECONDS).clamp(0.0, 1.0) as f32;
                    cx.g.fill(rect(b1.x, b1.b() + 8.0, b1.w, 4.0), ui::edge(0.24));
                    cx.g.fill(rect(b1.x, b1.b() + 8.0, b1.w * p, 4.0), ui::bulb());
                    cx.moving = true;
                }
                let keep = if self.ended { t!("Back") } else { t!("Keep watching") };
                ui::pill(cx, b2, keep, f, ui::Pill::Plain, l2);
            }
        }
        if sheet {
            self.draw_sheet(cx);
        }
        // The panel over a button
        if let Some(items) = self.menu.as_ref().filter(|_| !sheet) {
            let lines: Vec<Line> = items.iter().map(|m| if m.head { Line::Head(&m.label) } else if m.note { Line::Note(&m.label) } else { Line::Choice(&m.label, m.on) }).collect();
            let over = self.buttons.iter().position(|b| *b == self.menu_for).and_then(|n| self.spots.get(n)).copied();
            controls::panel(cx, over, &lines, self.menu_i);
        }
        self.draw_asking(cx);
        // Loading / errors
        if let Some(sp) = self.spinner.clone().filter(|_| !self.failed) {
            // (Not over the pictures you skip along: they say where you're going.)
            if self.seen && !skipping {
                ui::hold_on(cx, 490.0, &sp, true);
            }
        } else if let Some(sp) = self.spinner.clone() {
            controls::stopped(cx, 540.0, &sp);
        }
    }
    fn tap(&mut self, cx: &mut Cx, hit: Hit) -> Tap {
        if let Some(a) = self.asking.as_mut() {
            if hit.zone != ASK {
                return Tap::Done;
            }
            a.choice = hit.n;
            return Tap::Ok;
        }
        if let Some(st) = self.strip.as_mut() {
            return st.tap(cx, hit);
        }
        if self.menu.is_some() {
            match hit.zone {
                pointer::PANEL => {
                    self.menu_i = hit.n;
                    return Tap::Ok;
                }
                pointer::PICK => {
                    let (k, n) = (hit.n >> 8, hit.n & 0xff);
                    self.menu_i = k;
                    self.menu_moved = true;
                    match self.menu.as_ref().and_then(|m| m.get(k)).map(|m| &m.act) {
                        Some(MenuAct::SubSize) => cx.subs.pick(Some(n), None),
                        Some(MenuAct::SubStyle) => cx.subs.pick(None, Some(n)),
                        _ => {}
                    }
                }
                pointer::TABS => {
                    if let Some(b) = self.tabs().get(hit.n).copied().filter(|b| *b != self.menu_for) {
                        if self.btn.is_some() {
                            self.btn = Some(b);
                        }
                        self.open_menu(cx, b);
                    }
                }
                pointer::INSIDE => {}
                _ => return Tap::Key(key::BACK),
            }
            return Tap::Done;
        }
        if self.failed {
            return Tap::Ok; // tries again
        }
        if self.resting() {
            if self.reading.is_some() {
                if hit.zone != LINES {
                    return Tap::Key(key::BACK);
                }
                self.reading = Some(hit.n);
                return Tap::Ok;
            }
            if hit.zone == PAUSE {
                self.pause_i = hit.n;
                return Tap::Ok;
            }
        } else if self.seek_target.is_some() && hit.zone != pointer::LINE {
            return Tap::Ok; // plays from there
        }
        self.btn = None;
        match hit.zone {
            pointer::BTNS => {
                self.btn = self.buttons.get(hit.n).copied();
                // As when the arrows go there: the Up next card waits.
                if self.up_next_on() {
                    self.held = true;
                    self.stop_countdown(cx);
                }
                Tap::Ok
            }
            pointer::LINE => {
                cx.cancel(self.timers[2]);
                self.seek_target = None;
                self.came_from = Some(self.time); // Back goes there again
                let to = controls::when(hit.x, self.duration).min(self.duration - 2.0).max(0.0);
                self.echo_from(self.time, to);
                self.seek_to(cx, to);
                self.show_osd(cx, !self.playing);
                if !self.playing {
                    self.rest(cx, true);
                }
                self.someone(cx);
                Tap::Done
            }
            SKIP => Tap::Ok,
            PICTURE => Tap::Key(key::UP),
            NEXT => {
                self.card_focus = hit.n;
                Tap::Ok
            }
            // The video itself. (Not OK, which skips the intro or starts the next episode when that's offered.)
            _ => {
                self.toggle(cx, None);
                self.someone(cx);
                Tap::Done
            }
        }
    }
    fn pointed(&mut self, cx: &mut Cx) {
        if self.asking.is_some() || self.strip.is_some() || self.menu.is_some() || self.failed || self.resting() || self.seek_target.is_some() {
            return;
        }
        if !self.playing && !self.ended {
            self.rest(cx, true); // paused: the quiet page waits again
        }
        self.show_osd(cx, !self.playing);
    }
    fn wheels(&self) -> bool {
        self.menu.is_some()
    }
    fn key(&mut self, cx: &mut Cx, k: Key) -> bool {
        cx.redraw();
        if let Some(a) = self.asking.as_mut() {
            match k.code {
                key::LEFT | key::UP => a.choice = 0,
                key::RIGHT | key::DOWN => a.choice = 1,
                key::ENTER | key::PLAYPAUSE | key::PLAY => {
                    let n = if k.code == key::ENTER { a.choice } else { 0 };
                    let what = self.ask_choices(cx).get(n).map(|x| x.1).unwrap_or(1);
                    // The play button always means keep watching.
                    self.answer_still(cx, if k.code == key::ENTER { what } else { 0 });
                }
                key::BACK | key::STOP => self.answer_still(cx, 1),
                _ => {}
            }
            return true;
        }
        // Someone is here, at this spot (doze.rs).
        self.resting = false;
        self.touch = Some((self.time, host::time()));
        if let Some(st) = self.strip.as_mut() {
            if k.code == key::STOP {
                self.strip = None;
                self.leave_player(cx);
                return true;
            }
            if matches!(k.code, key::PLAYPAUSE | key::PLAY | key::PAUSE) {
                self.strip = None; // the buttons they always were
            } else {
                match st.key(cx, k) {
                    super::strip::Did::Play(se, ep, still) => self.play_picked(cx, se, ep, still),
                    super::strip::Did::Close => {
                        self.strip = None;
                        self.settle(cx);
                    }
                    super::strip::Did::Nothing => {}
                }
                return true;
            }
        }
        // The error card: OK tries again from the same spot, Back leaves.
        if self.failed && self.menu.is_none() {
            match k.code {
                key::ENTER | key::PLAYPAUSE | key::PLAY => self.retry(cx),
                key::BACK | key::STOP => self.leave_player(cx),
                _ => {}
            }
            return true;
        }
        // Skipping: OK plays from there at once, Back forgets it, anything else first goes where the strip stands.
        if self.seek_target.is_some() {
            match k.code {
                key::LEFT | key::RIGHT | key::RW | key::FF => {}
                key::ENTER => {
                    self.land(cx);
                    if !self.playing {
                        self.toggle(cx, Some(false));
                    }
                    self.settle(cx);
                    return true;
                }
                key::BACK => {
                    cx.cancel(self.timers[2]);
                    self.seek_target = None;
                    self.came_from = None;
                    self.show_osd(cx, !self.playing);
                    if !self.playing {
                        self.rest(cx, true);
                    }
                    self.settle(cx);
                    return true;
                }
                _ => self.land(cx),
            }
        }
        if let (true, Some(at)) = (self.resting(), self.reading) {
            let lines = self.script();
            let at = at.min(lines.len().saturating_sub(1));
            match k.code {
                key::UP => self.reading = Some(at.saturating_sub(1)),
                key::DOWN => self.reading = Some((at + 1).min(lines.len().saturating_sub(1))),
                key::ENTER => {
                    if let Some((start, _)) = lines.get(at) {
                        // A breath before it, so its first word isn't cut off.
                        let (from, to) = (self.time, (start - 0.4).max(0.0));
                        self.echo_from(from, to);
                        self.came_from = Some(from);
                        self.seek_to(cx, to);
                    }
                    self.toggle(cx, Some(false));
                }
                key::BACK | key::LEFT | key::MENU => self.reading = None,
                key::PLAYPAUSE | key::PLAY => self.toggle(cx, Some(false)),
                key::STOP => self.leave_player(cx),
                _ => {}
            }
            return true;
        }
        if self.resting() {
            self.btn = None;
            let items = self.pause_items();
            match k.code {
                key::UP => {
                    self.pause_i = self.pause_i.saturating_sub(1);
                    return true;
                }
                key::DOWN => {
                    self.pause_i = (self.pause_i + 1).min(items.len() - 1);
                    return true;
                }
                key::ENTER => {
                    let b = items[self.pause_i.min(items.len() - 1)];
                    self.press(cx, b);
                    return true;
                }
                key::MENU => {
                    self.rest(cx, true); // it comes back while still paused
                    self.to_buttons(cx);
                    return true;
                }
                _ => {}
            }
        }
        if self.menu.is_some() {
            match k.code {
                key::UP => self.menu_move(-1),
                key::DOWN => self.menu_move(1),
                key::ENTER => {
                    let act = self.menu.as_ref().and_then(|m| m.get(self.menu_i)).map(|m| match &m.act {
                        MenuAct::Subs(c, n) => MenuAct::Subs(c.clone(), n.clone()),
                        MenuAct::Audio(i) => MenuAct::Audio(*i),
                        MenuAct::PartAudio(i) => MenuAct::PartAudio(*i),
                        MenuAct::Autoplay(on) => MenuAct::Autoplay(*on),
                        MenuAct::Version(n) => MenuAct::Version(*n),
                        MenuAct::Sharper => MenuAct::Sharper,
                        MenuAct::SubSize => MenuAct::SubSize,
                        MenuAct::SubStyle => MenuAct::SubStyle,
                        MenuAct::Sleep(to) => MenuAct::Sleep(*to),
                        MenuAct::None => MenuAct::None,
                    });
                    // Size and style: the next one, seen at once beside the open sheet.
                    if matches!(act, Some(MenuAct::SubSize)) {
                        cx.subs.next_size();
                        return true;
                    }
                    if matches!(act, Some(MenuAct::SubStyle)) {
                        cx.subs.next_style();
                        return true;
                    }
                    self.menu = None;
                    match act {
                        Some(MenuAct::Subs(code, name)) => {
                            if !code.is_empty() {
                                cx.toast(&t!("Getting {0} subtitles…", name.clone()));
                            }
                            self.remember_subs(cx, &code);
                            self.set_subs(cx, &code, &name, true);
                        }
                        Some(MenuAct::Audio(n)) => {
                            if !av::select_audio(n) {
                                cx.toast(t!("This audio track can’t be picked here."));
                            } else {
                                // Kept across a reopen (the stream starts on its default track again).
                                let audio: Value = serde_json::from_str(&av::audio()).unwrap_or(Value::Null);
                                if let Some(tr) = arr(&audio, "tracks").iter().find(|t| i(t, "index") == Some(n as i64)) {
                                    self.want_audio = logic::audio_code(s(tr, "language"));
                                }
                            }
                        }
                        Some(MenuAct::PartAudio(idx)) => {
                            if idx >= 0 && Some(idx) != i(&self.f, "audio") {
                                let url = alloc::format!("/api/part/open?id={}&audio={}", crate::util::enc(s(&self.f, "id")), idx);
                                cx.get(&url, self.sid, PART_AUDIO);
                            }
                        }
                        Some(MenuAct::Autoplay(on)) => {
                            host::save(AUTOPLAY_KEY, if on { "true" } else { "false" });
                            if !on {
                                self.stop_countdown(cx);
                            }
                            self.settle(cx);
                        }
                        Some(MenuAct::Version(n)) => {
                            if let Some(v) = self.versions.get(n).cloned() {
                                let same = s(&v, "id") == s(&self.f, "id") || (!s(&v, "mediaKey").is_empty() && s(&v, "mediaKey") == s(&self.f, "mediaKey"));
                                if !same && self.upgrading.is_none() {
                                    // Picked by hand: the automatic 4K switch leaves this film alone from now on.
                                    let key = self.upgrade_key();
                                    if !key.is_empty() && !cx.upgraded.contains(&key) {
                                        cx.upgraded.push(key);
                                    }
                                    self.picked = true;
                                    cx.get(&alloc::format!("/api/play-link?kind=lib&id={}&variant={}", crate::util::enc(s(&v, "id")), crate::platform::play_variant()), self.sid, UPGRADE_LINK);
                                    self.upgrading = Some(v);
                                }
                            }
                        }
                        Some(MenuAct::Sharper) => self.get_sharper(cx),
                        Some(MenuAct::Sleep(to)) => sleep::set(cx, if let Sleep::At(_, m) = to { Sleep::after(m) } else { to }),
                        _ => {}
                    }
                    self.show_osd(cx, !self.playing);
                }
                key::LEFT | key::RIGHT if self.sheet_on() => self.sheet_step(cx, k.code == key::RIGHT),
                // Back to the button it came from.
                key::BACK | key::LEFT | key::MENU => {
                    self.menu = None;
                    self.show_osd(cx, !self.playing);
                }
                // Stop, and the Android app's Home (it sends Stop): leave with the resume point, menu or not.
                key::STOP => {
                    self.menu = None;
                    self.leave_player(cx);
                }
                _ => {}
            }
            return true;
        }
        if let Some(b) = self.btn {
            let at = self.buttons.iter().position(|x| *x == b).unwrap_or(0);
            let handled = match k.code {
                key::LEFT => {
                    self.btn = self.buttons.get(at.saturating_sub(1)).copied();
                    true
                }
                key::RIGHT => {
                    self.btn = self.buttons.get((at + 1).min(self.buttons.len().saturating_sub(1))).copied();
                    true
                }
                key::UP | key::BACK | key::MENU => {
                    self.btn = None;
                    self.settle(cx);
                    true
                }
                key::ENTER => {
                    self.press(cx, b);
                    return true;
                }
                key::DOWN => true,
                _ => false,
            };
            if handled {
                self.show_osd(cx, !self.playing);
                if !self.playing {
                    self.rest(cx, true);
                }
                return true;
            }
        }
        if self.credits_on && (k.code == key::UP || (k.code == key::BACK && !self.up_next_on())) {
            self.credits_dismissed = true;
            self.sync_credits(cx);
            self.show_osd(cx, false);
            return true;
        }
        if self.up_next_on() {
            match k.code {
                key::LEFT | key::RIGHT => {
                    self.card_focus = 1 - self.card_focus;
                    self.held = true;
                    self.stop_countdown(cx);
                    return true;
                }
                key::ENTER => {
                    if self.card_focus == 0 {
                        self.play_next(cx);
                    } else {
                        self.dismissed = true;
                        if self.ended {
                            self.leave_player(cx);
                        }
                    }
                    return true;
                }
                key::BACK => {
                    self.dismissed = true;
                    if self.ended {
                        self.leave_player(cx);
                    }
                    return true;
                }
                _ => {}
            }
        }
        match k.code {
            key::ENTER if self.skip_on() => self.skip_intro(cx),
            key::ENTER | key::PLAYPAUSE => self.toggle(cx, None),
            key::PLAY => self.toggle(cx, Some(false)),
            key::PAUSE => self.toggle(cx, Some(true)),
            key::LEFT | key::RIGHT => {
                let by = self.stride.step(k.code == key::RIGHT, self.duration);
                self.nudge(cx, by);
            }
            key::RW => self.nudge(cx, -30.0),
            key::FF => self.nudge(cx, 30.0),
            key::DOWN | key::MENU => self.to_buttons(cx),
            key::UP => self.open_strip(cx),
            key::BACK if self.way_back().is_some() => {
                let to = self.way_back().unwrap_or(self.time);
                self.came_from = None;
                self.seek_to(cx, to);
                self.show_osd(cx, !self.playing);
            }
            key::BACK | key::STOP => self.leave_player(cx),
            _ => {}
        }
        self.settle(cx);
        true
    }
    fn on_http(&mut self, cx: &mut Cx, tag: u32, res: Res) {
        if self.closed {
            return;
        }
        if tag & super::strip::TAG != 0 {
            if let Some(st) = self.strip.as_mut() {
                st.on_http(cx, tag, &res);
            }
            cx.redraw();
            return;
        }
        match tag {
            PREVIEW => self.previews.answer(&res),
            DOZE => {
                if res.ok() {
                    super::doze::take(cx, Some(&res.json));
                }
            }
            FRESH_LINK => {
                if res.ok() && !s(&res.json, "url").is_empty() {
                    self.stream = alloc::format!("{}{}", cx.server, s(&res.json, "url"));
                    self.file_audio = res.json.get("audioTracks").cloned().unwrap_or(Value::Null);
                    if self.want_audio.is_empty() {
                        self.want_audio = String::from(s(&res.json, "preferAudio"));
                    }
                } else if res.status == 0 {
                    self.lost(cx);
                    return;
                } else if matches!(res.status, 403 | 404 | 410) || self.stream.is_empty() {
                    let e = res.error();
                    self.fail(cx, &e);
                    return;
                }
                // Anything else (the server restarting): the link it had.
                self.reopen_now(cx);
            }
            PART_CHECK if res.status == 0 => self.lost(cx),
            LOST => {
                if !self.failed || self.lost_asks == 0 {
                    return;
                }
                if res.ok() { self.retry(cx) } else { self.look_again(cx) }
            }
            PART_CHECK => {
                if res.ok() {
                    self.part_status = res.json.clone();
                }
                let lib_id = if res.ok() && crate::util::b(&res.json, "done") { crate::util::id(&res.json, "libraryId") } else { String::new() };
                if !lib_id.is_empty() {
                    self.find_finished(cx, &lib_id, true);
                } else if res.status == 404 {
                    // The download has gone (finished and removed, or never known to this server worker): its file
                    // should be in the library.
                    self.find_finished(cx, "", true);
                } else {
                    self.part_fresh(cx);
                }
            }
            LIB_READY => {
                let Some((lib_id, trouble)) = self.lib_wanted.take() else { return };
                if let Some(item) = self.finished_item(cx, &lib_id, trouble) {
                    self.hand_over(cx, item);
                } else if trouble {
                    self.part_fresh(cx);
                }
            }
            PART_FRESH if res.status == 0 => self.lost(cx),
            PART_FRESH => {
                if res.ok() && crate::util::b(&res.json, "ready") && !s(&res.json, "url").is_empty() {
                    for k in ["url", "adaptiveUrl"] {
                        self.f[k] = res.json.get(k).cloned().unwrap_or(Value::Null);
                    }
                    let url = if self.adaptive && !s(&res.json, "adaptiveUrl").is_empty() { s(&res.json, "adaptiveUrl") } else { s(&res.json, "url") };
                    self.stream = alloc::format!("{}{}", cx.server, url);
                } else if matches!(res.status, 403 | 404 | 410) {
                    // Not in the library either (looked for just before): no more tries by itself.
                    self.fail(cx, "");
                    self.spinner = Some(String::from(t!("This download was removed from the server, and it isn’t in your library. Press Back to pick it again.")));
                    return;
                }
                self.reopen_now(cx);
            }
            PART_POLL => {
                if !res.ok() {
                    // Removed while the picture waits for more of it: nothing more will come, so don't sit there
                    // "waiting for the download" while the player asks for the next piece over and over (Fire TV and
                    // Samsung, 12-14 and 12-15). reopen looks for the finished file, else says it's gone.
                    if res.status == 404 && self.buffering_since > 0.0 && !self.reopening && !self.failed && !self.ended {
                        self.part_status = Value::Null;
                        if !self.reopen(cx) {
                            self.fail(cx, "");
                        }
                    }
                    return;
                }
                self.part_status = res.json.clone();
                let lib_id = crate::util::id(&res.json, "libraryId");
                // Finished: over to the file while it plays (not paused, not in a menu, not at the credits, where this
                // stream sees it to the end).
                let near_end = self.duration > 0.0 && self.duration - self.time < 180.0;
                if crate::util::b(&res.json, "done") && !lib_id.is_empty() && self.playing && !near_end && !self.ended && !self.reopening
                    && !self.opening && self.menu.is_none() && self.strip.is_none() && self.asking.is_none() && self.seek_target.is_none() {
                    self.find_finished(cx, &lib_id, false);
                    return;
                }
            }
            ADAPT_LINK => {
                if res.status == 0 {
                    self.lost(cx);
                    return;
                }
                // No adaptive stream: back to the file it was playing.
                if res.ok() && !s(&res.json, "url").is_empty() {
                    self.stream = alloc::format!("{}{}", cx.server, s(&res.json, "url"));
                }
                self.reopening = false;
                self.retries = 0;
                let at = self.open_at;
                self.open_stream(cx, at);
            }
            LINK => {
                // Something else is on its way or playing already: a late answer doesn't start the video over.
                if self.adaptive || self.reopening || !self.stream.is_empty() {
                    return;
                }
                if res.status == 0 {
                    self.open_at = self.start_at;
                    self.time = self.start_at;
                    self.lost(cx);
                    return;
                }
                if !res.ok() {
                    let e = res.error();
                    self.fail(cx, &e);
                    return;
                }
                self.stream = alloc::format!("{}{}", cx.server, s(&res.json, "url"));
                self.file_audio = res.json.get("audioTracks").cloned().unwrap_or(Value::Null);
                if self.want_audio.is_empty() {
                    self.want_audio = String::from(s(&res.json, "preferAudio"));
                }
                if let Some(to) = f(&res.json, "soft").filter(|t| *t > 0.0 && *t < self.start_at) {
                    self.start_at = to;
                }
                let at = self.start_at;
                self.open_stream(cx, at);
            }
            PART_AUDIO => {
                if !res.ok() || !crate::util::b(&res.json, "ready") {
                    let e = if res.ok() { String::from(t!("Loading…")) } else { res.error() };
                    cx.toast(&t!("Couldn’t switch the audio: {0}", e));
                    return;
                }
                let at = self.playing_at();
                self.time = at;
                self.save(cx, true);
                for k in ["url", "adaptiveUrl", "audio"] {
                    self.f[k] = res.json.get(k).cloned().unwrap_or(Value::Null);
                }
                let url = if self.adaptive && !s(&res.json, "adaptiveUrl").is_empty() { s(&res.json, "adaptiveUrl") } else { s(&res.json, "url") };
                self.stream = alloc::format!("{}{}", cx.server, url);
                self.spinner = Some(String::from(t!("Loading…")));
                av::close();
                self.open_at = at;
                self.reopening = true;
                self.retries = 0;
                self.timers[4] = cx.timer(1.0, self.sid, REOPEN_T);
                cx.redraw();
            }
            SONG => {
                match res.json.get("song").filter(|v| v.is_object()) {
                    Some(sg) => {
                        let why = match s(sg, "why") {
                            "credits" => t!("Over the credits"),
                            "theme" => t!("The show’s theme"),
                            _ => t!("From the soundtrack"),
                        };
                        self.song = Some((String::from(why), String::from(s(sg, "title")), String::from(s(sg, "by"))));
                        cx.redraw();
                    }
                    None => {
                        self.song_tries -= 1;
                        if crate::util::b(&res.json, "pending") && self.song_tries > 0 {
                            cx.timer(4000.0, self.sid, SONG_T);
                        }
                    }
                }
            }
            SHARPER => {
                if !res.ok() {
                    self.sharper_note.clear();
                    cx.toast(&t!("Couldn’t look for a sharper copy: {0}", res.error()));
                    return;
                }
                self.sharper_job = String::from(s(&res.json, "id"));
                self.sharper_polls = 0;
                if !self.sharper_job.is_empty() {
                    cx.timer(5000.0, self.sid, SHARPER_T);
                } else {
                    self.sharper_note.clear();
                }
            }
            SHARPER_JOB => {
                // No answer to be had: the menu offers the search again instead of "Looking…" for good.
                if !res.ok() {
                    self.sharper_note.clear();
                    return;
                }
                if s(&res.json, "state") == "running" {
                    if self.sharper_polls < 24 {
                        cx.timer(5000.0, self.sid, SHARPER_T);
                    } else {
                        self.sharper_note.clear();
                    }
                    return;
                }
                self.sharper_coming = matches!(s(&res.json, "outcome"), "started" | "partial" | "queued");
                let msg = if self.sharper_coming && crate::util::has(&self.f, "season") {
                    String::from(t!("A sharper copy of this episode is on its way. Lilin switches to it when it has downloaded."))
                } else { String::from(if s(&res.json, "message").is_empty() { s(&res.json, "error") } else { s(&res.json, "message") }) };
                if !msg.is_empty() {
                    cx.toast(&msg);
                    self.sharper_note = msg;
                }
            }
            UPGRADE_LINK => {
                let Some(v) = self.upgrading.take() else { return };
                if !res.ok() || self.ended {
                    if !res.ok() && core::mem::take(&mut self.picked) {
                        cx.toast(&t!("That copy can’t be opened right now: {0}", res.error()));
                    }
                    return;
                }
                let at = { let t = av::time_ms() / 1000.0; if t > 5.0 { t } else { self.time } };
                self.time = at;
                self.swap(cx, &v, at);
                let label = String::from(s(&v, "versionLabel"));
                let label = match label.rfind(" · ") {
                    Some(i) if label[i + 3..].ends_with("GB") || label[i + 3..].ends_with("MB") => String::from(&label[..i]),
                    _ => if label.is_empty() { String::from("4K") } else { label },
                };
                if core::mem::take(&mut self.picked) {
                    cx.toast(&t!("Switched to {0}.", label));
                } else {
                    cx.toast(&t!("Switched to the {0} version: it finished downloading.", label));
                }
            }
            INTRO => {
                if let Some(it) = res.json.get("intro") {
                    let (a, b) = (f(it, "start").unwrap_or(0.0), f(it, "end").unwrap_or(0.0));
                    if b - a >= 5.0 {
                        self.intro = Some((a, b));
                    }
                }
            }
            RECAP => {
                if let Some(it) = res.json.get("recap") {
                    let (a, b) = (f(it, "start").unwrap_or(0.0), f(it, "end").unwrap_or(0.0));
                    if b - a >= 5.0 {
                        self.recap = Some((a, b));
                    }
                }
            }
            CREDITS => {
                if let Some(c) = f(&res.json, "creditsAt") {
                    if c > 0.0 {
                        self.credits_at = Some(c);
                        self.ask_page(cx); // the credits card's backdrop and logo, ready before they roll
                    }
                }
            }
            LANGS_PREF => {
                let forced = res.json.get("forced").map(|f| String::from(s(f, "url"))).unwrap_or_default();
                if !forced.is_empty() {
                    cx.get(&alloc::format!("{}{}", cx.server, forced), self.sid, FORCED_FILE);
                }
                let pref = String::from(cx.state.setting("subLang"));
                let langs = arr(&res.json, "languages");
                self.saved = langs.iter().filter(|l| crate::util::b(l, "saved")).map(|l| String::from(s(l, "code"))).collect();
                if let Some(l) = langs.iter().find(|l| s(l, "code") == pref) {
                    let name = String::from(s(l, "name"));
                    self.set_subs(cx, &pref, &name, true);
                } else if pref.is_empty() && crate::util::b(&res.json, "anime") && crate::host::load(&subs_off_key(cx)).is_none() {
                    // Anime (Japanese audio) for someone who never picked subtitles: the English ones it came with, as on
                    // the website. Turned off once, they stay off.
                    if let Some(l) = langs.iter().find(|l| s(l, "code") == "en" && crate::util::b(l, "saved")) {
                        let name = String::from(s(l, "name"));
                        self.set_subs(cx, "en", &name, false);
                    }
                }
            }
            LANGS_MENU => {
                if !res.ok() {
                    cx.toast(&t!("Couldn’t get those subtitles: {0}", res.error()));
                }
                if res.ok() || self.langs.is_none() {
                    self.langs = Some(arr(&res.json, "languages").to_vec());
                }
                if self.menu.is_some() && self.menu_for == Btn::Subs {
                    // The list fills in under whoever is already on it: they stay on the line they moved to.
                    let line = |m: &MenuItem| match &m.act {
                        MenuAct::Subs(code, _) => code.clone(),
                        MenuAct::SubSize => String::from("#size"),
                        MenuAct::SubStyle => String::from("#style"),
                        _ => String::from("#"),
                    };
                    let was = self.menu.as_ref().and_then(|m| m.get(self.menu_i)).filter(|_| self.menu_moved).map(line);
                    self.build_menu(cx, Btn::Subs);
                    if let Some(n) = was.and_then(|w| self.menu.as_ref().and_then(|m| m.iter().position(|x| line(x) == w))) {
                        self.menu_i = n;
                    }
                }
            }
            SUB_FETCH => {
                if res.ok() {
                    let url = alloc::format!("{}{}", cx.server, s(&res.json, "url"));
                    cx.get(&url, self.sid, SUB_FILE | ((self.sub_lang.len() as u32) << 8));
                    self.sub_url = url;
                    self.sub_stamp = String::from(s(&res.json, "stamp"));
                    // Watched from the start: the timing check (or the next read of a downloading video) may change the file.
                    self.sub_watch = true;
                    self.sub_ticks = 0;
                } else {
                    cx.toast(&t!("Couldn’t get those subtitles: {0}", res.error()));
                }
            }
            SEASONS_NEXT => {
                if self.next.is_none() && res.ok() {
                    let se = crate::util::f(&self.f, "season").unwrap_or(0.0) as i64;
                    let ep = crate::util::f(&self.f, "episode").unwrap_or(0.0) as i64;
                    let seasons = crate::util::arr(&res.json, "seasons");
                    // Skip filler: past the show's filler episodes, as next_episode_skipping does for the library.
                    let skip = cx.state.setting("skipFiller") == "skip";
                    let mut at = logic::next_after(seasons, se, ep);
                    let mut skipped = 0;
                    while let Some((ns, ne)) = at.filter(|(ns, ne)| skip && skipped < 1000 && logic::filler_kind(cx.state.show(s(&self.f, "show")), *ns, *ne) == "filler") {
                        skipped += 1;
                        at = logic::next_after(seasons, ns, ne);
                    }
                    if let Some((ns, ne)) = at {
                        let sh = cx.state.show(s(&self.f, "show"));
                        let still = sh.map(|x| String::from(s(x, "backdrop"))).filter(|x| !x.is_empty()).unwrap_or_else(|| String::from(s(&self.f, "still")));
                        self.next = Some(serde_json::json!({ "id": alloc::format!("next:{}:{}", ns, ne), "fetch": true, "season": ns, "episode": ne,
                            "show": s(&self.f, "show"), "still": still, "skipped": skipped }));
                    }
                }
            }
            PAGE => {
                self.page_in = true;
                if !crate::util::has(&self.f, "season") {
                    self.about = String::from(res.json.get("page").map(|p| s(p, "overview")).unwrap_or(""));
                }
                if let Some(u) = res.json.get("page").and_then(|p| p.get("logo")).map(|l| s(l, "url")) {
                    self.logo = String::from(u);
                }
                if let Some(b) = res.json.get("page").map(|p| s(p, "backdrop")).filter(|b| !b.is_empty()) {
                    self.backdrop = ui::tmdb_size(b, "w1280");
                }
                // Films only (a show's keywords aren't about one episode); the server says null for shows anyway.
                if !crate::util::has(&self.f, "season") {
                    self.stinger = crate::stinger::kind(res.json.get("page").map(|p| s(p, "stinger")).unwrap_or(""));
                    cx.redraw();
                }
            }
            ABOUT => {
                let ep = i(&self.f, "episode");
                if let Some(e) = arr(&res.json, "episodes").iter().find(|e| ep.is_some() && i(e, "number") == ep) {
                    self.about = String::from(s(e, "overview"));
                    cx.redraw();
                }
            }
            SUB_STATE => {
                let growing = res.ok() && crate::util::b(&res.json, "growing");
                let state = s(&res.json, "state");
                let checking = res.ok() && (state == "queued" || state == "syncing");
                let stamp = String::from(s(&res.json, "stamp"));
                // Retimed, swapped for another upload, or replaced by the video's own track since it was loaded.
                let changed = res.ok() && !stamp.is_empty() && !self.sub_stamp.is_empty() && stamp != self.sub_stamp;
                if (growing || self.sub_growing || changed) && !self.sub_url.is_empty() {
                    let url = self.sub_url.clone();
                    // A growing read keeps the longer copy; a changed file is the one to show, whatever its length.
                    let fresh = if changed && !growing && !self.sub_growing { SUB_NEW } else { 0 };
                    cx.get(&url, self.sid, SUB_FILE | ((self.sub_lang.len() as u32) << 8) | SUB_QUIET | fresh);
                }
                if !stamp.is_empty() {
                    self.sub_stamp = stamp;
                }
                self.sub_growing = growing;
                self.sub_watch = growing || checking;
            }
            QUIET => {
                if res.ok() {
                    cx.get(&alloc::format!("{}{}", cx.server, s(&res.json, "url")), self.sid, QUIET_FILE);
                }
            }
            QUIET_FILE => {
                if res.ok() {
                    let had = self.pause_items().len();
                    self.quiet = logic::parse_vtt(&res.body);
                    // The pause screen got one more choice above the one they're on.
                    if self.pause_i > 0 && self.pause_items().len() > had {
                        self.pause_i += 1;
                    }
                    // They came while the skip back is playing already.
                    if self.echo == 0.0 {
                        if let Some(from) = self.came_from.filter(|_| self.seek_target.is_none()) {
                            self.echo_from(from, self.time);
                        }
                    }
                }
            }
            FORCED_FILE => {
                if res.ok() {
                    self.forced = logic::parse_vtt(&res.body);
                }
            }
            t if t & 0xff == SUB_FILE => {
                if res.ok() {
                    let cues = logic::parse_vtt(&res.body);
                    // A re-read can come back shorter (pieces arrive out of order): keep the longer copy.
                    if self.cues.is_empty() || cues.len() >= self.cues.len() || (t & SUB_NEW != 0 && !cues.is_empty()) {
                        self.cues = cues;
                    }
                } else if t & SUB_QUIET == 0 {
                    cx.toast(&t!("Couldn’t get those subtitles: {0}", res.error()));
                }
            }
            _ => {}
        }
        self.settle(cx);
        cx.redraw();
    }
    fn on_timer(&mut self, cx: &mut Cx, tag: u32) {
        if self.closed {
            return;
        }
        match tag {
            PART_T => {
                let at = self.start_at;
                self.open_stream(cx, at);
            }
            REST_T => cx.redraw(),
            ASK_T => self.unanswered(cx),
            DOZE => cx.get("/api/me/doze", self.sid, DOZE),
            LOST_T => cx.get("/api/status", self.sid, LOST),
            SONG_T => self.ask_song(cx),
            SHARPER_T => {
                self.sharper_polls += 1;
                let path = alloc::format!("/api/downloads/smart/{}", self.sharper_job);
                cx.get(&path, self.sid, SHARPER_JOB);
            }
            TICK_T => {
                let t = host::time();
                self.health.tick(t, self.playing && t - self.moved_at < 1500.0);
                if self.playing && self.seek_target.is_none() {
                    self.time = self.now_time();
                }
                if self.playing {
                    self.save(cx, false);
                }
                self.watch_stall(cx);
                self.time_to_sleep(cx);
                if self.closed {
                    return;
                }
                self.upgrade_ticks += 1;
                if self.upgrade_ticks % 40 == 0 {
                    self.try_upgrade(cx); // every 20 s
                }
                // Play now: how the download is doing, every 30 s (10 s while the picture waits), to hand over to the
                // finished file and to tell a wait for the download from a stuck stream.
                if self.part() && !self.reopening && !self.failed && self.upgrade_ticks % (if self.buffering_since > 0.0 { 20 } else { 60 }) == 0 {
                    cx.get(&alloc::format!("/api/part/status?id={}", crate::util::enc(s(&self.f, "id"))), self.sid, PART_POLL);
                }
                if self.buffering_since > 0.0 && !self.failed && !self.reopening && self.waiting_download() {
                    self.spinner = Some(String::from(t!("Waiting for the download to catch up…")));
                }
                // The timeline's frames: asked for once it plays well (a film nobody has played before gets them made
                // now, in the background), so they're there by the first skip.
                if self.upgrade_ticks % 60 == 40 && self.playing && self.buffering_since == 0.0 && self.time > self.open_at + 10.0 {
                    self.previews.ask(cx, self.sid, PREVIEW);
                }
                self.sub_ticks += 1;
                // Play now: every 60 s (the server reads the video again at most every 2 min). Otherwise every 10 s
                // while the timing check runs; it stops by itself once the server says the file is settled.
                let every = if self.media_kind() == "part" { 120 } else { 20 };
                if self.sub_watch && !self.sub_lang.is_empty() && self.sub_ticks % every == 0 {
                    let q = alloc::format!("/api/subs/sync?kind={}&id={}&lang={}", self.media_kind(), crate::util::enc(s(&self.f, "id")), self.sub_lang);
                    cx.get(&q, self.sid, SUB_STATE);
                }
                self.settle(cx);
                let sig = self.signature();
                if sig != self.sig {
                    self.sig = sig;
                    cx.redraw();
                }
                self.timers[0] = cx.timer(500.0, self.sid, TICK_T);
            }
            OSD_T => {
                if self.playing && self.menu.is_none() {
                    self.osd_on = false;
                    self.came_from = None;
                    self.btn = None;
                    self.settle(cx);
                    cx.redraw();
                }
            }
            SEEK_T => {
                self.land(cx);
            }
            AUTO_T => {
                if let Some(left) = self.auto_left {
                    let t = host::time();
                    let mut left = left;
                    if self.playing || self.ended {
                        left -= (t - self.auto_last) / 1000.0;
                    }
                    self.auto_last = t;
                    if left <= 0.0 {
                        self.stop_countdown(cx);
                        cx.auto_chain += 1;
                        self.play_next(cx);
                        return;
                    }
                    self.auto_left = Some(left);
                    self.timers[3] = cx.timer(250.0, self.sid, AUTO_T);
                    cx.redraw();
                }
            }
            REOPEN_T => {
                self.reopening = false;
                let at = self.open_at;
                self.open_stream(cx, at);
            }
            _ => {}
        }
    }
    fn on_av(&mut self, cx: &mut Cx, kind: i32, value: f64, text: &str) {
        if self.closed {
            return;
        }
        let now = host::time();
        match kind {
            1 => {
                self.spinner = Some(String::from(if self.waiting_download() { t!("Waiting for the download to catch up…") } else { t!("Loading…") }));
                self.buffering_since = now;
                if now - self.jumped > 1000.0 && self.playing && !self.opening {
                    self.health.waits(now);
                }
                if self.framed && self.seek_target.is_none() {
                    self.stall_times.retain(|t| now - *t < 180_000.0);
                    self.stall_times.push(now);
                }
            }
            2 => {
                if !self.failed && !self.reopening {
                    self.spinner = None;
                }
                self.buffering_since = 0.0;
            }
            3 => {
                if self.seek_target.is_none() && !self.opening {
                    self.time = value / 1000.0;
                }
                if value != self.last_ms {
                    self.last_ms = value;
                    self.moved_at = now;
                    if self.buffering_since == 0.0 {
                        self.framed = true;
                        self.seen = true;
                        // (The spot it was opened at, reported right after the jump there, isn't a picture that moves yet.)
                        let moves = libm::fabs(value - self.open_at * 1000.0) > 1.0;
                        if moves && !self.opening && self.playing && self.health.playing(now) {
                            self.health.send(cx, &self.f, self.adaptive, false);
                        }
                    }
                    // Playing well past where it last opened: the next trouble starts counting again. (The seek on a reopen
                    // reports its spot at once, which used to reset this every time, so it never gave up.)
                    if !self.opening && value / 1000.0 > self.open_at + 10.0 {
                        self.retries = 0;
                    }
                }
                let sig = self.signature();
                if sig != self.sig {
                    self.sig = sig;
                    cx.redraw();
                }
                self.settle(cx);
                return;
            }
            4 => {
                self.ended = true;
                self.playing = false;
                self.count_played();
                self.save(cx, true);
                // The sleep timer, after this one: it stops here, whatever comes next.
                if cx.sleep == Sleep::End {
                    cx.sleep = Sleep::Off;
                    self.leave_player(cx);
                    return;
                }
                if self.asking.is_some() || self.strip.is_some() || (self.next.is_some() && !self.dismissed) {
                    self.card_focus = 0;
                } else {
                    self.leave_player(cx);
                    return;
                }
            }
            5 => {
                self.health.error(text);
                self.report(cx, "stopped", text);
                if !self.reopen(cx) {
                    self.fail(cx, text);
                }
            }
            6 => {
                self.duration = value / 1000.0;
                self.apply_audio();
                let at = self.open_at;
                if at > 5.0 {
                    self.time = at;
                    self.pending_go = true;
                    if !av::seek(libm::floor(at * 1000.0)) {
                        self.pending_go = false;
                        self.go(cx);
                    }
                } else {
                    self.go(cx);
                }
            }
            7 => {
                self.health.error(text);
                self.report(cx, "didn’t open", text);
                if !self.reopen(cx) {
                    self.fail(cx, text);
                }
            }
            8 => {
                if self.pending_go {
                    self.pending_go = false;
                    self.go(cx);
                }
            }
            10 => {
                // Android's 2 s report: {"bw","buf","br"} (bandwidth estimate, buffered ms, video bitrate).
                let v: Value = serde_json::from_str(text).unwrap_or(Value::Null);
                self.net = Some((f(&v, "bw").unwrap_or(0.0), f(&v, "buf").unwrap_or(0.0), f(&v, "br").unwrap_or(0.0), now));
                return;
            }
            9 => {
                if self.pending_go {
                    self.pending_go = false;
                    if !self.reopen(cx) {
                        let m = alloc::format!("{} {}", t!("Couldn’t restore your playback position."), text);
                        self.fail(cx, &m);
                    }
                }
            }
            _ => {}
        }
        self.settle(cx);
        cx.redraw();
    }
    fn on_hidden(&mut self, cx: &mut Cx) {
        // The TV's home button or another app: stop, keep the resume point.
        self.leave_player(cx);
    }
    fn leave(&mut self, cx: &mut Cx) {
        self.close(cx);
    }
}
