// LIVE_BROWSER_STREAMS: browsers that can't play a file as it is get a live stream of it (phone-stream.js "copy" or
// "hd") instead of a browser copy. Which files need which stream, that the setting off changes nothing, and that a
// "copy" stream's pieces fit together.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mp4Keyframes, copyPieces } from '../src/mp4-keyframes.js';
import { PhoneStreams, copyPlaylist, copyArgs, fragmentBoxes, segmentIndex, pieceOfGop, probe, TS_BASE } from '../src/phone-stream.js';

const FFMPEG = process.env.FFMPEG || 'ffmpeg', FFPROBE = process.env.FFPROBE || 'ffprobe';
const hasFfmpeg = (() => { try { execFileSync(FFMPEG, ['-version'], { stdio: 'ignore' }); execFileSync(FFPROBE, ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('which live stream a browser needs for which file', async () => {
  const convert = await import('../src/convert.js?live-need');
  const { liveNeed } = convert;
  const aac = [{ codec: 'aac', offset: 0 }], eac3 = [{ codec: 'eac3', offset: 0 }];
  const h264 = { codec: 'h264', tag: 'avc1', tenBit: false };
  // Plays as it is.
  assert.equal(liveNeed(h264, aac), null);
  assert.equal(liveNeed({ codec: 'hevc', tag: 'hvc1' }, aac, { hevc: true }), null);
  assert.equal(liveNeed(h264, eac3, { plays: new Set(['eac3']) }), null, 'Edge plays E-AC-3 itself');
  assert.equal(liveNeed(null, aac), null, 'unknown picture: the sound decides');
  assert.equal(liveNeed(h264, []), null, 'no sound at all');
  // The sound only: the picture is copied.
  assert.equal(liveNeed(h264, eac3), 'copy');
  assert.equal(liveNeed(h264, [{ codec: 'dts', offset: 0 }, { codec: 'aac', offset: 0 }]), 'copy', 'the default track counts');
  assert.equal(liveNeed(h264, [{ codec: 'aac', offset: 0.4 }]), 'copy', 'sound that starts late');
  assert.equal(liveNeed({ codec: 'hevc', tag: 'hvc1' }, eac3, { hevc: true }), 'copy');
  assert.equal(liveNeed({ codec: 'hevc', tag: 'hev1' }, aac, { hevc: true }), 'copy', 'hev1 is relabelled, not re-encoded');
  // A picture this browser can't decode: H.264 made live.
  assert.equal(liveNeed({ codec: 'hevc', tag: 'hvc1' }, aac), 'hd', 'HEVC without HEVC (Firefox)');
  assert.equal(liveNeed({ codec: 'hevc', tag: 'hvc1' }, eac3), 'hd');
  assert.equal(liveNeed({ codec: 'av1' }, aac, { hevc: true }), 'hd');
  assert.equal(liveNeed({ codec: 'h264', tenBit: true }, aac), 'hd');
  assert.equal(liveNeed({ codec: 'vp9' }, aac), 'hd');
  // AV1 and VP9 the browser reported decoding smoothly (the desktop app, Chrome with a decoder for them): as they are.
  assert.equal(liveNeed({ codec: 'av1', tenBit: true }, aac, { plays: new Set(['av1']) }), null);
  assert.equal(liveNeed({ codec: 'vp9' }, aac, { plays: new Set(['vp9']) }), null);
  assert.equal(liveNeed({ codec: 'av1' }, eac3, { plays: new Set(['av1']) }), 'copy', 'the picture copied, the sound made live');
  assert.equal(liveNeed({ codec: 'av1' }, aac, { plays: new Set(['vp9']) }), 'hd');
  assert.equal(liveNeed({ codec: 'h264', tenBit: true }, aac, { plays: new Set(['h264', 'av1']) }), 'hd', 'only AV1/VP9 can be reported');
});

test('the setting off keeps browser copies exactly as before; on, none are served or made', { timeout: 30000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-live-copies-'));
  const before = process.env.LIVE_BROWSER_STREAMS;
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); if (before == null) delete process.env.LIVE_BROWSER_STREAMS; else process.env.LIVE_BROWSER_STREAMS = before; });
  delete process.env.LIVE_BROWSER_STREAMS;
  const file = path.join(dir, 'Film.2026.mp4');
  fs.writeFileSync(file, 'not really a video');
  const convert = await import('../src/convert.js?live-copies');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => null }); // null: the scan leaves the cache alone
  if (!convert.converterStatus().enabled) { t.skip('FFmpeg unavailable'); return; }
  const fixed = convert.fixPath(file), small = convert.h264Path(file);
  fs.mkdirSync(path.dirname(fixed), { recursive: true });
  fs.writeFileSync(fixed, 'audio-fixed copy');
  fs.writeFileSync(small, 'H.264 copy');
  // Off (unset, and 0): as before.
  for (const off of [undefined, '0']) {
    if (off == null) delete process.env.LIVE_BROWSER_STREAMS; else process.env.LIVE_BROWSER_STREAMS = off;
    assert.equal(convert.liveBrowserStreams(), false);
    assert.equal(convert.preferConverted(file, { browser: true }), small);
    assert.equal(convert.preferConverted(file, { browser: true, hevc: true }), fixed);
    assert.equal(convert.preferConverted(file), file);
  }
  // On: browsers get the file itself (a live stream of it where needed), nothing is queued.
  process.env.LIVE_BROWSER_STREAMS = '1';
  assert.equal(convert.liveBrowserStreams(), true);
  assert.equal(convert.preferConverted(file, { browser: true }), file);
  assert.equal(convert.preferConverted(file, { browser: true, hevc: true }), file);
  assert.deepEqual(convert.requestBrowserVideo(file), { fixable: false });
  assert.deepEqual(convert.requestBrowserAudio(file), { fixable: false });
  assert.equal(convert.queueBrowserVideo(file), false);
  assert.equal(convert.queueBrowserAudio(file), false);
  assert.equal(convert.setSync(file, 0.5).fixable, false);
  assert.equal(convert.jobState(file), null, 'nothing queued');
  // An MKV's own MP4 copy is still made (it replaces the MKV; it isn't a browser copy).
  const mkv = path.join(dir, 'Show.S01E01.mkv');
  fs.writeFileSync(mkv, 'mkv');
  assert.notEqual(convert.requestBrowserAudio(mkv).fixable, undefined);
  assert.ok(convert.jobFiles().queued.some((j) => j.file === mkv && j.kind === 'mp4') || convert.jobFiles().active.some((j) => j.file === mkv));
  await convert.cancel(mkv, { waitMs: 5000 });
});

test('keyframes come from the MP4 index, the same ones ffprobe sees', { skip: !hasFfmpeg, timeout: 30000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-live-kf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'film.mp4');
  // B-frames (an edit list and composition offsets) and keyframes every 1.5 s plus a forced one at 4.2 s.
  execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:r=24:d=12', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-bf', '2', '-g', '36', '-force_key_frames', '4.2', '-y', file]);
  const r = await mp4Keyframes(file, 0);
  const ff = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file])
    .toString().trim().split('\n').filter((l) => l.includes('K')).map((l) => Number(l.split(',')[0]));
  assert.equal(r.times.length, ff.length);
  r.times.forEach((x, i) => assert.ok(Math.abs(x - ff[i]) < 0.002, `${x} vs ${ff[i]}`));
  assert.equal(r.samples, 288);
  assert.equal(await mp4Keyframes(file, 1), null, 'no such track');
  assert.equal(await mp4Keyframes(path.join(dir, 'missing.mp4'), 0), null);
  fs.writeFileSync(path.join(dir, 'junk.mp4'), 'not an mp4 at all');
  assert.equal(await mp4Keyframes(path.join(dir, 'junk.mp4'), 0), null);
});

test('a copy stream\'s pieces start on keyframes and last at least 4 s', () => {
  const kf = [0, 2, 4, 5, 10.5, 11, 15, 19.8];
  const pieces = copyPieces(kf, 20);
  assert.deepEqual(pieces, [{ start: 0, gop: 0 }, { start: 4, gop: 2 }, { start: 10.5, gop: 4 }, { start: 15, gop: 6 }],
    '2 s joins 0, 5 joins 4, 11 joins 10.5, and 19.8 is too close to the end');
  assert.equal(pieceOfGop(pieces, 0), 0);
  assert.equal(pieceOfGop(pieces, 3), 1);
  assert.equal(pieceOfGop(pieces, 7), 3);
  const list = copyPlaylist(pieces, 20);
  assert.match(list, /#EXT-X-VERSION:7\n/);
  assert.match(list, /#EXT-X-MAP:URI="init\.mp4"\n/);
  assert.match(list, /#EXT-X-TARGETDURATION:7\n/, 'the longest piece (6.5 s), rounded up');
  assert.deepEqual([...list.matchAll(/#EXTINF:([\d.]+),\n(s\d+\.m4s)/g)].map((m) => [Number(m[1]), m[2]]),
    [[4, 's00000.m4s'], [6.5, 's00001.m4s'], [4.5, 's00002.m4s'], [5, 's00003.m4s']]);
  assert.equal(segmentIndex('s00003.m4s'), 3);
  assert.equal(segmentIndex('s00003.ts'), 3);
  assert.equal(segmentIndex('init.mp4'), null);
  // Seeks just past the keyframe, keeps the file's own time, relabels HEVC, numbers the parts by keyframe.
  const args = copyArgs({ input: 'in.mp4', dir: 'D', video: { index: 0, codec_name: 'hevc' }, audio: { index: 1 }, gop: 6, at: 15 });
  const at = (k) => args[args.indexOf(k) + 1];
  assert.equal(at('-ss'), '15.000500');
  assert.ok(args.includes('-copyts'));
  assert.equal(at('-c:v'), 'copy');
  assert.equal(at('-tag:v'), 'hvc1');
  assert.equal(at('-c:a'), 'aac');
  assert.equal(at('-hls_time'), '0');
  assert.equal(at('-hls_segment_type'), 'fmp4');
  assert.equal(at('-start_number'), '6');
  assert.equal(at('-output_ts_offset'), String(TS_BASE));
  assert.ok(!copyArgs({ input: 'in.mp4', dir: 'D', video: { index: 0, codec_name: 'h264' }, audio: null, gop: 0, at: 0 }).includes('-tag:v'));
  // Joining parts drops their styp and sidx boxes.
  const box = (type, body = '') => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length); b.write(type, 4, 'latin1'); b.write(body, 8, 'latin1'); return b; };
  const part = Buffer.concat([box('styp', 'msdh'), box('sidx', 'xx'), box('moof', 'aa'), box('mdat', 'bbbb')]);
  assert.deepEqual(fragmentBoxes(part).map((b) => b.toString('latin1', 4, 8)), ['moof', 'mdat']);
  assert.equal(fragmentBoxes(Buffer.concat([part, Buffer.from([0, 0, 0, 99])])), null, 'a cut-off part');
});

test('a copy stream plays on from piece to piece and from a seek, on the file\'s own timeline', { skip: !hasFfmpeg, timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-live-copy-'));
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone') });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const file = path.join(dir, 'film.mp4');
  // E-AC-3 sound (what Chrome can't play) next to a picture with keyframes every 2 s.
  execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:r=25:d=30', '-f', 'lavfi', '-i', 'sine=f=440:d=30',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-bf', '2', '-c:a', 'eac3', '-y', file]);
  const s = await streams.open('sig', { file, quality: 'copy', label: 'test' });
  assert.equal(s.copy, true);
  assert.equal(s.pieces.length, 8, '0, 4, 8 … 28 s');
  const listed = streams.playlist(s);
  assert.match(listed, /s00007\.m4s\n#EXT-X-ENDLIST/);
  const init = await streams.init(s);
  const times = (piece) => {
    const joined = path.join(dir, 'joined.mp4');
    fs.writeFileSync(joined, Buffer.concat([fs.readFileSync(init), fs.readFileSync(piece)]));
    const out = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'packet=stream_index,pts_time,flags,codec_name', '-of', 'csv=p=0', joined]).toString().trim().split('\n');
    const v = out.filter((l) => l.startsWith('0,')).map((l) => l.split(','));
    const a = out.filter((l) => l.startsWith('1,')).map((l) => Number(l.split(',')[1]));
    return { first: Number(v[0][1]), key: v[0][2].startsWith('K'), vmax: Math.max(...v.map((x) => Number(x[1]))), a0: Math.min(...a), a1: Math.max(...a) };
  };
  const codecs = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', init]).toString().trim().split('\n');
  assert.deepEqual(codecs, ['h264', 'aac'], 'the picture as it is, the sound as AAC');
  const p0 = times(await streams.segment(s, 0)), p1 = times(await streams.segment(s, 1));
  assert.ok(p0.key && p1.key, 'every piece starts on a keyframe');
  assert.ok(Math.abs(p0.first - TS_BASE) < 0.01);
  assert.ok(Math.abs(p1.first - (TS_BASE + 4)) < 0.01);
  assert.ok(Math.abs(p1.a0 - p0.a1) < 0.05, `the sound carries on (${p0.a1} → ${p1.a0})`);
  // A seek far ahead starts a new run there; its piece sits where the playlist says.
  const p5 = times(await streams.segment(s, 5));
  assert.ok(p5.key);
  assert.ok(Math.abs(p5.first - (TS_BASE + 20)) < 0.01, `piece 5 at 20 s (${p5.first})`);
  assert.ok(p5.a0 >= TS_BASE + 19.9 && p5.a0 < TS_BASE + 20.1);
  // Parts of joined pieces go (deleted in the background); the init file didn't change.
  const leftover = () => fs.readdirSync(s.dir).filter((n) => /^g\d+\.m4s$/.test(n) && pieceOfGop(s.pieces, Number(n.slice(1, 7))) <= 1).length;
  for (let i = 0; i < 50 && leftover(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(leftover(), 0);
  assert.equal(path.basename(await streams.init(s)), 'init.mp4');
  // Not an MP4: no copy stream (the server gives such a file the H.264 one).
  const mkv = path.join(dir, 'film.mkv');
  execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-c', 'copy', '-y', mkv]);
  await assert.rejects(streams.open('other', { file: mkv, quality: 'copy' }), { status: 409 });
  // Sanity: the probe the session used knows where the file starts.
  assert.equal((await probe(file)).start, 0);
});

test('copy streams hold no GPU encoder session: they never push a phone stream out, and pause instead of stopping', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-live-limit-'));
  const killed = [], paused = [];
  const spawnFn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 0; // pauseProcess ignores pid 0
    child.kill = () => { killed.push(child); setImmediate(() => child.emit('close', null)); };
    return child;
  };
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone'), spawnFn, caps: { nvenc: true, x264: true, zscale: true } });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const session = (key, copy = false) => {
    const s = { key, file: 'f.mp4', quality: copy ? 'copy' : '1080', label: key, audio: null, dir: path.join(dir, 'phone', key),
      info: { duration: 600, video: { index: 0, codec_name: 'h264' }, audios: [], start: 0 }, proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null,
      ...(copy && { copy: true, keyframes: [0, 4, 8], pieces: [{ start: 0, gop: 0 }, { start: 4, gop: 1 }, { start: 8, gop: 2 }], paused: false }) };
    fs.mkdirSync(s.dir, { recursive: true });
    streams.sessions.set(key, s);
    return s;
  };
  const max = Math.max(1, Number(process.env.PHONE_STREAMS_MAX) || 3);
  const phones = [];
  for (let i = 0; i < max; i++) { const s = session(`p${i}`); await streams.restart(s, 0); s.last = Date.now() - (max - i) * 1000 - (i === 0 ? 120_000 : 0); phones.push(s); }
  const copies = [session('c0', true), session('c1', true)];
  for (const c of copies) await streams.restart(c, 0);
  assert.equal(killed.length, 0, 'copy runs don\'t count towards PHONE_STREAMS_MAX');
  assert.ok(phones.every((s) => s.proc) && copies.every((s) => s.proc));
  // One more phone stream: the phone stream nobody has asked anything of for minutes makes room, never a copy run.
  const extra = session('extra');
  await streams.restart(extra, 0);
  assert.equal(phones[0].proc, null);
  assert.ok(copies.every((s) => s.proc));
  // Far ahead: a copy run pauses (keeps its place), and carries on when the player gets close.
  const c = copies[0];
  streams.pause(c); paused.push(c);
  assert.equal(c.paused, true);
  assert.ok(c.proc, 'still running, only paused');
  streams.resume(c);
  assert.equal(c.paused, false);
});

test('over the limit: a stream nobody has asked anything of for a minute goes before one still being watched', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lbs-over-'));
  const spawnFn = () => { const c = new EventEmitter(); c.stderr = new EventEmitter(); c.stdout = new EventEmitter(); c.kill = () => {}; return c; };
  const streams = new PhoneStreams({ dir: path.join(dir, 'phone'), spawnFn, caps: { nvenc: true, x264: true, zscale: true } });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const session = (key) => {
    const s = { key, file: 'f.mp4', quality: '1080', label: key, audio: null, dir: path.join(dir, 'phone', key),
      info: { duration: 600, video: { index: 0, codec_name: 'h264' }, audios: [], start: 0 }, proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null };
    fs.mkdirSync(s.dir, { recursive: true });
    streams.sessions.set(key, s);
    return s;
  };
  const max = Math.max(1, Number(process.env.PHONE_STREAMS_MAX) || 3);
  const list = [];
  for (let i = 0; i < max; i++) { const s = session(`w${i}`); await streams.restart(s, 0); list.push(s); }
  list[0].last = Date.now() - 20_000;           // asked least recently, still watching
  list[max - 1].last = Date.now() - 90_000;     // gone
  await streams.restart(session('new'), 0);
  assert.equal(list[max - 1].proc, null, 'the abandoned one made room');
  assert.ok(list[0].proc, 'the one still watching kept its stream');
});

test('a full encoder pool defers read-ahead and protects the viewer still waiting for a frame', async (t) => {
  const max = Math.max(1, Number(process.env.PHONE_STREAMS_MAX) || 3);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-demand-'));
  let starts = 0;
  const spawnFn = () => {
    starts++;
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit('close', null);
    return child;
  };
  const streams = new PhoneStreams({ dir: path.join(dir, 'p'), spawnFn, caps: { nvenc: true } });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const session = (key) => streams.open(key, { file: 'video.mp4', quality: '1080',
    info: { video: { index: 0 }, audios: [], duration: 600 } });
  const active = [];
  for (let i = 0; i < max; i++) {
    const s = await session('active' + i);
    await streams.restart(s, 0);
    s.last = Date.now() - (max - i) * 1000;
    s.next = i === max - 1 ? 35 : 0;
    active.push(s);
  }
  const waiting = await session('cached');
  fs.writeFileSync(path.join(waiting.dir, 's00000.ts'), 'cached');
  await streams.segment(waiting, 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(starts, max, 'a cache hit must not evict an active encoder');
  assert.ok(active.every((s) => s.proc));
  await streams.restart(waiting, 1);
  assert.equal(starts, max + 1);
  assert.equal(active.at(-1).proc, null, 'the longest buffer can make room for a requested piece');
  assert.ok(active.slice(0, -1).every((s) => s.proc));
  assert.ok(waiting.proc);
});

test('copy assembly yields, shares one writer and publishes only complete pieces from the current run', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-join-'));
  const streams = new PhoneStreams({ dir: path.join(dir, 'p'), caps: {} });
  t.after(() => { streams.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const part = Buffer.from([0, 0, 0, 9, 109, 100, 97, 116, 42]);
  const s = { dir, copy: true, next: 0, want: 0, start: 0, pieces: [{ gop: 0 }, { gop: 2 }], keyframes: [0, 2, 4], run: 1 };
  const write = (i) => fs.writeFileSync(path.join(dir, 'g00000' + i + '.m4s'), part);
  const piece = path.join(dir, 's00000.m4s');
  write(0);
  await streams.advance(s);
  assert.equal(fs.existsSync(piece), false);
  write(1);
  const first = streams.advance(s);
  assert.equal(fs.existsSync(piece), false, 'no synchronous media payload I/O');
  assert.equal(streams.advance(s), first, 'the second reader shares the in-flight join');
  s.run++; // a seek replaced this run while the I/O was in flight
  await first;
  assert.equal(fs.existsSync(piece), false);
  assert.equal(s.next, 0);
  await Promise.all([streams.advance(s), streams.advance(s)]);
  assert.deepEqual(fs.readFileSync(piece), Buffer.concat([part, part]));
  assert.equal(s.next, 1);
  assert.equal(fs.existsSync(piece + '.tmp'), false);
});
