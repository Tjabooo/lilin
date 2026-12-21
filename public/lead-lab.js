// Preview only (branch lead/ideas): three ideas behind their own switches, so each can be tried alone.
//   tonight   Discover opens with what can go on right now: your next one, then what starts at once, then what needs a wait.
//   tabs      four tabs on phones: Watch (Films & shows, Live TV) · Read (Comics, Books) · Friends · You (House inside).
//   lineup    "Get it ready" on anything that needs a wait; it's waiting under Lined up in the evening.
import { T } from './i18n.js';
import { fmtMinutes } from './time-plan-ui.js';

const KEY = 'lilin:lead-lab';
const IDEAS = [['tonight', 'Tonight'], ['tabs', 'Four tabs'], ['lineup', 'Line up']];
const phone = () => matchMedia('(max-width: 899px)').matches;
const read = () => { try { return { tonight: true, tabs: true, lineup: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { tonight: true, tabs: true, lineup: true }; } };
export const lab = read();

const LENGTHS = [[45, '45 min'], [90, '1½ h'], [150, 'All evening']];
const WAIT = 'about half a minute';

// deps: h, icon, api, wideArt, bigArt, pageInfo, clock(ms), play(item, opener), open(item, opener), getReady(item) → promise, swap(item) (closes the wait screen, plays this),
// lined() → [{ item, percent, eta, ready }], redraw()
export function createLab({ h, icon, api, wideArt, bigArt, pageInfo, clock, play, open, getReady, swap, lined, redraw }) {
  let length = 150, turn = 0;
  const asked = new Set(); // lined up on this page, before the server's list knows them
  const keyOf = (x) => `${x.type}:${x.id}`;
  const ends = (x) => `done ${clock(Date.now() + x.minutes * 60000)}`;
  const ep = (x) => (x.season != null ? `S${x.season} E${x.episode}` : '');
  const mine = (x) => x.kind === 'finish' || x.kind === 'next';
  const starts = (x) => (x.instant ? 'Starts right away' : `Starts in ${WAIT}`);
  const facts = (x) => [ep(x), x.kind === 'finish' ? `${fmtMinutes(x.minutes)} left` : fmtMinutes(x.minutes), ends(x)].filter(Boolean).join(' · ');

  const load = (type) => api(`/api/me/fits?min=${length}&here=12&or=45&tz=${new Date().getTimezoneOffset()}&type=${encodeURIComponent(type)}`);

  function hero(all) {
    const root = h('section', { class: 'tn-hero', 'aria-label': 'Tonight' });
    const draw = () => {
      const x = all[turn % all.length];
      const src = bigArt(x.still && mine(x) ? x.backdrop || x.still : x.backdrop) || x.poster;
      const title = h('h2', { class: 'tn-title' }, x.title);
      const why = x.kind === 'finish' ? 'Pick up where you stopped' : x.kind === 'next' ? 'Your next episode' : x.kind === 'list' ? 'From My list' : x.instant ? 'Ready on Lilin' : 'For you';
      root.replaceChildren(
        h('div', { class: 'tn-art' }, src && h('img', { src, alt: '', decoding: 'async', fetchpriority: 'high' })),
        h('div', { class: 'tn-copy' },
          h('p', { class: 'kicker tn-kick' }, h('span', { class: 'tn-clock' }, clock(Date.now())), why),
          title,
          h('p', { class: 'tn-facts' }, facts(x)),
          x.percent != null && h('span', { class: 'tn-bar', 'aria-label': `${x.percent}% watched` }, h('i', { style: `width:${x.percent}%` })),
          h('div', { class: 'tn-actions' },
            h('button', { type: 'button', class: 'btn-primary', onclick: (e) => play(x, e.currentTarget) }, icon('play'), h('span', {}, x.kind === 'finish' ? T('Resume') : T('Play'))),
            all.length > 1 && h('button', { type: 'button', class: 'btn-glass', onclick: () => { turn++; draw(); root.querySelector('.btn-glass')?.focus({ preventScroll: true }); } }, h('span', {}, 'Something else')),
            h('button', { type: 'button', class: 'btn-glass tn-info', 'aria-label': T('More info'), onclick: (e) => open(x, e.currentTarget) }, icon('info'))),
          h('p', { class: `tn-starts${x.instant ? ' is-now' : ''}` }, x.instant && icon('bolt'), starts(x))));
      // The title's own lettering when there is one, like the billboard.
      pageInfo(x.type, x.id).then((p) => {
        if (!p?.logo?.url || all[turn % all.length] !== x) return;
        const img = h('img', { class: 'tn-logo', src: p.logo.url, alt: x.title });
        img.addEventListener('load', () => title.replaceChildren(img), { once: true });
      }).catch(() => {});
    };
    draw();
    return root;
  }

  function lineButton(x) {
    const on = asked.has(keyOf(x));
    const b = h('button', { type: 'button', class: `tn-get${on ? ' is-on' : ''}`, disabled: on || null }, on ? 'On its way' : 'Get it ready');
    b.addEventListener('click', async () => {
      asked.add(keyOf(x)); b.disabled = true; b.classList.add('is-on'); b.textContent = 'On its way';
      const ok = await getReady(x).catch(() => false);
      if (ok === false) { asked.delete(keyOf(x)); b.disabled = false; b.classList.remove('is-on'); b.textContent = 'Not found. Try again'; }
    });
    return b;
  }

  function card(x, { get = false } = {}) {
    const art = wideArt([x.still, x.backdrop, { src: x.poster, contain: true }], '', '(min-width: 900px) 300px, 46vw');
    if (x.percent != null) art.append(h('span', { class: 'poster-progress' }, h('i', { style: `width:${x.percent}%` })));
    return h('li', { class: 'tn-card' },
      h('button', { type: 'button', class: 'title-card', onclick: (e) => play(x, e.currentTarget) }, art,
        h('div', { class: 'name' }, x.title), h('div', { class: 'sub' }, facts(x))),
      get && lab.lineup && lineButton(x));
  }

  const group = (cls, title, note, items, o) => items.length > 0 && h('section', { class: `tn-group ${cls}` },
    h('div', { class: 'tn-head' }, h('h3', {}, title), note && h('p', {}, note)),
    h('ul', { class: 'tn-list', tabindex: '0', 'aria-label': title }, items.map((x) => card(x, o))));

  function linedUp() {
    const items = lab.lineup ? lined() : [];
    if (!items.length) return null;
    return h('section', { class: 'tn-group tn-lined' },
      h('div', { class: 'tn-head' }, h('h3', {}, 'Lined up'), h('p', {}, 'You asked for these. They’re here on every screen you use.')),
      h('ul', { class: 'tn-rows' }, items.map(({ item: x, percent, eta, ready }) => h('li', {},
        h('button', { type: 'button', class: 'tn-row', onclick: (e) => play(x, e.currentTarget) },
          wideArt([x.backdrop, { src: x.poster, contain: true }]),
          h('span', { class: 'tn-row-t' }, h('b', {}, x.title, ep(x) && h('small', {}, ` ${ep(x)}`)),
            h('span', { class: ready ? 'is-now' : '' }, ready ? 'Ready. Starts right away' : eta ? `${percent}% · whole by ${clock(Date.now() + eta * 1000)}` : `${percent}% · on its way`)),
          icon('play'))))));
  }

  // The top of Discover: { top, more }, or null (nothing to put on: the page stays as it is). Continue watching, the
  // same row as always, goes between them (app.js); `more` is what you haven't started.
  async function build(type) {
    const data = await load(type).catch(() => null);
    const items = data?.items || [];
    if (!items.length) return null;
    const going = items.filter(mine), now = items.filter((x) => !mine(x) && x.instant), wait = items.filter((x) => !mine(x) && !x.instant);
    const pick = h('div', { class: 'segmented tn-len', role: 'group', 'aria-label': 'How long have you got?' },
      LENGTHS.map(([v, label]) => h('button', { type: 'button', 'aria-pressed': String(v === length), onclick: async () => {
        length = v; turn = 0;
        const y = scrollY, fresh = await build(type);
        if (!fresh || !top.isConnected) return;
        top.replaceWith(fresh.top); more.replaceWith(fresh.more); scrollTo(0, y);
      } }, label)));
    const top = h('div', { class: 'tonight' }, hero([...going, ...now, ...wait]),
      h('div', { class: 'tn-time' }, h('span', { class: 'kicker' }, 'You’ve got'), pick), linedUp());
    const more = h('div', { class: 'tn-more' },
      group('is-now', 'Starts right away', 'Already on Lilin', now),
      group('is-wait', 'Needs a moment', `Starts in ${WAIT}${lab.lineup ? ', or get it ready for later' : ''}`, wait, { get: true }),
      h('h2', { class: 'tn-browse' }, 'Look around'));
    // Nothing of theirs is on the server right now: what they were in still shows (it's fetched again on Play).
    return { top, more, rest: group('is-going', 'Continue watching', null, going.slice(1)) || null };
  }

  // ---------- a wait that drags on, or failed: things that start right away, while the first keeps getting ready ----------
  const MEANWHILE_MS = 15_000;
  let waitSince = 0;
  async function meanwhile() {
    const screen = document.querySelector('#getting-ready:not([hidden])');
    if (!screen || !lab.tonight) { waitSince = 0; document.querySelector('.gr-meanwhile')?.remove(); return; }
    waitSince ||= Date.now();
    const failed = screen.classList.contains('is-failed'), old = screen.querySelector('.gr-meanwhile');
    if (old || (!failed && Date.now() - waitSince < MEANWHILE_MS)) { if (old) old.firstChild.textContent = failed ? 'These start right away' : 'Or watch one of these now. This keeps getting ready.'; return; }
    const box = h('div', { class: 'gr-meanwhile', hidden: true }, h('p', {}, failed ? 'These start right away' : 'Or watch one of these now. This keeps getting ready.'));
    screen.append(box);
    const items = ((await load('all').catch(() => null))?.items || []).filter((x) => x.instant).slice(0, 3);
    if (!items.length) return;
    box.append(h('ul', {}, items.map((x) => h('li', {}, h('button', { type: 'button', class: 'title-card', onclick: () => { waitSince = 0; box.remove(); swap(x); } },
      wideArt([x.still, x.backdrop, { src: x.poster, contain: true }]), h('span', { class: 'name' }, x.title), h('span', { class: 'sub' }, [ep(x), fmtMinutes(x.minutes)].filter(Boolean).join(' · ')))))));
    box.hidden = false;
  }

  // ---------- four tabs ----------
  const HOME_OF = { discover: 'discover', live: 'discover', read: 'read', books: 'read', friends: 'friends', house: 'you', you: 'you' };
  const NAMES = { discover: 'Watch', read: 'Read' };
  const PAIRS = { discover: [['discover', 'Films & shows'], ['live', 'Live TV']], read: [['read', 'Comics'], ['books', 'Books']], you: [['you', 'You'], ['house', 'House']] };
  function tabs(allowed, current, go) {
    const on = lab.tabs && phone();
    document.body.classList.toggle('lab-tabs', on);
    for (const t of document.querySelectorAll('.tab')) {
      const v = t.dataset.view, label = t.querySelector(':scope > span');
      t.dataset.label ??= label.textContent;
      label.textContent = on && NAMES[v] ? NAMES[v] : t.dataset.label;
      if (on) t.hidden = !(HOME_OF[v] === v ? allowed.some((a) => HOME_OF[a] === v) : false);
      if (on) { if (HOME_OF[current] === v) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); }
    }
    document.querySelector('.lab-pair')?.remove();
    const pair = on && PAIRS[HOME_OF[current]]?.filter(([v]) => allowed.includes(v));
    if (!pair || pair.length < 2) return;
    const nav = h('nav', { class: 'lab-pair', 'aria-label': 'Section' }, pair.map(([v, name]) => h('button', { type: 'button', 'aria-current': v === current ? 'page' : null, onclick: () => go(v) }, name)));
    document.querySelector(`#view-${current}`)?.prepend(nav);
  }
  // A tap on a merged tab goes to the half you used last.
  const LAST = 'lilin:lead-lab:last';
  function remember(v) { try { sessionStorage.setItem(`${LAST}:${HOME_OF[v]}`, v); } catch { /* fine */ } }
  function target(tab, allowed) {
    if (!lab.tabs || !phone() || !PAIRS[tab] || tab === 'you') return tab;
    let v = null; try { v = sessionStorage.getItem(`${LAST}:${tab}`); } catch { /* fine */ }
    return v && allowed.includes(v) ? v : allowed.includes(tab) ? tab : PAIRS[tab].map(([x]) => x).find((x) => allowed.includes(x)) || tab;
  }

  // ---------- the switches ----------
  function mount() {
    const bar = h('div', { class: 'lab-bar', role: 'group', 'aria-label': 'Preview' }, h('b', {}, 'Preview'),
      IDEAS.map(([id, name]) => h('button', { type: 'button', class: id === 'tabs' ? 'is-phone' : null, 'aria-pressed': String(lab[id]), onclick: (e) => {
        lab[id] = !lab[id]; e.currentTarget.setAttribute('aria-pressed', String(lab[id]));
        try { localStorage.setItem(KEY, JSON.stringify(lab)); } catch { /* this visit only */ }
        redraw();
      } }, name)), h('a', { href: '/preview/off' }, 'Leave'));
    document.body.append(bar);
    setInterval(meanwhile, 1000);
  }
  return { build, tabs, target, remember, mount };
}
