import test from 'node:test';
import assert from 'node:assert/strict';
import { niceTitle, alTitle } from '../src/comic-titles.js';
import { rhythmOf } from '../src/manga.js';

test('titles get their capitals back, stylised ones stay as they are', () => {
  assert.equal(niceTitle('My Wife Is from a thousand Years ago'), 'My Wife Is from a Thousand Years Ago');
  assert.equal(niceTitle('Majutsu wo Kiwamete Tabi ni Deta Tensei Kenja'), 'Majutsu wo Kiwamete Tabi ni Deta Tensei Kenja');
  for (const t of ['orange', 'WIND BREAKER', 'Fly Me to the Moon', 'fly me to the moon']) assert.equal(niceTitle(t), t);
});

test('an AniList series without an English title shows an English synonym, not romanized Korean', () => {
  assert.equal(alTitle({ title: { romaji: 'Hugyejaneun Moreugetgo Healing-ina Haryeomnida' }, synonyms: ["To Hell with Being Heir, I'm going to Heal"] }), "To Hell with Being Heir, I'm Going to Heal");
  assert.equal(alTitle({ title: { romaji: 'Oyasumi Punpun' }, synonyms: ['Goodnight Punpun'] }), 'Goodnight Punpun');
  assert.equal(alTitle({ title: { english: 'Attack on Titan', romaji: 'Shingeki no Kyojin' } }), 'Attack on Titan');
  assert.equal(alTitle({ title: { romaji: 'Yotsuba to!' }, synonyms: [] }), 'Yotsuba to!');
});

test('a weekly series gets its weekday; scattered or bulk-dated ones get none', () => {
  const D = 86400000, now = new Date(2026, 11, 15, 12).getTime();
  const weekly = [1, 8, 15, 22, 29].map((n) => ({ uploadDate: now - n * D }));
  assert.equal(rhythmOf(weekly, now).day, new Date(now - D).getDay());
  assert.equal(rhythmOf(weekly.slice(0, 3), now), null);
  assert.equal(rhythmOf([1, 3, 4, 9, 12, 13].map((n) => ({ uploadDate: now - n * D })), now), null);
  assert.equal(rhythmOf(Array.from({ length: 30 }, () => ({ uploadDate: now - 2 * D })), now), null);
});
