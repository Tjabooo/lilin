import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { landing, softPoint, AWAY_MS } from '../src/soft-landing.js';
import { createOneLine, goodLines, lineScore, unseenFilms, vocabulary } from '../src/one-line.js';
import { createTvType, cleanTyped } from '../src/tv-type.js';
import { guard } from '../public/tv-view-guard.js';
import { gatewayAllows } from '../src/tv-gateway.js';

const talk = (...at) => at.map(([start, end]) => ({ start, end }));

test('soft landing: the start of the conversation, a breath before it', () => {
  // …a scene, seven quiet seconds, then the talk they left in the middle of.
  assert.equal(landing(talk([570, 573], [580, 583], [583.5, 586], [587, 590], [598, 603]), 601), 579); // that line had only just begun
  assert.equal(landing(talk([570, 573], [580, 583], [583.5, 586], [587, 590], [590.5, 594]), 593), 579);
  // Nobody stops for breath in 45 s: the longest pause there is.
  assert.equal(landing(talk([540, 560], [560.2, 575], [577, 590], [590.3, 605]), 600), 576);
  // Never further back than 45 s, two people talking at once don't make a pause, and flat 10 s without any words.
  assert.equal(landing(talk([500, 540], [540.1, 590]), 600), 590);
  assert.equal(landing(talk([540, 590], [560, 562], [570, 575]), 592), 582);
  assert.equal(landing([], 600), 590);
  assert.equal(landing(talk([400, 405]), 600), 590); // a chase: nobody has said a word for minutes
  assert.equal(landing([], 6), 0);
});
test('soft landing: never back into the opening titles', () => {
  assert.equal(landing(talk([60, 65], [92, 97]), 95, { introEnd: 90 }), 90);
  assert.equal(landing([], 95, { introEnd: 90 }), 90);
  assert.equal(landing([], 80, { introEnd: 90 }), 70); // stopped in the middle of them
});
test('soft landing: only after a day away, and only for the place they stopped at', () => {
  const now = 1e12, saved = { time: 600, at: now - AWAY_MS - 1 };
  assert.equal(softPoint(saved, 600, { now }), 590);
  assert.equal(softPoint({ ...saved, at: now - 3600_000 }, 600, { now }), null);
  assert.equal(softPoint(saved, 300, { now }), null);
  assert.equal(softPoint(undefined, 600, { now }), null);
});

const film = (lines) => lines.map((text, i) => ({ start: 130_000 + i * 5000, end: 133_000 + i * 5000, text }));
const filler = Array.from({ length: 200 }, () => 'he waited by the river, the garden and the kitchen window were always painted yellow');
test('one line: whole sentences that give nothing away', () => {
  const cues = film(['My grandmother painted every kitchen window yellow.', 'Harry painted the kitchen window yellow again.', 'I left the painted window with 200 kitchens.',
    '[door slams] He painted the yellow kitchen again.', '♪ The yellow river painted my garden ♪', 'And then the painted kitchen garden…', 'he painted a garden and the yellow river.',
    '- He painted the kitchen window.\n- And the yellow garden.', 'What the fuck happened to the yellow kitchen garden?', 'Yes.', 'grandmother, my every i the', ...filler]);
  assert.deepEqual(goodLines(cues, 'The River').map((l) => l.text), ['My grandmother painted every kitchen window yellow.']);
  assert.deepEqual(goodLines(cues, 'Grandmother'), []); // it says the title
  const v = vocabulary(film(['We met Frodo in the garden.', 'the garden']));
  assert.ok(v.names.has('frodo') && !v.names.has('garden'));
  assert.equal(lineScore({ start: 9000, end: 9500, text: 'We painted every kitchen window yellow.' }, { before: { start: 8000, end: 8900, text: 'When I was little' }, ...vocabulary(cues) }), 0); // half a sentence
});
test('one line: nothing from later than the first third', () => {
  const late = [...Array.from({ length: 200 }, () => 'my grandmother painted every kitchen window yellow'), 'My grandmother painted every kitchen window yellow.'];
  assert.deepEqual(goodLines(film(late)), []);
});
test('one line: another film each time, in the person’s language', () => {
  const text = { a: 'My grandmother painted every kitchen window yellow.', b: 'We painted the garden and every kitchen window.' };
  const lines = { source: (key, langs) => (text[key] ? { id: key, lang: langs[0] } : null), cues: (s) => film([text[s.id], ...filler, 'my grandmother we painted the garden']) };
  const next = createOneLine({ lines });
  const films = [{ id: 1, keys: ['x', 'a'], title: 'A' }, { id: 2, keys: ['b'], title: 'B' }, { id: 3, keys: ['none'], title: 'C' }];
  assert.equal(next(films, { langs: ['sv'], not: new Set([2]) }).line, text.a);
  assert.equal(next(films, { langs: ['sv'], not: new Set([1]) }).film.id, 2);
  assert.ok(next(films, { not: new Set([1, 2, 3]) })); // been through them all: round again
  assert.equal(next([films[2]]), null);
  // A big library where hardly anything has subtitles saved: the one that does is still found, and again once it has been shown.
  const many = [...Array.from({ length: 900 }, (_, i) => ({ id: 100 + i, keys: ['none'], title: 'N' })), films[1]];
  assert.equal(next(many).film.id, 2);
  assert.equal(next(many, { not: new Set([2]) }).film.id, 2);
});
test('one line: only films they haven’t seen', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE watch_log (user_id, title_key, seconds, finished); CREATE TABLE ratings (user_id, title_key, value)');
  const log = db.prepare('INSERT INTO watch_log VALUES (?, ?, ?, ?)');
  log.run(1, 'movie:1', 900, 0); log.run(1, 'movie:1', 900, 0); log.run(1, 'movie:2', 60, 0); log.run(2, 'movie:3', 9000, 1);
  db.prepare('INSERT INTO ratings VALUES (1, ?, 1)').run('movie:4');
  const f = (tmdbId, more = {}) => ({ tmdbId, mediaKey: `k${tmdbId}`, title: `T${tmdbId}`, ...more });
  const view = { items: [f(1), f(2), f(6, { season: 1 }), f(null)], server: [f(3), f(4), f(5), f(2, { mediaKey: 'other copy' })] };
  const films = unseenFilms(view, db, 1, { skip: new Set(['movie:5']) });
  assert.deepEqual(films.map((x) => [x.id, x.keys]), [[2, ['k2', 'other copy']], [3, ['k3']]]);
});

test('phone keyboard: what’s typed reaches the TV that has Search open', async () => {
  const told = [];
  const type = createTvType({ waitMs: 1000, graceMs: 30, changed: (id) => told.push(id) });
  const ask = type.listen('tv1', { userId: 1, name: 'LG TV' }, { q: 'ma' });
  const [tv] = type.typing(1);
  assert.deepEqual([tv.name, tv.q, type.typing(2)], ['LG TV', 'ma', []]);
  assert.equal(type.type(2, tv.id, 'x'), false); // somebody else's TV
  assert.equal(type.type(1, tv.id, 'mat'), true);
  const { typed } = await ask;
  assert.equal(typed.text, 'mat');
  // Two more letters before it asked again: only the last text is left, and it isn't said twice.
  type.type(1, tv.id, 'matr'); type.type(1, tv.id, 'matri');
  const second = await type.listen('tv1', { userId: 1 }, { q: 'mat', got: typed.id });
  assert.equal(second.typed.text, 'matri');
  const third = type.listen('tv1', { userId: 1 }, { q: 'matri', got: second.typed.id });
  assert.deepEqual(told, [1]);
  type.done('tv1', 1);
  assert.equal((await third).typed, null);
  assert.deepEqual([told, type.typing(1), type.type(1, tv.id, 'x')], [[1, 1], [], false]);
});
test('phone keyboard: a TV that stops asking, or another profile, ends it', async () => {
  const told = [];
  const type = createTvType({ waitMs: 1000, graceMs: 20, changed: (id) => told.push(id) });
  let hangUp;
  const gone = type.listen('tv1', { userId: 1 }, { onGone: (fn) => { hangUp = fn; } });
  hangUp();
  await gone;
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual([type.typing(1), told], [[], [1, 1]]);
  const one = type.listen('tv1', { userId: 1 });
  type.listen('tv1', { userId: 2 });
  await one;
  assert.deepEqual([type.typing(1).length, type.typing(2).length], [0, 1]);
  type.close();
  assert.equal(cleanTyped(' a\n\u0000 b'.padEnd(200, 'c')).length, 60);
});
test('the gateway lets the TV ask, and View as TV never counts as one', () => {
  assert.ok(gatewayAllows('/api/tv/type') && gatewayAllows('/api/tv/line') && !gatewayAllows('/api/tv/typing'));
  assert.equal(guard('GET', '/api/tv/type', 'no').status, 404);
  assert.equal(guard('GET', '/api/tv/line', 'no'), null);
});
