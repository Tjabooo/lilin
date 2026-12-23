// The Friends tab: what your friends have been up to (server: src/feed.js, /api/feed), a bit like Letterboxd's
// activity feed. From the top: friends playing or reading something right now, this week's board (you and your
// friends by hours watched and read), friends' picks (what they liked that you haven't seen), then the feed itself,
// by day, with a heart on every line (the friend gets told).
//
// app.js passes its helpers in and calls setActive when the tab shows; this file keeps its own state.
import { T, locale } from './i18n.js';

const FILTERS = [['all', 'All'], ['watch', 'Watching'], ['review', 'Reviews'], ['read', 'Reading']];
const NOW_EVERY = 30000;

export function createFriendsFeed({ h, emptyPage, api, jsonPost, toast, icon, people, root, openTitle, openProfile, openBook, openComic, findFriends, waiting = () => [], joinRoom, isSaved, savePick }) {
  const st = { data: null, error: null, filter: 'all', active: false, timer: 0, request: 0, pageBusy: false, pageError: null,
    weekOpen: null, weekAll: false, picksAll: false, reaction: null };
  const wide = matchMedia('(min-width: 900px)');
  let feedBox, reactionBox, pageMore;
  wide.addEventListener('change', () => {
    const week = root?.querySelector('.ff-week');
    if (week && st.weekOpen == null) week.open = wide.matches;
  });

  function feedUrl(base, before) {
    const params = new URLSearchParams({ filter: st.filter });
    if (before) params.set('before', before);
    return `${base}?${params}`;
  }
  // The last overview, so the tab shows it at once when you come back while the new one is on its way (a slow phone
  // line: no grey boxes each time). A heart given or taken drops it. "Right now" is kept apart: it changes all the time.
  let kept = null;
  const feedText = ({ now, ...rest }) => JSON.stringify(rest);
  const keptData = () => (kept && kept.filter === st.filter && Date.now() - kept.at < 10 * 60000 ? { ...JSON.parse(kept.text), now: kept.now } : null);
  async function load() {
    const request = ++st.request;
    st.error = null;
    st.pageError = null;
    st.pageBusy = false;
    try {
      const data = await api(feedUrl('/api/feed'));
      if (request !== st.request) return;
      const text = feedText(data), same = st.data && kept?.text === text;
      kept = { text, now: data.now, filter: st.filter, at: Date.now() };
      if (same) { st.data.now = data.now; if (st.active) drawNow(); return; } // already on screen
      st.data = data;
    } catch (e) {
      if (request === st.request) { st.data = null; st.error = e.message || T('Couldn’t load your friends’ activity.'); }
    }
    if (request === st.request && st.active) render();
  }
  async function loadPage({ older = false } = {}) {
    const request = ++st.request;
    st.pageBusy = true;
    st.pageError = null;
    const previouslyShown = older ? st.data.items.length : 0;
    if (older && pageMore) {
      feedBox.setAttribute('aria-busy', 'true');
      pageMore.setAttribute('aria-disabled', 'true');
      pageMore.textContent = T('Loading…');
    } else {
      feedBox.style.minHeight = `${feedBox.offsetHeight}px`; // a new filter: This week under the feed stays put while it loads
      drawFeed();
    }
    try {
      // The public files can reach the browser just before a supervised server reload.
      const paged = st.data.next !== undefined;
      const data = await api(feedUrl(paged ? '/api/feed/items' : '/api/feed', older ? st.data.next : null));
      if (request !== st.request) return;
      const seen = new Set(older ? st.data.items.map((it) => `${it.who.id}:${it.id}`) : []);
      st.data.items = older ? [...st.data.items, ...data.items.filter((it) => !seen.has(`${it.who.id}:${it.id}`))] : data.items;
      st.data.next = data.next;
    } catch (e) {
      if (request !== st.request) return;
      st.pageError = { message: e.message, older };
    }
    st.pageBusy = false;
    feedBox.style.minHeight = '';
    drawFeed(previouslyShown);
  }
  async function refreshNow() {
    const data = st.data;
    if (!st.active || !data || document.hidden) return;
    try {
      const r = await api('/api/feed/now');
      if (st.active && st.data === data) { data.now = r.now; drawNow(); }
    } catch { /* next time */ }
  }
  function setActive(on) {
    if (on === st.active) return;
    st.active = on;
    clearInterval(st.timer);
    if (!on) { st.request++; st.reaction = null; return; }
    st.data = keptData();
    st.error = null;
    st.pageBusy = false;
    render();
    load();
    st.timer = setInterval(refreshNow, NOW_EVERY);
  }
  async function openReaction(id) {
    const reaction = {};
    st.reaction = reaction;
    drawReaction(true);
    try {
      const { item } = await api(`/api/feed/item?${new URLSearchParams({ item: id })}`);
      reaction.item = item;
    } catch {
      reaction.error = T('That activity is no longer available.');
    }
    if (st.reaction === reaction) drawReaction(reactionBox?.contains(document.activeElement));
  }

  // ---- little pieces ----
  let agoFormat = null; // one for the page: making one costs as much as drawing a line
  const ago = (t) => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return T('just now');
    const rtf = agoFormat ??= new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
    if (s < 3600) return rtf.format(-Math.floor(s / 60), 'minute');
    if (s < 86400) return rtf.format(-Math.floor(s / 3600), 'hour');
    return new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  };
  const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  function dayLabel(t) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const d = new Date(t); d.setHours(0, 0, 0, 0);
    const n = Math.round((today - d) / 86400000);
    if (n === 0) return T('Today');
    if (n === 1) return T('Yesterday');
    return d.toLocaleDateString(locale, n < 7 ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
  }
  const hours = (secs) => {
    const m = Math.round(secs / 60);
    if (m < 60) return T('{0} min', m);
    const hh = Math.floor(m / 60), mm = m % 60;
    return mm ? T('{0} h {1} min', hh, mm) : T('{0} h', hh);
  };
  const stars = (n) => (n ? h('span', { class: 'ff-stars', role: 'img', 'aria-label': n === 1 ? T('1 star') : T('{0} stars', n) }, '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '')) : null);
  function episodes(list) {
    if (!list?.length) return '';
    const [s, e] = list[0];
    if (list.length === 1) return T('S{0} E{1}', s, e);
    const [ls, le] = list[list.length - 1];
    const run = ls === s && le - e === list.length - 1;
    return run ? T('S{0} E{1}–{2}', s, e, le) : T('{0} episodes', list.length);
  }
  const faceBtn = (p, size = 36, nowControl = null) => h('button', { type: 'button', class: 'ff-face', 'data-now-control': nowControl, 'aria-label': T('{0}’s profile', p.name), onclick: (e) => { e.stopPropagation(); openProfile(p, e.currentTarget); } },
    people.face(p, { size }));
  const nameBtn = (p) => h('button', { type: 'button', class: 'ff-name', onclick: (e) => { e.stopPropagation(); openProfile(p, e.currentTarget); } }, p.name);

  function openItem(it, opener) {
    if (it.card) return openTitle(it.card, opener);
    if (it.kind === 'book' || (it.kind === 'book-now')) return openBook(it.bookId ?? it.id);
    if (it.kind === 'comic') return openComic(it.mangaId ?? it.id);
    const key = /^(movie|tv):(\d+)$/.exec(it.key || '');
    if (key) return openTitle({ type: key[1], id: Number(key[2]), title: it.title }, opener);
    toast(T('Couldn’t open {0}', it.title || ''));
  }
  const art = (it, cls = 'ff-poster') => {
    const src = it.card?.poster || it.cover || null;
    return h('button', { type: 'button', class: cls, 'aria-label': it.title || it.card?.title || '', onclick: (e) => openItem(it, e.currentTarget) },
      src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.currentTarget.remove() }) : null,
      h('span', { class: 'ff-poster-fallback', 'aria-hidden': 'true' }, (it.title || it.card?.title || '?').slice(0, 1)));
  };

  // ---- right now ----
  let nowBox = null;
  function drawNow() {
    const list = st.data?.now || [];
    const rooms = new Map(), solo = [];
    for (const n of list) {
      if (!n.room) { solo.push(n); continue; }
      // A room is one card even when several friends are in it. Use the host's card if they are visible.
      const current = rooms.get(n.room.token);
      if (!current || n.who.id === n.room.hostId || (!current.card && n.card && current.who.id !== n.room.hostId)) {
        rooms.set(n.room.token, n);
      }
    }
    const next = list.length ? h('section', { class: 'ff-now', 'aria-label': T('Right now') },
      h('h3', { class: 'ff-head' }, T('Right now')),
      rooms.size ? h('div', { class: 'ff-room-row' }, [...rooms.values()].map(roomCard)) : null,
      solo.length ? h('div', { class: 'ff-now-row' }, solo.map(nowCard)) : null) : h('div', { hidden: true });
    if (nowBox) {
      const old = nowBox;
      const focus = document.activeElement?.closest('[data-now-control]');
      const target = focus && old.contains(focus)
        ? [...next.querySelectorAll('[data-now-control]')].find((node) => node.dataset.nowControl === focus.dataset.nowControl) : null;
      const positions = ['.ff-room-row', '.ff-now-row'].map((selector) => [selector, old.querySelector(selector)?.scrollLeft]);
      old.replaceWith(next);
      for (const [selector, left] of positions) if (left) next.querySelector(selector)?.scrollTo({ left });
      target?.focus({ preventScroll: true });
    }
    nowBox = next;
    return next;
  }
  function status(text, state) {
    return h('span', { class: `ff-status is-${state}` }, h('i', { 'aria-hidden': 'true' }), text);
  }
  function nowArt(n, symbol, control, title, { wide = false } = {}) {
    const pic = (wide ? n.card?.backdrop || n.card?.poster : n.card?.poster || n.card?.backdrop) || n.cover;
    const percent = n.kind === 'watch' && n.duration ? 100 * n.time / n.duration : n.percent;
    const pct = percent != null && Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null;
    const clickable = n.card || n.key || (n.kind !== 'watch' && n.id != null);
    return h(clickable ? 'button' : 'div', { class: 'ff-now-pic', ...(clickable ? {
      type: 'button', onclick: (e) => openItem(n, e.currentTarget), 'aria-label': title, 'data-now-control': `${control}:title`,
    } : {}) },
    pic ? h('img', { src: pic, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.currentTarget.remove() }) : null,
    h('span', { class: 'ff-now-fallback', 'aria-hidden': 'true' }, icon(symbol)),
    pct != null ? h('i', { class: 'ff-now-bar', 'aria-hidden': 'true', style: `--p:${pct.toFixed(1)}%` }) : null);
  }
  function nowCard(n) {
    const title = n.card?.title || n.title;
    const reading = n.kind !== 'watch';
    const sub = reading ? n.part || (n.percent != null ? T('{0}% in', Math.round(n.percent)) : '')
      : (n.card && n.title !== n.card.title ? n.title.replace(n.card.title, '').trim() : '');
    const state = reading ? 'reading' : n.paused ? 'paused' : 'watching';
    const label = reading ? T('Reading') : n.paused ? T('Paused') : T('Watching');
    return h('article', { class: `ff-now-card is-${state}` },
      nowArt(n, reading ? 'book' : n.paused ? 'pause' : 'play', n.who.id, title),
      h('div', { class: 'ff-now-text' },
        status(label, state),
        h('b', { class: 'ff-now-title', title }, title),
        h('div', { class: 'ff-now-who' }, faceBtn(n.who, 22, `${n.who.id}:profile`),
          h('small', {}, people.nameButton(n.who), sub ? ` · ${sub}` : null))));
  }
  function roomCard(n) {
    const { room, who } = n;
    const control = room.token;
    const title = n.title || n.card?.title;
    const peopleInRoom = n.paused ? T('{0} in the room', room.viewers) : T('{0} watching', room.viewers);
    const roomState = room.full ? T('Room full') : T('Room open');
    const whoLabel = people.phrase(room.hostId === who.id ? T('Hosted by {0}', people.MARK) : T('{0} is in this room', people.MARK), who);
    return h('article', { class: `ff-room-card${room.full ? ' is-full' : ''}` },
      nowArt(n, 'party', control, title, { wide: true }),
      h('div', { class: 'ff-room-text' },
        status(`${roomState} · ${peopleInRoom}`, room.full || n.paused ? 'paused' : 'watching'),
        h('b', { class: 'ff-room-title' }, title),
        h('div', { class: 'ff-room-who' }, faceBtn(who, 24, `${control}:profile`), h('span', {}, whoLabel))),
      room.full ? null : h('button', { type: 'button', class: 'ff-join', 'data-now-control': `${control}:join`,
        'aria-label': T('Join the room for {0}', title), onclick: () => joinRoom?.(room.token) }, icon('party'), T('Join')));
  }

  // ---- this week ----
  function weekBox() {
    const rows = st.data?.week || [];
    if (rows.length < 2) return null; // just you: nothing to compare
    const top = Math.max(1, ...rows.map((r) => r.watched + r.read));
    const shown = st.weekAll ? rows : rows.slice(0, 5);
    const panel = h('details', { class: 'ff-week ff-panel', open: st.weekOpen ?? wide.matches },
      h('summary', { class: 'ff-week-summary', onclick: () => { st.weekOpen = !panel.open; } }, h('span', { class: 'ff-head' }, T('This week'), h('small', {}, T('hours watched and read, last 7 days')))),
      h('ol', { class: 'ff-week-list' }, shown.map((r, i) => h('li', { class: `ff-week-row${r.me ? ' is-me' : ''}` },
        h('span', { class: 'ff-rank', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')),
        r.me ? h('span', { class: 'ff-face' }, people.face(r, { size: 30 })) : faceBtn(r, 30),
        h('div', { class: 'ff-week-main' },
          h('div', { class: 'ff-week-line' }, h('b', {}, r.me ? T('You') : people.nameButton(r)), h('span', {}, hours(r.watched + r.read))),
          h('i', { class: 'ff-week-bar', 'aria-hidden': 'true', style: `--w:${(((r.watched + r.read) / top) * 100).toFixed(1)}%;--r:${r.watched + r.read ? ((r.read / (r.watched + r.read)) * 100).toFixed(1) : 0}%` }),
          h('div', { class: 'ff-week-times' },
            r.watched ? h('small', { class: 'ff-week-watch' }, T('Watch time: {0}', hours(r.watched))) : null,
            r.read ? h('small', { class: 'ff-week-read' }, T('Reading time: {0}', hours(r.read))) : null,
            !r.watched && !r.read ? h('small', {}, T('Nothing yet')) : null),
          r.films || r.episodes ? h('small', { class: 'ff-week-counts' }, [
            r.films ? (r.films === 1 ? T('1 film') : T('{0} films', r.films)) : null,
            r.episodes ? (r.episodes === 1 ? T('1 episode') : T('{0} episodes', r.episodes)) : null,
          ].filter(Boolean).join(' · ')) : null)))),
      rows.length > 5 ? h('button', { type: 'button', class: 'ff-more', onclick: () => {
        st.weekAll = !st.weekAll;
        const next = weekBox();
        panel.replaceWith(next);
        next.querySelector('.ff-more')?.focus({ preventScroll: true });
      } }, st.weekAll ? T('Show less') : T('Show all {0}', rows.length)) : null);
    return panel;
  }

  // ---- friends' picks ----
  function pickReason(p, name = null) {
    if (p.by.length > 1) return T('From {0} friends', p.by.length);
    const [friend] = p.by;
    return friend.reason === 'rated' ? T('Rated highly by {0}', name ?? friend.name) : T('Liked by {0}', name ?? friend.name);
  }
  // The same line with the friend's name opening their profile.
  const pickReasonLinked = (p) => (p.by.length > 1 ? [pickReason(p)] : people.phrase(pickReason(p, people.MARK), p.by[0]));
  function featuredPick(p, inline = false) {
    const title = p.card.title || p.title;
    return h('article', { class: `ff-featured ff-featured-${inline ? 'inline' : 'side'}` },
      art(p, 'ff-pick-poster'),
      h('div', { class: 'ff-featured-body' },
        inline ? h('span', { class: 'ff-featured-label' }, T('Friends’ pick')) : null,
        h('button', { class: 'ff-title', type: 'button', onclick: (e) => openItem(p, e.currentTarget) }, title),
        h('small', {}, pickReasonLinked(p))),
      pickSave(p.card));
  }
  function picksBox() {
    const [featured, ...list] = st.data?.picks || [];
    if (!featured) return null;
    const shown = st.picksAll ? list : list.slice(0, 5);
    const panel = h('section', { class: `ff-picks${list.length ? '' : ' is-featured-only'}`, 'aria-label': T('Friends’ picks') },
      h('h3', { class: 'ff-head' }, T('Friends’ picks')),
      featuredPick(featured),
      shown.length ? h('div', { class: 'ff-picks-row' }, shown.map((p) => {
        const reason = pickReason(p);
        const title = p.card.title || p.title;
        return h('article', { class: 'ff-pick' }, art(p, 'ff-pick-poster'), h('b', { class: 'ff-pick-title' }, title),
          h('div', { class: 'ff-pick-faces' }, p.by.slice(0, 3).map((x) => faceBtn(x, 22)),
            h('small', { title: reason }, pickReasonLinked(p))), pickSave(p.card));
      })) : null,
      list.length > 5 ? h('button', { class: 'ff-more', type: 'button', onclick: () => {
        st.picksAll = !st.picksAll;
        const next = picksBox();
        panel.replaceWith(next);
        next.querySelector('.ff-more')?.focus({ preventScroll: true });
      } }, st.picksAll ? T('Show less') : T('Show all {0}', list.length + 1)) : null);
    return panel;
  }
  function pickSave(card) {
    const btn = h('button', { class: 'ff-pick-save', type: 'button', onclick: async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await savePick(card, !isSaved(card)); } catch (e) { toast(e.message); }
      finally { btn.disabled = false; btn._update(); }
    } });
    btn._update = () => {
      const saved = isSaved(card);
      btn.setAttribute('aria-pressed', String(saved));
      btn.setAttribute('aria-label', saved ? T('Remove {0} from My list', card.title) : T('Add {0} to My list', card.title));
      btn.replaceChildren(icon(saved ? 'check' : 'plus'), h('span', {}, saved ? T('Saved') : T('My list')));
    };
    btn._update();
    return btn;
  }

  // ---- the feed ----
  const inFilter = (it) => st.filter === 'all' || (st.filter === 'watch' && it.kind === 'watch') || (st.filter === 'review' && (it.kind === 'review' || it.review))
    || (st.filter === 'read' && (it.kind === 'book' || it.kind === 'comic'));
  function verbOf(it) {
    if (it.kind === 'book') return T('finished reading');
    if (it.kind === 'comic') return it.chapters === 1 ? T('read a chapter of') : T('read {0} chapters of', it.chapters);
    if (it.kind === 'review') return T('reviewed');
    if (it.review) return it.rewatch ? T('rewatched and reviewed') : T('watched and reviewed');
    return it.rewatch ? T('rewatched') : T('watched');
  }
  const reviewState = new WeakMap();
  function reviewBox(it) {
    const r = it.review;
    if (!r?.text) return null;
    const state = reviewState.get(it) || { revealed: !r.spoiler, expanded: false };
    reviewState.set(it, state);
    const box = h('div', { class: 'ff-review-box' });
    const text = h('p', { class: 'ff-review' });
    const reveal = r.spoiler ? h('button', { class: 'ff-review-action', type: 'button', onclick: () => {
      state.revealed = !state.revealed;
      update();
    } }) : null;
    const expand = h('button', { class: 'ff-review-action', type: 'button', onclick: () => {
      state.expanded = !state.expanded;
      update();
    } });
    // Limit the preview by text length, so the complete review can be shown at any width.
    const short = r.text.length > 180 ? `${r.text.slice(0, 180).trimEnd()}…` : null;
    function update() {
      if (reveal) {
        reveal.textContent = state.revealed ? T('Hide spoiler') : T('Reveal spoiler');
        reveal.setAttribute('aria-expanded', String(state.revealed));
      }
      text.hidden = !state.revealed;
      text.textContent = state.revealed ? (state.expanded ? r.text : short || r.text) : '';
      expand.hidden = !state.revealed || !short;
      expand.textContent = state.expanded ? T('Show less') : T('Read full review');
      expand.setAttribute('aria-expanded', String(state.expanded));
    }
    box.append(...[reveal, text, expand].filter(Boolean));
    update();
    return box;
  }
  function line(it, own = false) {
    const title = it.card?.title || it.title || (it.kind === 'comic' ? T('Comic') : T('Untitled'));
    const eps = it.type === 'tv' ? episodes(it.episodes) : '';
    const year = it.card?.year && it.type === 'movie' ? String(it.card.year) : '';
    const typeIcon = it.kind === 'book' || it.kind === 'comic' ? 'book' : it.kind === 'review' ? 'star' : 'tv';
    const heart = own ? null : h('button', { type: 'button', class: 'ff-heart',
      onclick: (e) => toggleHeart(it, e.currentTarget) }, icon('heart'), h('span'));
    const names = h('small', { class: 'ff-hearts-by' });
    drawHeart(it, heart, names);
    return h('li', { class: `ff-item ff-k-${it.kind}` },
      faceBtn(it.who),
      h('div', { class: 'ff-body' },
        h('p', { class: 'ff-line' }, nameBtn(it.who), ' ', h('span', { class: 'ff-verb' }, verbOf(it)), ' ',
          h('button', { type: 'button', class: 'ff-title', onclick: (e) => openItem(it, e.currentTarget) }, title), year ? h('span', { class: 'ff-year' }, ` ${year}`) : null),
        h('div', { class: 'ff-meta' },
          stars(it.stars),
          it.liked ? h('span', { class: 'ff-liked', role: 'img', 'aria-label': T('Liked') }, '♥') : null,
          it.rewatch ? h('span', { class: 'ff-tag', title: T('Rewatch') }, icon('rewatch')) : null,
          eps ? h('span', { class: 'ff-eps' }, eps) : null,
          it.letterboxd ? h('span', { class: 'ff-tag ff-lb' }, 'Letterboxd') : null,
          h('span', { class: 'ff-clock' }, icon(typeIcon), h('time', { class: 'ff-when', datetime: new Date(it.at).toISOString(),
            title: new Date(it.at).toLocaleString(locale) }, ago(it.at)))),
        reviewBox(it),
        h('div', { class: 'ff-acts' }, heart, names)),
      art(it));
  }
  function drawHeart(it, btn, names) {
    const by = heartNames(it);
    if (btn) {
      const on = Boolean(it.hearts?.mine);
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? T('Take your heart back') : T('Give a heart'));
      btn.title = by;
      btn.lastElementChild.textContent = it.hearts?.n || '';
    }
    names.textContent = by;
    names.hidden = !by;
  }
  function heartNames(it) {
    const names = [...(it.hearts?.mine ? [T('you')] : []), ...(it.hearts?.names || [])];
    const more = (it.hearts?.n || 0) - names.length;
    if (!names.length) return '';
    return more > 0 ? T('♥ from {0} and {1} more', names.join(', '), more) : T('♥ from {0}', names.join(' & '));
  }
  const reacting = new Set();
  async function toggleHeart(it, btn) {
    const key = `${it.who.id}:${it.id}`;
    if (reacting.has(key)) return;
    reacting.add(key);
    kept = null;
    const names = btn.nextElementSibling;
    const before = it.hearts || { n: 0, mine: false, names: [] };
    const on = !before.mine;
    it.hearts = { ...before, mine: on, n: Math.max(0, before.n + (on ? 1 : -1)) };
    btn.setAttribute('aria-busy', 'true');
    btn.classList.toggle('is-pop', on);
    drawHeart(it, btn, names);
    try {
      const r = await api('/api/feed/heart', jsonPost({ owner: it.who.id, item: it.id, on }));
      it.hearts = { ...it.hearts, ...r };
    } catch (e) {
      toast(e.message);
      it.hearts = before;
    } finally {
      reacting.delete(key);
      btn.removeAttribute('aria-busy');
      drawHeart(it, btn, names);
    }
  }

  function feedList() {
    const items = st.data.next === undefined ? st.data.items.filter(inFilter) : st.data.items;
    if (!items.length) {
      return h('div', { class: 'ff-empty ff-panel' }, h('p', {}, st.filter === 'all'
        ? T('Quiet month. When your friends watch, rate or read something, it shows up here.')
        : T('Nothing like that from your friends in the last month.')));
    }
    const out = [];
    const featured = st.filter === 'all' ? st.data.picks?.[0] : null;
    const firstDay = dayKey(items[0].at);
    const dayBreak = items.findIndex((it) => dayKey(it.at) !== firstDay);
    const featureAt = featured ? Math.min(3, dayBreak < 0 ? items.length : dayBreak) : -1;
    let day = null, ul = null;
    for (const [i, it] of items.entries()) {
      const k = dayKey(it.at);
      if (k !== day) {
        if (i === featureAt) out.push(featuredPick(featured, true));
        day = k;
        ul = h('ul', { class: 'ff-list' });
        out.push(h('h4', { class: 'ff-day' }, dayLabel(it.at)), ul);
      } else if (i === featureAt) {
        ul.append(h('li', { class: 'ff-featured-slot' }, featuredPick(featured, true)));
      }
      ul.append(line(it));
    }
    if (featureAt === items.length) out.push(featuredPick(featured, true));
    return h('div', { class: 'ff-feed' }, out);
  }

  function drawFeed(previouslyShown = 0) {
    if (!feedBox) return;
    const restore = feedBox.contains(document.activeElement);
    const older = Boolean(st.data.next);
    feedBox.setAttribute('aria-busy', String(st.pageBusy));
    if (st.pageBusy && !older) {
      feedBox.replaceChildren(h('p', { class: 'ff-page-status', role: 'status' }, T('Loading…')));
      return;
    }
    const error = st.pageError;
    pageMore = older || error ? h('button', { type: 'button', class: 'chip ff-page-more', 'aria-disabled': String(st.pageBusy),
      onclick: () => { if (!st.pageBusy) loadPage({ older: error ? error.older : true }); } },
    st.pageBusy ? T('Loading…') : error ? T('Try again') : T('Load older activity')) : null;
    feedBox.replaceChildren(...[error ? h('p', { class: 'ff-page-status', role: 'status' }, error.message) : null,
      !error || error.older ? feedList() : null, pageMore].filter(Boolean));
    feedBox.closest('.ff-grid')?.classList.toggle('has-inline-pick', Boolean(feedBox.querySelector('.ff-featured-inline')));
    const firstNew = restore && previouslyShown && !error ? feedBox.querySelectorAll('.ff-item')[previouslyShown]?.querySelector('.ff-title') : null;
    if (restore) (firstNew || pageMore || feedBox).focus({ preventScroll: true });
  }
  function drawReaction(focus = false) {
    if (!reactionBox) return;
    const reaction = st.reaction;
    reactionBox.hidden = !reaction;
    if (!reaction) { reactionBox.replaceChildren(); return; }
    reactionBox.replaceChildren(h('div', { class: 'ff-reaction-head' },
      h('h3', { class: 'ff-head', tabindex: '-1' }, T('Hearts on your activity')),
      h('button', { class: 'chip', type: 'button', onclick: () => { st.reaction = null; drawReaction(); root.querySelector('.ff-title-main')?.focus(); } }, T('Close'))),
    reaction.item ? h('ul', { class: 'ff-list' }, line(reaction.item, true))
      : h('p', { class: 'ff-page-status', role: 'status' }, reaction.error || T('Loading…')));
    if (focus) reactionBox.querySelector('h3')?.focus();
  }

  // ---- the page ----
  function render() {
    if (!root) return;
    const d = st.data;
    const restoreReaction = reactionBox?.contains(document.activeElement);
    const head = h('header', { class: 'ff-top' },
      h('div', {}, h('h2', { class: 'ff-title-main', id: 'friends-heading', tabindex: '-1' }, T('Friends')),
        d?.friends > 0 ? h('p', { class: 'ff-sub' }, d.friends === 1 ? T('What your friend has been up to') : T('What your {0} friends have been up to', d.friends)) : null),
      d?.hasFriends ? h('button', { type: 'button', class: 'chip ff-find', onclick: () => findFriends() }, icon('plus'), T('Add friends')) : null);
    reactionBox = h('section', { class: 'ff-reaction ff-panel', hidden: true });
    drawReaction();
    if (!d) {
      root.replaceChildren(head, reactionBox, st.error ? h('div', { class: 'ff-empty ff-panel' }, h('h3', {}, T('Couldn’t load Friends')), h('p', {}, st.error), h('button', { type: 'button', class: 'chip', onclick: load }, T('Try again')))
        : h('div', { class: 'ff-loading', 'aria-busy': 'true' }, [0, 1, 2, 3].map(() => h('div', { class: 'ff-skel' }))));
    } else if (!d.hasFriends) {
      const asked = waiting(); // requests each way: sending one shows it here, not the same empty page
      root.replaceChildren(head, reactionBox, ...(asked.length ? [h('div', { class: 'friends ff-waiting ff-panel' }, asked)] : []), h('div', { class: 'ff-welcome ff-panel' },
        h('div', { class: 'ff-welcome-art', 'aria-hidden': 'true' }, icon('heart')),
        h('h3', {}, T('Lilin is better with friends')),
        h('p', {}, T('Add your friends to see what they watch and read, what they thought of it, and what they’re on right now. Give their picks a heart, and see who watched the most this week.')),
        h('button', { type: 'button', class: 'chip ff-cta', onclick: (e) => findFriends(e.currentTarget) }, T('Find friends'))));
    } else {
      const filters = h('div', { class: 'segmented ff-filters', role: 'group', 'aria-label': T('Show') }, FILTERS.map(([id, label]) => h('button', {
        type: 'button', 'aria-pressed': String(st.filter === id),
        onclick: (e) => {
          if (st.filter === id) return;
          st.filter = id;
          for (const btn of filters.children) btn.setAttribute('aria-pressed', String(btn === e.currentTarget));
          st.data.items = [];
          if (st.data.next !== undefined) st.data.next = null;
          loadPage();
        } }, T(label))));
      const side = [picksBox(), weekBox()].filter(Boolean);
      nowBox = null;
      feedBox = h('div', { class: 'ff-page', tabindex: '-1' });
      root.replaceChildren(head, reactionBox, drawNow(),
        h('div', { class: `ff-grid${side.length ? '' : ' no-side'}` },
          h('section', { class: 'ff-main' }, h('h3', { class: 'ff-head' }, T('Latest activity')), filters, feedBox),
          side.length ? h('aside', { class: 'ff-side' }, side) : null));
      drawFeed();
    }
    if (restoreReaction) reactionBox.querySelector('h3')?.focus({ preventScroll: true });
  }

  // A request was sent or answered: the first friend brings the feed, until then the waiting list follows along.
  function friendsChanged(friends) {
    if (!st.active || !st.data) return;
    if (st.data.hasFriends !== (friends > 0)) load();
    else if (!st.data.hasFriends) render();
  }

  return { setActive, openReaction, friendsChanged };
}
