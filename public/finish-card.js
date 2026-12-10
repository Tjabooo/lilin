// Finish cards (src/wrap.js): a small Wrapped for every show you finish.
//   - The card: full screen, in the show's own colour and logo. How long it took and across how many days, the most
//     episodes in a day, start to finish, the episode you kept going back to (or the best-rated one you saw), your
//     stars, friends who finished it too and three things to watch next. Share makes a 1080 × 1920 picture of it.
//   - When it comes up: the player asks the server after an episode ends (episodeFinished); if that was the finale the
//     card is held until the player closes, and until Medialog's rating popup (medialog.js) is done when one is up,
//     so there is never a sheet on top of a sheet. The card carries Lilin's own stars itself: one screen, not two.
//     A finish whose card was never shown (finished on the TV, app closed at the credits) comes up the next time the
//     app opens, within a few days (resume).
//   - Profiles: the Finished section (section), a stamp per finished show; each opens its card again. On someone
//     else's profile it opens their card: their numbers and stars, nothing about you.
// Motion: one entrance (the parts rise in turn, the stamp lands last), nothing that keeps moving; none of it with
// "reduce motion" on.
import { T, locale } from './i18n.js';

const SVG = 'http://www.w3.org/2000/svg';
const small = (url, size) => (url ? String(url).replace(/\/t\/p\/(w\d+|original)\//, `/t/p/${size}/`) : null);
const pad2 = (n) => String(n).padStart(2, '0');
const dateOf = (day) => new Date(`${day}T12:00:00`);

// "3 Nov", with the year when it isn't this one. long: "3 November".
export function dayText(day, { long = false, now = new Date() } = {}) {
  const d = dateOf(day);
  return d.toLocaleDateString(locale, { day: 'numeric', month: long ? 'long' : 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
// "31 h 20 min", "45 min".
export function timeText(seconds) {
  const min = Math.max(1, Math.round(seconds / 60));
  return min >= 60 ? T('{0} h {1} min', Math.floor(min / 60), min % 60) : T('{0} min', min);
}
// ★★★★½
export const starsText = (n) => (n ? '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '') : '');
const starsWord = (n) => (n === 1 ? T('1 star') : T('{0} stars', Number(n).toLocaleString(locale, { maximumFractionDigits: 1 })));

// The four numbers on the card (and on the shared picture): [{ value, label }].
export function statTiles(c) {
  const s = c.stats;
  const tiles = [];
  if (s.seconds >= 60) tiles.push({ value: timeText(s.seconds), label: s.days > 1 ? T('Across {0} days', s.days) : T('In one day') });
  tiles.push({ value: String(s.episodes), label: s.episodes === 1 ? T('Episode') : s.seasons > 1 ? T('Episodes in {0} seasons', s.seasons) : T('Episodes') });
  if (s.binge) tiles.push({ value: String(s.binge.episodes), label: T('Most in a day: {0}', dayText(s.binge.day)) });
  if (s.span) tiles.push({ value: String(s.span.days), label: s.span.days === 1 ? T('Day from start to finish') : T('Days from start to finish') });
  return tiles;
}
// The line under the name.
export function ledeText(c) {
  const when = c.stats.span ? dayText(c.stats.span.last, { long: true }) : null;
  const first = c.stats.span && c.stats.span.days > 1 ? dayText(c.stats.span.first, { long: true }) : null;
  if (c.person) {
    if (!when) return c.ended ? T('{0} finished it.', c.person.name) : T('{0} finished season {1}.', c.person.name, c.season);
    return c.ended ? T('{0} finished it on {1}.', c.person.name, when) : T('{0} finished season {1} on {2}.', c.person.name, c.season, when);
  }
  if (!when) return c.ended ? T('You finished it.') : T('You finished season {0}.', c.season);
  if (first) return c.ended ? T('You started on {0} and finished on {1}.', first, when) : T('You started on {0} and finished season {1} on {2}.', first, c.season, when);
  return c.ended ? T('You finished it on {0}.', when) : T('You finished season {0} on {1}.', c.season, when);
}
export const kickerText = (c) => (c.ended ? T('Finished') : T('Season {0} finished', c.season));
// One line about your stars next to a friend's (wrap.js matchLine).
export function matchText(m) {
  if (!m) return null;
  if (m.kind === 'same') return T('You and {0} both gave it {1}.', m.name, starsText(m.stars));
  if (m.kind === 'close') return T('You and {0} rated it within half a star.', m.name);
  return T('You and {0} see this one differently.', m.name);
}
const episodeTag = (e) => `S${e.season} · E${e.episode}`;

// rgb → { h, s, l } (0-360, 0-1, 0-1)
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const hue = !d ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return { h: Math.round((hue + 360) % 360), s, l };
}
// The card's colours from the show's picture: the room (dark, a hint of the hue), and the lit hue for numbers.
// Dark and light pairs; the stylesheet picks by theme. A grey picture keeps the theme's own colours (null).
export function cardColours(rgb) {
  if (!rgb) return null;
  const { h, s } = hsl(rgb);
  if (s < 0.1) return null;
  const pct = (x) => `${Math.round(Math.min(1, Math.max(0, x)) * 100)}%`;
  return {
    h, s,
    litDark: `hsl(${h} ${pct(Math.max(0.5, Math.min(0.85, s + 0.25)))} 72%)`, litLight: `hsl(${h} ${pct(Math.max(0.5, Math.min(0.8, s + 0.2)))} 34%)`,
    roomDark: `hsl(${h} ${pct(Math.min(0.5, s))} 11%)`, roomLight: `hsl(${h} ${pct(Math.min(0.45, s))} 90%)`,
    toneDark: `hsl(${h} ${pct(Math.min(0.6, s))} 30%)`, toneLight: `hsl(${h} ${pct(Math.min(0.45, s))} 80%)`,
  };
}

export function createFinishCard({ h, api, jsonPost, icon, people, me, playerEl, overlay, openTitle, openProfile, washColour, logoIsDark, logoIsLight, medialogOpen = () => false, busy = () => false }) {
  const light = () => document.documentElement.dataset.scheme === 'light';
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- the stamp (the hero's mark, and small on profile posters) ----------
  // A ring with the word going round it, the day in the middle. Drawn once per card; purely decoration.
  function stamp(word, lines = [], { plain = false } = {}) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('fc-stamp-svg');
    const el = (name, attrs, text) => {
      const n = document.createElementNS(SVG, name);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (text != null) n.textContent = text;
      return n;
    };
    const id = `fc-ring-${Math.random().toString(36).slice(2, 8)}`;
    const defs = el('defs', {});
    defs.append(el('path', { id, d: 'M60 60 m-44 0 a44 44 0 1 1 88 0 a44 44 0 1 1 -88 0' }));
    const round = el('text', { class: 'fc-stamp-round' });
    const tp = el('textPath', { href: `#${id}`, startOffset: '0', textLength: '268', lengthAdjust: 'spacing' }, `${word} · Lilin · ${word} · Lilin · `.toUpperCase());
    round.append(tp);
    svg.append(el('circle', { cx: 60, cy: 60, r: 57, class: 'fc-stamp-ring' }));
    if (!plain) svg.append(defs, el('circle', { cx: 60, cy: 60, r: 33, class: 'fc-stamp-ring thin' }), round);
    if (lines.length > 1) svg.append(el('text', { x: 60, y: 58, class: 'fc-stamp-big' }, lines[0]), el('text', { x: 60, y: 74, class: 'fc-stamp-small' }, lines[1]));
    else if (lines.length) svg.append(el('text', { x: 60, y: 66, class: 'fc-stamp-big' }, lines[0]));
    else svg.append(el('path', { d: 'M46 61l10 10 19-21', class: 'fc-stamp-check' }));
    return svg;
  }
  const stampLines = (c) => {
    if (!c.stats?.span) return [];
    const d = dateOf(c.stats.span.last);
    return [`${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}`, String(d.getFullYear())];
  };

  // ---------- the card ----------
  let open = null; // { key, el }
  const head = (n, text) => h('h3', { class: 'fc-head' }, h('span', { class: 'fc-head-n', 'aria-hidden': 'true' }, pad2(n)), h('span', {}, text));

  function ratingBlock(c, n) {
    if (!c.mine?.canRate) return null;
    let stars = c.mine.stars || 0;
    const note = h('p', { class: 'fc-note', role: 'status' }, stars ? starsWord(stars) : T('Tap a star. The left half gives a half star.'));
    const buttons = [1, 2, 3, 4, 5].map((i) => h('button', { type: 'button', class: 'fc-star', role: 'radio', 'aria-checked': 'false', 'aria-label': starsWord(i),
      onclick: (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const half = e.detail > 0 && e.clientX && e.clientX < r.left + r.width / 2;
        save(half ? i - 0.5 : i);
      } }, h('span', { 'aria-hidden': 'true' }, '★')));
    const group = h('div', { class: 'fc-stars', role: 'radiogroup', 'aria-label': T('Your rating') }, buttons);
    const paint = () => buttons.forEach((b, i) => {
      b.setAttribute('aria-checked', String(Math.ceil(stars) === i + 1));
      b.classList.toggle('on', i + 1 <= stars); b.classList.toggle('half', i + 0.5 === stars);
    });
    let saving = 0;
    async function save(next) {
      const before = stars;
      stars = stars === next ? 0 : next; // tapping what's picked clears it
      paint();
      const mine = ++saving;
      note.textContent = T('Saving…');
      try {
        // the whole review goes along: saving stars must not wipe words written before
        await api('/api/reviews', jsonPost({ key: c.key, title: c.title, stars: stars || null, text: c.mine.text || '', spoiler: c.mine.spoiler }));
        if (mine !== saving) return;
        c.mine.stars = stars || null;
        note.textContent = stars ? T('{0}. Saved.', starsWord(stars)) : T('Rating removed.');
      } catch (err) {
        if (mine !== saving) return;
        stars = before; paint(); note.textContent = err.message;
      }
    }
    group.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.5 : 0;
      if (!step) return;
      e.preventDefault();
      const next = Math.min(5, Math.max(0.5, (stars || 0) + step));
      if (next !== stars) save(next);
      buttons[Math.max(0, Math.ceil(next) - 1)].focus();
    });
    paint();
    return h('section', { class: 'fc-sec fc-rate' }, head(n, T('Your rating')), group, note);
  }

  function topBlock(c, n) {
    const t = c.top;
    if (!t) return null;
    const theirs = Boolean(c.person);
    const title = t.kind === 'rewatched' ? (theirs ? T('The one they kept going back to') : T('The one you kept going back to'))
      : (theirs ? T('The best-rated one they saw') : T('The best-rated one you saw'));
    const facts = [t.kind === 'rewatched' && T('Watched {0} times', t.times), t.rating != null && `★ ${Number(t.rating).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`].filter(Boolean);
    return h('section', { class: 'fc-sec fc-top' }, head(n, title),
      h('div', { class: 'fc-ep' },
        t.still && h('img', { class: 'fc-ep-still', src: small(t.still, 'w300'), alt: '', loading: 'lazy', decoding: 'async' }),
        h('div', { class: 'fc-ep-text' },
          h('span', { class: 'fc-ep-tag' }, episodeTag(t)),
          h('strong', { class: 'fc-ep-name' }, t.name || T('Episode {0}', t.episode)),
          facts.length > 0 && h('span', { class: 'fc-ep-facts' }, facts.join(' · ')))));
  }

  function friendsBlock(c, n, leave) {
    if (!c.friends?.length) return null;
    const line = matchText(c.match);
    return h('section', { class: 'fc-sec fc-friends' }, head(n, T('Finished it too')),
      h('ul', { class: 'fc-people' }, c.friends.map((f) => h('li', {},
        h('button', { type: 'button', class: 'fc-person', 'aria-label': f.stars ? `${f.name}, ${starsWord(f.stars)}` : f.name, onclick: () => leave(() => openProfile?.(f)) },
          people.face(f, { size: 40 }),
          h('span', { class: 'fc-person-name' }, f.name),
          f.stars ? h('span', { class: 'fc-person-stars', 'aria-hidden': 'true' }, starsText(f.stars)) : f.liked ? h('span', { class: 'fc-person-stars', 'aria-hidden': 'true' }, '♥') : null)))),
      line && h('p', { class: 'fc-match' }, line));
  }

  function nextBlock(c, n, leave) {
    if (!c.next?.length) return null;
    return h('section', { class: 'fc-sec fc-next' }, head(n, T('Up next for you')),
      h('ul', { class: 'fc-picks' }, c.next.map((t) => h('li', {},
        h('button', { type: 'button', class: 'fc-pick', 'aria-label': t.title, onclick: () => leave(() => openTitle(t)) },
          h('span', { class: 'fc-pick-art' }, t.poster ? h('img', { src: t.poster, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'fc-pick-name' }, t.title)),
          h('span', { class: 'fc-pick-title' }, t.title), t.year && h('span', { class: 'fc-pick-year' }, String(t.year)))))));
  }

  // The show's name: its logo when it has one (dark logos are drawn light on a dark card, light ones dark on a light
  // card), else the name in type.
  function titleBlock(c) {
    const heading = h('h2', { class: 'fc-title', id: 'fc-title' }, c.title);
    if (!c.logo?.url) return heading;
    const img = h('img', { class: `fc-logo${c.logo.aspect > 3.2 ? ' is-wide' : ''}`, src: c.logo.url, alt: c.title, decoding: 'async' });
    img.addEventListener('load', () => { if (heading.isConnected || !heading.parentNode) heading.replaceChildren(img); }, { once: true });
    logoIsDark?.(c.logo.url).then((dark) => img.classList.toggle('is-dark', Boolean(dark))).catch(() => {});
    logoIsLight?.(c.logo.url).then((lit) => img.classList.toggle('is-light', Boolean(lit))).catch(() => {});
    return heading;
  }

  function build(c, { opener = null } = {}) {
    const theirs = Boolean(c.person);
    const el = h('div', { class: `fc${theirs ? ' fc-theirs' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fc-title', tabindex: '-1' });
    // Out of the card and on to something else (a friend's profile, a title): close first, then go.
    const leave = async (go) => { try { await overlay.dismiss(); } catch { return; } go(); };
    const tiles = statTiles(c);
    const span = c.stats.span;
    const blocks = [
      h('p', { class: 'fc-kicker' }, h('i', { class: 'fc-dot', 'aria-hidden': 'true' }), kickerText(c)),
      titleBlock(c),
      h('p', { class: 'fc-lede' }, ledeText(c)),
      h('dl', { class: 'fc-stats' }, tiles.map((t) => h('div', { class: `fc-stat${t.value.length > 6 ? ' is-long' : ''}` }, h('dt', {}, t.label), h('dd', {}, t.value)))),
      span && span.days > 1 && h('div', { class: 'fc-span', role: 'img', 'aria-label': T('{0} to {1}', dayText(span.first, { long: true }), dayText(span.last, { long: true })) },
        h('span', {}, dayText(span.first)), h('i', { 'aria-hidden': 'true' }), h('span', {}, dayText(span.last))),
    ].filter(Boolean);
    // the numbered parts: only the ones with something to say, numbered as they come
    let n = 0;
    const part = (make) => { const node = make(n + 1); if (node) { n++; blocks.push(node); } };
    part((i) => topBlock(c, i));
    if (theirs) {
      part((i) => (c.theirs?.stars || c.theirs?.liked) && h('section', { class: 'fc-sec fc-rate' }, head(i, T('{0}’s rating', c.person.name)),
        h('p', { class: 'fc-theirs-stars', role: 'img', 'aria-label': c.theirs.stars ? starsWord(c.theirs.stars) : T('Liked') }, c.theirs.stars ? starsText(c.theirs.stars) : '♥')));
    } else {
      part((i) => ratingBlock(c, i));
      part((i) => friendsBlock(c, i, leave));
      part((i) => nextBlock(c, i, leave));
    }
    blocks.forEach((b, i) => b.style.setProperty('--i', String(i)));
    const hero = h('div', { class: 'fc-hero', 'aria-hidden': 'true' },
      c.backdrop && h('img', { class: 'fc-hero-img', src: small(c.backdrop, innerWidth * (devicePixelRatio || 1) > 900 ? 'w1280' : 'w780'), alt: '', decoding: 'async' }),
      h('div', { class: 'fc-hero-shade' }),
      h('div', { class: 'fc-stamp' }, stamp(T('Finished'), stampLines(c))));
    const close = h('button', { type: 'button', class: 'icon-btn fc-close', 'aria-label': T('Close'), onclick: () => overlay.close() }, icon('back'));
    const status = h('span', { class: 'fc-share-note', role: 'status' });
    const shareNow = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; status.textContent = '';
      try {
        const how = await sharePicture(c);
        if (how === 'saved') status.textContent = T('Picture saved.');
      } catch (err) { status.textContent = err.message; }
      finally { btn.disabled = false; }
    };
    const share = !theirs && h('button', { type: 'button', class: 'play-btn stroke-icon fc-share', onclick: shareNow }, icon('share'), T('Share'));
    const shareTop = !theirs && h('button', { type: 'button', class: 'icon-btn fc-share-top', 'aria-label': T('Share'), onclick: shareNow }, icon('share'));
    const show = h('button', { type: 'button', class: 'chip fc-open', onclick: () => leave(() => openTitle(c.card || { id: Number(c.key.slice(3)), type: 'tv', title: c.title, poster: c.poster, backdrop: c.backdrop })) }, theirs ? T('Open the show') : T('Show page'));
    const scroller = h('div', { class: 'fc-scroll' }, hero, h('div', { class: 'fc-body' }, blocks, h('div', { class: 'fc-actions' }, share, show, status)));
    scroller.addEventListener('scroll', () => el.classList.toggle('is-scrolled', scroller.scrollTop > hero.offsetHeight - 150), { passive: true });
    el.append(scroller, h('div', { class: 'fc-bar', 'aria-hidden': 'true' }), close, shareTop);
    // the show's own colour, as soon as it's known (remembered per device by app.js, so usually at once)
    if (c.backdrop && washColour) washColour(c.backdrop).then((rgb) => {
      const col = cardColours(rgb);
      if (!col || !el.isConnected) return;
      for (const [k, v] of Object.entries({ '--fc-lit-dark': col.litDark, '--fc-lit-light': col.litLight, '--fc-room-dark': col.roomDark, '--fc-room-light': col.roomLight, '--fc-tone-dark': col.toneDark, '--fc-tone-light': col.toneLight })) el.style.setProperty(k, v);
      el.classList.add('fc-tinted');
    }).catch(() => {});
    document.body.append(el);
    document.documentElement.classList.add('fc-on');
    requestAnimationFrame(() => { el.classList.add('open'); el.focus({ preventScroll: true }); });
    open = { key: c.key, el };
    overlay.push(() => {
      if (open?.el === el) open = null;
      el.classList.remove('open');
      document.documentElement.classList.remove('fc-on');
      setTimeout(() => el.remove(), reduced() ? 0 : 260);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
    return el;
  }

  // Opens the card for a show: yours, or (of: { id, name }) the one on someone's profile.
  async function show(key, opener = null, { of = null, data = null } = {}) {
    if (open) return null;
    let c = data;
    if (!c) {
      try { c = await api(of ? `/api/wraps/${of.id}?key=${encodeURIComponent(key)}` : `/api/me/wrap?key=${encodeURIComponent(key)}`); } catch { return null; }
    }
    if (!c?.finished || open) return null;
    const el = build(c, { opener });
    if (!of && !c.seen) api('/api/me/wrap/seen', jsonPost({ key })).catch(() => {});
    return el;
  }

  // ---------- when it comes up by itself ----------
  let armed = null; // the finale's card, waiting for the player (and Medialog's popup) to get out of the way
  // Nothing comes up by itself on the Home network's shared account: "you finished it" could be anyone in the house.
  const own = () => Boolean(me()?.email);
  let waiting = 0;
  function tryShow() {
    clearTimeout(waiting);
    if (!armed) return;
    if (!playerEl.hidden) return; // the observer below calls again when it closes
    if (medialogOpen() || open) { waiting = setTimeout(tryShow, 500); return; }
    const c = armed; armed = null;
    show(c.key, null, { data: c });
  }
  new MutationObserver(() => { if (playerEl.hidden && armed) waiting = setTimeout(tryShow, 350); }).observe(playerEl, { attributes: true, attributeFilter: ['hidden'] });

  // The player, once a finished episode's progress is saved: was that the finale? about: { titleKey, season, episode }.
  async function episodeFinished(about) {
    const key = String(about?.titleKey || '');
    if (!/^tv:\d+$/.test(key) || about.season == null || about.episode == null || !own()) return;
    try {
      const c = await api(`/api/me/wrap?key=${encodeURIComponent(key)}&just=${about.season}:${about.episode}`);
      if (!c?.fresh) return;
      armed = c;
      tryShow();
    } catch { /* no card this time: the profile's Finished shelf has it */ }
  }

  // The app just opened: a finish from the last few days whose card was never shown.
  async function resume() {
    if (!own() || armed || open) return;
    try {
      const { wrap } = await api('/api/me/wrap/unseen');
      if (!wrap || armed || open) return;
      const c = await api(`/api/me/wrap?key=${encodeURIComponent(wrap.key)}`);
      if (!c?.finished || c.seen || armed || open) return;
      if (busy() || medialogOpen() || !playerEl.hidden) return; // something else has the screen: next time
      show(c.key, null, { data: c });
    } catch { /* next time */ }
  }

  // ---------- the picture to share: 1080 × 1920, the card's numbers in the show's colours ----------
  // Pictures come through /api/art (same origin), so the canvas can be saved; any that fail are left out.
  const art = (url, size) => new Promise((resolve) => {
    const file = String(url || '').match(/\/t\/p\/[^/]+\/([A-Za-z0-9_-]{4,64}\.(?:jpg|png))$/)?.[1];
    if (!file) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img); img.onerror = () => resolve(null);
    img.src = `/api/art?path=${encodeURIComponent(`/t/p/${size}/${file}`)}`;
  });
  async function picture(c) {
    const css = getComputedStyle(document.documentElement);
    const display = css.getPropertyValue('--display').trim() || 'system-ui, sans-serif';
    const [backdrop, logo, still] = await Promise.all([art(c.backdrop, 'w780'), art(c.logo?.url, 'w500'), art(c.top?.still, 'w300'), document.fonts?.ready]);
    const rgb = c.backdrop && washColour ? await washColour(c.backdrop).catch(() => null) : null;
    const col = cardColours(rgb);
    const lit = col?.litDark || css.getPropertyValue('--bulb').trim() || '#FB2C16';
    const room = col?.roomDark || '#140A14';
    const paper = '#EFE8E1', dust = 'rgba(239, 232, 225, 0.66)', faint = 'rgba(239, 232, 225, 0.2)';
    const W = 1080, H = 1920, P = 84;
    const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const g = canvas.getContext('2d');
    g.fillStyle = room; g.fillRect(0, 0, W, H);
    // the show's picture across the top, fading into the room
    const heroH = 760;
    if (backdrop) {
      const scale = Math.max(W / backdrop.width, heroH / backdrop.height);
      const w = backdrop.width * scale, hh = backdrop.height * scale;
      g.drawImage(backdrop, (W - w) / 2, (heroH - hh) / 2, w, hh);
    }
    const fade = g.createLinearGradient(0, 0, 0, heroH);
    fade.addColorStop(0, 'rgba(0, 0, 0, 0.38)'); fade.addColorStop(0.42, 'rgba(0, 0, 0, 0.12)'); fade.addColorStop(1, room);
    g.fillStyle = fade; g.fillRect(0, 0, W, heroH + 2);
    if (col) { // a glow of the show's colour under the picture
      const glow = g.createRadialGradient(W * 0.2, heroH + 260, 0, W * 0.2, heroH + 260, 900);
      glow.addColorStop(0, col.toneDark); glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.globalAlpha = 0.42; g.fillStyle = glow; g.fillRect(0, heroH - 300, W, H - heroH + 300); g.globalAlpha = 1;
    }
    const fit = (str, font, max) => { g.font = font; let s = String(str); while (g.measureText(s).width > max && s.length > 2) s = `${s.slice(0, -2)}…`; return s; };
    const text = (str, x, y, font, colour, max = W - 2 * P) => { const s = fit(str, font, max); g.fillStyle = colour; g.fillText(s, x, y); return g.measureText(s).width; };
    const spaced = (str, x, y, font, colour, spacing) => { g.font = font; g.fillStyle = colour; if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`; g.fillText(str, x, y); const w = g.measureText(str).width; if ('letterSpacing' in g) g.letterSpacing = '0px'; return w; };
    const ticks = (x, y, w) => { g.fillStyle = faint; g.fillRect(x, y, w, 2); for (let i = 0; i < w; i += 16) g.fillRect(x + i, y + 2, 2, 8); };
    // words onto up to `max` lines; the last one is cut with … when there's more
    const wrap = (str, font, width, max = 2) => {
      g.font = font;
      const rows = [''];
      for (const w of String(str).split(/\s+/)) {
        const tryLine = rows.at(-1) ? `${rows.at(-1)} ${w}` : w;
        if (g.measureText(tryLine).width <= width || !rows.at(-1)) rows[rows.length - 1] = tryLine; else rows.push(w);
      }
      return rows.length > max ? [...rows.slice(0, max - 1), fit(rows.slice(max - 1).join(' '), font, width)] : rows;
    };

    // the stamp, top right, tilted
    g.save();
    g.translate(W - P - 130, 250); g.rotate(-0.21);
    g.strokeStyle = lit; g.fillStyle = lit; g.globalAlpha = 0.92;
    g.lineWidth = 7; g.beginPath(); g.arc(0, 0, 132, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 2.5; g.beginPath(); g.arc(0, 0, 76, 0, Math.PI * 2); g.stroke();
    const round = `${T('Finished')} · Lilin · ${T('Finished')} · Lilin · `.toUpperCase();
    g.font = `800 26px ${display}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    [...round].forEach((ch, i) => { g.save(); g.rotate((i / round.length) * Math.PI * 2 - Math.PI / 2); g.translate(0, -104); g.fillText(ch, 0, 0); g.restore(); });
    const lines = stampLines(c);
    if (lines.length) { g.font = `800 44px ${display}`; g.fillText(lines[0], 0, -8); g.font = `700 24px ${display}`; g.fillText(lines[1], 0, 30); }
    g.restore();
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';

    let y = 640;
    g.fillStyle = lit; g.beginPath(); g.arc(P + 9, y - 11, 9, 0, Math.PI * 2); g.fill();
    const kw = spaced(kickerText(c).toUpperCase(), P + 34, y, `800 30px ${display}`, lit, 5);
    ticks(P + 34 + kw + 28, y - 16, W - 2 * P - kw - 62);
    y += 44;
    if (logo) {
      const maxW = W - 2 * P - 120, maxH = 176;
      const s = Math.min(maxW / logo.width, maxH / logo.height);
      g.drawImage(logo, P, y, logo.width * s, logo.height * s);
      y += logo.height * s + 62;
    } else {
      const font = `800 92px ${display}`;
      const rows = wrap(c.title, font, W - 2 * P);
      rows.forEach((r, i) => text(r, P, y + 84 + i * 96, font, paper));
      y += rows.length * 96 + 56;
    }
    const lede = wrap(ledeText(c), `500 36px ${display}`, W - 2 * P);
    lede.forEach((r, i) => text(r, P, y + i * 48, `500 36px ${display}`, dust));
    y += lede.length * 48 + 30;

    // the numbers, two by two
    const tiles = statTiles(c).slice(0, 4);
    const colW = (W - 2 * P) / 2;
    tiles.forEach((t, i) => {
      const x = P + (i % 2) * colW, ty = y + Math.floor(i / 2) * 200;
      g.fillStyle = faint; g.fillRect(x, ty, 2, 156);
      text(t.value, x + 26, ty + 90, `800 ${t.value.length > 7 ? 76 : 104}px ${display}`, lit, colW - 50);
      spaced(fit(t.label.toUpperCase(), `700 23px ${display}`, colW - 76), x + 26, ty + 142, `700 23px ${display}`, dust, 3);
    });
    y += Math.ceil(tiles.length / 2) * 200 + 34;

    // start to finish
    const foot = H - P;
    if (c.stats.span && c.stats.span.days > 1 && y + 60 < foot - 130) {
      const a = dayText(c.stats.span.first).toUpperCase(), b = dayText(c.stats.span.last).toUpperCase();
      const font = `700 28px ${display}`;
      const aw = spaced(a, P, y + 10, font, paper, 3);
      g.font = font; if ('letterSpacing' in g) g.letterSpacing = '3px'; const bw = g.measureText(b).width; if ('letterSpacing' in g) g.letterSpacing = '0px';
      spaced(b, W - P - bw, y + 10, font, paper, 3);
      const x0 = P + aw + 26, x1 = W - P - bw - 26;
      g.fillStyle = lit; g.fillRect(x0, y - 2, x1 - x0, 3);
      for (const x of [x0, x1]) { g.beginPath(); g.arc(x, y - 0.5, 8, 0, Math.PI * 2); g.fill(); }
      y += 76;
    }

    // the episode, when there's room left above the foot
    if (c.top && y + 150 < foot - 112) {
      const t = c.top, ph = 150, pw = Math.round(ph * 16 / 9);
      let x = P;
      if (still) {
        g.save(); g.beginPath(); g.roundRect(P, y, pw, ph, 6); g.clip();
        const s = Math.max(pw / still.width, ph / still.height);
        g.drawImage(still, P + (pw - still.width * s) / 2, y + (ph - still.height * s) / 2, still.width * s, still.height * s);
        g.restore();
        x = P + pw + 32;
      }
      const label = t.kind === 'rewatched' ? T('The one you kept going back to') : T('The best-rated one you saw');
      spaced(fit(label.toUpperCase(), `700 22px ${display}`, W - P - x - 30), x, y + 30, `700 22px ${display}`, dust, 3);
      text(`${episodeTag(t)} · ${t.name || T('Episode {0}', t.episode)}`, x, y + 84, `800 42px ${display}`, paper, W - P - x);
      const facts = [t.kind === 'rewatched' && T('Watched {0} times', t.times), t.rating != null && `★ ${Number(t.rating).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`].filter(Boolean).join(' · ');
      if (facts) text(facts, x, y + 132, `600 30px ${display}`, lit, W - P - x);
      y += ph + 60;
    }

    // your stars and who it is, along the bottom
    ticks(P, foot - 92, W - 2 * P);
    const who = me()?.name || '';
    if (c.mine?.stars) { const sw = text(starsText(c.mine.stars), P, foot, `800 56px ${display}`, lit); if (who) text(who, P + sw + 26, foot - 6, `600 34px ${display}`, dust, W - 2 * P - sw - 220); }
    else if (who) text(who, P, foot - 6, `600 34px ${display}`, dust, W - 2 * P - 220);
    g.textAlign = 'right'; text('lilin', W - P, foot, `800 52px ${display}`, paper); g.textAlign = 'left';
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  // Share the picture where the device can (phones: the share sheet), else download it.
  async function sharePicture(c) {
    const blob = await picture(c);
    if (!blob) throw new Error(T('Couldn’t make the picture.'));
    const name = `${String(c.title || 'lilin').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lilin'}-finished.png`;
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: T('I finished {0}', c.title) }); return 'shared'; }
      catch (err) { if (err.name === 'AbortError') return 'cancelled'; }
    }
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return 'saved';
  }

  // ---------- profiles: the Finished section ----------
  // ctx: the profile's page state (profiles.js), d: its data (d.finished: { items, total, more }).
  // ui: { sectionBox, paint } from profiles.js.
  function section(ctx, d, ui) {
    const first = d.finished;
    if (!first) return null;
    const items = ctx.finishedAll || first.items || [];
    if (!items.length) return d.me ? ui.sectionBox('finished', T('Finished shows'), null, h('p', { class: 'pf-empty' }, T('Shows you finish get a stamp here.'))) : null;
    const more = ctx.finishedAll ? ctx.finishedMore : first.more;
    const of = d.me ? null : d.person;
    // On your own shelf, shows you hide from your profile (profile-hidden.js) get a small eye under the poster:
    // the server already leaves them out for everyone else.
    const hiddenKeys = new Set(d.me ? d.hiddenKeys || [] : []);
    const item = (x) => {
      const title = x.card?.title || x.title;
      const hid = hiddenKeys.has(x.key);
      const label = [title, x.ended ? T('Finished') : T('Season {0} finished', x.season), x.stars && starsWord(x.stars), hid && T('Hidden from your profile. Only you see it here.')].filter(Boolean).join(', ');
      const btn = h('button', { type: 'button', class: 'pf-poster fc-stamped', 'aria-label': label, title },
        x.card?.poster ? h('img', { src: small(x.card.poster, 'w185'), alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'pf-poster-title' }, title),
        h('span', { class: 'fc-mark', 'aria-hidden': 'true' }, stamp('', [], { plain: true })));
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { await show(x.key, btn, { of }); } finally { btn.disabled = false; }
      });
      return h('li', {}, btn, h('div', { class: 'pf-under' },
        x.stars ? h('span', { class: 'pf-stars', 'aria-hidden': 'true' }, starsText(x.stars)) : null,
        h('span', { class: 'pf-eps' }, x.ended ? dayText(localDayOf(x.finishedAt)) : `S${x.season}`),
        hid && h('span', { class: 'pf-hidden-mark fc-hidden', 'aria-hidden': 'true', title: T('Hidden from your profile. Only you see it here.') }, icon('eye-off'))));
    };
    return ui.sectionBox('finished', T('Finished shows'), h('span', { class: 'pf-sec-note' }, String(first.total)),
      h('ul', { class: `pf-strip fc-shelf${ctx.finishedAll ? ' pf-strip-all' : ''}` }, items.map(item)),
      more && h('button', { type: 'button', class: 'pf-more', onclick: async (e) => {
        const btn = e.currentTarget; btn.disabled = true;
        try {
          const page = await api(`/api/wraps/${d.person.id}?offset=${items.length}`);
          ctx.finishedAll = [...items, ...page.items]; ctx.finishedMore = page.more;
          ui.paint(ctx);
        } catch { btn.disabled = false; }
      } }, h('span', {}, T('More')), icon('chevron')));
  }
  const localDayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

  return { show, episodeFinished, resume, section, picture, isOpen: () => Boolean(open) };
}
