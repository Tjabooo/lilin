// House hub extras for owners (ebi 12-20: "quality of life for us owners"):
//   One card ("Good evening, ebi"): today in a line, who's on now, what happened since you looked, quick actions.
//   On now: who is watching or reading at this moment, with how far in they are. Tap one: their Activity.
//   Since you looked: what happened since you last pressed "Caught up" (who watched and read what, who joined,
//     new downloads and feedback), greeted by the time of day. The mark is kept on the account, so a phone and a
//     computer agree.
//   Quick actions: invite someone, message everyone or a few people, without hunting through pages.
//   Tools your way: Arrange moves tiles and tucks the ones you rarely use under "More tools", per owner.
//   Live lines: the Activity and People tiles say what's happening instead of what the page is for.
// Reads /api/activity (owners only) at most every 30 s while the hub is open; renders nothing until it has.
import { T } from './i18n.js';

const FRESH_MS = 30_000;
const PRESENCE_MS = 3 * 60_000; // "here now": seen in the last three minutes (same as People)
const DAY = 86_400_000;
const LOOK_BACK_MAX = 7 * DAY; // "Since you looked" never reaches further back than a week

// "Hannibal S02 E13" → { show: 'Hannibal', ep: 'S02 E13' }; films and books come back as { show: title }.
export function episodeOf(title) {
  const m = /^(.*?)\s+S(\d+)\s*E(\d+)\b/.exec(String(title || ''));
  return m ? { show: m[1], ep: `S${m[2]} E${m[3]}` } : { show: String(title || '').replace(/\s*\((book)\)$/, ''), ep: null };
}
// "Solo Leveling · Chapter 100" → 'Solo Leveling'; "EPUB: Frieren, Ch. 3" → 'Frieren'.
export function seriesOf(detail) {
  return String(detail || '').replace(/^EPUB:\s*/, '').split(/ · |, (?=Ch|Chapter|Kapitel)/)[0].trim();
}
// "Hannibal season 2, episode 13" → 'Hannibal'; "Dune (2021)" stays.
export function downloadOf(detail) {
  return String(detail || '').replace(/\s+season \d+.*$/i, '').replace(/\s*\((SVT Play|book)\)$/, '').trim();
}

// Groups activity events into what each person did: [{ user, name, avatar, id, joined, items: [{ text, n }] , at }].
// Episodes of one show fold into "Hannibal · 4 episodes"; chapters of one series into "Solo Leveling · 3 chapters".
export function digestOf(events, { since, self }) {
  const people = new Map();
  const downloads = new Map();
  let ideas = 0;
  for (const e of events) {
    if (!(e.at >= since) || (self && e.user === self)) continue;
    if (e.action === 'idea') { ideas++; continue; }
    if (e.action === 'download') { const t = downloadOf(e.detail); if (t) downloads.set(t, (downloads.get(t) || 0) + 1); continue; }
    if (!['play', 'finished', 'read', 'joined'].includes(e.action)) continue;
    let p = people.get(e.user);
    if (!p) people.set(e.user, (p = { user: e.user, name: e.name, avatar: e.avatar, id: e.id, joined: false, at: e.at, watch: new Map(), read: new Map() }));
    if (e.action === 'joined') { p.joined = true; continue; }
    if (e.action === 'read') {
      const s = seriesOf(e.detail);
      if (s) { const set = p.read.get(s) || new Set(); set.add(e.detail); p.read.set(s, set); }
      continue;
    }
    const { show, ep } = episodeOf(e.detail);
    if (!show) continue;
    const set = p.watch.get(show) || new Set();
    set.add(ep || show);
    p.watch.set(show, set);
  }
  const list = [...people.values()].map((p) => ({
    user: p.user, name: p.name, avatar: p.avatar, id: p.id, joined: p.joined, at: p.at,
    watched: [...p.watch].map(([show, eps]) => ({ title: show, n: [...eps].filter((x) => x !== show).length })),
    read: [...p.read].map(([series, chs]) => ({ title: series, n: chs.size })),
  })).filter((p) => p.joined || p.watched.length || p.read.length);
  list.sort((a, b) => b.at - a.at);
  return { people: list, downloads: [...downloads].map(([title, n]) => ({ title, n })), ideas };
}

export function createHouseHub({ h, api, toast, people, icon, me, saveMe, rerender, openPerson, go, invite, compose, ago, span }) {
  // An inline SVG in a span (h() sets attributes, not markup).
  const svgIn = (cls, markup) => { const el = h('span', { class: cls, 'aria-hidden': 'true' }); el.innerHTML = markup; return el; };
  const hub = { data: null, at: 0, loading: null, error: null, arranging: false, moreOpen: false, saveTimer: null, pending: null, caughtUp: 0 };
  const settings = () => me()?.settings || {};

  // ---------- data ----------
  function since() {
    const now = Date.now();
    const seen = Number(settings().houseSeen) || 0;
    return Math.max(seen || now - DAY, now - LOOK_BACK_MAX);
  }
  function load(force = false) {
    if (hub.loading) return hub.loading;
    if (!force && hub.data && Date.now() - hub.at < FRESH_MS) return Promise.resolve(false);
    const seen = since();
    const from = Math.min(seen, new Date().setHours(0, 0, 0, 0)); // today's line needs the day from midnight
    hub.loading = api(`/api/activity?since=${from}&limit=1`)
      .then((r) => { hub.data = { people: r.people || [], events: r.events || [], from, seen, serverNow: r.serverNow || Date.now() }; hub.at = Date.now(); hub.error = null; return true; })
      .catch((err) => { hub.error = err.message; return false; })
      .finally(() => { hub.loading = null; });
    return hub.loading;
  }

  // Who's on right now (not the viewer): watching first, then reading.
  function onNow() {
    if (!hub.data) return [];
    const self = me()?.email;
    const skew = (hub.data.serverNow || Date.now()) - hub.at; // the server's clock vs ours when it answered
    const now = Date.now() + skew;
    const out = [];
    for (const p of hub.data.people) {
      if (p.user === self) continue;
      if (p.now && now - p.now.at < 2 * 60_000) out.push({ p, kind: 'watch', n: p.now });
      else if (p.reading && !p.reading.away) out.push({ p, kind: 'read', n: p.reading });
    }
    return out;
  }
  const hereNow = () => (hub.data ? hub.data.people.filter((p) => Date.now() - p.at < PRESENCE_MS).length : null);

  // ---------- live lines on tiles ----------
  function toolLine(route) {
    if (!hub.data) return null;
    if (route === 'house/activity') {
      const on = onNow();
      const watching = on.filter((x) => x.kind === 'watch');
      if (watching.length === 1) return T('{0} is watching {1}', watching[0].p.name, watching[0].n.title);
      if (watching.length > 1) return T('{0} people watching now', watching.length);
      if (on.length === 1) return T('{0} is reading {1}', on[0].p.name, on[0].n.title);
      if (on.length > 1) return T('{0} people reading now', on.length);
      return null;
    }
    if (route === 'house/people') {
      const n = hereNow();
      return n ? (n === 1 ? T('1 person here now') : T('{0} people here now', n)) : null;
    }
    return null;
  }

  // ---------- the house card: greeting, today, on now, since you looked, quick actions ----------
  function greeting() {
    const hr = new Date().getHours();
    const name = (me()?.name || '').split(/\s+/)[0];
    const hi = hr < 5 ? T('Up late') : hr < 12 ? T('Good morning') : hr < 18 ? T('Good afternoon') : T('Good evening');
    return name ? T('{0}, {1}', hi, name) : hi;
  }
  // "Today: 3 people on · 7 plays · 12 chapters read" (everyone, you too), from local midnight.
  function todayLine() {
    if (!hub.data) return T('Checking…');
    const midnight = new Date().setHours(0, 0, 0, 0);
    const who = new Set(), plays = new Set(), reads = new Set();
    for (const e of hub.data.events) {
      if (!(e.at >= midnight)) continue;
      if (e.action === 'play' || e.action === 'finished') { who.add(e.user); if (e.action === 'play') plays.add(e.detail); }
      if (e.action === 'read') { who.add(e.user); reads.add(e.detail); }
    }
    const bits = [
      who.size && (who.size === 1 ? T('1 person on') : T('{0} people on', who.size)),
      plays.size && (plays.size === 1 ? T('1 play') : T('{0} plays', plays.size)),
      reads.size && (reads.size === 1 ? T('1 chapter read') : T('{0} chapters read', reads.size)),
    ].filter(Boolean);
    return bits.length ? T('Today: {0}', bits.join(' · ')) : T('A quiet day so far');
  }
  function whatTheyDid(p) {
    const bits = [];
    if (p.joined) bits.push(T('Joined Lilin'));
    for (const w of p.watched) bits.push(w.n > 1 ? T('{0} · {1} episodes', w.title, w.n) : w.title);
    for (const r of p.read) bits.push(r.n > 1 ? T('{0} · {1} chapters', r.title, r.n) : r.title);
    const shown = bits.slice(0, 3);
    if (bits.length > 3) shown.push(T('{0} more', bits.length - 3));
    return shown.join('  ·  ');
  }
  const chev = () => h('i', { class: 'lrow-chev', 'aria-hidden': 'true' });
  const glyphRow = (glyph, name, what, run) => h('button', { type: 'button', class: 'hub-row', onclick: run },
    h('span', { class: 'hub-row-glyph', 'aria-hidden': 'true' }, glyph),
    h('span', { class: 'hub-row-text' }, h('span', { class: 'hub-row-name' }, name), h('span', { class: 'hub-row-what' }, what)), chev());
  // A small label over a block of rows, with an optional button on its right.
  const kick = (label, extra = null) => h('div', { class: 'hub-kick' }, h('span', {}, label), extra);

  // Who's on right now: one row each, with a live lamp and how far in they are.
  function nowRows() {
    return onNow().map(({ p, kind, n }) => {
      const pct = kind === 'watch'
        ? (n.duration > 0 && n.time != null ? Math.min(100, Math.round((100 * n.time) / n.duration)) : null)
        : (n.percent != null ? Math.round(n.percent) : null);
      const meta = kind === 'watch'
        ? [n.paused ? T('Paused') : n.live ? T('Live TV') : T('Watching'), n.device, n.since && T('for {0}', span(Date.now() - n.since))]
        : [T('Reading'), n.part, n.pages ? T('page {0} of {1}', n.page, n.pages) : null];
      return h('button', { type: 'button', class: `hub-row hub-now${n.paused ? ' is-paused' : ''}`, onclick: () => openPerson(p.user),
        'aria-label': kind === 'watch' ? T('{0} is watching {1}', p.name, n.title) : T('{0} is reading {1}', p.name, n.title) },
        people.face(p, { size: 32 }),
        h('span', { class: 'hub-row-text' },
          h('span', { class: 'hub-row-name' }, h('i', { class: 'hub-live', 'aria-hidden': 'true' }), h('span', { class: 'hub-now-who' }, p.name), h('span', { class: 'hub-now-title' }, n.title)),
          h('span', { class: 'hub-row-what' }, meta.filter(Boolean).join(' · ')),
          pct != null && h('span', { class: 'hub-now-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${pct}%` }))),
        chev());
    });
  }

  function sinceBlock() {
    const seen = hub.data.seen;
    const self = me()?.email;
    const d = digestOf(hub.data.events, { since: seen, self });
    const firstLook = !Number(settings().houseSeen);
    const nothing = !d.people.length && !d.downloads.length && !d.ideas;
    const caughtUp = async (btn) => {
      btn.disabled = true;
      const at = Date.now();
      try {
        await saveMe({ houseSeen: at });
        hub.caughtUp = at;
        hub.data = { ...hub.data, seen: at }; // nothing new from here on
        rerender();
      } catch (err) { btn.disabled = false; toast(err.message); }
    };
    const label = firstLook ? T('In the last day') : T('Since you looked {0}', ago(seen));
    if (nothing) {
      const quiet = hub.caughtUp && Date.now() - hub.caughtUp < 60_000 ? T('All caught up') : firstLook ? T('Nothing new in the last day') : T('Nothing new since you looked {0}', ago(seen));
      return [h('p', { class: 'hub-quiet' }, h('span', { class: 'hub-tick', 'aria-hidden': 'true' }), quiet)];
    }
    const rows = [];
    for (const p of d.people.slice(0, 5)) {
      rows.push(h('button', { type: 'button', class: 'hub-row', onclick: () => openPerson(p.user) },
        people.face(p, { size: 32 }),
        h('span', { class: 'hub-row-text' }, h('span', { class: 'hub-row-name' }, p.name), h('span', { class: 'hub-row-what' }, whatTheyDid(p))), chev()));
    }
    if (d.people.length > 5) rows.push(glyphRow(`+${d.people.length - 5}`, T('{0} more people', d.people.length - 5), T('See everything in Activity'), () => go('house/activity')));
    if (d.downloads.length) {
      const names = d.downloads.slice(0, 3).map((x) => x.title).join(', ') + (d.downloads.length > 3 ? T(' and {0} more', d.downloads.length - 3) : '');
      rows.push(glyphRow(icon('download'), d.downloads.length === 1 ? T('1 new download') : T('{0} new downloads', d.downloads.length), names, () => go('house/downloads')));
    }
    if (d.ideas) rows.push(glyphRow(icon('bulb'), d.ideas === 1 ? T('1 new report or idea') : T('{0} new reports and ideas', d.ideas), T('Open Feedback'), () => go('house/ideas')));
    return [kick(label, h('button', { type: 'button', class: 'chip hub-caught', onclick: (e) => caughtUp(e.currentTarget) },
      h('span', { class: 'hub-tick', 'aria-hidden': 'true' }), T('Caught up'))), h('div', { class: 'hub-rows' }, rows)];
  }

  // Invite someone, message everyone, message someone: three equal buttons at the foot of the card.
  function actions() {
    const G = {
      invite: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.6 3-5.6 6-5.6s5.4 2 6 5.6M18.5 8v6M15.5 11h6"/></svg>',
      all: '<svg viewBox="0 0 24 24"><path d="M4 10v4l3 .5L15 19V5L7 9.5zM18 9.5a3.5 3.5 0 0 1 0 5"/></svg>',
      some: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
    };
    const act = (label, glyph, run) => h('button', { type: 'button', class: 'hub-act', onclick: run }, svgIn('hub-act-glyph', glyph), h('span', {}, label));
    return h('div', { class: 'hub-card-foot hub-acts', role: 'group', 'aria-label': T('Quick actions') },
      act(T('Invite someone'), G.invite, (e) => invite(e.currentTarget)),
      act(T('Message everyone'), G.all, () => compose('all')),
      act(T('Message someone'), G.some, () => compose('some')));
  }

  // On a quiet day: who was here last (not you), so the card says something useful instead of standing empty.
  function recentRows(n) {
    const self = me()?.email;
    return hub.data.people.filter((p) => p.user !== self && p.at).slice(0, n).map((p) => h('button', { type: 'button', class: 'hub-row', onclick: () => openPerson(p.user) },
      people.face(p, { size: 32 }),
      h('span', { class: 'hub-row-text' }, h('span', { class: 'hub-row-name' }, p.name),
        h('span', { class: 'hub-row-what' }, Date.now() - p.at < PRESENCE_MS ? T('Here now') : T('Last here {0}', ago(p.at)))),
      chev()));
  }

  function homeCard() {
    const now = hub.data ? nowRows() : [];
    const quiet = hub.data && !now.length && !digestOf(hub.data.events, { since: hub.data.seen, self: me()?.email }).people.length;
    const recent = quiet ? recentRows(4) : [];
    return h('section', { class: 'hub-card hub-home', 'aria-labelledby': 'hub-home-head' },
      h('div', { class: 'hub-card-head' },
        h('div', { class: 'hub-card-titles' },
          h('h3', { class: 'hub-card-title', id: 'hub-home-head' }, greeting()),
          h('span', { class: 'hub-card-sub' }, todayLine()))),
      now.length > 0 && h('div', { class: 'hub-block' }, kick(T('On now')), h('div', { class: 'hub-rows' }, now)),
      hub.data && h('div', { class: 'hub-block hub-since' }, ...sinceBlock()),
      recent.length > 0 && h('div', { class: 'hub-block' }, kick(T('Recently here')), h('div', { class: 'hub-rows' }, recent)),
      actions());
  }


  // ---------- tools, arranged ----------
  // tools: [{ key, ... }] in the default order. Returns { shown, tucked } after the owner's order and tucks.
  function arranged(tools) {
    const keys = tools.map((t) => t.key);
    const order = (settings().houseOrder || []).filter((k) => keys.includes(k));
    const rest = keys.filter((k) => !order.includes(k));
    const byKey = new Map(tools.map((t) => [t.key, t]));
    // A tool added since the owner arranged slots in after the tool it follows by default.
    const merged = [...order];
    for (const k of rest) {
      const prev = keys[keys.indexOf(k) - 1];
      const at = prev ? merged.indexOf(prev) : -1;
      merged.splice(at + 1, 0, k);
    }
    const hidden = new Set(settings().houseHidden || []);
    const all = merged.map((k) => byKey.get(k));
    return { all, shown: all.filter((t) => !hidden.has(t.key)), tucked: all.filter((t) => hidden.has(t.key)), hidden };
  }
  // Shows at once; saved a moment later, every change since the last save together (a tuck then a move keeps both).
  function persist(patch) {
    const s = me()?.settings;
    if (s) Object.assign(s, patch);
    hub.pending = { ...hub.pending, ...patch };
    clearTimeout(hub.saveTimer);
    hub.saveTimer = setTimeout(() => {
      const send = hub.pending;
      hub.pending = null;
      saveMe(send)
        .then(() => { if (hub.pending) Object.assign(me()?.settings || {}, hub.pending); }) // a change made while this one was saving
        .catch((err) => toast(err.message));
    }, 500);
  }
  function toolsSection(tools, tile, glyph) {
    const { all, shown, tucked, hidden } = arranged(tools);
    const head = h('div', { class: 'hub-head' },
      h('h3', { class: 'set-head', id: 'hub-tools-head' }, T('Tools')),
      h('button', { type: 'button', class: `chip hub-arrange${hub.arranging ? ' is-on' : ''}`, 'aria-pressed': String(hub.arranging),
        onclick: () => { hub.arranging = !hub.arranging; rerender(); } }, hub.arranging ? T('Done') : T('Arrange')));
    if (hub.arranging) {
      const move = (key, by) => {
        const keys = all.map((t) => t.key);
        const i = keys.indexOf(key), j = i + by;
        if (j < 0 || j >= keys.length) return;
        [keys[i], keys[j]] = [keys[j], keys[i]];
        persist({ houseOrder: keys });
        rerender();
        requestAnimationFrame(() => document.querySelector(`.hub-edit[data-key="${key}"] [data-move="${by}"]`)?.focus());
      };
      const tuck = (key) => {
        const next = new Set(hidden);
        if (next.has(key)) next.delete(key); else next.add(key);
        persist({ houseHidden: [...next] });
        rerender();
        requestAnimationFrame(() => document.querySelector(`.hub-edit[data-key="${key}"] .hub-tuck`)?.focus());
      };
      const label = (t) => t.label;
      return h('section', { class: 'hub-sec hub-tools is-arranging', 'aria-labelledby': 'hub-tools-head' }, head,
        h('p', { class: 'hub-note' }, T('Move tools with the arrows. Tucked tools wait under More tools. Only you see this order.')),
        h('ol', { class: 'hub-edit-list' }, all.map((t, i) => h('li', { class: `hub-edit${hidden.has(t.key) ? ' is-tucked' : ''}`, 'data-key': t.key },
          h('span', { class: 'hub-edit-glyph', 'aria-hidden': 'true' }, glyph(t.key)),
          h('span', { class: 'hub-edit-name' }, label(t), hidden.has(t.key) && h('small', {}, T('Under More tools'))),
          h('button', { type: 'button', class: 'hub-btn', 'data-move': '-1', disabled: i === 0, 'aria-label': T('Move {0} up', label(t)), onclick: () => move(t.key, -1) }, '↑'),
          h('button', { type: 'button', class: 'hub-btn', 'data-move': '1', disabled: i === all.length - 1, 'aria-label': T('Move {0} down', label(t)), onclick: () => move(t.key, 1) }, '↓'),
          h('button', { type: 'button', class: `hub-btn hub-tuck${hidden.has(t.key) ? ' is-on' : ''}`, 'aria-pressed': String(hidden.has(t.key)), onclick: () => tuck(t.key) },
            hidden.has(t.key) ? T('Show') : T('Tuck away'))))),
        h('div', { class: 'hub-edit-foot' },
          h('button', { type: 'button', class: 'chip', disabled: !(settings().houseOrder || []).length && !hidden.size,
            onclick: () => { persist({ houseOrder: [], houseHidden: [] }); rerender(); } }, T('Back to the usual order')),
          h('button', { type: 'button', class: 'chip primary', onclick: () => { hub.arranging = false; rerender(); } }, T('Done'))));
    }
    const grid = h('div', { class: 'tool-grid' }, shown.map((t, i) => tile(t, i)));
    if (tucked.length) {
      // Open, the tucked tools come first and the toggle closes the row.
      if (hub.moreOpen) for (const [i, t] of tucked.entries()) grid.append(tile(t, shown.length + i, 'is-tucked'));
      grid.append(h('button', { type: 'button', class: `tool hub-more${hub.moreOpen ? ' is-open' : ''}`, 'aria-expanded': String(hub.moreOpen),
        onclick: () => { hub.moreOpen = !hub.moreOpen; rerender(); } },
        h('span', { class: 'tool-top', 'aria-hidden': 'true' }, h('span', { class: 'tool-ix' }, hub.moreOpen ? '' : `+${tucked.length}`), h('span', { class: 'tool-glyph hub-more-glyph' }, hub.moreOpen ? '−' : '+')),
        h('span', { class: 'set-label' }, hub.moreOpen ? T('Fewer tools') : T('More tools')),
        h('span', { class: 'set-hint' }, hub.moreOpen ? T('Tuck them away again') : tucked.map((t) => t.label).join(', '))));
    }
    return h('section', { class: 'hub-sec hub-tools', 'aria-labelledby': 'hub-tools-head' }, head, grid);
  }

  return { load, toolLine, homeCard, toolsSection, arranging: () => hub.arranging, hereNow };
}
