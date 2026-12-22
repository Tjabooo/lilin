// The AT Field on You → Waiting for (public/wait-field.js): where titles float, the order they get a place, the clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { octagonal, farness, clockParts, tMinus, onField, places, MOST } from '../public/wait-field.js';

const HOUR = 3600e3, DAY = 24 * HOUR;

test('sooner looks float nearer; no date is as far out as it gets', () => {
  assert.equal(farness(0), 0);
  assert.ok(farness(HOUR) < farness(DAY) && farness(DAY) < farness(20 * DAY));
  assert.equal(farness(300 * DAY), 1);
  assert.equal(farness(null), 1);
});

test('the clock: hundredths under a day, days above, never below zero', () => {
  assert.deepEqual(clockParts(3 * HOUR + 41 * 60e3 + 22e3 + 870).map(([s]) => s), ['03', '41', '22', '87']);
  assert.deepEqual(clockParts(12 * DAY + 4 * HOUR + 9e3).map(([s, u]) => s + u), ['12d', '04h', '00m', '09s']);
  assert.deepEqual(clockParts(-5000).map(([s]) => s), ['00', '00', '00', '00']);
  assert.equal(tMinus(12 * DAY), 'T−12D');
  assert.equal(tMinus(40 * 60e3), 'T−40M');
  assert.equal(tMinus(null), 'T−?');
});

test('what’s here and coming get a place first, given-up waits none, and it never crowds', () => {
  const waits = [{ id: 1, state: 'gave-up' }, { id: 2, state: 'waiting', nextCheck: 9 }, { id: 3, state: 'waiting', nextCheck: 5 }, { id: 4, state: 'here' }, { id: 5, state: 'coming' }];
  assert.deepEqual(onField(waits).map((w) => w.id), [4, 5, 3, 2]);
  assert.equal(onField(Array.from({ length: 20 }, (_, id) => ({ id, state: 'waiting' }))).length, MOST);
  assert.deepEqual(onField(null), []);
});

test('every place is inside the field, clear of the core and of each other', () => {
  for (const [w, h] of [[318, 288], [361, 288], [760, 330]]) {
    for (let n = 1; n <= MOST; n++) {
      for (const mix of [() => null, () => 0, (i) => (i % 2 ? 60e3 : 90 * DAY)]) {
        const at = places(Array.from({ length: n }, (_, i) => ({ state: 'waiting', nextCheck: mix(i) == null ? null : 1000 + mix(i) })), w, h, 1000);
        for (const p of at) {
          assert.ok(Math.abs(p.x) <= w / 2 - 22 && Math.abs(p.y) <= h / 2 - 36, `${w}×${h} ${n}: ${JSON.stringify(p)}`);
          assert.ok(octagonal(p.x, p.y) > 50, 'clear of the core');
          for (const q of at) if (q !== p) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 50, `${w}×${h} ${n}: too close`);
        }
      }
    }
  }
});
