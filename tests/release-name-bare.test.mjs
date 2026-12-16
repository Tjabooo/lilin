import test from 'node:test';
import assert from 'node:assert/strict';
import { parseName, bareEpisode } from '../src/release-name.js';

const shows = new Set(['Neon Genesis Evangelion']);
const isShow = (t) => shows.has(t);
const read = (name) => { const p = parseName(name, { allowEmpty: true }); return { ...p, ...bareEpisode(p, isShow) }; };

test('a known show with a bare number is that episode (Evangelion 02)', () => {
  const p = read('Neon Genesis Evangelion 02.mp4');
  assert.equal(p.title, 'Neon Genesis Evangelion');
  assert.equal(p.season, 1);
  assert.equal(p.episode, 2);
});

test('films and unknown names with a number stay titles', () => {
  for (const name of ['Ocean\'s 11 (2001).mkv', 'Toy Story 3.mkv', 'Some Show 04.mkv']) {
    const p = parseName(name, { allowEmpty: true });
    assert.equal(bareEpisode(p, isShow), null, name);
  }
});

test('names that already carry an episode are left alone', () => {
  const p = parseName('Neon Genesis Evangelion - 01 (Netflix 1080p).mkv', { allowEmpty: true });
  assert.equal(bareEpisode(p, isShow), null);
  assert.equal(p.episode, 1);
});
