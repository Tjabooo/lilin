// MAGAZINE ("Tidningen"): the skin's small decoration layer (magazine.css does the look). It never changes what anything
// does: it only adds aria-hidden pieces next to the app's own elements and leaves those in place for screen readers.
//  - the issue line under the masthead: today's date, the edition (morning/afternoon/evening/late), the issue number
//  - headlines in the house serif where the app shows a title logo (billboard, title pages); the logo stays as the name
//  - section kickers over the rows (the department: Film, Series, Tonight… and a section number)
//  - a kicker over a title page's headline and a label on its facts box
// One MutationObserver on <body>, batched to one pass per frame, ignoring the player. No loops, no timers but one.
import { T, lang } from '../i18n.js';

const D = document, root = D.documentElement;
const $ = (s, r = D) => r.querySelector(s);
const $$ = (s, r = D) => [...r.querySelectorAll(s)];
const sv = () => lang === 'sv' || /^sv\b/.test(root.lang || '');

// the skin's own words: Swedish here (the app's catalogue doesn't have them); words the app has go through its T()
const SV = {
  'No. {0}': 'Nr {0}', 'Morning edition': 'Morgonupplaga', 'Afternoon edition': 'Eftermiddagsupplaga',
  'Evening edition': 'Kvällsupplaga', 'Late edition': 'Nattupplaga', 'Tonight': 'I kväll', 'Bookmarks': 'Bokmärken',
  Holidays: 'Högtider', Departments: 'Avdelningar', 'Film & {0}': 'Film & {0}', People: 'Personer', Feature: 'Reportage',
  'Section {0}': 'Avdelning {0}',
};
const W = (s, ...args) => {
  let t = T(s);
  if (t === s && sv() && SV[s]) t = SV[s];
  return args.length ? t.replace(/\{(\d+)\}/g, (_, i) => args[+i] ?? '') : t;
};
const deco = (tag, cls) => { const e = D.createElement(tag); e.className = cls; e.setAttribute('aria-hidden', 'true'); return e; };
const pad2 = (n) => String(n).padStart(2, '0');

/* ---------- the issue line ---------- */
function issueParts() {
  const now = new Date();
  const date = new Intl.DateTimeFormat(sv() ? 'sv-SE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
  const h = now.getHours();
  const ed = h < 5 ? 'Late edition' : h < 12 ? 'Morning edition' : h < 17 ? 'Afternoon edition' : h < 23 ? 'Evening edition' : 'Late edition';
  const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  return { date: date.charAt(0).toUpperCase() + date.slice(1), ed: W(ed), no: day };
}
function ensureIssue() {
  const top = $('#top');
  if (!top) return;
  let line = $(':scope > .mz-issue', top);
  if (!line) {
    line = deco('div', 'mz-issue');
    line.innerHTML = '<span><b></b></span><span class="mz-ed"></span><span class="mz-no"></span>';
    top.append(line);
  }
  const p = issueParts();
  const key = `${p.date}|${p.ed}|${p.no}`;
  if (line.dataset.k === key) return;
  line.dataset.k = key;
  $('b', line).textContent = p.date;
  $('.mz-ed', line).textContent = p.ed;
  const no = $('.mz-no', line);
  const [before, after] = W('No. {0}', '\u0000').split('\u0000');
  no.replaceChildren(D.createTextNode(before), Object.assign(D.createElement('i'), { textContent: String(p.no) }), D.createTextNode(after || ''));
}

/* ---------- headlines over logos ---------- */
function nameOver(h, img) {
  const text = (img?.alt || '').trim();
  let span = $(':scope > .mz-name', h);
  if (!img || !text) { if (span) span.remove(); h.classList.remove('mz-has-name'); return; }
  if (span && span.textContent === text) { h.classList.add('mz-has-name'); return; }
  if (!span) { span = deco('span', 'mz-name'); h.append(span); }
  span.textContent = text;
  h.classList.add('mz-has-name');
}
function billboard() {
  $$('.billboard .bb-title').forEach((h) => nameOver(h, $(':scope > img.bb-logo', h)));
}

/* ---------- title pages ---------- */
function sheet() {
  const s = $('#sheet');
  if (!s || s.hidden) return;
  const content = $('.sheet-content', s);
  const h2 = content && $(':scope > h2#sheet-title', content);
  if (!h2) return;
  nameOver(h2, $(':scope > img.page-logo', h2));
  // the kicker over the headline: Film / Series, then the year in italics
  const facts = $(':scope > ul.facts', content);
  const series = Boolean($('.episodes, .episode-list, .season-chips', content));
  const kind = series ? T('Series') : T('Film');
  const year = facts ? (/^\d{4}$/.test(facts.firstElementChild?.textContent?.trim() || '') ? facts.firstElementChild.textContent.trim() : '') : '';
  let kick = h2.previousElementSibling?.classList.contains('mz-feature-kick') ? h2.previousElementSibling : null;
  const want = `${kind}|${year}`;
  if (!kick) { kick = deco('p', 'mz-feature-kick'); h2.before(kick); }
  if (kick.dataset.k !== want) {
    kick.dataset.k = want;
    const em = D.createElement('em');
    em.textContent = year;
    kick.replaceChildren(D.createTextNode(kind), em);
  }
  if (facts && facts.dataset.mzLabel !== T('Facts')) facts.dataset.mzLabel = T('Facts');
}

/* ---------- section kickers ---------- */
function department(shelf) {
  const c = shelf.classList;
  if (c.contains('fit-shelf')) return W('Tonight');
  if (c.contains('continue-shelf')) return W('Bookmarks');
  if (c.contains('holiday-shelf')) return W('Holidays');
  if (c.contains('vibes-shelf')) return W('Departments');
  const kinds = [];
  for (const k of shelf.querySelectorAll('.title-card .sub .kind')) {
    const w = k.textContent.replace(/^[\s·]+/, '').trim();
    if (w && !kinds.includes(w)) kinds.push(w);
    if (kinds.length > 2) break;
  }
  if (kinds.length === 1) return kinds[0];
  if (kinds.length === 2) return `${kinds[0]} & ${kinds[1]}`;
  if (shelf.querySelector('.cast-person, .person-card, .face')) return W('People');
  // otherwise the page's own filter (Anime, Films…), else the house name
  const on = shelf.closest('#discover-body')?.querySelector('.discover-controls .segmented button[aria-pressed="true"]');
  if (on && on !== on.parentElement.firstElementChild) return on.textContent.trim();
  return 'Lilin';
}
function shelves() {
  const list = $$('main .shelf > .shelf-head');
  const seen = new Map();
  for (const head of list) {
    const shelf = head.parentElement;
    const box = shelf.closest('#discover-body') || shelf.parentElement; // rows in a slot of their own count along
    const n = (seen.get(box) || 0) + 1;
    seen.set(box, n);
    const word = department(shelf);
    const key = `${word}|${n}|${lang}`;
    let k = head.firstElementChild?.classList.contains('mz-kick') ? head.firstElementChild : null;
    if (k && k.dataset.k === key) continue;
    if (!k) { k = deco('span', 'mz-kick'); head.prepend(k); }
    k.dataset.k = key;
    const em = D.createElement('em');
    em.textContent = W('Section {0}', pad2(n));
    k.replaceChildren(D.createTextNode(word), em);
  }
}

/* ---------- the pass ---------- */
let queued = false;
function pass() {
  queued = false;
  try { ensureIssue(); billboard(); sheet(); shelves(); } catch (e) { console.warn('magazine', e); }
}
const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(pass); } };
const inPlayer = (node) => { const e = node.nodeType === 1 ? node : node.parentElement; return Boolean(e?.closest('#player, .player, .live-chat, .room')); };
const mine = (node) => node.nodeType === 1 && (node.classList.contains('mz-kick') || node.classList.contains('mz-name') || node.classList.contains('mz-feature-kick') || node.classList.contains('mz-issue'));
new MutationObserver((records) => {
  for (const r of records) {
    if (inPlayer(r.target)) continue;
    if (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(mine)) continue;
    schedule();
    return;
  }
}).observe(D.body, { childList: true, subtree: true });
// the edition changes through the day: a quiet check when the page comes back and every ten minutes
D.addEventListener('visibilitychange', () => { if (!D.hidden) schedule(); });
setInterval(() => { if (!D.hidden) ensureIssue(); }, 10 * 60 * 1000);
schedule();
