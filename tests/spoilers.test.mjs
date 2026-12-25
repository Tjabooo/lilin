// spoilers: where the spoiler shield draws its line (public/spoilers.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, levelOf, watchedFront, nextAfter, shieldFor, createSpoilers } from '../public/spoilers.js';

const S = (number, count, first = 1) => ({ number, count, first });
const twoSeasons = [S(1, 8), S(2, 10)];

test('the setting: on by default, names too or off when chosen, nonsense is on', () => {
  assert.deepEqual(LEVELS, ['on', 'titles', 'off']);
  assert.equal(levelOf({}), 'off');
  assert.equal(levelOf(undefined), 'off');
  assert.equal(levelOf({ spoilers: 'titles' }), 'titles');
  assert.equal(levelOf({ spoilers: 'off' }), 'off');
  assert.equal(levelOf({ spoilers: 'everything' }), 'off');
});

test('the furthest episode finished: ticks and the last finished one, specials aside', () => {
  assert.equal(watchedFront([], null), null);
  assert.deepEqual(watchedFront(['1:1', '1:3', '1:2'], null), { season: 1, episode: 3 });
  assert.deepEqual(watchedFront(['1:8'], { season: 2, episode: 1 }), { season: 2, episode: 1 });
  // a rewatch moved "last finished" back: the ticks still know how far they got
  assert.deepEqual(watchedFront(['1:1', '2:4'], { season: 1, episode: 2 }), { season: 2, episode: 4 });
  assert.equal(watchedFront(['0:3'], { season: 0, episode: 3 }), null); // only a special: not started on the story
  assert.equal(watchedFront(['x', '1:'], null), null);
});

test('the next episode: the next number, the next season after a finale, the first when nothing is finished', () => {
  assert.deepEqual(nextAfter(null, twoSeasons), { season: 1, episode: 1 });
  assert.deepEqual(nextAfter({ season: 1, episode: 3 }, twoSeasons), { season: 1, episode: 4 });
  assert.deepEqual(nextAfter({ season: 1, episode: 8 }, twoSeasons), { season: 2, episode: 1 });
  // the season's length isn't known (TMDB hasn't answered): the next number, never a guess at the next season
  assert.deepEqual(nextAfter({ season: 1, episode: 8 }, []), { season: 1, episode: 9 });
  // the very last episode anyone knows of
  assert.deepEqual(nextAfter({ season: 2, episode: 10 }, twoSeasons), { season: 2, episode: 11 });
  // an anime counted straight through: season 2 is episodes 13 to 24
  assert.deepEqual(nextAfter({ season: 1, episode: 12 }, [S(1, 12), S(2, 12, 13)]), { season: 2, episode: 13 });
  assert.deepEqual(nextAfter(null, [S(0, 4), S(3, 6, 40)]), { season: 3, episode: 40 }); // specials never start a show
  // Skip filler: the next one that isn't passed over
  assert.deepEqual(nextAfter({ season: 1, episode: 3 }, twoSeasons, (s, e) => s === 1 && (e === 4 || e === 5)), { season: 1, episode: 6 });
  assert.deepEqual(nextAfter({ season: 1, episode: 6 }, twoSeasons, (s, e) => s === 1 && e >= 7), { season: 2, episode: 1 });
});

test('a show you haven’t started hides nothing', () => {
  const shield = shieldFor({ seen: [], finished: null, partial: [], seasons: twoSeasons });
  assert.equal(shield.started, false);
  for (const [s, e] of [[1, 1], [1, 8], [2, 10]]) assert.equal(shield.hidden(s, e), false);
});

test('the line: watched ones and the next one show, everything after is hidden', () => {
  const shield = shieldFor({ seen: ['1:1', '1:2', '1:3'], finished: { season: 1, episode: 3 }, seasons: twoSeasons });
  assert.equal(shield.started, true);
  assert.deepEqual(shield.next, { season: 1, episode: 4 });
  assert.equal(shield.hidden(1, 1), false);
  assert.equal(shield.hidden(1, 3), false);
  assert.equal(shield.hidden(1, 4), false, 'the next episode stays visible');
  assert.equal(shield.hidden(1, 5), true);
  assert.equal(shield.hidden(2, 1), true);
  assert.equal(shield.hidden(0, 2), false, 'specials are never hidden');
  assert.equal(shield.hidden(1, null), false, 'a file without an episode number');
});

test('after a season finale the next season’s first episode is the next one', () => {
  const shield = shieldFor({ seen: ['1:7', '1:8'], finished: { season: 1, episode: 8 }, seasons: twoSeasons });
  assert.equal(shield.hidden(2, 1), false);
  assert.equal(shield.hidden(2, 2), true);
  // without the season's length the first of season 2 can't be told from a later one: hidden until it's known
  assert.equal(shieldFor({ seen: ['1:8'], seasons: [] }).hidden(2, 1), true);
});

test('partway through an episode: it shows, the ones after it don’t', () => {
  // nothing finished yet, 20 minutes into the first one
  const first = shieldFor({ seen: [], partial: [{ season: 1, episode: 1 }], seasons: twoSeasons });
  assert.equal(first.started, true);
  assert.equal(first.hidden(1, 1), false);
  assert.equal(first.hidden(1, 2), true);
  // finished 1-3, peeked at 6: 4 is next, 6 is open, 5 and 7 stay shut (a peek doesn't move the line)
  const peek = shieldFor({ seen: ['1:1', '1:2', '1:3'], partial: [{ season: 1, episode: 6 }], seasons: twoSeasons });
  assert.deepEqual([4, 5, 6, 7].map((e) => peek.hidden(1, e)), [false, true, false, true]);
});

test('watching out of order: the furthest finished episode sets the line', () => {
  const shield = shieldFor({ seen: ['1:1', '1:5'], finished: { season: 1, episode: 1 }, seasons: twoSeasons });
  assert.deepEqual([2, 5, 6, 7].map((e) => shield.hidden(1, e)), [false, false, false, true]);
});

test('the episode playing now counts as reached (Up next), and filler passed over isn’t a gap', () => {
  const playing = shieldFor({ seen: ['1:1'], finished: { season: 1, episode: 1 }, current: { season: 1, episode: 4 }, seasons: twoSeasons });
  assert.equal(playing.hidden(1, 5), false); // straight after what's playing
  assert.equal(playing.hidden(1, 7), true);  // 5 and 6 aren't on the server: Up next would jump ahead
  const filler = shieldFor({ seen: ['1:3'], seasons: twoSeasons, skip: (s, e) => e === 4 || e === 5 });
  assert.equal(filler.hidden(1, 6), false);
  assert.equal(filler.hidden(1, 7), true);
});

// ---------- on the page (no DOM needed for the decisions) ----------
function harness(settings, facts) {
  const store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const spoilers = createSpoilers({ h: () => ({}), icon: () => ({}), prefs: () => settings, saveMe: async () => {}, select: () => ({}), facts: () => facts });
  return { spoilers, store };
}

test('a view says what is hidden for the setting, and a tap shows one episode for the visit', () => {
  const facts = { seen: ['1:1', '1:2'], finished: { season: 1, episode: 2 }, partial: [], seasons: twoSeasons };
  const { spoilers, store } = harness({ spoilers: 'on' }, facts);
  const view = spoilers.view('tv:1399');
  assert.equal(view.started, true);
  assert.equal(view.hides(1, 3), false);
  assert.deepEqual(view.hides(1, 4), { title: false }, 'pictures and descriptions by default, names stay');
  view.reveal(1, 4);
  assert.equal(spoilers.view('tv:1399').hides(1, 4), false, 'shown by a tap');
  assert.deepEqual(spoilers.view('tv:1399').hides(1, 5), { title: false }, 'only that one');
  assert.deepEqual(JSON.parse(store.get('lilin:spoilers-shown')), ['tv:1399|1:4']);
  assert.deepEqual(spoilers.view('tv:42').hides(1, 4), { title: false }, 'another show keeps its own');

  assert.deepEqual(harness({ spoilers: 'titles' }, facts).spoilers.view('tv:1399').hides(1, 5), { title: true });
  const off = harness({ spoilers: 'off' }, facts).spoilers;
  assert.equal(off.on(), false);
  assert.equal(off.view('tv:1399').hides(1, 5), false);
  assert.equal(harness({}, facts).spoilers.view(null).hides(1, 5), false, 'a show Lilin can’t name hides nothing');
  assert.equal(harness({}, facts).spoilers.view('movie:603').hides(1, 5), false);
  delete globalThis.sessionStorage;
});
