import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as reviews from '../src/reviews.js';
import * as profiles from '../src/profiles.js';
import * as friends from '../src/friends.js';
import * as lists from '../src/lists.js';
import * as lb from '../src/letterboxd.js';
import * as anime from '../src/anime-lists.js';
import * as mdl from '../src/mdl.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-mdl-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  reviews.initReviews();
  friends.initFriends();
  profiles.initProfiles();
  lb.initLetterboxd();
  lists.initLists();
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  return { ebi: make('ebi@example.test', 'ebi'), anna: make('anna@example.test', 'Anna') };
}

// The two looks of a public list, cut down to what the reader uses (same markup as mydramalist.com, 2026-12).
const legacyRow = (id, title, { country = 'South Korea', year = 2024, type = 'Drama', score = '0.0', seen = 16, total = 16 } = {}) => `<tr id="ml${id}">
  <th class="mdl-style-col-num order hidden-sm-down">1</th>
  <td class="mdl-style-col-title sort1"> <a title="${title}" class="title text-primary _600" data-info="title:${id}" target="_blank" href="/${id}-slug"><span>${title}</span></a></td>
  <td class="mdl-style-col-country sort2 hidden-sm-down" abbr="3">${country}</td>
  <td class="mdl-style-col-year sort3 hidden-sm-down" abbr="${year}">${year}</td>
  <td class="mdl-style-col-type sort4 hidden-sm-down" abbr="68">${type}</td>
  <td class="mdl-style-col-score sort5" abbr="0"> <span class="rating"><span class="fill" style="width:0%;"></span></span> <span class="score">${score}</span></td>
  <td class="mdl-style-col-progress sort6"> <span class="episode-seen">${seen}</span>/<span class="episode-total">${total}</span> </td></tr>`;
const legacyList = (n, label, rows, days) => `<div class="mdl-style-list mdl-style-list-${n} box"><h3 class="mdl-style-list-label">${label}</h3>
  <table><tbody>${rows.join('')}</tbody></table>
  <div class="mdl-style-list-footer box-footer b-t list-statistics"><label class="mdl-style-days"><span class="name">Days</span><span class="cnt">${days}</span></label></div></div>`;
const legacyPage = (lists) => `<html><head><title>ebi's Drama List - MyDramaList</title></head><body>${lists.join('')}</body></html>`;

const modernRow = (id, title, status, { updated = '', finished = '', score = '0.0', seen = 0, total = 12, type = 'Drama' } = {}) => `<tr id="ml${id}">
  <td class="msv2-i-num msv2-item--pos">1</td>
  <td class="msv2-i-title text-justify-left"><div class="msv2-item--cover"><img data-src="https://i.mydramalist.com/Ab${id}_4t.jpg" src="https://i.mydramalist.com/Ab${id}_4t.jpg" class="img-responsive lazy"></div>
  <div class="msv2-item--title"><a title="${title}" class="title" data-info="title:${id}" target="_blank" href="/${id}-slug"><span>${title}</span></a></div></td>
  <td class="msv2-i-status">${status}</td><td class="msv2-i-country">China</td><td class="msv2-i-year">2025</td><td class="msv2-i-type">${type}</td>
  <td class="msv2-i-score"><span class="score">${score}</span></td>
  <td class="msv2-i-progress"><span class="num-seen episode-seen">${seen}</span>/<span class="num-total">${total}</span></td>
  <td class="msv2-i-finished">${finished}</td><td class="msv2-i-updated">${updated}</td></tr>`;
const modernShell = `<html><head><title>ebi's Drama List - MyDramaList</title></head><body><script>window.dramalist_json = {"username":"ebi"};</script>
  <table class="msv2-table table is-view-mode"><tbody></tbody></table></body></html>`;

test('legacy lists: a table per status, On-hold and the footer days; Undecided is left out', () => {
  const html = legacyPage([
    legacyList(1, 'Watching', [legacyRow(1, 'Ashes &amp; Crown', { seen: 9, total: 24, country: 'China' })], '1.5'),
    legacyList(2, 'Completed', [legacyRow(2, 'Alchemy of Souls', { score: '9.0' }), legacyRow(3, 'A Movie', { type: 'Movie', seen: 1, total: 1 })], '3.25'),
    legacyList(3, 'On-hold', [legacyRow(4, 'Paused One')], '0'),
    legacyList(4, 'Undecided', [legacyRow(5, 'Maybe')], '0'),
  ]);
  assert.equal(mdl.isModern(html), false);
  const { rows, days } = mdl.parseLegacy(html);
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [[1, 'watching'], [2, 'completed'], [3, 'completed'], [4, 'paused']]);
  assert.equal(days, 4.8);
  assert.deepEqual({ ...rows[0] }, { id: 1, title: 'Ashes & Crown', url: 'https://mydramalist.com/1-slug', cover: null, country: 'China', year: 2024, type: 'Drama',
    score: 0, progress: 9, episodes: 24, status: 'watching', updated: 0, finished: 0 });
  assert.equal(rows[1].score, 9);
});

test('modern lists: every page through the POST, newest first, with dates and covers', async () => {
  const pages = [
    Array.from({ length: 100 }, (_, i) => modernRow(1000 + i, `Show ${i}`, i === 0 ? 'Watching' : i === 1 ? 'Completed' : 'Plan to Watch',
      { updated: i === 0 ? '05-12-2026' : '01-01-2025', finished: i === 1 ? '12-10-2026' : '', score: i === 1 ? '8.5' : '0.0', seen: i < 2 ? 6 : 0 })).join(''),
    modernRow(2000, 'Last One', 'Dropped', { updated: '02-02-2024', seen: 3 }),
  ];
  const asked = [];
  const get = async (u, { post } = {}) => {
    asked.push(post ? post.page : 'get');
    return post ? `<table class="msv2-table"><tbody>${pages[post.page - 1] || ''}</tbody></table>` : modernShell;
  };
  const got = await mdl.readRows('ebi', { get });
  assert.deepEqual(asked, ['get', 1, 2]);
  assert.equal(got.modern, true);
  assert.equal(got.rows.length, 101);
  const [first, second] = got.rows;
  assert.equal(first.status, 'watching');
  assert.equal(first.cover, 'https://i.mydramalist.com/Ab1000_4t.jpg');
  assert.equal(first.updated, Date.UTC(2026, 11, 5, 12));
  assert.equal(second.finished, Date.UTC(2026, 9, 12, 12));
  assert.equal(got.rows.at(-1).status, 'dropped');
  // the POST asks for the dates, newest change first
  let body;
  await mdl.readRows('ebi', { get: async (u, o = {}) => { if (o.post) body = o.post; return o.post ? '' : modernShell; } });
  assert.equal(body.sort_by, 'updated');
  assert.equal(body.settings.show_last_updated, true);
});

test('a page that is no drama list is a wrong name', async () => {
  await assert.rejects(mdl.readRows('nobody', { get: async () => '<html><title>Oops</title></html>' }), /no MyDramaList user/);
});

test('TMDB matching: same country, the year, an exact name first', async () => {
  const calls = [];
  const tmdb = async (endpoint, params) => {
    calls.push([endpoint, params.first_air_date_year || params.year || null]);
    if (endpoint === '/search/tv' && params.first_air_date_year) return { results: [
      { id: 1, name: 'Alchemy of Souls', origin_country: ['US'], original_language: 'en', first_air_date: '2022-06-18', poster_path: '/us.jpg' },
      { id: 2, name: 'Alchemy of Souls: Light and Shadow', origin_country: ['KR'], original_language: 'ko', first_air_date: '2022-12-10', vote_count: 50 },
      { id: 3, name: 'Alchemy of Souls', origin_country: ['KR'], original_language: 'ko', first_air_date: '2022-06-18', poster_path: '/kr.jpg', vote_count: 10 },
    ] };
    return { results: [] };
  };
  assert.deepEqual(await mdl.matchRow({ title: 'Alchemy of Souls', country: 'South Korea', year: 2022, type: 'Drama' }, tmdb), { key: 'tv:3', poster: '/kr.jpg' });
  // nothing from its country: no match (after a second try without the year)
  calls.length = 0;
  assert.equal(await mdl.matchRow({ title: 'Nothing', country: 'Japan', year: 2020, type: 'Movie' }, tmdb), null);
  assert.deepEqual(calls, [['/search/movie', '2020'], ['/search/movie', null]]);
});

test('a linked MyDramaList: shelves, numbers, TMDB keys and posters, its own Dramas section', async () => {
  const { ebi, anna } = setup();
  const row = (id, title, status, o = {}) => ({ id, title, url: `https://mydramalist.com/${id}-x`, cover: null, country: 'South Korea', year: 2024, type: 'Drama',
    score: 0, progress: 0, episodes: 16, status, updated: 0, finished: 0, ...o });
  const rows = [row(1, 'Watching A', 'watching', { progress: 4 }), row(2, 'Done Low', 'completed', { score: 6, progress: 16 }),
    row(3, 'Done High', 'completed', { score: 9, progress: 16 }), row(4, 'Later', 'planning', { progress: 0 })];
  const tmdb = async (endpoint, params) => ({ results: params.query === 'Done High' ? [{ id: 77, name: 'Done High', origin_country: ['KR'], first_air_date: '2024-01-01', poster_path: '/dh.jpg' }] : [] });
  const readers = { mdl: (u, o = {}) => anime.readMdl(u, { ...o, rows: async () => ({ rows, days: 2.5, modern: false }), match: (r, m = {}) => mdl.matchRows(r, { ...m, tmdb }) }) };
  await assert.rejects(anime.link(ebi.id, 'mdl', 'empty', { readers: { mdl: (u) => anime.readMdl(u, { rows: async () => ({ rows: [], days: null, modern: false }), match: async () => 0 }) } }), /empty or private/);
  assert.equal(anime.cleanUsername('https://mydramalist.com/profile/ebi_cat'), 'ebi_cat');
  await anime.link(ebi.id, 'mdl', 'https://mydramalist.com/dramalist/ebi_cat', { readers });
  const [a] = anime.viewOf(ebi.id);
  assert.equal(a.name, 'MyDramaList');
  assert.equal(a.url, 'https://mydramalist.com/dramalist/ebi_cat');
  assert.equal(a.order, 'score'); // no dates on a legacy list: the second shelf is top rated
  assert.deepEqual(a.stats, { completed: 2, episodes: 36, days: 2.5, mean: 7.5 });
  assert.deepEqual(a.watching.map((e) => e.title), ['Watching A']);
  assert.deepEqual(a.finished.map((e) => e.title), ['Done High', 'Done Low']);
  assert.equal(a.finished[0].key, 'tv:77');
  assert.equal(a.finished[0].cover, 'https://image.tmdb.org/t/p/w342/dh.jpg');
  assert.equal(a.finished[1].key, undefined);
  // the full list, when shown: no dates, TMDB's small poster
  await anime.setShowFull(ebi.id, 'mdl', true, { readers });
  const full = anime.fullListOf(ebi.id, 'mdl');
  assert.equal(full.entries.length, 4);
  assert.equal(full.entries.find((e) => e.t === 'Done High').c, 'https://image.tmdb.org/t/p/w92/dh.jpg');
  // it shows under Dramas: switching Anime off keeps it, switching Dramas off hides it
  profiles.save(ebi, { visibility: 'public' });
  profiles.save(ebi, { sections: profiles.view(ebi, ebi).sections.map((s) => ({ ...s, on: s.id !== 'anime' })) });
  assert.equal(profiles.view(anna, ebi).anime[0].stats.completed, 2);
  profiles.save(ebi, { sections: profiles.view(ebi, ebi).sections.map((s) => ({ ...s, on: s.id !== 'dramas' })) });
  assert.equal(profiles.view(anna, ebi).anime[0].stats, null);
});
