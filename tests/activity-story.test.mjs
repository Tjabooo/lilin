import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDownloadStories } from '../src/download-story.js';
import { initActivity, record, report } from '../src/activity.js';
import { joinStories, storyGroup, storySays, storyTags, storyRows } from '../public/activity-story.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-story-'));
const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);

test('a slow release swapped for another is one story, also after a restart', () => {
  const dir = tmp();
  let t = 1_800_000_000_000;
  const now = () => t;
  let st = createDownloadStories({ dataDir: dir, now });
  const id = st.begin();
  assert.equal(st.view(id).state, 'coming', 'still looking');
  st.added(id, A.toUpperCase(), 'Film.720p');
  st.ended(id, { outcome: 'started' });
  t += 60000;
  st.gone(A, 'slow', { speed: 0.1, need: 0.9 });
  assert.equal(st.of(A), id);
  st.added(id, B, 'Film.1080p');
  t += 600000;
  st.here(B, { at: t - 60000, size: 4e9 });
  st.here(B, { at: t, size: 1 });
  const check = (v) => {
    assert.equal(v.state, 'here'); assert.equal(v.at - v.asked, 600000); assert.equal(v.size, 4e9);
    assert.deepEqual(v.names, ['Film.1080p']); assert.equal(v.tries[0].why, 'slow'); assert.equal(v.tries[0].speed, 0.1);
  };
  check(st.view(id));
  st = createDownloadStories({ dataDir: dir, now });
  check(st.view(id));
});

test('how a story ends: parts, nothing found, dead, cancelled, already here', () => {
  let t = 1_800_000_000_000;
  const st = createDownloadStories({ now: () => t });
  const pack = st.begin(); st.added(pack, A, 'E1'); st.added(pack, B, 'E2'); st.here(A);
  assert.equal(st.view(pack).state, 'part');
  st.gone(A, 'cancelled');
  assert.equal(st.view(pack).done, 1, 'deleting a finished one later changes nothing');
  const none = st.begin(); st.ended(none, { outcome: 'none', message: 'Nobody.' });
  assert.equal(st.view(none).state, 'failed'); assert.equal(st.view(none).message, 'Nobody.');
  const dead = st.begin(); st.added(dead, C, 'X'); st.ended(dead, { outcome: 'started' }); st.gone(C, 'dead');
  assert.equal(st.view(dead).state, 'failed');
  const stop = st.begin(); st.added(stop, 'd'.repeat(40), 'X'); st.gone('d'.repeat(40), 'cancelled');
  assert.equal(st.view(stop).state, 'cancelled');
  const had = st.begin(); st.added(had, 'e'.repeat(40), 'X', { had: true });
  assert.equal(st.view(had).state, 'had');
  const svt = st.begin(); st.ended(svt, { outcome: 'started' });
  assert.equal(st.view(svt), null, 'it came another way');
  const lost = st.begin(); t += 2 * 3600000;
  assert.equal(st.view(lost), null, 'a search cut off by a restart says nothing');
});

test('a race keeps the sharp copy coming when it only gave way', () => {
  const st = createDownloadStories();
  const id = st.begin(); st.added(id, A, '4K');
  st.swapped(A, B, '1080p', { keep: true });
  assert.equal(st.view(id).files, 2);
  st.swapped(B, C, '720p', { speed: 0.2, need: 1 });
  assert.deepEqual(st.view(id).tries.map((x) => x.name), ['1080p']);
});

test('the feed tells swaps on the download’s own line, and the search looks everywhere, word by word', () => {
  const dir = tmp();
  const st = createDownloadStories({ dataDir: dir });
  initActivity({ dataDir: dir, storyFor: (id) => st.view(id), nameForUser: (u) => ({ 'e@x.test': 'Ebba' })[u] });
  const req = { headers: {} };
  const id = st.begin();
  record(req, 'download', 'The Fall', { user: 'e@x.test', meta: { job: id } });
  st.added(id, A, 'The.Fall.2006.YTS'); st.gone(A, 'dead'); st.added(id, B, 'The.Fall.2006.REMUX');
  record(req, 'slow', 'The.Fall.2006.YTS (no seeders)', { user: 'e@x.test', meta: { job: id } });
  record(req, 'slow', 'Other.Film (no seeders)', { user: 'e@x.test' });
  record(req, 'search', 'the fall', { user: 'o@x.test' });
  record(req, 'exit', 'Dune (2021)', { user: 'e@x.test', meta: { time: 5 } });
  assert.deepEqual(report().events.map((e) => e.action).sort(), ['download', 'exit', 'search', 'slow']);
  const only = (q) => report({ q }).events.map((e) => e.action);
  assert.deepEqual(only('ebba fall'), ['download']);
  assert.deepEqual(only('remux'), ['download'], 'by the release that came');
  assert.deepEqual(only('dune stopped'), ['exit'], 'by how the page words it');
  assert.deepEqual(only('dune fall'), []);
  assert.deepEqual(report({ actions: 'search' }).events.map((e) => e.action), ['search']);
  assert.deepEqual(report({ not: 'search,exit,slow' }).events.map((e) => e.action), ['download']);
  assert.equal(report({ actions: 'download' }).events[0].story.tries.length, 1);
});

test('the words on the line', () => {
  const s = { asked: 0, at: 720000, files: 1, done: 1, size: 4e9, names: ['R'], tries: [{ name: 'S', why: 'slow', speed: 0.1, need: 0.9 }], state: 'here' };
  assert.equal(storySays('Dune', s), 'downloaded Dune');
  assert.equal(storySays('Dune', null), 'started downloading Dune', 'lines from before stories');
  assert.deepEqual(storyTags(s).map((t) => t.text), ['took 12 min', '1 bad copy skipped']);
  const rows = storyRows(s, { clock: (ms) => `@${ms}`, bytes: (n) => `${n / 1e9} GB` });
  assert.deepEqual(rows.map((r) => r[1]), ['@0', '@720000, after 12 min', '4 GB', ['R'], ['S (too slow, 0.1 of 0.9 MB/s)']]);
  const two = joinStories([s, { ...s, at: null, state: 'coming', done: 0, size: null, tries: [], names: ['Q'] }]);
  assert.equal(two.state, 'part'); assert.equal(storyTags(two)[0].text, '1 of 2 here');
  assert.notEqual(storyGroup({ state: 'failed' }), storyGroup(s));
});
