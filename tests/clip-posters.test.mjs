import test from 'node:test';
import assert from 'node:assert/strict';
import { sameGame, cleanGameName } from '../src/clips.js';

test('game folder names read like game names', () => {
  assert.equal(cleanGameName('Counter-Strike-2'), 'Counter Strike 2');
  assert.equal(cleanGameName('Americas-VIctory-0-fps-3504-1-ms-frame'), 'Americas VIctory');
  assert.equal(cleanGameName('Grand-Theft-Auto-VI'), 'Grand Theft Auto VI');
});

test('store names match the game, editions allowed, sequels not', () => {
  assert.equal(sameGame('Counter Strike 2', 'Counter-Strike 2'), 2);
  assert.equal(sameGame('Grand Theft Auto V', 'Grand Theft Auto V Enhanced'), 1);
  assert.equal(sameGame('Grand Theft Auto V', 'Grand Theft Auto VI'), false);
  assert.equal(sameGame('Counter Strike 2', 'Counter-Strike 2 Soundtrack'), 0);
  assert.equal(sameGame('Desktop', 'Desktop Explorer'), 0);
});
