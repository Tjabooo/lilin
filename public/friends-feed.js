// The Friends tab: what your friends have been up to (server: src/feed.js, /api/feed), a bit like Letterboxd's
// activity feed. From the top: friends playing or reading something right now, this week's board (you and your
// friends by hours watched and read), friends' picks (what they liked that you haven't seen), then the feed itself,
// by day, with a heart on every line (the friend gets told).
//
// app.js passes its helpers in and calls setActive when the tab shows; this file keeps its own state.
import { T, locale } from './i18n.js';

const FILTERS = [['all', 'All'], ['watch', 'Watching'], ['review', 'Reviews'], ['read', 'Reading']];
const NOW_EVERY = 30000;

export function createFriendsFeed({ h, api, jsonPost, toast, icon, people, root, openTitle, openProfile, openBook, openComic, findFriends, joinRoom }) {
  const st = { data: null, loading: null, error: null, filter: 'all', active: false, timer: 0, weekOpen: false };

  async function load() {
    st.loading ||= api('/api/feed').then((d) => { st.data = d; st.error = null; })
      .catch((e) => { st.error = e.message || T('Couldn’t load your friends’ activity.'); })
      .finally(() => { st.loading = null; });
    await st.loading;
    if (st.active) render();
  }
  async function refreshNow() {
    if (!st.active || !st.data || document.hidden) return;
    try { const r = await api('/api/feed/now'); st.data.now = r.now; drawNow(); } catch { /* next time */ }
  }
  function setActive(on) {
    st.active = on;
    clearInterval(st.timer);
    if (!on) return;
    if (!st.data) render();
    load();
    st.timer = setInterval(refreshNow, NOW_EVERY);
  }

  // ---- little pieces ----
  const ago = (t) => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return T('just now');
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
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
  const faceBtn = (p, size = 36) => h('button', { type: 'button', class: 'ff-face', 'aria-label': T('{0}’s profile', p.name), onclick: (e) => { e.stopPropagation(); openProfile(p, e.currentTarget); } },
    people.face(p, { size }));
  const nameBtn = (p) => h('button', { type: 'button', class: 'ff-name', onclick: (e) => { e.stopPropagation(); openProfile(p, e.currentTarget); } }, p.name);

  function openItem(it, opener) {
    if (it.card) return openTitle(it.card, opener);
    if (it.kind === 'book' || (it.kind === 'book-now')) return openBook(it.bookId ?? it.id);
    if (it.kind === 'comic') return openComic(it.mangaId ?? it.id);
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
    const next = list.length ? h('section', { class: 'ff-now', 'aria-label': T('Right now') },
      h('h3', { class: 'ff-head' }, h('i', { class: 'ff-live', 'aria-hidden': 'true' }), T('Right now')),
      h('div', { class: 'ff-now-row' }, list.map(nowCard))) : h('div', { hidden: true });
    if (nowBox) nowBox.replaceWith(next);
    nowBox = next;
    return next;
  }
  function nowCard(n) {
    const title = n.card?.title || n.title;
    const pic = n.card?.backdrop || n.card?.poster || n.cover || null;
    const room = n.kind === 'watch' ? n.room : null;
    const verb = room ? (room.viewers > 1 ? T('Watching together') : T('In a room')) : n.kind === 'watch' ? (n.paused ? T('Paused') : T('Watching')) : T('Reading');
    const sub = n.kind === 'watch' ? (n.card && n.title !== n.card.title ? n.title.replace(n.card.title, '').trim() : '') : n.part || (n.percent != null ? T('{0}% in', Math.round(n.percent)) : '');
    const pct = n.kind === 'watch' && n.duration ? Math.min(100, Math.max(0, (n.time / n.duration) * 100)) : n.percent ?? null;
    const go = (e) => {
      if (n.card) return openTitle(n.card, e.currentTarget);
      if (n.kind === 'book' && n.id != null) return openBook(n.id);
      if (n.kind === 'comic' && n.id != null) return openComic(n.id);
    };
    return h('article', { class: `ff-now-card${n.paused ? ' is-paused' : ''}` },
      h('button', { type: 'button', class: 'ff-now-pic', onclick: go, 'aria-label': title },
        pic ? h('img', { src: pic, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.currentTarget.remove() }) : null,
        h('span', { class: 'ff-now-fallback', 'aria-hidden': 'true' }, title),
        pct != null ? h('i', { class: 'ff-now-bar', style: `--p:${pct.toFixed(1)}%` }) : null),
      h('div', { class: 'ff-now-who' }, faceBtn(n.who, 30),
        h('div', { class: 'ff-now-text' },
          h('span', { class: 'ff-now-verb' }, `${n.who.name} · ${verb}`),
          h('b', { class: 'ff-now-title' }, title),
          sub ? h('small', {}, sub) : null),
        room ? joinBtn(room, n.who) : null));
  }
  // Join a friend's Watch Together room: the usual invite sheet (preview, then Join), as from a link.
  function joinBtn(room, who) {
    const others = room.viewers > 1 ? T('{0} watching', room.viewers) : T('{0}’s room', who.name);
    if (room.full) return h('span', { class: 'ff-join is-full', title: T('This room is full') }, T('Full'));
    return h('button', { type: 'button', class: 'ff-join', title: others, 'aria-label': T('Join {0}’s room', who.name),
      onclick: () => joinRoom?.(room.token) }, icon('party'), h('span', {}, T('Join')));
  }

  // ---- this week ----
  function weekBox() {
    const rows = st.data?.week || [];
    if (rows.length < 2) return null; // just you: nothing to compare
    const top = Math.max(1, ...rows.map((r) => r.watched + r.read));
    const shown = st.weekOpen ? rows : rows.slice(0, 5);
    const medal = ['🥇', '🥈', '🥉'];
    return h('section', { class: 'ff-week ff-panel', 'aria-label': T('This week') },
      h('h3', { class: 'ff-head' }, T('This week'), h('small', {}, T('hours watched and read, last 7 days'))),
      h('ol', { class: 'ff-week-list' }, shown.map((r, i) => h('li', { class: `ff-week-row${r.me ? ' is-me' : ''}` },
        h('span', { class: 'ff-rank' }, medal[i] || String(i + 1)),
        r.me ? h('span', { class: 'ff-face' }, people.face(r, { size: 30 })) : faceBtn(r, 30),
        h('div', { class: 'ff-week-main' },
          h('div', { class: 'ff-week-line' }, h('b', {}, r.me ? T('You') : r.name), h('span', {}, hours(r.watched + r.read))),
          h('i', { class: 'ff-week-bar', style: `--w:${(((r.watched + r.read) / top) * 100).toFixed(1)}%;--r:${r.watched + r.read ? ((r.read / (r.watched + r.read)) * 100).toFixed(1) : 0}%` }),
          h('small', {}, [r.films ? (r.films === 1 ? T('1 film') : T('{0} films', r.films)) : null, r.episodes ? (r.episodes === 1 ? T('1 episode') : T('{0} episodes', r.episodes)) : null,
            r.read >= 60 ? T('{0} reading', hours(r.read)) : null].filter(Boolean).join(' · ') || T('Nothing yet')))))),
      rows.length > 5 ? h('button', { type: 'button', class: 'ff-more', onclick: () => { st.weekOpen = !st.weekOpen; render(); } }, st.weekOpen ? T('Show less') : T('Show all {0}', rows.length)) : null);
  }

  // ---- friends' picks ----
  function picksBox() {
    const list = st.data?.picks || [];
    if (!list.length) return null;
    return h('section', { class: 'ff-picks', 'aria-label': T('Your friends liked these') },
      h('h3', { class: 'ff-head' }, T('Your friends liked these'), h('small', {}, T('and you haven’t seen them yet'))),
      h('div', { class: 'ff-picks-row' }, list.map((p) => h('div', { class: 'ff-pick' },
        art(p, 'ff-pick-poster'),
        h('div', { class: 'ff-pick-faces' }, p.by.slice(0, 4).map((x) => faceBtn(x, 22)),
          h('small', {}, p.by.length === 1 ? p.by[0].name : T('{0} friends', p.by.length)))))));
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
  function line(it) {
    const title = it.card?.title || it.title || T('Untitled');
    const eps = it.type === 'tv' ? episodes(it.episodes) : '';
    const year = it.card?.year && it.type === 'movie' ? String(it.card.year) : '';
    const heart = h('button', { type: 'button', class: `ff-heart${it.hearts?.mine ? ' is-on' : ''}`, 'aria-pressed': String(Boolean(it.hearts?.mine)),
      'aria-label': it.hearts?.mine ? T('Take your heart back') : T('Give a heart'), title: heartNames(it) || null,
      onclick: (e) => toggleHeart(it, e.currentTarget) }, icon('heart'), h('span', {}, it.hearts?.n ? String(it.hearts.n) : ''));
    let review = null;
    const r = it.review;
    if (r?.text) {
      const body = h('p', { class: `ff-review${r.spoiler ? ' is-spoiler' : ''}` }, r.text);
      if (r.spoiler) body.addEventListener('click', () => body.classList.remove('is-spoiler'), { once: true });
      review = h('div', { class: 'ff-review-box' }, r.spoiler ? h('small', { class: 'ff-spoiler-note' }, T('Spoilers · tap to read')) : null, body);
    }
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
          h('time', { class: 'ff-when', datetime: new Date(it.at).toISOString() }, ago(it.at))),
        review,
        h('div', { class: 'ff-acts' }, heart, it.hearts?.names?.length ? h('small', { class: 'ff-hearts-by' }, heartNames(it)) : null)),
      art(it));
  }
  function heartNames(it) {
    const names = [...(it.hearts?.mine ? [T('you')] : []), ...(it.hearts?.names || [])];
    const more = (it.hearts?.n || 0) - names.length;
    if (!names.length) return '';
    return more > 0 ? T('♥ from {0} and {1} more', names.join(', '), more) : T('♥ from {0}', names.join(' & '));
  }
  async function toggleHeart(it, btn) {
    const on = !it.hearts?.mine;
    it.hearts = { ...(it.hearts || { n: 0, names: [] }), mine: on, n: Math.max(0, (it.hearts?.n || 0) + (on ? 1 : -1)) };
    const fresh = line(it);
    btn.closest('.ff-item')?.replaceWith(fresh);
    if (on) fresh.querySelector('.ff-heart')?.classList.add('is-pop');
    try {
      const r = await api('/api/feed/heart', jsonPost({ owner: it.who.id, item: it.id, on, label: it.card?.title || it.title || '', review: Boolean(it.review) }));
      it.hearts.n = r.n; it.hearts.mine = r.mine;
    } catch (e) {
      toast(e.message);
      it.hearts.mine = !on; it.hearts.n = Math.max(0, it.hearts.n + (on ? -1 : 1));
      fresh.replaceWith(line(it));
    }
  }

  function feedList() {
    const items = (st.data?.items || []).filter(inFilter);
    if (!items.length) {
      return h('div', { class: 'ff-empty ff-panel' }, h('p', {}, st.filter === 'all'
        ? T('Quiet month. When your friends watch, rate or read something, it shows up here.')
        : T('Nothing like that from your friends in the last month.')));
    }
    const out = [];
    let day = null, ul = null;
    for (const it of items) {
      const k = dayKey(it.at);
      if (k !== day) { day = k; ul = h('ul', { class: 'ff-list' }); out.push(h('h4', { class: 'ff-day' }, dayLabel(it.at)), ul); }
      ul.append(line(it));
    }
    return h('div', { class: 'ff-feed' }, out);
  }

  // ---- the page ----
  function render() {
    if (!root) return;
    const d = st.data;
    const head = h('header', { class: 'ff-top' },
      h('div', {}, h('h2', { class: 'ff-title-main', id: 'friends-heading' }, T('Friends')),
        d ? h('p', { class: 'ff-sub' }, d.friends === 1 ? T('What your friend has been up to') : T('What your {0} friends have been up to', d.friends)) : null),
      h('button', { type: 'button', class: 'chip ff-find', onclick: () => findFriends() }, icon('plus'), T('Add friends')));
    if (!d) {
      root.replaceChildren(head, st.error ? h('div', { class: 'ff-empty ff-panel' }, h('p', {}, st.error), h('button', { type: 'button', class: 'chip', onclick: load }, T('Try again')))
        : h('div', { class: 'ff-loading', 'aria-busy': 'true' }, [0, 1, 2, 3].map(() => h('div', { class: 'ff-skel' }))));
      return;
    }
    if (!d.hasFriends) {
      root.replaceChildren(head, h('div', { class: 'ff-welcome ff-panel' },
        h('div', { class: 'ff-welcome-art', 'aria-hidden': 'true' }, icon('heart')),
        h('h3', {}, T('Lilin is better with friends')),
        h('p', {}, T('Add your friends to see what they watch and read, what they thought of it, and what they’re on right now. Give their picks a heart, and see who watched the most this week.')),
        h('button', { type: 'button', class: 'chip ff-cta', onclick: () => findFriends() }, T('Find friends'))));
      return;
    }
    const filters = h('div', { class: 'segmented ff-filters', role: 'group', 'aria-label': T('Show') }, FILTERS.map(([id, label]) => h('button', {
      type: 'button', 'aria-pressed': String(st.filter === id),
      onclick: () => { st.filter = id; render(); } }, T(label))));
    nowBox = null;
    const side = [weekBox(), picksBox()].filter(Boolean);
    root.replaceChildren(head, drawNow(),
      h('div', { class: `ff-grid${side.length ? '' : ' no-side'}` },
        h('div', { class: 'ff-main' }, filters, feedList()),
        side.length ? h('aside', { class: 'ff-side' }, side) : null));
  }

  return { setActive, render, load, invalidate: () => { st.data = null; } };
}
