// Watching with a friend (src/pacts.js, src/pacts-api.js on the server): watch-along pacts.
//
// Two friends agree to watch a show together and that no one goes ahead. This file draws everything about it:
//   · the show page's strip: an ask to answer, the two faces on one progress track once it's going, the notes a
//     partner left ("went ahead", "watching now"), and the quiet "also on this episode" line for other friends;
//   · "Watch with a friend…" in the show page's ⋯ menu, and the sheet where you pick who;
//   · the gate: Play asks first before it takes you past your partner (Watch together now / Watch anyway / Not now);
//   · Discover's "Watching with friends" row, and the cards under Waiting for you on the You tab.
//
// app.js passes in its helpers and calls a few hooks (search for "together" there); the rules that decide things
// are pure functions at the top, shared with tests/together.test.mjs. The gate runs here, in the browser, from the
// pacts the server last sent: gateFor is the same rule as src/pacts.js.
import { T } from './i18n.js';
import { namesText } from './social.js';

const pad2 = (n) => String(n).padStart(2, '0');
const SYNC_KEEP_MS = 60000; // the "also on this episode" answer is asked for once a minute per show at most

// ---------- pure ----------
// Episodes in show order; nothing seen yet (null) comes first.
export const cmpEpisode = (a, b) => ((a?.season ?? 0) - (b?.season ?? 0)) || ((a?.episode ?? 0) - (b?.episode ?? 0));

// Would starting `target` take this person past their partner? (src/pacts.js gateFor: same rule, same tests.)
export function gateFor(target, mine, theirs, { ack = null, pace = 'together' } = {}) {
  if (!target || !(target.season > 0) || !Number.isInteger(target.episode)) return false;
  if (cmpEpisode(target, theirs) <= 0) return false;
  if (ack && cmpEpisode(target, ack) <= 0) return false;
  if (pace === 'turns' && cmpEpisode(mine, theirs) <= 0) return false;
  return true;
}

// The pacts a Play of target ({ tmdbId, season, episode }) has to ask about first.
export function gatePacts(pacts, target, pace = 'together') {
  if (!target || target.tmdbId == null) return [];
  return (pacts || []).filter((p) => p.status === 'active' && p.tmdbId === Number(target.tmdbId)
    && gateFor(target, p.me, p.them, { ack: p.ack, pace }));
}

export const epLabel = (ep) => T('S{0} E{1}', pad2(ep.season), pad2(ep.episode));

// The one line that says where a pact stands, for the person looking at it.
export function pactLine(p) {
  if (p.state === 'ahead') return T('Waiting for {0}', p.partner.name);
  if (p.state === 'behind') return p.next ? T('Your turn: {0}', epLabel(p.next)) : T('Your turn');
  if (p.state === 'done') return T('You’re both caught up');
  return p.next ? T('Next for you both: {0}', epLabel(p.next)) : T('You’re level');
}

// A card in Discover's row: the two lines under the poster.
export function cardLines(c) {
  const name = c.person.name;
  if (c.kind === 'ask') return [T('{0} wants to watch it with you', name), ''];
  if (c.kind === 'friend') return [c.theirNext ? T('{0} is on {1}', name, epLabel(c.theirNext)) : T('{0} is watching it too', name),
    c.next ? T('You’re on {0}', epLabel(c.next)) : T('You’re caught up')];
  if (c.state === 'ahead') return [T('Waiting for {0}', name), c.theirNext ? T('{0} is on {1}', name, epLabel(c.theirNext)) : ''];
  return [pactLine({ ...c, partner: c.person }), T('with {0}', name)];
}

// Where the two faces sit on the track, in percent, and how far both have got.
export function trackMarks(track) {
  if (!track?.total) return null;
  const pct = (n) => Math.max(0, Math.min(100, Math.round((n / track.total) * 1000) / 10));
  const me = pct(track.me), them = pct(track.them);
  return { me, them, both: Math.min(me, them), lead: Math.abs(me - them) };
}

// What's waiting for an answer or a look: asks from friends, and the notes partners left.
export const waitingCount = (view) => (view.pacts || []).filter((p) => p.status === 'pending' && !p.asked).length + (view.notes || []).length;

// ---------- the page ----------
export function createTogether(ui) {
  const { h, icon, api, jsonPost, toast, people } = ui;
  const view = { loaded: false, loading: null, pace: 'together', pacts: [], notes: [] };
  const syncs = new Map(); // tmdbId → { at, value, promise }: a friend on the same episode
  const me = () => ui.me();
  const allowed = () => Boolean(me()?.email && !me().restricted);

  function apply(data) {
    view.loaded = true;
    view.pace = data.pace || 'together';
    view.pacts = data.pacts || [];
    view.notes = data.notes || [];
    redraw();
    return data;
  }
  function redraw() {
    for (const el of document.querySelectorAll('.tg-strip')) el._draw?.();
    ui.changed?.();
  }
  function load() {
    if (!allowed()) { view.loaded = true; return Promise.resolve(); }
    view.loading ||= api('/api/pacts').then(apply).catch(() => { view.loaded = true; }).finally(() => { view.loading = null; });
    return view.loading;
  }
  // A live update: a partner answered, finished an episode, left a note.
  function onLive() {
    syncs.clear();
    load().then(() => { for (const el of document.querySelectorAll('.tg-home')) el._refresh?.(); });
  }
  const post = (path, body = {}) => api(path, jsonPost(body)).then(apply);
  async function act(path, body, btns = []) {
    for (const b of btns) b.disabled = true;
    try { await post(path, body); return true; } catch (err) { toast(err.message); return false; } finally { for (const b of btns) if (b.isConnected) b.disabled = false; }
  }
  const markSeen = (ids) => { view.notes = view.notes.filter((n) => !ids.includes(n.id)); redraw(); api('/api/pacts/seen', jsonPost({ ids })).then(apply).catch(() => {}); };

  // ---------- small pieces ----------
  const chip = (text, run, cls = '') => { const b = h('button', { type: 'button', class: `chip ${cls}`.trim(), onclick: () => run(b) }, text); return b; };
  // One line of the strip: a face, what it says, a quieter line under it, and what you can do about it.
  const line = (person, title, sub, actions, cls = '') => h('div', { class: `tg-row ${cls}`.trim() },
    people.faceButton(person, { size: 36 }),
    h('div', { class: 'tg-text' }, h('p', { class: 'tg-title' }, typeof title === 'string' ? people.linkIn(title, person) : title), sub && h('p', { class: 'tg-sub' }, sub)),
    h('div', { class: 'tg-actions' }, actions));
  const where = (ep) => (ep ? epLabel(ep) : T('not started'));
  // Watch together: plays the episode in a Watch Together room and asks the friend in. A quiet chip: the page's
  // one gold button stays Play.
  const roomChip = (file, friendIds, key) => h('button', { type: 'button', class: 'chip', onclick: () => ui.watchTogether(file, friendIds, key) },
    icon('party'), h('span', {}, T('Watch together')));

  function noteWords(n, { named = false } = {}) {
    const name = n.from.name, ep = n.season != null && n.episode != null ? epLabel(n) : '';
    if (n.kind === 'room') return ep ? T('{0} is watching {1} now', name, ep) : T('{0} is watching now', name);
    if (n.kind === 'ahead') return T('{0} went ahead to {1}', name, ep);
    if (n.kind === 'ended') return named ? T('{0} stopped watching {1} with you', name, n.title) : T('{0} stopped watching this with you', name);
    return named ? T('You and {0} finished {1} together', name, n.title) : T('You and {0} finished this together', name);
  }
  function noteActions(n) {
    if (n.kind !== 'room') return [chip(T('OK'), () => markSeen([n.id]))];
    return [chip(T('Join'), () => { markSeen([n.id]); ui.joinRoom(n.room); }, 'friend-yes'),
      h('button', { type: 'button', class: 'friend-x', 'aria-label': T('Not now'), title: T('Not now'), onclick: () => markSeen([n.id]) }, icon('close'))];
  }
  function askActions(p) {
    if (p.asked) return [chip(T('Take back'), (b) => act(`/api/pacts/${p.id}/end`, {}, [b]))];
    const yes = chip(T('Accept'), () => act(`/api/pacts/${p.id}/accept`, {}, [yes, no]), 'friend-yes');
    const no = chip(T('Not now'), () => act(`/api/pacts/${p.id}/end`, {}, [yes, no]));
    return [yes, no];
  }

  // The progress track: what both have seen in one colour, the stretch one of them is ahead in theirs, a face each.
  function track(p) {
    const m = trackMarks(p.track);
    if (!m) return null;
    return h('div', { class: `tg-track is-${p.state}`, role: 'img', style: `--me:${m.me}%;--them:${m.them}%;--both:${m.both}%;--lead:${m.lead}%`,
      'aria-label': T('You have seen {0} of {1} episodes, {2} has seen {3}', p.track.me, p.track.total, p.partner.name, p.track.them) },
    h('i', { class: 'tg-line' }), h('i', { class: 'tg-both' }), h('i', { class: 'tg-lead' }),
    h('span', { class: 'tg-mark is-them' }, people.face(p.partner, { size: 22 })),
    h('span', { class: 'tg-mark is-me' }, people.face(me(), { size: 22 })));
  }

  // A pact that's going on: who, the track, where each is, whose turn it is.
  function pactBlock(p, nextTarget) {
    const name = p.partner.name;
    const end = h('button', { type: 'button', class: 'friend-link tg-end', onclick: () => {
      if (confirm(T('Stop watching this with {0}? Play won’t ask you to wait any more.', name))) act(`/api/pacts/${p.id}/end`, {}, [end]);
    } }, T('End'));
    const x = p.state === 'level' ? nextTarget?.() : null;
    const together = x?.file && p.next && x.season === p.next.season && x.episode === p.next.episode
      && roomChip(x.file, [p.partner.id], p.key);
    const marks = track(p);
    return h('div', { class: `tg-pact is-${p.state}` },
      // the faces sit on the track; without one (TMDB didn't answer) they sit beside the name
      h('div', { class: 'tg-head' }, !marks && people.faces([me(), p.partner], { size: 26 }), h('strong', { class: 'tg-with' }, people.linkIn(T('Watching with {0}', name), p.partner)), end),
      marks,
      h('p', { class: 'tg-where' }, T('You: {0} · {1}: {2}', where(p.me), name, where(p.them))),
      h('div', { class: 'tg-status' }, h('span', { class: 'tg-state' }, pactLine(p)), together));
  }

  // "ebi is also on S01 E06: watch it together?" for a friend you have no pact with on this show.
  function syncLine(s, nextTarget) {
    const x = nextTarget?.();
    if (!x?.file || x.season !== s.season || x.episode !== s.episode) return null; // only when it can start right now
    return line(s.person, T('{0} is also on {1}: watch it together?', s.person.name, epLabel(s)), null,
      [roomChip(x.file, [s.person.id], s.key)], 'is-sync');
  }
  function syncFor(tmdbId) {
    const hit = syncs.get(tmdbId);
    if (hit && Date.now() - hit.at < SYNC_KEEP_MS) return hit.promise;
    const entry = { at: Date.now(), value: null, promise: null };
    entry.promise = api(`/api/pacts/sync?show=${tmdbId}`).then((r) => { entry.value = r.sync || null; }).catch(() => {});
    syncs.set(tmdbId, entry);
    if (syncs.size > 40) syncs.delete(syncs.keys().next().value);
    return entry.promise;
  }

  // The show page's strip. t: the TMDB title; nextTarget(): { file, season, episode } of this person's next episode
  // when it's in their library (what Watch together starts), else null.
  function section(t, nextTarget) {
    if (!allowed() || t?.type !== 'tv' || t.id == null) return null;
    const id = Number(t.id), key = `tv:${id}`;
    const box = h('section', { class: 'tg-strip', 'aria-label': T('Watching with friends'), tabindex: '-1', hidden: true });
    box._draw = () => {
      const focused = box.contains(document.activeElement); // an answer redraws the strip: the keyboard stays in it
      const rows = [];
      for (const n of view.notes.filter((x) => x.key === key)) rows.push(line(n.from, noteWords(n), null, noteActions(n), `is-note is-${n.kind}`));
      const mine = view.pacts.filter((p) => p.key === key);
      for (const p of mine) {
        if (p.status === 'active') rows.push(pactBlock(p, nextTarget));
        else rows.push(line(p.partner, p.asked ? T('You asked {0} to watch this with you', p.partner.name) : T('{0} wants to watch this with you', p.partner.name),
          p.asked ? T('Waiting for an answer') : T('No one goes ahead: Play asks first before either of you does.'), askActions(p), 'is-ask'));
      }
      const s = syncs.get(id)?.value;
      if (s && !mine.some((p) => p.partner.id === s.person.id)) rows.push(syncLine(s, nextTarget));
      const shown = rows.filter(Boolean);
      box.replaceChildren(...shown);
      box.hidden = !shown.length;
      if (focused && shown.length) (box.querySelector('button:not(:disabled)') || box).focus({ preventScroll: true });
    };
    box._draw();
    if (!view.loaded) load();
    syncFor(id).then(() => { if (box.isConnected) box._draw(); });
    return box;
  }

  // ---------- "Watch with a friend…" ----------
  // The ⋯ menu item on a show's page (app.js rowMenu: [icon, text, run]).
  function menuItem(t) {
    if (!allowed() || t?.type !== 'tv' || t.id == null) return null;
    return [icon('friends'), T('Watch with a friend…'), (opener) => openPicker(t, opener)];
  }
  async function openPicker(t, opener) {
    const id = Number(t.id), key = `tv:${id}`;
    const list = h('ul', { class: 'friend-list tg-pick-list' });
    const status = h('p', { class: 'muted tg-pick-status', role: 'status' });
    const draw = () => {
      const friends = ui.friends();
      if (!friends.length) {
        list.replaceChildren();
        status.replaceChildren(T('Add a friend first: you can only ask friends.'), ' ',
          h('button', { type: 'button', class: 'friend-link', onclick: () => ui.addFriend(opener) }, T('Add a friend')));
        return;
      }
      status.textContent = '';
      list.replaceChildren(...friends.map((f) => {
        const p = view.pacts.find((x) => x.key === key && x.partner.id === f.id);
        const ask = () => chip(T('Ask'), async (b) => {
          b.disabled = true;
          try { await post('/api/pacts', { tmdbId: id, friendId: f.id, title: t.title }); } catch (err) { status.textContent = err.message; }
          draw();
        });
        const state = !p ? ask()
          : p.status === 'active' ? h('span', { class: 'friend-state' }, icon('check'), T('Watching together'))
            : p.asked ? h('span', { class: 'friend-state' }, T('Asked'))
              : chip(T('Accept'), async (b) => { await act(`/api/pacts/${p.id}/accept`, {}, [b]); draw(); }, 'friend-yes');
        return h('li', { class: 'friend' }, people.face(f, { size: 40 }), h('div', { class: 'friend-text' }, h('div', { class: 'friend-name' }, f.name)),
          h('div', { class: 'friend-actions' }, state));
      }));
    };
    ui.sheet.open([h('div', { class: 'tg-pick' },
      h('p', { class: 'ph-kick cm-kick' }, T('Watch with a friend')),
      h('h2', { id: 'picker-title', class: 'cm-title' }, t.title),
      h('p', { class: 'muted tg-pick-lead' }, T('Pick who. Once they say yes, you both see how far the other has got, and Play asks first before either of you goes ahead.')),
      list, status)], opener);
    draw();
    await Promise.allSettled([ui.loadFriends(), view.loaded ? null : load()]);
    if (list.isConnected) draw();
  }

  // ---------- the gate ----------
  // Would Play of this episode ask first? From what's loaded: Play never waits for this.
  const gated = (target) => allowed() && view.loaded && gatePacts(view.pacts, target, view.pace).length > 0;

  let gateOpen = false;
  // Asks before Play takes this person past a partner. target: { tmdbId, season, episode }; room: can a Watch
  // Together room be started on it right now? Resolves to false (not now) or { room, key }: play it; room is the
  // list of partners to ask into a room (Watch together now), or null (Watch anyway).
  function gate(target, { room = false } = {}) {
    const waiting = gated(target) ? gatePacts(view.pacts, target, view.pace) : [];
    const key = `tv:${target?.tmdbId}`;
    if (!waiting.length) return Promise.resolve({ room: null, key });
    if (gateOpen) return Promise.resolve(false);
    gateOpen = true;
    const names = namesText(waiting.map((p) => p.partner.name));
    const ep = epLabel(target);
    return new Promise((resolve) => {
      const opener = document.activeElement;
      const finish = (choice) => {
        window.removeEventListener('keydown', keys, true);
        window.removeEventListener('popstate', gone);
        back.remove();
        gateOpen = false;
        if (opener?.isConnected) opener.focus?.({ preventScroll: true });
        if (choice === 'anyway') {
          // the partner gets a quiet note; this page stops asking about this episode straight away
          for (const p of waiting) { p.ack = { season: target.season, episode: target.episode }; api(`/api/pacts/${p.id}/ahead`, jsonPost(p.ack)).then(apply).catch(() => {}); }
          return resolve({ room: null, key });
        }
        resolve(choice === 'room' ? { room: waiting.map((p) => p.partner.id), key } : false);
      };
      const gone = () => finish(null);
      const together = room && h('button', { type: 'button', class: 'play-btn stroke-icon tg-gate-room', onclick: () => finish('room') }, icon('party'), h('span', {}, T('Watch together now')));
      const anyway = h('button', { type: 'button', class: 'chip', onclick: () => finish('anyway') }, T('Watch anyway'));
      const notNow = h('button', { type: 'button', class: 'chip', onclick: () => finish(null) }, T('Not now'));
      const box = h('div', { class: 'tg-gate', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'tg-gate-title', 'aria-describedby': 'tg-gate-sub' },
        people.faces(waiting.map((p) => p.partner), { size: 44, max: 3 }),
        h('h2', { id: 'tg-gate-title' }, waiting.length === 1 ? T('{0} hasn’t seen {1} yet', names, ep) : T('{0} haven’t seen {1} yet', names, ep)),
        h('p', { id: 'tg-gate-sub', class: 'tg-gate-sub' }, T('You said you’d wait.')),
        h('div', { class: 'tg-gate-actions' }, together, h('div', { class: 'tg-gate-more' }, anyway, notNow)),
        h('p', { class: 'tg-gate-hint' }, room ? T('Watch together now opens a room and asks {0} in. Watch anyway leaves a quiet note.', names)
          : T('Watch anyway leaves {0} a quiet note.', names)));
      const back = h('div', { class: 'tg-gate-back' }, box);
      // Nothing under the dialog reacts: not the player's tap-to-pause, not its keys.
      for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) {
        back.addEventListener(type, (e) => { e.stopPropagation(); if (type === 'click' && e.target === back) finish(null); });
      }
      const keys = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); finish(null); return; }
        if (e.key !== 'Tab') return;
        const btns = [...box.querySelectorAll('button')];
        const at = btns.indexOf(document.activeElement);
        e.preventDefault();
        btns[(at + (e.shiftKey ? -1 : 1) + btns.length) % btns.length].focus();
      };
      window.addEventListener('keydown', keys, true);
      window.addEventListener('popstate', gone); // Back closed what's under it: the question goes too
      ui.gateHost().append(back);
      (together || notNow).focus({ preventScroll: true });
    });
  }

  // "Watch together now" was the answer and the episode is playing in a room: ask the partners in.
  async function invite(token, clientId, friendIds, key) {
    for (const friendId of friendIds) {
      try {
        const r = await api('/api/pacts/room', jsonPost({ token, clientId, friendId, key }));
        const name = ui.friends().find((f) => f.id === friendId)?.name || view.pacts.find((p) => p.partner.id === friendId)?.partner.name;
        if (r.invited && name) toast(T('Asked {0} to join', name));
      } catch (err) { toast(err.message); }
    }
  }

  // ---------- Discover: Watching with friends ----------
  // Resolves to the row's slot (empty while there's nothing to show, so a live update can fill it), or null for
  // people without friends features. type: Discover's tab.
  async function homeRow(signal, type) {
    if (!allowed() || type === 'movie') return null;
    const slot = h('div', { class: 'tg-home' });
    const fill = async () => {
      let cards = [];
      try { cards = (await api(`/api/pacts/home?type=${encodeURIComponent(type || 'all')}`, { signal })).cards || []; } catch { cards = []; }
      if (signal?.aborted) return;
      const items = cards.map((c) => {
        const li = ui.titleCard(c.t);
        li.classList.add('tg-card', `is-${c.kind}`);
        const [first, second] = cardLines(c);
        li.querySelector('.sub')?.replaceChildren(h('span', { class: 'tg-card-line' }, first), second && h('span', { class: 'tg-card-who' }, second));
        li.querySelector('.poster')?.append(h('span', { class: 'tg-card-faces' }, people.faces(c.kind === 'pact' ? [me(), c.person] : [c.person], { size: 24 })),
          c.kind === 'ask' && h('span', { class: 'new-badge' }, T('Asks you')));
        return li;
      });
      const title = T('Watching with friends');
      slot.replaceChildren(...(items.length ? [ui.carousel(title, h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': title }, items), null, 'home-shelf')] : []));
    };
    slot._refresh = () => { if (slot.isConnected) fill(); };
    await fill();
    return slot;
  }

  // ---------- You: Waiting for you ----------
  const card = (person, title, meta, actions, open) => h('li', { class: 'friend' },
    h('button', { type: 'button', class: 'friend-open', onclick: open },
      people.face(person, { size: 40 }), h('div', { class: 'friend-text' }, h('div', { class: 'friend-name' }, title), meta && h('div', { class: 'friend-meta' }, meta))),
    h('div', { class: 'friend-actions' }, actions));
  function forYou(limit = 3) {
    if (!allowed()) return [];
    const openShow = (x) => (e) => ui.openDetails(x.t || { type: 'tv', id: x.tmdbId, title: x.title }, e.currentTarget);
    const asks = view.pacts.filter((p) => p.status === 'pending' && !p.asked)
      .map((p) => card(p.partner, p.partner.name, T('Wants to watch {0} with you', p.title), askActions(p), openShow(p)));
    const notes = view.notes.map((n) => card(n.from, noteWords(n, { named: true }), n.kind === 'room' || n.kind === 'ahead' ? n.title : null, noteActions(n), openShow(n)));
    return [...asks, ...notes].slice(0, limit);
  }

  // A notification (or its link) opened Lilin as ?pact=<id>: the show's page, where the ask or the track is.
  async function openPact(id) {
    await load();
    const p = view.pacts.find((x) => x.id === Number(id));
    const n = p ? null : view.notes.find((x) => x.pactId === Number(id));
    if (p) ui.openDetails(p.t || { type: 'tv', id: p.tmdbId, title: p.title });
    else if (n) ui.openDetails({ type: 'tv', id: n.tmdbId, title: n.title });
  }
  function fromUrl() {
    const url = new URL(location.href);
    const id = url.searchParams.get('pact');
    if (!id) return false;
    url.searchParams.delete('pact');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    if (/^\d{1,12}$/.test(id)) openPact(id);
    return true;
  }

  return { load, onLive, section, menuItem, gate, gated, invite, homeRow, forYou, openPact, fromUrl, count: () => (allowed() ? waitingCount(view) : 0), loaded: () => view.loaded };
}
