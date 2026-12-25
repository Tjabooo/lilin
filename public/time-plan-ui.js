// Lilin understands your time, on screen (the sums are in time-plan.js, the answers come from src/time-plan.js):
//   row()         Discover's "Got 45 minutes?" block: a length chooser (20 min / 45 min / 1½ h / 2½ h+, and Bedtime
//                 late at night) remembered on this device, and a row of what fits. What you're in plays on a tap;
//                 new things open their page. Every card says how long it takes and why it's there. Owners get Edit:
//                 Remove from history on what came from their own watching (test clicks stop coming back).
//   finishLine()  a show's page: "6 episodes left · 4 h 12 min", and the day you'd finish at your pace.
//   upNextNote()  the player's Up next card after 23:00: "Next one ends at 00:47".
// Clock text is always this device's own time; the server only gets the time zone to tell evenings from days.
import { T } from './i18n.js';
import { LENGTHS, withoutRepeats, lengthToAsk, finishKind, finishDay, nextEndsAt, bingeHour } from './time-plan.js';

const LENGTH_KEY = 'time-plan:length'; // { v: 20 | 45 | 90 | 150 | 'bed', at }
const CARD_SIZES = '(min-width: 1600px) 420px, (min-width: 900px) 340px, (min-width: 600px) 300px, 74vw'; // --row-wide

// The heading asks the question the chooser answers.
export const headingFor = (choice) => ({
  20: T('Got 20 minutes?'), 45: T('Got 45 minutes?'), 90: T('Got an hour and a half?'), 150: T('Got a few hours?'), bed: T('Something before bed?'),
}[choice] || T('Got some time?'));
// "38 min", "2 h", "4 h 12 min".
export const fmtMinutes = (m) => (m < 60 ? T('{0} min', m) : m % 60 ? T('{0} h {1} min', Math.floor(m / 60), m % 60) : T('{0} h', m / 60));
// Why a card is in the row.
export const whyOf = (item) => ({
  finish: T('Finish this'), next: item.episodes > 1 ? T('Next {0} episodes', item.episodes) : T('Next episode'), list: T('From My list'), pick: T('For you'), here: T('Plays instantly'),
}[item.kind] || '');

// deps: h, icon, api, carousel, wideArt, episodeLabel(f), clock(ms) → "00:47", locale,
// play(item, opener) (plays an episode or film that's here), open(item, opener) (its page), fileFor(item) → this
// person's library file for an episode (its still), seenCount(tmdbId) → episodes ticked off (redraws the finish line).
export function createTimePlanUi(ui) {
  const { h, icon } = ui;
  const tz = () => new Date().getTimezoneOffset();

  // ---------- Discover: what fits ----------
  function stored() { try { return JSON.parse(localStorage.getItem(LENGTH_KEY)); } catch { return null; } }
  function remember(v) { try { localStorage.setItem(LENGTH_KEY, JSON.stringify({ v, at: Date.now() })); } catch { /* blocked: this visit only */ } }

  // The same question within a few seconds (Discover redraws often) gets the same answer.
  const asked = new Map(); // url → { at, promise }
  function load(type, { asked: min, or }) {
    const url = `/api/me/fits?min=${min}&or=${or}&tz=${tz()}&type=${encodeURIComponent(type)}`;
    const hit = asked.get(url);
    if (hit && Date.now() - hit.at < 20_000) return hit.promise;
    const promise = ui.api(url); // shared between redraws, so no one redraw's abort signal
    promise.catch(() => asked.delete(url));
    asked.set(url, { at: Date.now(), promise });
    if (asked.size > 12) asked.delete(asked.keys().next().value);
    return promise;
  }

  function card(item, forget = null) {
    // What you're already in plays on a tap when it's here; anything new opens its page first.
    const plays = item.instant && (item.kind === 'finish' || item.kind === 'next');
    const file = item.season != null ? ui.fileFor?.(item) : null;
    const art = ui.wideArt([item.still || file?.still, item.backdrop, { src: item.poster, contain: true }], '', CARD_SIZES);
    art.append(h('span', { class: 'fit-time' }, fmtMinutes(item.minutes)));
    if (item.instant) art.append(h('span', { class: 'instant-mark', title: T('Plays instantly') }, icon('bolt')));
    if (item.kind === 'finish' && item.percent != null) art.append(h('span', { class: 'poster-progress', 'aria-label': T('{0}% watched', item.percent) }, h('i', { style: `width:${item.percent}%` })));
    if (plays) art.append(h('span', { class: 'play-glyph', 'aria-hidden': 'true' }, icon('play')));
    const episode = item.type === 'tv' && item.season != null && item.episode != null ? ui.episodeLabel({ season: item.season, episode: item.episode }) : null;
    const name = item.episodes > 1 ? null : item.episodeName || file?.episodeName || null;
    const go = (e) => (plays ? ui.play(item, e.currentTarget) : ui.open(item, e.currentTarget));
    const mine = item.kind === 'finish' || item.kind === 'next'; // from their own watching: Edit can remove it
    return h('li', { class: `continue-card fit-card is-${item.kind}${mine ? ' is-mine' : ''}`, 'data-key': item.key },
      mine && forget && h('button', { type: 'button', class: 'fit-forget', 'aria-label': T('Remove {0} from history', item.title), title: T('Remove from history'),
        onclick: (e) => forget(item, e.currentTarget.closest('li')) }, icon('close')),
      h('button', { type: 'button', class: 'title-card', onclick: go },
        art,
        h('div', { class: 'name' }, plays
          // Like Continue watching: the name opens the title's page, the rest of the card plays.
          ? h('span', { class: 'continue-title', title: T('Details'), onclick: (e) => { e.stopPropagation(); ui.open(item, e.currentTarget.closest('button')); } }, item.title)
          : item.title),
        name && h('div', { class: 'sub continue-episode' }, name),
        h('div', { class: 'sub' }, [whyOf(item), episode].filter(Boolean).join(' · '))));
  }

  // The row, or null when there's nothing to plan with (no row at all: nothing half-watched, listed or suggested).
  async function row(type, signal) {
    let data;
    try { data = await load(type, lengthToAsk(stored(), { now: Date.now(), tz: tz() })); } catch { return null; }
    if (signal?.aborted || !data?.budget || !data.total) return null;
    // Nobody has picked a length yet and nothing is that short (Films at 45 min): start on the first longer one with something in it.
    if (!data.items.length && !stored()) {
      for (const v of LENGTHS.filter((n) => n > data.budget.minutes)) {
        const longer = await load(type, { asked: v, or: v }).catch(() => null);
        if (signal?.aborted) return null;
        if (longer?.budget && longer.items.length) { data = longer; break; }
      }
    }

    const name = T('Got some time?');
    const list = h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': name });
    const chooser = h('div', { class: 'segmented fit-lengths', role: 'group', 'aria-label': T('How long have you got?') });
    const note = h('p', { class: 'muted fit-note', role: 'status' });
    // Owners: Edit → an × on every card that came from their own watching (Remove from history).
    const edit = data.canForget ? h('button', { type: 'button', class: 'fit-edit', 'aria-pressed': 'false', onclick: () => editing(!section.classList.contains('is-editing')) }, icon('pencil'), h('span', {}, T('Edit'))) : null;
    const section = ui.carousel(name, list, edit ? h('div', { class: 'fit-tools' }, chooser, edit) : chooser, 'home-shelf continue-shelf fit-shelf');
    const heading = section.querySelector('h3');
    list.before(note);
    let turn = 0, shown = data;
    function editing(on) {
      section.classList.toggle('is-editing', on);
      paint(shown); // editing lists everything, also what Continue watching has
      edit.setAttribute('aria-pressed', String(on));
      edit.replaceChildren(icon(on ? 'check' : 'pencil'), h('span', {}, on ? T('Done') : T('Edit')));
      editNote();
    }
    function editNote() {
      if (!section.classList.contains('is-editing')) { if (note.dataset.edit) { note.textContent = ''; note.hidden = true; delete note.dataset.edit; } return; }
      note.dataset.edit = '1';
      note.textContent = list.querySelector('.is-mine') ? T('Remove what you only clicked on to test. Its last 30 days of watching go, here and on your profile.')
        : T('Nothing here comes from your own watching.');
      note.hidden = false;
    }
    async function forget(item, li) {
      li.classList.add('is-going');
      try {
        await ui.api('/api/me/fits/forget', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: item.key }) });
      } catch (err) {
        li.classList.remove('is-going');
        note.textContent = err?.message || T('Couldn’t save that. Try again.'); note.hidden = false;
        return;
      }
      asked.clear(); // every length's answer had it
      shown = { ...shown, items: shown.items.filter((i) => i.key !== item.key) };
      li.remove();
      list.hidden = !list.children.length;
      list.dispatchEvent(new Event('scroll'));
      editNote();
    }

    const labels = { 20: T('{0} min', 20), 45: T('{0} min', 45), 90: T('1½ h'), 150: T('2½ h+'), bed: T('Bedtime') };
    // Narrow phones: the chooser scrolls in itself, so keep the chosen length in view (also once it first gets a size).
    function showChosen() {
      const on = chooser.querySelector('[aria-pressed="true"]');
      if (on && chooser.clientWidth) chooser.scrollLeft = Math.max(0, on.offsetLeft + on.offsetWidth + 4 - chooser.clientWidth);
    }
    if (globalThis.ResizeObserver) new ResizeObserver(showChosen).observe(chooser);
    function paint(d) {
      const { choice, minutes, bedMinutes } = d.budget;
      shown = d;
      heading.textContent = headingFor(choice);
      // Bedtime is only on the chooser while it's on offer (late, known, and not minutes away).
      const options = [...LENGTHS.map(String), ...(bedMinutes != null ? ['bed'] : [])];
      chooser.replaceChildren(...options.map((v) => h('button', { type: 'button', 'data-v': v, 'aria-pressed': String(v === choice),
        title: v === 'bed' ? T('Until about {0}', ui.clock(Date.now() + bedMinutes * 60000)) : null, onclick: () => pick(v) }, labels[v])));
      const items = section.classList.contains('is-editing') ? d.items : withoutRepeats(d.items, ui.continuing?.());
      const cards = items.map((item) => card(item, edit ? forget : null));
      list.replaceChildren(...cards);
      list.hidden = !cards.length;
      list.scrollLeft = 0;
      note.textContent = !cards.length ? T('Nothing fits right now. Try a longer time.')
        : choice === 'bed' ? T('About {0}, until around {1}: when you usually call it a night.', fmtMinutes(minutes), ui.clock(Date.now() + minutes * 60000)) : '';
      note.hidden = !note.textContent;
      if (edit) editNote();
      list.dispatchEvent(new Event('scroll')); // the arrows and edge fades follow the new cards
      showChosen();
    }
    async function pick(v) {
      remember(v === 'bed' ? 'bed' : Number(v));
      for (const b of chooser.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v)));
      const mine = ++turn;
      section.classList.add('is-loading');
      try {
        const d = await load(type, { asked: v, or: v === 'bed' ? 45 : v });
        if (mine !== turn || !d?.budget) return;
        const focused = chooser.contains(document.activeElement); // the chooser is redrawn: the keyboard stays on it
        paint(d);
        if (focused) chooser.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      } catch {
        if (mine === turn) { note.textContent = T('Couldn’t load this'); note.hidden = false; }
      } finally { if (mine === turn) section.classList.remove('is-loading'); }
    }
    paint(data);
    return section;
  }

  // ---------- a show's page: time to finish ----------
  // "At your pace you'll finish …": today, tomorrow, a weekday, a date or a month, on this device's calendar.
  function finishText(days, now = Date.now()) {
    const kind = finishKind(days);
    const day = new Date(finishDay(days, now));
    if (kind === 'today') { const hour = new Date(now).getHours(); return hour >= 17 || hour < 5 ? T('At your pace you’ll finish tonight') : T('At your pace you’ll finish today'); }
    if (kind === 'tomorrow') return T('At your pace you’ll finish tomorrow');
    if (kind === 'weekday') return T('At your pace you’ll finish around {0}', day.toLocaleDateString(ui.locale, { weekday: 'long' }));
    if (kind === 'date') return T('At your pace you’ll finish around {0}', day.toLocaleDateString(ui.locale, { day: 'numeric', month: 'long' }));
    return T('At your pace you’ll finish around {0}', day.toLocaleDateString(ui.locale, day.getFullYear() === new Date(now).getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' }));
  }
  // The words for an answer from /api/me/time-left, or null when there's nothing to say (not started, caught up).
  function finishParts(d, now = Date.now()) {
    if (!d?.started || !(d.left > 0)) return null;
    return {
      left: [d.left === 1 ? T('1 episode left') : T('{0} episodes left', d.left), d.minutes > 0 && fmtMinutes(d.minutes),
        d.coming > 0 && (d.coming === 1 ? T('and 1 more coming') : T('and {0} more coming', d.coming))].filter(Boolean).join(' · '),
      pace: d.days != null ? finishText(d.days, now) : null,
    };
  }
  const answers = new Map(); // "1399:12" (show : episodes ticked off) → { at, promise }
  // A line for the show's page; it fills itself in (and stays out of the way when there's nothing to say).
  function finishLine(tmdbId) {
    const line = h('p', { class: 'time-left', hidden: true });
    if (tmdbId == null) return line;
    const key = `${tmdbId}:${ui.seenCount?.(tmdbId) ?? 0}`;
    let hit = answers.get(key);
    if (!hit || Date.now() - hit.at > 60_000) {
      hit = { at: Date.now(), promise: ui.api(`/api/me/time-left?id=${tmdbId}&tz=${tz()}`), value: undefined };
      const mine = hit;
      hit.promise.then((d) => { mine.value = d; }, () => { if (answers.get(key) === mine) answers.delete(key); });
      answers.set(key, hit);
      if (answers.size > 40) answers.delete(answers.keys().next().value);
    }
    const fill = (d) => {
      const parts = finishParts(d);
      if (!parts) return;
      line.replaceChildren(...[h('span', { class: 'time-left-count' }, icon('clock'), parts.left), parts.pace && h('span', { class: 'time-left-pace' }, parts.pace)].filter(Boolean));
      line.hidden = false;
    };
    if (hit.value !== undefined) fill(hit.value); // a redraw of the page: at once, nothing jumps
    else hit.promise.then(fill, () => {});
    return line;
  }

  // ---------- the player: Up next late at night ----------
  // A quiet line under the Up next card's title after 23:00: when the next episode would end. el: where the line
  // goes; next: what Up next offers (or null); runtime(next) → Promise<minutes | null>; rate: the playback speed;
  // redraw(): asked for once the running time is in (a finished video sends no more time updates).
  let endLine = null, endFor = null, endMinutes = null;
  function upNextNote(el, next, { runtime, rate = 1, now = Date.now(), redraw = null } = {}) {
    const late = Boolean(next) && bingeHour(new Date(now).getHours());
    if (late && endFor !== next.id) {
      endFor = next.id; endMinutes = null;
      Promise.resolve(runtime?.(next)).then((m) => {
        if (endFor !== next.id || !(Number(m) > 0)) return;
        endMinutes = Number(m);
        redraw?.();
      }, () => {});
    }
    const ends = late && endFor === next.id ? nextEndsAt({ now, minutes: endMinutes, rate }) : null;
    const text = ends ? T('Next one ends at {0}', ui.clock(ends)) : '';
    if (!endLine && !text) return '';
    if (!endLine) { endLine = h('p', { class: 'up-next-ends' }); el?.append(endLine); }
    if (endLine.textContent !== text) endLine.textContent = text;
    endLine.hidden = !text;
    return text;
  }

  return { row, finishLine, upNextNote, finishParts, finishText, card };
}
