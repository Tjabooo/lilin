// The reading card (streak, today, this week) and the year sheet, shared by the Books tab and the Comics tab.
// Each tab asks /api/reading/stats for its own kind, so book time and comic time stay apart.
import { T, locale } from './i18n.js';
import { duration } from './reading-time.js';

const mins = (secs) => Math.floor((secs || 0) / 60); // whole minutes: 50 s read "1 min" beside "Start a reading streak today"

const SVG = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};
let scopeIds = 0;

// The week as a signal trace: a smooth line over the last 7 days (today on the right), soft fill under it, a dot per day.
// The curve uses flat control points, so it never dips below the baseline between two quiet days.
function weekScope(h, week) {
  const W = 700, base = 92, peak = 14;
  const top = Math.max(600, ...week.map((x) => x.secs));
  const pts = week.map((x, i) => [((i + 0.5) / week.length) * W, base - (Math.min(x.secs, top) / top) * (base - peak)]);
  let line = `M0 ${pts[0][1]} L${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2;
    line += ` C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}`;
  }
  line += ` L${W} ${pts.at(-1)[1]}`;
  const id = `rc-fill-${++scopeIds}`;
  const svgEl = sv('svg', { class: 'rc-trace', viewBox: `0 0 ${W} 100`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    sv('defs', {}, sv('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 },
      sv('stop', { offset: '0', class: 'rc-stop-a' }), sv('stop', { offset: '1', class: 'rc-stop-b' }))),
    sv('path', { class: 'rc-area', d: `${line} L${W} 100 L0 100 Z`, fill: `url(#${id})` }),
    sv('path', { class: 'rc-line', d: line, pathLength: '1' }));
  const dayName = (dd) => new Date(`${dd}T12:00:00`).toLocaleDateString(locale, { weekday: 'narrow' });
  const last = week.length - 1;
  return h('div', { class: 'rc-scope' },
    h('div', { class: 'rc-plot' }, svgEl,
      week.map((x, i) => h('i', {
        class: `rc-dot${x.secs >= 60 ? ' on' : ''}${i === last ? ' today' : ''}`,
        style: `left:${((i + 0.5) / week.length) * 100}%;top:${pts[i][1]}%`,
      }))),
    h('ol', { class: 'rc-days', 'aria-label': T('This week') }, week.map((x, i) => h('li', {
      class: `${x.secs >= 60 ? 'on' : ''}${i === last ? ' today' : ''}`.trim() || null,
      title: `${x.day}: ${duration(mins(x.secs))}`,
    }, dayName(x.day)))));
}

// sub: the line under "35 min read today" (finished books, chapters…); buttons: the chips under the week.
export function readingCard(h, stats, { sub = [], buttons = [] } = {}) {
  if (!stats) return null;
  const week = stats.week || [];
  const streak = stats.streak;
  const weekSecs = week.reduce((a, x) => a + (x.secs || 0), 0);
  const read = (secs) => duration(mins(secs));
  return h('section', { class: `bk-section bk-you rc${streak ? ' is-on' : ''}${stats.today >= 60 ? ' is-done' : ''}` },
    h('div', { class: 'rc-top' },
      h('div', { class: `bk-streak rc-streak${streak ? ' on' : ''}` },
        h('b', {}, String(streak)),
        h('span', {}, streak === 1 ? T('day in a row') : T('days in a row'))),
      h('div', { class: 'bk-you-text rc-text' },
        h('small', { class: 'rc-kicker' }, T('Reading streak')),
        h('b', {}, stats.today >= 60 ? T('{0} read today', duration(mins(stats.today))) : streak ? T('Read a little today to keep it going') : T('Start a reading streak today')),
        h('span', {}, [...sub, stats.secs >= 60 ? T('{0} this year', duration(mins(stats.secs))) : null].filter(Boolean).join(' · ') || T('Time spent reading shows up here.'))),
      h('dl', { class: 'rc-reads' },
        h('div', {}, h('dt', {}, T('Today')), h('dd', {}, read(stats.today))),
        h('div', {}, h('dt', {}, T('This week')), h('dd', {}, read(weekSecs))))),
    week.length ? weekScope(h, week) : null,
    buttons.length ? h('div', { class: 'bk-row bk-you-btns' }, buttons) : null);
}

// The top of the year sheet: kicker, the year, the big numbers. bigs: [[value, label], …] after the time.
export function yearTop(h, y, { kicker, close, bigs = [] }) {
  const big = (n, label) => h('div', { class: 'bk-big' }, h('b', {}, n), h('span', {}, label));
  return h('div', { class: 'bk-year-top' },
    close,
    h('p', { class: 'bk-kicker' }, kicker),
    h('h2', { class: 'bk-year-n' }, String(y.year)),
    h('div', { class: 'bk-bigs' },
      big(duration(mins(y.secs)), T('reading')),
      ...bigs.map(([n, l]) => big(n, l)),
      big(String(y.days), y.days === 1 ? T('day with reading') : T('days with reading')),
      big(String(y.best), T('longest streak (days)'))));
}

export const biggestDay = (h, y) => (y.topDay ? h('p', { class: 'bk-note' }, T('Your biggest day: {0}, {1}',
  new Date(`${y.topDay.day}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long' }), duration(mins(y.topDay.secs)))) : null);
