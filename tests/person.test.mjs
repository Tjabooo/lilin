import test from 'node:test';
import assert from 'node:assert/strict';
import { sentences, shortBio, ageText, actingCredits, personPage } from '../src/person.js';

const map = (x, type) => ({ id: x.id, type, title: x.title || x.name });
const film = (id, votes, more = {}) => ({ media_type: 'movie', id, title: `Film ${id}`, poster_path: '/p.jpg', vote_count: votes, order: 1, character: `Part ${id}`, genre_ids: [18], ...more });

test('sentences: initials and short words end nothing', () => {
  assert.deepEqual(sentences('She was in K.C. Undercover. Robert Downey Jr. was not. Dr. Who? Yes.'),
    ['She was in K.C. Undercover.', 'Robert Downey Jr. was not.', 'Dr. Who?', 'Yes.']);
});

test('shortBio: whole sentences, no birth date, no Wikipedia notice', () => {
  const bio = 'From Wikipedia, the free encyclopedia.\n\nAnna Berg (born September 1, 1996), known as Berg, is an actress. She won a prize (2019).\n\nBorn in Umeå, she began as a dancer at the town theatre. '
    + 'X'.repeat(300) + '. Description above from the Wikipedia article Anna Berg, licensed under CC-BY-SA.';
  assert.equal(shortBio(bio), 'Anna Berg, known as Berg, is an actress. She won a prize. Born in Umeå, she began as a dancer at the town theatre.');
  assert.equal(shortBio(null), '');
  assert.equal(shortBio('Anna Berg (Swedish: [ˈanːa]; née Lund) is an actress.'), 'Anna Berg (Swedish: [ˈanːa]; née Lund) is an actress.');
});

test('ageText: before and after the birthday, after death, unknown', () => {
  const now = new Date(2026, 11, 25);
  assert.equal(ageText('1996-09-01', null, now), '30');
  assert.equal(ageText('1996-12-26', null, now), '29');
  assert.equal(ageText('1996-12-25', null, now), '30');
  assert.equal(ageText('1928-05-01', '2007-03-02', now), '1928–2007');
  assert.equal(ageText(null, null, now), '');
});

test('actingCredits: best known first, guests and doubles out, small parts last', () => {
  const list = actingCredits([
    film(1, 100), film(2, 900, { character: 'MJ (voice)' }), film(3, 5000, { character: 'Self - Guest' }), film(4, 5000, { genre_ids: [10767] }),
    film(5, 5000, { poster_path: null }), film(6, 5000, { adult: true }), film(7, 1000, { order: 40 }), film(2, 900, { order: 30, character: 'Extra' }),
    { media_type: 'tv', id: 1, name: 'Show 1', poster_path: '/p.jpg', vote_count: 500, episode_count: 20, character: 'Rue', genre_ids: [18] },
    { media_type: 'tv', id: 9, name: 'Show 9', poster_path: '/p.jpg', vote_count: 900, episode_count: 1, character: 'Nurse', genre_ids: [18] },
  ], map);
  assert.deepEqual(list.map((x) => `${x.type}:${x.id}:${x.role}`), ['movie:2:MJ', 'tv:1:Rue', 'movie:7:Part 7', 'movie:1:Part 1', 'tv:9:Nurse']);
});

test('actingCredits: the same part many times leaves room for the others', () => {
  const potter = [1, 2, 3, 4].map((n) => film(n, 1000 - n, { character: 'Harry Potter' }));
  const list = actingCredits([...potter, film(9, 300, { character: 'Walter' })], map);
  assert.deepEqual(list.map((x) => x.id), [1, 2, 9, 3, 4]);
});

test('personPage: English description when the language has none', () => {
  const p = personPage({ id: 5, name: 'A', biography: '', birthday: null, profile_path: '/a.jpg', known_for_department: 'Acting',
    translations: { translations: [{ iso_639_1: 'de', data: { biography: 'Nein.' } }, { iso_639_1: 'en', data: { biography: 'An actor.' } }] } }, map);
  assert.equal(p.bio, 'An actor.');
  assert.equal(p.photo, 'https://image.tmdb.org/t/p/h632/a.jpg');
  assert.deepEqual(p.credits, []);
});
