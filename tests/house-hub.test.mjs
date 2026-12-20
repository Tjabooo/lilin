// House hub for owners (public/house-hub.js): "Since you looked" groups Activity into one line per person, and the
// owner's tool order / tucked tools / caught-up mark are kept on the account (src/accounts.js updateMe).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { digestOf, episodeOf, seriesOf, downloadOf } from '../public/house-hub.js';
import * as accounts from '../src/accounts.js';

test('titles fold into shows, series and downloads', () => {
  assert.deepEqual(episodeOf('Hannibal S02 E13'), { show: 'Hannibal', ep: 'S02 E13' });
  assert.deepEqual(episodeOf('Lost in Translation (2003)'), { show: 'Lost in Translation (2003)', ep: null });
  assert.equal(seriesOf('Solo Leveling · Chapter 100'), 'Solo Leveling');
  assert.equal(seriesOf('EPUB: Frieren, Chapter 3 – Chapter 5'), 'Frieren');
  assert.equal(downloadOf('Hannibal season 2, episode 13'), 'Hannibal');
  assert.equal(downloadOf('Dune: Part Two (2024)'), 'Dune: Part Two (2024)');
});

test('Since you looked: one line per person, your own and older events left out', () => {
  const at = 1_000_000;
  const e = (user, action, detail, t = at + 10) => ({ user, name: user.split('@')[0], action, detail, at: t });
  const d = digestOf([
    e('leon@x', 'play', 'Hannibal S03 E02', at + 50), e('leon@x', 'finished', 'Hannibal S03 E01'), e('leon@x', 'play', 'Hannibal S03 E01'),
    e('ebi@x', 'read', 'Solo Leveling · Chapter 100'), e('ebi@x', 'read', 'Solo Leveling · Chapter 99'),
    e('foffe@x', 'joined', 'Foffe'), e('me@x', 'play', 'Mine S01 E01'), e('old@x', 'play', 'Old S01 E01', at - 1),
    e('ebi@x', 'download', 'Hannibal season 3, episode 3'), e('leon@x', 'download', 'Hannibal season 3, episode 4'),
    e('ebi@x', 'idea', 'a bug'), e('leon@x', 'search', 'hannibal'),
  ], { since: at, self: 'me@x' });
  assert.deepEqual(d.people.map((p) => p.user), ['leon@x', 'ebi@x', 'foffe@x']);
  assert.deepEqual(d.people[0].watched, [{ title: 'Hannibal', n: 2 }]);
  assert.deepEqual(d.people[1].read, [{ title: 'Solo Leveling', n: 2 }]);
  assert.equal(d.people[2].joined, true);
  assert.deepEqual(d.downloads, [{ title: 'Hannibal', n: 2 }]);
  assert.equal(d.ideas, 1);
});

test('the tool order, tucked tools and caught-up mark are cleaned and kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-househub-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@x.test'], mediaDir: null });
  const u = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'owner@x.test' } });
  const next = accounts.updateMe(u, { houseOrder: ['house/storage', 'house/storage', 'channels', '../etc', 42, 'house/People'], houseHidden: 'nope', houseSeen: Date.now() - 5000 });
  assert.deepEqual(next.settings.houseOrder, ['house/storage', 'channels']);
  assert.deepEqual(next.settings.houseHidden, []);
  assert.ok(next.settings.houseSeen > Date.now() - 60_000);
  const kept = accounts.updateMe(next, { houseSeen: Date.now() + 10 * 86_400_000 }); // a clock far ahead is ignored
  assert.equal(kept.settings.houseSeen, next.settings.houseSeen);
});
