// spoilers: the spoiler shield. In a show you've started, episodes past your next one keep their picture and
// description (and, if you choose so, their name) hidden until you get there: a soft blur and a small "Hidden until
// you get there", never a black box. Tapping one shows just that episode, for this visit. Shows you haven't started
// hide nothing, and neither do specials (nobody can say where in the story they belong).
//
// The line: everything up to the furthest episode you've finished is yours; the one after it is your next episode
// and stays fully visible (it's the one you're about to press, Continue watching and Up next already name it, and
// its description is written for people who haven't seen it). An episode you're partway through is visible too.
// Everything later is hidden.
//
// Where it applies: the episode list on a show's page, the Episode ratings grid (names only: the colours stay),
// lines found by quote search, and Continue watching / Up next when they'd show an episode past your next one (a gap
// in what's on the server). Settings → Watching: "Hide spoilers for episodes you haven't seen" (per account,
// `spoilers`: 'off' unless turned on, 'on' pictures and descriptions, 'titles' names too). Reviews' own "Contains spoilers" mark is a
// different thing (the writer's warning about the whole title) and is left exactly as it is.
import { T } from './i18n.js';

// ---------- the line (pure) ----------
export const LEVELS = ['on', 'titles', 'off'];
export const levelOf = (prefs) => (LEVELS.includes(prefs?.spoilers) ? prefs.spoilers : 'off');

const order = (a, b) => (a.season - b.season) || (a.episode - b.episode);
const isAfter = (a, b) => order(a, b) > 0;
const regular = (e) => e && Number.isInteger(e.season) && e.season > 0 && Number.isInteger(e.episode);

// The furthest regular-season episode finished: seen = ["1:1", "1:2"], finished = the last one played to the end
// ({ season, episode }), either may be missing. null = none yet.
export function watchedFront(seen = [], finished = null) {
  let front = null;
  const take = (e) => { if (regular(e) && (!front || isAfter(e, front))) front = { season: e.season, episode: e.episode }; };
  for (const tag of seen || []) { const m = /^(\d+):(\d+)$/.exec(String(tag)); if (m) take({ season: Number(m[1]), episode: Number(m[2]) }); }
  take(finished);
  return front;
}

// The episode that comes after `front`, as far as the seasons are known ([{ number, first, count }]: where a
// season's numbering starts, 1 unless it's an anime counted straight through, and how many episodes it has):
// the next number, or the first of the next season when `front` was its season's last. skip(season, episode):
// episodes passed over (Skip filler). No front: the show's first episode.
export function nextAfter(front, seasons = [], skip = null) {
  const list = (seasons || []).filter((s) => s && s.number > 0).sort((a, b) => a.number - b.number);
  const of = (n) => list.find((s) => s.number === n);
  let cur = front ? { season: front.season, episode: front.episode + 1 }
    : { season: list[0]?.number ?? 1, episode: list[0]?.first || 1 };
  for (let i = 0; i < 2000; i++) {
    const se = of(cur.season);
    if (se?.count > 0 && cur.episode > (se.first || 1) + se.count - 1) {
      const later = list.find((s) => s.number > cur.season);
      if (!later) return cur; // past the last episode anyone knows of: nothing later to hide
      cur = { season: later.number, episode: later.first || 1 };
      continue;
    }
    if (skip?.(cur.season, cur.episode)) { cur = { season: cur.season, episode: cur.episode + 1 }; continue; }
    return cur;
  }
  return cur;
}

// One show's shield. seen / finished: as watchedFront. partial: episodes partway through ([{ season, episode }]).
// current: the episode playing right now (it counts as reached). → { started, front, next, hidden(season, episode) }.
export function shieldFor({ seen = [], finished = null, partial = [], seasons = [], current = null, skip = null } = {}) {
  const done = watchedFront(seen, finished);
  const front = regular(current) && (!done || isAfter(current, done)) ? { season: current.season, episode: current.episode } : done;
  const mid = new Set((partial || []).filter(regular).map((e) => `${e.season}:${e.episode}`));
  const started = Boolean(front) || mid.size > 0;
  const next = nextAfter(front, seasons, skip);
  const hidden = (season, episode) => started && regular({ season, episode })
    && isAfter({ season, episode }, next) && !mid.has(`${season}:${episode}`);
  return { started, front, next, hidden };
}

// ---------- on the page ----------
const SHOWN_KEY = 'lilin:spoilers-shown';
const SMALL = /\/t\/p\/(?:w\d+|original)\//; // TMDB picture sizes

// deps: h, icon, prefs() (the account's settings), saveMe(patch), select(options, value, onChange, label),
// facts(key) → { seen, finished, partial, seasons } for a show ("tv:1399") from what the app knows.
export function createSpoilers({ h, icon, prefs, saveMe, select, facts }) {
  // Episodes shown by a tap ("tv:1399|2:5"), for this visit (the tab's session).
  let shown;
  const shownSet = () => {
    if (!shown) { try { shown = new Set(JSON.parse(globalThis.sessionStorage?.getItem(SHOWN_KEY) || '[]')); } catch { shown = new Set(); } }
    return shown;
  };
  const level = () => levelOf(prefs());
  const on = () => level() !== 'off';

  // Views asked for while one list is drawn share their answer (a 1200-episode season asks once, not per row).
  const memo = new Map();
  let clearing = false;
  function view(key, extra = null) {
    const lvl = level();
    if (lvl === 'off' || !/^tv:\d+$/.test(String(key || ''))) return { started: false, hides: () => false, reveal: () => {} };
    let shield = extra ? null : memo.get(key);
    if (!shield) {
      shield = shieldFor({ ...facts(key), ...(extra || {}) });
      if (!extra) {
        memo.set(key, shield);
        if (!clearing) { clearing = true; setTimeout(() => { memo.clear(); clearing = false; }, 0); }
      }
    }
    return {
      started: shield.started,
      // false, or what's hidden: the picture and the description always, the name when the setting says so.
      hides: (season, episode) => (shield.hidden(season, episode) && !shownSet().has(`${key}|${season}:${episode}`) ? { title: lvl === 'titles' } : false),
      reveal: (season, episode) => {
        const set = shownSet();
        set.add(`${key}|${season}:${episode}`);
        try { globalThis.sessionStorage?.setItem(SHOWN_KEY, JSON.stringify([...set].slice(-400))); } catch { /* private mode */ }
        memo.clear();
      },
    };
  }

  // A picture, softened: its own small version blown up (so the sharp one isn't even fetched), blurred, with a
  // small mark over it. art: a .wide-art (or any box with an <img> in it).
  function veil(art, { mark = true } = {}) {
    if (!art) return art;
    art.classList.add('sp-veiled');
    for (const img of art.querySelectorAll('img')) {
      if (SMALL.test(img.getAttribute('src') || '')) img.src = img.getAttribute('src').replace(SMALL, '/t/p/w92/');
      img.removeAttribute('srcset'); img.removeAttribute('sizes');
    }
    if (mark) art.append(h('span', { class: 'sp-veil', 'aria-hidden': 'true' }, h('span', {}, icon('eyeOff'), T('Hidden'))));
    return art;
  }

  // In place of a description: says why it's missing, and shows the episode when pressed.
  const note = (reveal, label) => h('button', { type: 'button', class: 'sp-note', 'aria-label': label || T('Hidden until you get there. Show it anyway'),
    onclick: (e) => { e.stopPropagation(); reveal(); } },
  h('strong', {}, T('Hidden until you get there')), h('small', {}, T('Tap to show')));

  // A row whose picture is a button (an episode's Play): while hidden, the first press shows it instead of playing.
  function guard(row, sel, reveal, label) {
    const btn = row.querySelector(sel);
    if (btn && label) btn.setAttribute('aria-label', label);
    row.classList.add('is-spoiler');
    row.addEventListener('click', (e) => {
      if (!e.target.closest?.(sel)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      reveal();
    }, true);
    return row;
  }

  // Settings → Watching.
  function settings(settingsRow, rerender) {
    const lvl = level();
    return settingsRow(T('Hide spoilers for episodes you haven’t seen'),
      lvl === 'off' ? T('Nothing is hidden. Episode lists show every picture and description.')
        : lvl === 'titles' ? T('In shows you’ve started, episodes after your next one keep their picture, description and name hidden until you get there. Tap one to show it.')
          : T('In shows you’ve started, episodes after your next one keep their picture and description hidden until you get there. Tap one to show it.'),
      select([['on', T('Pictures and descriptions')], ['titles', T('Episode names too')], ['off', T('Off')]], lvl,
        (v) => saveMe({ spoilers: v }).then(rerender, rerender), T('Hide spoilers for episodes you haven’t seen')));
  }

  return { level, on, view, veil, note, guard, settings };
}
