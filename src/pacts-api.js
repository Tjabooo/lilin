// The HTTP side of watch-along pacts (pacts.js): /api/pacts…, the notifications, and the two hooks server.js
// calls (someone finished an episode; the timer that sends the morning's "is waiting for you").
//
//   GET  /api/pacts                 { can, pace, pacts, notes }: yours, with how you stand and the notes waiting
//   POST /api/pacts                 { tmdbId, friendId, title? } → ask a friend (a push + an in-app ask)
//   POST /api/pacts/<id>/accept     say yes
//   POST /api/pacts/<id>/end        not now / take it back / end it
//   POST /api/pacts/<id>/ahead      { season, episode }: "Watch anyway" (a quiet note for the partner, no push)
//   POST /api/pacts/room            { token, clientId, friendId, key }: ask a friend into your Watch Together room
//   POST /api/pacts/seen            { ids }: notes read
//   GET  /api/pacts/home?type=      Discover's "Watching with friends" row: up to 8 cards
//   GET  /api/pacts/sync?show=<id>  a friend who's on the same episode of this show as you, or null
//
// server.js hands in what this needs from it, so nothing here reaches into the server:
//   sendJson, readJson, notify(userIds, kind, message), publish(topic, { audience, userId })
//   showMap(tmdbId) → pacts.showMapFrom(...) plus { tab } ('anime' | 'drama' | null), or null without TMDB
//   card(key) → a TMDB title card ({ id, type, title, year, poster, backdrop, overview }) or null
//   rooms (the WatchRooms), roomInvited (its Map of room|person → when they were last invited),
//   record(req, action, detail): Activity's line for a room invite, as the room's own Invite writes it
import * as pacts from './pacts.js';
import { userById } from './accounts.js';
import { areFriends } from './friends.js';

export const HOME_CARDS = 8;
const MAP_WAIT_MS = 4000; // TMDB slow or down: the answer goes out without the track
const SETTLE_EVERY_MS = 12 * 3600000;
const pad2 = (n) => String(n).padStart(2, '0');
export const episodeLabel = (ep) => `S${pad2(ep.season)} E${pad2(ep.episode)}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Which pact cards Discover shows, and in what order: asks to answer, then your turn, the next one for you both,
// and the ones where you wait. Pacts with nothing to do (both caught up, your own ask still unanswered) stay out.
export function pactCardOrder(list) {
  const rank = (p) => (p.status === 'pending' ? (p.asked ? -1 : 0) : { behind: 1, level: 2, ahead: 3 }[p.state] ?? -1);
  return list.filter((p) => rank(p) >= 0).sort((a, b) => rank(a) - rank(b) || b.at - a.at);
}

export function createPactApi({ sendJson, readJson, notify, publish, showMap, card, rooms, roomInvited, record = () => {}, log = console }) {
  const tell = (...ids) => { for (const id of new Set(ids)) publish('pacts', { audience: 'user', userId: id }); };
  const late = (ms) => new Promise((ok) => { setTimeout(ok, ms, null).unref?.(); });
  const mapFor = (key) => Promise.race([Promise.resolve().then(() => showMap(Number(String(key).slice(3)))).catch(() => null), late(MAP_WAIT_MS)]);
  const cardFor = (key) => Promise.race([Promise.resolve().then(() => card(key)).catch(() => null), late(MAP_WAIT_MS)]);
  // The title as the page's cards want it: TMDB's when it answers, else the name and poster kept when it was asked.
  const titleOf = (key, t, kept) => ({ type: 'tv', id: Number(key.slice(3)), title: t?.title || kept.title, year: t?.year ?? null,
    poster: t?.poster || kept.poster || null, backdrop: t?.backdrop || null, overview: t?.overview || '' });
  const nameOf = (id) => userById(id)?.name || 'Someone';
  const roomOpen = (token) => rooms.rooms.has(token);

  // Everything of one person's: their pacts with how they stand, and the notes waiting for them.
  async function full(user) {
    if (!pacts.canPact(user)) return { can: false, pace: pacts.PACE, pacts: [], notes: [] };
    const list = pacts.list(user);
    const [maps, cards] = await Promise.all([Promise.all(list.map((p) => (p.status === 'active' ? mapFor(p.key) : null))), Promise.all(list.map((p) => cardFor(p.key)))]);
    return { can: true, pace: pacts.PACE, notes: pacts.notesFor(user, { roomOpen }),
      pacts: list.map((p, i) => ({ ...p, ...pacts.progressOf(p, maps[i]), tab: maps[i]?.tab || null, t: titleOf(p.key, cards[i], p) })) };
  }

  // Discover's row: your pacts first, then friends part-way through something you've started too.
  async function home(user, type) {
    const tab = type === 'anime' || type === 'drama' ? type : null;
    const mine = await full(user);
    if (!mine.can) return [];
    const out = [];
    for (const p of pactCardOrder(mine.pacts)) {
      if (out.length >= HOME_CARDS) break;
      // the Anime and Asian drama tabs only take what belongs there (an ask has no map yet: it is looked up)
      if (tab && (p.status === 'pending' ? (await mapFor(p.key))?.tab : p.tab) !== tab) continue;
      out.push({ kind: p.status === 'pending' ? 'ask' : 'pact', pactId: p.id, state: p.state, person: p.partner, me: p.me, them: p.them,
        next: p.next, theirNext: p.theirNext, key: p.key, t: p.t });
    }
    if (out.length >= HOME_CARDS) return out;
    const shown = new Set(out.map((c) => c.key)); // one card per show: a pact on it says more than a second poster
    const others = pacts.overlap(user).filter((x) => !shown.has(x.key)).slice(0, HOME_CARDS * 2);
    const [maps, cards] = await Promise.all([Promise.all(others.map((x) => mapFor(x.key))), Promise.all(others.map((x) => cardFor(x.key)))]); // all at once: TMDB may be slow
    others.forEach((x, i) => {
      const map = maps[i];
      if (out.length >= HOME_CARDS || (tab && map?.tab !== tab)) return;
      const theirNext = pacts.episodeAfter(map, x.them), next = pacts.episodeAfter(map, x.me);
      // part-way through means there is more for them to watch; and a show you've both seen all of says nothing
      if (map && (!theirNext || pacts.standing(x.me, x.them, map) === 'done')) return;
      out.push({ kind: 'friend', person: x.friend, me: x.me, them: x.them, next, theirNext, key: x.key, t: titleOf(x.key, cards[i], x) });
    });
    return out;
  }

  // The show page's quiet line: a friend who has the same next episode as you.
  async function sync(user, tmdbId) {
    const key = `tv:${tmdbId}`;
    const { mine, friends } = pacts.inStep(user, key);
    if (!friends.length) return null;
    const next = pacts.episodeAfter(await mapFor(key), mine);
    return next ? { person: friends[0].friend, season: next.season, episode: next.episode, key } : null;
  }

  function sendNudge({ pact, to, from, at }) {
    notify([to], 'pact', { title: `${nameOf(from)} is waiting for you at ${episodeLabel(at)}`, body: `${pact.title}: your turn.`,
      url: `/?pact=${pact.id}`, tag: `pact-wait-${pact.id}` });
  }

  async function handle(req, res, url, user) {
    const p = url.pathname;
    let m;
    if (p === '/api/pacts' && req.method === 'GET') return sendJson(res, 200, await full(user));
    if (p === '/api/pacts/home' && req.method === 'GET') return sendJson(res, 200, { cards: await home(user, url.searchParams.get('type')) });
    if (p === '/api/pacts/sync' && req.method === 'GET') {
      const id = Number(url.searchParams.get('show'));
      return sendJson(res, 200, { sync: Number.isSafeInteger(id) && id > 0 ? await sync(user, id) : null });
    }
    if (req.method !== 'POST') throw fail(404, 'Not found.');
    const body = await readJson(req, 8 * 1024);

    if (p === '/api/pacts') {
      const tmdbId = Number(body.tmdbId);
      if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw fail(400, 'Which show?');
      if (!pacts.canPact(user)) throw fail(403, 'Watching with a friend isn’t available on this account.');
      const key = `tv:${tmdbId}`;
      const t = await cardFor(key); // TMDB's name and poster; the page's own name when TMDB doesn't answer
      const r = pacts.invite(user, body.friendId, { key, title: t?.title || text(body.title, 200), poster: t?.poster || null });
      const other = r.pact.partner.id;
      if (r.notify === 'asked') {
        notify([other], 'pact', { title: `${user.name || 'Someone'} wants to watch ${r.pact.title} with you`, body: 'No one goes ahead. Tap to answer.',
          url: `/?pact=${r.pact.id}`, tag: `pact-${r.pact.id}` });
      } else if (r.notify === 'accepted') accepted(user, r.pact);
      tell(user.id, other);
      return sendJson(res, 200, { pact: r.pact, ...(await full(user)) });
    }
    if (p === '/api/pacts/seen') {
      if (pacts.seen(user, body.ids)) tell(user.id);
      return sendJson(res, 200, await full(user));
    }
    if (p === '/api/pacts/room') return sendJson(res, 200, await roomInvite(req, user, body));
    if ((m = p.match(/^\/api\/pacts\/(\d{1,12})\/(accept|end|ahead)$/))) {
      const id = Number(m[1]);
      if (m[2] === 'accept') {
        const r = pacts.accept(user, id);
        accepted(user, r.pact);
        tell(user.id, r.pact.partner.id);
      } else if (m[2] === 'end') {
        const r = pacts.end(user, id);
        tell(user.id, r.other);
      } else {
        const r = pacts.ahead(user, id, { season: body.season, episode: body.episode });
        if (r.told) tell(r.other);
        tell(user.id);
      }
      return sendJson(res, 200, await full(user));
    }
    throw fail(404, 'Not found.');
  }

  function accepted(user, pact) {
    notify([pact.partner.id], 'pact', { title: `${user.name || 'Someone'} said yes to ${pact.title}`, body: 'You’re watching it together now. No one goes ahead.',
      url: `/?pact=${pact.id}`, tag: `pact-${pact.id}` });
  }

  // "Watch together now": the caller is in a Watch Together room; the friend gets the room's own invite (a push
  // when they take those) and an in-app note that lasts while the room does. Pact partners always get the note;
  // other friends only when they haven't switched Watch Together invites off.
  async function roomInvite(req, user, body) {
    const token = String(body.token || ''), friendId = Number(body.friendId);
    if (!/^[A-Za-z0-9_-]{24}$/.test(token)) throw fail(400, 'Which room?');
    const room = rooms.room(token);
    rooms.member(room, user, String(body.clientId || ''));
    if (room.live || !room.media) throw fail(409, 'Everyone can tune in to a channel from the Live tab.');
    if (!pacts.canPact(user)) throw fail(403, 'Copy the room link and send it instead.');
    if (!Number.isSafeInteger(friendId) || !areFriends(user.id, friendId)) throw fail(403, 'You can only ask your friends.');
    if ([...room.members.values()].some((v) => v.userId === friendId)) return { invited: 0, sent: 0 }; // already in it
    const key = String(body.key || '');
    const pact = pacts.between(user.id, friendId, key);
    const takesInvites = userById(friendId)?.settings?.pushWatch !== false;
    if (!pact && !takesInvites) throw fail(403, 'They have Watch Together invites turned off.');
    const k = `${token}|${friendId}`; // the room's own rule: one invite per person every two minutes
    if (Date.now() - (roomInvited.get(k) || 0) < 120000) return { invited: 0, sent: 0 };
    roomInvited.set(k, Date.now());
    pacts.roomNote(user, friendId, { key, title: room.media.title, season: room.media.season, episode: room.media.episode, room: token });
    const what = [room.media.title, room.media.season != null ? episodeLabel(room.media) : ''].filter(Boolean).join(' ');
    const sent = takesInvites ? await notify([friendId], 'watch', { title: `${user.name || 'Someone'} wants to watch with you`, body: `${what}. Tap to join the room.`,
      url: `/?watch=${token}`, tag: `watch-${token}` }) : 0;
    record(req, 'watch', `invited ${nameOf(friendId)} to ${room.media.title}`);
    tell(friendId);
    return { invited: 1, sent };
  }

  // Someone finished an episode (about: the player's { titleKey, season, episode }), or marked one by hand
  // (quiet: nobody is nudged). The partner's page follows, a nudge goes out when it's due, and the pact ends when
  // both are through. Called on every "finished" save (the credits keep sending them): only a new place does anything.
  const lastPlace = new Map(); // `${userId}|${key}` → 'season:episode', so repeats cost one small query
  function finished(user, about, { quiet = false } = {}) {
    const key = String(about?.titleKey || '');
    if (!/^tv:\d{1,9}$/.test(key) || !user) return;
    try {
      const at = pacts.furthest(user.id, key);
      const k = `${user.id}|${key}`, place = at ? `${at.season}:${at.episode}` : '';
      if (lastPlace.get(k) === place) return;
      lastPlace.set(k, place);
      if (lastPlace.size > 2000) lastPlace.delete(lastPlace.keys().next().value);
      const r = pacts.finished(user, key, { quiet });
      if (!r.partners.length) return;
      tell(user.id, ...r.partners);
      for (const n of r.nudges) sendNudge(n);
      mapFor(key).then((map) => { for (const e of pacts.settle(key, map)) tell(e.a, e.b); }).catch((e) => log.warn?.(`[pacts] ${e.message}`));
    } catch (e) { log.warn?.(`[pacts] ${e.message}`); }
  }

  // Two people stopped being friends: what they watched together ends, and both pages follow.
  function unfriended(a, b) {
    try { if (pacts.endBetween(a, b)) tell(a, b); } catch (e) { log.warn?.(`[pacts] ${e.message}`); }
  }

  // Every few minutes: the nudges that waited for the morning. Twice a day: pacts on shows that have ended since
  // both caught up (TMDB only says "Ended" some time after the finale) end by themselves too.
  let settledAt = 0;
  function tick(now = Date.now()) {
    try { for (const n of pacts.dueNudges(now)) sendNudge(n); } catch (e) { log.warn?.(`[pacts] ${e.message}`); }
    if (now - settledAt < SETTLE_EVERY_MS) return;
    settledAt = now;
    let keys = [];
    try { keys = pacts.activeKeys(); } catch (e) { log.warn?.(`[pacts] ${e.message}`); }
    for (const key of keys) {
      mapFor(key).then((map) => { for (const e of pacts.settle(key, map)) tell(e.a, e.b); }).catch((e) => log.warn?.(`[pacts] ${e.message}`));
    }
  }

  return { handle, finished, unfriended, tick, full, home, sync };
}
