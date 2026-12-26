//! The TV app's plain logic, the same rules as public/tv/logic.js (tests/tv-logic.test.mjs covers those).
use crate::t;
use crate::util::{arr, b, f, has, i, id, s, search_key};
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde_json::Value;

pub const AUTOPLAY_SECONDS: f64 = 10.0;
pub const DONE_SECONDS: f64 = 90.0;

fn pos_int(v: Option<i64>) -> bool {
    matches!(v, Some(n) if n > 0)
}
fn usable_episode(x: &Value) -> bool {
    has(x, "id") && !s(x, "show").is_empty() && pos_int(i(x, "season")) && pos_int(i(x, "episode")) && !b(x, "converting")
        && x.get("done").and_then(|d| d.as_bool()) != Some(false)
}
fn cmp_file(a: &Value, b: &Value) -> core::cmp::Ordering {
    s(a, "file").cmp(s(b, "file")).then_with(|| id(a, "id").cmp(&id(b, "id")))
}

/// The next episode in this person's library; the next season's first only when TMDB says this was the last.
pub fn next_episode<'a>(current_id: &str, library: &'a [Value], shows: &[Value]) -> Option<&'a Value> {
    let current = library.iter().find(|x| s(x, "id") == current_id)?;
    if !usable_episode(current) {
        return None;
    }
    let show = s(current, "show");
    let season = i(current, "season")?;
    // A file with two episodes ("S01E01-E02", episodeEnd 2): on from the last one it holds.
    let episode = i(current, "episode")?.max(i(current, "episodeEnd").unwrap_or(0));
    let choose = |se: i64, ep: i64| -> Option<&'a Value> {
        let mut c: Vec<&Value> =
            library.iter().filter(|x| usable_episode(x) && s(x, "show") == show && i(x, "season") == Some(se) && i(x, "episode") == Some(ep)).collect();
        c.sort_by(|a, b| cmp_file(a, b));
        c.first().copied()
    };
    if let Some(n) = choose(season, episode + 1) {
        return Some(n);
    }
    let sh = shows.iter().find(|x| s(x, "id") == show)?;
    // TMDB's own numbering: One Piece's season 21 ends at 1088 and season 22 starts at 1089.
    let seasons = arr(sh, "seasons");
    let first_of = |n: i64| seasons.iter().find(|x| i(x, "number") == Some(n)).and_then(|x| i(x, "first")).filter(|v| *v >= 1).unwrap_or(1);
    let total = seasons.iter().find(|x| i(x, "number") == Some(season)).and_then(|x| i(x, "total"));
    if pos_int(total) && Some(episode) == total.map(|t| first_of(season) + t - 1) {
        choose(season + 1, first_of(season + 1))
    } else {
        None
    }
}

/// A long anime's filler guide (the library show's fillerGuide, src/filler.js): "filler", "mixed" or "" (canon, or not
/// on the list) for one episode.
pub fn filler_kind(show: Option<&Value>, season: i64, episode: i64) -> &'static str {
    let g = match show.and_then(|x| x.get("fillerGuide")) {
        Some(g) => g,
        None => return "",
    };
    let within = |k: &str| {
        arr(g, k).iter().any(|r| {
            let n = |j: usize| r.get(j).and_then(|v| v.as_f64()).map(|v| v as i64);
            n(0) == Some(season) && n(1).is_some_and(|a| episode >= a) && n(2).is_some_and(|z| episode <= z)
        })
    };
    if within("filler") {
        "filler"
    } else if within("mixed") {
        "mixed"
    } else {
        ""
    }
}

/// next_episode for someone with Skip filler on (public/filler.js): the show's filler episodes are passed over, here or
/// not, and the first one after them has to be here. Also says how many were passed over.
pub fn next_episode_skipping<'a>(current_id: &str, library: &'a [Value], shows: &[Value], skip: bool) -> (Option<&'a Value>, u32) {
    let current = match library.iter().find(|x| s(x, "id") == current_id) {
        Some(c) if usable_episode(c) => c,
        _ => return (None, 0),
    };
    let show = s(current, "show");
    let sh = shows.iter().find(|x| s(x, "id") == show);
    if !skip || sh.map(|x| arr(x.get("fillerGuide").unwrap_or(&Value::Null), "filler").is_empty()).unwrap_or(true) {
        return (next_episode(current_id, library, shows), 0);
    }
    let choose = |se: i64, ep: i64| -> Option<&'a Value> {
        let mut c: Vec<&Value> =
            library.iter().filter(|x| usable_episode(x) && s(x, "show") == show && i(x, "season") == Some(se) && i(x, "episode") == Some(ep)).collect();
        c.sort_by(|a, b| cmp_file(a, b));
        c.first().copied()
    };
    let seasons = sh.map(|x| arr(x, "seasons")).unwrap_or(&[]);
    let first_of = |n: i64| seasons.iter().find(|x| i(x, "number") == Some(n)).and_then(|x| i(x, "first")).filter(|v| *v >= 1).unwrap_or(1);
    let last_of = |n: i64| seasons.iter().find(|x| i(x, "number") == Some(n)).and_then(|x| i(x, "total")).filter(|t| *t > 0).map(|t| first_of(n) + t - 1);
    let (mut season, mut episode) = (i(current, "season").unwrap_or(0), i(current, "episode").unwrap_or(0).max(i(current, "episodeEnd").unwrap_or(0)));
    let mut skipped = 0u32;
    for _ in 0..1000 {
        // Into the next season only where TMDB says this one ends (its own numbering: One Piece's 21st ends at 1088).
        if Some(episode) == last_of(season) && choose(season, episode + 1).is_none() {
            season += 1;
            episode = first_of(season);
        } else {
            episode += 1;
        }
        if filler_kind(sh, season, episode) == "filler" {
            skipped += 1;
            continue;
        }
        let found = choose(season, episode);
        return (found, if found.is_some() { skipped } else { 0 });
    }
    (None, 0)
}

/// The episode after season/episode by TMDB's seasons ({ number, episodes, first, upcoming }), or None at the end
/// (public/tv/logic.js nextAfter).
pub fn next_after(seasons: &[Value], season: i64, episode: i64) -> Option<(i64, i64)> {
    let num = |x: &Value| f(x, "number").unwrap_or(0.0) as i64;
    let mut list: Vec<&Value> = seasons.iter().filter(|x| num(x) > 0).collect();
    list.sort_by_key(|x| num(x));
    if let Some(cur) = list.iter().find(|x| num(x) == season) {
        let first = f(cur, "first").filter(|v| *v >= 1.0).unwrap_or(1.0) as i64;
        match f(cur, "episodes") {
            Some(n) if n > 0.0 => {
                if episode < first + n as i64 - 1 {
                    return Some((season, episode + 1));
                }
            }
            _ => return Some((season, episode + 1)),
        }
    }
    let next = list.iter().find(|x| num(x) > season)?;
    if b(next, "upcoming") {
        return None;
    }
    Some((num(next), f(next, "first").filter(|v| *v >= 1.0).unwrap_or(1.0) as i64))
}
pub fn next_prompt_at(duration: f64, credits_at: Option<f64>) -> Option<f64> {
    if duration <= 0.0 {
        return None;
    }
    credits_at.filter(|c| *c > duration / 2.0 && *c < duration)
}
pub fn is_next_time(time: f64, duration: f64, credits_at: Option<f64>, ended: bool) -> bool {
    ended || next_prompt_at(duration, credits_at).map(|at| time >= at).unwrap_or(false)
}
pub fn intro_showing(time: f64, intro: Option<(f64, f64)>) -> bool {
    matches!(intro, Some((start, end)) if time >= start - 0.25 && time < end - 1.0)
}

pub fn pad2(n: i64) -> String {
    if n < 10 {
        alloc::format!("0{}", n)
    } else {
        n.to_string()
    }
}
pub fn fmt_time(sec: f64) -> String {
    let sec = libm::floor(sec.max(0.0)) as i64;
    let h = sec / 3600;
    let m = sec % 3600 / 60;
    let s = sec % 60;
    if h > 0 {
        alloc::format!("{}:{}:{}", h, pad2(m), pad2(s))
    } else {
        alloc::format!("{}:{}", m, pad2(s))
    }
}
pub fn episode_label(x: &Value) -> String {
    match (i(x, "season"), i(x, "episode")) {
        (Some(se), Some(ep)) => t!("S{0} E{1}", pad2(se), pad2(ep)),
        _ => String::new(),
    }
}
/// No name of its own: none at all, or "Episode 5" (what TMDB says until somebody has written one).
pub fn numbered(name: &str) -> bool {
    let mut w = name.trim().split_whitespace();
    match (w.next(), w.next(), w.next()) {
        (None, ..) => true,
        (Some(a), Some(n), None) => ["episode", "avsnitt", "ep", "ep.", "folge", "episodio"].contains(&a.to_lowercase().as_str()) && n.chars().all(|c| c.is_ascii_digit()),
        _ => false,
    }
}
pub fn minutes_left(p: &Value) -> String {
    let left = (f(p, "duration").unwrap_or(0.0) - f(p, "time").unwrap_or(0.0)) / 60.0;
    let mins = libm::ceil(left).max(1.0) as i64;
    match (mins / 60, mins % 60) {
        (0, m) => t!("{0} min left", m.to_string()),
        (h, 0) => t!("{0} h left", h.to_string()),
        (h, m) => t!("{0} h {1} min left", h.to_string(), m.to_string()),
    }
}

pub fn progress_ref(x: &Value) -> String {
    let mk = s(x, "mediaKey");
    if mk.is_empty() {
        alloc::format!("l:{}", s(x, "id"))
    } else {
        alloc::format!("m:{}", mk)
    }
}
pub fn resumable(p: Option<&Value>) -> bool {
    match p {
        Some(p) => {
            let time = f(p, "time").unwrap_or(0.0);
            let dur = f(p, "duration").unwrap_or(0.0);
            time > 30.0 && dur > 0.0 && dur - time > DONE_SECONDS
        }
        None => false,
    }
}

pub fn title_key(x: &Value) -> Option<String> {
    let show = s(x, "show");
    if let Some(n) = show.strip_prefix("tv-") {
        if !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()) {
            return Some(alloc::format!("tv:{}", n));
        }
    }
    let tmdb = id(x, "tmdbId");
    if !tmdb.is_empty() && tmdb != "0" && !has(x, "season") {
        return Some(alloc::format!("movie:{}", tmdb));
    }
    None
}

pub fn transfer_word(d: &Value) -> String {
    if b(d, "converting") {
        return t!("Preparing playback").into();
    }
    let st = s(d, "state");
    let w = match st {
        "missingFiles" => t!("Files missing"),
        "error" => t!("Needs attention"),
        _ if st.starts_with("paused") || st.starts_with("stopped") => t!("Paused"),
        _ if st.starts_with("checking") => t!("Checking files"),
        "stalledDL" => t!("Waiting for a source"),
        "metaDL" | "forcedMetaDL" => t!("Starting"),
        "queuedDL" => t!("In line"),
        _ if st == "moving" || f(d, "progress").unwrap_or(0.0) >= 1.0 => t!("Almost ready"),
        _ => t!("On its way"),
    };
    w.into()
}
fn pending_word(items: &[Value], finished: i64) -> String {
    if items.iter().any(|d| matches!(s(d, "state"), "error" | "missingFiles")) {
        return t!("Needs attention").into();
    }
    if items.len() == 1 && finished == 0 {
        return transfer_word(&items[0]);
    }
    if finished > 0 {
        return t!("{0} of {1} ready", finished.to_string(), (finished + items.len() as i64).to_string());
    }
    if items.iter().all(|d| s(d, "state").starts_with("paused") || s(d, "state").starts_with("stopped")) {
        return t!("Paused").into();
    }
    if items.iter().all(|d| has(d, "episode")) {
        t!("{0} episodes on their way", items.len().to_string())
    } else {
        t!("{0} downloads", items.len().to_string())
    }
}

/// A download that isn't ready yet: one per film or show.
#[derive(Clone)]
pub struct Pending {
    pub key: String,
    pub tv: bool,
    pub tmdb_id: String,
    pub show_id: String,
    pub title: String,
    pub poster: String,
    pub backdrop: String,
    pub year: String,
    pub items: Vec<Value>,
    pub added: f64,
    pub progress: Option<f64>,
    pub word: String,
}

pub fn pending_titles(downloads: &[Value]) -> Vec<Pending> {
    let mut order: Vec<Pending> = Vec::new();
    let mut by: BTreeMap<String, usize> = BTreeMap::new();
    for d in downloads {
        if d.get("mine").and_then(|x| x.as_bool()) == Some(false) {
            continue;
        }
        let trouble = matches!(s(d, "state"), "error" | "missingFiles");
        let linked = !arr(d, "libraryIds").is_empty();
        let done = d.get("done").and_then(|x| x.as_bool()).unwrap_or(false);
        let has_video = d.get("hasVideo").and_then(|x| x.as_bool()) != Some(false);
        if !(!done || b(d, "converting") || trouble || (has_video && !b(d, "ready") && !linked)) {
            continue;
        }
        let show_id = s(d, "showId");
        let is_show = s(d, "mediaType") == "tv" || !show_id.is_empty();
        let tmdb = id(d, "tmdbId");
        let key = if is_show {
            let x = if !show_id.is_empty() { String::from(show_id) } else if !tmdb.is_empty() { tmdb.clone() } else { String::from(s(d, "hash")) };
            alloc::format!("tv:{}", x)
        } else if !tmdb.is_empty() {
            alloc::format!("movie:{}", tmdb)
        } else {
            alloc::format!("hash:{}", s(d, "hash"))
        };
        let at = match by.get(&key) {
            Some(n) => *n,
            None => {
                let title = [s(d, "canonicalTitle"), s(d, "title"), s(d, "name")].into_iter().find(|x| !x.is_empty()).unwrap_or("");
                order.push(Pending {
                    key: key.clone(),
                    tv: is_show,
                    tmdb_id: tmdb.clone(),
                    show_id: String::from(show_id),
                    title: String::from(title),
                    poster: String::from(s(d, "poster")),
                    backdrop: String::from(s(d, "backdrop")),
                    year: crate::util::year(d),
                    items: Vec::new(),
                    added: 0.0,
                    progress: None,
                    word: String::new(),
                });
                by.insert(key, order.len() - 1);
                order.len() - 1
            }
        };
        let e = &mut order[at];
        e.items.push(d.clone());
        e.added = e.added.max(f(d, "added").unwrap_or(0.0));
    }
    for e in order.iter_mut() {
        let count = e.items.len() as f64;
        let known = e.items.iter().all(|d| f(d, "size").unwrap_or(0.0) > 0.0 && f(d, "progress").is_some());
        let total: f64 = if known { e.items.iter().map(|d| f(d, "size").unwrap_or(0.0)).sum() } else { 0.0 };
        let mut part = if known && total > 0.0 {
            Some(e.items.iter().map(|d| f(d, "size").unwrap_or(0.0) * f(d, "progress").unwrap_or(0.0).clamp(0.0, 1.0)).sum::<f64>() / total)
        } else {
            None
        };
        let preparing: Vec<f64> = e.items.iter().filter(|d| b(d, "converting")).filter_map(|d| f(d, "convertPercent")).collect();
        if preparing.len() == e.items.len() {
            part = Some(preparing.iter().sum::<f64>() / count / 100.0);
        }
        let finished = e.items.iter().map(|d| i(d, "batchDone").unwrap_or(0)).max().unwrap_or(0);
        e.progress = part.map(|p| (finished as f64 + p * count) / (finished as f64 + count));
        e.word = pending_word(&e.items, finished);
    }
    order.sort_by(|a, b| b.added.partial_cmp(&a.added).unwrap_or(core::cmp::Ordering::Equal));
    order
}

fn added(x: &Value) -> f64 {
    f(x, "addedAt").filter(|v| *v > 0.0).or_else(|| f(x, "added")).unwrap_or(0.0)
}

pub struct HomeRows<'a> {
    pub cont: Vec<&'a Value>,
    /// Continue watching cards that are the episode after one you finished (they start from the beginning).
    pub up_next: BTreeSet<&'a str>,
    pub shows: Vec<&'a Value>,
    pub films: Vec<&'a Value>,
}
fn finished(p: &Value) -> bool {
    match f(p, "time") {
        None => true,
        Some(t) => {
            let d = f(p, "duration").unwrap_or(0.0);
            d > 0.0 && d - t <= DONE_SECONDS
        }
    }
}
/// hidden: titles taken out of Continue watching (title key -> when, from /api/me/progress); watching again brings them back.
/// "2026-12-25" (UTC) for a moment.
pub fn day_of(ms: f64) -> String {
    let days = libm::floor(ms / 86_400_000.0) as i64;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    alloc::format!("{:04}-{:02}-{:02}", y, m, d)
}
/// One card per show: its latest episode, or, once that one is finished, the next one here (public/tv/logic.js homeRows).
/// skip_filler: Skip filler is on (the next one passes over a long anime's filler, next_episode_skipping).
pub fn home_rows<'a>(library: &'a [Value], shows: &'a [Value], progress: &Value, hidden: &Value, skip_filler: bool) -> HomeRows<'a> {
    let prog = |x: &Value| progress.get(progress_ref(x));
    let at = |p: Option<&Value>| p.and_then(|p| f(p, "at")).unwrap_or(0.0);
    let shown = |x: &Value| -> bool {
        let key = match title_key(x) {
            Some(k) => k,
            None if !s(x, "show").is_empty() => alloc::format!("show:{}", s(x, "show")),
            None => progress_ref(x),
        };
        match hidden.get(key.as_str()).and_then(|v| v.as_f64()) {
            Some(h) => h < at(prog(x)),
            None => true,
        }
    };
    let mut list: Vec<(&Value, f64)> = Vec::new();
    let mut latest: BTreeMap<&str, &Value> = BTreeMap::new();
    for x in library {
        let p = match prog(x) {
            Some(p) => p,
            None => continue,
        };
        if b(x, "converting") {
            continue;
        }
        let sh = s(x, "show");
        if !sh.is_empty() && has(x, "season") {
            let newer = match latest.get(sh) {
                Some(o) => at(Some(p)) > at(prog(o)),
                None => true,
            };
            if newer {
                latest.insert(sh, x);
            }
        } else if resumable(Some(p)) && shown(x) {
            list.push((x, at(Some(p))));
        }
    }
    let mut up_next = BTreeSet::new();
    for x in latest.values() {
        let p = prog(x);
        if !shown(x) {
            continue;
        }
        if resumable(p) {
            list.push((x, at(p)));
            continue;
        }
        let p = match p {
            Some(p) if finished(p) => p,
            _ => continue,
        };
        let next = match next_episode_skipping(s(x, "id"), library, shows, skip_filler).0 {
            Some(n) if !b(n, "converting") => n,
            _ => continue,
        };
        if prog(next).map(finished).unwrap_or(false) {
            continue;
        }
        up_next.insert(s(next, "id"));
        list.push((next, at(Some(p))));
    }
    list.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(core::cmp::Ordering::Equal));
    list.truncate(20);
    let cont: Vec<&Value> = list.into_iter().map(|x| x.0).collect();
    let mut ids: BTreeMap<&str, f64> = BTreeMap::new();
    for x in library {
        let sh = s(x, "show");
        if !sh.is_empty() {
            let e = ids.entry(sh).or_insert(0.0);
            *e = e.max(added(x));
        }
    }
    let with_seasons: BTreeSet<&str> = library.iter().filter(|x| has(x, "season")).map(|x| s(x, "show")).filter(|x| !x.is_empty()).collect();
    let mut show_list: Vec<&Value> = shows.iter().filter(|x| with_seasons.contains(s(x, "id"))).collect();
    show_list.sort_by(|a, b| {
        let la = ids.get(s(a, "id")).copied().unwrap_or(0.0);
        let lb = ids.get(s(b, "id")).copied().unwrap_or(0.0);
        lb.partial_cmp(&la).unwrap_or(core::cmp::Ordering::Equal)
    });
    let mut films: Vec<&Value> = library.iter().filter(|x| !has(x, "season")).collect();
    films.sort_by(|a, b| added(b).partial_cmp(&added(a)).unwrap_or(core::cmp::Ordering::Equal));
    HomeRows { cont, up_next, shows: show_list, films }
}

pub enum GenreTitle<'a> {
    Show(&'a Value),
    Film(&'a Value),
}
pub struct GenreRow<'a> {
    pub name: String,
    pub titles: Vec<GenreTitle<'a>>,
}
fn has_genre(x: &Value, g: Option<i64>) -> bool {
    match g {
        Some(g) if g != 0 => arr(x, "genres").iter().any(|v| v.as_i64() == Some(g)),
        _ => false,
    }
}
pub fn genre_rows<'a>(library: &'a [Value], shows: &'a [Value], genres: &[Value]) -> Vec<GenreRow<'a>> {
    let mut show_added: BTreeMap<&str, f64> = BTreeMap::new();
    let mut films: Vec<&Value> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    for x in library {
        let sh = s(x, "show");
        if !sh.is_empty() && has(x, "season") {
            let e = show_added.entry(sh).or_insert(0.0);
            *e = e.max(added(x));
        }
        if has(x, "season") || arr(x, "genres").is_empty() {
            continue;
        }
        let tmdb = id(x, "tmdbId");
        let k = if !tmdb.is_empty() && tmdb != "0" { alloc::format!("m{}", tmdb) } else { String::from(s(x, "id")) };
        if seen.insert(k) {
            films.push(x);
        }
    }
    let mut rows: Vec<(GenreRow, Vec<f64>)> = Vec::new();
    for g in genres {
        let mut titles: Vec<(f64, GenreTitle)> = Vec::new();
        for sh in shows {
            if let Some(a) = show_added.get(s(sh, "id")) {
                if has_genre(sh, i(g, "tv")) {
                    titles.push((*a, GenreTitle::Show(sh)));
                }
            }
        }
        for x in &films {
            if has_genre(x, i(g, "movie")) {
                titles.push((added(x), GenreTitle::Film(x)));
            }
        }
        if !titles.is_empty() {
            titles.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(core::cmp::Ordering::Equal));
            let ats = titles.iter().map(|t| t.0).collect();
            rows.push((GenreRow { name: String::from(s(g, "name")), titles: titles.into_iter().map(|t| t.1).collect() }, ats));
        }
    }
    let mut rows: Vec<GenreRow> = rows.into_iter().map(|r| r.0).collect();
    rows.sort_by(|a, b| b.titles.len().cmp(&a.titles.len()).then_with(|| a.name.cmp(&b.name)));
    rows
}

pub struct Season<'a> {
    pub number: i64,
    pub episodes: Vec<&'a Value>,
}
pub fn show_seasons<'a>(library: &'a [Value], show_id: &str) -> Vec<Season<'a>> {
    let mut by: BTreeMap<i64, Vec<&Value>> = BTreeMap::new();
    for x in library {
        if s(x, "show") != show_id {
            continue;
        }
        if let Some(se) = i(x, "season") {
            by.entry(se).or_default().push(x);
        }
    }
    by.into_iter()
        .map(|(n, mut eps)| {
            eps.sort_by(|a, b| i(a, "episode").unwrap_or(0).cmp(&i(b, "episode").unwrap_or(0)).then_with(|| s(a, "file").cmp(s(b, "file"))));
            Season { number: n, episodes: eps }
        })
        .collect()
}
/// (season index, episode index) to start on: in progress, else after the last finished, else the first.
pub fn start_episode(seasons: &[Season], progress: &Value, watched: &Value) -> (usize, usize) {
    let all: Vec<(usize, usize, &Value)> =
        seasons.iter().enumerate().flat_map(|(si, s)| s.episodes.iter().enumerate().map(move |(ei, e)| (si, ei, *e))).collect();
    if all.is_empty() {
        return (0, 0);
    }
    // The newest thing done wins: a half-watched episode, or the one after the newest finished. An older resume
    // point (stopped at the credits before that counted) doesn't pull the show back to that episode.
    let mut best: Option<(usize, f64, bool)> = None;
    for (n, (_, _, e)) in all.iter().enumerate() {
        let r = progress_ref(e);
        let p = progress.get(r.as_str());
        if resumable(p) {
            let a = p.and_then(|p| f(p, "at")).unwrap_or(0.0);
            if best.map(|b| a >= b.1).unwrap_or(true) {
                best = Some((n, a, false));
            }
        }
        if let Some(w) = watched.get(r.as_str()) {
            let a = w.as_f64().unwrap_or(0.0);
            if best.map(|b| a >= b.1).unwrap_or(true) {
                best = Some((n, a, true));
            }
        }
    }
    let n = match best {
        None => 0,
        Some((n, _, true)) => (n + 1).min(all.len() - 1),
        Some((n, _, false)) => n,
    };
    (all[n].0, all[n].1)
}

pub struct Cue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}
/// Nothing but sounds and songs: "[door creaks]", "(sighs)", "♪ la la ♪".
fn only_sounds(line: &str) -> bool {
    let mut depth = 0i32;
    let mut letters = false;
    for c in line.chars() {
        match c {
            '♪' | '♫' | '#' => return true,
            '[' | '(' => depth += 1,
            ']' | ')' => depth -= 1,
            c if depth <= 0 && c.is_alphanumeric() => letters = true,
            _ => {}
        }
    }
    !letters
}
/// The last `most` things said before `now`, oldest first: when each starts, and its words (two people in one cue stay
/// on a row each, a sentence broken over two rows becomes one).
pub fn spoken(cues: &[Cue], now: f64, most: usize) -> Vec<(f64, String)> {
    let mut out: Vec<(f64, String)> = Vec::new();
    for c in cues.iter().rev().skip_while(|c| c.start > now) {
        if out.len() >= most {
            break;
        }
        let mut words = String::new();
        for l in c.text.split('\n').map(|l| l.trim()).filter(|l| !l.is_empty() && !only_sounds(l)) {
            if !words.is_empty() {
                words.push(if l.starts_with(['-', '–', '—', '‐']) { '\n' } else { ' ' });
            }
            words.push_str(l);
        }
        // The same words twice in a row (two tracks in one file, or a cue cut in half) are one line.
        if words.is_empty() || out.last().is_some_and(|(_, w)| *w == words) {
            if let Some(l) = out.last_mut().filter(|_| !words.is_empty()) {
                l.0 = c.start;
            }
            continue;
        }
        out.push((c.start, words));
    }
    out.reverse();
    out
}
/// Skipping back this far (s) or less brings the subtitles along until you're back where you were.
pub const ECHO_BACK: f64 = 30.5;
/// When they go away again: the end of what was being said there, so the last line isn't cut off (None: not that kind of skip).
pub fn echo_end(cues: &[Cue], from: f64, to: f64) -> Option<f64> {
    let back = from - to;
    if !(1.0..=ECHO_BACK).contains(&back) {
        return None;
    }
    let end = cues.iter().filter(|c| c.start <= from && c.end > from).map(|c| c.end).fold(from, f64::max);
    Some(end.min(from + 6.0))
}
/// Which saved subtitles to read quietly while they're off: what's being heard, else the app's language, else English.
pub fn quiet_language(saved: &[String], heard: &str, app: &str) -> Option<String> {
    [heard, app, "en"].into_iter().find(|l| !l.is_empty() && saved.iter().any(|s| s == l)).map(String::from)
}
fn parse_ts(s: &str) -> Option<f64> {
    // [h:]mm:ss.mmm
    let s = s.trim();
    let (main, ms) = s.rsplit_once(['.', ','])?;
    let parts: Vec<&str> = main.split(':').collect();
    let nums: Option<Vec<f64>> = parts.iter().map(|p| p.trim().parse::<f64>().ok()).collect();
    let nums = nums?;
    let ms: f64 = ms.trim().get(..3).unwrap_or(ms.trim()).parse().ok()?;
    let secs = match nums.len() {
        3 => nums[0] * 3600.0 + nums[1] * 60.0 + nums[2],
        2 => nums[0] * 60.0 + nums[1],
        _ => return None,
    };
    Some(secs + ms / 1000.0)
}
fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth = false;
    for c in s.chars() {
        match c {
            '<' => depth = true,
            '>' if depth => depth = false,
            _ if !depth => out.push(c),
            _ => {}
        }
    }
    out.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ")
}
pub fn parse_vtt(text: &str) -> Vec<Cue> {
    let text = text.replace('\r', "");
    let mut cues = Vec::new();
    let lines: Vec<&str> = text.split('\n').collect();
    let mut n = 0;
    while n < lines.len() {
        let line = lines[n];
        if let Some((a, b)) = line.split_once("-->") {
            let b = b.split_whitespace().next().unwrap_or("");
            if let (Some(start), Some(end)) = (parse_ts(a), parse_ts(b)) {
                let mut body: Vec<&str> = Vec::new();
                n += 1;
                while n < lines.len() && !lines[n].trim().is_empty() {
                    body.push(lines[n]);
                    n += 1;
                }
                let t = String::from(strip_tags(&body.join("\n")).trim());
                if !t.is_empty() && end > start {
                    cues.push(Cue { start, end, text: t });
                }
                continue;
            }
        }
        n += 1;
    }
    cues.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(core::cmp::Ordering::Equal));
    cues
}
pub fn cue_text(cues: &[Cue], t: f64) -> String {
    let (mut lo, mut hi) = (0usize, cues.len());
    while lo < hi {
        let mid = (lo + hi) / 2;
        if cues[mid].start <= t {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    let mut out: Vec<&str> = Vec::new();
    let mut k = lo;
    while k > 0 && k + 8 > lo {
        k -= 1;
        if cues[k].end > t {
            out.insert(0, &cues[k].text);
        }
    }
    out.join("\n")
}

pub fn same_title(a: &str, b: &str) -> bool {
    search_key(a) == search_key(b)
}

/// An audio track's language as a two-letter code ('eng' / 'en' / 'English' -> "en"); "" when it says nothing.
/// The same codes as the server's audio-pref.js (its preferAudio).
pub fn audio_code(tag: &str) -> String {
    let c = tag.trim().to_ascii_lowercase();
    if matches!(c.as_str(), "" | "und" | "mul" | "zxx" | "mis" | "unknown") {
        return String::new();
    }
    let two = match c.as_str() {
        "eng" | "english" => "en",
        "swe" => "sv",
        "dan" => "da",
        "nor" | "nob" | "nno" => "no",
        "fin" => "fi",
        "ice" | "isl" => "is",
        "ger" | "deu" => "de",
        "dut" | "nld" => "nl",
        "fre" | "fra" => "fr",
        "spa" => "es",
        "ita" => "it",
        "pol" => "pl",
        "cze" | "ces" => "cs",
        "slo" | "slk" => "sk",
        "hun" => "hu",
        "rum" | "ron" => "ro",
        "gre" | "ell" => "el",
        "tur" => "tr",
        "rus" | "russian" => "ru",
        "ukr" => "uk",
        "bul" => "bg",
        "hrv" => "hr",
        "srp" => "sr",
        "slv" => "sl",
        "est" => "et",
        "lav" => "lv",
        "lit" => "lt",
        "ara" => "ar",
        "heb" => "he",
        "per" | "fas" => "fa",
        "hin" => "hi",
        "tha" => "th",
        "vie" => "vi",
        "ind" => "id",
        "may" | "msa" => "ms",
        "jpn" | "japanese" => "ja",
        "kor" => "ko",
        "chi" | "zho" | "cmn" | "yue" => "zh",
        "por" => "pt",
        "geo" | "kat" => "ka",
        "tgl" | "fil" => "tl",
        _ => "",
    };
    if !two.is_empty() {
        return String::from(two);
    }
    // "en", or "en-US"
    let b = c.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_lowercase() && b[1].is_ascii_lowercase() && (b.len() == 2 || b[2] == b'-') {
        return String::from(&c[..2]);
    }
    c
}

/// A Play now video watched part way that hasn't reached the library yet (still downloading). Its progress is
/// saved under the media key of the file it becomes, so the library card takes over once it lands.
pub struct PlayNowResume {
    pub pending: Pending,
    pub season: i64,
    pub episode: i64,
    pub progress: Value,
    pub at: f64,
}

/// Continue watching for downloads still on their way: one card per title, newest first.
pub fn play_now_resumes(pending: &[Pending], library: &[Value], progress: &Value, hidden: &Value) -> Vec<PlayNowResume> {
    let mut out: Vec<PlayNowResume> = Vec::new();
    for p in pending {
        if p.tmdb_id.is_empty() || p.tmdb_id == "0" {
            continue;
        }
        let mut best: Option<PlayNowResume> = None;
        for d in &p.items {
            // (media key, season, episode) of what Play now streams from this download.
            let mut keys: Vec<(String, i64, i64)> = Vec::new();
            for e in arr(d, "episodes") {
                if !s(e, "mediaKey").is_empty() {
                    keys.push((String::from(s(e, "mediaKey")), i(e, "season").unwrap_or(0), i(e, "episode").unwrap_or(0)));
                }
            }
            if keys.is_empty() {
                let files = arr(d, "files");
                if let Some(main) = files.iter().max_by(|a, b| f(a, "size").unwrap_or(0.0).partial_cmp(&f(b, "size").unwrap_or(0.0)).unwrap_or(core::cmp::Ordering::Equal)) {
                    if !s(main, "mediaKey").is_empty() {
                        keys.push((String::from(s(main, "mediaKey")), i(d, "season").unwrap_or(0), i(d, "episode").unwrap_or(0)));
                    }
                }
            }
            for (key, season, episode) in keys {
                if library.iter().any(|x| s(x, "mediaKey") == key) {
                    continue; // in the library: its own card
                }
                let Some(pr) = progress.get(alloc::format!("m:{}", key).as_str()) else { continue };
                if !resumable(Some(pr)) {
                    continue;
                }
                let at = f(pr, "at").unwrap_or(0.0);
                if best.as_ref().is_some_and(|b| b.at >= at) {
                    continue;
                }
                best = Some(PlayNowResume { pending: p.clone(), season, episode, progress: pr.clone(), at });
            }
        }
        let Some(b) = best else { continue };
        let title = alloc::format!("{}:{}", if p.tv { "tv" } else { "movie" }, p.tmdb_id);
        if hidden.get(title.as_str()).and_then(|v| v.as_f64()).is_some_and(|h| h >= b.at) {
            continue;
        }
        out.push(b);
    }
    out.sort_by(|a, b| b.at.partial_cmp(&a.at).unwrap_or(core::cmp::Ordering::Equal));
    out
}
