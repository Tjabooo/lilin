// Profiles: everyone's own page, a bit like Letterboxd. Picture, name, @username, pronouns and bio; four favourite
// films or shows; what they watched lately (a diary behind "More activity"), their stars, reviews, likes and
// friends. The owner of a profile decides how it looks (accent, banner, name font, poster shape, background,
// layout, which sections show and in what order) and who sees it (everyone, friends, only them).
// Server side: src/profiles.js, /api/profiles.
//
// A profile is a full-screen page of its own (.pf). Opened from the header face, Settings, Friends or a review it
// sits under title pages, so tapping a poster opens the title on top and Back comes back. Opened from inside a
// title page or a sheet it's "nested" and sits over them instead; a poster then closes it and opens the title in
// the title page (whose Back returns to the title it was on). The editor opens in the picker sheet and repaints
// the page underneath as you change things, so you see the result before saving.
//
// app.js passes in its helpers; this file has no globals beyond the DOM.
import { T, locale as appLocale } from './i18n.js';
import { scrollMode } from './motion.js';
import { tintOf } from './people.js';
import { readMore } from './reviews.js';
import { createTasteMatch } from './taste-match.js'; // taste: Taste match on a friend's profile
import { profilePaint, partnerOf } from './profile-colors.js'; // profile colours: the text follows the picked colour

const ACCENTS = ['#F4C152', '#FF9B85', '#E9A0C4', '#C3ACF2', '#93D6BA', '#97C9F2', '#F5AE6B', '#FF8C1A', '#E5484D', '#7FD1FF', '#B8E986', '#EDE6DD'];
const GRADIENTS = ['ember', 'dusk', 'ocean', 'forest', 'rose', 'aurora', 'sunset', 'mono'];
// page colours (Look → Background → Colour): brights, then darks and pastels; the page is exactly the one picked
const PAGE_COLORS = ['#ff4d1f', '#e5484d', '#ff6f91', '#d946ef', '#8b5cf6', '#4f6bff', '#0ea5e9', '#14b8a6', '#22c55e', '#a3e635', '#f5a524', '#94a3b8',
  '#0b0b0f', '#1b2a4a', '#1f3d2b', '#3b1028', '#f7f4ee', '#f3e6cf', '#f9c9d6', '#dcd0ff', '#c9efdc', '#cfe6ff'];
const STAT_KEYS = ['films', 'filmsThisYear', 'shows', 'episodes', 'hours', 'reviews', 'likes', 'books', 'manga', 'manhwa', 'manhua', 'chapters'];
const STATS_DEFAULT = ['films', 'filmsThisYear', 'episodes', 'hours'];
const STAT_NAMES = { films: T('Films'), filmsThisYear: T('This year'), shows: T('Shows'), episodes: T('Episodes'), hours: T('Hours'), reviews: T('Reviews'), likes: T('Likes'),
  books: T('Books'), manga: T('Manga'), manhwa: T('Manhwa'), manhua: T('Manhua'), chapters: T('Chapters') };
const MAX_STATUS = 80;
const BANNER_MAX = 8 * 1024 * 1024;
const HEX = /^#[0-9a-f]{6}$/;
const hexOnly = (c) => (HEX.test(String(c || '')) ? c : null); // the only colours that go into a style attribute
const FONTS = [['display', T('Bold')], ['condensed', T('Tall')], ['light', T('Light')], ['serif', T('Serif')], ['mono', T('Mono')], ['rounded', T('Rounded')]];
const POSTERS = [['soft', T('Soft')], ['square', T('Square')], ['round', T('Round')], ['polaroid', T('Polaroid')]];
// Look → Style: Lilin's own panels, soft rounded cards, or open (no boxes); Look → Pattern: a faint texture
const FRAMES = [['panel', T('Panels')], ['soft', T('Soft')], ['open', T('Minimal')]];
const FRAME_HINTS = { panel: T('Lilin’s own look: square panels, numbered sections.'), soft: T('Rounded cards and plain headings.'), open: T('No boxes: everything sits right on your background.') };
const PATTERNS = [['none', T('None')], ['dots', T('Dots')], ['grid', T('Grid')], ['stripes', T('Stripes')], ['grain', T('Grain')], ['stars', T('Stars')], ['hearts', T('Hearts')]];
const frameOf = (look) => (FRAMES.some(([k]) => k === look?.frame) ? look.frame : 'panel');
const patternOf = (look) => (PATTERNS.some(([k]) => k === look?.pattern) && look.pattern !== 'none' ? look.pattern : null);
const SECTION_NAMES = { favorites: T('Favourites'), recent: T('Recent activity'), finished: T('Finished shows'), stats: T('Numbers'), ratings: T('Ratings'), match: T('Taste match'), anime: T('Anime'), reviews: T('Reviews'), quotes: T('Quotes'), lists: T('Lists'), liked: T('Liked'), friends: T('Friends'), comments: T('Comments') };
const VISIBILITY = [['public', T('Everyone')], ['friends', T('Friends')], ['private', T('Only me')]];
const VISIBILITY_HINTS = {
  public: T('Everyone on this Lilin can see your profile.'),
  friends: T('Only your friends can see your profile. Others see your name and picture.'),
  private: T('Only you can see your profile. Others see your name and picture.'),
};
const MAX_BIO = 300;

const keyOf = (c) => (c?.key || (c?.type && c?.id != null ? `${c.type}:${c.id}` : null));
const small = (url, size = 'w185') => (url ? String(url).replace(/\/t\/p\/(w\d+|original)\//, `/t/p/${size}/`) : null);
const big = (url) => (url ? String(url).replace(/\/t\/p\/(w\d+|original)\//, '/t/p/w1280/') : null);

// Drag to reorder an <ol> whose rows match `list` one to one: grab a row by its .pf-grip (or anywhere that isn't a
// control, with a mouse) and drop it where it belongs. The other rows slide out of the way while it moves, and the
// sheet scrolls when the row is held near its top or bottom. On drop `list` is reordered and done() redraws.
// The up/down buttons stay for keyboards and screen readers. Also used by lists.js for a list's titles.
export function dragSort(ol, list, done) {
  ol.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('li');
    if (!li || li.parentElement !== ol || e.button > 0 || ol.classList.contains('pf-sorting')) return;
    if (!e.target.closest('.pf-grip') && (e.pointerType !== 'mouse' || e.target.closest('button, input, a, label, select'))) return;
    const rows = [...ol.children];
    const from = rows.indexOf(li);
    if (from < 0 || rows.length < 2) return;
    e.preventDefault();
    const box = ol.getBoundingClientRect();
    const slots = rows.map((r) => { const b = r.getBoundingClientRect(); return { top: b.top - box.top, h: b.height }; });
    const own = slots[from];
    const grab = e.clientY - box.top - own.top;
    const lowest = slots[slots.length - 1].top + slots[slots.length - 1].h - own.h;
    const scroller = ol.closest('.sheet') || document.scrollingElement;
    let y = e.clientY;
    let to = from;
    let frame = 0;
    try { li.setPointerCapture(e.pointerId); } catch { /* fine without */ }
    ol.classList.add('pf-sorting');
    li.classList.add('pf-lifted');
    const place = () => {
      const at = Math.max(0, Math.min(lowest, y - ol.getBoundingClientRect().top - grab));
      li.style.transform = `translateY(${at - own.top}px)`;
      const mid = at + own.h / 2;
      to = slots.findIndex((s) => mid < s.top + s.h);
      if (to < 0) to = slots.length - 1;
      rows.forEach((r, i) => {
        if (r === li) return;
        const shift = from < to && i > from && i <= to ? -own.h : from > to && i >= to && i < from ? own.h : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    // Held near the edge of the scrolling sheet: scroll it, a little faster the closer the finger is.
    const tick = () => {
      const view = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
      const edge = 56;
      const by = y < view.top + edge ? -Math.ceil((view.top + edge - y) / 6) : y > view.bottom - edge ? Math.ceil((y - view.bottom + edge) / 6) : 0;
      if (by) { scroller.scrollTop += by; place(); }
      frame = requestAnimationFrame(tick);
    };
    const moveTo = (ev) => { y = ev.clientY; place(); };
    const drop = () => {
      cancelAnimationFrame(frame);
      li.removeEventListener('pointermove', moveTo); li.removeEventListener('pointerup', drop); li.removeEventListener('pointercancel', drop);
      ol.classList.remove('pf-sorting');
      li.classList.remove('pf-lifted');
      for (const r of rows) r.style.transform = '';
      if (to !== from) { const [x] = list.splice(from, 1); list.splice(to, 0, x); done(); }
    };
    li.addEventListener('pointermove', moveTo);
    li.addEventListener('pointerup', drop);
    li.addEventListener('pointercancel', drop);
    place();
    frame = requestAnimationFrame(tick);
  });
  return ol;
}

export function createProfiles({ h, emptyPage, api, jsonPost, toast, icon, people, me, openTitle, openComic = null, overlay, picker, copyText, friendsChanged = () => {}, findTitle = null, actionToast = null,
  changePicture, removePicture, savePicture = null, saveName, mineChanged = () => {}, lists = () => null, toneOf = () => Promise.resolve(null), medialog = null, finish = () => null,
  notice = null }) { // notice: app.js's "couldn't load" card with Try again
  const locale = () => appLocale;
  const nestedNow = () => ['#sheet', '#picker'].some((s) => document.querySelector(s)?.classList.contains('open'))
    || Boolean(document.querySelector('.pf.pf-nested.open'));

  // ---------- opening ----------
  const openPages = new Set(); // profile pages on screen (refreshMine redraws your own)
  // target: { id } or { handle } (a person from anywhere: { id, name, avatar } shows their face while it loads).
  function open(target, opener) {
    if (!target || (!target.id && !target.handle)) return;
    const nested = nestedNow();
    const page = h('div', { class: `pf${nested ? ' pf-nested' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': target.name ? T('{0}’s profile', target.name) : T('Profile'), tabindex: '-1' });
    const ctx = { page, nested, data: null, target, draft: null, diary: null, allReviews: null, likedAll: null };
    const nameOf = (el) => el.getAttribute('aria-label') || el.textContent;
    const from = opener?.classList?.[0] && { css: `.${CSS.escape(opener.classList[0])}`, name: nameOf(opener) };
    page.append(skeleton(target, ctx));
    document.body.append(page);
    openPages.add(ctx);
    // The bar turns to glass (and shows the @username) once the banner has scrolled away.
    let frame = 0;
    page.addEventListener('scroll', () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; const on = page.scrollTop > 140; if (on !== Boolean(ctx.scrolled)) { ctx.scrolled = on; page.classList.toggle('scrolled', on); } });
    }, { passive: true });
    requestAnimationFrame(() => { page.classList.add('open'); page.focus({ preventScroll: true }); });
    const hashBefore = location.hash;
    overlay.push(() => {
      ctx.closed = true;
      openPages.delete(ctx);
      page.classList.remove('open');
      setTimeout(() => page.remove(), 320);
      if (location.hash.startsWith('#@') && hashBefore !== location.hash) history.replaceState(history.state, '', `${location.pathname}${location.search}${hashBefore.startsWith('#@') ? '' : hashBefore}`);
      // The page under it may have been drawn again meanwhile (a live update): then the keyboard goes back to the same button in the new one.
      const back = opener?.isConnected ? opener : from && [...document.querySelectorAll(from.css)].find((el) => !page.contains(el) && el.getClientRects().length && nameOf(el) === from.name);
      back?.focus?.({ preventScroll: true });
    });
    load(ctx);
    return ctx;
  }
  // Your own page; edit: straight into the editor, over the page it previews on (You's Edit profile).
  const openMine = (opener, { edit = false, focus = null } = {}) => {
    const m = me();
    if (!m) return;
    const ctx = open({ id: m.id, name: m.name, avatar: m.avatar }, opener);
    if (edit && ctx) ctx.editOnLoad = { opener, focus };
  };
  // A link to a profile (/#@ebicat) opens it once Lilin has started.
  // comment: the comment a tapped notification is about; the page scrolls to it. Returns true when the hash is a profile.
  function fromHash(hash = location.hash, { comment = null } = {}) {
    const m = /^#@([A-Za-z0-9._]{1,24})$/.exec(hash);
    if (!m) return false;
    const showing = onTop(hash); // read it again (the new comment isn't on it yet) instead of opening it twice
    const ctx = showing || open({ handle: m[1] });
    if (comment) ctx.jumpTo = Number(comment);
    if (showing) load(ctx);
    return true;
  }
  // The page of this /#@handle when it's the last thing opened (nothing over it), else null.
  function onTop(hash) {
    const top = [...document.querySelectorAll('.pf.open')].pop();
    if (!top || `#@${top.dataset.handle}` !== hash || document.querySelector('.sheet.open, .mg-sheet, .bk-sheet, .mg-reader, .bk-reader')) return null;
    return [...openPages].find((c) => c.page === top && !c.draft && !c.repaint) || null;
  }
  const editing = () => [...openPages].some((c) => c.draft);
  // Scrolls to the comment in ctx.jumpTo and lights it up for a moment; one that's gone: the comments themselves.
  async function jumpToComment(ctx) {
    const id = ctx.jumpTo;
    delete ctx.jumpTo;
    const find = () => ctx.page.querySelector(`[data-comment="${id}"]`);
    for (let i = 0; i < 5 && !find() && ctx.data?.comments?.more && !ctx.closed; i++) if (!await moreComments(ctx)) break;
    if (ctx.closed) return;
    const row = find();
    const spot = row || ctx.page.querySelector('.pf-comments');
    if (!spot) return;
    const go = () => { if (spot.isConnected) spot.scrollIntoView({ block: row ? 'center' : 'start' }); };
    requestAnimationFrame(go);
    // Pictures above it still coming in push it down: once more, unless you've scrolled yourself.
    let moved = false;
    for (const type of ['touchstart', 'wheel', 'keydown', 'pointerdown']) ctx.page.addEventListener(type, () => { moved = true; }, { once: true, passive: true });
    setTimeout(() => { if (!moved && !ctx.closed) go(); }, 700);
    row?.classList.add('is-linked');
  }

  async function load(ctx) {
    const t = ctx.target;
    try {
      const mine = me() && t.id === me().id;
      ctx.data = await api(mine ? '/api/profiles/me' : t.id ? `/api/profiles/${t.id}` : `/api/profiles/@${encodeURIComponent(t.handle)}`);
    } catch (err) {
      ctx.page.replaceChildren(topBar(ctx), h('div', { class: 'pf-gone' }, h('h2', {}, T('Couldn’t open this profile')), h('p', { class: 'muted' }, err.message)));
      return;
    }
    if (ctx.closed) return;
    // The address shows whose profile this is (/#@ebicat), while it's the page on top.
    const top = [...document.querySelectorAll('.pf.open')].pop();
    ctx.page.dataset.handle = ctx.data.person.handle;
    if (top === ctx.page) history.replaceState(history.state, '', `${location.pathname}${location.search}#@${ctx.data.person.handle}`);
    paint(ctx);
    if (ctx.data.me) { own.data = ctx.data; own.at = Date.now(); }
    if (ctx.jumpTo) jumpToComment(ctx);
    if (ctx.editOnLoad !== undefined) { const { opener, focus } = ctx.editOnLoad; delete ctx.editOnLoad; openEditor(ctx, opener, focus); }
  }

  // ---------- the page ----------
  function paint(ctx) {
    if (ctx.closed) return;
    if (ctx.repaint) { ctx.repaint(); return; } // one of You's own lists (privateList)
    const d = ctx.draft ? previewOf(ctx.data, ctx.draft) : ctx.data;
    const look = d.look || {};
    const paint = paintOf(look, look.accent || tintOf(d.person.name));
    const page = ctx.page;
    const scrollTop = page.scrollTop; // before anything changes: asked for later it costs a layout
    page.className = ['pf', 'open', ctx.nested && 'pf-nested', `pf-font-${look.font || 'display'}`, `pf-posters-${look.posters || 'soft'}`,
      `pf-bg-${paint ? 'color' : look.background === 'color' ? 'glow' : look.background || 'glow'}`, `pf-align-${look.align || 'center'}`, paint && 'pf-painted', paint?.page2 && 'pf-paint-grad',
      `pf-frame-${frameOf(look)}`, paint && (paint.light ? 'pf-ink-light' : 'pf-ink-dark'),
      d.locked && 'pf-locked', ctx.scrolled && 'scrolled'].filter(Boolean).join(' ');
    paintVars(page, look, paint, d.person.name);
    page.setAttribute('aria-label', T('{0}’s profile', d.person.name));
    const banner = bannerOf(d);
    page.replaceChildren(...[ // filter: replaceChildren writes null/false out as text
      patternLayer(look),
      topBar(ctx, d),
      look.background === 'image' && banner ? h('div', { class: 'pf-wash', 'aria-hidden': 'true' }, h('img', { src: small(banner, 'w300'), alt: '', decoding: 'async' })) : null,
      h('div', { class: `pf-banner${bannerClass(look, banner, paint)}`, 'aria-hidden': 'true' },
        banner && look.banner !== 'none' && h('img', { src: banner, alt: '', decoding: 'async' })),
      head(ctx, d),
      !d.locked && d.pinned && pinnedBox(ctx, d),
      ...(d.locked ? [lockedNote(ctx, d)] : sections(ctx, d)),
      !d.locked && d.person.since && h('p', { class: 'pf-since' }, T('On Lilin since {0}', new Date(d.person.since).toLocaleDateString(locale(), { month: 'long', year: 'numeric' })))].filter(Boolean));
    if (scrollTop) page.scrollTop = scrollTop;
  }

  function bannerOf(d) {
    const look = d.look || {};
    if (look.banner === 'none' || look.banner === 'gradient') return null;
    if (d.locked) return null;
    return d.banner || null;
  }
  // The banner's look when there's no picture: page colours (gradient) or nothing (solid), else a preset gradient.
  function bannerClass(look, banner, paint) {
    if (look.banner === 'none') return ' pf-banner-none';
    if (banner) return '';
    if (paint) return paint.page2 ? ' pf-grad pf-grad-page' : ' pf-grad pf-banner-flat';
    return ` pf-grad pf-grad-${look.banner === 'gradient' ? look.gradient : 'ember'}`;
  }

  // ---------- colours ----------
  // A picked page colour is used as it is; the page's text turns light or dark to read on it (profile-colors.js).
  function paintOf(look, accent) {
    if (look?.background !== 'color') return null;
    return profilePaint(look, accent);
  }
  // Scoped to the profile page (or the editor's card): the accent, the page colours, the banner's focal point.
  function paintVars(el, look, paint, name) {
    const set = (k, v) => (v ? el.style.setProperty(k, v) : el.style.removeProperty(k));
    set('--pf-accent', hexOnly(paint?.accent) || look.accent || tintOf(name));
    set('--pf-page', hexOnly(paint?.page));
    set('--pf-page2', hexOnly(paint?.page2));
    set('--pf-text', hexOnly(paint?.text));
    set('--pf-text2', hexOnly(paint?.text2));
    set('--pf-on-accent', hexOnly(paint?.onAccent));
    set('--pf-c1', paint ? hexOnly(look.pageColor) : null);
    set('--pf-c2', paint ? hexOnly(look.pageGradient !== false && look.pageColor2) || hexOnly(look.pageColor) : null);
    const y = Number(look.bannerY);
    set('--pf-banner-y', Number.isFinite(y) ? `${Math.min(100, Math.max(0, Math.round(y)))}%` : null);
  }

  // The review they pinned, above everything else.
  function pinnedBox(ctx, d) {
    return sectionBox('pinned', T('Pinned review'), h('span', { class: 'pf-sec-note pf-pin-note', 'aria-hidden': 'true' }, icon('bookmark')),
      h('ul', { class: 'pf-reviews' }, reviewCard(ctx, d.pinned)));
  }

  function skeleton(t, ctx) {
    return h('div', { class: 'pf-skel' }, topBar(ctx),
      h('div', { class: 'pf-banner pf-grad pf-grad-ember', 'aria-hidden': 'true' }),
      h('div', { class: 'pf-head' }, h('div', { class: 'pf-face' }, people.face(t.name ? t : { name: '·' }, { size: 104 })),
        t.name ? h('h2', { class: 'pf-name' }, t.name) : h('div', { class: 'pf-line skel' }), h('div', { class: 'pf-line short skel' })));
  }

  function topBar(ctx, d) {
    const back = h('button', { type: 'button', class: 'icon-btn pf-back', 'aria-label': T('Back'), onclick: () => overlay.close() }, icon('back'));
    const right = [];
    if (d && !d.locked && !d.solo && d.person.handle) { // solo (Restrict): a private page, nothing to share
      right.push(h('button', { type: 'button', class: 'icon-btn', 'aria-label': T('Share profile'), title: T('Share profile'), onclick: () => share(d) }, icon('share')));
    }
    const bar = h('div', { class: 'pf-bar' }, back, h('span', { class: 'pf-bar-title' }, d ? `@${d.person.handle}` : ''), h('div', { class: 'pf-bar-actions' }, ...right));
    return bar;
  }

  async function share(d) {
    const url = `${location.origin}/#@${d.person.handle}`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: T('{0} on Lilin', d.person.name), url }); return; } catch (err) { if (err?.name === 'AbortError') return; }
    }
    if (await copyText(url)) toast(T('Link copied. It opens for people who can see your profile.'));
  }

  function head(ctx, d) {
    const p = d.person;
    const lb = !d.locked && d.letterboxd?.linked && d.letterboxd;
    const sub = [h('span', { class: 'pf-handle' }, `@${p.handle}`), p.pronouns && h('span', { class: 'pf-pronouns' }, p.pronouns),
      lb && h('a', { class: 'pf-lb-link', href: lb.url, target: '_blank', rel: 'noopener noreferrer', title: T('{0} on Letterboxd', lb.username) }, T('Letterboxd')),
      ...(d.locked ? [] : (d.anime || []).filter((a) => !d.me || a.stats).map((a) => h('a', { class: 'pf-lb-link', href: a.url, target: '_blank', rel: 'noopener noreferrer', title: T('{0} on {1}', a.username, a.name) }, a.service === 'mal' ? 'MAL' : a.name)))].filter(Boolean);
    return h('header', { class: 'pf-head' },
      d.me && changePicture
        ? h('button', { type: 'button', class: 'pf-face pf-face-mine', 'aria-label': p.avatar ? T('Change your picture') : T('Add a picture'),
          title: p.avatar ? T('Change your picture') : T('Add a picture'),
          onclick: (e) => changePicture({ opener: e.currentTarget, over: ctx.nested, done: () => load(ctx) }) },
        people.face(p, { size: 104 }), h('span', { class: 'pf-face-cam', 'aria-hidden': 'true' }, icon('camera')))
        : h('div', { class: 'pf-face' }, people.face(p, { size: 104 })),
      h('h2', { class: 'pf-name' }, p.name),
      h('div', { class: 'pf-sub' }, ...sub.flatMap((x, i) => (i ? [h('span', { class: 'pf-dot', 'aria-hidden': 'true' }, '·'), x] : [x]))),
      !d.locked && p.status?.text && h('p', { class: 'pf-status' }, h('span', { class: 'pf-status-dot', 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, `${T('Status')}: `), p.status.text),
      !d.locked && p.bio && h('p', { class: 'pf-bio' }, p.bio),
      actions(ctx, d),
      d.ownerPeek && h('p', { class: 'pf-vis pf-owner-peek', title: T('Owners can see every profile.') }, icon('lock'),
        d.visibility === 'friends' ? T('Friends only · you see it as an owner') : T('Private · you see it as an owner')),
      !d.locked && showStats(d) && statsRow(d.stats, d.statKeys));
  }

  function actions(ctx, d) {
    // friends: Restrict. Their own page, only for them: Edit, but no "Visible to"
    if (d.solo) return h('div', { class: 'pf-actions' }, h('button', { type: 'button', class: 'chip pf-edit', onclick: (e) => openEditor(ctx, e.currentTarget) }, icon('pencil'), T('Edit profile')),
      h('span', { class: 'pf-vis', title: T('Nobody else can open it, whatever you change.') }, icon('lock'), T('Private: only you can see it')));
    if (d.me) {
      const vis = VISIBILITY.find(([k]) => k === d.visibility)?.[1] || '';
      return h('div', { class: 'pf-actions' },
        h('button', { type: 'button', class: 'chip pf-edit', onclick: (e) => openEditor(ctx, e.currentTarget) }, icon('pencil'), T('Edit profile')),
        h('span', { class: 'pf-vis', title: VISIBILITY_HINTS[d.visibility] }, icon(d.visibility === 'public' ? 'globe' : 'lock'), T('Visible to: {0}', vis)));
    }
    const f = d.friend;
    if (!f || f === 'unavailable') {
      if (f === 'unavailable') return null;
      return h('div', { class: 'pf-actions' }, h('button', { type: 'button', class: 'chip pf-friend', onclick: (e) => befriend(ctx, 'request', e.currentTarget) }, icon('plus'), T('Add friend')));
    }
    if (f === 'received') return h('div', { class: 'pf-actions' }, h('button', { type: 'button', class: 'chip pf-friend pf-friend-yes', onclick: (e) => befriend(ctx, 'accept', e.currentTarget) }, icon('check'), T('Accept friend request')));
    if (f === 'sent') return h('div', { class: 'pf-actions' }, h('span', { class: 'pf-vis' }, icon('clock'), T('Friend request sent')));
    return h('div', { class: 'pf-actions' }, h('span', { class: 'pf-vis pf-is-friend' }, icon('check'), T('Friends')));
  }

  async function befriend(ctx, action, btn) {
    btn.disabled = true;
    try {
      const r = await api(`/api/friends/${action}`, jsonPost({ id: ctx.data.person.id }));
      toast(r.state === 'friend' ? T('You and {0} are friends now', ctx.data.person.name) : T('Friend request sent to {0}', ctx.data.person.name));
      friendsChanged();
      await load(ctx); // a friend may now see more
    } catch (err) { toast(err.message); btn.disabled = false; }
  }

  // keys: which numbers they chose to show (Edit profile → Page → Numbers), up to four.
  function statsRow(s, keys = STATS_DEFAULT) {
    const one = { films: T('Film'), shows: T('TV show'), episodes: T('Episode'), hours: T('Hour'), reviews: T('Review'), likes: T('Like'), books: T('Book'), chapters: T('Chapter') };
    const list = (keys?.length ? keys : STATS_DEFAULT).filter((k) => STAT_KEYS.includes(k)).slice(0, 4);
    const tiles = list.map((k) => [s[k], s[k] === 1 && one[k] ? one[k] : STAT_NAMES[k]]);
    return h('dl', { class: 'pf-stats', style: `grid-template-columns:repeat(${tiles.length},minmax(0,1fr))` },
      tiles.map(([n, label]) => {
        const num = Number(n || 0).toLocaleString(locale());
        // --n = characters: the number shrinks to fit its tile instead of running into the next one (3,463)
        return h('div', { class: 'pf-stat' }, h('dt', {}, label), h('dd', {}, h('span', { class: 'pf-stat-n', style: `--n:${num.length}` }, num)));
      }));
  }

  function lockedNote(ctx, d) {
    const name = d.person.name;
    const text = d.friend === 'unavailable' ? T('Profiles aren’t available here.')
      : d.visibility === 'friends' ? T('{0} shares this profile with friends only.', name) : T('{0} keeps this profile private.', name);
    return h('section', { class: 'pf-lockcard' }, h('span', { class: 'pf-lock-icon', 'aria-hidden': 'true' }, icon('lock')), h('p', {}, text));
  }

  const on = (d, id) => (d.sections || []).some((s) => s.id === id && s.on);

  // A profile nobody has filled in yet: nothing watched, rated, reviewed or finished.
  const isNew = (d) => !d.recent?.length && !d.ratings?.total && !d.reviews?.reviews?.length && !d.finished?.items?.length;
  const showStats = (d) => on(d, 'stats') && d.stats && ((d.me && !isNew(d)) || (d.statKeys?.length ? d.statKeys : STATS_DEFAULT).some((k) => d.stats[k] > 0)); // no row of zeros
  // Your own new profile: the sections that fill in by themselves as one list, not a wall of empty boxes.
  const FILLS_IN = ['recent', 'finished', 'ratings', 'anime', 'reviews', 'quotes'];
  // What makes a profile yours; without any of these a visitor reads that it's new, above the comments.
  const NOT_CONTENT = ['match', 'friends', 'comments'];

  function sections(ctx, d) {
    const out = [], later = [];
    let laterAt = -1, content = false;
    for (const s of d.sections || []) {
      if (!s.on || s.id === 'stats') continue;
      const node = SECTION[s.id]?.(ctx, d);
      if (!node) continue;
      const empty = d.me && isNew(d) && FILLS_IN.includes(s.id) && node.querySelector('.pf-empty');
      if (empty) {
        if (laterAt < 0) laterAt = out.length;
        later.push(h('li', {}, h('strong', {}, SECTION_NAMES[s.id]), h('span', {}, empty.textContent)));
        continue;
      }
      if (!NOT_CONTENT.includes(s.id)) content = true;
      out.push(node);
    }
    if (later.length) {
      out.splice(laterAt, 0, sectionBox('later', T('Fills in as you go'), null,
        h('p', { class: 'pf-empty' }, T('Only you see this list. Each part shows up for others once there’s something in it.')), h('ul', { class: 'pf-later' }, later)));
    }
    if (!content && !d.me) out.unshift(h('p', { class: 'pf-empty pf-quiet' }, T('Nothing here yet. What {0} watches, rates and picks as favourites shows up here.', d.person.name)));
    if (d.me && d.hidden?.length) out.push(hiddenShelf(ctx, d)); // hide from my profile
    return out;
  }

  // Your own profile only: everything you keep off it, so you know what others don't see. A title's ⋯ menu brings it back.
  function hiddenShelf(ctx, d) {
    return sectionBox('hidden', T('Hidden from others'), h('span', { class: 'pf-sec-note' }, String(d.hidden.length)),
      h('p', { class: 'pf-hidden-note' }, icon('eye-off'), h('span', {}, T('Only you see these on your profile. To show one again, open it and pick Show on my profile in ⋯.'))),
      h('ul', { class: 'pf-strip' }, d.hidden.map((x) => h('li', {}, posterButton(ctx, x.card, x, { size: 'w185', hid: true })))));
  }

  const sectionBox = (id, title, extra, ...kids) => h('section', { class: `pf-sec pf-sec-${id}`, 'aria-label': title },
    h('div', { class: 'pf-sec-head' }, h('h3', { class: 'pf-kicker' }, title), extra), ...kids);

  function stars(n, cls = 'pf-stars') {
    if (!n) return null;
    // Letterboxd style: ★★★½
    const label = n === 1 ? T('1 star') : T('{0} stars', Number(n).toLocaleString(locale(), { maximumFractionDigits: 1 }));
    return h('span', { class: cls, role: 'img', 'aria-label': label }, '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : ''));
  }

  // Hide from my profile: on your own profile, titles others don't see carry an eye mark.
  const isHiddenKey = (ctx, key) => Boolean(key && ctx?.data?.me && ctx.data.hiddenKeys?.includes(key));
  const HIDDEN_TIP = T('Hidden from your profile. Only you see it here.');
  const hiddenMark = (ctx, key) => isHiddenKey(ctx, key) && h('span', { class: 'pf-hidden-mark', role: 'img', 'aria-label': HIDDEN_TIP, title: HIDDEN_TIP }, icon('eye-off'));

  function posterButton(ctx, card, fallback, { size = 'w342', label, hid = false } = {}) {
    const title = card?.title || fallback?.title || '';
    const hidden = hid && isHiddenKey(ctx, fallback?.key);
    const poster = fallback?.seasonPoster || card?.poster; // the season they're on, not the show's newest
    const btn = h('button', { type: 'button', class: `pf-poster${hidden ? ' is-hidden-title' : ''}`, 'aria-label': hidden ? `${label || title}, ${HIDDEN_TIP}` : label || title, title },
      poster ? h('img', { src: small(poster, size), alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'pf-poster-title' }, title),
      hidden && h('span', { class: 'pf-hidden-badge', 'aria-hidden': 'true' }, icon('eye-off')));
    if (card?.id != null) btn.addEventListener('click', () => openTitle(card, btn, ctx.nested));
    else btn.disabled = true;
    return btn;
  }

  // A liked comic: its cover, opening the series sheet (Comics, manga.js) over the profile.
  function comicPoster(m) {
    const btn = h('button', { type: 'button', class: 'pf-poster pf-poster-comic', 'aria-label': m.title, title: m.title },
      h('img', { src: m.cover, alt: '', loading: 'lazy', decoding: 'async' }));
    if (openComic) btn.addEventListener('click', () => openComic(m.id));
    else btn.disabled = true;
    return btn;
  }

  const taste = createTasteMatch({ h, icon, people, me, posterButton, sectionBox, stars }); // taste
  // Look → Pattern: the texture layer behind the page (and the editor's card)
  function patternLayer(look) { const p = patternOf(look); return p ? h('div', { class: `pf-pattern pf-pat-${p}`, 'aria-hidden': 'true' }) : null; }
  const SECTION = {
    favorites(ctx, d) {
      const favs = d.favorites || [];
      if (!favs.length && !d.me) return null;
      const slots = [];
      for (let i = 0; i < 4; i++) {
        const f = favs[i];
        if (f) slots.push(h('li', {}, posterButton(ctx, f, f)));
        else if (d.me) slots.push(h('li', {}, h('button', { type: 'button', class: 'pf-poster pf-slot', 'aria-label': T('Pick a favourite'), onclick: (e) => openEditor(ctx, e.currentTarget, 'favorites') }, icon('plus'))));
      }
      return sectionBox('favorites', T('Favourites'), null, h('ul', { class: 'pf-grid4' }, slots),
        !favs.length && h('p', { class: 'pf-empty pf-favs-hint' }, T('Pick four films or shows you love. The first one also becomes your banner.')));
    },
    recent(ctx, d) {
      const list = d.recent || [];
      if (!list.length) return d.me ? sectionBox('recent', T('Recent activity'), null, h('p', { class: 'pf-empty' }, T('Films and episodes you watch show up here.'))) : null;
      const items = list.slice(0, 4).map((e) => h('li', {},
        posterButton(ctx, e.card, e, { hid: true, label: `${e.card?.title || e.title}${e.type === 'tv' ? ` · ${episodesText(e.episodes)}` : ''}` }),
        h('div', { class: 'pf-under' }, stars(e.stars), e.liked && h('span', { class: 'pf-heart', role: 'img', 'aria-label': T('Liked') }, '♥'),
          e.rewatch && h('span', { class: 'pf-rewatch', role: 'img', 'aria-label': T('Rewatched'), title: T('Rewatched') }, icon('rewatch')),
              e.letterboxd && h('span', { class: 'pf-lb-mark', title: T('Logged on Letterboxd') }, 'LB'),
          e.type === 'tv' && e.episodes?.length ? h('span', { class: 'pf-eps' }, episodesShort(e.episodes)) : null)));
      const box = sectionBox('recent', T('Recent activity'), null, h('ul', { class: 'pf-grid4' }, items));
      box.append(ctx.diary ? diaryList(ctx) : h('button', { type: 'button', class: 'pf-more', onclick: () => openDiary(ctx) }, h('span', {}, T('More activity')), icon('chevron')));
      return box;
    },
    ratings(ctx, d) {
      const r = d.ratings;
      const likes = d.stats?.likes ?? null;
      if (!r || (!r.total && !d.me)) return null;
      const max = Math.max(1, ...r.counts);
      const bars = h('div', { class: 'pf-hist', role: 'img', 'aria-label': r.counts.map((n, i) => `${Number((i + 1) / 2).toLocaleString(locale(), { maximumFractionDigits: 1 })}★ ${n}`).join(', ') },
        r.counts.map((n) => h('span', { class: 'pf-bar-col', style: `--h:${Math.max(n ? 6 : 2, Math.round((n / max) * 100))}%` })));
      return sectionBox('ratings', T('Ratings'), h('span', { class: 'pf-sec-note' }, r.total === 1 ? T('1 rating') : T('{0} ratings', r.total)),
        r.total ? h('div', { class: 'pf-hist-row' },
          h('span', { class: 'pf-hist-end', 'aria-hidden': 'true' }, '½'), bars, h('span', { class: 'pf-hist-end', 'aria-hidden': 'true' }, '★★★★★'),
          h('div', { class: 'pf-avg' }, h('strong', {}, Number(r.average).toLocaleString(locale(), { maximumFractionDigits: 1 })), h('span', {}, '★'), likes != null && h('small', {}, `♥ ${likes}`)))
          : h('p', { class: 'pf-empty' }, T('Stars you give films and shows show up here.')));
    },
    finished: (ctx, d) => finish()?.section(ctx, d, { sectionBox, paint }) || null, // finish: a stamp per finished show (finish-card.js)
    // quotes: lines from books, highlighted and shared with friends (reading.js); only friends see them
    quotes(ctx, d) {
      const list = d.quotes || [];
      if (!list.length) return d.me && !d.solo ? sectionBox('quotes', T('Quotes'), null, h('p', { class: 'pf-empty' }, T('Highlight a line in a book and share your note with friends: it shows up here for them.'))) : null;
      return sectionBox('quotes', T('Quotes'), null, h('ul', { class: 'pf-quotes' }, list.map((q) => h('li', {},
        h('blockquote', {}, q.text.length > 320 ? `${q.text.slice(0, 320)}…` : q.text),
        q.note ? h('p', { class: 'pf-quote-note' }, q.note) : null,
        h('p', { class: 'pf-quote-src' }, q.cover ? h('img', { src: q.cover, alt: '', loading: 'lazy' }) : null, h('span', {}, q.title))))));
    },
    match: (ctx, d) => taste.section(ctx, d), // taste: friends only (taste-match.js)
    // anime (anime-lists.js): a linked MyAnimeList / AniList, mirrored: numbers, watching now, finished lately.
    anime(ctx, d) {
      const lists = (d.anime || []).filter((a) => a.stats);
      if (!lists.length) return d.me && !d.solo ? sectionBox('anime', T('Anime'), null, h('p', { class: 'pf-empty' }, T('Link your MyAnimeList or AniList in Edit profile and what you watch there shows up here.'))) : null;
      return sectionBox('anime', lists.some((a) => a.manga) ? T('Anime & manga') : T('Anime'), null, ...lists.map((a) => animeList(a, lists.length > 1, ctx)));
    },
    reviews(ctx, d) {
      const list = ctx.allReviews?.reviews || d.reviews?.reviews || [];
      if (!list.length) return d.me ? sectionBox('reviews', T('Reviews'), null, h('p', { class: 'pf-empty' }, T('Reviews you write show up here.'))) : null;
      const more = ctx.allReviews ? ctx.allReviews.more : d.reviews?.more;
      return sectionBox('reviews', T('Reviews'), null,
        h('ul', { class: 'pf-reviews' }, list.map((r) => reviewCard(ctx, r))),
        more && h('button', { type: 'button', class: 'pf-more', onclick: (e) => loadReviews(ctx, e.currentTarget) }, h('span', {}, T('More reviews')), icon('chevron')));
    },
    liked(ctx, d) {
      const first = d.liked || [];
      const all = ctx.likedAll; // See all: every like, 24 at a time, as a wrapping grid
      const list = all?.liked.length ? all.liked : first;
      const comics = d.likedComics || []; // Comics thumbs up (manga.js): their own strip under the films and shows
      if (!list.length && !comics.length) return null;
      const comicStrip = comics.length ? [list.length ? h('p', { class: 'pf-liked-sub' }, T('Comics')) : null,
        h('ul', { class: 'pf-strip pf-strip-comics' }, comics.map((m) => h('li', {}, comicPoster(m))))] : [];
      const total = d.stats?.likes;
      const hasMore = total ? total > first.length : first.length >= 12;
      const tail = all
        ? [all.more && h('button', { type: 'button', class: 'pf-more', onclick: (e) => loadLiked(ctx, e.currentTarget) }, h('span', {}, T('More')), icon('chevron')),
          h('button', { type: 'button', class: 'pf-more pf-less', onclick: () => { ctx.likedAll = null; paint(ctx); ctx.page.querySelector('.pf-sec-liked')?.scrollIntoView({ block: 'nearest' }); } }, h('span', {}, T('Show less')), icon('chevron'))]
        : [hasMore && h('button', { type: 'button', class: 'pf-more', onclick: (e) => loadLiked(ctx, e.currentTarget) }, h('span', {}, total ? T('See all {0} likes', total) : T('See all')), icon('chevron'))];
      return sectionBox('liked', T('Liked'), h('span', { class: 'pf-sec-note' }, total > list.length ? T('{0} in all', total) : null),
        list.length ? h('ul', { class: `pf-strip${all ? ' pf-strip-all' : ''}` }, list.map((l) => h('li', {}, posterButton(ctx, l.card, l, { size: 'w185', hid: true })))) : null,
        ...(list.length ? tail : []), ...comicStrip);
    },
    // lists (lists.js): their shelves, each a fan of posters; yours end with New list.
    lists(ctx, d) {
      const all = d.lists || [];
      const ui = lists();
      if (!ui || (!all.length && !d.me)) return null;
      return sectionBox('lists', T('Lists'), all.length ? h('span', { class: 'pf-sec-note' }, String(all.length)) : null,
        ui.cards(all, { mine: d.me, nested: ctx.nested, onNew: (l) => { load(ctx); setTimeout(() => ui.open(l.id, null, { nested: ctx.nested }), 340); } }));
    },
    friends(ctx, d) {
      const list = d.friends || [];
      if (!list.length) return null;
      return sectionBox('friends', T('Friends'), h('span', { class: 'pf-sec-note' }, String(list.length)),
        h('ul', { class: 'pf-people' }, list.map((p) => h('li', {}, h('button', { type: 'button', class: 'pf-person', onclick: (e) => open(p, e.currentTarget) },
          people.face(p, { size: 52 }), h('span', {}, p.name))))));
    },
    // comments (profile-comments.js): a guestbook. Everyone who sees the whole page can write, newest first;
    // the writer and the page's owner can delete.
    comments(ctx, d) {
      const c = d.comments;
      if (!c) return null;
      const list = c.comments || [];
      return sectionBox('comments', T('Comments'), c.total ? h('span', { class: 'pf-sec-note' }, String(c.total)) : null,
        c.canPost && commentForm(ctx, d),
        list.length ? h('ul', { class: 'pf-comments' }, list.map((x) => commentRow(ctx, x)))
          : h('p', { class: 'pf-empty' }, d.me ? T('Comments people leave on your profile show up here.') : c.canPost ? T('No comments yet. Be the first.') : T('No comments yet.')),
        c.more && h('button', { type: 'button', class: 'pf-more', onclick: (e) => loadComments(ctx, e.currentTarget) }, h('span', {}, T('More comments')), icon('chevron')));
    },
  };

  const MAX_COMMENT = 500;
  const PICTURE_MAX = 8 * 1024 * 1024;
  // The write box. reply: { thread, to } answers a comment (the thread is its top-level comment); else a new comment.
  // The picture button adds one picture (shrunk here, re-encoded by the server); then the text may stay empty.
  function commentForm(ctx, d, reply = null) {
    const key = reply ? 'replyDraft' : 'commentDraft'; // a repaint (the editor, More, a like) keeps what you were typing
    const picKey = reply ? 'replyPicture' : 'commentPicture'; // { blob, url } waiting to be posted
    const field = h('textarea', { class: 'pf-comment-field', rows: '1', maxlength: String(MAX_COMMENT), 'aria-label': reply ? T('Reply to {0}', reply.to.author.name) : T('Comment'),
      placeholder: reply ? T('Write a reply…') : d.me ? T('Write on your profile…') : T('Write a comment…') });
    field.value = ctx[key] || '';
    const count = h('span', { class: 'pf-comment-count', 'aria-live': 'polite' });
    const send = h('button', { type: 'submit', class: 'pf-comment-send', 'aria-label': reply ? T('Post reply') : T('Post comment'), title: T('Post') }, icon('send'));
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif', hidden: true });
    const addPic = h('button', { type: 'button', class: 'pf-comment-pic-btn', 'aria-label': T('Add a picture'), title: T('Add a picture'), onclick: () => file.click() }, icon('image'));
    const preview = h('div', { class: 'pf-comment-pic-draft' });
    const showPicture = () => {
      const pic = ctx[picKey];
      addPic.hidden = Boolean(pic);
      preview.replaceChildren(...(pic ? [h('img', { src: pic.url, alt: '' }),
        h('button', { type: 'button', class: 'pf-comment-pic-x', 'aria-label': T('Remove picture'), title: T('Remove picture'), onclick: () => { dropPicture(); sync(); field.focus(); } }, icon('close'))] : []));
      preview.hidden = !pic;
    };
    const dropPicture = () => { if (ctx[picKey]) URL.revokeObjectURL(ctx[picKey].url); ctx[picKey] = null; showPicture(); };
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      addPic.disabled = true;
      try {
        const blob = await shrinkPicture(f);
        if (blob.size > PICTURE_MAX) throw new Error(T('That picture is too large. Keep it under 8 MB.'));
        dropPicture();
        ctx[picKey] = { blob, url: URL.createObjectURL(blob) };
        showPicture(); sync();
      } catch (err) { toast(err.message); }
      addPic.disabled = false;
    });
    const sync = () => {
      ctx[key] = field.value;
      field.style.height = 'auto';
      field.style.height = `${Math.min(field.scrollHeight, 220)}px`;
      const left = MAX_COMMENT - field.value.length;
      count.textContent = left <= 60 ? String(left) : '';
      send.disabled = !field.value.trim() && !ctx[picKey];
    };
    const form = h('form', { class: `pf-comment-form${reply ? ' pf-reply-form' : ''}`, onsubmit: async (e) => {
      e.preventDefault();
      const text = field.value.trim();
      const pic = ctx[picKey];
      if ((!text && !pic) || send.disabled) return;
      send.disabled = true;
      field.readOnly = true;
      addPic.disabled = true;
      form.classList.toggle('is-sending', Boolean(pic));
      try {
        const image = pic ? await base64Of(pic.blob) : undefined;
        const r = await api(`/api/profiles/${d.person.id}/comments`, jsonPost({ text, replyTo: reply ? reply.to.id : null, image }));
        ctx[key] = '';
        if (pic) { URL.revokeObjectURL(pic.url); ctx[picKey] = null; }
        if (reply) { // keep the pages already open; just swap in this thread
          ctx.replyTo = null;
          const had = ctx.data.comments;
          const thread = r.comments.find((x) => x.id === reply.thread);
          ctx.data.comments = { ...had, total: r.total, comments: had.comments.map((x) => (x.id === reply.thread ? { ...x, replies: thread ? thread.replies : [...(x.replies || []), r.comment] } : x)) };
        } else ctx.data.comments = { comments: r.comments, more: r.more, total: r.total, canPost: true };
        paint(ctx);
      } catch (err) { toast(err.message); field.readOnly = false; send.disabled = false; addPic.disabled = false; form.classList.remove('is-sending'); field.focus(); }
    } }, h('span', { class: 'pf-comment-me', 'aria-hidden': 'true' }, people.face(me(), { size: reply ? 28 : 36 })),
    h('div', { class: 'pf-comment-input' }, field, count, addPic, file, preview), send);
    showPicture();
    field.addEventListener('input', sync);
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
      if (e.key === 'Escape' && reply) { ctx.replyTo = null; paint(ctx); }
    });
    requestAnimationFrame(() => { sync(); if (reply && ctx.focusReply) { ctx.focusReply = false; field.focus(); field.setSelectionRange(field.value.length, field.value.length); } });
    return form;
  }

  // A picture for a comment: turned the right way up and shrunk to fit 2048 px (most phone photos go from several MB to
  // a few hundred KB). PNG and WebP go as PNG so see-through parts survive; photos go as JPEG.
  async function shrinkPicture(f) {
    if (f.type === 'image/gif') return f; // GIFs go as they are, so they keep moving (the server makes them small)
    try {
      const bmp = await createImageBitmap(f);
      const scale = Math.min(1, 2048 / bmp.width, 2048 / bmp.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close?.();
      let blob = /png|webp/.test(f.type) ? await new Promise((r) => canvas.toBlob(r, 'image/png')) : null;
      if (!blob?.size || blob.size > 4 * 1024 * 1024) blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
      if (blob?.size) return blob;
    } catch { /* the server takes the file as it is */ }
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) throw new Error(T('Use a JPEG, PNG, WebP or GIF picture.'));
    return f;
  }
  const base64Of = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(new Error(T('That picture couldn’t be read. Try another one.')));
    r.readAsDataURL(blob);
  });

  // A comment's picture, big: fills the screen over everything; a tap or Escape closes it.
  function viewPicture(img) {
    const box = h('div', { class: 'pf-pic-view', role: 'dialog', 'aria-label': T('Picture'), tabindex: '-1' },
      h('img', { src: img.url, alt: '' }),
      h('button', { type: 'button', class: 'icon-btn pf-pic-view-x', 'aria-label': T('Close') }, icon('close')));
    const close = () => { box.remove(); document.removeEventListener('keydown', key, true); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    box.addEventListener('click', close);
    document.addEventListener('keydown', key, true);
    document.body.append(box);
    box.focus();
  }

  // "5 min ago", "yesterday", then the date
  function ago(t) {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return T('just now');
    const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' });
    if (s < 3600) return rtf.format(-Math.floor(s / 60), 'minute');
    if (s < 86400) return rtf.format(-Math.floor(s / 3600), 'hour');
    if (s < 7 * 86400) return rtf.format(-Math.floor(s / 86400), 'day');
    const date = new Date(t);
    return date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(date.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  }

  function commentRow(ctx, c, thread = null) {
    const d = ctx.data;
    const when = new Date(c.created);
    const toAuthor = (e) => open(c.author, e.currentTarget);
    const top = thread == null; // a top-level comment (replies sit in its thread)
    const canPost = Boolean(d.comments?.canPost);
    const heart = canPost ? h('button', { type: 'button', class: `pf-comment-act pf-comment-like${c.liked ? ' is-liked' : ''}`, 'aria-pressed': String(c.liked),
      'aria-label': c.liked ? T('Unlike') : T('Like'), onclick: (e) => likeComment(ctx, c, e.currentTarget) }, icon('heart'), h('span', {}, c.likes ? String(c.likes) : ''))
      : c.likes ? h('span', { class: 'pf-comment-act pf-comment-like', role: 'img', 'aria-label': T('{0} likes', c.likes) }, icon('heart'), h('span', {}, String(c.likes))) : null;
    const actions = [
      heart,
      canPost && h('button', { type: 'button', class: 'pf-comment-act', onclick: () => {
        if (ctx.replyTo?.id !== c.id) ctx.replyDraft = !top && c.author.handle && !c.mine ? `@${c.author.handle} ` : '';
        ctx.replyTo = { thread: top ? c.id : thread, id: c.id };
        ctx.focusReply = true;
        paint(ctx);
      } }, T('Reply')),
      !c.mine && !me()?.isOwner && h('button', { type: 'button', class: 'pf-comment-act pf-comment-report', onclick: (e) => reportComment(ctx, c, e.currentTarget) }, T('Report')),
    ].filter(Boolean);
    const replies = top ? c.replies || [] : [];
    const replyTo = top && ctx.replyTo?.thread === c.id ? [c, ...replies].find((x) => x.id === ctx.replyTo.id) : null;
    return h('li', { class: `pf-comment${top ? '' : ' is-reply'}`, 'data-comment': String(c.id) },
      h('button', { type: 'button', class: 'pf-comment-face', 'aria-label': T('{0}’s profile', c.author.name), onclick: toAuthor }, people.face(c.author, { size: top ? 36 : 28 })),
      h('div', { class: 'pf-comment-body' },
        h('div', { class: 'pf-comment-meta' },
          h('button', { type: 'button', class: 'pf-comment-name', onclick: toAuthor }, c.author.name),
          h('time', { datetime: when.toISOString(), title: when.toLocaleString(locale()) }, ago(c.created)),
          c.canDelete && h('button', { type: 'button', class: 'pf-comment-del', 'aria-label': T('Delete comment'), title: T('Delete comment'), onclick: (e) => deleteComment(ctx, c, e.currentTarget) }, icon('trash'))),
        c.text && h('p', { class: 'pf-comment-text' }, c.text),
        c.image && h('button', { type: 'button', class: 'pf-comment-pic', 'aria-label': T('Open picture'), onclick: () => viewPicture(c.image) },
          h('img', { src: c.image.url, alt: '', loading: 'lazy', decoding: 'async', width: String(c.image.width || ''), height: String(c.image.height || '') })),
        actions.length > 0 && h('div', { class: 'pf-comment-acts' }, actions),
        replies.length > 0 && h('ul', { class: 'pf-replies' }, replies.map((x) => commentRow(ctx, x, c.id))),
        replyTo && commentForm(ctx, d, { thread: c.id, to: replyTo })));
  }

  // Heart: flips at once, the server's count follows.
  async function likeComment(ctx, c, btn) {
    const show = () => {
      btn.classList.toggle('is-liked', c.liked);
      btn.setAttribute('aria-pressed', String(c.liked));
      btn.setAttribute('aria-label', c.liked ? T('Unlike') : T('Like'));
      btn.lastChild.textContent = c.likes ? String(c.likes) : '';
    };
    const on = !c.liked;
    c.liked = on; c.likes = Math.max(0, c.likes + (on ? 1 : -1));
    show();
    try {
      const r = await api(`/api/profiles/${ctx.data.person.id}/comments/${c.id}/like`, jsonPost({ on }));
      c.liked = r.liked; c.likes = r.likes;
    } catch (err) {
      c.liked = !on; c.likes = Math.max(0, c.likes + (on ? -1 : 1));
      toast(err.message);
    }
    show();
  }

  // Report: two taps like delete; it goes to Lilin's owner (House → Ideas → Bugs).
  async function reportComment(ctx, c, btn) {
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.textContent = T('Report?');
      setTimeout(() => { if (btn.isConnected && !btn.disabled && btn.classList.contains('is-armed')) { btn.classList.remove('is-armed'); btn.textContent = T('Report'); } }, 3500);
      return;
    }
    btn.disabled = true;
    try {
      await api(`/api/profiles/${ctx.data.person.id}/comments/${c.id}/report`, jsonPost({}));
      btn.classList.remove('is-armed');
      btn.textContent = T('Reported');
      toast(T('Thanks. Lilin’s owner will take a look.'));
    } catch (err) { toast(err.message); btn.disabled = false; btn.classList.remove('is-armed'); btn.textContent = T('Report'); }
  }

  // Two taps: the bin turns into "Delete?" for a few seconds, a second tap deletes.
  async function deleteComment(ctx, c, btn) {
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.replaceChildren(h('span', {}, T('Delete?')));
      setTimeout(() => { if (btn.isConnected && !btn.disabled && btn.classList.contains('is-armed')) { btn.classList.remove('is-armed'); btn.replaceChildren(icon('trash')); } }, 3500);
      return;
    }
    btn.disabled = true;
    try {
      await api(`/api/profiles/${ctx.data.person.id}/comments/${c.id}/delete`, jsonPost({}));
      const had = ctx.data.comments;
      const gone = 1 + (c.replies?.length || 0); // a comment goes with its replies
      ctx.data.comments = { ...had, total: Math.max(0, had.total - gone),
        comments: had.comments.filter((x) => x.id !== c.id).map((x) => (x.replies?.some((y) => y.id === c.id) ? { ...x, replies: x.replies.filter((y) => y.id !== c.id) } : x)) };
      if (ctx.replyTo && (ctx.replyTo.id === c.id || ctx.replyTo.thread === c.id)) ctx.replyTo = null;
      paint(ctx);
      toast(T('Comment deleted'));
    } catch (err) { toast(err.message); btn.disabled = false; }
  }

  async function loadComments(ctx, btn) {
    btn.disabled = true;
    if (!await moreComments(ctx)) btn.disabled = false;
  }
  async function moreComments(ctx) {
    const had = ctx.data.comments;
    try {
      const r = await api(`/api/profiles/${ctx.data.person.id}/comments?offset=${had.comments.length}`);
      const seen = new Set(had.comments.map((x) => x.id));
      ctx.data.comments = { ...had, comments: [...had.comments, ...r.comments.filter((x) => !seen.has(x.id))], more: r.more, total: r.total };
      paint(ctx);
      return true;
    } catch (err) { toast(err.message); return false; }
  }

  // One linked list: its anime, then its manga (anime-lists.js reads both; the same parts switch off for both).
  function animeList(a, many, ctx) {
    const n = (v, digits = 0) => Number(v).toLocaleString(locale(), { maximumFractionDigits: digits });
    const off = (part) => (a.hidden || []).includes(part); // switched off in Edit profile → Anime lists
    const facts = off('stats') ? [] : [[T('Completed'), a.stats.completed], [T('Episodes'), a.stats.episodes], a.stats.days ? [T('Days'), a.stats.days, 1] : null, a.stats.mean ? [T('Mean score'), a.stats.mean, 1] : null].filter(Boolean);
    const m = a.manga;
    const mangaFacts = !m || off('stats') || !m.stats?.count ? [] : [[T('Completed'), m.stats.completed], [T('Chapters'), m.stats.chapters], m.stats.mean ? [T('Mean score'), m.stats.mean, 1] : null].filter(Boolean);
    const tile = (e, manga = false) => h('li', {}, h('a', { class: 'pf-poster pf-anime-tile', href: e.url || a.url, target: '_blank', rel: 'noopener noreferrer', title: e.title, 'aria-label': e.title,
      onclick: e.key ? (ev) => openAnimeTitle(ctx, e.key, ev) : e.comic ? (ev) => openListComic(e.comic, ev) : null },
      e.cover ? h('img', { src: e.cover, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('span', { class: 'pf-poster-title' }, e.title),
      (e.progress || e.score) && h('span', { class: 'pf-anime-badge' },
        e.progress && h('span', {}, e.episodes ? `${e.progress}/${e.episodes}` : manga ? T('Ch {0}', e.progress) : T('Ep {0}', e.progress)),
        e.score && h('span', {}, `★ ${n(e.score, 1)}`))));
    const shelf = (title, list, part, manga = false) => !off(part) && list?.length > 0 && h('div', { class: 'pf-anime-shelf' }, h('h4', { class: 'pf-anime-sub' }, title), h('ul', { class: 'pf-strip' }, list.map((e) => tile(e, manga))));
    const stats = (list) => list.length > 0 && h('dl', { class: 'pf-anime-stats' }, list.map(([label, v, digits]) => h('div', {}, h('dt', {}, label), h('dd', {}, n(v, digits)))));
    return h('div', { class: 'pf-anime' },
      h('p', { class: 'pf-anime-from' }, h('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer' }, many ? T('{0} on {1}', a.username, a.name) : T('From {0}', a.name)), icon('chevron')),
      stats(facts),
      shelf(T('Favourites'), a.favorites || [], 'favorites'),
      shelf(T('Watching now'), a.watching || [], 'watching'),
      shelf(T('Finished lately'), a.finished || [], 'finished'),
      a.fullCount > 0 && h('button', { type: 'button', class: 'chip pf-anime-all', onclick: (e) => openAnimeList(ctx, a, e.currentTarget) },
        T('See the full list ({0})', Number(a.fullCount).toLocaleString(locale()))),
      m && !off('manga') && h('div', { class: 'pf-anime-manga' },
        h('p', { class: 'pf-anime-from' }, h('span', { class: 'pf-anime-kind' }, T('Manga')), h('a', { href: m.url, target: '_blank', rel: 'noopener noreferrer' }, T('Manga list on {0}', a.name)), icon('chevron')),
        stats(mangaFacts),
        shelf(T('Favourite manga'), m.favorites, 'favorites', true),
        shelf(T('Reading now'), m.reading, 'watching', true),
        shelf(T('Finished lately'), m.finished, 'finished', true),
        m.fullCount > 0 && h('button', { type: 'button', class: 'chip pf-anime-all', onclick: (e) => openAnimeList(ctx, a, e.currentTarget, 'manga') },
          T('See the full manga list ({0})', Number(m.fullCount).toLocaleString(locale())))));
  }

  // A manga-list entry found in Comics (manga-lists.js) opens its series sheet here; a modifier click still goes to the site.
  function openListComic(id, ev) {
    if (!openComic || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button > 0) return;
    ev.preventDefault();
    openComic(id);
  }

  // An anime-list entry Lilin has (anime-map.js gave it a title key) opens its title page here, not the anime site;
  // the link still goes to the site on a modifier click (new tab) or when TMDB doesn't answer.
  async function openAnimeTitle(ctx, key, ev, fromSheet = false) {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button > 0) return;
    ev.preventDefault();
    const link = ev.currentTarget;
    if (link.getAttribute('aria-busy') === 'true') return;
    link.setAttribute('aria-busy', 'true');
    const [type, id] = key.split(':');
    let card;
    try { card = await api(`/api/card/${type}/${id}`); } catch { window.open(link.href, '_blank', 'noopener'); return; } finally { link.removeAttribute('aria-busy'); }
    openTitle(card, link, ctx.nested || fromSheet);
  }

  // The whole list (Show my full list in the editor), in the picker sheet: a tab per status, sort, and a search box
  // for long lists. Long tabs draw 150 rows at a time.
  const ANIME_STATUS = [['watching', T('Watching now')], ['completed', T('Completed')], ['paused', T('On hold')], ['dropped', T('Dropped')], ['planning', T('Plan to watch')]];
  const MANGA_STATUS = [['watching', T('Reading now')], ['completed', T('Completed')], ['paused', T('On hold')], ['dropped', T('Dropped')], ['planning', T('Plan to read')]];
  async function openAnimeList(ctx, a, opener, type = 'anime') {
    const manga = type === 'manga';
    opener.disabled = true;
    let list;
    try { list = await api(`/api/profiles/${ctx.data.person.id}/${type}/${a.service}`); } catch (err) { toast(err.message); opener.disabled = false; return; }
    opener.disabled = false;
    const entries = list.entries || [];
    const STATUS = manga ? MANGA_STATUS : ANIME_STATUS;
    const counts = Object.fromEntries(STATUS.map(([k]) => [k, entries.filter((e) => e.st === k).length]));
    const statuses = STATUS.filter(([k]) => counts[k]);
    const st = { tab: statuses[0]?.[0] || 'completed', sort: 'recent', q: '', limit: 150 };
    const n = (v, digits = 0) => Number(v).toLocaleString(locale(), { maximumFractionDigits: digits });
    // the editor's look (.pf-editor): EVA heading, ticked tabs, framed search box; the sheet gets the editor's height
    const body = h('div', { class: 'pf-editor pf-al' });
    const tabs = h('div', { class: 'pf-ed-tabs pf-al-tabs', role: 'tablist', 'aria-label': manga ? T('Manga list') : T('Anime list') });
    const search = h('input', { type: 'search', class: 'invite-note pf-al-search', placeholder: T('Search this list'), 'aria-label': T('Search this list'), autocomplete: 'off', enterkeyhint: 'search' });
    search.addEventListener('input', () => { st.q = search.value.trim().toLowerCase(); st.limit = 150; draw(); });
    const sorts = h('div', { class: 'pf-al-sort', role: 'group', 'aria-label': T('Sort') });
    const rows = h('ol', { class: 'pf-al-rows', 'aria-live': 'polite' });
    const more = h('div', { class: 'pf-al-more' });
    const row = (e) => {
      const pct = e.e && e.p ? Math.min(100, Math.round((e.p / e.e) * 100)) : 0;
      return h('li', {}, h('a', { class: 'pf-al-row', href: e.u || list.url, target: '_blank', rel: 'noopener noreferrer', onclick: e.key ? (ev) => openAnimeTitle(ctx, e.key, ev, true) : e.comic ? (ev) => openListComic(e.comic, ev) : null },
        e.c ? h('img', { class: 'pf-al-cover', src: e.c, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('span', { class: 'pf-al-cover', 'aria-hidden': 'true' }),
        h('span', { class: 'pf-al-text' },
          h('span', { class: 'pf-al-title' }, e.t),
          (e.p || e.e) && h('span', { class: 'pf-al-meta' }, manga ? (e.e ? T('{0}/{1} ch', e.p || 0, e.e) : T('{0} ch', e.p)) : e.e ? T('{0}/{1} eps', e.p || 0, e.e) : T('{0} eps', e.p)),
          pct > 0 && pct < 100 && h('span', { class: 'pf-al-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${pct}%` }))),
        e.s ? h('span', { class: 'pf-al-score' }, n(e.s, 1)) : h('span', {})));
    };
    const draw = () => {
      tabs.replaceChildren(...statuses.map(([k, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(st.tab === k),
        onclick: () => { st.tab = k; st.limit = 150; draw(); } }, label, h('span', { class: 'pf-al-count' }, n(counts[k])))));
      sorts.replaceChildren(...[['recent', T('Recent')], ['score', T('Top rated')], ['title', T('A–Z')]].map(([k, label]) =>
        h('button', { type: 'button', 'aria-pressed': String(st.sort === k), onclick: () => { st.sort = k; draw(); } }, label)));
      let shown = entries.filter((e) => e.st === st.tab && (!st.q || e.t.toLowerCase().includes(st.q)));
      if (st.sort === 'score') shown = [...shown].sort((x, y) => (y.s || 0) - (x.s || 0) || x.t.localeCompare(y.t));
      else if (st.sort === 'title') shown = [...shown].sort((x, y) => x.t.localeCompare(y.t, locale()));
      rows.replaceChildren(...(shown.length ? shown.slice(0, st.limit).map(row)
        : [h('li', { class: 'pf-empty' }, st.q ? T('Nothing on this list matches that.') : T('Nothing here.'))]));
      more.replaceChildren(shown.length > st.limit ? h('button', { type: 'button', class: 'chip', onclick: () => { st.limit += 150; draw(); } }, T('Show more ({0} left)', n(shown.length - st.limit))) : '');
    };
    body.append(
      h('h2', { id: 'picker-title', class: 'pf-ed-heading' }, manga ? T('Manga list') : T('Anime list')),
      h('p', { class: 'pf-al-from' }, h('span', {}, ctx.data.person.name), h('a', { href: list.url, target: '_blank', rel: 'noopener noreferrer' }, T('{0} on {1}', list.username, list.name))),
      tabs,
      h('div', { class: 'pf-al-tools' }, entries.length > 30 && search, sorts),
      rows, more);
    draw();
    picker.open([body], opener, null, ctx.nested);
  }

  function reviewCard(ctx, r) {
    const text = h('p', { class: 'pf-review-text clamp' }, r.text);
    const hide = r.spoiler && !ctx.data.me;
    if (hide) text.hidden = true;
    return h('li', { class: 'pf-review' },
      h('div', { class: 'pf-review-poster' }, posterButton(ctx, r.card, r, { size: 'w185', hid: true })),
      h('div', { class: 'pf-review-body' },
        h('div', { class: 'pf-review-title' }, h('strong', {}, r.card?.title || r.title || ''), r.card?.year && h('span', { class: 'muted' }, ` ${r.card.year}`)),
        h('div', { class: 'pf-review-meta' }, stars(r.stars), h('time', { datetime: new Date(r.created).toISOString() }, new Date(r.created).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }))),
        hide && h('button', { type: 'button', class: 'review-spoiler', onclick: (e) => { e.currentTarget.remove(); text.hidden = false; } }, h('strong', {}, T('Contains spoilers')), h('span', {}, T('Tap to show'))),
        text, readMore(h, text)));
  }

  async function loadReviews(ctx, btn) {
    btn.disabled = true;
    try {
      const have = ctx.allReviews?.reviews || [];
      const r = await api(`/api/profiles/${ctx.data.person.id}/reviews?offset=${ctx.allReviews ? have.length : 0}`);
      ctx.allReviews = { reviews: [...have, ...r.reviews], more: r.more };
      paint(ctx);
    } catch (err) { toast(err.message); btn.disabled = false; }
  }

  // ---------- the diary ("More activity") ----------
  async function openDiary(ctx, more = false) {
    try {
      const offset = more ? ctx.diary.entries.length : 0;
      const type = diaryType();
      const r = await api(`/api/profiles/${ctx.data.person.id}/diary?offset=${offset}${type === 'all' ? '' : `&type=${type}`}`);
      ctx.diary = { entries: [...(more ? ctx.diary.entries : []), ...r.entries], more: r.more, total: r.total, type };
      paint(ctx);
      if (!more && !ctx.diaryRefilter) requestAnimationFrame(() => ctx.page.querySelector('.pf-diary')?.scrollIntoView({ behavior: scrollMode(), block: 'start' }));
    } catch (err) { if (ctx.failed && !ctx.diary) ctx.failed(err); else { toast(err.message); paint(ctx); } } // paint: Older answers again
  }

  // All / Films / Shows, remembered per device.
  const DIARY_TYPE = 'lilin.diaryType';
  const diaryType = () => { try { const t = localStorage.getItem(DIARY_TYPE); return t === 'movie' || t === 'tv' ? t : 'all'; } catch { return 'all'; } };
  function setDiaryType(ctx, type) {
    try { localStorage.setItem(DIARY_TYPE, type); } catch { /* private mode */ }
    ctx.diaryRefilter = true;
    openDiary(ctx).finally(() => { ctx.diaryRefilter = false; });
  }

  // A month's lines with every show folded into one: all its days that month, its episodes as a range. Films stay
  // one stub per watch. The folded line sits where the show was last watched.
  function monthLines(list) {
    const out = [];
    const shows = new Map();
    for (const e of list) {
      if (e.type !== 'tv') { out.push(e); continue; }
      let g = shows.get(e.key);
      if (!g) { g = { ...e, days: [], episodes: [], lines: [] }; shows.set(e.key, g); out.push(g); }
      g.lines.push(e);
      g.days.push(Number(e.day.slice(8, 10)));
      for (const ep of e.episodes || []) if (!g.episodes.some(([s, n]) => s === ep[0] && n === ep[1])) g.episodes.push(ep);
      if (e.rewatch) g.rewatch = true;
      if (!e.letterboxd) g.letterboxd = false;
      if (!g.card && e.card) g.card = e.card;
    }
    for (const g of shows.values()) g.episodes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return out;
  }
  const dayRange = (days) => {
    const lo = Math.min(...days), hi = Math.max(...days);
    return lo === hi ? String(lo) : `${lo}–${hi}`;
  };
  function episodeSpan(eps) {
    if (eps.length < 2) return episodesText(eps);
    const [a, z] = [eps[0], eps[eps.length - 1]];
    const range = a[0] === z[0] ? T('S{0} E{1}–{2}', a[0], a[1], z[1]) : `${T('S{0} E{1}', a[0], a[1])} – ${T('S{0} E{1}', z[0], z[1])}`;
    return `${T('{0} episodes', eps.length)} · ${range}`;
  }
  const entryMarks = (e, ctx = null) => h('span', { class: 'pf-entry-marks' }, ctx && hiddenMark(ctx, e.key), stars(e.stars), e.liked && h('span', { class: 'pf-heart', role: 'img', 'aria-label': T('Liked') }, '♥'),
    e.rewatch && h('span', { class: 'pf-rewatch', role: 'img', 'aria-label': T('Rewatched'), title: T('Rewatched') }, icon('rewatch')),
    e.letterboxd && h('span', { class: 'pf-lb-mark', title: T('Logged on Letterboxd') }, 'LB'));

  function diaryList(ctx) {
    const months = new Map();
    for (const e of ctx.diary.entries) {
      const m = e.day.slice(0, 7);
      if (!months.has(m)) months.set(m, []);
      months.get(m).push(e);
    }
    const type = ctx.diary.type || 'all';
    // Edit dates (your own diary and History): lines then open "When did you watch it?" instead of the title.
    const canEdit = Boolean(ctx.data?.me) && !ctx.noFilters && ctx.diary.entries.length > 0;
    const editing = canEdit && Boolean(ctx.editDates);
    const out = h('div', { class: `pf-diary${editing ? ' is-editing' : ''}` }, h('div', { class: 'pf-diary-head' }, h('h4', { class: 'pf-kicker pf-diary-title' }, T('Diary')),
      ctx.noFilters ? null : h('div', { class: 'pf-diary-filter', role: 'group', 'aria-label': T('Show in diary') },
        [['all', T('All')], ['movie', T('Films')], ['tv', T('Shows')]].map(([id, label]) =>
          h('button', { type: 'button', class: 'chip', 'aria-pressed': String(type === id), onclick: () => type !== id && setDiaryType(ctx, id) }, label)),
        canEdit && h('button', { type: 'button', class: 'chip pf-diary-edit', 'aria-pressed': String(editing), onclick: () => { ctx.editDates = !editing; paint(ctx); } },
          editing ? icon('check') : icon('pencil'), h('span', {}, editing ? T('Done') : T('Edit dates'))))),
      editing && h('p', { class: 'pf-diary-hint' }, T('Tap a line to change when you watched it or delete it. Letterboxd logs change on Letterboxd.')));
    if (!ctx.diary.entries.length && type !== 'all') out.append(h('p', { class: 'pf-empty' }, type === 'movie' ? T('No films in the diary yet.') : T('No shows in the diary yet.')));
    ctx.diaryOpen ||= new Set();
    for (const [month, list] of months) {
      out.append(h('h5', { class: 'pf-month' }, new Date(`${month}-15T12:00:00`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' })),
        h('ol', { class: 'pf-diary-list' }, monthLines(list).map((e) => {
          if (e.type === 'movie') return h('li', { class: 'pf-rec-li' }, stub(ctx, e)); // sync records
          const card = e.card;
          const lines = e.lines || [e];
          const several = lines.length > 1;
          const id = `${month}|${e.key}`;
          const open = several && (editing || ctx.diaryOpen.has(id));
          const eps = e.episodes || [];
          const fixable = editing && !several && canMove(e);
          const row = h('button', { type: 'button', class: `pf-entry${fixable ? ' is-fixable' : ''}`, disabled: editing ? !several && !fixable : card?.id == null,
            onclick: () => (editing ? (fixable ? openWhen(ctx, e, row) : null) : card && openTitle(card, row, ctx.nested)) },
            h('span', { class: `pf-entry-day${several ? ' is-range' : ''}` }, dayRange(e.days || [Number(e.day.slice(8, 10))])),
            e.seasonPoster || card?.poster ? h('img', { class: 'pf-entry-poster', src: small(e.seasonPoster || card.poster, 'w92'), alt: '', loading: 'lazy' }) : h('span', { class: 'pf-entry-poster' }),
            h('span', { class: 'pf-entry-text' },
              h('strong', {}, card?.title || e.title),
              eps.length ? h('small', {}, several ? `${episodeSpan(eps)} · ${T('{0} days', lines.length).replace(' ', '\u00a0')}` : episodesText(eps)) : null),
            entryMarks(e, ctx));
          const li = h('li', { class: several ? 'pf-show-run' : '' }, row);
          if (several) {
            if (!editing) li.append(h('button', { type: 'button', class: 'pf-run-toggle', 'aria-expanded': String(open), 'aria-label': open ? T('Hide days') : T('Show days'),
              onclick: () => { if (open) ctx.diaryOpen.delete(id); else ctx.diaryOpen.add(id); paint(ctx); } }, icon('chevron')));
            const dayParts = (l) => [h('span', { class: 'pf-run-day' }, new Date(`${l.day}T12:00:00`).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' })),
              h('span', { class: 'pf-run-eps' }, episodesText(l.episodes || [])),
              entryMarks({ rewatch: l.rewatch, letterboxd: l.letterboxd })];
            // while editing, each day is its own button
            if (open) li.append(h('ol', { class: 'pf-run-days' }, lines.map((l) => h('li', {}, editing
              ? h('button', { type: 'button', class: 'pf-run-fix', disabled: !canMove(l), onclick: (ev) => openWhen(ctx, l, ev.currentTarget) }, ...dayParts(l), canMove(l) ? icon('pencil') : null)
              : dayParts(l)))));
          }
          return li;
        })));
    }
    if (ctx.diary.more) out.append(h('button', { type: 'button', class: 'pf-more', onclick: (e) => { e.currentTarget.disabled = true; openDiary(ctx, true); } }, h('span', {}, T('Older')), icon('chevron')));
    return out;
  }

  // ---------- Edit dates: "When did you watch it?" ----------
  // Only what was watched here moves (Letterboxd's own logs keep Letterboxd's date). A day of several episodes can
  // move all of them or just the ones ticked; a film can get its time too.
  const canMove = (e) => e.lilin ?? !e.letterboxd;
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function openWhen(ctx, e, opener) {
    const film = e.type === 'movie';
    const at = new Date(e.at);
    const eps = e.episodes || [];
    const picked = new Set(eps.map(([s, n]) => `${s}:${n}`));
    const date = h('input', { type: 'date', class: 'pf-when-input', value: e.day, min: '1900-01-01', max: dayOf(new Date()), required: true });
    const time = film ? h('input', { type: 'time', class: 'pf-when-input', value: `${pad(at.getHours())}:${pad(at.getMinutes())}` }) : null;
    const status = h('p', { class: 'pf-when-status', role: 'status' });
    const save = h('button', { type: 'submit', class: 'play-btn pf-when-save' }, T('Save'));
    const epList = eps.length > 1 && h('fieldset', { class: 'pf-when-eps' }, h('legend', {}, T('Episodes')),
      h('div', { class: 'pf-when-chips' }, eps.map(([s, n]) => {
        const k = `${s}:${n}`;
        const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'true', onclick: () => {
          if (picked.has(k)) picked.delete(k); else picked.add(k);
          b.setAttribute('aria-pressed', String(picked.has(k)));
          save.disabled = !picked.size;
        } }, T('S{0} E{1}', s, n));
        return b;
      })));
    const old = `${e.day}|${time?.value || ''}`;
    // Delete from history: gone for good (diary, Wrapped, watched ticks, its resume point). A second tap confirms.
    const delLabel = h('span', {}, T('Delete from history'));
    const del = h('button', { type: 'button', class: 'chip is-danger pf-when-delete', onclick: async () => {
      if (!del.classList.contains('is-armed')) { del.classList.add('is-armed'); delLabel.textContent = T('Tap again to delete'); return; }
      del.disabled = true;
      status.textContent = '';
      try {
        await api('/api/profiles/me/diary/delete', jsonPost({ key: e.key, day: e.day,
          episodes: eps.length > 1 && picked.size < eps.length ? eps.filter(([s, n]) => picked.has(`${s}:${n}`)) : null }));
        picker.close();
        toast(T('Deleted from your history'));
        forgetMine();
        ctx.diaryRefilter = true;
        openDiary(ctx).finally(() => { ctx.diaryRefilter = false; });
      } catch (err) { status.textContent = err.message; del.disabled = false; }
    } }, icon('trash'), delLabel);
    const form = h('form', { class: 'pf-when', onsubmit: async (ev) => {
      ev.preventDefault();
      if (!date.value) { status.textContent = T('Pick a date.'); return; }
      if (`${date.value}|${time?.value || ''}` === old) { picker.close(); return; }
      save.disabled = true;
      status.textContent = '';
      try {
        await api('/api/profiles/me/diary/move', jsonPost({ key: e.key, day: e.day, to: date.value, time: time?.value || null,
          episodes: eps.length > 1 && picked.size < eps.length ? eps.filter(([s, n]) => picked.has(`${s}:${n}`)) : null }));
        picker.close();
        toast(T('Date changed'));
        forgetMine();
        ctx.diaryRefilter = true; // stay where you are in the list
        openDiary(ctx).finally(() => { ctx.diaryRefilter = false; });
      } catch (err) { status.textContent = err.message; save.disabled = false; }
    } },
      h('p', { class: 'pf-when-kick' }, T('Diary')),
      h('h2', { id: 'picker-title', class: 'pf-ed-heading' }, T('When did you watch it?')),
      h('p', { class: 'pf-when-what' }, h('strong', {}, e.card?.title || e.title), eps.length ? ` · ${episodesText(eps)}` : ''),
      h('div', { class: 'pf-when-fields' },
        h('label', { class: 'pf-when-field' }, h('span', {}, T('Date')), date),
        time && h('label', { class: 'pf-when-field' }, h('span', {}, T('Time')), time)),
      h('div', { class: 'pf-when-quick', role: 'group', 'aria-label': T('Quick dates') },
        [[0, T('Today')], [1, T('Yesterday')]].map(([n, label]) => h('button', { type: 'button', class: 'chip', onclick: () => {
          const d = new Date(); d.setDate(d.getDate() - n); date.value = dayOf(d);
        } }, label))),
      epList,
      status,
      h('div', { class: 'pf-when-actions' }, save, h('button', { type: 'button', class: 'chip', onclick: () => picker.close() }, T('Cancel')), del));
    picker.open([form], opener, null, ctx.nested);
  }

  // ---------- sync records ----------
  // Every film in the diary is a slim psychograph row on the diary's spine (NERV readout style): the weekday and
  // day, a small poster, the name, one tracked line of data (its number as your nth film, year, the time you watched
  // it here, ♥, rewatch, LB), and your rating as a strip of ten capsule cells, one per half star. Five stars and the
  // strip lights in the accent with a LOCKED status plate instead of the number.
  const starsText = (n) => `${Math.floor(n) || ''}${n % 1 ? '½' : ''}`;
  function stub(ctx, e) {
    const card = e.card;
    const title = card?.title || e.title;
    const at = new Date(e.at);
    const date = new Date(`${e.day}T12:00:00`);
    const lilin = e.lilin ?? !e.letterboxd; // older servers: Letterboxd meant only there
    const time = lilin ? at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : null;
    const lit = Math.round((Number(e.stars) || 0) * 2);
    const locked = lit >= 10;
    const label = [title, card?.year, date.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), time,
      e.stars ? (e.stars === 1 ? T('1 star') : T('{0} stars', Number(e.stars).toLocaleString(locale(), { maximumFractionDigits: 1 }))) : null,
      e.liked && T('Liked'), e.rewatch && T('Rewatched'), e.letterboxd && T('Logged on Letterboxd')].filter(Boolean).join(', ');
    const sep = () => h('i', { class: 'pf-rec-sep' });
    const data = [e.stub ? h('span', {}, `№${String(e.stub).padStart(4, '0')}`) : null, card?.year ? h('span', {}, String(card.year)) : null,
      time ? h('span', { class: 'pf-rec-time' }, time) : null].filter(Boolean);
    const editing = Boolean(ctx.editDates && ctx.data?.me && !ctx.noFilters), fixable = editing && canMove(e);
    const btn = h('button', { type: 'button', class: `pf-rec${locked ? ' is-locked' : ''}${lit ? '' : ' is-unrated'}${fixable ? ' is-fixable' : ''}`,
      disabled: editing ? !fixable : card?.id == null, 'aria-label': fixable ? T('Change the date for {0}', label) : label,
      onclick: () => (editing ? fixable && openWhen(ctx, e, btn) : card && openTitle(card, btn, ctx.nested)) },
      h('span', { class: 'pf-rec-when', 'aria-hidden': 'true' },
        h('span', { class: 'pf-rec-wd' }, date.toLocaleDateString(locale(), { weekday: 'short' }).replace('.', '')),
        h('span', { class: 'pf-rec-day' }, String(date.getDate()).padStart(2, '0'))),
      card?.poster ? h('img', { class: 'pf-rec-poster', src: small(card.poster, 'w92'), alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'pf-rec-poster' }),
      h('span', { class: 'pf-rec-body', 'aria-hidden': 'true' },
        h('strong', { class: 'pf-rec-title' }, title),
        h('span', { class: 'pf-rec-data' }, ...data.flatMap((d, i) => (i ? [sep(), d] : [d])),
          hiddenMark(ctx, e.key),
          e.liked ? h('span', { class: 'pf-heart' }, '♥') : null,
          e.rewatch ? h('span', { class: 'pf-rec-tag pf-rec-again' }, icon('rewatch'), h('span', {}, T('Rewatch'))) : null, // the word, or its sign on a phone
          e.letterboxd ? h('span', { class: 'pf-rec-tag is-lb', title: T('Logged on Letterboxd') }, 'LB') : null)),
      // PHASE LOCK reads the rating as ten sync cells and a readout (LOCKED at five stars); other looks show plain stars
      document.documentElement.dataset.skin === 'phase' ? h('span', { class: 'pf-rec-sync', 'aria-hidden': 'true' },
        h('span', { class: 'pf-rec-cells' }, ...Array.from({ length: 10 }, (_, i) => h('i', { class: i < lit ? 'on' : '', style: `--i:${i}` }))),
        locked ? h('span', { class: 'pf-rec-lock' }, T('Locked'))
          : h('span', { class: 'pf-rec-ro' }, h('small', {}, T('Sync')), h('b', {}, lit ? starsText(e.stars) : '—')))
        : h('span', { class: 'pf-rec-sync', 'aria-hidden': 'true' }, lit ? stars(e.stars, 'pf-stars pf-rec-stars') : null));
    // The film's colour (its poster's hue, worked out once per device by app.js) lights its node on the spine.
    if (card?.poster) toneOf(card.poster).then((hex) => { const t = toneParts(hex); const host = btn.closest('li') || btn; if (t) { host.style.setProperty('--tone-h', t.h); host.style.setProperty('--tone-s', `${t.s}%`); host.classList.add('has-tone'); } });
    return btn;
  }
  // A poster's average colour is usually a muddy dark: keep its hue, give it enough colour to read as a signal.
  function toneParts(hex) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return null;
    const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let hue = 0;
    if (d) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue = Math.round(hue * 60 + 360) % 360;
    const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    return { h: hue, s: Math.round(sat < 0.08 ? sat * 100 : Math.min(78, Math.max(42, sat * 130))) };
  }

  // The episodes themselves, per season and in runs: "S1 E21, S2 E1", "S1 E16–18, E20". Only a long scattered
  // list (more than four pieces) becomes a count with its first and last: "9 episodes · S1 E16 – S2 E3".
  function episodesText(eps = []) {
    if (!eps.length) return '';
    const sorted = [...eps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const seasons = [];
    for (const [s, e] of sorted) {
      let g = seasons[seasons.length - 1];
      if (!g || g.s !== s) seasons.push(g = { s, runs: [] });
      const run = g.runs[g.runs.length - 1];
      if (run && e === run[1] + 1) run[1] = e; else if (!run || e !== run[1]) g.runs.push([e, e]);
    }
    const runText = ([a, z]) => (a === z ? String(a) : `${a}–${z}`);
    if (seasons.reduce((n, g) => n + g.runs.length, 0) <= 4) {
      return seasons.map((g) => g.runs.map((r, i) => (i ? T('E{0}', runText(r)) : T('S{0} E{1}', g.s, runText(r)))).join(', ')).join(', ');
    }
    const [a, z] = [sorted[0], sorted[sorted.length - 1]];
    return `${T('{0} episodes', sorted.length)} · ${T('S{0} E{1}', a[0], a[1])} – ${T('S{0} E{1}', z[0], z[1])}`;
  }
  const episodesShort = (eps) => (eps.length === 1 ? T('S{0} E{1}', eps[0][0], eps[0][1]) : T('{0} eps', eps.length));

  // ---------- the editor ----------
  // Everything is a draft until Save; the page underneath shows it as you go.
  function openEditor(ctx, opener, focus = null) {
    const d = ctx.data;
    if (!d?.me) return;
    ctx.draft = {
      name: d.person.name || '', handle: d.person.handle, pronouns: d.person.pronouns || '', bio: d.person.bio || '', visibility: d.visibility,
      favorites: (d.favorites || []).map((f) => ({ ...f })), look: { ...d.look }, bannerCard: null, sections: d.sections.map((s) => ({ ...s })),
      tab: TAB_OF[focus] || 'profile',
      status: d.person.status?.text || '', statusClear: d.person.status?.clear || d.extras?.status?.clear || 'never',
      stats: [...(d.statKeys || STATS_DEFAULT)], pinned: d.pinned?.key || null, pinnedReview: d.pinned || null, myReviews: null,
    };
    const statusBefore = `${ctx.draft.status}|${ctx.draft.statusClear}`;
    const answers = (x) => JSON.stringify([x.name, x.handle, x.pronouns, x.bio, x.visibility, x.favorites.map(keyOf), x.look, x.sections, x.status, x.statusClear, x.stats, x.pinned]);
    const before = answers(ctx.draft);
    if (own.kept) { ctx.draft = own.kept; own.kept = null; } // Keep editing, after closing with changes
    let saved = false;
    const draft = ctx.draft;
    const repaint = () => paint(ctx);
    const body = h('div', { class: 'pf-editor' });
    // A redraw keeps the sheet where it was and the focus on the same control (a switch flipped halfway down the
    // Page tab used to throw the sheet back to the top on phones).
    const draw = () => {
      const sheet = body.closest('.sheet');
      const top = sheet?.scrollTop ?? 0;
      const winTop = window.scrollY;
      const was = document.activeElement && body.contains(document.activeElement) ? document.activeElement : null;
      const key = was && (was.id || was.getAttribute('aria-labelledby'));
      body.replaceChildren(...editorNodes(ctx, draft, { repaint, redraw: draw, save, body }));
      const back = () => { if (sheet) sheet.scrollTop = top; if (window.scrollY !== winTop) window.scrollTo(0, winTop); };
      back();
      if (key) body.querySelector(`#${CSS.escape(key)}, [aria-labelledby="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
      requestAnimationFrame(() => { if (sheet && top && sheet.scrollTop === 0) back(); }); // only undo a jump to the top (tab switches move it on purpose)
    };
    async function save(btn) {
      btn.disabled = true;
      try {
        const name = draft.name.trim();
        if (saveName && name && name !== ctx.data.person.name) await saveName(name);
        const payload = { handle: draft.handle, pronouns: draft.pronouns, bio: draft.bio,
          favorites: draft.favorites.map(keyOf),
          look: { accent: draft.look.accent, banner: draft.look.banner, gradient: draft.look.gradient, bannerKey: draft.look.bannerKey, font: draft.look.font,
            posters: draft.look.posters, background: draft.look.background, align: draft.look.align, bannerY: draft.look.bannerY,
            pageColor: draft.look.pageColor, pageColor2: draft.look.pageColor2, pageGradient: draft.look.pageGradient !== false,
            frame: frameOf(draft.look), pattern: patternOf(draft.look) || 'none' },
          stats: draft.stats, pinned: draft.pinned };
        if (draft.visibility !== d.visibility) payload.visibility = draft.visibility;
        if (JSON.stringify(draft.sections) !== JSON.stringify(d.sections)) payload.sections = draft.sections;
        // the status only goes along when it changed (sending it again would restart its "clear after")
        if (`${draft.status.trim()}|${draft.statusClear}` !== statusBefore) payload.status = { text: draft.status.trim(), clear: draft.statusClear };
        ctx.data = await api('/api/profiles/me', jsonPost(payload));
        own.data = ctx.data; own.at = Date.now();
        mineChanged();
        saved = true;
        ctx.draft = null;
        ctx.diary = null; ctx.allReviews = null; ctx.likedAll = null;
        paint(ctx);
        ctx.page.dataset.handle = ctx.data.person.handle;
        history.replaceState(history.state, '', `${location.pathname}${location.search}#@${ctx.data.person.handle}`);
        picker.close();
      } catch (err) { toast(err.message); btn.disabled = false; }
    }
    draw();
    picker.open([body], opener, () => {
      if (!saved) {
        ctx.draft = null; paint(ctx);
        // Closed with changes (a swipe is enough on a phone): say so, with a way back to them.
        if (actionToast && answers(draft) !== before) {
          actionToast(T('Your changes weren’t saved'), T('Keep editing'), () => {
            own.kept = draft;
            if (ctx.page.isConnected && ctx.page.classList.contains('open')) openEditor(ctx, opener); else openMine(null, { edit: true });
          });
        }
      }
      // the page was painted again, so the button that opened this is gone: the keyboard goes on from the new one
      if (!opener?.isConnected) ctx.page?.querySelector('.pf-edit')?.focus({ preventScroll: true });
    }, ctx.nested);
  }

  // Letterboxd (letterboxd.js). Linking happens right away, not on Save: it reads their feed, and a typo should say so
  // here. The export (a zip from Letterboxd's settings) brings the whole history and the top four; it's looked up film
  // by film in the background, so the editor polls how far it got.
  function letterboxdEditor(ctx, { repaint, redraw }) {
    const lb = ctx.data.letterboxd || { linked: false };
    const done = (data) => { ctx.data = { ...ctx.data, ...data }; own.data = ctx.data; own.at = Date.now(); ctx.diary = null; ctx.allReviews = null; ctx.likedAll = null; mineChanged(); repaint(); redraw(); };
    const run = async (btn, url, body, ok) => {
      btn.disabled = true;
      try { done(await api(url, jsonPost(body))); if (ok) toast(ok); } catch (err) { toast(err.message); btn.disabled = false; }
    };
    const progress = h('p', { class: 'set-hint pf-lb-progress', role: 'status' });
    const file = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true });
    const upload = h('button', { type: 'button', class: 'chip', onclick: () => file.click() }, icon('plus'), T('Import Letterboxd export'));
    const follow = async () => {
      upload.disabled = true;
      for (;;) {
        let job;
        try { job = await api('/api/profiles/me/letterboxd/import'); } catch { job = null; }
        if (!progress.isConnected && job?.state === 'running') { await new Promise((r) => setTimeout(r, 2000)); continue; }
        if (job?.state === 'running') {
          progress.textContent = job.total ? T('Finding your films… {0} of {1}', job.done, job.total) : T('Reading your export…');
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        upload.disabled = false;
        if (job?.state === 'done') {
          progress.textContent = '';
          const r = job.result;
          toast(r.missed ? T('Imported {0} films ({1} couldn’t be found)', r.films, r.missed) : T('Imported {0} films', r.films));
          try { done(await api('/api/profiles/me')); } catch { /* the page catches up on its next load */ }
        } else if (job?.state === 'failed') { progress.textContent = ''; toast(job.error); }
        return;
      }
    };
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      upload.disabled = true;
      progress.textContent = T('Uploading…');
      try {
        await api('/api/profiles/me/letterboxd/import', { method: 'POST', body: f, headers: { 'Content-Type': 'application/zip' } });
        follow();
      } catch (err) { toast(err.message); upload.disabled = false; progress.textContent = ''; }
    });
    // An import that's still running (the sheet was closed and opened again) keeps showing.
    api('/api/profiles/me/letterboxd/import').then((j) => { if (j?.state === 'running') follow(); }).catch(() => {});
    const exportPart = h('div', { class: 'pf-lb' },
      h('p', { class: 'set-hint' }, lb.importedAt
        ? T('Export imported {0}. Import a newer one any time.', new Date(lb.importedAt).toLocaleDateString(locale(), { dateStyle: 'medium' }))
        : T('For your whole history and your top four: on letterboxd.com go to Settings → Data → Export your data, then pick the zip here.')),
      h('div', { class: 'pf-lb-row' }, upload, file), progress);
    if (!lb.linked) {
      const input = h('input', { type: 'text', class: 'invite-note', maxlength: '80', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
        placeholder: T('Your Letterboxd username'), 'aria-label': T('Letterboxd username') });
      const go = h('button', { type: 'button', class: 'chip', onclick: (e) => input.value.trim() && run(e.currentTarget, '/api/profiles/me/letterboxd', { username: input.value }, T('Letterboxd linked')) }, T('Link'));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
      return h('div', { class: 'pf-lb' },
        h('p', { class: 'set-hint' }, T('Link your Letterboxd account and what you log there shows up here: films in your diary, your stars and your reviews. Lilin checks for new ones every few hours. Anything you rated or reviewed in Lilin yourself is never overwritten.')),
        h('div', { class: 'pf-lb-row' }, input, go),
        exportPart);
    }
    const when = lb.syncedAt ? new Date(lb.syncedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : null;
    return h('div', { class: 'pf-lb' },
      h('p', { class: 'pf-lb-who' }, T('Linked to'), ' ', h('a', { href: lb.url, target: '_blank', rel: 'noopener noreferrer' }, lb.username)),
      h('p', { class: 'set-hint' }, lb.error ? T('Last check failed: {0}', lb.error) : when ? T('{0} films · last checked {1}', lb.films, when) : T('{0} films', lb.films)),
      h('div', { class: 'pf-lb-row' },
        h('button', { type: 'button', class: 'chip', onclick: (e) => run(e.currentTarget, '/api/profiles/me/letterboxd/sync', {}, T('Checked Letterboxd')) }, icon('rewatch'), T('Check now')),
        h('button', { type: 'button', class: 'chip', onclick: (e) => run(e.currentTarget, '/api/profiles/me/letterboxd', { username: '' }, T('Letterboxd unlinked')) }, T('Unlink'))),
      exportPart,
      h('p', { class: 'set-hint' }, T('Unlinking takes the Letterboxd films out of your diary, and the stars and reviews it brought over that you haven’t changed.')));
  }

  // MyAnimeList / AniList (anime-lists.js): like Letterboxd, linking reads the list right away so a typo says so here.
  function animeEditor(ctx, { repaint, redraw }) {
    const linked = new Map((ctx.data.anime || []).map((a) => [a.service, a]));
    const done = (data) => { ctx.data = { ...ctx.data, ...data }; own.data = ctx.data; own.at = Date.now(); mineChanged(); repaint(); redraw(); };
    const run = async (btn, url, body, ok) => {
      btn.disabled = true;
      try { done(await api(url, jsonPost(body))); if (ok) toast(ok); } catch (err) { toast(err.message); btn.disabled = false; }
    };
    const one = (service, name) => {
      const a = linked.get(service);
      if (!a) {
        const input = h('input', { type: 'text', class: 'invite-note', maxlength: '80', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
          placeholder: T('Your {0} username', name), 'aria-label': T('{0} username', name) });
        const go = h('button', { type: 'button', class: 'chip', onclick: (e) => input.value.trim() && run(e.currentTarget, '/api/profiles/me/anime', { service, username: input.value }, T('{0} linked', name)) }, T('Link'));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
        return h('div', { class: 'pf-lb-row' }, input, go);
      }
      const when = a.syncedAt ? new Date(a.syncedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : null;
      return h('div', { class: 'pf-lb' },
        h('p', { class: 'pf-lb-who' }, `${name}:`, ' ', h('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer' }, a.username)),
        h('p', { class: 'set-hint' }, a.error ? T('Last check failed: {0}', a.error)
          : a.stats ? T('{0} completed · last checked {1}', Number(a.stats.completed).toLocaleString(locale()), when) : ''),
        h('div', { class: 'pf-ed-switch-row' },
          h('span', { class: 'pf-ed-switch-text', id: `pf-al-${service}` }, h('strong', {}, T('Show my full list')),
            h('span', {}, a.showFull ? T('Visitors can browse all of it, by status.') : T('Off: only what you’re watching and finished lately.'))),
          h('button', { type: 'button', role: 'switch', class: 'pf-switch', 'aria-checked': String(Boolean(a.showFull)), 'aria-labelledby': `pf-al-${service}`,
            onclick: (e) => run(e.currentTarget, '/api/profiles/me/anime/full', { service, on: !a.showFull }, a.showFull ? null : T('Your full {0} list is on your profile', name)) }, h('span', {}))),
        h('div', { class: 'pf-lb-row' },
          h('button', { type: 'button', class: 'chip', onclick: (e) => run(e.currentTarget, '/api/profiles/me/anime/sync', { service }, T('Checked {0}', name)) }, icon('rewatch'), T('Check now')),
          h('button', { type: 'button', class: 'chip', onclick: (e) => run(e.currentTarget, '/api/profiles/me/anime', { service, username: '' }, T('{0} unlinked', name)) }, T('Unlink'))));
    };
    // Show on your profile: a switch per part of the Anime section (for every linked list at once).
    const hidden = (ctx.data.anime || [])[0]?.hidden || [];
    const parts = [['favorites', T('Favourites'), T('Your favourites there. They also get a thumbs up here, once.')],
      ['watching', T('Watching now'), null], ['finished', T('Finished lately'), null], ['stats', T('Numbers'), T('Completed, episodes, days and mean score.')],
      ['manga', T('Manga'), T('The manga part: your numbers, favourites and what you’re reading there.')]];
    const shown = linked.size > 0 && h('div', { class: 'pf-al-parts' },
      h('p', { class: 'pf-ed-label' }, T('Show on your profile')),
      parts.map(([part, label, note]) => {
        const on = !hidden.includes(part);
        return h('div', { class: 'pf-ed-switch-row' },
          h('span', { class: 'pf-ed-switch-text', id: `pf-al-part-${part}` }, h('strong', {}, label), note && h('span', {}, note)),
          h('button', { type: 'button', role: 'switch', class: 'pf-switch', 'aria-checked': String(on), 'aria-labelledby': `pf-al-part-${part}`,
            onclick: (e) => run(e.currentTarget, '/api/profiles/me/anime/parts', { hidden: on ? [...hidden, part] : hidden.filter((x) => x !== part) }) }, h('span', {})));
      }));
    return h('div', { class: 'pf-lb' },
      h('p', { class: 'set-hint' }, T('Link MyAnimeList, AniList or both: your profile gets an Anime section with what you’re watching there, what you finished lately and your numbers. Lilin checks every few hours. The list has to be public.')),
      one('mal', 'MyAnimeList'), one('anilist', 'AniList'), shown);
  }

  // The editor is four tabs under a small live card of how your profile looks (on phones the sheet covers the page it
  // repaints, so the card is what you see change). draft.tab remembers the open tab across redraws.
  const EDITOR_TABS = [['profile', T('Profile')], ['favorites', T('Favourites')], ['look', T('Look')], ['page', T('Page')]];
  const TAB_OF = { you: 'profile', letterboxd: 'profile', favorites: 'favorites', look: 'look', sections: 'page', privacy: 'page' };

  function editorCard(ctx, draft) {
    const d = previewOf(ctx.data, draft);
    const look = d.look || {};
    const banner = bannerOf(d);
    const p = d.person;
    const paint = paintOf(look, look.accent || tintOf(p.name));
    const cls = look.banner === 'none' ? ' pf-ed-banner-none' : bannerClass(look, banner, paint);
    const card = h('div', { class: `pf-ed-card pf-font-${look.font || 'display'} pf-frame-${frameOf(look)}${paint ? ` pf-painted ${paint.light ? 'pf-ink-light' : 'pf-ink-dark'}` : ''}${paint?.page2 ? ' pf-paint-grad' : ''}`, 'aria-hidden': 'true' },
      patternLayer(look),
      h('div', { class: `pf-ed-banner${cls}` }, banner && look.banner !== 'none' && h('img', { src: small(banner, 'w780'), alt: '', decoding: 'async', draggable: 'false' })),
      h('div', { class: 'pf-ed-who' },
        h('div', { class: 'pf-ed-face' }, people.face(p, { size: 64 })),
        h('div', { class: 'pf-ed-names' },
          h('p', { class: 'pf-name pf-ed-name' }, p.name),
          h('p', { class: 'pf-ed-sub' }, `@${p.handle}`, p.pronouns && h('span', {}, ` · ${p.pronouns}`)))),
      p.status?.text && h('p', { class: 'pf-status pf-ed-status' }, h('span', { class: 'pf-status-dot' }), p.status.text),
      p.bio && h('p', { class: 'pf-ed-bio' }, p.bio));
    paintVars(card, look, paint, p.name);
    return card;
  }

  function editorNodes(ctx, draft, { repaint, redraw, save, body }) {
    const look = draft.look;
    const tab = draft.tab || 'profile';
    // Drag anywhere on the preview card (the picture, the name, the face) to move the banner picture up or down and set
    // its focal point; the Position slider does the same. A tap without movement changes nothing.
    const armDrag = (c) => {
      const box = c.querySelector('.pf-ed-banner');
      const img = box?.querySelector('img');
      if (!img) return;
      // how far the picture can travel: its drawn height beyond the box (nothing to move when it's not taller)
      const travelOf = () => (img.naturalHeight ? img.naturalHeight * (box.clientWidth / (img.naturalWidth || 1)) - box.clientHeight : 0);
      const arm = () => { if (travelOf() >= 2 && !c.classList.contains('pf-ed-drag')) { c.classList.add('pf-ed-drag'); box.append(h('span', { class: 'pf-ed-drag-hint' }, T('Drag to move'))); } };
      if (img.complete) requestAnimationFrame(arm); else img.addEventListener('load', arm, { once: true });
      c.addEventListener('pointerdown', (e) => {
        const travel = travelOf();
        if (e.button || travel < 2) return;
        e.preventDefault();
        const startY = e.clientY;
        const start = Number.isFinite(Number(look.bannerY)) ? Number(look.bannerY) : 28;
        try { c.setPointerCapture(e.pointerId); } catch { /* fine without */ }
        c.classList.add('pf-ed-dragging');
        const move = (ev) => {
          const y = Math.min(100, Math.max(0, Math.round(start - ((ev.clientY - startY) / travel) * 100)));
          look.bannerY = y;
          for (const el of [c, ctx.page]) el?.style.setProperty('--pf-banner-y', `${y}%`);
          const slider = body.querySelector('.pf-range');
          if (slider) slider.value = String(y);
        };
        const up = () => {
          c.classList.remove('pf-ed-dragging');
          c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up);
        };
        c.addEventListener('pointermove', move);
        c.addEventListener('pointerup', up);
        c.addEventListener('pointercancel', up);
      });
    };
    let card = editorCard(ctx, draft);
    armDrag(card);
    // typing updates the card and the page without a redraw (that would take the focus out of the field)
    const live = () => { repaint(); const next = editorCard(ctx, draft); card.replaceWith(next); card = next; armDrag(card); };
    const setLook = (patch) => { Object.assign(look, patch); repaint(); redraw(); };
    const hint = (...text) => h('p', { class: 'pf-ed-hint' }, ...text);
    const row = (label, input, { extra = null, note = null } = {}) => h('label', { class: 'pf-ed-row' },
      h('span', { class: 'pf-ed-label' }, h('span', {}, label), extra), input, note && h('span', { class: 'pf-ed-note' }, note));
    const block = (label, ...kids) => h('div', { class: 'pf-ed-block' }, h('p', { class: 'pf-ed-label' }, label), ...kids);
    const titled = (title, ...kids) => h('section', { class: 'pf-ed-section' }, h('h3', { class: 'pf-ed-title' }, title), ...kids);

    const panels = {
      profile: () => {
        const name = h('input', { type: 'text', class: 'pf-ed-input', value: draft.name, maxlength: '40', autocomplete: 'nickname' });
        name.addEventListener('input', () => { draft.name = name.value; live(); });
        const handle = h('input', { type: 'text', class: 'pf-ed-input', value: draft.handle, maxlength: '21', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
        handle.addEventListener('input', () => { draft.handle = handle.value.trim().replace(/^@+/, '').toLowerCase(); live(); });
        const pronouns = h('input', { type: 'text', class: 'pf-ed-input', value: draft.pronouns, maxlength: '24', placeholder: T('e.g. she/her') });
        pronouns.addEventListener('input', () => { draft.pronouns = pronouns.value; live(); });
        const count = h('span', { class: 'pf-count' });
        const bio = h('textarea', { class: 'pf-ed-input pf-ed-bio-input', rows: '3', maxlength: String(MAX_BIO), placeholder: T('A line or two about you and what you watch') }, draft.bio);
        const counted = () => { count.textContent = `${bio.value.length}/${MAX_BIO}`; };
        bio.addEventListener('input', () => { draft.bio = bio.value; counted(); live(); });
        counted();
        const statusCount = h('span', { class: 'pf-count' });
        const status = h('input', { type: 'text', class: 'pf-ed-input', value: draft.status, maxlength: String(MAX_STATUS), placeholder: T('e.g. Rewatching Twin Peaks'), enterkeyhint: 'done' });
        const statusCounted = () => { statusCount.textContent = `${status.value.length}/${MAX_STATUS}`; };
        status.addEventListener('input', () => { draft.status = status.value; statusCounted(); live(); });
        statusCounted();
        return [
          h('div', { class: 'pf-ed-group' },
            savePicture && pictureRow(),
            row(T('Name'), name, { note: T('Shown everywhere in Lilin.') }),
            row(T('Username'), h('span', { class: 'pf-ed-at' }, h('span', { 'aria-hidden': 'true' }, '@'), handle), { note: me()?.usernameSignIn ? T('3 to 20 letters, numbers, dots or underscores. You sign in with it too.') : T('3 to 20 letters, numbers, dots or underscores.') }),
            row(T('Pronouns'), pronouns),
            row(T('Status'), status, { extra: statusCount, note: T('A line under your name: what you’re watching, or anything.') }),
            row(T('Bio'), bio, { extra: count })),
          block(T('Clear the status'), segmented([['never', T('Never')], ['day', T('After a day')], ['week', T('After a week')]], draft.statusClear, (v) => { draft.statusClear = v; redraw(); })),
          // friends: Restrict (solo): no linked accounts
          !ctx.data.solo && titled(T('Letterboxd'), letterboxdEditor(ctx, { repaint, redraw })),
          !ctx.data.solo && titled(T('Anime lists'), animeEditor(ctx, { repaint, redraw })),
          // medialog: Connect / Sync now / Disconnect (medialog.js), when the server has Medialog set up
          !ctx.data.solo && medialog?.available() && titled(T('Medialog'), medialog.settingsBlock()),
        ];
      },
      favorites: () => [favoritesEditor(ctx, draft, { repaint, redraw }), !ctx.data.solo && titled(T('Pinned review'), pinnedEditor(ctx, draft, { repaint, redraw }))],
      look: () => [
        block(T('Accent'), h('div', { class: 'pf-swatches' },
          h('button', { type: 'button', class: 'pf-swatch pf-swatch-auto', 'aria-pressed': String(!look.accent), 'aria-label': T('From your picture colour'), title: T('Automatic'), style: `--c:${tintOf(me()?.name)}`, onclick: () => setLook({ accent: null }) }, 'A'),
          ...ACCENTS.map((c) => h('button', { type: 'button', class: 'pf-swatch', 'aria-pressed': String(look.accent?.toLowerCase() === c.toLowerCase()), 'aria-label': c, style: `--c:${c}`, onclick: () => setLook({ accent: c.toLowerCase() }) })),
          (() => {
            const custom = h('input', { type: 'color', class: 'pf-color', value: look.accent || tintOf(me()?.name).toLowerCase(), 'aria-label': T('Pick any colour') });
            custom.addEventListener('input', () => { look.accent = custom.value.toLowerCase(); live(); });
            custom.addEventListener('change', () => redraw());
            return h('label', { class: `pf-swatch pf-swatch-custom${look.accent && !ACCENTS.some((c) => c.toLowerCase() === look.accent) ? ' on' : ''}`, title: T('Pick any colour') }, custom, icon('plus'));
          })())),
        block(T('Banner'),
          segmented([['auto', T('Auto')], ['title', T('A title')], ['upload', T('Upload')], ['gradient', T('Colour')], ['none', T('None')]], look.banner, (v) => setLook({ banner: v })),
          look.banner === 'auto' && hint(T('A picture from your first favourite, or from what you watched last.')),
          look.banner === 'gradient' && look.background === 'color' && hint(look.pageGradient !== false ? T('Uses your page colours.') : T('One solid colour: the banner is your page colour.')),
          look.banner === 'gradient' && look.background !== 'color' && h('div', { class: 'pf-grads' }, GRADIENTS.map((g) => h('button', { type: 'button', class: `pf-gradbtn pf-grad pf-grad-${g}`, 'aria-pressed': String(look.gradient === g), 'aria-label': g, onclick: () => setLook({ gradient: g }) }))),
          look.banner === 'title' && bannerPicker(draft, { repaint, redraw }),
          look.banner === 'upload' && uploadPicker(ctx, draft, { repaint, redraw })),
        bannerOf(previewOf(ctx.data, draft)) && (() => {
          const focal = h('input', { type: 'range', class: 'pf-range', min: '0', max: '100', step: '1', value: String(Number.isFinite(Number(look.bannerY)) ? look.bannerY : 28), 'aria-label': T('Banner position') });
          focal.addEventListener('input', () => { look.bannerY = Number(focal.value); live(); });
          return block(T('Banner position'), h('div', { class: 'pf-range-row' }, h('span', { 'aria-hidden': 'true' }, T('Top')), focal, h('span', { 'aria-hidden': 'true' }, T('Bottom'))),
            hint(T('Or drag the preview card above up and down.')));
        })(),
        block(T('Background'), segmented([['glow', T('Glow')], ['image', T('Picture')], ['plain', T('Plain')], ['color', T('Colour')]], look.background, (v) => {
          if (v === 'color' && !look.pageColor) {
            const base = String(look.accent || tintOf(me()?.name)).toLowerCase();
            setLook({ background: v, pageColor: base, pageColor2: look.pageColor2 || partnerOf(base) });
          } else setLook({ background: v });
        }), look.background === 'color' && pageColorEditor(look, { setLook, live, redraw, hint, block })),
        block(T('Pattern'), h('div', { class: 'pf-choices pf-pat-choices' }, PATTERNS.map(([k, label]) => h('button', { type: 'button', class: 'pf-choice', 'aria-pressed': String((patternOf(look) || 'none') === k), onclick: () => setLook({ pattern: k }) },
          h('span', { class: 'pf-choice-sample pf-pat-sample' }, k !== 'none' && h('span', { class: `pf-pattern pf-pat-${k}` })), h('span', {}, label))))),
        block(T('Style'), segmented(FRAMES, frameOf(look), (v) => setLook({ frame: v })), hint(FRAME_HINTS[frameOf(look)])),
        block(T('Name'), h('div', { class: 'pf-choices' }, FONTS.map(([k, label]) => h('button', { type: 'button', class: `pf-choice pf-font-${k}`, 'aria-pressed': String(look.font === k), onclick: () => setLook({ font: k }) },
          h('span', { class: 'pf-choice-sample pf-name-sample' }, 'Aa'), h('span', {}, label))))),
        block(T('Posters'), h('div', { class: 'pf-choices' }, POSTERS.map(([k, label]) => h('button', { type: 'button', class: `pf-choice pf-posters-${k}`, 'aria-pressed': String(look.posters === k), onclick: () => setLook({ posters: k }) },
          h('span', { class: 'pf-choice-sample' }, h('span', { class: 'pf-poster pf-mini' })), h('span', {}, label))))),
        block(T('Layout'), segmented([['center', T('Centred')], ['left', T('Left')]], look.align, (v) => setLook({ align: v }))),
      ],
      page: () => [
        !ctx.data.solo && titled(T('Who can see it'),
          h('div', { class: 'pf-ed-vis', role: 'radiogroup', 'aria-label': T('Who can see it') }, VISIBILITY.map(([k, label]) => h('button', {
            type: 'button', role: 'radio', class: 'pf-ed-vis-opt', 'aria-checked': String(draft.visibility === k), onclick: () => { draft.visibility = k; repaint(); redraw(); } },
          icon(k === 'public' ? 'globe' : k === 'friends' ? 'friends' : 'lock'),
          h('span', { class: 'pf-ed-vis-text' }, h('strong', {}, label), h('span', {}, VISIBILITY_HINTS[k])))))),
        titled(T('Sections'),
          hint(ctx.data.solo ? T('Choose what shows and in which order: drag a section by its handle.') : T('Choose what shows and in which order: drag a section by its handle. Empty sections stay hidden from others.')),
          dragSort(h('ol', { class: 'pf-order pf-order-drag' }, draft.sections.map((s, i) => h('li', { class: s.on ? '' : 'off' },
            h('span', { class: 'pf-grip', title: T('Drag to move'), 'aria-hidden': 'true' }),
            h('button', { type: 'button', role: 'switch', class: 'pf-switch', 'aria-checked': String(s.on), 'aria-label': SECTION_NAMES[s.id], onclick: () => { s.on = !s.on; repaint(); redraw(); } }, h('span', {})),
            h('span', { class: 'pf-order-name' }, SECTION_NAMES[s.id]),
            h('button', { type: 'button', class: 'pf-move', 'aria-label': T('Move {0} up', SECTION_NAMES[s.id]), disabled: i === 0, onclick: () => { move(draft.sections, i, -1); repaint(); redraw(); } }, icon('up')),
            h('button', { type: 'button', class: 'pf-move', 'aria-label': T('Move {0} down', SECTION_NAMES[s.id]), disabled: i === draft.sections.length - 1, onclick: () => { move(draft.sections, i, 1); repaint(); redraw(); } }, icon('down'))))), draft.sections, () => { repaint(); redraw(); })),
        !ctx.data.solo && titled(T('Numbers'),
          hint(T('Pick up to four to show under your name.')),
          h('div', { class: 'pf-stat-picks', role: 'group', 'aria-label': T('Numbers') }, STAT_KEYS.map((k) => {
            const picked = draft.stats.includes(k);
            return h('button', { type: 'button', class: 'chip pf-stat-pick', 'aria-pressed': String(picked), disabled: picked ? draft.stats.length === 1 : draft.stats.length >= 4,
              onclick: () => { draft.stats = picked ? draft.stats.filter((x) => x !== k) : STAT_KEYS.filter((x) => x === k || draft.stats.includes(x)); repaint(); redraw(); } },
            picked && icon('check'), STAT_NAMES[k]);
          }))),
      ],
    };

    // Switching tabs keeps the tab row where it is: if it had stuck to the top, the new tab starts right under it.
    const anchor = h('div', { class: 'pf-ed-anchor', 'aria-hidden': 'true' });
    // Your picture, first thing on the Profile tab. The cropping happens in this same sheet, and the rest of the draft
    // waits underneath: like Letterboxd's row it's saved right away, not on Save.
    const setAvatar = (avatar) => { ctx.data.person.avatar = avatar; own.data = ctx.data; own.at = Date.now(); mineChanged(); repaint(); redraw(); };
    const choosePicture = () => people.choosePhoto(async (file) => {
      try {
        const nodes = await people.editor({ file, upload: async (blob) => { ctx.data.person.avatar = await savePicture(blob); }, done: () => setAvatar(ctx.data.person.avatar) });
        if (!body.isConnected) return;
        body.replaceChildren(...nodes);
        body.closest('.sheet')?.scrollTo({ top: 0 });
      } catch (err) { toast(err.message); }
    });
    const pictureRow = () => {
      const p = ctx.data.person;
      return h('div', { class: 'pf-ed-row pf-ed-pic' },
        h('span', { class: 'pf-ed-pic-face' }, people.face(p, { size: 56 })),
        h('div', { class: 'pf-ed-pic-acts' },
          h('button', { type: 'button', class: 'chip', onclick: choosePicture }, icon('camera'), p.avatar ? T('Change picture') : T('Add a picture')),
          p.avatar && removePicture && h('button', { type: 'button', class: 'pf-pic-remove', onclick: async (e) => { e.currentTarget.disabled = true; await removePicture(); setAvatar(null); } }, T('Remove picture'))));
    };
    const pick = (id, focus = false) => {
      if (id === tab) return;
      const sheet = body.closest('.sheet');
      const stuck = sheet && sheet.scrollTop > anchor.offsetTop;
      draft.tab = id;
      redraw();
      if (stuck) sheet.scrollTop = body.querySelector('.pf-ed-anchor')?.offsetTop ?? 0;
      if (focus) body.querySelector(`#pf-tab-${id}`)?.focus();
    };
    const ids = EDITOR_TABS.map(([id]) => id);
    const tabs = h('div', { class: 'pf-ed-tabs', role: 'tablist', 'aria-label': T('Edit profile') }, EDITOR_TABS.map(([id, label]) => h('button', {
      type: 'button', role: 'tab', id: `pf-tab-${id}`, 'aria-selected': String(id === tab), 'aria-controls': 'pf-ed-panel', tabindex: id === tab ? '0' : '-1', onclick: () => pick(id) }, label)));
    tabs.addEventListener('keydown', (e) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!by) return;
      e.preventDefault();
      pick(ids[(ids.indexOf(tab) + by + ids.length) % ids.length], true);
    });

    return [
      h('h2', { id: 'picker-title', class: 'pf-ed-heading' }, T('Edit profile')),
      // friends: Restrict (solo): what they change stays theirs
      ctx.data.solo && h('p', { class: 'pf-vis pf-ed-private' }, icon('lock'), T('Your profile is private. Make it yours: nobody else can open it.')),
      card,
      anchor,
      tabs,
      h('div', { class: 'pf-ed-panel', id: 'pf-ed-panel', role: 'tabpanel', 'aria-labelledby': `pf-tab-${tab}` }, ...panels[tab]()),
      h('div', { class: 'pf-save-bar' }, h('button', { type: 'button', class: 'play-btn', onclick: (e) => save(e.currentTarget) }, T('Save'))),
    ];
  }

  const move = (list, i, by) => { const [x] = list.splice(i, 1); list.splice(i + by, 0, x); };
  function segmented(options, value, onPick) {
    return h('div', { class: 'segmented pf-seg', role: 'group' },
      options.map(([key, text]) => h('button', { type: 'button', 'aria-pressed': String(key === value), onclick: () => onPick(key) }, text)));
  }

  // Look → Background → Colour: the page colour, the Gradient switch and the second colour.
  function pageColorEditor(look, { setLook, live, redraw, hint, block }) {
    const swatches = (key) => h('div', { class: 'pf-swatches' },
      ...PAGE_COLORS.map((c) => h('button', { type: 'button', class: 'pf-swatch', 'aria-pressed': String(look[key] === c), 'aria-label': c, style: `--c:${c}`, onclick: () => setLook({ [key]: c }) })),
      (() => {
        const custom = h('input', { type: 'color', class: 'pf-color', value: hexOnly(look[key]) || '#8b5cf6', 'aria-label': T('Pick any colour') });
        custom.addEventListener('input', () => { look[key] = custom.value.toLowerCase(); live(); });
        custom.addEventListener('change', () => redraw());
        return h('label', { class: `pf-swatch pf-swatch-custom${look[key] && !PAGE_COLORS.includes(look[key]) ? ' on' : ''}`, title: T('Pick any colour') }, custom, icon('plus'));
      })());
    const grad = look.pageGradient !== false;
    return h('div', { class: 'pf-paint-edit' },
      block(grad ? T('First colour') : T('Page colour'), swatches('pageColor')),
      h('div', { class: 'pf-ed-switch-row' },
        h('span', { class: 'pf-ed-switch-text', id: 'pf-grad-label' }, h('strong', {}, T('Gradient')), h('span', {}, grad ? T('Two colours, blending down the page') : T('Off: one solid colour everywhere'))),
        h('button', { type: 'button', role: 'switch', class: 'pf-switch', 'aria-checked': String(grad), 'aria-labelledby': 'pf-grad-label',
          onclick: () => setLook({ pageGradient: !grad, pageColor2: look.pageColor2 || partnerOf(look.pageColor) }) }, h('span', {}))),
      grad && block(T('Second colour'), swatches('pageColor2')),
      hint(T('Everyone sees your page in this colour. The text turns light or dark so it stays readable.')));
  }

  // Look → Banner → Upload: your own picture. It's uploaded (and re-encoded on the server) right away; Save makes it
  // the banner. The browser shrinks big photos first, which also turns them the right way up.
  function uploadPicker(ctx, draft, { repaint, redraw }) {
    const has = Boolean(ctx.data.uploadUrl);
    const progress = h('p', { class: 'set-hint pf-lb-progress', role: 'status' });
    const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/*', hidden: true });
    const choose = h('button', { type: 'button', class: 'chip', onclick: () => file.click() }, icon(has ? 'pencil' : 'plus'), has ? T('Change picture') : T('Choose a picture'));
    const done = (data) => {
      ctx.data = data; own.data = data; own.at = Date.now(); mineChanged();
      draft.look.upload = data.look.upload;
      if (!data.look.upload && draft.look.banner === 'upload') draft.look.banner = 'auto';
      repaint(); redraw();
    };
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      choose.disabled = true;
      progress.textContent = T('Uploading…');
      try {
        const blob = await shrinkForUpload(f);
        if (blob.size > BANNER_MAX) throw new Error(T('That picture is too large. Keep it under 8 MB.'));
        done(await api('/api/profiles/me/banner', { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }));
      } catch (err) { toast(err.message); choose.disabled = false; progress.textContent = ''; }
    });
    const remove = has && h('button', { type: 'button', class: 'pf-pic-remove', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { done(await api('/api/profiles/me/banner', { method: 'POST', body: new Blob([]), headers: { 'Content-Type': 'application/octet-stream' } })); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
    } }, T('Remove banner'));
    return h('div', { class: 'pf-upload' }, h('div', { class: 'pf-lb-row' }, choose, remove, file), progress,
      h('p', { class: 'pf-ed-hint' }, T('JPEG, PNG or WebP, up to 8 MB. Only people who can see your profile see it.')));
  }
  async function shrinkForUpload(f) {
    try {
      const bmp = await createImageBitmap(f); // turned the right way up (EXIF) by the browser
      const scale = Math.min(1, 2400 / bmp.width, 4000 / bmp.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close?.();
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      if (blob?.size) return blob;
    } catch { /* the server takes the file as it is */ }
    return f;
  }

  // Favourites → Pinned review: one of your reviews at the top of your profile.
  function pinnedEditor(ctx, draft, { repaint, redraw }) {
    if (draft.myReviews == null) {
      draft.myReviews = 'loading';
      api(`/api/profiles/${ctx.data.person.id}/reviews`).then((r) => { draft.myReviews = r.reviews || []; }, () => { draft.myReviews = []; }).then(() => { if (ctx.draft === draft) redraw(); });
    }
    if (draft.myReviews === 'loading') return h('p', { class: 'set-hint' }, T('Loading…'));
    if (!draft.myReviews.length && !draft.pinnedReview) return h('p', { class: 'set-hint' }, T('Write a review on a film or show, then pin it here.'));
    const list = [...draft.myReviews];
    if (draft.pinnedReview && !list.some((r) => r.key === draft.pinnedReview.key)) list.unshift(draft.pinnedReview);
    const pick = (r) => { draft.pinned = r ? r.key : null; draft.pinnedReview = r; repaint(); redraw(); };
    const opt = (r) => h('button', { type: 'button', role: 'radio', class: 'pf-pin-opt', 'aria-checked': String(r ? draft.pinned === r.key : !draft.pinned), onclick: () => pick(r) },
      r ? (r.card?.poster ? h('img', { src: small(r.card.poster, 'w92'), alt: '', loading: 'lazy' }) : h('span', { class: 'pf-pin-blank' })) : h('span', { class: 'pf-pin-blank' }, icon('close')),
      h('span', { class: 'pf-pin-text' }, h('strong', {}, r ? r.card?.title || r.title || '' : T('No pinned review')), r && h('span', {}, r.text)),
      r && stars(r.stars));
    return h('div', {}, h('p', { class: 'set-hint' }, T('It shows above everything else on your profile.')),
      h('div', { class: 'pf-pins', role: 'radiogroup', 'aria-label': T('Pinned review') }, opt(null), ...list.map(opt)));
  }

  // Their MyAnimeList / AniList favourites that Lilin has (anime-map.js gave them a title key), in their order, one
  // per title (a sequel season is the show itself).
  function animeFavorites(ctx) {
    const seen = new Set();
    return (ctx.data?.anime || []).flatMap((a) => a.favorites || []).filter((e) => e.key && !seen.has(e.key) && seen.add(e.key));
  }

  function favoritesEditor(ctx, draft, { repaint, redraw }) {
    // Tap a poster to select it: a bar under the four slots moves or removes it, and whatever you pick next (search
    // or anime strip) takes its place. Nothing selected = picks fill the next empty slot.
    if (draft.favSel != null && !draft.favorites[draft.favSel]) draft.favSel = null;
    const sel = draft.favSel;
    const chosen = sel != null ? draft.favorites[sel] : null;
    const done = () => { repaint(); redraw(); };
    const focusSearch = () => document.querySelector('.pf-fav-editor .pf-search input')?.focus();
    const place = (card) => {
      const key = keyOf(card);
      let slot = draft.favSel == null ? draft.favorites.length : draft.favSel;
      const at = draft.favorites.findIndex((f) => keyOf(f) === key);
      if (at >= 0 && at !== slot) { draft.favorites.splice(at, 1); if (at < slot) slot--; }
      if (slot < draft.favorites.length) draft.favorites[slot] = { ...card, key };
      else if (draft.favorites.length < 4) draft.favorites.push({ ...card, key });
      else { toast(T('Four favourites at most: tap one to swap or remove it.')); return false; }
      draft.favSel = null;
      return true;
    };
    const search = titleSearch({ placeholder: chosen ? T('Swap {0} for…', chosen.title) : T('Search films and shows'), onPick: (card) => { if (place(card)) done(); } });
    const cardOf = (key) => { const [type, id] = key.split(':'); return api(`/api/card/${type}/${id}`); };
    // From your anime favourites: tap one to put it in (or take it out); Fill the empty slots takes them in order.
    const anime = animeFavorites(ctx);
    const has = (key) => draft.favorites.some((f) => keyOf(f) === key);
    const pickAnime = async (e, el) => {
      if (has(e.key)) {
        const at = draft.favorites.findIndex((f) => keyOf(f) === e.key);
        if (chosen && at !== sel) [draft.favorites[at], draft.favorites[sel]] = [draft.favorites[sel], draft.favorites[at]]; // both in: swap places
        else draft.favorites.splice(at, 1);
        draft.favSel = null;
        done();
        return;
      }
      if (sel == null && draft.favorites.length >= 4) { toast(T('Four favourites at most: tap one to swap or remove it.')); return; }
      el.setAttribute('aria-busy', 'true');
      try { if (place({ ...(await cardOf(e.key)), key: e.key })) done(); } catch { toast(T('Couldn’t find {0} right now. Try again in a bit.', e.title)); } finally { el.removeAttribute('aria-busy'); }
    };
    const fill = async (btn) => {
      const todo = anime.filter((e) => !has(e.key)).slice(0, 4 - draft.favorites.length);
      if (!todo.length) { toast(draft.favorites.length >= 4 ? T('All four slots are taken: remove one first.') : T('They’re all in already.')); return; }
      btn.disabled = true;
      const cards = await Promise.all(todo.map((e) => cardOf(e.key).then((c) => ({ ...c, key: e.key }), () => null)));
      draft.favSel = null;
      for (const c of cards) if (c && draft.favorites.length < 4 && !has(c.key)) draft.favorites.push(c);
      if (cards.some((c) => !c)) toast(T('Some of them couldn’t be found right now.'));
      btn.disabled = false;
      done();
    };
    // Long lists (AniList allows lots): the first ANIME_SHOWN plus any already picked, then Show all.
    const ANIME_SHOWN = 12;
    const shown = draft.favAnimeAll || anime.length <= ANIME_SHOWN ? anime : anime.filter((e, i) => i < ANIME_SHOWN || has(e.key));
    const fromAnime = anime.length > 0 && h('div', { class: 'pf-fav-anime' },
      h('div', { class: 'pf-fav-anime-head' },
        h('p', { class: 'pf-ed-label' }, T('From your anime favourites')),
        draft.favorites.length < 4 && !chosen && h('button', { type: 'button', class: 'chip', onclick: (ev) => fill(ev.currentTarget) }, T('Fill the empty slots'))),
      h('ul', { class: 'pf-strip pf-fav-anime-strip' }, shown.map((e) => h('li', {},
        h('button', { type: 'button', class: 'pf-poster', title: e.title,
          'aria-label': chosen && keyOf(chosen) !== e.key ? T('Swap {0} for {1}', chosen.title, e.title) : has(e.key) ? T('Remove {0}', e.title) : T('Add {0}', e.title),
          'aria-pressed': String(has(e.key)), onclick: (ev) => pickAnime(e, ev.currentTarget) },
          e.cover ? h('img', { src: e.cover, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('span', { class: 'pf-poster-title' }, e.title),
          has(e.key) && h('span', { class: 'pf-fav-anime-on', 'aria-hidden': 'true' }, icon('check')))))),
      anime.length > ANIME_SHOWN && h('button', { type: 'button', class: 'chip pf-fav-anime-more', 'aria-expanded': String(!!draft.favAnimeAll),
        onclick: () => { draft.favAnimeAll = !draft.favAnimeAll; redraw(); } }, draft.favAnimeAll ? T('Show less') : T('Show all {0}', anime.length)));
    const n = draft.favorites.length;
    const slots = h('ol', { class: `pf-fav-edit${chosen ? ' has-sel' : ''}` }, Array.from({ length: 4 }, (_, i) => {
      const f = draft.favorites[i];
      const isSel = !!f && sel === i;
      return h('li', { class: isSel ? 'is-sel' : null },
        h('button', { type: 'button', class: `pf-poster${f ? '' : ' pf-slot'}`, 'aria-pressed': f ? String(isSel) : null,
          'aria-label': f ? T('{0}, favourite {1} of 4', f.title, i + 1) : T('Pick a favourite'),
          onclick: () => {
            if (f) { draft.favSel = isSel ? null : i; redraw(); return; }
            if (sel != null) { draft.favSel = null; redraw(); }
            focusSearch();
          } },
          f?.poster ? h('img', { src: small(f.poster), alt: '' }) : f ? h('span', { class: 'pf-poster-title' }, f.title) : icon('plus')));
    }));
    const act = chosen && h('div', { class: 'pf-fav-act', role: 'group', 'aria-label': chosen.title },
      h('div', { class: 'pf-fav-act-text' }, h('strong', {}, chosen.title), h('span', {}, T('Pick something below to put in its place.'))),
      h('div', { class: 'pf-fav-act-btns' },
        h('button', { type: 'button', class: 'pf-fav-btn', 'aria-label': T('Move left'), title: T('Move left'), disabled: sel === 0,
          onclick: () => { move(draft.favorites, sel, -1); draft.favSel = sel - 1; done(); } }, icon('back')),
        h('button', { type: 'button', class: 'pf-fav-btn', 'aria-label': T('Move right'), title: T('Move right'), disabled: sel >= n - 1,
          onclick: () => { move(draft.favorites, sel, 1); draft.favSel = sel + 1; done(); } }, icon('chevron')),
        h('button', { type: 'button', class: 'pf-fav-btn pf-fav-del', onclick: () => { draft.favorites.splice(sel, 1); draft.favSel = null; done(); } }, icon('trash'), T('Remove')),
        h('button', { type: 'button', class: 'pf-fav-btn', 'aria-label': T('Done'), title: T('Done'), onclick: () => { draft.favSel = null; redraw(); } }, icon('check'))));
    const hint = !chosen && h('p', { class: 'set-hint' }, n < 4
      ? T('Four films or shows that say something about you. Search below to add one.')
      : T('Tap a poster to move, swap or remove it.'));
    return h('div', { class: 'pf-fav-editor' }, hint, slots, act, search.node, fromAnime);
  }

  function bannerPicker(draft, { repaint, redraw }) {
    const chosen = draft.bannerCard || (draft.look.bannerKey ? { title: T('Your picked title') } : null);
    const search = titleSearch({
      placeholder: T('Find the film or show to use'),
      onPick: (card) => {
        if (!card.backdrop) { toast(T('That title has no picture to use. Pick another one.')); return; }
        draft.bannerCard = card;
        draft.look.bannerKey = keyOf(card);
        repaint(); redraw();
      },
      wide: true,
    });
    return h('div', { class: 'pf-banner-pick' }, chosen && h('p', { class: 'set-hint' }, T('Banner: {0}', chosen.title)), search.node);
  }

  // A search box for films and shows; results as small posters (or wide pictures for the banner).
  function titleSearch({ placeholder, onPick, wide = false }) {
    const input = h('input', { type: 'search', class: 'invite-note', placeholder, 'aria-label': placeholder, autocomplete: 'off', enterkeyhint: 'search' });
    const results = h('ul', { class: `pf-results${wide ? ' wide' : ''}`, 'aria-live': 'polite' });
    let timer = null, n = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { results.replaceChildren(); return; }
      timer = setTimeout(async () => {
        const mine = ++n;
        try {
          const r = await api(`/api/search?q=${encodeURIComponent(q)}`);
          if (mine !== n) return;
          const list = (r.results || []).filter((c) => (c.type === 'movie' || c.type === 'tv') && (wide ? c.backdrop : true)).slice(0, wide ? 6 : 12);
          results.replaceChildren(...(list.length ? list.map((c) => h('li', {}, h('button', { type: 'button', class: 'pf-result', title: c.title, onclick: () => onPick(c) },
            (wide ? c.backdrop : c.poster) ? h('img', { src: small(wide ? c.backdrop : c.poster, wide ? 'w300' : 'w185'), alt: '', loading: 'lazy' }) : h('span', { class: 'pf-poster-title' }, c.title),
            h('span', { class: 'pf-result-name' }, c.title, c.year ? ` (${c.year})` : '')))) : [h('li', { class: 'set-hint' }, T('Nothing found.'))]));
        } catch (err) { if (mine === n) results.replaceChildren(h('li', { class: 'set-hint' }, err.message)); }
      }, 260);
    });
    return { node: h('div', { class: 'pf-search' }, input, results), focus: () => { input.focus(); input.scrollIntoView({ block: 'center', behavior: scrollMode() }); } };
  }

  // The data the page would show with the draft saved (the server's banner is redone for "automatic").
  function previewOf(data, draft) {
    const look = { ...draft.look };
    let banner = data.banner;
    if (look.banner === 'title') banner = draft.bannerCard?.backdrop ? big(draft.bannerCard.backdrop) : data.look.banner === 'title' && data.look.bannerKey === look.bannerKey ? data.banner : null;
    else if (look.banner === 'upload') banner = data.uploadUrl || null;
    else if (look.banner === 'auto') {
      const auto = draft.favorites.find((f) => f.backdrop)?.backdrop || data.recent?.find((r) => r.card?.backdrop)?.card.backdrop || data.liked?.find((r) => r.card?.backdrop)?.card.backdrop;
      banner = auto ? big(auto) : null;
    }
    const status = draft.status.trim() ? { text: draft.status.trim().slice(0, MAX_STATUS), clear: draft.statusClear } : null;
    return { ...data, person: { ...data.person, name: draft.name.trim() || data.person.name, handle: draft.handle || data.person.handle, pronouns: draft.pronouns.trim(), bio: draft.bio.trim(), status },
      visibility: draft.visibility, look, sections: draft.sections, favorites: draft.favorites, banner, statKeys: draft.stats, pinned: draft.pinned ? draft.pinnedReview : null };
  }

  // ---------- You: your own numbers and lists, privately ----------
  // /api/profiles/me is always your own full view ('self', the home network's shared account too), whatever the
  // public page shows. mine() keeps it a minute for You's list (its meta lines), Overview and pages.
  const own = { data: null, at: 0, loading: null, lists: {} };
  function mine({ fresh = false } = {}) {
    if (!fresh && own.data && Date.now() - own.at < 60000) return Promise.resolve(own.data);
    own.loading ??= api('/api/profiles/me').then((d) => { own.data = d; own.at = Date.now(); own.lists = {}; own.failed = null; return d; }).finally(() => { own.loading = null; });
    return own.loading;
  }
  async function savePrivacy(patch) {
    if (own.loading) await own.loading.catch(() => null);
    own.data = await api('/api/profiles/me', jsonPost(patch));
    own.at = Date.now();
    own.lists = {};
  }
  const mineNow = () => own.data;
  const forgetMine = () => { own.at = 0; };
  // Something on your profile changed elsewhere (Hide from my profile on a title page): drop the copy and redraw
  // your own page if it's open under the title (not while you're editing it).
  function refreshMine() {
    forgetMine();
    for (const ctx of openPages) if (ctx.data?.me && !ctx.draft) load(ctx);
  }
  const numbers = (d = own.data) => (d?.stats ? statsRow(d.stats, d.statKeys) : null);

  // The latest few things you watched, as diary lines (You's Overview). more: opens History.
  function recentLines(d = own.data, limit = 5) {
    const list = (d?.recent || []).slice(0, limit);
    if (!list.length) return null;
    return diaryList({ nested: false, data: d, diary: { entries: list, more: false }, noFilters: true });
  }

  // You → History / Ratings and reviews / Liked: the full lists, drawn into the open You page. redraw(): app.js
  // draws the page again (after Older, More reviews or loading).
  function privateList(kind, redraw) {
    const d = own.data;
    const sorry = (message, again) => [notice ? notice(T('Couldn’t load this'), message, again) : h('p', { class: 'pf-empty' }, message)];
    if (!d) {
      if (own.failed) return sorry(own.failed, () => { own.failed = null; redraw(); });
      mine().then(redraw, (err) => { own.failed = err.message; redraw(); });
      return [h('p', { class: 'muted' }, T('Loading…'))];
    }
    const ctx = own.lists[kind] ||= { nested: false, data: d, diary: null, allReviews: null, likedAll: null, page: h('div') };
    ctx.repaint = redraw;
    ctx.failed = (err) => { ctx.error = err.message; redraw(); };
    if (ctx.error) return sorry(ctx.error, () => { ctx.error = null; redraw(); });
    const wrap = (...kids) => h('div', { class: 'you-own' }, ...kids);
    if (kind === 'history') {
      if (!ctx.diary) { openDiary(ctx); return [wrap(h('p', { class: 'muted' }, T('Loading…')))]; }
      if (!ctx.diary.entries.length && (ctx.diary.type || 'all') === 'all') return [emptyPage({ icon: 'clock', title: T('Nothing watched yet'), text: T('Every film and episode you watch lands here, with the date, so you can find it again.'), label: T('Find something to watch'), run: findTitle })];
      return [wrap(diaryList(ctx))];
    }
    if (kind === 'ratings') {
      if (!d.ratings?.total && !d.reviews?.reviews?.length) return [emptyPage({ icon: 'star', title: T('No ratings yet'), text: me()?.restricted ? T('Open a film or show you’ve seen and give it stars. They’re kept here.') : T('Open a film or show you’ve seen, give it stars and write a few words if you like. They’re kept here.'), label: T('Find something to rate'), run: findTitle })];
      return [wrap(SECTION.ratings(ctx, d)), wrap(SECTION.reviews(ctx, d))];
    }
    if (kind === 'liked') {
      if (!ctx.likedAll) { loadLiked(ctx); return [wrap(h('p', { class: 'muted' }, T('Loading…')))]; }
      const list = ctx.likedAll.liked;
      if (!list.length) return [emptyPage({ icon: 'heart', title: T('Nothing liked yet'), text: T('Give a film or show a thumbs up on its page and it’s kept here.'), label: T('Find something you like'), run: findTitle })];
      return [wrap(h('ul', { class: 'pf-grid4' }, list.map((l) => h('li', {}, posterButton(ctx, l.card, l, { size: 'w185' })))),
        ctx.likedAll.more && h('button', { type: 'button', class: 'pf-more', onclick: (e) => loadLiked(ctx, e.currentTarget) }, h('span', {}, T('More')), icon('chevron')))];
    }
    return [];
  }
  // 24 at a time; titles TMDB can't name keep their own title (no poster).
  async function loadLiked(ctx, btn = null) {
    if (btn) btn.disabled = true;
    try {
      const have = ctx.likedAll?.liked || [];
      const r = await api(`/api/profiles/${ctx.data.person.id}/liked?offset=${have.length}`);
      ctx.likedAll = { liked: [...have, ...r.liked], more: r.more };
      paint(ctx);
    } catch (err) { if (btn) { toast(err.message); btn.disabled = false; } else ctx.failed?.(err); }
  }

  return { open, openMine, fromHash, onTop, editing, mine, mineNow, savePrivacy, forgetMine, refreshMine, numbers, recentLines, privateList, titleSearch };
}
