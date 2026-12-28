// Lighter quality for phones: a live HLS stream of a big video at 1080p, 720p or 480p. The original file is
// never touched or copied. ffmpeg turns the part being watched into 4-second H.264 + stereo AAC pieces
// in a temporary folder, a few minutes ahead of the player at most, and they are deleted again soon.
//
// The playlist lists every piece of the whole video up front (a normal VOD playlist), so the player knows
// the duration and seeks natively. Piece n always covers [n*4, n*4+4) s: ffmpeg starts at a piece's start
// (-ss) with keyframes forced every 4 s and its timestamps shifted back onto the video's own timeline
// (-output_ts_offset), so pieces made by different runs fit together. A seek outside what is being made
// restarts ffmpeg at the wanted piece (about a second on a 4K HEVC film).
//
// Every run's timestamps also sit TS_BASE seconds up. A run from the very beginning has timestamps just below
// zero (the AAC encoder's first frame; with B-frames the picture's decode times too, 125 ms with NVENC), and
// ffmpeg then moves that whole run up to make them positive, but not a run started later, where they already
// are. A stream played from the start therefore overlapped the pieces of its next run by that much.
//
// Measured on the server (i5-14600KF, GTX 1650, CPU decode + NVENC): a 2160p HEVC film at ~10x realtime.
//
// The same engine also streams to computers whose browser can't play a file as it is (LIVE_BROWSER_STREAMS, in place of
// the browser copies convert.js used to keep): quality "hd" is the H.264 stream above at up to 1080p and a higher
// bitrate; quality "copy" keeps the picture exactly as it is and only makes the sound (stereo AAC) live, for files
// whose picture plays but whose sound (AC-3, E-AC-3, DTS, TrueHD) or timing doesn't. Measured on the server: first data
// after 0.15-0.35 s, 35-57x realtime, no GPU encoder session. A copied picture can only be cut at the file's own
// keyframes, so a "copy" stream works differently (see copyArgs and assemble): its pieces are fMP4 (hls.js can't read
// HEVC from MPEG-TS, and Safari only plays HEVC in fMP4) and their edges come from the MP4's index (mp4-keyframes.js).
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isHdr, capabilities, burnFilter } from './travel.js';
import { trackChild } from './load.js';
import { mediaLength, interlaced } from './convert.js';
import { pauseProcess } from './priority.js';
import { mp4Keyframes, copyPieces } from './mp4-keyframes.js';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';
export const SEGMENT = 4; // seconds per piece
export const TS_BASE = 10; // seconds every run's timestamps are raised by (see above)
const AHEAD = 75;          // pieces (5 min) made ahead of the player before ffmpeg is stopped
const BEHIND = 30;         // pieces (2 min) kept behind the player for short rewinds
const JUMP = 6;            // a request this far past what ffmpeg is making restarts it there
const STOP_IDLE_MS = 90_000;       // nobody asked for a piece: stop ffmpeg (a paused player)
const DROP_IDLE_MS = 20 * 60_000;  // ...and forget the session and its pieces
const WAIT_MS = 45_000;
const MAX_RUNNING = Math.max(1, Number(process.env.PHONE_STREAMS_MAX) || 3);
const ABANDONED_MS = 60_000; // a player that hasn't asked for anything in a minute has gone (playing ones ask every few seconds)
// The GPU refused an encode (out of encoder sessions while conversions and other streams hold them, out of
// memory): streams use x264 for this long, then try the GPU again. It used to stay on the CPU, silently,
// until the next restart.
const NVENC_RETRY_MS = 10 * 60_000;

// kbps. Phones: 1080p is plenty sharp; 720p is the data saver; 480p is for lines under ~4 Mbps (dave 12-13: 1.8 Mbps
// from abroad froze on 720p, the lowest there was).
export const QUALITIES = {
  1080: { height: 1080, cq: 23, video: 6000, max: 10000, audio: 160 },
  720: { height: 720, cq: 25, video: 2500, max: 4000, audio: 128 },
  480: { height: 480, cq: 27, video: 950, max: 1500, audio: 96 },
  // Computers (LIVE_BROWSER_STREAMS): the picture a browser can't decode (HEVC in Firefox, AV1, 10-bit H.264) at its own
  // size up to 1080p, sharper than a phone's 1080p; and the picture as it is with only the sound made live.
  hd: { height: 1080, cq: 21, video: 10000, max: 16000, audio: 192 },
  copy: { copy: true, audio: 192 },
};
export const validQuality = (q) => Object.hasOwn(QUALITIES, String(q));
// The qualities a phone (or the Quality menu) picks; the other two are only chosen by the server.
export const PHONE_QUALITIES = ['1080', '720', '480'];

// What counts as "too heavy for a phone": above 1080p, or a bitrate that stutters on mobile data.
export const HEAVY_HEIGHT = 1100;
export const HEAVY_BITS = 25_000_000;
export const isHeavy = (info) => Boolean(info && ((info.height || 0) > HEAVY_HEIGHT || (info.bitrate || 0) > HEAVY_BITS));
// iPhones and iPads away from home (ebi 2026-12-28): Safari keeps few seconds ready of a file this heavy, and a busy scene
// takes three times the average. A 24 Mbps episode froze on a 280 Mbps line exactly in its 68 Mbps scene; light copies of
// the same show never did. An iPad ("auto-pad") goes by weight alone: a light 4K file still plays as it is there.
export const APPLE_HEAVY_BITS = 15_000_000;
export const heavyFor = (info, quality) => (quality === 'auto-pad' ? (info?.bitrate || 0) > APPLE_HEAVY_BITS
  : isHeavy(info) || (quality === 'auto-phone' && (info?.bitrate || 0) > APPLE_HEAVY_BITS));
// What an Apple device's "auto" means here. At home nothing is lightened that wasn't before.
export function appleAuto(quality, userAgent, atHome) {
  if (quality === 'auto-pad') return atHome === true ? 'original' : quality;
  if (quality === 'auto' && atHome !== true && /\b(iPhone|iPod)\b/.test(String(userAgent || ''))) return 'auto-phone';
  return quality;
}

// The playlist for a video of `duration` seconds: every piece listed, so the player can seek anywhere.
// A tail under 0.4 s joins the last piece (ffmpeg may not make a piece that short).
export const pieceCount = (duration) => Math.max(1, Math.ceil(duration / SEGMENT - 0.1));
export function playlist(duration) {
  const count = pieceCount(duration);
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${SEGMENT + 1}`, '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (let n = 0; n < count; n++) {
    const len = n === count - 1 ? duration - n * SEGMENT : SEGMENT;
    lines.push(`#EXTINF:${Math.max(0.001, len).toFixed(3)},`, segmentName(n));
  }
  lines.push('#EXT-X-ENDLIST', '');
  return lines.join('\n');
}
export const segmentName = (n, ext = 'ts') => `s${String(n).padStart(5, '0')}.${ext}`;
export const segmentIndex = (name) => { const m = /^s(\d{5})\.(?:ts|m4s)$/.exec(name); return m ? Number(m[1]) : null; };

// A "copy" stream's playlist: its pieces start on keyframes (copyPieces), so their lengths vary; fMP4 needs the init
// segment (EXT-X-MAP, version 7).
export function copyPlaylist(pieces, duration) {
  const lens = pieces.map((p, n) => Math.max(0.001, (n === pieces.length - 1 ? duration : pieces[n + 1].start) - p.start));
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${Math.max(SEGMENT + 1, Math.ceil(Math.max(...lens)))}`,
    '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MAP:URI="init.mp4"'];
  lens.forEach((len, n) => lines.push(`#EXTINF:${len.toFixed(3)},`, segmentName(n, 'm4s')));
  lines.push('#EXT-X-ENDLIST', '');
  return lines.join('\n');
}
export const gopName = (k) => `g${String(k).padStart(6, '0')}.m4s`;

// Never upscale, square pixels, even sizes; HDR tone-mapped to SDR (phones get BT.709 H.264).
export function videoFilter(video, height, { tonemap = true } = {}) {
  const deint = interlaced(video) ? 'bwdif=mode=send_frame:deint=interlaced,' : ''; // DVD/TV recordings: no combing
  const scale = `${deint}scale='trunc(min(${height},ih)*dar/2+0.5)*2':'trunc(min(${height},ih)/2)*2':flags=bicubic,setsar=1`;
  if (!tonemap || !isHdr(video)) return `${scale},format=yuv420p`;
  const tin = video.color_transfer === 'arib-std-b67' ? 'arib-std-b67' : 'smpte2084';
  return `${scale},zscale=tin=${tin}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100,format=gbrpf32le,`
    + 'zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
}

// ffmpeg arguments for pieces `start`… of one stream.
// linear: read the input from its start without seeking (a file still downloading whose end isn't there yet, see
// partial-stream.js linearStart); only for a run from the very beginning.
// burn: an .srt drawn into the picture. ffmpeg's timestamps start at 0 where a run starts (-ss), so they're moved to the
// film's own time for the subtitles and back after.
export function streamArgs({ input, dir, video, audio, quality, start = 0, encoder = 'nvenc', tonemap = true, linear = false, burn = null }) {
  const q = QUALITIES[quality];
  const at = start * SEGMENT;
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
  // Tone mapping is the slow part of a 4K HDR stream: decoding on the GPU leaves it more of the CPU (13 % faster on
  // the server, same picture). A GPU that can't do it ends in the x264 fallback below, without this.
  if (encoder === 'nvenc' && tonemap && isHdr(video)) args.push('-hwaccel', 'cuda');
  if (at > 0) args.push('-ss', String(at));
  else if (linear) args.push('-seekable', '0');
  args.push('-i', input, '-map', `0:${video.index}`);
  if (audio) args.push('-map', `0:${audio.index}`);
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-vf', videoFilter(video, q.height, { tonemap })
    + (burn ? (at > 0 ? `,setpts=PTS+${at}/TB,${burnFilter(burn)},setpts=PTS-${at}/TB` : `,${burnFilter(burn)}`) : ''));
  args.push(...(encoder === 'nvenc'
    ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(q.cq), '-b:v', `${q.video}k`, '-forced-idr', '1']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(q.cq)]),
  // No B-frames: with them a keyframe is written a few frames before its own time, and a piece's sound is cut
  // where its keyframe is written. A piece then ended its sound that much early (85 ms with NVENC) while the
  // next run starts its sound exactly on the piece's edge: a hole in the sound wherever two runs meet.
  '-bf', '0',
  '-maxrate', `${q.max}k`, '-bufsize', `${q.max * 2}k`, '-profile:v', 'high',
  '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT})`);
  if (isHdr(video) && tonemap) args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
  if (audio) args.push('-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', `${q.audio}k`);
  args.push('-f', 'hls', '-hls_time', String(SEGMENT), '-hls_list_size', '0', '-hls_flags', 'temp_file',
    '-hls_segment_type', 'mpegts', '-start_number', String(start), '-output_ts_offset', String(at + TS_BASE),
    '-hls_segment_filename', path.join(dir, 's%05d.ts'), path.join(dir, 'ffmpeg.m3u8'));
  return args;
}

// ffmpeg arguments for a "copy" stream from piece `piece` on. ffmpeg's HLS muxer with hls_time 0 cuts at every keyframe,
// so each part it writes (gNNNNNN.m4s) is one keyframe's group of pictures, numbered by that keyframe's place in the
// file (-start_number): any run that starts on a keyframe names the same part the same way, wherever it started.
// assemble() joins the parts into the playlist's pieces.
// - The seek lands half a millisecond after the keyframe: ffmpeg seeks to the keyframe at or before the time asked
//   (by presentation time), so the keyframe itself, never the one before it. A run from the start seeks too: tested on
//   the server, a run from 0 without it put its pieces 1 ms off the same pieces from a seeking run.
// - -copyts with frag_discont: every fragment carries the file's own time (+ TS_BASE). Without them the fMP4 muxer
//   starts each run's fragments at 0 and moves the real start into that run's init segment, so pieces of different
//   runs couldn't share one init segment (the player only loads one). With them every run's init is byte-identical.
// at: the piece's first keyframe, in seconds from the start of the file (as ffmpeg's -ss counts).
export function copyArgs({ input, dir, video, audio, gop, at }) {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-ss', (Math.max(0, at) + 0.0005).toFixed(6), '-copyts',
    '-i', input, '-map', `0:${video.index}`];
  if (audio) args.push('-map', `0:${audio.index}`);
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'copy');
  // Safari and Chrome want HEVC labelled hvc1 (many downloads say hev1); the browser copies were relabelled the same way.
  if (video.codec_name === 'hevc') args.push('-tag:v', 'hvc1');
  if (audio) args.push('-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', `${QUALITIES.copy.audio}k`);
  args.push('-f', 'hls', '-hls_time', '0', '-hls_list_size', '0', '-hls_flags', 'temp_file', '-hls_segment_type', 'fmp4',
    '-hls_segment_options', 'movflags=+frag_discont', '-hls_fmp4_init_filename', `i${gop}.mp4`, '-start_number', String(gop),
    '-output_ts_offset', String(TS_BASE), '-hls_segment_filename', path.join(dir, 'g%06d.m4s'), path.join(dir, 'ffmpeg.m3u8'));
  return args;
}

// The boxes of an fMP4 part that go into a piece: everything but its styp and sidx (a piece joins several parts, and
// a segment index in the middle of one would point at the wrong bytes).
export function fragmentBoxes(buf) {
  const keep = [];
  let at = 0;
  while (at + 8 <= buf.length) {
    let size = buf.readUInt32BE(at);
    if (size === 1 && at + 16 <= buf.length) size = Number(buf.readBigUInt64BE(at + 8));
    else if (size === 0) size = buf.length - at;
    if (size < 8 || at + size > buf.length) return null;
    const type = buf.toString('latin1', at + 4, at + 8);
    if (type !== 'styp' && type !== 'sidx') keep.push(buf.subarray(at, at + size));
    at += size;
  }
  return at === buf.length ? keep : null;
}

const probeCache = new Map();
function runProbe(input, { size, timeout = 60000, linear = false }) {
  return new Promise((resolve, reject) => {
    execFile(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', ...(linear ? ['-seekable', '0'] : []), input],
      { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
        if (error) return reject(new Error('Couldn’t read this video.'));
        try {
          const info = JSON.parse(stdout);
          const streams = info.streams || [];
          const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
          const audios = streams.filter((s) => s.codec_type === 'audio');
          // The picture's and sound's length: an MKV's container also counts subtitle tracks that run on past the
          // episode, which made the stream minutes too long, with pieces that can never be made and no end.
          const duration = mediaLength(info) || Number(video?.duration) || 0;
          const bitrate = Number(info.format?.bit_rate) || (duration > 0 ? (size * 8) / duration : 0);
          if (!video || !(duration > 0)) return reject(new Error('Couldn’t read this video.'));
          // start: where ffmpeg's -ss counts from (the earliest stream's start), for "copy" streams' keyframe times.
          resolve({ duration, height: Number(video.height) || 0, width: Number(video.width) || 0, bitrate, video, audios, start: Number(info.format?.start_time) || 0 });
        } catch { reject(new Error('Couldn’t read this video.')); }
      });
  });
}
// The same for something ffmpeg reads over HTTP (partial-stream.js), where reads may wait for the download.
export const probeInput = runProbe;
// { duration, height, bitrate, video, audios } for a file (cached per file version).
export function probe(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { return Promise.reject(Object.assign(new Error('That file is no longer on the server.'), { status: 404 })); }
  const key = `${file}|${stat.size}|${stat.mtimeMs}`;
  if (!probeCache.has(key)) {
    if (probeCache.size > 200) probeCache.clear();
    const p = runProbe(file, { size: stat.size });
    p.catch(() => probeCache.delete(key));
    probeCache.set(key, p);
  }
  return probeCache.get(key);
}

// The audio stream to carry: the chosen stream index, else the default track, else the first.
export function pickAudio(audios, index = null) {
  if (index != null) { const chosen = audios.find((a) => a.index === index); if (chosen) return chosen; }
  return audios.find((a) => a.disposition?.default) || audios[0] || null;
}

// The keyframes (seconds) of a file a "copy" stream can be made from, or null: an MP4/MOV whose index lists them
// (mp4-keyframes.js), its first one where ffprobe says the picture starts. Cached per file version.
const keyframeCache = new Map();
export function copyKeyframes(file, info) {
  if (!/\.(mp4|m4v|mov)$/i.test(file) || !info?.video) return Promise.resolve(null);
  let stat;
  try { stat = fs.statSync(file); } catch { return Promise.resolve(null); }
  const key = `${file}|${stat.size}|${stat.mtimeMs}|${info.video.index}`;
  if (!keyframeCache.has(key)) {
    if (keyframeCache.size > 100) keyframeCache.clear();
    keyframeCache.set(key, mp4Keyframes(file, info.video.index).then((r) => {
      if (!r) return null;
      const first = Number(info.video.start_time);
      // Not where ffmpeg starts the picture: the edit list was read differently, so the cuts would be too.
      if (Number.isFinite(first) && Math.abs(r.times[0] - first) > 0.05) return null;
      const frames = Number(info.video.nb_frames);
      if (frames > 0 && frames !== r.samples) return null;
      return r.times;
    }).catch(() => null));
  }
  return keyframeCache.get(key);
}
// The piece a keyframe's part belongs to.
export function pieceOfGop(pieces, gop) {
  let lo = 0, hi = pieces.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pieces[mid].gop <= gop) lo = mid; else hi = mid - 1; }
  return lo;
}

export class PhoneStreams {
  constructor({ dir, ffmpeg = FFMPEG, spawnFn = spawn, caps = null } = {}) {
    this.dir = dir;
    this.ffmpeg = ffmpeg;
    this.spawnFn = spawnFn;
    this.sessions = new Map();
    this.closed = false;
    this.caps = caps; // { nvenc, x264, zscale }; probed on first use
    this.nvencRetryAt = 0; // the GPU refused an encode: x264 until then
    fs.rmSync(dir, { recursive: true, force: true }); // pieces from before a restart are useless
    this.timer = setInterval(() => this.sweep(), 15_000);
    this.timer.unref?.();
  }

  async capabilities() {
    if (!this.caps) this.caps = await capabilities();
    return this.caps;
  }

  // One session per play link (its signature). Same link = same session, also across pieces.
  // `info` = already probed (a file still downloading is read over HTTP, see partial-stream.js).
  // linear(): true while a run from the beginning should read the input without seeking (streamArgs).
  async open(key, { file, quality, audioIndex = null, label = '', info: known = null, linear = null, burn = null }) {
    let s = this.sessions.get(key);
    if (s) { s.last = Date.now(); return s; }
    if (!validQuality(quality)) throw Object.assign(new Error('Unknown quality.'), { status: 400 });
    const info = known || await probe(file);
    // A copied picture needs the file's keyframes (only read from an MP4's index; never for a file still downloading).
    const copy = Boolean(QUALITIES[quality].copy);
    const keyframes = copy && !known ? await copyKeyframes(file, info) : null;
    if (copy && !keyframes) throw Object.assign(new Error('This video can’t be streamed with its own picture.'), { status: 409 });
    s = this.sessions.get(key); // opened meanwhile
    if (s) return s;
    const safe = key.replace(/[^\w-]/g, '').slice(0, 40);
    s = {
      key, file, quality: String(quality), label, info, audio: pickAudio(info.audios, audioIndex), linear, burn,
      dir: path.join(this.dir, safe), proc: null, start: 0, next: 0, last: Date.now(), want: 0, error: null,
      ...(copy && { copy: true, keyframes, pieces: copyPieces(keyframes, info.duration), paused: false }),
    };
    fs.mkdirSync(s.dir, { recursive: true });
    this.sessions.set(key, s);
    return s;
  }

  playlist(s) { return s.copy ? copyPlaylist(s.pieces, s.info.duration) : playlist(s.info.duration); }
  pieceName(s, n) { return segmentName(n, s.copy ? 'm4s' : 'ts'); }

  // Someone's live stream is being made right now with little ready ahead of the player (under `low` pieces): it
  // needs the encoder, so background conversions wait (cold-start.js holds them). 2026-12-16: willem's Rick and
  // Morty S03E05 stalled 65 s while H.264 browser copies of 20 episodes kept the GPU encoder at 100 %.
  starved(now = Date.now(), low = 8) {
    return [...this.sessions.values()].some((s) => s.proc && now - s.last < 60_000 && s.next - s.want < low);
  }

  // A live stream made from this file is open.
  usesFile(file) { return [...this.sessions.values()].some((s) => s.file === file); }

  count(s) { return s.copy ? s.pieces.length : pieceCount(s.info.duration); }

  // A "copy" stream's init segment (EXT-X-MAP): written by ffmpeg at the start of every run. Every run's is the same
  // (copyArgs); the first one is kept for the whole session, so a player reading it never meets one being rewritten.
  async init(s, { signal = null } = {}) {
    const file = path.join(s.dir, 'init.mp4');
    if (!s.copy) throw Object.assign(new Error('Not found.'), { status: 404 });
    s.last = Date.now();
    const until = Date.now() + WAIT_MS;
    let restarted = false;
    while (!fs.existsSync(file)) {
      if (signal?.aborted) throw Object.assign(new Error('The player stopped asking for this piece.'), { status: 499 });
      this.adopt(s);
      const joining = this.advance(s);
      if (fs.existsSync(file)) break;
      await joining;
      if (fs.existsSync(file)) break;
      if (s.error && !s.proc) throw Object.assign(new Error(s.error), { status: 503 });
      if (!s.proc) {
        if (restarted) throw Object.assign(new Error('The server couldn’t make this part of the video.'), { status: 503 });
        restarted = true;
        await this.restart(s, Math.min(s.want, this.count(s) - 1), { signal });
      }
      if (Date.now() > until) throw Object.assign(new Error('The stream is taking too long.'), { status: 504 });
      await new Promise((r) => setTimeout(r, 50));
    }
    return file;
  }

  // The path of finished piece n, made now if needed. `patient`: for a file still downloading, the piece
  // arrives when the download reaches it, so wait for as long as the player is still asking (`signal`).
  async segment(s, n, { patient = false, signal = null } = {}) {
    if (!Number.isSafeInteger(n) || n < 0 || n >= this.count(s)) throw Object.assign(new Error('No such piece.'), { status: 404 });
    // Dropped before it got here (scrubbing sends and drops a request per step): nothing moves for it.
    if (signal?.aborted) throw Object.assign(new Error('The player stopped asking for this piece.'), { status: 499 });
    s.last = Date.now();
    s.want = n;
    const file = path.join(s.dir, this.pieceName(s, n));
    const done = () => fs.existsSync(file);
    if (!done()) {
      this.adopt(s);
      await this.advance(s);
      if (signal?.aborted) throw Object.assign(new Error('The player stopped asking for this piece.'), { status: 499 });
    }
    if (done()) { this.keepAhead(s, n); return file; }
    // ffmpeg is making it (or about to): wait. Anything else: start ffmpeg right there.
    const coming = s.proc && n >= s.start && n <= s.next + JUMP;
    if (coming) this.resume(s);
    else await this.restart(s, n, { signal });
    const until = Date.now() + WAIT_MS;
    let restarts = 0;
    while (!done()) {
      if (signal?.aborted) throw Object.assign(new Error('The player stopped asking for this piece.'), { status: 499 });
      if (patient) s.last = Date.now(); // waiting for the download is not an idle player
      if (s.error && !s.proc) throw Object.assign(new Error(s.error), { status: 503 });
      if (!patient && Date.now() > until) throw Object.assign(new Error('The phone-quality stream is taking too long.'), { status: 504 });
      // A seek elsewhere replaced this run, or it ended without this piece: start again for it (twice at most).
      if (!s.proc || n < s.start) {
        if (++restarts > 2) throw Object.assign(new Error('The server couldn’t make this part of the video.'), { status: 503 });
        await this.restart(s, n, { signal });
      }
      await new Promise((r) => setTimeout(r, 100));
      await this.advance(s);
    }
    this.keepAhead(s, n);
    return file;
  }

  // A live update (supervisor.js) hands the player to a new server process mid-stream. Its pieces are in the old
  // process's folder (<root>/<pid>/<session>, same session name: it comes from the play link), up to 5 min of them
  // ready: link them over instead of starting a cold ffmpeg run at the player's next piece. 2026-12-16: three updates
  // in one Evangelion episode, each a fresh encode under a playing live stream (7 s stall).
  // Only finished pieces (ffmpeg writes .tmp and renames). -> how many were taken.
  adopt(s) {
    const own = path.basename(this.dir);
    if (!/^\d+$/.test(own)) return 0;
    const root = path.dirname(this.dir), name = path.basename(s.dir);
    let taken = 0, others = [];
    try { others = fs.readdirSync(root).filter((d) => /^\d+$/.test(d) && d !== own); } catch { return 0; }
    for (const other of others) {
      const from = path.join(root, other, name);
      let names = [];
      try { names = fs.readdirSync(from); } catch { continue; }
      for (const piece of names) {
        if (segmentIndex(piece) == null && piece !== 'init.mp4') continue;
        const to = path.join(s.dir, piece);
        if (fs.existsSync(to)) continue;
        try { fs.linkSync(path.join(from, piece), to); taken++; } catch {
          try { fs.copyFileSync(path.join(from, piece), to); taken++; } catch { /* gone meanwhile */ }
        }
      }
    }
    if (taken) this.advance(s);
    return taken;
  }

  // After a request: if ffmpeg was stopped for being far enough ahead, start it again before the
  // player catches up with the last piece.
  // A "copy" run that was paused for being far enough ahead carries on instead (see pause).
  keepAhead(s, n) {
    if (s.error) return;
    if (s.proc && !s.paused) return;
    let edge = n;
    while (edge < this.count(s) && fs.existsSync(path.join(s.dir, this.pieceName(s, edge)))) edge++;
    if (edge >= this.count(s) || edge - n >= AHEAD / 2) return;
    if (s.proc) this.resume(s);
    else this.restart(s, edge, { prefetch: true }).catch(() => {});
  }

  advance(s) {
    // The timer, segment requests and child exit can all see the same finished fragments.
    // Share one writer per session. A seek invalidates its pending rename.
    if (s.copy) {
      s.joining ??= this.assemble(s, s.run).finally(() => { s.joining = null; });
      return s.joining;
    }
    while (s.next < this.count(s) && fs.existsSync(path.join(s.dir, this.pieceName(s, s.next)))) s.next++;
  }

  // A "copy" run writes one part per keyframe (copyArgs); a piece is made of the parts from its first keyframe to the
  // next piece's, joined once they're all there. The run's init segment becomes the session's (see init).
  async assemble(s, run) {
    const init = path.join(s.dir, 'init.mp4');
    if (!fs.existsSync(init)) {
      const made = path.join(s.dir, `i${s.pieces[s.start]?.gop ?? 0}.mp4`);
      // Written before the run's first part is finished: once that part is there, the init file is whole.
      if (fs.existsSync(made) && fs.existsSync(path.join(s.dir, gopName(s.pieces[s.start].gop)))) {
        try { fs.copyFileSync(made, `${init}.tmp`); fs.renameSync(`${init}.tmp`, init); } catch { /* next time */ }
      }
    }
    // Bound a single wait even when ffmpeg is producing fragments faster than we join them.
    const limit = Math.min(this.count(s), s.next + 4);
    for (let n = s.next; n < limit; n++) {
      const piece = path.join(s.dir, this.pieceName(s, n));
      if (fs.existsSync(piece)) { s.next = n + 1; continue; }
      const from = s.pieces[n].gop, to = n + 1 < s.pieces.length ? s.pieces[n + 1].gop : s.keyframes.length;
      const parts = [];
      for (let k = from; k < to; k++) parts.push(path.join(s.dir, gopName(k)));
      if (!parts.every((f) => fs.existsSync(f))) return;
      try {
        // Stream the boxes to a private file one fragment at a time. Never concatenate a
        // second full piece or synchronously read/write megabytes on the HTTP thread.
        async function* boxes() {
          for (const f of parts) {
            const kept = fragmentBoxes(await fs.promises.readFile(f));
            if (!kept?.length) throw new Error(`unreadable part ${path.basename(f)}`);
            yield* kept;
          }
        }
        await fs.promises.writeFile(`${piece}.tmp`, boxes());
        if (s.run !== run) { await fs.promises.rm(`${piece}.tmp`, { force: true }); return; }
        fs.renameSync(`${piece}.tmp`, piece);
        s.next = n + 1;
        for (const f of parts) fs.rm(f, { force: true }, () => {});
      } catch (e) {
        await fs.promises.rm(`${piece}.tmp`, { force: true }).catch(() => {});
        if (s.run !== run) return;
        console.warn(`[phone] ${s.label}: couldn’t join piece ${n}: ${e.message}`);
        return;
      }
    }
  }

  // A "copy" run far enough ahead is paused rather than stopped: it holds no GPU encoder, and a fresh run joining the
  // last one would start its sound exactly on the keyframe, while the last run's sound stops where the keyframe is
  // written (a few frames earlier with B-frames): a small hole in the sound every five minutes.
  pause(s) {
    if (!s.proc || s.paused) return;
    s.paused = true;
    pauseProcess(s.proc.pid, true);
  }
  resume(s) {
    if (!s.proc || !s.paused) return;
    s.paused = false;
    pauseProcess(s.proc.pid, false);
  }

  stop(s) {
    if (!s.proc) return;
    const p = s.proc;
    s.proc = null;
    s.paused = false;
    // SIGKILL, not SIGTERM: on SIGTERM ffmpeg finishes the piece it is writing and saves it under its real name, cut
    // short (0.5 s of a 4 s piece). The next run starts after it, so every pause (far enough ahead, a paused player)
    // left a hole of up to 4 s in the stream: a stall and a Chrome media error (larry 12-12, The Body at 720p).
    // Killed, the unfinished piece stays a .tmp and the next run makes it whole.
    try { p.kill('SIGKILL'); } catch { /* already gone */ }
  }

  async restart(s, n, { prefetch = false, signal = null } = {}) {
    // Asked first: from here to the spawn nothing waits, so two requests restarting at once (the first stream after a
    // server start, while the capabilities are read) can't both start an ffmpeg and leave one running untracked.
    const caps = await this.capabilities();
    // The viewer may already have scrubbed back, or this worker handed the stream over,
    // while discovering the encoder. Neither can take over a newer run or claim a slot.
    if (signal?.aborted) throw Object.assign(new Error('The player stopped asking for this piece.'), { status: 499 });
    if (this.closed) throw Object.assign(new Error('This stream has moved to a new worker. Retry this piece.'), { status: 503 });
    // A real request can take over while a speculative start is waiting for capabilities.
    if (prefetch && (s.proc || this.sessions.get(s.key) !== s)) return;
    this.stop(s);
    // Copy runs need no encoder. At capacity reclaim an abandoned run first. A cache hit can
    // wait for another request. Real demand should interrupt the viewer with the most video
    // ready, not someone still waiting for the first frame. Age breaks ties.
    // CPU overflow with three 4K HDR streams already tone-mapping on the CPU hit 98 % and load 140. Those streams
    // failed, so keep the cap.
    if (!s.copy) {
      const running = [...this.sessions.values()].filter((x) => x.proc && !x.copy);
      if (running.length >= MAX_RUNNING) {
        const now = Date.now();
        const abandoned = running.filter((x) => now - x.last > ABANDONED_MS).sort((a, b) => a.last - b.last)[0];
        if (prefetch && !abandoned) return;
        const buffer = (x) => Math.max(0, x.next - Math.max(x.start, x.want));
        this.stop(abandoned || running.sort((a, b) => buffer(b) - buffer(a) || a.last - b.last)[0]);
      }
    }
    const encoder = s.copy ? 'copy' : caps.nvenc && Date.now() >= this.nvencRetryAt ? 'nvenc' : 'x264';
    const args = s.copy
      ? copyArgs({ input: s.file, dir: s.dir, video: s.info.video, audio: s.audio, gop: s.pieces[n].gop, at: s.keyframes[s.pieces[n].gop] - (s.info.start || 0) })
      : streamArgs({ input: s.file, dir: s.dir, video: s.info.video, audio: s.audio, quality: s.quality, start: n, encoder, tonemap: caps.zscale,
        linear: n === 0 && Boolean(s.linear?.()), burn: s.burn });
    let child;
    try { child = this.spawnFn(this.ffmpeg, args, { windowsHide: true }); } catch (e) { s.error = e.message; return; }
    s.proc = child;
    s.run = (s.run || 0) + 1;
    s.start = n;
    s.next = n;
    s.error = null;
    trackChild(child, this.ffmpeg, args, 'phone');
    let err = '';
    child.stderr?.on('data', (d) => { err = (err + d).slice(-2000); });
    const watch = setInterval(() => {
      if (s.proc !== child) return clearInterval(watch);
      this.advance(s);
      // Far enough ahead: rest until the player catches up.
      // Count raw parts too so a slow disk cannot let the producer run to the end of the film.
      const far = s.copy && s.pieces[s.want + AHEAD];
      if (s.next - s.want > AHEAD || (far && fs.existsSync(path.join(s.dir, gopName(far.gop))))) {
        if (s.copy) this.pause(s); else this.stop(s);
      }
    }, 250);
    watch.unref?.();
    child.on('error', (e) => { if (s.proc === child) { s.proc = null; s.error = e.message; } clearInterval(watch); });
    child.on('close', (code) => {
      clearInterval(watch);
      if (s.proc !== child) return; // stopped on purpose
      s.proc = null;
      this.advance(s);
      if (code === 0) return;
      // NVENC or NVDEC missing or out of sessions: the rest goes through x264.
      if (encoder === 'nvenc' && s.next === n && /nvenc|cuda|cuvid|hwaccel|Device creation|OpenEncodeSession|No capable devices/i.test(err) && caps.x264) {
        this.nvencRetryAt = Date.now() + NVENC_RETRY_MS;
        console.warn(`[phone] GPU encoding failed (${err.trim().split(/\r?\n/).pop().slice(0, 160)}); live streams use the CPU for the next ${NVENC_RETRY_MS / 60_000} minutes.`);
        this.restart(s, n).catch(() => {});
        return;
      }
      if (s.next === n) {
        s.error = s.copy ? 'The server couldn’t stream this video.' : 'The server couldn’t make a phone-quality version of this video.';
        // Every kind, not just "copy" (12-21: a TV stuck at 0:00 on a Play now episode left nothing in the log).
        console.warn(`[phone] ${s.label}${s.copy ? '' : ' (live encode)'}: ffmpeg failed (${err.trim().split(/\r?\n/).pop()?.slice(0, 160) || code})`);
      }
    });
  }

  // Stop idle runs, drop forgotten sessions, delete pieces far from the player.
  sweep(now = Date.now()) {
    for (const s of this.sessions.values()) {
      const idle = now - s.last;
      if (idle > DROP_IDLE_MS) {
        this.stop(s);
        this.sessions.delete(s.key);
        fs.rm(s.dir, { recursive: true, force: true }, () => {});
        continue;
      }
      if (idle > STOP_IDLE_MS) this.stop(s);
      let names = [];
      try { names = fs.readdirSync(s.dir); } catch { continue; }
      const far = (n) => n != null && (n < s.want - BEHIND || n > s.want + AHEAD * 2);
      for (const name of names) {
        if (far(segmentIndex(name))) fs.rm(path.join(s.dir, name), { force: true }, () => {});
        // A "copy" run's parts of a piece it never finished (stopped mid-piece).
        const gop = s.copy && /^g(\d{6})\.m4s$/.exec(name);
        if (gop && far(pieceOfGop(s.pieces, Number(gop[1])))) fs.rm(path.join(s.dir, name), { force: true }, () => {});
      }
    }
  }

  // For House → Sharing / stats: what is running.
  status() {
    return [...this.sessions.values()].map((s) => ({ label: s.label, quality: s.quality, running: Boolean(s.proc) && !s.paused,
      at: s.copy ? s.pieces[Math.min(s.want, s.pieces.length - 1)].start : s.want * SEGMENT }));
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const s of this.sessions.values()) this.stop(s);
  }
}
