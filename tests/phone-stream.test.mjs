import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { playlist, pieceCount, segmentName, segmentIndex, streamArgs, isHeavy, heavyFor, appleAuto, pickAudio, videoFilter, PhoneStreams, SEGMENT, TS_BASE, probe } from '../src/phone-stream.js';

test('playlist lists every piece of the video with the right lengths', () => {
  const text = playlist(10.5);
  assert.match(text, /^#EXTM3U\n/);
  assert.match(text, /#EXT-X-PLAYLIST-TYPE:VOD/);
  assert.match(text, /#EXT-X-ENDLIST\n$/);
  assert.deepEqual([...text.matchAll(/#EXTINF:([\d.]+),\n(s\d{5}\.ts)/g)].map((m) => [m[1], m[2]]),
    [['4.000', 's00000.ts'], ['4.000', 's00001.ts'], ['2.500', 's00002.ts']]);
  // A tiny tail joins the last piece instead of becoming a piece ffmpeg may never make.
  assert.equal(pieceCount(8.2), 2);
  assert.equal(pieceCount(8.5), 3);
  assert.equal(pieceCount(0.5), 1);
});

test('piece names round-trip and reject anything else', () => {
  assert.equal(segmentName(12), 's00012.ts');
  assert.equal(segmentIndex('s00012.ts'), 12);
  assert.equal(segmentIndex('../s00012.ts'), null);
  assert.equal(segmentIndex('index.m3u8'), null);
});

test('heavy = above 1080p or a very high bitrate', () => {
  assert.equal(isHeavy({ height: 2160, bitrate: 15e6 }), true);
  assert.equal(isHeavy({ height: 1080, bitrate: 40e6 }), true);
  assert.equal(isHeavy({ height: 1080, bitrate: 8e6 }), false);
  assert.equal(isHeavy(null), false);
});

test('audio: the chosen stream, else the default, else the first', () => {
  const audios = [{ index: 1 }, { index: 2, disposition: { default: 1 } }, { index: 3 }];
  assert.equal(pickAudio(audios, 3).index, 3);
  assert.equal(pickAudio(audios, 9).index, 2);
  assert.equal(pickAudio(audios).index, 2);
  assert.equal(pickAudio([]), null);
});

test('ffmpeg args start at a piece, keep its timeline and force keyframes on piece edges', () => {
  const video = { index: 0, height: 2160, color_transfer: 'smpte2084' };
  const args = streamArgs({ input: 'in.mkv', dir: 'D', video, audio: { index: 2 }, quality: '1080', start: 25 });
  const at = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(at('-ss'), '100');
  assert.equal(at('-output_ts_offset'), String(100 + TS_BASE), 'the piece\'s own time, on the raised timeline every run shares');
  assert.equal(at('-start_number'), '25');
  assert.equal(at('-hls_time'), String(SEGMENT));
  assert.equal(at('-force_key_frames'), `expr:gte(t,n_forced*${SEGMENT})`);
  assert.equal(at('-c:v'), 'h264_nvenc');
  assert.equal(at('-forced-idr'), '1');
  assert.ok(args.includes('0:2'));
  assert.match(at('-vf'), /tonemap=hable/);
  assert.equal(at('-hwaccel'), 'cuda', 'HDR through NVENC decodes on the GPU');
  assert.ok(args.indexOf('-hwaccel') < args.indexOf('-i'));
  assert.ok(!streamArgs({ input: 'in.mkv', dir: 'D', video, audio: null, quality: '1080', encoder: 'x264' }).includes('-hwaccel'), 'not without the GPU');
  assert.ok(!streamArgs({ input: 'in.mkv', dir: 'D', video: { index: 0, height: 2160 }, audio: null, quality: '1080' }).includes('-hwaccel'), 'not for SDR');
  assert.equal(at('-hls_segment_filename'), path.join('D', 's%05d.ts'));
  // From the start: no seek; x264 when asked; SDR keeps its colours.
  const plain = streamArgs({ input: 'in.mkv', dir: 'D', video: { index: 0 }, audio: null, quality: '720', start: 0, encoder: 'x264' });
  assert.ok(!plain.includes('-ss'));
  assert.equal(plain[plain.indexOf('-c:v') + 1], 'libx264');
  assert.ok(!plain.includes('-c:a'));
  assert.ok(!plain.includes('-seekable'));
  // A Matroska file whose end isn't downloaded yet: read from the start without seeking to its end (only from 0).
  const linear = streamArgs({ input: 'in.mkv', dir: 'D', video: { index: 0 }, audio: null, quality: '720', start: 0, linear: true });
  assert.equal(linear[linear.indexOf('-seekable') + 1], '0');
  assert.ok(linear.indexOf('-seekable') < linear.indexOf('-i'));
  assert.ok(!streamArgs({ input: 'in.mkv', dir: 'D', video: { index: 0 }, audio: null, quality: '720', start: 3, linear: true }).includes('-seekable'), 'a seek needs a seekable input');
  assert.equal(videoFilter({}, 720), "scale='trunc(min(720,ih)*dar/2+0.5)*2':'trunc(min(720,ih)/2)*2':flags=bicubic,setsar=1,format=yuv420p");
});

// A stand-in for ffmpeg: writes one piece every 20 ms from -start_number on, until killed.
function fakeFfmpeg(log) {
  return (cmd, args) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 1;
    let n = Number(args[args.indexOf('-start_number') + 1]);
    const pattern = args[args.indexOf('-hls_segment_filename') + 1];
    log.push(n);
    const timer = setInterval(() => {
      if (n >= 30) { clearInterval(timer); child.emit('close', 0); return; }
      fs.writeFileSync(pattern.replace('%05d', String(n).padStart(5, '0')), 'ts');
      n++;
    }, 20);
    child.kill = () => { clearInterval(timer); setImmediate(() => child.emit('close', null)); };
    return child;
  };
}

test('pieces are made on demand; a seek restarts ffmpeg there; nearby requests wait', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-'));
  const starts = [];
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone'), spawnFn: fakeFfmpeg(starts), caps: { nvenc: true, x264: true, zscale: true } });
  // The session is built by hand: open() needs ffprobe.
  const session = {
    key: 'k', file: 'film.mkv', quality: '1080', label: '', audio: null, dir: path.join(dir, 'phone', 'k'),
    info: { duration: 120, video: { index: 0 }, audios: [] }, proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null,
  };
  fs.mkdirSync(session.dir, { recursive: true });
  streams.sessions.set('k', session);
  try {
    assert.equal(path.basename(await streams.segment(session, 0)), 's00000.ts');
    assert.equal(path.basename(await streams.segment(session, 2)), 's00002.ts');
    assert.deepEqual(starts, [0]); // piece 2 came from the same run
    assert.equal(path.basename(await streams.segment(session, 20)), 's00020.ts');
    assert.deepEqual(starts, [0, 20]); // far ahead: restarted there
    await assert.rejects(streams.segment(session, 30), { status: 404 }); // 120 s = pieces 0-29
  } finally {
    streams.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a stream is as long as its picture, not as an MKV\'s subtitles', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-phone-length-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const srt = path.join(dir, 'a.srt');
  fs.writeFileSync(srt, '1\n00:00:00,500 --> 00:00:20,000\nHello\n');
  const mkv = path.join(dir, 'Black Clover 163.mkv');
  try {
    execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=4:d=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-i', srt, '-map', '0:v', '-map', '1:a', '-map', '2:s',
      '-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'srt', '-y', mkv], { stdio: 'ignore' });
  } catch { t.skip('FFmpeg unavailable'); return; }
  const info = await probe(mkv);
  assert.ok(Math.abs(info.duration - 6) < 0.5, `6 s of video, not the subtitle track's 20 s (${info.duration})`);
  assert.equal(pieceCount(info.duration), pieceCount(6));
});

test('two restarts at once leave one ffmpeg running, the one the session tracks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-race-'));
  const children = [];
  const fake = fakeFfmpeg([]);
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone'), spawnFn: (...a) => { const c = fake(...a); c.alive = true; const kill = c.kill; c.kill = () => { c.alive = false; kill(); }; children.push(c); return c; } });
  // The first stream after a start: the encoder capabilities are still being read.
  streams.capabilities = () => new Promise((resolve) => setTimeout(() => resolve({ nvenc: false, x264: true, zscale: false }), 30));
  const session = {
    key: 'k', file: 'film.mkv', quality: '1080', label: '', audio: null, dir: path.join(dir, 'phone', 'k'),
    info: { duration: 120, video: { index: 0 }, audios: [] }, proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null,
  };
  fs.mkdirSync(session.dir, { recursive: true });
  streams.sessions.set('k', session);
  try {
    await Promise.all([streams.restart(session, 0), streams.restart(session, 0)]);
    const alive = children.filter((c) => c.alive);
    assert.equal(alive.length, 1);
    assert.equal(alive[0], session.proc);
  } finally {
    streams.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('interlaced video is deinterlaced before scaling in the phone stream', () => {
  assert.match(videoFilter({ field_order: 'tt' }, 720), /^bwdif=mode=send_frame:deint=interlaced,scale=/);
  assert.match(videoFilter({ field_order: 'bt' }, 720), /^bwdif/);
  for (const field_order of ['progressive', 'unknown', undefined]) assert.match(videoFilter({ field_order }, 720), /^scale=/);
});

test('where two ffmpeg runs meet, the picture carries on at the same time and the sound has no hole', { timeout: 60000 }, async (t) => {
  const ffmpeg = process.env.FFMPEG || 'ffmpeg', ffprobe = process.env.FFPROBE || 'ffprobe';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-phone-timeline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'in.mkv');
  try {
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=128x72:r=25:d=17', '-f', 'lavfi', '-i', 'sine=f=440:d=17',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', input]);
  } catch { t.skip('FFmpeg unavailable'); return; }
  const info = await probe(input);
  // Where the picture and the sound of each piece start and end, for a run that starts at piece `start`.
  const run = (start) => {
    const out = path.join(dir, `run${start}`);
    fs.mkdirSync(out);
    execFileSync(ffmpeg, streamArgs({ input, dir: out, video: info.video, audio: pickAudio(info.audios), quality: '720', start, encoder: 'x264' }));
    const span = (n, stream) => {
      const packets = execFileSync(ffprobe, ['-v', 'error', '-select_streams', stream, '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0',
        path.join(out, segmentName(n))], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean).map((line) => line.split(',').map(Number));
      return { from: Math.min(...packets.map((p) => p[0])), to: Math.max(...packets.map((p) => p[0] + p[1])) };
    };
    return (n) => ({ video: span(n, 'v'), audio: span(n, 'a') });
  };
  const fromStart = run(0), second = run(1), third = run(2);
  // [the piece before, made by one run; the piece after, made by another]
  for (const [before, after, what] of [[fromStart(0), second(1), 'start → later run'], [second(1), third(2), 'later run → later run']]) {
    assert.ok(Math.abs(after.video.from - before.video.to) < 0.005, `${what}: picture ${before.video.to} → ${after.video.from}`);
    const gap = after.audio.from - before.audio.to; // below zero = a few ms told twice, which players drop
    assert.ok(gap <= 0.001 && gap > -0.05, `${what}: sound ${before.audio.to} → ${after.audio.from} (${Math.round(gap * 1000)} ms)`);
  }
});

test('a GPU that refuses one encode gets the CPU for a while, then is tried again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-nvenc-'));
  const encoders = [];
  const works = fakeFfmpeg([]);
  let refuse = true;
  const spawnFn = (cmd, args) => {
    const encoder = args[args.indexOf('-c:v') + 1];
    encoders.push(encoder);
    if (encoder !== 'h264_nvenc' || !refuse) return works(cmd, args);
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 1;
    child.kill = () => {};
    setImmediate(() => { child.stderr.emit('data', '[h264_nvenc @ 0x1] OpenEncodeSessionEx failed: out of memory (10): (no details)\n'); child.emit('close', 1); });
    return child;
  };
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone'), spawnFn, caps: { nvenc: true, x264: true, zscale: true } });
  const warn = console.warn; const warned = [];
  console.warn = (line) => warned.push(String(line));
  t.after(() => { console.warn = warn; streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const session = {
    key: 'k', file: 'film.mkv', quality: '1080', label: '', audio: null, dir: path.join(dir, 'phone', 'k'),
    info: { duration: 120, video: { index: 0 }, audios: [] }, proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null,
  };
  fs.mkdirSync(session.dir, { recursive: true });
  streams.sessions.set('k', session);
  assert.equal(path.basename(await streams.segment(session, 0)), 's00000.ts');
  assert.deepEqual(encoders, ['h264_nvenc', 'libx264'], 'the piece still came, from x264');
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^\[phone\] GPU encoding failed \(.*OpenEncodeSessionEx failed/);
  // A seek soon after: still the CPU. Ten minutes later (and the GPU free again): the GPU.
  await streams.segment(session, 20);
  assert.equal(encoders.at(-1), 'libx264');
  refuse = false;
  streams.nvencRetryAt = Date.now() - 1;
  await streams.segment(session, 10); // not made yet: a new run
  assert.equal(encoders.at(-1), 'h264_nvenc');
});

test('a piece request the player already dropped starts nothing', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-dropped-'));
  const starts = [];
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone'), spawnFn: fakeFfmpeg(starts), caps: { nvenc: true, x264: true, zscale: true } });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const session = {
    key: 'k', file: 'film.mkv', quality: '1080', label: '', audio: null, dir: path.join(dir, 'phone', 'k'),
    info: { duration: 120, video: { index: 0 }, audios: [] }, proc: null, start: 0, next: 0, last: Date.now(), want: 3, error: null,
  };
  fs.mkdirSync(session.dir, { recursive: true });
  streams.sessions.set('k', session);
  const gone = new AbortController();
  gone.abort();
  await assert.rejects(streams.segment(session, 20, { patient: true, signal: gone.signal }), { status: 499 });
  assert.deepEqual(starts, [], 'no ffmpeg was started for it');
  assert.equal(session.want, 3, 'and the player is still where it was');
});

test('a far seek abandoned during encoder discovery cannot displace the return seek', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-scrub-'));
  const starts = [];
  const streams = new PhoneStreams({ dir, spawnFn: fakeFfmpeg(starts), caps: { x264: true } });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const s = await streams.open('scrub', { file: 'partial', quality: '720', info: { duration: 120, video: { index: 0 }, audios: [] } });
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  streams.capabilities = () => new Promise(resolve => { release = () => resolve(streams.caps); entered(); });
  const gone = new AbortController();
  const forward = streams.segment(s, 22, { patient: true, signal: gone.signal });
  await waiting;
  gone.abort();
  streams.capabilities = async () => streams.caps;
  const back = streams.segment(s, 1, { patient: true });
  await new Promise(resolve => setImmediate(resolve));
  release();
  await assert.rejects(forward, { status: 499 });
  assert.equal(path.basename(await back), 's00001.ts');
  assert.deepEqual(starts, [1]);
});

test('a waiting Play Now request cannot restart an encoder after worker handover', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-handover-'));
  const starts = [];
  const streams = new PhoneStreams({ dir, spawnFn: fakeFfmpeg(starts), caps: { x264: true } });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const s = await streams.open('waiting', { file: 'partial', quality: '720', info: { duration: 120, video: { index: 0 }, audios: [] } });
  const pending = streams.segment(s, 15, { patient: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(starts, [15]);
  streams.close();
  await assert.rejects(pending, { status: 503 });
  assert.deepEqual(starts, [15]);
});

test('a run stopped on purpose is killed outright, so its unfinished piece is never saved cut short', () => {
  const signals = [];
  const streams = new PhoneStreams({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'phone-stop-')), spawnFn: () => null, caps: { nvenc: true } });
  const session = { proc: { kill: (sig) => signals.push(sig) } };
  streams.stop(session);
  streams.close();
  assert.deepEqual(signals, ['SIGKILL']);
  assert.equal(session.proc, null);
});

test('burned subtitles follow the film’s own time after a seek', () => {
  const video = { index: 0, height: 1080, width: 1920 };
  const vf = (start) => { const args = streamArgs({ input: 'in.mkv', dir: 'D', video, audio: null, quality: '1080', start, burn: '/m/a.en.srt' }); return args[args.indexOf('-vf') + 1]; };
  assert.match(vf(0), /,subtitles=filename=\/m\/a\.en\.srt:/);
  assert.doesNotMatch(vf(0), /setpts/);
  assert.match(vf(25), new RegExp(`setpts=PTS\\+${25 * SEGMENT}/TB,subtitles=.*,setpts=PTS-${25 * SEGMENT}/TB$`));
  const plain = streamArgs({ input: 'in.mkv', dir: 'D', video, audio: null, quality: '1080', start: 25 });
  assert.doesNotMatch(plain[plain.indexOf('-vf') + 1], /subtitles=/);
});

test('starved: a running live stream with little ready ahead of the player holds background work', async () => {
  const { PhoneStreams } = await import('../src/phone-stream.js');
  const ps = new PhoneStreams({ dir: '/tmp/lilin-starved-test' });
  const now = Date.now();
  ps.sessions.set('a', { proc: {}, last: now, next: 12, want: 10 });
  assert.equal(ps.starved(now), true);
  ps.sessions.set('a', { proc: {}, last: now, next: 40, want: 10 }); // well ahead
  assert.equal(ps.starved(now), false);
  ps.sessions.set('a', { proc: null, last: now, next: 11, want: 10 }); // ffmpeg resting
  assert.equal(ps.starved(now), false);
  ps.sessions.set('a', { proc: {}, last: now - 120_000, next: 11, want: 10 }); // nobody asking any more
  assert.equal(ps.starved(now), false);
});

test('a live update: the new server process takes the old one\'s finished pieces instead of a cold start', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-adopt-'));
  const old = path.join(root, '111', 'k');
  fs.mkdirSync(old, { recursive: true });
  for (let n = 0; n < 10; n++) fs.writeFileSync(path.join(old, segmentName(n)), `old ${n}`);
  fs.writeFileSync(path.join(old, 's00010.ts.tmp'), 'half'); // still being written: never taken
  const starts = [];
  const streams = new PhoneStreams({ dir: path.join(root, '222'), spawnFn: fakeFfmpeg(starts), caps: { nvenc: true, x264: true, zscale: true } });
  const session = {
    key: 'k', file: 'film.mkv', quality: '1080', label: '', audio: null, dir: path.join(root, '222', 'k'),
    info: { duration: 120, video: { index: 0 }, audios: [] }, proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null,
  };
  fs.mkdirSync(session.dir, { recursive: true });
  streams.sessions.set('k', session);
  try {
    const file = await streams.segment(session, 3);
    assert.equal(fs.readFileSync(file, 'utf8'), 'old 3'); // served at once, from the old process's run
    assert.ok(!fs.existsSync(path.join(session.dir, 's00010.ts.tmp')));
    assert.deepEqual(starts, [10]); // the new run carries on where the old pieces end
    fs.rmSync(path.join(root, '111'), { recursive: true, force: true }); // the old process is gone: its pieces stay usable
    assert.equal(fs.readFileSync(path.join(session.dir, segmentName(5)), 'utf8'), 'old 5');
  } finally {
    streams.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('very heavy files get lighter on an iPhone or iPad away from home, and nowhere else', () => {
  const anime = { height: 1080, bitrate: 21e6 }, light = { height: 1080, bitrate: 6e6 }, uhdLight = { height: 2160, bitrate: 9e6 };
  assert.equal(heavyFor(anime, 'auto'), false, 'other phones and TVs as before');
  assert.equal(heavyFor(anime, 'auto-phone'), true);
  assert.equal(heavyFor(anime, 'auto-pad'), true);
  assert.equal(heavyFor(light, 'auto-pad') || heavyFor(light, 'auto-phone'), false);
  assert.equal(heavyFor(uhdLight, 'auto-pad'), false, 'a light 4K file stays 4K on an iPad');
  assert.equal(heavyFor(uhdLight, 'auto-phone'), true, 'phones never got 4K');
  assert.equal(heavyFor(null, 'auto-pad'), false);
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X)';
  assert.equal(appleAuto('auto', iphone, false), 'auto-phone');
  assert.equal(appleAuto('auto', iphone, true), 'auto');
  assert.equal(appleAuto('auto', 'Mozilla/5.0 (Linux; Android 16)', false), 'auto');
  assert.equal(appleAuto('auto-pad', 'Macintosh', false), 'auto-pad');
  assert.equal(appleAuto('auto-pad', 'Macintosh', true), 'original');
  assert.equal(appleAuto('original', iphone, false), 'original', 'a picked quality stands');
});
