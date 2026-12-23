// Room kept for rows that arrive late (public/held.js): sizes per person, width and design.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeld } from '../public/held.js';

function setup() {
  const data = new Map(), at = { user: 1, width: 390, skin: 'phase' };
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  return { at, data, held: createHeld({ user: () => at.user, skin: () => at.skin, width: () => at.width, storage: () => storage }) };
}

test('remembers sizes, and that nothing was there', () => {
  const { held } = setup();
  assert.equal(held.get('all/moods'), undefined);
  held.set({ 'all/moods': 184.6, 'all/because': 0 });
  assert.equal(held.get('all/moods'), 185);
  assert.equal(held.get('all/because'), 0);
  held.set({ 'you/waiting': 174 });
  assert.equal(held.get('all/moods'), 185, 'other blocks stay');
});

test('another width or design: it was there, its size is unknown', () => {
  const { held, at } = setup();
  held.set({ row: 300, none: 0 });
  at.width = 844;
  assert.equal(held.get('row'), -1);
  assert.equal(held.get('none'), 0);
  held.set({ other: 200 });
  assert.equal(held.get('row'), undefined, 'measured again at the new width');
  assert.equal(held.get('none'), 0);
  at.skin = 'compact';
  assert.equal(held.get('other'), -1);
});

test('another person starts empty; broken or blocked storage is fine', () => {
  const { held, at, data } = setup();
  held.set({ row: 300 });
  at.user = 2;
  assert.equal(held.get('row'), undefined);
  data.set('lilin:heights', '{nope');
  assert.equal(held.get('row'), undefined);
  const blocked = createHeld({ user: () => 1, skin: () => '', width: () => 390, storage: () => { throw new Error('blocked'); } });
  assert.equal(blocked.get('row'), undefined);
  assert.doesNotThrow(() => blocked.set({ row: 5 }));
});
