// LIVE_BROWSER_STREAMS through the server: a browser that says what it plays gets a live stream of a file it can't
// play as it is, in place of a browser copy; with the setting off, the same request gets the file as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const hasFfmpeg = (() => { try { execFileSync(FFMPEG, ['-version'], { stdio: 'ignore' }); execFileSync(process.env.FFPROBE || 'ffprobe', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

async function startServer(t, live, vp9 = false, hevc = false) {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-live-api-'));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const media = path.join(app, 'media'); await fs.mkdir(media);
  // E-AC-3 sound (Chrome and Firefox can't play it) and plain AAC, both with an H.264 picture.
  const make = (name, audio) => execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:r=25:d=12', '-f', 'lavfi', '-i', 'sine=f=440:d=12',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-c:a', audio, '-y', path.join(media, name)]);
  make('Loud.Film.2020.mp4', 'eac3');
  make('Quiet.Film.2021.mp4', 'aac');
  if (vp9) execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=160x90:r=10:d=6',
    '-f', 'lavfi', '-i', 'sine=d=6', '-map', '0:v', '-map', '1:a', '-map', '1:a',
    '-c:v', 'libvpx-vp9', '-speed', '8', '-g', '20', '-c:a', 'aac', path.join(media, 'sample.mp4')]);
  if (hevc) {
    const file = path.join(media, 'Tagged.2020.mp4');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=160x90:r=10:d=10',
      '-f', 'lavfi', '-i', 'sine=d=10', '-c:v', 'libx265', '-x265-params', 'log-level=error:pools=1', '-g', '20',
      '-tag:v', 'hev1', '-c:a', 'aac', '-movflags', '+faststart', file]);
    execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-c', 'copy', '-tag:v', 'hvc1', path.join(media, 'Native.2020.mp4')]);
    execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-c', 'copy', '-tag:v', 'hev1', '-movflags', 'frag_keyframe+empty_moov', path.join(media, 'Fragmented.2020.mp4')]);
  }
  for (const entry of await fs.readdir(root)) if (entry.endsWith('.js') || entry === 'package.json') await fs.copyFile(path.join(root, entry), path.join(app, entry));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local', LIVE_BROWSER_STREAMS: live ? '1' : '0',
    CONVERT: vp9 || hevc ? 'on' : 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let logs = ''; child.stdout.on('data', (c) => { logs += c; }); child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child); await new Promise((r) => child.exitCode !== null ? r() : child.once('exit', r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(String(c)); if (ready) { clearTimeout(timer); resolve(Number(ready[1])); } });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const headers = { 'cf-access-authenticated-user-email': 'owner@test.local' };
  const api = async (url) => { const r = await fetch(base + url, { headers }); const data = await r.json(); assert.equal(r.status, 200, JSON.stringify(data)); return data; };
  return { base, api, headers };
}
const id = (name) => Buffer.from(name).toString('base64url');

test('LIVE_BROWSER_STREAMS=1: a file whose sound this browser can\'t play streams live with its own picture', { skip: !hasFfmpeg, timeout: 120000 }, async (t) => {
  const { base, api } = await startServer(t, true);
  const loud = id('Loud.Film.2020.mp4'), quiet = id('Quiet.Film.2021.mp4');
  // Chrome (no E-AC-3): the copy stream, named as such.
  const link = await api(`/api/play-link?kind=lib&id=${loud}&variant=browser&quality=original&plays=`);
  assert.equal(link.live, 'copy');
  assert.equal(link.quality, 'copy');
  assert.equal(link.ext, 'm3u8');
  assert.match(link.url, /\/phonecopy\/\d+\/[\w-]+\/index\.m3u8$/);
  const list = await (await fetch(base + link.url)).text();
  assert.match(list, /#EXT-X-MAP:URI="init\.mp4"/);
  const dirUrl = base + link.url.replace(/index\.m3u8$/, '');
  const init = await fetch(`${dirUrl}init.mp4`);
  assert.equal(init.status, 200);
  assert.equal(init.headers.get('content-type'), 'video/mp4');
  await init.arrayBuffer();
  const piece = await fetch(`${dirUrl}s00000.m4s`);
  assert.equal(piece.status, 200);
  assert.ok((await piece.arrayBuffer()).byteLength > 1000);
  assert.equal((await fetch(`${dirUrl}s00000.ts`)).status, 404, 'a copy stream has no MPEG-TS pieces');
  // Edge plays E-AC-3 itself: the file. So does a file with AAC sound, and a player that doesn't say what it plays (a TV).
  assert.match((await api(`/api/play-link?kind=lib&id=${loud}&variant=browser&quality=original&plays=ac3,eac3`)).url, /Loud\.Film\.2020\.mp4$/);
  assert.match((await api(`/api/play-link?kind=lib&id=${quiet}&variant=browser&quality=original&plays=`)).url, /Quiet\.Film\.2021\.mp4$/);
  assert.match((await api(`/api/play-link?kind=lib&id=${loud}&variant=browser`)).url, /Loud\.Film\.2020\.mp4$/);
  assert.match((await api(`/api/play-link?kind=lib&id=${loud}&variant=tv`)).url, /Loud\.Film\.2020\.mp4$/);
  // The bitrates say which files come as a live stream here; without plays, nothing is added.
  const rates = (await api(`/api/bitrates?ids=${loud},${quiet}&variant=browser&plays=`)).bitrates;
  assert.deepEqual([rates[loud].live, rates[quiet].live], ['copy', null]);
  assert.equal('live' in (await api(`/api/bitrates?ids=${loud}`)).bitrates[loud], false);
  // The audio check makes nothing and says to move to the live stream.
  const audio = await api(`/api/media/lib/${loud}/audio?plays=`);
  assert.equal(audio.live, true);
  assert.equal(audio.fixable, false);
  assert.equal(audio.job, null);
  // On the live stream ("phone"), everything plays; a picked track stays on a live stream (no single-language copy).
  const onStream = await api(`/api/media/lib/${loud}/audio?plays=phone`);
  assert.equal(onStream.browserSafe, true);
  const track = onStream.tracks[0].index;
  const picked = await api(`/api/play-link?kind=lib&id=${loud}&variant=browser&audio=${track}&audioSource=${onStream.audioSource}`);
  assert.equal(picked.ready, true);
  assert.equal(picked.track, track);
  assert.match(picked.url, new RegExp(`/phonecopy-a${track}/`));
  const following = await api(`/api/play-link?kind=lib&id=${loud}&variant=phonecopy&audio=${track}&audioSource=${onStream.audioSource}`);
  assert.match(following.url, new RegExp(`/phonecopy-a${track}/`));
  // Stats for nerds says what it is.
  const info = await api(`/api/stream-info?src=${encodeURIComponent(link.url)}`);
  assert.match(info.served, /Live stream for this browser/);
});

test('LIVE_BROWSER_STREAMS off: the same requests get the file, as before', { skip: !hasFfmpeg, timeout: 120000 }, async (t) => {
  const { api } = await startServer(t, false);
  const loud = id('Loud.Film.2020.mp4');
  const link = await api(`/api/play-link?kind=lib&id=${loud}&variant=browser&quality=original&plays=`);
  assert.equal(link.live, undefined);
  assert.equal(link.quality, 'original');
  assert.match(link.url, /Loud\.Film\.2020\.mp4$/);
  const audio = await api(`/api/media/lib/${loud}/audio?plays=`);
  assert.equal(audio.live, false);
  assert.equal(audio.browserSafe, false);
});

test('VP9 playback capability survives an audio change and auto quality', { skip: !hasFfmpeg, timeout: 60000 }, async (t) => {
  if (!execFileSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).includes('libvpx-vp9')) return t.skip('No VP9 encoder');
  const { api, base } = await startServer(t, true, true);
  const sample = id('sample.mp4');
  const path = `/api/play-link?kind=lib&id=${sample}&variant=browser`;
  // The converter detects its capabilities asynchronously on startup.
  let fallback;
  for (let i = 0; i < 50; i++) {
    fallback = await api(path + '&quality=original&plays=');
    if (fallback.live === 'hd') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(fallback.live, 'hd');
  const audio = await api(`/api/media/lib/${sample}/audio?plays=vp9`);
  const select = path + '&audio=2&audioSource=' + audio.audioSource;
  assert.equal((await api(select)).live, 'hd', 'older clients still get compatible video');
  const picked = await api(select + '&plays=vp9');
  assert.equal(picked.live, 'copy');
  assert.equal(picked.track, 2);
  assert.match(picked.url, /phonecopy-a2/);
  assert.equal((await fetch(base + picked.url.replace('index.m3u8', 's00000.m4s'))).status, 200);
  assert.equal((await api(path + '&quality=auto&plays=vp9')).quality, 'original');
});

test('Tizen in live mode gets hvc1 without re-encoding HEVC, compatible files still play directly', { skip: !hasFfmpeg, timeout: 60000 }, async t => {
  if (!execFileSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).includes('libx265')) return t.skip('No HEVC encoder');
  const { base, api, headers } = await startServer(t, true, false, true);
  const url = name => '/api/play-link?kind=lib&variant=browser-hevc&id=' + id(name + '.2020.mp4');
  const tv = async name => {
    const r = await fetch(base + url(name), { headers: { ...headers, 'user-agent': 'SMART-TV Linux Tizen 5.5' } });
    assert.equal(r.status, 200);
    return r.json();
  };
  // Wait for converter initialisation, not a particular TV result.
  for (let i = 0; i < 50; i++) {
    if ((await api(url('Tagged') + '&quality=original&plays=hevc')).live === 'copy') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const link = await tv('Tagged');
  assert.match(link.url, /\/tizen-hevc\//);
  assert.equal(link.quality, 'original');
  assert.match((await tv('Fragmented')).url, /\/phonehd\//);
  assert.match((await tv('Native')).url, /Native\.2020\.mp4$/);
  const normal = (await api(url('Tagged'))).url;
  assert.match(normal, /\/browser-hevc\//);
  const bytes = async path => Buffer.from(await (await fetch(base + path)).arrayBuffer());
  const original = await bytes(normal);
  const tvFile = await bytes(link.url);
  const tag = original.indexOf('hev1');
  assert.ok(tag > 0);
  const expected = Buffer.from(original);
  expected.write('hvc1', tag);
  assert.ok(expected.equals(tvFile), 'only the sample entry changes');
  for (const [start, end] of [[tag - 8, tag + 1], [tag + 1, tag + 2], [tag + 2, tag + 20], [0, 7]]) {
    const r = await fetch(base + link.url, { headers: { Range: `bytes=${start}-${end}` } });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), `bytes ${start}-${end}/${original.length}`);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), expected.subarray(start, end + 1));
  }
  assert.ok((await bytes(normal)).equals(original), 'the source and other players are untouched');
  const streams = JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-of', 'json',
    '-show_entries', 'stream=codec_name,codec_tag_string', '-i', 'pipe:0'], { input: tvFile })).streams;
  assert.ok(streams.some(s => s.codec_name === 'hevc' && s.codec_tag_string === 'hvc1'));
  assert.ok(streams.some(s => s.codec_name === 'aac'));
});
