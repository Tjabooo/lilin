// Library show names -> TMDB shows (shows.js groupShows).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initShows, groupShows, knownShow, knownLanguage } from '../src/shows.js';
import { preferredAudio } from '../src/audio-pref.js';

const RESULTS = {
  'Would I Lie To You US': [{ id: 4775, name: 'Would I Lie to You?', origin_country: ['GB'], first_air_date: '2007-06-16' }],
  'Would I Lie To You': [
    { id: 4775, name: 'Would I Lie to You?', origin_country: ['GB'], first_air_date: '2007-06-16' },
    { id: 200709, name: 'Would I Lie to You?', origin_country: ['US'], first_air_date: '2022-09-01' },
  ],
  'The Office US': [{ id: 2316, name: 'The Office', origin_country: ['US'], first_air_date: '2005-03-24' }],
  'This Is Us': [{ id: 67136, name: 'This Is Us', origin_country: ['US'], first_air_date: '2016-09-20' }],
};

test('a country after the name picks that country’s show (Would I Lie To You US)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-shows-'));
  try {
    fs.writeFileSync(path.join(dir, '.lilin-shows.json'), JSON.stringify({
      // Picked before countries counted: looked up again.
      names: { 'wouldilietoyouus|': { id: 4775, at: Date.now() } },
    }));
    initShows({ dataDir: dir });
    const asked = [];
    const tmdb = async (endpoint, params = {}) => {
      if (endpoint === '/search/tv') { asked.push(params.query); return { results: RESULTS[params.query] || [] }; }
      const id = Number(/^\/tv\/(\d+)/.exec(endpoint)?.[1]);
      if (/\/season\//.test(endpoint)) return { episodes: [{ episode_number: 1, name: 'One' }] };
      const r = Object.values(RESULTS).flat().find((x) => x.id === id);
      return { id, name: r?.name, first_air_date: r?.first_air_date, seasons: [{ season_number: 1, episode_count: 8 }] };
    };
    const items = [
      { id: 'a', title: 'Would I Lie To You US', season: 1, episode: 1 },
      { id: 'b', title: 'The Office US', season: 1, episode: 1 },
      { id: 'c', title: 'This Is Us', season: 1, episode: 1 },
    ];
    const { showOf } = await groupShows(items, tmdb, { wait: 5000 });
    assert.equal(showOf.get('a').show, 'tv-200709');
    assert.equal(showOf.get('b').show, 'tv-2316', 'TMDB’s own name with the country');
    assert.equal(showOf.get('c').show, 'tv-67136');
    assert.ok(asked.includes('Would I Lie To You US'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a show’s language is known without TMDB, so an Italian dub first never starts an English show', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-shows-'));
  try {
    fs.writeFileSync(path.join(dir, '.lilin-shows.json'), JSON.stringify({
      names: { 'harrypotter|': { id: 224377, at: Date.now() } }, shows: { 224377: { id: 224377, title: 'Harry Potter', language: 'en', at: Date.now() } },
    }));
    initShows({ dataDir: dir });
    const original = knownLanguage(knownShow('Harry Potter', null)?.id);
    assert.equal(original, 'en');
    const tracks = [{ index: 1, language: 'ita', default: true }, { index: 2, language: 'ita' }, { index: 3, language: 'eng' }];
    assert.equal(preferredAudio(tracks, { original })?.index, 3);
    assert.equal(knownLanguage(1), null);
    assert.equal(knownLanguage(null), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
