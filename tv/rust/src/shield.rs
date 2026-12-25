//! The spoiler shield (public/spoilers.js), for this TV: off until someone turns it on in Settings.
//! In a show you've started, episodes past your next one keep their picture and description hidden until you get
//! there. Everything up to the furthest episode you've finished is yours, the one after it is next and stays
//! visible, and so does anything you're partway through. Specials and shows you haven't started hide nothing.
use crate::util::{f, id, s};
use crate::{host, logic, Cx};
use alloc::vec::Vec;
use serde_json::Value;

/// This TV's choice, like the rest of its Settings (they're reached before anyone is picked on Who's watching?).
const KEY: &str = "lilin:tv-spoilers";
pub fn on() -> bool {
    host::load(KEY).is_some_and(|v| v == "hide")
}
pub fn set(on: bool) {
    if on {
        host::save(KEY, "hide");
    } else {
        host::forget(KEY);
    }
}

pub struct Shield {
    /// Your next episode; None: nothing after what you've seen.
    next: Option<(i64, i64)>,
    partway: Vec<(i64, i64)>,
}
impl Shield {
    /// `current`: the episode playing right now (it counts as reached). None: the shield is off, or nothing to hide.
    pub fn of(cx: &Cx, tmdb: i64, seasons: &[Value], current: Option<(i64, i64)>) -> Option<Shield> {
        if tmdb <= 0 || !on() {
            return None;
        }
        let show = alloc::format!("tv:{}", tmdb);
        let mut front = current.filter(|c| c.0 > 0);
        let mut take = |e: (i64, i64)| {
            if e.0 > 0 && front.map_or(true, |x| e > x) {
                front = Some(e);
            }
        };
        for tag in cx.state.seen.get(&show).and_then(|v| v.as_array()).into_iter().flatten().filter_map(|x| x.as_str()) {
            if let Some((a, b)) = tag.split_once(':') {
                if let (Ok(a), Ok(b)) = (a.parse(), b.parse()) {
                    take((a, b));
                }
            }
        }
        if let Some(x) = cx.state.finished.get(&show).filter(|x| x.is_object()) {
            take((f(x, "season").unwrap_or(0.0) as i64, f(x, "episode").unwrap_or(0.0) as i64));
        }
        let mine = cx.state.shows.iter().find(|sh| id(sh, "tmdbId").parse::<i64>().ok() == Some(tmdb)).map(|sh| s(sh, "id")).unwrap_or("");
        let partway: Vec<(i64, i64)> = cx
            .state
            .library
            .iter()
            .filter(|x| !mine.is_empty() && s(x, "show") == mine && logic::resumable(cx.state.progress.get(logic::progress_ref(x))))
            .filter_map(|x| Some((f(x, "season")? as i64, f(x, "episode")? as i64)))
            .collect();
        let next = match front {
            Some((se, ep)) => logic::next_after(seasons, se, ep),
            None if partway.is_empty() => return None, // not started: nothing to spoil yet
            None => Some((1, 1)),
        };
        Some(Shield { next, partway })
    }
    pub fn hides(&self, season: i64, episode: i64) -> bool {
        season > 0 && self.next.is_some_and(|n| (season, episode) > n) && !self.partway.contains(&(season, episode))
    }
}
