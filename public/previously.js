// previously: "Last time". Coming back to a show or a half-watched film after ten days or more, a short card
// reminds you where you were before it plays: the last episode you watched (its name and description) and the last
// few lines you heard before you stopped, from the subtitles on the server (GET /api/me/previously,
// src/previously.js; never a line from after the point you stopped at).
//
// Two places: pressing Play / Continue (a Continue watching card, a title page's button, the episode itself) opens
// it as a sheet first, with Continue (plays) and Not now (closes); a show's or film's page shows it as a card under
// the buttons, with Continue and Skip (puts the card away). Once per title and visit: after the page's card has
// been seen, Play just plays. Settings → Watching turns it off (`recap`, per account).
import { T } from './i18n.js';

export const STALE_DAYS = 10;
const DAY = 86400000;
const WAIT_MS = 2500; // a slow answer never holds Play up for longer than this

// Away from it long enough for the card? at: when it was last touched (ms).
export const isStale = (at, now = Date.now()) => Number(at) > 0 && now - Number(at) >= STALE_DAYS * DAY;
// "12 days ago", "3 weeks ago", "4 months ago", "over a year ago".
export function agoText(days) {
  if (days < 14) return T('{0} days ago', days);
  if (days < 63) return T('{0} weeks ago', Math.round(days / 7));
  if (days < 365) return T('{0} months ago', Math.max(2, Math.round(days / 30.4)));
  return days < 730 ? T('over a year ago') : T('{0} years ago', Math.floor(days / 365));
}
// Is there anything worth a card? data: the server's answer; target: what the app knows about the title.
export const worthShowing = (data, target) => Boolean(data && data.days >= STALE_DAYS
  && (data.lines?.length || data.overview || (data.type !== 'tv' && target?.overview)));

const SEEN_KEY = 'lilin:last-time-seen', SKIPPED_KEY = 'lilin:last-time-skipped';
const stored = (k) => { try { return new Set(JSON.parse(globalThis.sessionStorage?.getItem(k) || '[]')); } catch { return new Set(); } };
const store = (k, set) => { try { globalThis.sessionStorage?.setItem(k, JSON.stringify([...set].slice(-200))); } catch { /* private mode */ } };

// deps: h, icon, api, prefs(), saveMe, toggle, art(src) (a 16:9 picture box), episodeLabel({ season, episode }),
// showSheet(node, onClosed) (opens the small sheet with the card in it), closeSheet(),
// target(f): what "Last time" would be about for a video about to play, or null:
//   { id, key | ref, at, title, overview?, art?, next? ({ season, episode } of what Play starts), left? (minutes) }
export function createPreviously({ h, icon, api, prefs, saveMe, toggle, art, episodeLabel, showSheet, closeSheet, target }) {
  const answers = new Map(); // id -> { at, promise, data }
  const seen = stored(SEEN_KEY), skipped = stored(SKIPPED_KEY);
  let waiting = false;
  const on = () => prefs().recap !== false;

  function ask(t) {
    const hit = answers.get(t.id);
    if (hit && hit.at === t.at) return hit;
    const entry = { at: t.at, data: undefined, promise: null };
    entry.promise = api(`/api/me/previously?${t.key ? `key=${encodeURIComponent(t.key)}` : `ref=${encodeURIComponent(t.ref)}`}`)
      .then((r) => r.previously || null, () => null).then((d) => { entry.data = d; return d; });
    answers.set(t.id, entry);
    return entry;
  }
  const markSeen = (id) => { seen.add(id); store(SEEN_KEY, seen); };

  const minutes = (s) => Math.max(1, Math.round(s / 60));
  // Where they were in it, in words.
  function whereLine(d, t) {
    if (d.stoppedAt > 0) {
      const left = d.duration > d.stoppedAt ? minutes(d.duration - d.stoppedAt) : null;
      return left ? T('You stopped {0} min in, with {1} min left.', minutes(d.stoppedAt), left) : T('You stopped {0} min in.', minutes(d.stoppedAt));
    }
    if (d.type === 'tv' && d.finished) return t.next ? T('You watched it to the end. Next is {0}.', episodeLabel(t.next)) : T('You watched it to the end.');
    return null;
  }

  // The card's inside, the same in the sheet and on the page.
  function body(t, d, { heading, onPage = false }) {
    const tv = d.type === 'tv' && d.season != null;
    const overview = tv ? d.overview : onPage ? '' : t.overview; // a film's own page already has its description
    const picture = tv ? d.still : t.art;
    const where = whereLine(d, t);
    return [
      h('p', { class: 'ph-kick prev-kick' }, T('Last time'), h('span', { class: 'prev-ago' }, ` · ${agoText(d.days)}`)),
      heading,
      h('div', { class: 'prev-ep' },
        picture && h('div', { class: 'prev-art', 'aria-hidden': 'true' }, art(picture)),
        h('div', { class: 'prev-ep-text' },
          tv && h('p', { class: 'prev-ep-no' }, episodeLabel(d)),
          tv && d.name && h('p', { class: 'prev-ep-name' }, d.name),
          where && h('p', { class: 'prev-where' }, where))),
      overview && h('p', { class: 'prev-overview' }, overview),
      d.lines?.length > 0 && h('figure', { class: 'prev-lines' },
        h('figcaption', {}, T('The last lines you heard')),
        h('blockquote', { lang: d.lang || null }, d.lines.map((l) => h('p', {}, l.text)))),
    ];
  }

  // Pressing Play: true = "Last time" takes it from here (the video starts from its Continue, or straight away
  // when there's nothing to remind of). play(opts): starts the video; { replace: true } swaps the sheet for it.
  function intercept(f, opts, play) {
    if (!on() || Object.keys(opts || {}).length) return false;
    if (waiting) return true; // a second press while the first is being answered
    const t = target(f);
    if (!t || !isStale(t.at) || seen.has(t.id)) return false;
    waiting = true;
    const entry = ask(t);
    let late = false;
    const timer = setTimeout(() => { late = true; waiting = false; play({}); }, WAIT_MS);
    entry.promise.then((d) => {
      if (late) return;
      clearTimeout(timer);
      waiting = false;
      if (!worthShowing(d, t)) { play({}); return; }
      markSeen(t.id);
      const go = h('button', { type: 'button', class: 'chip primary prev-go', onclick: () => play({ replace: true }) }, icon('play'), T('Continue'));
      showSheet(h('div', { class: 'prev prev-sheet' },
        ...body(t, d, { heading: h('h2', { id: 'picker-title', class: 'cm-title' }, t.title) }).filter(Boolean),
        h('div', { class: 'prev-actions' }, go, h('button', { type: 'button', class: 'chip', onclick: () => closeSheet() }, T('Not now')))), go);
    });
    return true;
  }

  // On a show's or film's page, under its buttons: the same reminder as a card. t: as target() gives it;
  // play(button): what the page's own Play does. Its room is held while the answer is on its way, so the page
  // doesn't jump when it lands.
  function pageCard(t, play) {
    if (!on() || !t || !play || !isStale(t.at) || skipped.has(t.id)) return null;
    const entry = ask(t);
    // A film's page already tells what it's about: its card needs lines to be worth the room.
    const worth = (d) => worthShowing(d, t) && (d.season != null || d.lines?.length > 0);
    if (entry.data !== undefined && !worth(entry.data)) return null;
    const card = h('section', { class: 'page-section prev prev-card', 'aria-label': T('Last time') });
    const fill = (d) => {
      if (!worth(d)) { card.remove(); return; }
      markSeen(t.id); // the page said it: Play doesn't say it again
      card.classList.remove('is-loading');
      card.replaceChildren(...body(t, d, { heading: null, onPage: true }).filter(Boolean),
        h('div', { class: 'prev-actions' },
          h('button', { type: 'button', class: 'chip primary prev-go', onclick: (e) => { play(e.currentTarget); card.remove(); } }, icon('play'), T('Continue')),
          h('button', { type: 'button', class: 'chip', onclick: () => { skipped.add(t.id); store(SKIPPED_KEY, skipped); card.remove(); } }, T('Skip'))));
    };
    if (entry.data !== undefined) fill(entry.data);
    else {
      card.classList.add('is-loading');
      card.append(h('p', { class: 'ph-kick prev-kick' }, T('Last time')), h('div', { class: 'prev-skel', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
      entry.promise.then((d) => { if (card.isConnected) fill(d); });
    }
    return card;
  }

  // Settings → Watching.
  function settings(settingsRow, rerender) {
    return settingsRow(T('“Last time” recap'),
      T('Back to a show or film after {0} days or more? A short reminder shows before it plays: the last episode you watched and the last lines you heard.', STALE_DAYS),
      toggle(on(), (v) => saveMe({ recap: v }).then(rerender, rerender), T('“Last time” recap')));
  }

  return { intercept, pageCard, settings };
}
