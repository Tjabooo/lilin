// Watch-along pacts (src/pacts.js): the pure rules (episode order, the show map, the gate, the nudge), a pact's
// life (ask → yes / not now → going → ended), the "is waiting for you" limit, and what friends' rows may show.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as friends from '../src/friends.js';
import * as profiles from '../src/profiles.js';
import * as letterboxd from '../src/letterboxd.js';
import * as hidden from '../src/profile-hidden.js';
import * as pacts from '../src/pacts.js';
import { pactCardOrder, episodeLabel } from '../src/pacts-api.js';
import { KINDS } from '../src/push.js';

const SHOW = 'tv:1399', OTHER = 'tv:60625';
const ep = (season, episode) => ({ season, episode });
// local times, so the night rule is tested by the clock the server would read
const at = (h, m = 0, day = 10) => new Date(2026, 10, day, h, m).getTime();

function setup({ owner = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-pacts-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: owner, mediaDir: null });
  friends.initFriends();
  profiles.initProfiles();
  letterboxd.initLetterboxd();
  hidden.ensureTable();
  pacts.initPacts();
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  const anna = make('anna@example.test', 'Anna'), ben = make('ben@example.test', 'Ben'), cleo = make('cleo@example.test', 'Cleo');
  const befriend = (x, y) => { friends.request(x, y.id); friends.accept(y, x.id); };
  befriend(anna, ben);
  return { anna, ben, cleo, befriend, make };
}
const db = () => accounts.database();
let stamp = 1000;
// One finished episode in the watch log, as the player leaves it.
function watched(user, key, season, episode, when = (stamp += 1000)) {
  db().prepare(`INSERT INTO watch_log (user_id, day, ref, title_key, title, season, episode, seconds, finished, first_at, last_at, finished_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1500, 1, ?, ?, ?)`).run(user.id, `d${when}`, `l:${key}:${season}:${episode}`, key, `Show ${key}`, season, episode, when, when, when);
}
const restrict = (user, on = true) => accounts.updateUser(user.id, { restricted: on });
const fresh = (user) => accounts.userById(user.id);

// ---------- pure ----------
const DETAILS = { status: 'Ended', next_episode_to_air: null, last_episode_to_air: { season_number: 2, episode_number: 3 },
  seasons: [{ season_number: 0, episode_count: 4 }, { season_number: 1, episode_count: 10 }, { season_number: 2, episode_count: 3 }] };

test('episodes compare in show order, and nothing seen comes first', () => {
  assert.ok(pacts.cmpEpisode(ep(1, 5), ep(1, 4)) > 0);
  assert.ok(pacts.cmpEpisode(ep(1, 10), ep(2, 1)) < 0);
  assert.equal(pacts.cmpEpisode(ep(2, 3), ep(2, 3)), 0);
  assert.ok(pacts.cmpEpisode(null, ep(1, 1)) < 0);
  assert.equal(pacts.cmpEpisode(null, null), 0);
});

test('the show map counts places, finds the next episode and knows when a show is over', () => {
  const map = pacts.showMapFrom(DETAILS);
  assert.deepEqual(map.seasons, [{ n: 1, first: 1, count: 10 }, { n: 2, first: 1, count: 3 }], 'specials are left out');
  assert.deepEqual(map.last, ep(2, 3));
  assert.equal(map.over, true);
  assert.equal(pacts.placeOf(map, null), 0);
  assert.equal(pacts.placeOf(map, ep(1, 5)), 5);
  assert.equal(pacts.placeOf(map, ep(2, 2)), 12);
  assert.equal(pacts.airedCount(map), 13);
  assert.deepEqual(pacts.episodeAfter(map, null), ep(1, 1));
  assert.deepEqual(pacts.episodeAfter(map, ep(1, 9)), ep(1, 10));
  assert.deepEqual(pacts.episodeAfter(map, ep(1, 10)), ep(2, 1), 'the season ends where TMDB says it does');
  assert.equal(pacts.episodeAfter(map, ep(2, 3)), null, 'nothing after the last one');
  // a season still airing: only what is out counts
  const airing = pacts.showMapFrom({ ...DETAILS, status: 'Returning Series', last_episode_to_air: { season_number: 2, episode_number: 1 }, next_episode_to_air: { season_number: 2, episode_number: 2 } });
  assert.equal(airing.over, false);
  assert.equal(pacts.airedCount(airing), 11);
  assert.equal(pacts.episodeAfter(airing, ep(2, 1)), null, 'the next one is not out yet');
  // anime numbered straight through: season 2 starts at 11
  const running = pacts.showMapFrom(DETAILS, [{ n: 1, first: 1 }, { n: 2, first: 11 }]);
  assert.deepEqual(pacts.episodeAfter({ ...running, last: ep(2, 13) }, ep(1, 10)), ep(2, 11));
  assert.equal(pacts.placeOf(running, ep(2, 12)), 12);
  // TMDB gave nothing: no track, and the next number is a guess
  assert.equal(pacts.showMapFrom(null), null);
  assert.equal(pacts.showMapFrom({ seasons: [{ season_number: 0, episode_count: 2 }] }), null);
  assert.equal(pacts.placeOf(null, ep(1, 2)), null);
  assert.deepEqual(pacts.episodeAfter(null, ep(1, 2)), ep(1, 3));
  assert.deepEqual(pacts.episodeAfter(null, null), ep(1, 1));
});

test('how two people stand, and when a show is finished by both', () => {
  const map = pacts.showMapFrom(DETAILS);
  assert.equal(pacts.standing(ep(1, 5), ep(1, 4), map), 'ahead');
  assert.equal(pacts.standing(ep(1, 4), ep(1, 5), map), 'behind');
  assert.equal(pacts.standing(null, ep(1, 1), map), 'behind');
  assert.equal(pacts.standing(ep(1, 4), ep(1, 4), map), 'level');
  assert.equal(pacts.standing(null, null, map), 'level');
  assert.equal(pacts.standing(ep(2, 3), ep(2, 3), map), 'done');
  assert.equal(pacts.standing(ep(2, 3), ep(2, 3), null), 'level', 'without a map nobody is called done');
  assert.equal(pacts.finishedByBoth(ep(2, 3), ep(2, 3), map), true);
  assert.equal(pacts.finishedByBoth(ep(2, 3), ep(2, 2), map), false);
  assert.equal(pacts.finishedByBoth(ep(2, 3), ep(2, 3), { ...map, over: false }), false, 'a show still running is never finished');
  assert.equal(pacts.finishedByBoth(ep(2, 3), ep(2, 3), null), false);
});

test('the gate asks before an episode the partner has not seen, once', () => {
  const g = (target, mine, theirs, o) => pacts.gateFor(target, mine, theirs, o);
  assert.equal(pacts.PACE, 'together');
  assert.equal(g(ep(1, 5), ep(1, 4), ep(1, 4)), true, 'they have not seen E5 yet');
  assert.equal(g(ep(1, 1), null, null), true, 'not even the first one alone');
  assert.equal(g(ep(1, 4), ep(1, 3), ep(1, 4)), false, 'catching up never asks');
  assert.equal(g(ep(1, 2), ep(1, 5), ep(1, 4)), false, 'watching an old one again never asks');
  assert.equal(g(ep(2, 1), ep(1, 10), ep(1, 10)), true, 'across a season');
  assert.equal(g(ep(0, 3), ep(1, 4), ep(1, 4)), false, 'specials never ask');
  assert.equal(g({ season: 1, episode: null }, ep(1, 4), ep(1, 4)), false);
  assert.equal(g(null, ep(1, 4), ep(1, 4)), false);
  // "Watch anyway" was the answer for E5: resuming it does not ask again, E6 does
  assert.equal(g(ep(1, 5), ep(1, 4), ep(1, 4), { ack: ep(1, 5) }), false);
  assert.equal(g(ep(1, 6), ep(1, 5), ep(1, 4), { ack: ep(1, 5) }), true);
  // taking turns: one episode ahead is fine, a second one asks
  assert.equal(g(ep(1, 5), ep(1, 4), ep(1, 4), { pace: 'turns' }), false);
  assert.equal(g(ep(1, 6), ep(1, 5), ep(1, 4), { pace: 'turns' }), true);
  assert.equal(g(ep(1, 5), ep(1, 3), ep(1, 4), { pace: 'turns' }), false);
});

test('"is waiting for you": one a day, and never between 23:00 and 09:00', () => {
  assert.equal(pacts.quietHour(at(23, 0)), true);
  assert.equal(pacts.quietHour(at(2, 30)), true);
  assert.equal(pacts.quietHour(at(8, 59)), true);
  assert.equal(pacts.quietHour(at(9, 0)), false);
  assert.equal(pacts.quietHour(at(22, 59)), false);
  assert.equal(pacts.nudgeDecision({ lastAt: 0, now: at(20) }), 'send');
  assert.equal(pacts.nudgeDecision({ lastAt: 0, now: at(23, 30) }), 'later');
  assert.equal(pacts.nudgeDecision({ lastAt: at(12), now: at(20) }), 'no');
  assert.equal(pacts.nudgeDecision({ lastAt: at(12), now: at(11, 59, 11) }), 'no', '23 h 59 min is still the same day');
  assert.equal(pacts.nudgeDecision({ lastAt: at(12), now: at(12, 0, 11) }), 'send');
  assert.equal(pacts.nudgeDecision({ lastAt: at(12), now: at(1, 0, 12) }), 'later');
});

test('the pact push has its own switch, on by default', () => {
  const { anna } = setup();
  assert.equal(KINDS.pact, 'pushPact');
  assert.equal(anna.settings.pushPact, true);
  assert.equal(accounts.updateMe(anna, { pushPact: false }).settings.pushPact, false);
  assert.equal(accounts.updateMe(fresh(anna), { pushPact: true }).settings.pushPact, true);
  assert.equal(episodeLabel(ep(1, 5)), 'S01 E05');
});

// ---------- a pact's life ----------
test('asking, saying yes, and what each side sees', () => {
  const { anna, ben } = setup();
  watched(anna, SHOW, 1, 5); watched(ben, SHOW, 1, 4);
  const asked = pacts.invite(anna, ben.id, { key: SHOW, title: 'Game of Thrones', poster: 'https://image.tmdb.org/t/p/w342/abc.jpg', now: 100 });
  assert.equal(asked.notify, 'asked');
  assert.equal(asked.pact.status, 'pending');
  assert.equal(asked.pact.asked, true);
  assert.equal(asked.pact.partner.name, 'Ben');
  assert.equal(asked.pact.poster, 'https://image.tmdb.org/t/p/w342/abc.jpg');
  assert.equal(asked.pact.them, null, 'nobody’s place shows before the yes');
  assert.equal(asked.pact.me, null);
  assert.equal(pacts.invite(anna, ben.id, { key: SHOW, title: 'x' }).notify, null, 'asking twice changes nothing');
  assert.equal(pacts.list(anna).length, 1);
  const bens = pacts.list(ben);
  assert.deepEqual(bens.map((p) => [p.status, p.asked, p.partner.name, p.title]), [['pending', false, 'Anna', 'Game of Thrones']]);
  assert.throws(() => pacts.accept(anna, asked.pact.id), { status: 404 }, 'you cannot say yes to your own ask');
  const yes = pacts.accept(ben, asked.pact.id, { now: 200 });
  assert.equal(yes.notify, 'accepted');
  assert.equal(yes.pact.status, 'active');
  assert.deepEqual(yes.pact.me, ep(1, 4));
  assert.deepEqual(yes.pact.them, ep(1, 5));
  assert.throws(() => pacts.accept(ben, asked.pact.id), { status: 404 }, 'a yes is given once');
  const mine = pacts.list(anna)[0];
  assert.deepEqual([mine.me, mine.them], [ep(1, 5), ep(1, 4)]);
  const p = pacts.progressOf(mine, pacts.showMapFrom(DETAILS));
  assert.equal(p.state, 'ahead');
  assert.deepEqual(p.next, ep(1, 6));
  assert.deepEqual(p.theirNext, ep(1, 5));
  assert.deepEqual(p.track, { total: 13, me: 5, them: 4 });
  assert.equal(pacts.progressOf(mine, null).track, null, 'no TMDB: no track, the rest still works');
  assert.equal(pacts.progressOf(mine, null).state, 'ahead');
  // a poster that isn't TMDB's is not kept
  assert.equal(pacts.invite(anna, ben.id, { key: OTHER, title: 'Other', poster: 'https://evil.example/x.jpg' }).pact.poster, null);
});

test('an ask to someone who already asked you is a yes; one pact per pair and show', () => {
  const { anna, ben } = setup();
  const first = pacts.invite(anna, ben.id, { key: SHOW, title: 'Show' });
  const back = pacts.invite(ben, anna.id, { key: SHOW, title: 'Show' });
  assert.equal(back.notify, 'accepted');
  assert.equal(back.pact.id, first.pact.id);
  assert.equal(pacts.invite(anna, ben.id, { key: SHOW, title: 'Show' }).notify, null);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM pacts').get().n, 1);
  assert.equal(pacts.between(anna.id, ben.id, SHOW).id, first.pact.id);
  assert.equal(pacts.between(ben.id, anna.id, OTHER), null);
});

test('not now, taking it back and ending', () => {
  const { anna, ben } = setup();
  // not now: quiet, and the same ask waits a day
  const a = pacts.invite(anna, ben.id, { key: SHOW, title: 'Show', now: at(12) });
  assert.deepEqual(pacts.end(ben, a.pact.id, { now: at(13) }), { ok: true, why: 'declined', other: anna.id });
  assert.deepEqual(pacts.list(anna), []);
  assert.deepEqual(pacts.notesFor(anna), [], 'a no is quiet');
  assert.throws(() => pacts.invite(anna, ben.id, { key: SHOW, title: 'Show', now: at(20) }), { status: 429 });
  assert.equal(pacts.invite(ben, anna.id, { key: SHOW, title: 'Show', now: at(20) }).notify, 'asked', 'the one who said no may ask');
  // taking your own ask back: asking again is fine, but it doesn't ring their phone twice in a day
  const b = pacts.invite(anna, ben.id, { key: OTHER, title: 'Other', now: at(12) });
  assert.equal(pacts.end(anna, b.pact.id).why, 'cancelled');
  assert.throws(() => pacts.end(anna, b.pact.id), { status: 404 });
  const b2 = pacts.invite(anna, ben.id, { key: OTHER, title: 'Other', now: at(12, 5) });
  assert.equal(b2.notify, 'quiet', 'taking back is not a no, and not a second notification');
  assert.equal(b2.pact.status, 'pending');
  pacts.end(anna, b2.pact.id);
  assert.equal(pacts.invite(anna, ben.id, { key: OTHER, title: 'Other', now: at(12, 6, 11) }).notify, 'asked', 'a day later it rings again');
  // ending one that's going on leaves the other a note
  const c = pacts.list(anna).find((p) => p.key === SHOW);
  pacts.accept(anna, c.id);
  assert.equal(pacts.end(anna, c.id).why, 'ended');
  assert.deepEqual(pacts.notesFor(ben).map((n) => [n.kind, n.from.name, n.title]), [['ended', 'Anna', 'Show']]);
  assert.equal(pacts.list(ben).some((p) => p.key === SHOW), false);
  // somebody else's pact is nobody's business
  const { cleo } = { cleo: accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'cleo@example.test' } }) };
  const d = pacts.list(anna).find((p) => p.key === OTHER);
  assert.throws(() => pacts.end(cleo, d.id), { status: 404 });
  assert.throws(() => pacts.accept(cleo, d.id), { status: 404 });
  assert.throws(() => pacts.ahead(cleo, d.id, { season: 1, episode: 1 }), { status: 404 });
});

test('only friends, never restricted people or the Home network account', () => {
  const { anna, ben, cleo, befriend } = setup();
  assert.throws(() => pacts.invite(anna, cleo.id, { key: SHOW, title: 'Show' }), { status: 403 }, 'not friends');
  assert.throws(() => pacts.invite(anna, anna.id, { key: SHOW, title: 'Show' }), { status: 403 });
  assert.throws(() => pacts.invite(anna, 999999, { key: SHOW, title: 'Show' }), { status: 403 });
  assert.throws(() => pacts.invite(anna, ben.id, { key: 'movie:603', title: 'Film' }), { status: 400 }, 'shows only');
  const home = accounts.userFor({ headers: {} });
  assert.equal(pacts.canPact(home), false);
  assert.throws(() => pacts.invite(home, ben.id, { key: SHOW, title: 'Show' }), { status: 403 });
  // a restricted person can't ask or be asked
  befriend(anna, cleo);
  restrict(cleo);
  assert.equal(pacts.canPact(fresh(cleo)), false);
  assert.throws(() => pacts.invite(fresh(cleo), anna.id, { key: SHOW, title: 'Show' }), { status: 403 });
  assert.throws(() => pacts.invite(anna, cleo.id, { key: SHOW, title: 'Show' }), { status: 403 });
  // restricting someone hides their pacts (kept for when it's lifted), and stops the yes
  restrict(cleo, false);
  const asked = pacts.invite(anna, cleo.id, { key: SHOW, title: 'Show' });
  const going = pacts.invite(anna, ben.id, { key: OTHER, title: 'Other' });
  pacts.accept(ben, going.pact.id);
  restrict(cleo);
  assert.deepEqual(pacts.list(anna).map((p) => p.partner.name), ['Ben']);
  assert.deepEqual(pacts.list(fresh(cleo)), []);
  assert.throws(() => pacts.accept(fresh(cleo), asked.pact.id), { status: 403 });
  restrict(cleo, false);
  assert.equal(pacts.list(anna).length, 2);
  assert.equal(pacts.accept(fresh(cleo), asked.pact.id).pact.status, 'active');
  // no longer friends: what they watched together ends, quietly
  assert.equal(pacts.endBetween(anna.id, ben.id), 1);
  assert.deepEqual(pacts.list(ben), []);
  assert.deepEqual(pacts.notesFor(ben), []);
  assert.equal(pacts.endBetween(anna.id, ben.id), 0);
});

test('limits: asks waiting, and shows at once', () => {
  const { anna, ben } = setup();
  for (let i = 0; i < pacts.MAX_ASKED; i++) pacts.invite(anna, ben.id, { key: `tv:${100 + i}`, title: `Show ${i}` });
  assert.throws(() => pacts.invite(anna, ben.id, { key: 'tv:999', title: 'One more' }), { status: 429 });
  for (const p of pacts.list(ben)) pacts.accept(ben, p.id);
  // answered asks make room for new ones, up to the number of shows at once
  const later = (i) => Date.now() + (i + 1) * 2 * 86400000; // a couple of days apart: the day's own limit is tested below
  for (let i = 0; pacts.list(anna).length < pacts.MAX_OPEN; i++) pacts.accept(ben, pacts.invite(anna, ben.id, { key: `tv:${300 + i}`, title: `Show ${i}`, now: later(i) }).pact.id);
  assert.throws(() => pacts.invite(anna, ben.id, { key: 'tv:998', title: 'Too many', now: later(99) }), { status: 400 });
  assert.throws(() => pacts.invite(ben, anna.id, { key: 'tv:997', title: 'Too many', now: later(99) }), { status: 400 }, 'for either of them');
  // … and asks in a day, answered or not
  const { anna: dora, ben: eli } = setup();
  for (let i = 0; i < pacts.MAX_ASKS_A_DAY; i++) pacts.end(dora, pacts.invite(dora, eli.id, { key: `tv:${500 + i}`, title: `Show ${i}`, now: at(12) }).pact.id, { now: at(12) });
  assert.throws(() => pacts.invite(dora, eli.id, { key: 'tv:996', title: 'Again' , now: at(13) }), { status: 429 });
  assert.equal(pacts.invite(dora, eli.id, { key: 'tv:996', title: 'Again', now: at(12, 1, 11) }).notify, 'asked', 'the next day is a new day');
});

// ---------- notes ----------
test('"Watch anyway" leaves one quiet note and stops the gate asking again', () => {
  const { anna, ben } = setup();
  watched(anna, SHOW, 1, 4); watched(ben, SHOW, 1, 4);
  const { pact } = pacts.invite(anna, ben.id, { key: SHOW, title: 'Show' });
  assert.throws(() => pacts.ahead(anna, pact.id, { season: 1, episode: 5 }), { status: 404 }, 'not before the yes');
  pacts.accept(ben, pact.id);
  assert.throws(() => pacts.ahead(anna, pact.id, { season: 0, episode: 1 }), { status: 400 });
  assert.equal(pacts.ahead(anna, pact.id, { season: 1, episode: 4 }).told, false, 'Ben has seen that one');
  assert.equal(pacts.ahead(anna, pact.id, { season: 1, episode: 5, now: 5000 }).told, true);
  assert.deepEqual(pacts.notesFor(ben).map((n) => [n.kind, n.from.name, n.season, n.episode, n.pactId]), [['ahead', 'Anna', 1, 5, pact.id]]);
  assert.deepEqual(pacts.notesFor(anna), []);
  assert.deepEqual(pacts.list(anna)[0].ack, ep(1, 5));
  assert.equal(pacts.list(ben)[0].ack, null, 'the answer is the one who gave it’s');
  // a second one before the first was read: still one note, the furthest episode
  pacts.ahead(anna, pact.id, { season: 1, episode: 6 });
  pacts.ahead(anna, pact.id, { season: 1, episode: 5 });
  assert.deepEqual(pacts.notesFor(ben).map((n) => [n.season, n.episode]), [[1, 6]]);
  // reading it: only your own notes
  const id = pacts.notesFor(ben)[0].id;
  assert.equal(pacts.seen(anna, [id]), 0);
  assert.equal(pacts.seen(ben, [id, 'x', null]), 1);
  assert.deepEqual(pacts.notesFor(ben), []);
  assert.deepEqual(pacts.list(anna)[0].ack, ep(1, 6), 'the answer outlives the note');
  // a note about an episode they have seen since is put away unread
  pacts.ahead(anna, pact.id, { season: 1, episode: 7 });
  watched(ben, SHOW, 1, 7);
  assert.deepEqual(pacts.notesFor(ben), []);
});

test('"watching now" notes last while the room does', () => {
  const { anna, ben, cleo } = setup();
  const room = 'r'.repeat(24);
  assert.throws(() => pacts.roomNote(anna, cleo.id, { key: SHOW, title: 'Show', room }), { status: 403 }, 'friends only');
  assert.throws(() => pacts.roomNote(anna, ben.id, { key: SHOW, title: 'Show', room: 'short' }), { status: 400 });
  // friends without a pact
  assert.equal(pacts.roomNote(anna, ben.id, { key: SHOW, title: 'Show', season: 1, episode: 5, room, now: 1000 }).pact, null);
  assert.deepEqual(pacts.notesFor(ben, { now: 2000 }).map((n) => [n.kind, n.room, n.season, n.episode, n.pactId, n.title]), [['room', room, 1, 5, null, 'Show']]);
  // a newer room replaces the older note
  const room2 = 's'.repeat(24);
  pacts.roomNote(anna, ben.id, { key: SHOW, title: 'Show', season: 1, episode: 6, room: room2, now: 3000 });
  assert.deepEqual(pacts.notesFor(ben, { now: 4000 }).map((n) => n.room), [room2]);
  // the room closed, or it was hours ago: gone
  assert.deepEqual(pacts.notesFor(ben, { now: 4000, roomOpen: () => false }), []);
  pacts.roomNote(anna, ben.id, { key: SHOW, title: 'Show', room, now: 5000 });
  assert.deepEqual(pacts.notesFor(ben, { now: 5000 + pacts.ROOM_NOTE_MS + 1 }), []);
  // with a pact the note belongs to it
  const { pact } = pacts.invite(anna, ben.id, { key: SHOW, title: 'Show' });
  pacts.accept(ben, pact.id);
  assert.equal(pacts.roomNote(ben, anna.id, { key: SHOW, title: 'x', room }).pact, pact.id);
});

// ---------- the nudge ----------
test('finishing an episode nudges the one behind: once a day, in the morning when it was night', () => {
  const { anna, ben } = setup();
  watched(anna, SHOW, 1, 4); watched(ben, SHOW, 1, 4);
  const { pact } = pacts.invite(anna, ben.id, { key: SHOW, title: 'Show' });
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(20) }), { partners: [], nudges: [] }, 'nothing before the yes');
  pacts.accept(ben, pact.id);
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(20) }), { partners: [ben.id], nudges: [] }, 'level: nobody waits');
  watched(anna, SHOW, 1, 5);
  const first = pacts.finished(anna, SHOW, { now: at(20) });
  assert.deepEqual(first.nudges.map((n) => [n.to, n.from, n.at, n.pact.id, n.pact.title]), [[ben.id, anna.id, ep(1, 5), pact.id, 'Show']]);
  // again the same evening, and the next morning: still within a day
  watched(anna, SHOW, 1, 6);
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(21) }).nudges, []);
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(10, 0, 11) }).nudges, []);
  // a day later: one more
  assert.equal(pacts.finished(anna, SHOW, { now: at(20, 1, 11) }).nudges.length, 1);
  // the one behind finishing an episode nudges nobody
  watched(ben, SHOW, 1, 5);
  assert.deepEqual(pacts.finished(ben, SHOW, { now: at(20, 0, 14) }).nudges, []);
  // marking by hand is not finishing an episode
  watched(anna, SHOW, 1, 7);
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(20, 0, 14), quiet: true }), { partners: [ben.id], nudges: [] });
  // at night nothing goes out; it waits for 09:00
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(23, 30, 14) }).nudges, []);
  assert.deepEqual(pacts.dueNudges(at(3, 0, 15)), [], 'still night');
  const morning = pacts.dueNudges(at(9, 5, 15));
  assert.deepEqual(morning.map((n) => [n.to, n.from, n.at]), [[ben.id, anna.id, ep(1, 7)]]);
  assert.deepEqual(pacts.dueNudges(at(9, 10, 15)), [], 'sent once');
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(12, 0, 15) }).nudges, [], 'and it counts as that day’s one');
  // a night nudge that no longer holds by morning is dropped
  watched(anna, SHOW, 1, 8);
  pacts.finished(anna, SHOW, { now: at(23, 30, 17) });
  watched(ben, SHOW, 1, 8);
  pacts.finished(ben, SHOW, { now: at(23, 50, 17) });
  assert.deepEqual(pacts.dueNudges(at(9, 5, 18)), []);
  // restricted people hear nothing
  watched(anna, SHOW, 1, 9);
  restrict(ben);
  assert.deepEqual(pacts.finished(anna, SHOW, { now: at(12, 0, 25) }), { partners: [], nudges: [] });
});

test('a pact ends by itself when both have seen the last episode', () => {
  const { anna, ben } = setup();
  const map = pacts.showMapFrom(DETAILS);
  const { pact } = pacts.invite(anna, ben.id, { key: SHOW, title: 'Show' });
  pacts.accept(ben, pact.id);
  watched(anna, SHOW, 2, 3); watched(ben, SHOW, 2, 2);
  assert.deepEqual(pacts.activeKeys(), [SHOW]);
  assert.deepEqual(pacts.settle(SHOW, map), [], 'Ben has one to go');
  watched(ben, SHOW, 2, 3);
  assert.deepEqual(pacts.settle(SHOW, { ...map, over: false }), [], 'more episodes are coming: it stays');
  assert.deepEqual(pacts.settle(SHOW, null), []);
  assert.deepEqual(pacts.settle(SHOW, map), [{ id: pact.id, a: Math.min(anna.id, ben.id), b: Math.max(anna.id, ben.id) }]);
  assert.deepEqual(pacts.list(anna), []);
  assert.deepEqual(pacts.notesFor(anna).map((n) => [n.kind, n.from.name]), [['done', 'Ben']]);
  assert.deepEqual(pacts.notesFor(ben).map((n) => [n.kind, n.from.name]), [['done', 'Anna']]);
  assert.equal(db().prepare('SELECT ended_why FROM pacts WHERE id = ?').get(pact.id).ended_why, 'finished');
  assert.deepEqual(pacts.settle(SHOW, map), []);
  assert.deepEqual(pacts.activeKeys(), []);
});

// ---------- what friends already share ----------
test('the friends row only uses what a friend shares, and never a title they hide', async () => {
  const { anna, ben, cleo, befriend, make } = setup();
  const NOW = 10 * 86400000;
  const recent = NOW - 86400000;
  watched(anna, SHOW, 1, 4, recent); watched(anna, OTHER, 1, 1, recent); watched(anna, 'tv:7', 1, 2, recent);
  watched(ben, SHOW, 1, 6, recent + 5); watched(ben, OTHER, 2, 1, recent + 9); watched(ben, 'tv:8', 1, 1, recent);
  const rows = () => pacts.overlap(anna, { now: NOW }).map((x) => [x.key, x.friend.name, x.me, x.them]);
  // Ben's page is for friends and shows Recently watched (the defaults): both shows they share, newest first
  assert.deepEqual(rows(), [[OTHER, 'Ben', ep(1, 1), ep(2, 1)], [SHOW, 'Ben', ep(1, 4), ep(1, 6)]]);
  assert.deepEqual(pacts.overlap(ben, { now: NOW }).map((x) => x.key).sort(), [SHOW, OTHER].sort(), 'it works both ways');
  // hidden from his profile: never here
  hidden.setHidden(ben.id, OTHER, true);
  assert.deepEqual(rows(), [[SHOW, 'Ben', ep(1, 4), ep(1, 6)]]);
  assert.deepEqual(pacts.inStep(anna, OTHER, { now: NOW }).friends, []);
  hidden.setHidden(ben.id, OTHER, false);
  // "Only me": nothing, even for a friend; and the server's owner gets no extra sight
  await profiles.save(fresh(ben), { visibility: 'private' });
  assert.deepEqual(rows(), []);
  await profiles.save(fresh(ben), { visibility: 'public' });
  assert.equal(rows().length, 2);
  // Recently watched switched off on his page
  await profiles.save(fresh(ben), { sections: profiles.profileOf(fresh(ben)).sections.map((s) => (s.id === 'recent' ? { ...s, on: false } : s)) });
  assert.deepEqual(rows(), []);
  await profiles.save(fresh(ben), { sections: profiles.profileOf(fresh(ben)).sections.map((s) => ({ ...s, on: true })) });
  assert.equal(rows().length, 2);
  // not a friend: nothing, whatever their page says
  watched(cleo, SHOW, 1, 9, recent + 20);
  assert.equal(rows().some((r) => r[1] === 'Cleo'), false);
  befriend(anna, cleo);
  assert.deepEqual(rows()[0], [SHOW, 'Cleo', ep(1, 4), ep(1, 9)], 'one line per show: whoever watched last');
  // restricted: gone both ways
  restrict(cleo);
  assert.equal(rows().some((r) => r[1] === 'Cleo'), false);
  assert.deepEqual(pacts.overlap(fresh(cleo), { now: NOW }), []);
  restrict(cleo, false);
  // a show you already watch together is a pact card, not a friends card
  const { pact } = pacts.invite(anna, cleo.id, { key: SHOW, title: 'Show' });
  assert.deepEqual(rows().map((r) => [r[0], r[1]]), [[OTHER, 'Ben'], [SHOW, 'Ben']]);
  pacts.end(anna, pact.id);
  // long ago doesn't count as part-way through
  assert.deepEqual(pacts.overlap(anna, { now: NOW + (pacts.OVERLAP_DAYS + 2) * 86400000 }), []);
  // only shows you have started yourself
  assert.equal(rows().some((r) => r[0] === 'tv:8'), false);
  // the owner of the server is treated like anyone else
  const boss = make('boss@example.test', 'Boss');
  assert.deepEqual(pacts.overlap(boss, { now: NOW }), []);
});

test('"also on this episode": a friend who has seen exactly as much, by the same sharing rules', async () => {
  const { anna, ben, cleo, befriend } = setup();
  const NOW = 10 * 86400000, recent = NOW - 86400000;
  watched(anna, SHOW, 1, 5, recent); watched(ben, SHOW, 1, 5, recent + 1); watched(ben, SHOW, 1, 2, recent - 50);
  const step = () => pacts.inStep(anna, SHOW, { now: NOW });
  assert.deepEqual(step().mine, ep(1, 5));
  assert.deepEqual(step().friends.map((x) => x.friend.name), ['Ben']);
  assert.deepEqual(pacts.inStep(anna, OTHER, { now: NOW }), { mine: null, friends: [] }, 'a show you have not started');
  // one episode apart is not in step
  watched(ben, SHOW, 1, 6, recent + 2);
  assert.deepEqual(step().friends, []);
  watched(anna, SHOW, 1, 6, recent + 3);
  assert.equal(step().friends.length, 1);
  // not friends, hidden, private, restricted, or already a pact: nobody
  watched(cleo, SHOW, 1, 6, recent + 4);
  assert.deepEqual(step().friends.map((x) => x.friend.name), ['Ben']);
  befriend(anna, cleo);
  assert.deepEqual(step().friends.map((x) => x.friend.name), ['Cleo', 'Ben'], 'most recent first');
  hidden.setHidden(cleo.id, SHOW, true);
  await profiles.save(fresh(ben), { visibility: 'private' });
  assert.deepEqual(step().friends, []);
  hidden.setHidden(cleo.id, SHOW, false);
  restrict(cleo);
  assert.deepEqual(step().friends, []);
  restrict(cleo, false);
  pacts.invite(anna, cleo.id, { key: SHOW, title: 'Show' });
  assert.deepEqual(step().friends, [], 'the pact has its own line');
  // a friend who stopped watching it a while ago
  await profiles.save(fresh(ben), { visibility: 'friends' });
  assert.equal(step().friends.length, 1);
  assert.deepEqual(pacts.inStep(anna, SHOW, { now: NOW + (pacts.SYNC_DAYS + 2) * 86400000 }).friends, []);
});

test('Discover’s pact cards: asks to answer first, then your turn, both, waiting; nothing to do stays out', () => {
  const list = [
    { id: 1, status: 'active', state: 'ahead', at: 5 }, { id: 2, status: 'active', state: 'done', at: 9 },
    { id: 3, status: 'pending', asked: true, at: 8 }, { id: 4, status: 'active', state: 'behind', at: 1 },
    { id: 5, status: 'pending', asked: false, at: 2 }, { id: 6, status: 'active', state: 'level', at: 3 },
    { id: 7, status: 'active', state: 'behind', at: 7 },
  ];
  assert.deepEqual(pactCardOrder(list).map((p) => p.id), [5, 7, 4, 6, 1]);
});
