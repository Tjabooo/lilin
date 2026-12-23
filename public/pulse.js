// Pulse (House → Pulse): how playback went for everyone, so the owners see a bad night before anyone complains.
// The numbers come from /api/pulse (src/pulse.js; what counts as smooth, bumpy or rough is in src/pulse-rules.js):
// a health score for the last 24 hours and 7 days, one mark per session, the rough sessions in plain words, and
// where they pile up (device, what was sent, at home or away). Also the words for the drives' fill forecast
// (src/disk-forecast.js) that House and Storage show next to a drive. app.js passes in its helpers.
import { T, locale } from './i18n.js';

const DAY = 86400000;
export const LEVELS = ['smooth', 'bumpy', 'rough'];

// ---- pure: the words (tests/pulse.test.mjs) ----
export function spanText(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return T('{0} s', s);
  const m = Math.floor(s / 60);
  return s % 60 && m < 10 ? T('{0} min {1} s', m, s % 60) : T('{0} min', m);
}
export const levelName = (level) => (level === 'rough' ? T('Rough') : level === 'bumpy' ? T('Bumpy') : T('Smooth'));
export function deviceName(device) {
  return device === 'iphone' ? 'iPhone' : device === 'ipad' ? 'iPad' : device === 'android' ? 'Android'
    : device === 'computer' ? T('Computer') : device === 'tv' ? T('TV') : T('Other device');
}
// A row's name in the breakdown…
export function sourceName(source) {
  return source === 'copy' ? T('Converted copy') : source === 'stream' ? T('Lighter stream') : source === 'partial' ? T('Still downloading')
    : source === 'cast' ? T('Sent to a TV') : T('Original file');
}
// …and the same thing at the end of a sentence: "Stalled 4× (38 s) · partial stream while downloading".
export function sourceText(source) {
  return source === 'copy' ? T('converted copy') : source === 'stream' ? T('lighter stream') : source === 'partial' ? T('partial stream while downloading')
    : source === 'cast' ? T('cast to a TV') : T('original file');
}
export const placeName = (place) => (place === 'away' ? T('Away from home') : T('At home'));
function errorText(code) {
  return code === 1 ? T('stopped loading') : code === 2 ? T('lost the connection') : code === 3 ? T('the video couldn’t be decoded')
    : code === 4 ? T('this browser can’t play it') : '';
}
export function problemText(p) {
  if (p.kind === 'failed') return errorText(p.code) ? T('Stopped with an error ({0})', errorText(p.code)) : T('Stopped with an error');
  if (p.kind === 'never') return T('Never started (gave up after {0})', spanText(p.ms));
  if (p.kind === 'slow') return T('Took {0} to start', spanText(p.ms));
  if (p.kind === 'stalls') return T('Stalled {0}× ({1})', p.n, spanText(p.ms));
  return p.n === 1 ? T('Broke off once and came back') : T('Broke off {0}× and came back', p.n);
}
// What went wrong and what was being sent, in one line. A smooth session just says what was sent.
export const sessionText = (s) => [...(s.problems || []).map(problemText), sourceText(s.source)].join(' · ');
export const mixText = (m) => T('{0} + {1}: {2} of {3} rough', deviceName(m.device), sourceText(m.source), m.rough, m.sessions);
// "Severance S02 E04" → "Severance", "Dune (2021)" → "Dune": the title page's own name for it.
export const titleName = (title) => String(title || '').replace(/ S\d+ E\d+$/, '').replace(/ \(\d{4}\)$/, '');
export const countText = (n) => (n === 1 ? T('1 session') : T('{0} sessions', n));

// The readout's word for a range's numbers: 'none' | 'rough' | 'smooth' | 'bumps'.
export function stateOf(range) {
  if (!range || !range.sessions) return 'none';
  if (range.rough > 0) return 'rough';
  return range.score >= 90 ? 'smooth' : 'bumps';
}

// Sessions (newest first, as the server sends them) → one group per calendar day, newest day first, each day's
// sessions oldest first: the strip reads left to right through an evening.
export function groupByDay(sessions) {
  const days = new Map();
  for (const s of sessions) {
    const d = new Date(s.at);
    const key = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (!days.has(key)) days.set(key, []);
    days.get(key).unshift(s);
  }
  return [...days].sort((a, b) => b[0] - a[0]).map(([day, list]) => ({ day, list }));
}

// A day's name in the strip: Today, Yesterday, then "Mon 7 Dec".
export function shortDay(ms, now = Date.now()) {
  const d = new Date(ms);
  if (d.toDateString() === new Date(now).toDateString()) return T('Today');
  if (d.toDateString() === new Date(now - DAY).toDateString()) return T('Yesterday');
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
}

// "Full in about 23 days at this week’s rate" (src/disk-forecast.js). '' when there's nothing to say.
export function forecastText(f) {
  if (!f) return '';
  if (f.state === 'learning') return T('Forecast after a day of readings');
  if (f.state !== 'filling') return T('Not filling up');
  const rate = f.spanDays >= 5 ? T('at this week’s rate') : T('at the rate so far');
  if (f.days < 1) return T('Full in less than a day {0}', rate);
  if (f.days < 1.5) return T('Full in about a day {0}', rate);
  if (f.days < 60) return T('Full in about {0} days {1}', Math.round(f.days), rate);
  return T('Full in about {0} months {1}', Math.round(f.days / 30), rate);
}
export const forecastSoon = (f) => f?.state === 'filling' && f.days < 14;

// ---- the page ----
export function createPulse({ h, api, people, segmented, clock, fmtBytes, openTitle, openPerson, rerender }) {
  const view = { data: null, error: null, at: 0, loading: null, range: 'day', more: false };

  function load() {
    view.loading ||= api('/api/pulse')
      .then((d) => { view.data = d; view.error = null; }, (e) => { view.error = e.message; })
      .finally(() => { view.at = Date.now(); view.loading = null; });
    return view.loading;
  }

  // The House tile's line: how the last 24 hours went, once that is known ('' until then, and when nothing played).
  function line() {
    if (!view.loading && Date.now() - view.at > 5 * 60000) load().then(rerender);
    const day = view.data?.day;
    if (!day?.sessions) return '';
    return day.rough ? T('{0} % smooth · {1} rough · last 24 hours', day.score, day.rough) : T('{0} % smooth · last 24 hours', day.score);
  }

  // The drive's forecast as a line under its meter (House, Storage). null without one.
  function forecastNote(f) {
    const text = forecastText(f);
    if (!text) return null;
    const growth = f.state === 'filling' && f.perDay > 0 ? ` · ${T('{0} a day', `+${fmtBytes(f.perDay)}`)}` : '';
    return h('span', { class: `house-disk-forecast${forecastSoon(f) ? ' is-soon' : ''}` }, `${text}${growth}`);
  }

  const mark = (level) => h('i', { class: `pulse-mark is-${level}`, 'aria-hidden': 'true' });
  const when = (s) => `${shortDay(s.at)} ${clock(s.at)}`;
  const deviceLine = (s) => [deviceName(s.device), s.browser].filter(Boolean).join(' · ');

  function readout(d) {
    const state = stateOf(d.day.sessions ? d.day : d.week);
    const quiet = !d.day.sessions;
    const word = state === 'none' ? T('No sessions yet')
      : quiet ? T('Nothing played')
      : state === 'rough' ? (d.day.rough === 1 ? T('1 rough session') : T('{0} rough sessions', d.day.rough))
      : state === 'smooth' ? T('Playback is smooth') : T('A few bumps');
    const pct = (r) => (r.score == null ? '–' : `${r.score} %`);
    const cell = (value, label, hot) => h('div', { class: `hx-cell${hot ? ' is-hot' : ''}` }, h('b', {}, String(value)), h('small', {}, label));
    return h('div', { class: `hx-read pulse-read is-${quiet ? 'none' : state}` },
      h('div', { class: 'hx-state' },
        h('span', { class: 'hx-kick' }, h('i', { class: 'hx-lamp', 'aria-hidden': 'true' }), T('Playback')),
        h('strong', { class: 'hx-word' }, word),
        h('span', { class: 'hx-sub' }, `${T('last 24 hours')} · ${T('checked {0}', clock(view.at || Date.now()))}`)),
      h('div', { class: 'hx-cells' },
        cell(pct(d.day), T('Smooth · 24 h')),
        cell(pct(d.week), T('Smooth · 7 days')),
        cell(d.day.sessions, T('Sessions · 24 h')),
        cell(d.day.rough, T('Rough · 24 h'), d.day.rough > 0)));
  }

  // One mark per session: its height and colour say how it went, a tap or the pointer says the rest.
  function strip(list, range) {
    const head = h('div', { class: 'pulse-card-head' },
      h('span', { class: 'pulse-legend' }, LEVELS.map((l) => h('span', {}, mark(l), `${levelName(l)} ${range[l]}`))));
    if (!list.length) return h('div', { class: 'pulse-card' }, head, h('p', { class: 'muted pulse-empty' }, T('Nothing played in this time.')));
    const read = h('p', { class: 'pulse-read-line', 'aria-live': 'off' }, T('Pick a mark to see that session.'));
    const rows = h('div', { class: 'pulse-days', role: 'img', 'aria-label': T('{0} sessions: {1} smooth, {2} bumpy, {3} rough', range.sessions, range.smooth, range.bumpy, range.rough) });
    const byId = new Map();
    for (const { day, list: sessions } of groupByDay(list)) {
      rows.append(h('div', { class: 'pulse-day' },
        h('span', { class: 'pulse-day-name' }, shortDay(day)),
        h('span', { class: 'pulse-day-n' }, String(sessions.length)),
        h('span', { class: 'pulse-ticks' }, sessions.map((s) => { byId.set(s.sid, s); return h('i', { class: `pulse-tick is-${s.health}`, 'data-sid': s.sid }); }))));
    }
    let picked = null;
    const pick = (el) => {
      const s = el && byId.get(el.dataset.sid);
      if (!s || el === picked) return;
      picked?.classList.remove('is-picked');
      picked = el;
      el.classList.add('is-picked');
      read.replaceChildren(mark(s.health), h('b', {}, `${clock(s.at)} · ${s.name}`), ` · ${deviceName(s.device)} · ${s.title} · ${sessionText(s)}`);
    };
    rows.addEventListener('pointerover', (e) => pick(e.target.closest?.('.pulse-tick')));
    rows.addEventListener('click', (e) => pick(e.target.closest?.('.pulse-tick')));
    return h('div', { class: 'pulse-card' }, head, rows, read);
  }

  function roughRow(s) {
    const ref = /^(movie|tv):(\d+)$/.exec(s.key || '');
    const title = ref ? h('button', { type: 'button', class: 'pulse-link pulse-title', onclick: (e) => openTitle({ type: ref[1], id: Number(ref[2]), title: titleName(s.title) }, e.currentTarget) }, s.title)
      : h('span', { class: 'pulse-title' }, s.title);
    const tags = [s.height ? `${s.height}p` : null, s.away ? T('Away from home') : T('At home'), s.mbps ? T('{0} Mbps', s.mbps) : null, s.fit ? T('slow connection') : null,
      s.room ? T('Watch Together') : null, s.live ? T('Live') : null].filter(Boolean);
    return h('li', { class: 'pulse-row' },
      h('span', { class: 'pulse-face' }, people.face(s, { size: 36 })),
      h('div', { class: 'pulse-row-main' },
        h('div', { class: 'pulse-row-top' },
          h('button', { type: 'button', class: 'pulse-link pulse-who', title: T('Show {0} in Activity', s.name), onclick: () => openPerson(s) }, s.name),
          h('span', { class: 'pulse-when' }, when(s))),
        title,
        h('p', { class: 'pulse-what' }, mark('rough'), sessionText(s)),
        h('p', { class: 'pulse-meta' }, [deviceLine(s), ...tags].join(' · '))));
  }
  function roughList(list) {
    const rough = list.filter((s) => s.health === 'rough');
    if (!rough.length) return h('p', { class: 'muted pulse-empty' }, view.range === 'day' ? T('No rough sessions in the last 24 hours.') : T('No rough sessions in the last 7 days.'));
    const shown = view.more ? rough : rough.slice(0, 12);
    return h('div', {},
      h('ul', { class: 'pulse-rough' }, shown.map(roughRow)),
      rough.length > shown.length && h('button', { type: 'button', class: 'load-more', onclick: () => { view.more = true; rerender(); } }, T('Show {0} more', rough.length - shown.length)));
  }

  function breakdown(title, rows, name) {
    return h('div', { class: 'pulse-split' },
      h('p', { class: 'pulse-split-title' }, title),
      rows.map((r) => h('div', { class: 'pulse-split-row' },
        h('span', { class: 'pulse-split-name' }, name(r.key)),
        h('span', { class: 'pulse-bar', role: 'img', 'aria-label': T('{0} sessions: {1} smooth, {2} bumpy, {3} rough', r.sessions, r.smooth, r.bumpy, r.rough) },
          LEVELS.map((l) => r[l] > 0 && h('i', { class: `is-${l}`, style: `flex-grow:${r[l]}` }))),
        h('span', { class: `pulse-split-n${r.rough ? ' has-rough' : ''}` }, r.rough ? T('{0} of {1} rough', r.rough, r.sessions) : countText(r.sessions)))));
  }
  function patterns(range) {
    if (!range.sessions) return h('p', { class: 'muted pulse-empty' }, T('Nothing played in this time.'));
    return h('div', { class: 'pulse-card' },
      range.worst && h('p', { class: 'pulse-worst' }, mark('rough'), mixText(range.worst)),
      h('div', { class: 'pulse-splits' },
        breakdown(T('By device'), range.devices, deviceName),
        breakdown(T('By what was sent'), range.sources, sourceName),
        breakdown(T('By place'), range.places, placeName)));
  }

  function page() {
    if (!view.loading && Date.now() - view.at > 60000) load().then(rerender);
    const d = view.data;
    if (!d) return [h('div', { class: 'pulse' }, h('p', { class: 'muted' }, view.error || T('Loading…')), view.error && h('button', { type: 'button', class: 'retry pulse-retry', onclick: () => { view.error = null; view.at = 0; rerender(); } }, T('Try again')))];
    const range = view.range === 'day' ? d.day : d.week;
    const list = d.sessions.filter((s) => view.range === 'week' || s.at >= d.now - DAY);
    return [h('div', { class: 'pulse' },
      readout(d),
      view.error && h('p', { class: 'muted' }, view.error),
      !d.week.sessions && h('p', { class: 'set-hint pulse-intro' }, T('Nothing has been reported yet. Sessions show up here as people watch in a browser.')),
      h('div', { class: 'pulse-head' },
        h('h3', { class: 'activity-head' }, T('Sessions')),
        segmented([['day', T('Last 24 hours')], ['week', T('Last 7 days')]], view.range, (k) => { view.range = k; view.more = false; rerender(); }, T('Show'))),
      strip(list, range),
      h('h3', { class: 'activity-head' }, T('Rough sessions')),
      roughList(list),
      h('h3', { class: 'activity-head' }, T('Where it goes wrong')),
      patterns(range),
      h('p', { class: 'set-hint pulse-rules' }, T('Smooth means it started within 5 seconds and never stalled; the score is the share of smooth sessions. Rough means 3 or more stalls, 20 seconds or more spent stalled, more than 30 seconds to start, or an error. A video that is still downloading gets a minute to start. Only the web player reports: TV apps aren’t counted.')))];
  }

  return { page, load, line, forecastNote };
}
