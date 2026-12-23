// What pages are told: readable words, not unit names systemd made up, whole paths or a private page's picks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initHouse, acceptReport, houseReport, houseSummary, failedUnits } from '../src/house.js';
import { withoutPaths } from '../src/plain-error.js';
import { friendlyError } from '../src/travel.js';
import { translate } from '../src/i18n.js';
import * as accounts from '../src/accounts.js';
import * as profiles from '../src/profiles.js';
import { initFriends } from '../src/friends.js';

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));
const req = { socket: { remoteAddress: '192.168.1.26' } };

test('failed one-off jobs are counted, services with a name stay listed', async () => {
  initHouse({ dataDir: tmp('lilin-plain-house-') });
  acceptReport(req, { host: 'desk', failed: ['user:run-p2228064-i6393322.scope', 'lilin.service', 'run-u41.service', 'user:run-r0123456789abcdef0123456789abcdef.service', 'user:backup.service'] });
  acceptReport(req, { host: 'lap', failed: ['user:run-p1-i2.scope'] });
  acceptReport(req, { host: 'ok', failed: [] });
  const r = await houseReport();
  const machine = (h) => r.machines.find((m) => m.host === h);
  assert.deepEqual(machine('desk').issues, ['desk: failed services lilin.service, user:backup.service', 'desk: 3 one-off jobs failed']);
  assert.deepEqual(machine('desk').failed, ['lilin.service', 'user:backup.service', '3 one-off jobs failed']);
  assert.deepEqual(machine('lap').issues, ['lap: 1 one-off job failed']);
  assert.deepEqual([machine('ok').issues, machine('ok').failed], [[], []]);
  assert.ok(r.issues.includes('lap: 1 one-off job failed'), 'still an issue on the House page');
  assert.doesNotMatch(JSON.stringify([r, await houseSummary()]), /run-[pru]\d/);
  assert.equal(translate('desk: 3 one-off jobs failed', 'sv'), 'desk: 3 engångsjobb misslyckades');
  assert.equal(translate('1 one-off job failed', 'sv'), '1 engångsjobb misslyckades');
});

test('only names systemd made up count as one-off', () => {
  const real = ['run-media-disk.mount', 'run-user-1000.mount', 'run-backup.service', 'run-parts.timer', 'user:run-films.service', 'app-run-p1-i2.scope'];
  assert.deepEqual(failedUnits(real), { named: real, oneOff: 0 });
});

test('an error on a page names the file, not where it lives', () => {
  assert.equal(withoutPaths('EACCES: permission denied, open \'/srv/media/My Films/Dune (2021).mkv\''), 'EACCES: permission denied, open \'Dune (2021).mkv\'');
  assert.equal(withoutPaths('Error opening input file /srv/a b/c.mkv: No such file'), 'Error opening input file c.mkv: No such file');
  assert.equal(withoutPaths('ENOENT, rename \'C:\\Films\\a\\b.tmp\' -> \'/srv/y/b.mp4\''), 'ENOENT, rename \'b.tmp\' -> \'b.mp4\'');
  for (const same of ['and/or 24/7', 'see https://example.com/a/b/c now', 'No 1080p/720p/480p copy', 'S01 / S02 / S03', '', 'Not enough free space for a suitable download (3 GB free).']) assert.equal(withoutPaths(same), same);
  assert.equal(friendlyError(new Error('EACCES: permission denied, open \'/srv/cache/travel/abc.mp4\'')), 'EACCES: permission denied, open \'abc.mp4\'');
});

test('a locked profile keeps the title picked for its banner to itself', async () => {
  accounts.initAccounts({ dataDir: tmp('lilin-plain-profile-'), adminEmails: ['owner@x.test'], mediaDir: null });
  const user = (email) => accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } });
  initFriends(); profiles.initProfiles();
  user('owner@x.test'); const bo = user('bo@x.test'), ebi = user('ebi@x.test');
  await profiles.save(ebi, { visibility: 'private', look: { banner: 'title', bannerKey: 'movie:603', gradient: 'ember' } },
    { resolve: async () => ({ title: 'A film', backdrop: 'https://image.tmdb.org/t/p/w780/abc.jpg' }) });
  assert.equal(profiles.profileOf(ebi).look.bannerKey, 'movie:603');
  const seen = profiles.view(bo, ebi);
  assert.deepEqual([seen.locked, seen.look.bannerKey, seen.look.bannerImage, seen.look.gradient], [true, null, null, 'ember']);
});
