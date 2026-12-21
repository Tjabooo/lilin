import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, playing, closingPlayer, stoppedPlaying, lostPlayers, saveNow, record, report } from '../src/activity.js';

const reqFor = (email) => ({ headers: { 'cf-connecting-ip': '192.0.2.1', 'cf-ray': 'test', 'cf-ipcountry': 'US',
  'cf-access-authenticated-user-email': email, 'user-agent': 'Macintosh Chrome/120' } });
const exitsOf = (email) => report({ user: email }).events.filter((e) => e.action === 'exit');

test('a player that goes quiet still gets a "stopped watching" line at its last spot, also across a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-'));
  initActivity({ dataDir: dir });
  const req = reqFor('lost@example.test');
  playing(req, { ref: 'm:film', title: 'Some Film (2026)', time: 2400, duration: 6000 });
  lostPlayers(Date.now() + 60000);
  assert.equal(exitsOf('lost@example.test').length, 0, 'a recent save is still watching');
  lostPlayers(Date.now() + 21 * 60000);
  const [exit] = exitsOf('lost@example.test');
  assert.equal(exit.detail, 'Some Film (2026)');
  assert.deepEqual(exit.meta, { time: 2400, duration: 6000, lost: true });
  assert.equal(exit.device, 'Mac · Chrome');

  // Closing save without the exit request: logged a minute later from the closing save.
  const req2 = reqFor('closer@example.test');
  playing(req2, { ref: 'm:two', title: 'Two (2020)', time: 100, duration: 5000 });
  closingPlayer(req2, 'm:two', { time: 130, duration: 5000 });
  assert.equal(report().people.find((p) => p.user === 'closer@example.test')?.now, undefined, 'closing = not watching now');
  lostPlayers(Date.now() + 61000);
  assert.equal(exitsOf('closer@example.test')[0]?.meta?.time, 130);

  // The real exit request arriving drops it: no second line.
  const req3 = reqFor('fine@example.test');
  playing(req3, { ref: 'm:three', title: 'Three (2020)', time: 100, duration: 5000 });
  closingPlayer(req3, 'm:three', { time: 120, duration: 5000 });
  stoppedPlaying(req3, 'm:three');
  lostPlayers(Date.now() + 3 * 3600 * 1000);
  assert.equal(exitsOf('fine@example.test').length, 0);

  // Still playing when the server restarts, gone afterwards: the saved state brings it back.
  const req4 = reqFor('restart@example.test');
  playing(req4, { ref: 'm:four', title: 'Four (2020)', time: 900, duration: 5000 });
  saveNow();
  initActivity({ dataDir: dir });
  lostPlayers(Date.now() + 21 * 60000);
  assert.equal(exitsOf('restart@example.test')[0]?.meta?.time, 900);
});

test('an exit just before the sitting (Play now handing over to the finished file) does not hide where it really ended', () => {
  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-')) });
  const req = reqFor('handover@example.test');
  record(req, 'exit', 'Games (2012)', { meta: { time: 30, duration: 8576 } });
  playing(req, { ref: 'm:games', title: 'Games (2012)', time: 45, duration: 8576 });
  playing(req, { ref: 'm:games', title: 'Games (2012)', time: 2657, duration: 8576 });
  lostPlayers(Date.now() + 21 * 60000);
  assert.deepEqual(exitsOf('handover@example.test').map((e) => e.meta.time).sort((a, b) => a - b), [30, 2657]);
});

test('a video left without a word for another one gets its end; a second screen that goes on does not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-'));
  initActivity({ dataDir: dir });
  const req = reqFor('moved-on@example.test');
  playing(req, { ref: 'm:a', title: 'First (2001)', time: 500, duration: 6000 });
  playing(req, { ref: 'm:b', title: 'Second (2002)', time: 10, duration: 6000 });
  saveNow();
  initActivity({ dataDir: dir }); // kept across a reload
  playing(req, { ref: 'm:b', title: 'Second (2002)', time: 25, duration: 6000 });
  stoppedPlaying(req, 'm:b');
  lostPlayers(Date.now() + 21 * 60000);
  assert.deepEqual(exitsOf('moved-on@example.test').map((e) => [e.detail, e.meta.time]), [['First (2001)', 500]]);

  const two = reqFor('two-screens@example.test');
  for (const t of [10, 25, 40]) for (const ref of ['a', 'b']) playing(two, { ref: `m:${ref}`, title: `Film ${ref}`, time: t, duration: 6000 });
  stoppedPlaying(two, 'm:a'); stoppedPlaying(two, 'm:b');
  lostPlayers(Date.now() + 21 * 60000);
  assert.equal(exitsOf('two-screens@example.test').length, 0);

  // the same film from another file is the same watch
  const same = reqFor('same@example.test');
  playing(same, { ref: 'm:x', title: 'Games', time: 30, duration: 6000 });
  playing(same, { ref: 'm:y', title: 'Games (2012)', time: 45, duration: 6000 });
  stoppedPlaying(same, 'm:y');
  lostPlayers(Date.now() + 21 * 60000);
  assert.equal(exitsOf('same@example.test').length, 0);
});
