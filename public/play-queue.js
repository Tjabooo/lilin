// Tonight's queue and Shuffle (rules: queue-model.js; server: src/queue.js, /api/me/queue).
//
// The queue: films and episodes from any title, lined up to play one after another. "Play next" and "Add to queue"
// sit in every episode's and film's ⋯ menu. In the player a queue button (it only shows while something is queued or
// a shuffle runs) opens the list: tap one to play it now, drag the grip to reorder, ✕ or a sideways swipe to remove.
// On Discover the same list is the "Your queue" row (a block of Customize home), with Edit opening it as a sheet.
// When what's playing ends, the first thing in the queue goes before the show's own next episode: the Up next card
// says "From your queue". Something leaves the queue when it starts playing, or is finished anywhere.
// Not in Watch Together rooms: a room plays what the room picked.
//
// Shuffle: a random episode of one show after another, until the player closes or something else is played. The
// picks lean toward episodes not watched lately and away from finales and two-parters. The Up next card says
// "Shuffle · next: S03 E07". A shuffled episode counts as watched, but never moves the show's place back.
//
// app.js passes in its helpers and the player's pieces; this file owns its own DOM and state.
import { T } from './i18n.js';
import { sortable } from './home-layout.js';
import { QUEUE_MAX, queueOp, cleanQueueItem, playingKey, pickShuffle, seasonEnds } from './queue-model.js';

const PRIME_MS = 5 * 60 * 1000; // how long a show's "last watched" answer is good for

export function createPlayQueue(ui) {
  const { h, icon, api, jsonPost, toast, playerEl } = ui;
  let items = [];        // the queue, in play order
  let rev = 0;           // moves with every change to the queue or the shuffle's next pick
  let pending = 0;       // changes still on their way to the server
  let chain = Promise.resolve();
  let shuffle = null;    // { t, showId, key, pool(), last, seasons, played: Set, expect, live, next, nextFor }
  let memo = null;       // the last Up next answer: { session, rev, stamp, value }
  const panels = new Set();
  const episodicKnown = new Map(); // tmdb id → true | false | null (asked)
  const primed = new Map();        // tmdb id → { at, job: Promise<{ last, seasons }> }

  const badge = h('span', { class: 'queue-btn-count', 'aria-hidden': 'true' });
  const btn = h('button', { type: 'button', class: 'pc-btn cc-btn queue-btn', id: 'queue-btn', 'aria-label': T('Your queue'), title: T('Your queue'),
    'aria-haspopup': 'true', 'aria-expanded': 'false', hidden: true }, icon('queue'), badge);
  const tray = h('div', { class: 'cc-menu pq-tray', role: 'group', 'aria-label': T('Your queue'), hidden: true });
  (playerEl.querySelector('#clip-btn') || playerEl.querySelector('#settings-btn'))?.before(btn);
  playerEl.querySelector('#settings-menu')?.after(tray);

  // ---------- the list, kept on the server ----------
  const has = (key) => items.some((i) => i.key === key);
  const nameOf = (item) => [item.title, item.season != null && item.episode != null ? ui.episodeLabel(item) : null].filter(Boolean).join(' · ');
  const subOf = (item) => (item.season != null && item.episode != null ? [ui.episodeLabel(item), item.episodeName].filter(Boolean).join(' · ')
    : [item.type === 'movie' ? T('Film') : null, item.year].filter(Boolean).join(' · '));

  // list: the queue itself changed (false: only the shuffle did).
  function changed(list = true) {
    rev++;
    sync();
    for (const p of panels) { if (p.isConnected) p._draw(); else panels.delete(p); }
    if (list) ui.homeChanged();
    ui.onChange();
  }
  async function load() {
    try { items = (await api('/api/me/queue')).items || []; changed(); } catch { /* the queue stays empty until the next visit */ }
  }
  // One change: here at once, then on the server (in order). The server's list is taken once nothing else is waiting.
  function change(body, { quiet = false } = {}) {
    try { items = queueOp(items, body); } catch (err) {
      if (!quiet) toast(err.status === 409 ? T('Your queue is full. Play or remove something first.') : T('That can’t go in your queue.'));
      return Promise.resolve(false);
    }
    changed();
    pending++;
    const sent = chain.then(() => api('/api/me/queue', jsonPost(body))).then((r) => {
      if (--pending === 0 && Array.isArray(r.items)) { items = r.items; changed(); }
      return true;
    }, async (err) => {
      if (--pending === 0) await load();
      if (!quiet) toast(err.message || T('Couldn’t save that. Try again.'));
      return false;
    });
    chain = sent;
    return sent;
  }
  async function add(item, { next = false } = {}) {
    const clean = cleanQueueItem(item);
    if (!clean) { toast(T('That can’t go in your queue.')); return false; }
    const was = has(clean.key);
    const ok = await change({ op: next ? 'next' : 'add', item });
    if (ok) toast(next ? T('{0} plays next', nameOf(clean)) : was ? T('Already in your queue') : T('Added to your queue'));
    return ok;
  }
  const remove = (key) => change({ op: 'remove', key });

  // "Play next" and "Add to queue" (or "Remove from queue") for a ⋯ menu: rowMenu items [icon, text, run].
  function menuItems(item) {
    const clean = cleanQueueItem(item);
    if (!clean) return [];
    const lead = h('span', { class: 'pq-menu-icon' }), label = h('span', {});
    const paint = () => {
      const inQueue = has(clean.key);
      lead.replaceChildren(icon(inQueue ? 'check' : 'queue'));
      label.textContent = inQueue ? T('Remove from queue') : T('Add to queue');
    };
    paint();
    return [
      [icon('playNext'), T('Play next'), () => add(item, { next: true }).then(paint)],
      [lead, label, () => (has(clean.key) ? remove(clean.key).then((ok) => { if (ok) toast(T('Removed from your queue')); }) : add(item)).then(paint)],
    ];
  }

  // ---------- playing one ----------
  // Picked by hand from the list or the row: it plays now (and leaves the queue as it starts).
  function play(item, opener) {
    closeTray();
    return ui.play(item, opener);
  }

  // ---------- the list as a panel (the player's tray, the sheet) ----------
  function swipeAway(li, main, gone) {
    let start = null;
    main.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') start = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false }; });
    main.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!start.on) {
        if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        start.on = true;
        main.setPointerCapture?.(e.pointerId);
        li.classList.add('swiping');
      }
      li.style.transform = `translateX(${dx}px)`;
      li.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / 260));
    });
    const end = (e) => {
      const s = start;
      start = null;
      if (!s?.on) return;
      li.classList.remove('swiping');
      li._swiped = true; setTimeout(() => { li._swiped = false; }, 400); // the click that ends a swipe plays nothing
      const dx = e.clientX - s.x;
      if (e.type === 'pointerup' && Math.abs(dx) > 96) {
        li.style.transform = `translateX(${dx > 0 ? 110 : -110}%)`; li.style.opacity = '0';
        setTimeout(gone, 140);
      } else { li.style.transform = ''; li.style.opacity = ''; }
    };
    main.addEventListener('pointerup', end);
    main.addEventListener('pointercancel', end);
  }

  function panel(where) {
    const root = h('div', { class: `pq pq-${where}` });
    let drawn = null;
    root._draw = () => {
      const sign = JSON.stringify([items.map((i) => i.key), shuffle?.key || null, shuffle?.next?.key || null]);
      if (sign === drawn) return; // a reorder made right here: the lines are already in place
      drawn = sign;
      const list = h('ol', { class: 'hl-list pq-list' });
      const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
      const order = () => {
        const keys = [...list.children].map((li) => li.dataset.key);
        drawn = JSON.stringify([keys, shuffle?.key || null, shuffle?.next?.key || null]);
        change({ op: 'order', keys });
      };
      const gripFor = sortable(list, { h, onMove: order, scroller: (li) => li.closest('.sheet, .pq-tray'),
        say: (li) => { const keys = [...list.children].map((x) => x.dataset.key); live.textContent = T('{0}: place {1} of {2}', li.dataset.name, keys.indexOf(li.dataset.key) + 1, keys.length); } });
      list.append(...items.map((item) => {
        const name = nameOf(item);
        const li = h('li', { class: 'hl-item pq-item', 'data-key': item.key, 'data-name': name });
        const main = h('button', { type: 'button', class: 'pq-main', 'aria-label': T('Play {0}', name), onclick: (e) => { if (!li._swiped) play(item, e.currentTarget); } },
          h('span', { class: 'pq-art' }, ui.art(item)),
          h('span', { class: 'pq-text' }, h('b', {}, item.title), h('small', {}, subOf(item))));
        swipeAway(li, main, () => remove(item.key));
        li.append(main,
          h('button', { type: 'button', class: 'pq-x', 'aria-label': T('Remove {0} from your queue', name), title: T('Remove'), onclick: () => remove(item.key) }, icon('close')),
          gripFor(li, T('Move {0}: drag, or use the arrow keys', name)));
        return li;
      }));
      const clear = h('button', { type: 'button', class: 'pq-clear', onclick: () => {
        if (clear.dataset.sure) { change({ op: 'clear' }); return; }
        clear.dataset.sure = '1'; clear.textContent = T('Clear all?');
        setTimeout(() => { if (clear.isConnected) { delete clear.dataset.sure; clear.textContent = T('Clear'); } }, 4000);
      } }, T('Clear'));
      root.replaceChildren(...[
        where === 'player' && h('div', { class: 'pq-head' }, h('p', { class: 'pq-kick' }, T('Your queue')),
          items.length > 0 && h('span', { class: 'pq-count' }, T('{0} of {1}', items.length, QUEUE_MAX))),
        shuffle?.live && h('div', { class: 'pq-shuffle' }, icon('shuffle'),
          h('span', { class: 'pq-shuffle-text' }, h('b', {}, T('Shuffling {0}', shuffle.t.title)),
            shuffle.next && h('small', {}, T('Next: {0}', [ui.episodeLabel(shuffle.next), shuffle.next.episodeName].filter(Boolean).join(' · ')))),
          h('button', { type: 'button', class: 'pq-stop', onclick: () => endShuffle() }, T('Stop'))),
        items.length > 0 && list,
        !items.length && h('p', { class: 'pq-empty' }, shuffle?.live && where === 'player' ? T('Nothing queued. Anything you add plays before the next shuffled episode.')
          : T('Your queue is empty. Add films and episodes from their ⋯ menu.')),
        live,
        items.length > 1 && h('div', { class: 'pq-foot' }, clear),
      ].filter(Boolean));
    };
    panels.add(root);
    root._draw();
    return root;
  }

  // The queue as a sheet (Discover's row → Edit).
  function openSheet(opener) {
    ui.sheet([h('div', { class: 'cm pq-sheet' },
      h('p', { class: 'ph-kick cm-kick' }, T('Play queue')),
      h('h2', { id: 'picker-title', class: 'cm-title' }, T('Your queue')),
      h('p', { class: 'muted pq-lead' }, T('These play one after another when what you’re watching ends. Tap one to play it now, drag to reorder.')),
      panel('sheet'))], opener);
  }

  // ---------- the player's button and tray ----------
  const usable = (s) => Boolean(s && !ui.inRoom() && !s.live && ['lib', 'part'].includes(s.kind));
  function sync() {
    const show = usable(ui.current()) && (items.length > 0 || Boolean(shuffle?.live));
    btn.hidden = !show;
    badge.textContent = items.length ? String(items.length) : '';
    btn.classList.toggle('is-shuffle', Boolean(shuffle?.live));
    if (!show) closeTray();
  }
  let trayPanel = null;
  function openTray() {
    ui.closeOthers();
    if (!trayPanel) { trayPanel = panel('player'); tray.replaceChildren(trayPanel); } else { panels.add(trayPanel); trayPanel._draw(); }
    tray.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    ui.showUi();
    tray.querySelector('.pq-main, .pq-stop')?.focus({ preventScroll: true });
  }
  function closeTray() {
    if (tray.hidden) return;
    tray.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }
  btn.addEventListener('click', (e) => { e.stopPropagation(); if (tray.hidden) openTray(); else closeTray(); });
  tray.addEventListener('click', (e) => e.stopPropagation());
  tray.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeTray(); btn.focus(); } });

  // ---------- Discover's row ----------
  function homeRow() {
    if (!items.length) return null;
    const cards = items.map((item) => h('li', { class: 'pq-card' },
      h('button', { type: 'button', class: 'title-card', 'aria-label': T('Play {0}', nameOf(item)), onclick: (e) => play(item, e.currentTarget) },
        ui.art(item, true), h('div', { class: 'name' }, item.title), h('div', { class: 'sub' }, subOf(item) || ' '))));
    const edit = h('button', { type: 'button', class: 'see-all pq-edit', onclick: (e) => openSheet(e.currentTarget) }, T('Edit'));
    return ui.carousel(T('Your queue'), h('ul', { class: 'shelf-items wide-cards', tabindex: '0', 'aria-label': T('Your queue') }, cards), edit, 'home-shelf queue-shelf');
  }

  // ---------- Up next ----------
  // What Up next offers for one queue item or shuffle pick, shaped like a library episode (the card and Next episode
  // work on those), or null when it can't be played right now. flag: 'queueItem' | 'shuffleItem'.
  function asNext(item, flag) {
    const r = ui.resolve(item);
    if (!r || r.gone) return null;
    const art = item.still || item.backdrop || null;
    if (r.file) return { ...r.file, still: r.file.still || art || r.file.backdrop || null, [flag]: item };
    if (r.copy) return { ...r.copy, still: r.copy.still || art || r.copy.backdrop || null, fromServer: true, [flag]: item };
    if (!r.fetch && !r.coming) return null;
    return { id: `queue:${item.key}`, needsFetch: true, target: r.x, fetch: r.fetch, title: item.title, season: item.season ?? null, episode: item.episode ?? null,
      episodeName: item.episodeName || null, still: art, show: null, [flag]: item };
  }
  const sessionKey = (s) => playingKey(ui.about(s), s.mediaKey || null);
  const showKeyOf = (s) => { const k = ui.about(s)?.titleKey; return /^tv:\d+$/.test(String(k || '')) ? k : s.show ? `show:${s.show}` : null; };
  const tagOf = (s) => (s.season != null && s.episode != null ? `${s.season}:${s.episode}` : null);

  // What plays after this session: the queue's first playable item, else (while shuffling) the shuffle's pick, else
  // own() — the show's own next episode. Asked many times a second by the Up next card, so the answer is kept until
  // the queue, the shuffle or the library changes.
  let wasRoom = false;
  function upNext(session, own) {
    if (ui.inRoom() !== wasRoom) { wasRoom = ui.inRoom(); sync(); } // a room started or ended: the button follows
    if (!usable(session)) return own();
    const stamp = ui.stamp();
    if (!(memo && memo.session === session && memo.rev === rev && memo.stamp.every((x, i) => x === stamp[i]))) {
      let value = null;
      const playing = sessionKey(session);
      for (const item of items) {
        if (item.key === playing) continue;
        value = asNext(item, 'queueItem');
        if (value) break;
      }
      if (!value && session.shuffled && shuffle?.live && shuffle.next && shuffle.nextFor === tagOf(session)) value = asNext(shuffle.next, 'shuffleItem');
      memo = { session, rev, stamp, value };
    }
    if (memo.value) return memo.value;
    return session.shuffled && shuffle?.live ? null : own(); // a shuffle never falls back to "the next one in order"
  }
  // The card's small label, its title line and its button, for a queue item or a shuffle pick (else Lilin's own).
  function upNextLabel(el, next) {
    if (!el) return;
    const text = next?.queueItem ? T('From your queue') : next?.shuffleItem ? T('Shuffle · next: {0}', ui.episodeLabel(next)) : T('Up next');
    const node = el.firstChild?.nodeType === 3 ? el.firstChild : el.insertBefore(document.createTextNode(''), el.firstChild);
    if (node.nodeValue.trim() !== text) node.nodeValue = text;
  }
  function upNextTitle(next) {
    if (next?.queueItem) return [next.queueItem.title, next.season != null && next.episode != null ? ui.episodeLabel(next) : null, next.episodeName].filter(Boolean).join(' · ');
    if (next?.shuffleItem) return next.episodeName || next.shuffleItem.title;
    return null;
  }
  const nextButton = (next, left) => (next?.queueItem ? (left ? T('Plays in {0}', left) : T('Play now')) : null);

  // A video took over the player (app.js loadPlayerMedia). Something from the queue leaves it; an episode of the
  // show being shuffled counts as shuffled; anything else ends the shuffle.
  function playing(session, { room = false } = {}) {
    closeTray();
    if (!session || room || !usable(session)) { if (shuffle) endShuffle({ quiet: true }); sync(); return; }
    if (shuffle) {
      const key = sessionKey(session);
      const same = showKeyOf(session) === shuffle.key && tagOf(session) != null && (shuffle.live || key === shuffle.expect);
      if (same) {
        shuffle.live = true;
        session.shuffled = true;
        shuffle.played.add(tagOf(session));
        if (shuffle.nextFor !== tagOf(session)) pickNext(shuffle, session);
      } else endShuffle({ quiet: true });
    }
    const key = sessionKey(session);
    if (key && has(key)) change({ op: 'played', key }, { quiet: true });
    sync();
  }
  // The player closed: a shuffle lasts one sitting.
  function playerClosed() { closeTray(); if (shuffle) endShuffle({ quiet: true }); sync(); }

  // ---------- Shuffle ----------
  // Does this show get the Shuffle button (its page says so, from TMDB)? Asked once per show; the page redraws when
  // the answer is yes. Opening the page also gets "last watched" ready, so pressing Shuffle starts at once.
  function episodic(t) {
    if (t?.id == null) return false;
    if (!episodicKnown.has(t.id)) {
      episodicKnown.set(t.id, null);
      ui.pageInfo('tv', t.id).then((page) => {
        episodicKnown.set(t.id, Boolean(page?.episodic));
        if (page?.episodic) { prime(t); ui.titleChanged(); }
      }, () => { episodicKnown.delete(t.id); });
    }
    return episodicKnown.get(t.id) === true;
  }
  function prime(t, maxAge = PRIME_MS) {
    if (t?.id == null) return Promise.resolve({ last: {}, seasons: null });
    const had = primed.get(t.id);
    if (had && Date.now() - had.at < maxAge) return had.job;
    const job = Promise.all([
      api(`/api/me/shuffle?key=tv:${t.id}`).then((r) => r.last || {}, () => ({})),
      ui.showSeasons(t.id).catch(() => null),
    ]).then(([last, seasons]) => ({ last, seasons }));
    primed.set(t.id, { at: Date.now(), job });
    return job;
  }
  const itemOf = (sh, ep) => (sh.t.id != null
    ? cleanQueueItem({ type: 'tv', id: sh.t.id, title: sh.t.title, season: ep.season, episode: ep.episode, episodeName: ep.name, still: ep.still, backdrop: sh.t.backdrop, poster: sh.t.poster })
    : cleanQueueItem({ type: 'file', mediaKey: ep.mediaKey, title: sh.t.title, season: ep.season, episode: ep.episode, episodeName: ep.name }));
  // Every aired episode TMDB knows, for a show with nothing here to shuffle (each pick is then fetched like any Play).
  const remotePool = (sh) => (sh.seasons || []).filter((s) => s.number > 0 && !s.upcoming && Number.isInteger(s.episodes) && s.episodes > 0)
    .flatMap((s) => Array.from({ length: s.episodes }, (_, i) => ({ season: s.number, episode: (s.first || 1) + i })));
  async function pickFor(sh, playingTag) {
    let pool = sh.pool();
    const remote = pool.length < 2 && sh.t.id != null && ui.canGet();
    if (remote) pool = remotePool(sh);
    const today = new Date().toISOString().slice(0, 10);
    for (let tries = 0; tries < 6 && pool.length; tries++) {
      const ep = pickShuffle(pool, { last: sh.last, seen: sh.seen(), ...seasonEnds(pool, sh.seasons), skip: new Set([...sh.played, ...(playingTag ? [playingTag] : [])]),
        playing: playingTag, now: Date.now() });
      if (!ep || `${ep.season}:${ep.episode}` === playingTag) return null;
      if (!remote) return itemOf(sh, ep);
      // Not here: it has to have aired, and TMDB's season data gives the card its name and picture.
      const info = (await ui.seasonEpisodes(sh.t.id, ep.season).catch(() => null))?.find((e) => e.number === ep.episode);
      if (info?.airDate && info.airDate <= today) return itemOf(sh, { ...ep, name: info.name, still: info.still });
      pool = pool.filter((e) => e !== ep);
    }
    return null;
  }
  // The pick for after the episode that just started, made ahead so the Up next card has it.
  async function pickNext(sh, session) {
    const tag = tagOf(session);
    sh.nextFor = tag; sh.next = null;
    const item = await pickFor(sh, tag).catch(() => null);
    if (shuffle !== sh || sh.nextFor !== tag) return;
    sh.next = item;
    changed(false);
  }
  // Shuffle pressed on a show's page. ref: { t, showId, pool: () => [{ season, episode, episodeEnd, name, still, mediaKey }] }.
  async function startShuffle(ref, opener) {
    if (ui.inRoom()) return;
    const t = ref.t;
    const key = t.id != null ? `tv:${t.id}` : ref.showId ? `show:${ref.showId}` : null;
    if (!key) return;
    const sh = { t, showId: ref.showId || null, key, pool: ref.pool, last: {}, seasons: null, seen: () => ui.seenOf(key), played: new Set(), expect: null, live: false, next: null, nextFor: null };
    // Fresh "last watched" if it comes within a moment (the tap that started this should still count as the tap that
    // starts the video), else what opening the page already fetched.
    const soon = (job, ms) => Promise.race([job, new Promise((r) => setTimeout(() => r(null), ms))]);
    const older = primed.get(t.id)?.job;
    const facts = await soon(prime(t, 15000), 1200) || (older ? await soon(older, 50) : null);
    if (facts) { sh.last = facts.last; sh.seasons = facts.seasons; }
    const item = await pickFor(sh, null).catch(() => null);
    if (!item) { toast(T('Nothing to shuffle here yet.')); return; }
    if (shuffle) endShuffle({ quiet: true });
    shuffle = sh;
    sh.expect = item.key;
    rev++;
    const ok = await ui.play(item, opener);
    if (ok === false && shuffle === sh && !sh.live) endShuffle({ quiet: true });
  }
  function endShuffle({ quiet = false } = {}) {
    if (!shuffle) return;
    const was = shuffle;
    shuffle = null; // the episode playing stays a shuffled one (it was reached that way); what follows is the show's own order
    if (!quiet && was.live) toast(T('Shuffle is off'));
    changed(false);
  }

  return { load, add, remove, has, menuItems, homeRow, openSheet, upNext, upNextLabel, upNextTitle, nextButton, playing, playerClosed,
    episodic, shuffle: startShuffle, shuffling: () => Boolean(shuffle?.live), endShuffle,
    closeTray, trayOpen: () => !tray.hidden, sync, items: () => items };
}
