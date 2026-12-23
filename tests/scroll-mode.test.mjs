// Scrolls glide, except for people who asked their device for less motion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scrollMode } from '../public/motion.js';

test('scrollMode follows the device setting, read at each scroll', (t) => {
  const before = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = before; });
  let reduce = false;
  globalThis.matchMedia = () => ({ matches: reduce });
  assert.equal(scrollMode(), 'smooth');
  reduce = true;
  assert.equal(scrollMode(), 'auto');
});

test('no scroll in these files glides without asking', () => {
  for (const f of ['app', 'manga', 'books', 'profiles', 'notes-view', 'editor']) {
    const src = readFileSync(new URL(`../public/${f}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /behavior: (e\.repeat \? 'auto' : )?'smooth'/, `${f}.js`);
  }
});
