// The reading card (streak, today, this week) and the year sheet, shared by the Books tab and the Comics tab.
// Each tab asks /api/reading/stats for its own kind, so book time and comic time stay apart.
import { T, locale } from './i18n.js';
import { duration } from './book-reader.js';

const mins = (secs) => Math.round((secs || 0) / 60);

// sub: the line under "35 min read today" (finished books, chapters…); buttons: the chips under the week.
export function readingCard(h, stats, { sub = [], buttons = [] } = {}) {
  if (!stats) return null;
  const week = stats.week || [];
  const top = Math.max(600, ...week.map((x) => x.secs));
  const dayName = (dd) => new Date(`${dd}T12:00:00`).toLocaleDateString(locale, { weekday: 'narrow' });
  const streak = stats.streak;
  return h('section', { class: 'bk-section bk-you' },
    h('div', { class: 'bk-you-main' },
      h('div', { class: `bk-streak${streak ? ' on' : ''}` },
        h('b', {}, String(streak)),
        h('span', {}, streak === 1 ? T('day in a row') : T('days in a row'))),
      h('div', { class: 'bk-you-text' },
        h('b', {}, stats.today >= 60 ? T('{0} read today', duration(mins(stats.today))) : streak ? T('Read a little today to keep it going') : T('Start a reading streak today')),
        h('span', {}, [...sub, stats.secs >= 60 ? T('{0} this year', duration(mins(stats.secs))) : null].filter(Boolean).join(' · ') || T('Time spent reading shows up here.'))),
      h('ol', { class: 'bk-week', 'aria-label': T('This week') }, week.map((x) => h('li', { title: `${x.day}: ${duration(mins(x.secs))}` },
        h('i', { style: `height:${Math.max(x.secs ? 8 : 3, Math.round((x.secs / top) * 100))}%`, class: x.secs >= 60 ? 'on' : null }), h('span', {}, dayName(x.day)))))),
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
