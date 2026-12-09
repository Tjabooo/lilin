import test from 'node:test';
import assert from 'node:assert/strict';
import { diskSlot, diskSlotNow, driveOf, diskSlotStatus, serialDriveOf } from '../src/disk-slots.js';

test('driveOf reads Windows drive letters only', () => {
  assert.equal(driveOf('E:/Media/a.mkv'), 'E');
  assert.equal(driveOf('g:/x.mp4'), 'G');
  assert.equal(driveOf('/mnt/media/a.mkv'), null);
});

test('heavy jobs on a queued drive take turns; other drives are not queued', async () => {
  process.env.BACKGROUND_SERIAL_DRIVES = 'E';
  process.env.BACKGROUND_READS_PER_DRIVE = '1';
  const order = [];
  const first = await diskSlot('E:/a.mkv');
  let secondGot = false;
  const second = diskSlot('E:/b.mkv').then((r) => { secondGot = true; order.push('b'); return r; });
  const other = await diskSlot('G:/c.mkv'); // not queued: immediate
  other();
  await new Promise((r) => setImmediate(r));
  assert.equal(secondGot, false);
  assert.deepEqual(diskSlotStatus().find((l) => l.drive === 'E'), { drive: 'E', running: 1, waiting: 1 });
  first(); first(); // releasing twice counts once
  const release2 = await second;
  assert.deepEqual(order, ['b']);
  assert.deepEqual(diskSlotStatus().find((l) => l.drive === 'E'), { drive: 'E', running: 1, waiting: 0 });
  release2();
  const adopted = diskSlotNow('E:/d.mkv');
  let thirdGot = false;
  const third = diskSlot('E:/e.mkv').then((r) => { thirdGot = true; return r; });
  await new Promise((r) => setImmediate(r));
  assert.equal(thirdGot, false);
  adopted();
  (await third)();
  assert.deepEqual(diskSlotStatus().find((l) => l.drive === 'E'), { drive: 'E', running: 0, waiting: 0 });
  delete process.env.BACKGROUND_SERIAL_DRIVES;
});

test('without BACKGROUND_SERIAL_DRIVES nothing waits', async () => {
  delete process.env.BACKGROUND_SERIAL_DRIVES;
  const a = await diskSlot('E:/a.mkv');
  const b = await diskSlot('E:/b.mkv');
  a(); b();
});

test('on Linux and macOS a queued drive is the folder it is mounted at', async () => {
  process.env.BACKGROUND_SERIAL_DRIVES = '/srv/media/, /mnt/old disk; E';
  process.env.BACKGROUND_READS_PER_DRIVE = '1';
  assert.equal(serialDriveOf('/srv/media/TV/Show/a.mkv'), '/srv/media');
  assert.equal(serialDriveOf('/srv/media'), '/srv/media');
  assert.equal(serialDriveOf('/srv/media2/a.mkv'), null); // a longer name is another folder
  assert.equal(serialDriveOf('/mnt/old disk/b.mkv'), '/mnt/old disk');
  assert.equal(serialDriveOf('/srv/cache/c.mp4'), null);
  assert.equal(serialDriveOf('E:/a.mkv'), 'E'); // letters still work beside folders
  assert.equal(serialDriveOf('relative/a.mkv'), null);
  const first = await diskSlot('/srv/media/Movies/a.mkv');
  let secondGot = false;
  const second = diskSlot('/srv/media/TV/b.mkv').then((r) => { secondGot = true; return r; });
  (await diskSlot('/srv/cache/c.mp4'))(); // the SSD is not queued
  await new Promise((r) => setImmediate(r));
  assert.equal(secondGot, false);
  assert.deepEqual(diskSlotStatus().find((l) => l.drive === '/srv/media'), { drive: '/srv/media', running: 1, waiting: 1 });
  first();
  (await second)();
  assert.deepEqual(diskSlotStatus().find((l) => l.drive === '/srv/media'), { drive: '/srv/media', running: 0, waiting: 0 });
  // A drive mounted inside another queued one has its own turn.
  process.env.BACKGROUND_SERIAL_DRIVES = '/srv,/srv/media';
  assert.equal(serialDriveOf('/srv/media/a.mkv'), '/srv/media');
  assert.equal(serialDriveOf('/srv/other/a.mkv'), '/srv');
  delete process.env.BACKGROUND_SERIAL_DRIVES;
});
