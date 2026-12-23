// Search's "Plays instantly" rows: which titles on the server what was typed matches (public/search.js titleHas).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { titleHas } from '../public/search.js';

// app.js's own norm, read from the file so the two can't drift apart
const src = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const at = src.indexOf('const norm = (s) =>');
const norm = new Function(`${src.slice(at, src.indexOf(';', at) + 1)} return norm;`)();
const has = (title, q) => titleHas(title, norm(q).trim(), norm);

test('short real titles are found', () => {
  for (const [title, q] of [['Up', 'up'], ['It', 'it'], ['ER', 'er'], ['F1', 'f1'], ['E.T. the Extra-Terrestrial', 'et'], ['S.W.A.T.', 'swa'], ['9-1-1', '911'],
    ['The Fall Guy', 'guy'], ['Åsa-Nisse', 'åsa'], ['Dr. Strangelove', 'dr'], ['Lupin', 'up']]) assert.equal(has(title, q), true, `${q} in ${title}`);
});
test('a short word does not match across two words', () => {
  assert.equal(has('That Time I Got Reincarnated as a Slime', 'åsa'), false);
  assert.equal(has('Lost in Translation', 'ntr'), false);
});
test('longer searches still ignore spaces and dots', () => {
  assert.equal(has('Spider Man', 'spiderman'), true);
  assert.equal(has('That Time I Got Reincarnated as a Slime', 'asaslime'), true);
  assert.equal(has('Gilmore Girls', 'bleach'), false);
});
