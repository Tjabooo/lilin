// Watching with a friend in the browser (public/together.js): the gate decision the page makes before Play (the
// same rule as the server's), which pacts a Play has to ask about, the words on the strip and on Discover's cards,
// the progress track, and where app.js hooks it in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cmpEpisode, gateFor, gatePacts, pactLine, cardLines, trackMarks, waitingCount, epLabel } from '../public/together.js';
import * as server from '../src/pacts.js';
import { arrange } from '../public/home-layout.js';
import { cleanHome } from '../src/accounts.js';

const ep = (season, episode) => ({ season, episode });
const pact = (o) => ({ id: 1, tmdbId: 1399, key: 'tv:1399', status: 'active', partner: { id: 2, name: 'ebi' }, me: ep(1, 4), them: ep(1, 4), ack: null, ...o });

test('the page and the server decide the gate the same way', () => {
  const places = [null, ep(1, 1), ep(1, 4), ep(1, 5), ep(1, 10), ep(2, 1), ep(2, 3)];
  const targets = [null, ep(0, 1), ep(1, 1), ep(1, 5), ep(1, 6), ep(2, 1), ep(2, 4), { season: 1, episode: null }];
  let asked = 0;
  for (const pace of ['together', 'turns']) for (const target of targets) for (const mine of places) for (const theirs of places) for (const ack of [null, ep(1, 5), ep(2, 1)]) {
    const here = gateFor(target, mine, theirs, { ack, pace });
    assert.equal(here, server.gateFor(target, mine, theirs, { ack, pace }), JSON.stringify({ pace, target, mine, theirs, ack }));
    asked += Number(here);
  }
  assert.ok(asked > 50, 'the table covers plenty of asks');
  for (const [a, b] of [[null, ep(1, 1)], [ep(1, 9), ep(2, 1)], [ep(2, 1), ep(2, 1)]]) assert.equal(Math.sign(cmpEpisode(a, b)), Math.sign(server.cmpEpisode(a, b)));
  assert.equal(gateFor(ep(1, 5), ep(1, 4), ep(1, 4)), true, 'the default is the strict promise');
});

test('which pacts a Play has to ask about', () => {
  const target = { tmdbId: 1399, season: 1, episode: 5 };
  const going = pact();
  assert.deepEqual(gatePacts([going], target).map((p) => p.id), [1]);
  assert.deepEqual(gatePacts([going], { ...target, tmdbId: '1399' }).map((p) => p.id), [1], 'the id may arrive as text');
  assert.deepEqual(gatePacts([going], { ...target, tmdbId: 60625 }), [], 'another show');
  assert.deepEqual(gatePacts([pact({ status: 'pending' })], target), [], 'not before the yes');
  assert.deepEqual(gatePacts([pact({ them: ep(1, 5) })], target), [], 'they have seen it');
  assert.deepEqual(gatePacts([pact({ ack: ep(1, 5) })], target), [], 'already answered: Watch anyway');
  assert.deepEqual(gatePacts([going], { ...target, season: 0 }), [], 'specials');
  assert.deepEqual(gatePacts([going], null), []);
  assert.deepEqual(gatePacts(null, target), []);
  assert.deepEqual(gatePacts([going], target, 'turns'), [], 'taking turns: one ahead is fine');
  // two partners on the same show: only the ones who are behind
  const two = [pact({ id: 1 }), pact({ id: 2, partner: { id: 3, name: 'keii' }, them: ep(1, 7) }), pact({ id: 3, partner: { id: 4, name: 'nox' }, them: null })];
  assert.deepEqual(gatePacts(two, target).map((p) => p.id), [1, 3]);
});

test('the line that says where a pact stands', () => {
  assert.equal(epLabel(ep(1, 5)), 'S01 E05');
  assert.equal(pactLine(pact({ state: 'ahead' })), 'Waiting for ebi');
  assert.equal(pactLine(pact({ state: 'behind', next: ep(1, 5) })), 'Your turn: S01 E05');
  assert.equal(pactLine(pact({ state: 'behind', next: null })), 'Your turn');
  assert.equal(pactLine(pact({ state: 'level', next: ep(2, 1) })), 'Next for you both: S02 E01');
  assert.equal(pactLine(pact({ state: 'done', next: null })), 'You’re both caught up');
});

test('Discover’s cards say whose move it is, without anything about the episodes', () => {
  const person = { id: 2, name: 'ebi' };
  assert.deepEqual(cardLines({ kind: 'ask', person }), ['ebi wants to watch it with you', '']);
  assert.deepEqual(cardLines({ kind: 'pact', state: 'behind', person, next: ep(1, 5), theirNext: ep(1, 6) }), ['Your turn: S01 E05', 'with ebi']);
  assert.deepEqual(cardLines({ kind: 'pact', state: 'ahead', person, next: ep(1, 6), theirNext: ep(1, 5) }), ['Waiting for ebi', 'ebi is on S01 E05']);
  assert.deepEqual(cardLines({ kind: 'pact', state: 'level', person, next: ep(1, 6), theirNext: ep(1, 6) }), ['Next for you both: S01 E06', 'with ebi']);
  assert.deepEqual(cardLines({ kind: 'friend', person, next: ep(1, 4), theirNext: ep(1, 6) }), ['ebi is on S01 E06', 'You’re on S01 E04']);
  assert.deepEqual(cardLines({ kind: 'friend', person, next: null, theirNext: ep(1, 6) }), ['ebi is on S01 E06', 'You’re caught up']);
  assert.deepEqual(cardLines({ kind: 'friend', person, next: ep(1, 2), theirNext: null }), ['ebi is watching it too', 'You’re on S01 E02']);
});

test('the track: two places in percent, what both have seen, and the stretch between', () => {
  assert.equal(trackMarks(null), null);
  assert.equal(trackMarks({ total: 0, me: 0, them: 0 }), null);
  assert.deepEqual(trackMarks({ total: 10, me: 5, them: 4 }), { me: 50, them: 40, both: 40, lead: 10 });
  assert.deepEqual(trackMarks({ total: 10, me: 0, them: 10 }), { me: 0, them: 100, both: 0, lead: 100 });
  assert.deepEqual(trackMarks({ total: 3, me: 1, them: 1 }), { me: 33.3, them: 33.3, both: 33.3, lead: 0 });
  assert.deepEqual(trackMarks({ total: 10, me: 14, them: -2 }), { me: 100, them: 0, both: 0, lead: 100 }, 'never off the line');
});

test('what lights the You dot: asks from friends and notes, not your own asks or pacts going on', () => {
  assert.equal(waitingCount({ pacts: [], notes: [] }), 0);
  assert.equal(waitingCount({ pacts: [pact(), pact({ status: 'pending', asked: true }), pact({ status: 'pending', asked: false })], notes: [{ id: 1 }, { id: 2 }] }), 3);
  assert.equal(waitingCount({}), 0);
});

test('Watching with friends is a block people can move and hide like any other', () => {
  const ids = ['continue', 'my-list', 'with-friends', 'new-episodes', 'for-you'];
  assert.deepEqual(arrange(ids, { hidden: ['with-friends'] }), ['continue', 'my-list', 'new-episodes', 'for-you']);
  assert.deepEqual(arrange(ids, { order: ['with-friends', 'continue'] }), ['with-friends', 'my-list', 'continue', 'new-episodes', 'for-you']);
  // someone who arranged their home before the block existed gets it in its own place
  assert.deepEqual(arrange(ids, { order: ['for-you', 'continue', 'my-list', 'new-episodes'] }), ['for-you', 'continue', 'with-friends', 'my-list', 'new-episodes']);
  assert.deepEqual(cleanHome({ all: { hidden: ['with-friends'] } }), { all: { order: [], hidden: ['with-friends'] } });
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /\{ id: 'with-friends', title: T\('Watching with friends'\), el: lateRow\('with-friends', \(\) => pactsUI\.homeRow\(signal, disc\.type\)\) \}/);
});

test('app.js asks the gate wherever an episode starts, and never counts down into one it would ask about', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const body = (name) => { const at = app.indexOf(`function ${name}(`); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\n}\n', at)); };
  // Play from any page: before the player opens; never inside a Watch Together room, never twice for one answer
  const open = body('openPlayer');
  assert.match(open, /!opts\.watchRoom && !opts\.pactOk && pactsUI\.gated\(pactTarget\(f\)\) \? await pactsUI\.gate\(pactTarget\(f\), \{ room: true \}\) : null/);
  assert.ok(open.indexOf('if (pact === false) return;') < open.indexOf('openPlayerShell(opts)'), 'Not now leaves the player closed');
  // Up next in the player: asked before the next episode loads, and the countdown never runs into it
  const next = body('playNextEpisode');
  assert.ok(next.indexOf('pactsUI.gate(pactTarget(next)') < next.indexOf('session.upNextBusy = true;'));
  assert.match(body('updateUpNext'), /autoplayNextOn\(\)[^;]*&& !pactsUI\.gated\(pactTarget\(next\)\)/);
  // an episode that still has to be fetched
  const title = body('playTitle');
  assert.ok(title.indexOf('pactsUI.gate(ep)') > 0 && title.indexOf('pactsUI.gate(ep)') < title.indexOf('getReady(x, fetch, opener)'));
  // the page reloads its pacts on the live topic the server publishes, and a notification's link opens the show
  assert.match(app, /if \(has\('pacts'\)\) pactsUI\.onLive\(\)/);
  assert.match(app, /searchParams\.get\('pact'\)\) \{ pactsUI\.openPact\(/);
  // the route is on the server's POST allowlist (tests/post-allowlist.test.mjs can't see routes in pacts-api.js)
  const srv = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const allow = srv.slice(srv.indexOf('const allowed = '), srv.indexOf('if (!allowed)'));
  const re = new RegExp(allow.match(/\/\^\\\/api\\\/pacts[^\n]*?\$\//)[0].slice(1, -1));
  for (const ok of ['/api/pacts', '/api/pacts/room', '/api/pacts/seen', '/api/pacts/12/accept', '/api/pacts/12/end', '/api/pacts/12/ahead']) assert.ok(re.test(ok), ok);
  for (const no of ['/api/pacts/home', '/api/pacts/12/delete', '/api/pacts/x/accept', '/api/pactsx']) assert.ok(!re.test(no), no);
});
