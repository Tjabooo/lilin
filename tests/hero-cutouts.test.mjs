// The wave behind the people on Discover's big pictures (src/hero-cutouts.js): which picture a title gets, and that a
// title never has a wave before its picture has been looked at.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { choose, createHeroCutouts, nameOf, PICTURES } from '../src/hero-cutouts.js';

const pic = (n) => `https://image.tmdb.org/t/p/w780/${n}.jpg`;
const grades = (map) => (url) => map[url.match(/(\w+)\.jpg$/)[1]] && { grade: map[url.match(/(\w+)\.jpg$/)[1]] };

test('the best liked picture that works wins; a faded one only when none is clean', () => {
  const urls = ['a', 'b', 'c'].map(pic);
  assert.equal(choose(urls, grades({ a: 'clean' })).pick.url, pic('a'));
  assert.equal(choose(urls, grades({ a: 'none', b: 'clean' })).pick.url, pic('b'));
  assert.equal(choose(urls, grades({ a: 'faded', b: 'none', c: 'clean' })).pick.url, pic('c'));
  assert.equal(choose(urls, grades({ a: 'none', b: 'faded', c: 'none' })).pick.url, pic('b'));
  assert.equal(choose(urls, grades({ a: 'scene' })).pick.url, pic('a'));
  assert.equal(choose(urls, grades({ a: 'none', b: 'scene', c: 'faded' })).pick.url, pic('c'));
  assert.equal(choose(urls, grades({ a: 'none', b: 'scene', c: 'none' })).pick.url, pic('b'));
  assert.deepEqual(choose(urls, grades({ a: 'none', b: 'none', c: 'none' })), { pick: null, todo: false });
  assert.deepEqual(choose(urls, grades({ a: 'faded', b: 'none' })), { pick: null, todo: true });
});

function setup(answer, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-'));
  const asked = [];
  const hero = createHeroCutouts({ dir, python: 'python', models: 'm', retryMs: 1e6, freeMemory: () => 64 * 1024 ** 3,
    fetchImpl: async (url) => { asked.push(url); return new Response('jpg'); },
    run: async ({ ask }) => ask.jobs.flatMap((job) => {
      const out = [];
      for (const p of job) { const r = { name: p.name, ...answer(p.name) }; out.push(r); if (r.grade !== 'none') fs.writeFileSync(path.join(dir, `${p.name}.webp`), 'x'); if (r.grade === 'clean') break; }
      return out;
    }), ...extra });
  return { hero, dir, asked };
}

test('no wave until the picture has been looked at, then its cut-out and the picture it belongs to', async () => {
  const { hero, asked } = setup((name) => ({ grade: name === nameOf(pic('b')) ? 'clean' : 'none', dark: true }));
  const t = { id: 1, type: 'tv', backdrop: pic('a') };
  assert.equal(hero.dress(t, [pic('a'), pic('b')]).cut, undefined);
  await hero.idle();
  const done = hero.dress(t, [pic('a'), pic('b')]);
  assert.equal(done.backdrop, pic('b'));
  assert.deepEqual(done.cut, { src: `/api/hero-cut/${nameOf(pic('b'))}.webp`, dark: true });
  assert.ok(asked.every((u) => u.includes('/w1280/')));
  assert.ok(hero.file(`${nameOf(pic('b'))}.webp`));
  assert.equal(hero.file(`${nameOf(pic('a'))}.webp`), null);
  assert.equal(hero.file('../index.json'), null);
});

test('nothing works: the best liked picture stays, without a wave', async () => {
  const { hero } = setup(() => ({ grade: 'none' }));
  const t = { id: 1, backdrop: pic('p0') }, urls = Array.from({ length: 9 }, (_, i) => pic(`p${i}`));
  hero.dress(t, urls); await hero.idle();
  assert.deepEqual(hero.dress(t, urls), t);
  assert.equal(hero.size(), 0);
  assert.equal(PICTURES, 6);
});

test('off without HERO_CUTOUT_PYTHON; waits when memory is short', async () => {
  const off = createHeroCutouts({ dir: '/nonexistent', python: null, models: '' });
  const t = { id: 1, backdrop: pic('a') };
  assert.equal(off.dress(t, [pic('a')]), t);
  let ran = false;
  const { hero } = setup(() => ({ grade: 'clean' }), { freeMemory: () => 1024 ** 3, run: async () => { ran = true; return []; } });
  hero.dress(t, [pic('a')]); await hero.idle();
  assert.equal(ran, false);
  assert.equal(hero.size(), 1);
});
