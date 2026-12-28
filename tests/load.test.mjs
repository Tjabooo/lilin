import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

process.env.UPLOAD_MBPS = '100';
const load = await import('../src/load.js');

const req = (headers = {}, ip = '192.168.1.26') => ({ headers, socket: { remoteAddress: `::ffff:${ip}` } });
const later = (ms, fn) => { const real = Date.now; Date.now = () => real() + ms; try { return fn(); } finally { Date.now = real; } };

test('a rate is bytes per second over the last ten whole seconds', () => {
  const r = new load.Rate();
  const t0 = 1_000_000_000_000;
  for (let s = 0; s < 10; s++) r.add(1000, t0 + s * 1000);
  assert.equal(r.perSec(t0 + 10_000), 1000);
  assert.equal(r.perSec(t0 + 30_000), 0, 'a quiet stream drops to zero');
  assert.equal(r.total, 10_000);
});

test('jobs are named after what they make', () => {
  const share = load.describeJob('C:/ffmpeg/bin/ffmpeg.exe', ['-i', 'D:/Clips/cs2/ace.mp4', '-c:v', 'libx264', '-crf', '10', 'out.mp4'], 'clips');
  assert.deepEqual(share, { kind: 'Clip share copy', label: 'ace.mp4', encoder: 'x264' });
  assert.equal(load.describeJob('ffmpeg', ['-ss', '1', '-i', 'a.mp4', '-frames:v', '1', 't.jpg'], 'clips').kind, 'Clip thumbnail');
  assert.equal(load.describeJob('ffmpeg', ['-i', 'a.mp4', '-c:v', 'copy', 'b.mp4'], 'clips').kind, 'Clip edit');
  const conv = load.describeJob('ffmpeg', ['-i', 'E:/Media/Dune.mkv', '-c:v', 'h264_nvenc', 'Dune.mp4'], 'convert');
  assert.deepEqual(conv, { kind: 'Conversion', label: 'Dune.mkv', encoder: 'NVENC' });
  assert.equal(load.describeJob('ffprobe.exe', ['-i', 'x'], 'convert'), null, 'quick probes are left out');
  assert.equal(load.describeJob('powershell.exe', ['3 images'], 'ocr').label, '3 images');
});

test('streams are grouped per viewer and file, split by route, and remembered once they stop', () => {
  load._reset();
  const away = load.trackStream(req({ 'cf-ray': 'x', 'cf-connecting-ip': '81.2.3.4' }, '127.0.0.1'), { file: 'E:/Media/House/S02E06.mkv', size: 1e9, label: 'House S02 E06', who: 'Anna' });
  away.add(4 * 2 ** 20); away.done();
  const again = load.trackStream(req({ 'cf-ray': 'y', 'cf-connecting-ip': '81.2.3.4' }, '127.0.0.1'), { file: 'E:/Media/House/S02E06.mkv', size: 1e9, label: 'House S02 E06', who: 'Anna' });
  again.add(2 ** 20); // a seek: a new range request, the same stream
  const tv = load.trackStream(req({}, '192.168.1.40'), { file: 'E:/Media/Dune.mp4', size: 1e9, label: 'Dune (2021)', tv: 'Living room' });
  tv.add(1000);
  const r = load.loadReport();
  assert.equal(r.streams.length, 2);
  const a = r.streams.find((s) => s.who === 'Anna');
  assert.equal(a.where, 'internet');
  assert.equal(a.sent, 5 * 2 ** 20);
  assert.equal(r.streams.find((s) => s.who === 'Living room').where, 'tv');
  const next = later(1500, () => load.loadReport()); // the second still filling isn't counted yet
  assert.ok(next.internet.streams > 0 && next.lan.streams > 0);

  again.done(); tv.done();
  later(60_000, () => load._tick());
  const after = load.loadReport();
  assert.equal(after.streams.length, 0);
  assert.deepEqual(after.recent.map((x) => x.label), ['House S02 E06'], 'tiny streams are not kept as history');
});

test('a job shows while it runs, with its CPU, and is remembered with its average', () => {
  load._reset();
  const child = Object.assign(new EventEmitter(), { pid: 4242 });
  load.trackChild(child, 'ffmpeg', ['-i', 'ace.mp4', '-c:v', 'libx264', 'share.mp4'], 'clips');
  assert.equal(load.loadReport().jobs[0].kind, 'Clip share copy');
  const t = Date.now();
  load.parseSample({ c: [], p: ['4242|ffmpeg|10'] }, t);
  load._setSample(load.parseSample({ c: [], p: ['4242|ffmpeg|30'] }, t + 5000));
  load._tick();
  const job = load.loadReport().jobs[0];
  assert.ok(job.cpu > 0, 'CPU share comes from the process sampler');
  later(10_000, () => child.emit('close', 0));
  const rec = load.loadReport().recent[0];
  assert.equal(rec.type, 'job');
  assert.equal(rec.ok, true);
  assert.equal(load.loadReport().jobs.length, 0);
});

test('Windows counters and nvidia-smi lines are read', () => {
  const s = load.parseSample({
    c: [
      { p: '\\\\HOME\\network interface(realtek gbe)\\bytes sent/sec', i: 'realtek gbe', v: 1000 },
      { p: '\\\\HOME\\network interface(realtek gbe)\\bytes received/sec', i: 'realtek gbe', v: 50 },
      { p: '\\\\HOME\\network interface(isatap.x)\\bytes sent/sec', i: 'isatap.x', v: 999 },
      { p: '\\\\HOME\\physicaldisk(2 e:)\\disk read bytes/sec', i: '2 e:', v: 5e6 },
      { p: '\\\\HOME\\physicaldisk(2 e:)\\% idle time', i: '2 e:', v: 70 },
      { p: '\\\\HOME\\physicaldisk(_total)\\% idle time', i: '_total', v: 10 },
      { p: '\\\\HOME\\processor information(_total)\\% processor utility', i: '_total', v: 123 },
    ],
    p: [], link: 1e9,
  });
  assert.deepEqual(s.net, { up: 1000, down: 50 });
  assert.deepEqual(s.disks, { E: { read: 5e6, write: 0, busy: 30 } });
  assert.equal(s.cpu, 100, 'turbo readings are capped at 100 %');
  const g = load.parseGpu('NVIDIA GeForce GTX 1650, 12, 34, 5, 2, 59.5, 48, 518, 4096');
  assert.equal(g.enc, 34);
  assert.equal(g.sessions, 2);
  assert.equal(load.parseGpu('NVIDIA GeForce GTX 1650, [N/A], 0, 0, 0, 0, 29, 518, 4096').busy, null);
});

test('a video request without a login is named after the person last signed in from that address', () => {
  load._reset();
  load.noteVisitor('81.2.3.4', 'Anna');
  load.trackStream(req({ 'cf-ray': 'x', 'cf-connecting-ip': '81.2.3.4' }, '127.0.0.1'), { file: 'a.mp4', size: 1 }).done();
  load.trackStream(req({ 'cf-ray': 'x', 'cf-connecting-ip': '9.9.9.9' }, '127.0.0.1'), { file: 'a.mp4', size: 1 }).done();
  assert.deepEqual(load.loadReport().streams.map((s) => s.who).sort(), ['Anna', 'Someone (not signed in)']);
});

test('a full upload is only called out once it lasts, not for one buffering burst', () => {
  load._reset();
  const s = load.trackStream(req({ 'cf-ray': 'x', 'cf-connecting-ip': '81.2.3.4' }, '127.0.0.1'), { file: 'x.mkv', size: 1, who: 'Anna' });
  for (let i = 10; i >= 1; i--) later(-i * 1000, () => s.add(12e6)); // 96 Mbit/s for ten seconds
  load._tick();
  assert.doesNotMatch(load.loadReport().warnings.join('\n'), /upload/, 'one reading is a burst');
  for (let i = 0; i < 5; i++) load._tick();
  const r = load.loadReport();
  assert.equal(r.limits.uploadMbps, 100);
  assert.match(r.warnings.join('\n'), /upload has been nearly full for 30 s/);
});

test('a viewer is behind when the stream arrives slower than the file needs, not when it pauses', () => {
  load._reset();
  const s = load.trackStream(req({ 'cf-ray': 'x', 'cf-connecting-ip': '81.2.3.4' }, '127.0.0.1'), { file: 'x.mkv', size: 1, who: 'Anna', label: 'Dune' });
  for (let i = 40; i >= 1; i--) later(-i * 1000, () => s.add(1e6)); // 8 Mbit/s whenever it sends
  load._setNeeds(2e6); // the file needs 16 Mbit/s
  let view = load.loadReport();
  assert.equal(view.streams[0].speed, 1e6);
  assert.equal(view.streams[0].behind, true);
  assert.match(view.warnings.join('\n'), /Dune \(Anna\) isn’t getting enough: it arrives at 8 Mbit\/s but the file needs 16/);
  load._setNeeds(0.5e6); // a 4 Mbit/s file plays fine from the same line, pauses or not
  view = load.loadReport();
  assert.equal(view.streams[0].behind, false);
});

test('a video counts as watched while it or a copy of it next to it is being sent', () => {
  const s = load.trackStream(req({}, '192.168.1.77'), { file: 'E:\\Media\\TV\\RoP S02\\RoP - S02E03.mp4', size: 1e9, label: 'RoP S02 E03' });
  s.add(1000);
  assert.equal(load.watchingFile('E:/Media/TV/RoP S02/RoP - S02E03.mkv'), true, 'the source next to the browser copy');
  assert.equal(load.watchingFile('E:/Media/TV/RoP S02/RoP - S02E04.mp4'), false);
  s.done();
});

test('Linux: CPU, network, disks and processes are read from /proc', () => {
  assert.deepEqual(load.parseProcStat('cpu  100 5 50 800 20 3 2 0 0 0\ncpu0 1 2 3 4 5 6 7 8\n'), { idle: 820, total: 980 });
  const netdev = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 9000 10 0 0 0 0 0 0 9000 10 0 0 0 0 0 0
enp4s0: 1000 10 0 0 0 0 0 0 5000 20 0 0 0 0 0 0
wg-torrent: 777 1 0 0 0 0 0 0 888 1 0 0 0 0 0 0
`;
  assert.deepEqual(load.parseNetDev(netdev, new Set(['enp4s0'])), { rx: 1000, tx: 5000 }, 'only real network cards count');
  const disks = load.parseDiskstats(`   8      16 sdb 9706 2144 32022231 510759 37170 8649 170638050 2729069 0 478830 3274943 0 0 0 0 1166 35114
   8      17 sdb1 9642 2144 32011535 510370 37170 8649 170638050 2729069 0 492214 3239440 0 0 0 0 0 0
 259       0 nvme0n1 182 0 22990 16 7501 26664 2127366 3597355 0 16207 3599534 467 0 1953523088 2149 4 12
   7       0 loop0 1 0 2 0 0 0 0 0 0 0 0
 252       0 zram0 1 0 2 0 0 0 0 0 0 0 0
`);
  assert.deepEqual(Object.keys(disks), ['sdb', 'nvme0n1'], 'whole disks only: no partitions, loop or zram');
  assert.deepEqual(disks.sdb, { read: 32022231 * 512, write: 170638050 * 512, busyMs: 478830 });
  const p = load.parsePidStat('4242 (Web Content) (x)) S 1 2 3 4 5 6 7 8 9 10 1500 250 0 0 20 0 1 0 100 123456 2048 rest');
  assert.deepEqual(p, { name: 'Web Content) (x)', total: 17.5, mem: 2048 * 4096 });
});

test('Linux: a folder belongs to the disk under its mount, bind mounts included', () => {
  const info = `67 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw
59 67 8:17 / /srv/dogma rw,noatime shared:123 - ext4 /dev/sdb1 rw
176 67 8:17 /engine /srv/engine rw,noatime shared:123 - ext4 /dev/sdb1 rw
180 67 0:60 / /srv/my\\040stuff rw - tmpfs tmpfs rw
`;
  assert.deepEqual(load.mountFor(info, '/srv/dogma/Media'), { dev: '8:17', mountPoint: '/srv/dogma' });
  assert.deepEqual(load.mountFor(info, '/srv/engine/Clips'), { dev: '8:17', mountPoint: '/srv/engine' });
  assert.deepEqual(load.mountFor(info, '/srv/dogmatic'), { dev: '8:2', mountPoint: '/' }, 'a longer name is not inside the mount');
  assert.equal(load.mountFor(info, '/srv/my stuff/x').mountPoint, '/srv/my stuff');
});

test('a jammed drive: two looks in a row while someone watches, held for a minute', async () => {
  const { jammedIn } = await import('../src/load.js');
  const now = 1_000_000;
  const look = (ago, io, streams = 1) => ({ t: now - ago, io, streams });
  assert.equal(jammedIn([look(10_000, 60), look(5_000, 70)], now), true);
  assert.equal(jammedIn([look(10_000, 2), look(5_000, 70)], now), false, 'a single busy moment');
  assert.equal(jammedIn([look(10_000, 60, 0), look(5_000, 70, 0)], now), false, 'nobody watching');
  assert.equal(jammedIn([look(50_000, 60), look(45_000, 60), look(40_000, 0)], now), true, 'held a while after it cleared');
  assert.equal(jammedIn([look(70_000, 60), look(65_000, 60), look(5_000, 0)], now), false, 'over');
  assert.equal(jammedIn([look(10_000, null), look(5_000, null)], now), false, 'not measured here (Windows)');
});
