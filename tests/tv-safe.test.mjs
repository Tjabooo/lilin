import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { tvPlays, tvQuality } from '../src/tv-safe.js';

const h264 = { codec_name: 'h264', pix_fmt: 'yuv420p', codec_tag_string: 'avc1' };
const hevc = { codec_name: 'hevc', pix_fmt: 'yuv420p10le', codec_tag_string: 'hvc1' };
const a = (codec_name, index = 1, language = 'eng') => ({ codec_name, index, language });

test('only what every TV plays goes out as a file', () => {
  assert.ok(tvPlays({ ext: 'mp4', video: h264, audio: a('aac') }));
  assert.ok(tvPlays({ ext: 'mp4', video: hevc, audio: a('eac3') }));
  assert.ok(tvPlays({ ext: 'mp4', video: h264, audio: null }));
  assert.ok(!tvPlays({ ext: 'mkv', video: h264, audio: a('aac') }), 'MKV');
  assert.ok(!tvPlays({ ext: 'mp4', video: { ...h264, pix_fmt: 'yuv420p10le' }, audio: a('aac') }), '10-bit H.264 (anime)');
  assert.ok(!tvPlays({ ext: 'mp4', video: { ...hevc, codec_tag_string: 'hev1' }, audio: a('aac') }), 'hev1');
  assert.ok(!tvPlays({ ext: 'mp4', video: { codec_name: 'av1', pix_fmt: 'yuv420p' }, audio: a('aac') }), 'AV1');
  for (const codec of ['dts', 'truehd', 'opus', 'flac']) assert.ok(!tvPlays({ ext: 'mp4', video: h264, audio: a(codec) }), codec);
  assert.ok(!tvPlays({ ext: 'mp4', video: null, audio: a('aac') }));
  assert.equal(tvQuality('480'), '480');
  assert.equal(tvQuality('hd'), '1080');
});

const source = await fs.readFile(new URL('../src/server.js', import.meta.url), 'utf8');
function server({ video = h264, audios = [a('aac')], preferred = null } = {}) {
  const context = vm.createContext({ HttpError: Error, LAN_IP: '10.0.0.2', PORT: 8080, path, tvPlays, tvQuality,
    fs: { existsSync: () => true }, burnSubtitle: async () => {}, streamFile: async (k, id, variant) => `/v/${variant === 'browser' ? 'browser' : 'film'}.mp4`,
    converter: { probeAudio: async () => audios, audioSourceKey: (f) => `key:${f}`, matchAudioTrack: (t, all) => all.find((x) => x.language === t.language) },
    probePhone: async () => ({ video, audios }), pickAudio: (all) => all[0], audioPreference: async () => preferred, trackLanguage: (t) => t.language,
    filePlayLink: (k, id, variant) => ({ url: `/play/${variant}`, ext: 'mp4' }), phoneLink: async (k, id, variant, audio) => ({ url: `/play/${variant}/${audio}`, ext: 'm3u8' }) });
  const start = source.indexOf('async function tvLink(');
  vm.runInContext(source.slice(start, source.indexOf('// The phone stream', start)), context);
  return (opts) => context.tvLink({}, 'lib', 'x', opts).then((l) => l.url);
}
const dual = [a('aac', 1, 'eng'), a('aac', 2, 'jpn')];

test('a TV gets the file when it can, else the H.264 stream', async () => {
  assert.equal(await server()({}), '/play/tv');
  assert.equal(await server({ audios: [a('dts')] })({}), '/play/phone1080/null');
  assert.equal(await server()({ stream: true }), '/play/phone1080/null', 'refused by the TV');
  assert.equal(await server()({ quality: '720' }), '/play/phone720/null', 'slow connection');
  assert.equal(await server()({ sub: 'en', quality: '480', lan: true }), 'http://10.0.0.2:8080/play/phone480-sen/null');
});

test('the TV speaks the language heard on the phone, or the preferred one', async () => {
  const link = server({ audios: dual });
  assert.equal(await link({ sub: 'en', track: '2', trackSource: 'key:/v/film.mp4' }), '/play/phone1080-sen/2');
  assert.equal(await link({ track: '2', trackSource: 'key:/v/film.mp4' }), '/play/phone1080/2', 'the file would start in English');
  assert.equal(await link({ track: '1', trackSource: 'key:/v/film.mp4' }), '/play/tv');
  assert.equal(await link({ track: '2', trackSource: 'key:/v/browser.mp4' }), '/play/phone1080/2', 'numbered in the browser copy');
  assert.equal(await server({ audios: dual, preferred: dual[1] })({ sub: 'en' }), '/play/phone1080-sen/2');
});
