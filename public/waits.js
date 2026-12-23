// "Get it when it's out" (src/waits.js on the server): when Play or Download can't get something (it isn't out yet,
// nobody is sharing it, no copy has turned up), the page says which, in calm words, and offers one tap to wait for it.
// Lilin then looks again on its own schedule, downloads it the moment a healthy copy appears and sends a notification
// that opens it ready to play.
//
// Where it shows: the Getting it ready screen (getting-ready.js draws it; app.js asks here), the title page (a note
// under the buttons: your wait for it, or what Lilin found the last time anyone tried), unaired episodes' ⋯ menus,
// and You → Waiting for (everything you wait for; owners see everyone's too).
//
// waitWords() and waitLine() are pure (tests/waits-ui.test.mjs); createWaits() keeps the person's waits and draws.
import { T, locale } from './i18n.js';
import { createField } from './wait-field.js'; // the AT Field on You → Waiting for

const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dateOf = (iso) => new Date(`${iso}T12:00:00`);
export const dayText = (iso) => (isIso(iso) ? dateOf(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: dateOf(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '');
export const targetKey = ({ type, tmdbId, season = null, episode = null }) => (type === 'movie' ? `movie:${Number(tmdbId)}`
  : ['tv', Number(tmdbId), Number(season), ...(episode != null ? [Number(episode)] : [])].join(':'));
const pad = (n) => String(n).padStart(2, '0');
export const whatOf = (w) => (w.type === 'tv' ? (w.episode != null ? `S${pad(w.season)} E${pad(w.episode)}` : T('Season {0}', w.season)) : '');

// The words for why it can't play now. reason: 'not-out' | 'no-seeders' | 'not-found' | 'stalled'; date: YYYY-MM-DD.
// Returns { head, sub } (head: the line itself, sub: what waiting does).
export function waitWords(reason, date = null) {
  if (reason === 'not-out') {
    const day = dayText(date);
    return { head: day ? T('Not out yet · comes out {0}', day) : T('Not out yet · no release date'),
      sub: T('Lilin can get it the day it comes out and tell you when it’s ready.') };
  }
  const sub = T('Lilin can keep looking and get it the moment someone shares a good copy.');
  if (reason === 'stalled') return { head: T('Its download went quiet: nobody’s sharing it right now'), sub };
  if (reason === 'no-seeders') return { head: T('Out, but nobody’s sharing it right now'), sub };
  return { head: T('Out, but no good copy has turned up yet'), sub };
}

// "in 40 min", "in 3 h", "tomorrow", "on 9 Jan": when Lilin looks next.
export function nextLook(at, now = Date.now()) {
  const ms = at - now;
  if (!(ms > 60e3)) return T('any minute');
  if (ms < 3600e3) return T('in {0} min', Math.round(ms / 60e3));
  if (ms < 20 * 3600e3) return T('in {0} h', Math.round(ms / 3600e3));
  const d = new Date(at), t = new Date(now); t.setDate(t.getDate() + 1);
  if (d.toDateString() === t.toDateString()) return T('tomorrow');
  return T('on {0}', d.toLocaleDateString(locale, { day: 'numeric', month: 'short' }));
}

// One line about a wait for the list and the title page.
export function waitLine(w, now = Date.now()) {
  if (w.state === 'here') return T('It’s here. Tap Play.');
  if (w.state === 'coming') return T('Found a good copy · downloading now');
  if (w.state === 'gave-up') return T('Nobody shared a good copy for two months, so Lilin stopped looking');
  if (w.reason === 'not-out') {
    const day = dayText(w.date);
    return day ? T('Comes out {0} · Lilin looks that day', day) : T('No release date yet · Lilin checks every day');
  }
  const why = w.reason === 'stalled' || w.reason === 'no-seeders' ? T('Nobody’s sharing it yet') : T('No good copy yet');
  return w.nextCheck ? T('{0} · next look {1}', why, nextLook(w.nextCheck, now)) : why;
}

// deps: h, icon, api, jsonPost, toast, me() (the signed-in person), canWait() (may download), openTitle(t, opener),
// ago(ms), onChange() (the waits changed: redraw what shows them).
export function createWaits({ h, icon, api, jsonPost, toast, me, canWait, openTitle, ago, onChange = () => {}, notice = null }) {
  const view = { mine: null, everyone: null, loading: null, at: 0 };
  const titles = new Map(); // "movie:603" -> { at, promise }: the title page's look (/api/waits/title)
  const drawn = new Set();  // buttons and notes on screen, redrawn when the waits change
  function changed() {
    for (const node of drawn) { if (!node.isConnected) drawn.delete(node); else node._update(); }
    onChange();
  }

  function load(force = false) {
    if (view.loading && !force) return view.loading;
    if (!force && view.mine && Date.now() - view.at < 30_000) return Promise.resolve(view.mine);
    const owner = Boolean(me()?.isOwner);
    view.loading = api(`/api/waits${owner ? '?all=1' : ''}`).then((d) => {
      view.mine = d.waits || []; view.everyone = owner ? d.everyone || [] : null; view.at = Date.now(); view.error = null;
      return view.mine;
    }).catch((err) => { view.error = err.message; return view.mine || []; }).finally(() => { view.loading = null; });
    return view.loading;
  }
  // A live update (/api/events 'waits') or a wait made or cancelled here.
  async function refresh() {
    titles.clear();
    await load(true);
    changed();
  }

  const mineFor = (target) => (view.mine || []).find((w) => w.key === targetKey(target) && w.state !== 'gave-up') || null;
  function titleLook(type, tmdbId, { fresh = false } = {}) {
    const key = `${type}:${tmdbId}`;
    const hit = titles.get(key);
    if (hit && !fresh && Date.now() - hit.at < 60_000) return hit.promise;
    const promise = api(`/api/waits/title?type=${type}&tmdbId=${encodeURIComponent(tmdbId)}`).catch(() => null);
    titles.set(key, { at: Date.now(), promise });
    return promise;
  }
  // What Lilin last found for exactly this (a dead pick's retry, someone else's Play), or null.
  async function verdictFor(target, opts) {
    const look = await titleLook(target.type, target.tmdbId, opts);
    return look?.verdicts?.[targetKey(target)] || null;
  }

  // target: { type, tmdbId, season?, episode? }; why: { reason?, checked? } from the Play that just looked.
  async function waitFor(target, why = {}) {
    if (!canWait()) { toast(T('Lilin can’t download for you, so it can’t get this when it’s out.')); return null; }
    try {
      const { wait } = await api('/api/waits', jsonPost({ ...target, ...why }));
      view.mine = [wait, ...(view.mine || []).filter((w) => w.id !== wait.id)];
      titles.clear();
      toast(wait.reason === 'not-out' ? T('Lilin will get it when it’s out and tell you.') : T('Lilin will keep looking and tell you when it’s here.'));
      changed();
      return wait;
    } catch (err) { toast(err.message || T('That didn’t work. Try again.')); return null; }
  }
  async function cancel(w) {
    try {
      await api(`/api/waits/${encodeURIComponent(w.id)}/cancel`, jsonPost({}));
      view.mine = (view.mine || []).filter((x) => x.id !== w.id);
      if (view.everyone) view.everyone = view.everyone.filter((x) => x.id !== w.id);
      titles.clear();
      toast(T('Stopped waiting for {0}', w.title));
      changed();
      return true;
    } catch (err) { toast(err.message || T('That didn’t work. Try again.')); return false; }
  }

  // The little picture beside a wait: a calendar leaf with the day for "not out yet", an empty ring of peers for
  // "nobody's sharing", a lit ring while it downloads, a tick once it's here.
  function mark(reason, date, state = 'waiting') {
    if (state === 'here') return h('span', { class: 'wt-mark is-here', 'aria-hidden': 'true' }, icon('check'));
    if (reason === 'not-out' && state === 'waiting' && isIso(date)) {
      const d = dateOf(date);
      return h('span', { class: 'wt-mark wt-leaf', 'aria-hidden': 'true' },
        h('small', {}, d.toLocaleDateString(locale, { month: 'short' }).replace('.', '')), h('b', {}, String(d.getDate())));
    }
    const lit = state === 'coming';
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 40 40');
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 - Math.PI / 2;
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', (20 + Math.cos(a) * 14).toFixed(2)); c.setAttribute('cy', (20 + Math.sin(a) * 14).toFixed(2)); c.setAttribute('r', '3');
      c.setAttribute('class', lit && i % 2 === 0 ? 'wt-peer is-lit' : 'wt-peer');
      svg.append(c);
    }
    const you = document.createElementNS(ns, 'circle');
    you.setAttribute('cx', '20'); you.setAttribute('cy', '20'); you.setAttribute('r', '4.5'); you.setAttribute('class', 'wt-you');
    svg.append(you);
    return h('span', { class: `wt-mark wt-ring${lit ? ' is-coming' : ''}${reason === 'not-out' ? ' is-soon' : ''}`, 'aria-hidden': 'true' }, svg);
  }

  // The button: "Get it when it's out", and once pressed "Waiting for it" with a way back. lead: the gold one.
  // why(): the reason to send (from the Play that just looked), when known.
  function button(target, { lead = false, why = () => ({}) } = {}) {
    const go = h('button', { type: 'button', class: `${lead ? 'play-btn action-btn' : 'chip'} wt-get`, 'data-act': 'wait' });
    const off = h('button', { type: 'button', class: 'link-btn wt-cancel' }, T('Cancel wait'));
    const root = h('span', { class: 'wt-button' }, go, off);
    let busy = false;
    go.addEventListener('click', async () => {
      if (busy || mineFor(target)) return;
      busy = true; root._update();
      await waitFor(target, why());
      busy = false; root._update();
    });
    off.addEventListener('click', async () => {
      const w = mineFor(target);
      if (!w || busy) return;
      busy = true; root._update();
      await cancel(w);
      busy = false; root._update();
    });
    root._update = () => {
      const w = mineFor(target);
      go.replaceChildren(icon(w ? 'check' : 'bell'), h('span', {}, w ? (w.state === 'coming' ? T('Found it · downloading') : T('Waiting for it')) : busy ? T('One moment…') : T('Get it when it’s out')));
      go.setAttribute('aria-pressed', String(Boolean(w)));
      go.setAttribute('aria-disabled', String(busy || Boolean(w)));
      go.classList.toggle('is-waiting', Boolean(w));
      off.hidden = !w || w.state === 'here';
    };
    root._update();
    drawn.add(root);
    return root;
  }

  // The title page's note: your wait for this title, else what the last look found (said before anyone presses Play),
  // else for a show you're caught up on, the next episode's day with the button. caughtUp: no Play for the next
  // episode (it hasn't aired); unreleased: a film not out (its own line and button live in app.js filmActions).
  // Fills in when the server answers; empty = nothing to say.
  function titleNote(t, { caughtUp = false, unreleased = false } = {}) {
    const box = h('div', { class: 'wt-note', hidden: true, role: 'status' });
    if (t?.id == null || !['movie', 'tv'].includes(t.type)) return box;
    const paint = (look) => {
      const mine = (view.mine || []).filter((w) => w.type === t.type && w.tmdbId === Number(t.id) && w.state !== 'gave-up');
      const rows = [];
      for (const w of mine) {
        const what = whatOf(w);
        rows.push(h('div', { class: `wt-row is-${w.state}` }, mark(w.reason, w.date, w.state),
          h('div', { class: 'wt-text' },
            h('p', { class: 'wt-head' }, w.state === 'here' ? T('Here: {0}', what || w.title) : what ? T('Waiting for {0}', what) : T('Waiting for it')),
            h('p', { class: 'wt-sub' }, waitLine(w))),
          w.state !== 'here' && h('button', { type: 'button', class: 'link-btn wt-cancel', onclick: () => cancel(w) }, T('Cancel'))));
      }
      if (!rows.length && look && canWait()) {
        // Nobody waits for it, but the last look found nothing: say so up front, Play still there to try again.
        const key = t.type === 'movie' ? targetKey({ type: 'movie', tmdbId: t.id }) : null;
        const v = key && look.verdicts?.[key];
        if (v && v.reason !== 'not-out' && !unreleased) {
          const words = waitWords(v.reason, v.date);
          rows.push(h('div', { class: 'wt-row is-verdict' }, mark(v.reason, v.date),
            h('div', { class: 'wt-text' }, h('p', { class: 'wt-head' }, words.head),
              h('p', { class: 'wt-sub' }, T('Lilin looked {0}. Play tries again; or wait for it.', ago(v.at)))),
            button({ type: 'movie', tmdbId: t.id }, { why: () => ({ reason: v.reason, checked: true }) })));
        }
        if (t.type === 'tv' && caughtUp && look.next?.airDate) {
          const n = look.next;
          const target = { type: 'tv', tmdbId: t.id, season: n.season, episode: n.episode };
          rows.push(h('div', { class: 'wt-row is-next' }, mark('not-out', n.airDate),
            h('div', { class: 'wt-text' }, h('p', { class: 'wt-head' }, T('Next: {0} airs {1}', `S${pad(n.season)} E${pad(n.episode)}`, dayText(n.airDate))),
              h('p', { class: 'wt-sub' }, T('Get it the day it airs, with a notification when it’s ready.'))),
            button(target)));
        }
      }
      box.replaceChildren(...rows);
      box.hidden = !rows.length;
    };
    let last = null;
    const fetchAndPaint = () => Promise.all([load(), titleLook(t.type, t.id)]).then(([, look]) => { last = look; paint(look); }).catch(() => {});
    paint(null);
    fetchAndPaint();
    box._update = () => { paint(last); fetchAndPaint(); };
    drawn.add(box);
    return box;
  }

  // ⋯ items for an episode that hasn't aired (app.js episode rows).
  function episodeItem(t, season, episode) {
    if (!canWait() || t?.id == null) return null;
    const target = { type: 'tv', tmdbId: t.id, season, episode };
    const w = mineFor(target);
    return w ? [icon('bell'), T('Waiting for it · cancel'), () => cancel(w)] : [icon('bell'), T('Get it when it’s out'), () => waitFor(target)];
  }
  const waitingFor = (target) => Boolean(mineFor(target));

  // You → Waiting for: the field (wait-field.js) on top, then the same waits as a list.
  function page() {
    const body = h('div', { class: 'wt-body' });
    const field = createField({ h, onPick: (w) => {
      const row = [...body.querySelectorAll('.wt-item')].find((el) => el.dataset.wait === String(w.id));
      if (!row) return;
      row.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      row.classList.remove('is-picked'); void row.offsetWidth; row.classList.add('is-picked');
    } });
    const root = h('div', { class: 'wt-page' }, field.root, body);
    const draw = () => {
      const mine = view.mine;
      field.set(mine, Boolean(view.error));
      if (mine == null) {
        body.replaceChildren(view.error && notice ? notice(T('Couldn’t load this'), view.error, () => { view.error = null; draw(); load(true).then(draw); }) : h('p', { class: 'set-hint' }, T('Loading…')));
        return;
      }
      const intro = h('p', { class: 'set-hint wt-intro' }, T('When something can’t play yet, Lilin can wait for it: it looks again on its own, downloads it the moment a good copy is out and sends you a notification. Press “Get it when it’s out” on the title.'));
      const order = { coming: 0, waiting: 1, here: 2, 'gave-up': 3 };
      const sorted = (list) => [...list].sort((a, b) => order[a.state] - order[b.state] || (a.nextCheck || Infinity) - (b.nextCheck || Infinity));
      const section = (title, list, others = false) => list.length > 0 && h('section', { class: 'set-group wt-group' },
        title && h('h3', { class: 'set-head' }, title),
        h('ul', { class: 'wt-list' }, sorted(list).map((w) => item(w, others))));
      const parts = [mine.length ? section(null, mine) : h('p', { class: 'wt-none' }, T('You’re not waiting for anything.')), intro];
      if (view.everyone?.length) parts.push(section(T('Everyone else’s'), view.everyone, true));
      body.replaceChildren(...parts.filter(Boolean));
    };
    root._update = draw;
    draw();
    load().then(draw);
    drawn.add(root);
    return root;
  }
  function item(w, others) {
    const what = whatOf(w);
    const open = (e) => openTitle({ type: w.type, id: w.tmdbId, title: w.title, year: w.year, poster: w.poster, backdrop: w.backdrop }, e.currentTarget, w);
    const art = w.poster ? h('img', { class: 'wt-poster', src: w.poster, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'wt-poster', 'aria-hidden': 'true' });
    return h('li', { class: `wt-item is-${w.state}`, 'data-wait': w.id },
      h('button', { type: 'button', class: 'wt-open', onclick: open, 'aria-label': T('Open {0}', w.title) }, art, mark(w.reason, w.date, w.state)),
      h('div', { class: 'wt-text' },
        h('p', { class: 'wt-head' }, h('span', { class: 'wt-title' }, w.title), what && h('span', { class: 'wt-what' }, what)),
        h('p', { class: 'wt-sub' }, waitLine(w)),
        h('p', { class: 'wt-meta' }, [others && w.who?.name, w.auto ? T('Lilin started this when a download went quiet') : null, T('Since {0}', ago(w.created))].filter(Boolean).join(' · '))),
      h('div', { class: 'wt-actions' },
        w.state === 'here' ? h('button', { type: 'button', class: 'play-btn wt-play', onclick: open }, icon('play'), h('span', {}, T('Play')))
          : h('button', { type: 'button', class: 'chip wt-cancel-chip', onclick: () => cancel(w), 'aria-label': T('Stop waiting for {0}', w.title) }, T('Cancel'))));
  }
  function summary() {
    const list = view.mine;
    if (!list) return null;
    const open = list.filter((w) => w.state === 'waiting' || w.state === 'coming');
    const here = list.filter((w) => w.state === 'here').length;
    if (!open.length && !here) return T('Nothing right now');
    return [open.length && (open.length === 1 ? T('1 waiting') : T('{0} waiting', open.length)), here && (here === 1 ? T('1 is here') : T('{0} are here', here))].filter(Boolean).join(' · ');
  }

  return { load, refresh, waitFor, cancel, button, titleNote, titleLook, verdictFor, episodeItem, waitingFor, mineFor, mark, page, summary, words: waitWords };
}
