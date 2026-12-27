// Download to phone: small "travel" copies of videos for watching offline (a flight, a cabin).
//
// A travel copy is a plain H.264 + stereo AAC MP4 at 480p (Small) or 720p (Standard), with the subtitles
// saved beside the video built in as tracks, and the index at the front, so it plays in the phone's own
// Files / Photos / Downloads app, VLC or any browser without Lilin. HDR is tone-mapped to SDR (phones
// show HDR files washed out when they can't play them as HDR). Copies are made on request, one at a
// time below normal priority, NVENC when the GPU has it, else x264, and kept in cache/travel/ until
// nobody has asked for them in TRAVEL_KEEP_DAYS. TRAVEL_MAX_GB caps the folder: the oldest copies that
// were already downloaded make room first.
//
// Each person has their own list (table travel in .lilin.db): what they asked for, in which size,
// and when they last downloaded it. Copies are shared: two people asking for the same episode in the
// same size get one file.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile, spawn } from 'node:child_process';
import { trackChild } from './load.js';
import { background } from './priority.js';
import { withoutPaths } from './plain-error.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';
const VERSION = 1; // bump when the encode changes, so old copies are remade
const DAY = 24 * 3600 * 1000;
export const MAX_PER_PERSON = 60;
const MAX_AUDIO = 3;
const MAX_SUBS = 8;

// kbps. maxrate keeps busy scenes from blowing up the size; the estimate assumes the average.
export const QUALITIES = {
  small: { label: 'Small', height: 480, video: 900, max: 1500, audio: 96, note: 'For a phone screen' },
  standard: { label: 'Standard', height: 720, video: 2200, max: 3500, audio: 128, note: 'Sharp on a tablet or laptop' },
  // Only offered when the file's subtitles sit beside it (anime MP4s): the full picture with them drawn in, since
  // a phone's own player never picks up a loose .srt (ebi 2026-12-14).
  full: { label: 'Full', height: 1080, video: 5000, max: 8000, audio: 160, note: 'Full picture, subtitles drawn in', onlySubsOutside: true },
  // Keep in Lilin (public/keep.js): asked for by name, never in the normal list. Full's picture in HEVC at
  // about 60% of the bytes, for devices that say they decode it; the others get Full (H.264).
  hevc: { label: '1080p HEVC', height: 1080, video: 3000, max: 5000, audio: 160, codec: 'hevc', note: '1080p, kept in Lilin', keepOnly: true },
};
export const validQuality = (q) => Object.hasOwn(QUALITIES, String(q));

// Bytes for `duration` seconds; extra audio tracks are counted (subtitles are a few hundred KB).
export function estimateBytes(duration, quality, audioTracks = 1) {
  const q = QUALITIES[quality];
  if (!q || !(duration > 0)) return null;
  const kbps = q.video + q.audio * Math.max(1, Math.min(MAX_AUDIO, audioTracks));
  return Math.round((kbps * 1000 / 8) * duration * 1.02); // +2% container
}

// ISO 639-1 → 639-2 for the MP4 language tags (players show "English", not "Track 2").
const ISO2TO3 = {
  en: 'eng', sv: 'swe', da: 'dan', no: 'nor', nb: 'nor', nn: 'nor', fi: 'fin', is: 'isl', de: 'ger', nl: 'dut', fr: 'fre',
  es: 'spa', it: 'ita', pl: 'pol', cs: 'cze', sk: 'slo', hu: 'hun', ro: 'rum', el: 'gre', tr: 'tur', ru: 'rus', uk: 'ukr',
  bg: 'bul', hr: 'hrv', sr: 'srp', sl: 'slv', et: 'est', lv: 'lav', lt: 'lit', ar: 'ara', he: 'heb', fa: 'per', hi: 'hin',
  th: 'tha', vi: 'vie', id: 'ind', ms: 'may', ja: 'jpn', ko: 'kor', pt: 'por', 'pt-br': 'por', 'pt-pt': 'por', zh: 'chi',
  'zh-cn': 'chi', 'zh-tw': 'chi', ka: 'geo', tl: 'tgl',
};
export const lang3 = (code) => ISO2TO3[String(code || '').toLowerCase()] || (/^[a-z]{3}$/.test(String(code)) ? String(code) : 'und');

// "Title S01E02 · Small.mp4" without characters phones or Windows refuse in file names.
export function travelName(title, quality) {
  const clean = String(title || 'Video').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Video';
  const height = QUALITIES[quality]?.height;
  return height ? `${clean} (${height}p).mp4` : `${clean}.mp4`;
}

export const isHdr = (v) => /smpte2084|arib-std-b67/.test(String(v?.color_transfer || ''));

// Audio worth carrying: the default track first, then other languages (no commentaries), at most 3.
// dub: someone who asked for this anime dubbed gets the English track first (ebi 2026-12-14, Dave on Android).
const isEnglish = (a) => /^(en|eng|english)$/i.test(a?.tags?.language || '');
export function pickAudio(streams, { dub = false } = {}) {
  const audios = (streams || []).filter((s) => s.codec_type === 'audio');
  const main = (dub && audios.find((a) => isEnglish(a) && !/comment/i.test(a.tags?.title || '') && !a.disposition?.comment))
    || audios.find((a) => a.disposition?.default) || audios[0];
  if (!main) return [];
  const out = [main];
  const langs = new Set([main.tags?.language || 'und']);
  for (const a of audios) {
    if (out.length >= MAX_AUDIO) break;
    const l = a.tags?.language || 'und';
    if (a === main || langs.has(l) || /comment/i.test(a.tags?.title || '') || a.disposition?.comment) continue;
    langs.add(l);
    out.push(a);
  }
  return out;
}
export const hasEnglishAudio = (streams) => (streams || []).some((s) => s.codec_type === 'audio' && isEnglish(s));

// The video filter: never upscale, square pixels, even sizes; HDR tone-mapped to SDR BT.709 when the
// ffmpeg build has zscale (scaled first, so tone mapping works on the small frame).
export function videoFilter(video, quality, { tonemap = true } = {}) {
  const H = QUALITIES[quality].height;
  const scale = `scale='trunc(min(${H},ih)*dar/2+0.5)*2':'trunc(min(${H},ih)/2)*2':flags=bicubic,setsar=1`;
  if (!tonemap || !isHdr(video)) return `${scale},format=yuv420p`;
  const tin = video.color_transfer === 'arib-std-b67' ? 'arib-std-b67' : 'smpte2084';
  return `${scale},zscale=tin=${tin}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100,format=gbrpf32le,`
    + 'zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
}

// libass draws an SRT file onto the frame: plain white text with a thin outline, near the bottom.
const filterQuote = (v) => String(v).replace(/[\\':,;[\]]/g, (c) => `\\${c}`);
export const burnFilter = (file) => `subtitles=filename=${filterQuote(file)}:force_style=${filterQuote('Fontsize=17,Outline=1.3,Shadow=0.5,MarginV=16')}`;

// ffmpeg arguments for one travel copy. subs: [{ path, lang }] (SRT files beside the video).
export function travelArgs({ input, output, info, quality, encoder = 'x264', tonemap = true, hwaccel = false, subs = [], title = '', dub = false }) {
  const q = QUALITIES[quality];
  const streams = info?.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new Error('No video stream found.');
  const audios = pickAudio(streams, { dub });
  const keptSubs = subs.slice(0, MAX_SUBS);
  // Audio in another language (Japanese anime): the English subtitles are drawn into the picture (ebi 2026-12-14).
  // A track inside the file only shows in some players (not Files, Photos or Safari on iPhone, nor Windows Media
  // Player), and nobody watches these without them. The other languages stay as tracks to switch on.
  const mainAudio = lang3(audios[0]?.tags?.language);
  const burn = mainAudio !== 'eng' && mainAudio !== 'und' ? keptSubs.find((s) => lang3(s.lang) === 'eng') : null;
  const soft = keptSubs.filter((s) => s !== burn);
  const args = ['-hide_banner', '-nostdin', '-y'];
  if (hwaccel) args.push('-hwaccel', 'auto');
  args.push('-i', input);
  for (const s of soft) args.push('-i', s.path);
  args.push('-map', `0:${video.index}`);
  for (const a of audios) args.push('-map', `0:${a.index}`);
  soft.forEach((_, i) => args.push('-map', `${i + 1}:0`));
  const vf = videoFilter(video, quality, { tonemap }) + (burn ? `,${burnFilter(burn.path)}` : '');
  args.push('-map_metadata', '-1', '-map_chapters', '0', '-vf', vf);
  // hvc1: Apple's players refuse HEVC under ffmpeg's own tag (hev1).
  if (q.codec === 'hevc') {
    args.push(...(encoder === 'nvenc'
      ? ['-c:v', 'hevc_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-b:v', `${q.video}k`, '-maxrate', `${q.max}k`,
        '-bufsize', `${q.max * 2}k`, '-spatial-aq', '1', '-rc-lookahead', '32']
      : ['-c:v', 'libx265', '-preset', 'veryfast', '-crf', '24', '-maxrate', `${q.max}k`, '-bufsize', `${q.max * 2}k`, '-x265-params', 'log-level=error']),
    '-tag:v', 'hvc1', '-profile:v', 'main');
  } else {
    args.push(...(encoder === 'nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-b:v', `${q.video}k`, '-maxrate', `${q.max}k`,
        '-bufsize', `${q.max * 2}k`, '-spatial-aq', '1', '-temporal-aq', '1', '-rc-lookahead', '32']
      : ['-c:v', 'libx264', '-preset', 'faster', '-crf', quality === 'small' ? '25' : '23', '-maxrate', `${q.max}k`, '-bufsize', `${q.max * 2}k`]),
    '-profile:v', 'high');
  }
  args.push('-g', '240', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
  audios.forEach((a, i) => {
    args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, `${q.audio}k`, `-ac:a:${i}`, '2', `-metadata:s:a:${i}`, `language=${a.tags?.language || 'und'}`,
      `-disposition:a:${i}`, i === 0 ? 'default' : '0');
  });
  soft.forEach((s, i) => args.push(`-c:s:${i}`, 'mov_text', `-metadata:s:s:${i}`, `language=${lang3(s.lang)}`, `-disposition:s:${i}`, '0'));
  if (title) args.push('-metadata', `title=${title}`);
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-f', 'mp4', output);
  return args;
}

// out_time_us / out_time_ms (both microseconds in ffmpeg) from -progress output.
export function progressSeconds(chunk) {
  let secs = null;
  for (const m of String(chunk).matchAll(/out_time_(?:us|ms)=(\d+)/g)) secs = Number(m[1]) / 1e6;
  return secs;
}

async function probe(file) {
  // A queued request can outlive its source. Preserve ENOENT for the translated retry
  // message instead of launching ffprobe and reporting a corrupt or unreadable video.
  await fs.promises.access(file);
  return new Promise((resolve, reject) => {
    execFile(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
        if (error) return reject(new Error('Couldn’t read this video.'));
        try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Couldn’t read this video.')); }
      });
  });
}

export function capabilities() {
  const list = (flag) => new Promise((resolve) => execFile(FFMPEG, ['-hide_banner', flag], { timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
    (error, stdout) => resolve(error ? '' : String(stdout))));
  return Promise.all([list('-encoders'), list('-filters')]).then(([enc, filt]) => ({
    ffmpeg: Boolean(enc), nvenc: /\bh264_nvenc\b/.test(enc), x264: /\blibx264\b/.test(enc), zscale: /\bzscale\b/.test(filt) && /\btonemap\b/.test(filt),
  }));
}

const lastError = (s) => {
  const lines = String(s).trim().split(/\r?\n/).filter((l) => l && !/^Conversion failed/i.test(l));
  return lines.reverse().find((l) => /error|invalid|cannot|could not|not supported|no such|denied|failed/i.test(l)) || lines[0] || 'ffmpeg failed';
};

const FRESH_MS = 60_000; // a half-made copy written to this recently is still being made by someone

// What a person sees when a copy fails: plain words for the usual causes, ffmpeg's own line otherwise.
export function friendlyError(e) {
  const msg = String(e?.message || e || '');
  if (/No space left/i.test(msg)) return 'The server’s disk is full. Try again later.';
  if (/ENOENT|No such file or directory/i.test(msg)) return 'The video isn’t on the server any more (it may have been replaced by a better copy). Open it again and choose Download to phone.';
  if (/Invalid data|moov atom|corrupt|Error while decoding/i.test(msg)) return 'The video file looks damaged, so it can’t be copied. Report it from the player and it’ll be replaced.';
  return withoutPaths(msg);
}

export class TravelStore {
  // resolve(kind, id, { dub }) → { source, subs: [{ lang, read() → SRT text }] } for the file to copy; throws if it's gone.
  // dub: a dub copy, whose English track is the dub's captions when there are any (subtitles.js findDubSidecar).
  constructor({ dataDir, dir, resolve, keepDays = 7, maxBytes = 50 * 1024 ** 3, onChange = () => {}, onReady = () => {}, now = () => Date.now() }) {
    this.dir = dir;
    this.resolve = resolve;
    this.keepDays = keepDays;
    this.maxBytes = maxBytes;
    this.onChange = onChange;  // (userIds) a copy started, moved on or finished
    this.onReady = onReady;    // (userIds, row) a copy can be downloaded
    this.now = now;
    this.jobs = new Map();     // copy key -> { state: 'queued'|'making', percent, error }
    this.failed = new Map();   // copy key -> error (until asked again)
    this.queue = [];
    this.running = false;
    this.caps = null;
    this.child = null;
    this.current = null;       // the job being made
    this.served = new Map();   // userId -> turn number of their last copy (the queue takes turns between people)
    this.turn = 0;
    this.order = null;         // the queue in the order it will be made (cached until the queue changes)
    this.closed = false;       // handed over to a new server (live update): no more encodes here
    this.db = new DatabaseSync(path.join(dataDir, '.lilin.db'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS travel (
        user_id INTEGER NOT NULL, kind TEXT NOT NULL, media_id TEXT NOT NULL, quality TEXT NOT NULL,
        title TEXT NOT NULL, copy_key TEXT NOT NULL, duration REAL, audio INTEGER NOT NULL DEFAULT 1,
        requested_at INTEGER NOT NULL, downloaded_at INTEGER,
        PRIMARY KEY (user_id, kind, media_id, quality));
      CREATE TABLE IF NOT EXISTS travel_wait (
        user_id INTEGER NOT NULL, tmdb_id INTEGER, show TEXT NOT NULL, season INTEGER NOT NULL, episode INTEGER NOT NULL,
        quality TEXT NOT NULL, title TEXT NOT NULL, requested_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, show, season, episode, quality));`);
    // dub: the copy leads with the English dub instead of the original audio + burned-in subtitles (2026-12-14).
    try { this.db.exec('ALTER TABLE travel ADD COLUMN dub INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }
    // told: they've heard that this one couldn't be downloaded (once per time they ask).
    try { this.db.exec('ALTER TABLE travel_wait ADD COLUMN told INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }
    // Carry a reservation through to the real file, including across a reload or a server handover.
    if (!this.db.prepare('PRAGMA table_info(travel)').all().some((c) => c.name === 'wait_ref')) this.db.exec('ALTER TABLE travel ADD COLUMN wait_ref TEXT');
    // phone_only: the video was fetched for this phone copy and nothing else, so it leaves the server once the copy is on
    // the phone (saved_at: when its last byte had gone out). See phoneOnlyDone.
    for (const add of ['travel_wait ADD COLUMN phone_only INTEGER NOT NULL DEFAULT 0', 'travel ADD COLUMN phone_only INTEGER NOT NULL DEFAULT 0', 'travel ADD COLUMN saved_at INTEGER']) {
      try { this.db.exec(`ALTER TABLE ${add}`); } catch { /* already there */ }
    }
    fs.mkdirSync(dir, { recursive: true });
    this.cleanTemps();
  }

  filePath(key) { return path.join(this.dir, `${key}.mp4`); }

  // One key per source version and size: a replaced file (new download, new MP4 copy) gets a new copy.
  static keyFor(source, quality, dub = false) {
    let st;
    try { st = fs.statSync(source); } catch (e) {
      throw Object.assign(new Error(friendlyError(e)), { status: e.code === 'ENOENT' ? 404 : 500 });
    }
    return crypto.createHash('sha1').update(`${VERSION}|${source}|${st.size}|${Math.round(st.mtimeMs)}|${quality}${dub ? '|dub' : ''}`).digest('hex').slice(0, 24);
  }

  ready(key) {
    try { const st = fs.statSync(this.filePath(key)); return st.size > 0 ? st.size : 0; } catch { return 0; }
  }

  // ready | making | queued | failed | none, with percent and size; `ahead` = copies made before a queued one,
  // `eta` = seconds left on the one being made.
  copyState(key) {
    const size = this.ready(key);
    if (size) return { state: 'ready', size };
    const job = this.jobs.get(key);
    if (job?.state === 'making') {
      const elapsed = (this.now() - (job.startedAt || this.now())) / 1000;
      const eta = job.percent >= 3 && job.percent < 100 && elapsed > 10 ? Math.round((elapsed * (100 - job.percent)) / job.percent) : null;
      return { state: 'making', percent: job.percent ?? null, eta };
    }
    if (job) return { state: job.state, percent: null, ahead: this.ahead(key) };
    if (this.failed.has(key)) return { state: 'failed', error: this.failed.get(key) };
    return { state: 'none' };
  }

  rowsFor(userId) {
    return this.db.prepare('SELECT * FROM travel WHERE user_id = ? ORDER BY requested_at DESC').all(userId);
  }

  row(userId, kind, id, quality) {
    return this.db.prepare('SELECT * FROM travel WHERE user_id = ? AND kind = ? AND media_id = ? AND quality = ?').get(userId, kind, id, quality) || null;
  }

  // What the Download to phone sheet shows for one video.
  async options(kind, id, { subsOutside = false, dub = false } = {}) {
    const { source } = await this.resolve(kind, id);
    let info = null;
    try { info = await probe(source); } catch { /* sizes unknown */ }
    // A dub to choose: an English track that isn't the main one (anime with Japanese first and a grafted dub).
    const dubAvailable = hasEnglishAudio(info?.streams) && !isEnglish(pickAudio(info?.streams)[0]);
    dub = dub && dubAvailable;
    const duration = Number(info?.format?.duration) || null;
    const audio = pickAudio(info?.streams).length || 1;
    const qualities = Object.entries(QUALITIES).filter(([, q]) => !q.keepOnly && (subsOutside || !q.onlySubsOutside)).map(([quality, q]) => {
      const key = TravelStore.keyFor(source, quality, dub);
      return { quality, label: q.label, height: q.height, note: q.note, estimate: estimateBytes(duration, quality, audio), key, ...this.copyState(key) };
    });
    return { duration, qualities, dubAvailable, dub };
  }

  // Ask for a copy (or several, a season). Each item: { kind, id, title }. Returns the rows made.
  async request(userId, items, quality) {
    if (!validQuality(quality)) throw Object.assign(new Error('Choose a size.'), { status: 400 });
    const have = this.db.prepare('SELECT COUNT(*) AS n FROM travel WHERE user_id = ?').get(userId).n;
    const fresh = items.filter((it) => !this.row(userId, it.kind, it.id, quality)).length;
    if (have + fresh > MAX_PER_PERSON) {
      throw Object.assign(new Error(`You can keep ${MAX_PER_PERSON} phone copies at a time. Remove some you’ve finished with first.`), { status: 409 });
    }
    const out = [];
    for (const it of items) {
      const { source } = await this.resolve(it.kind, it.id);
      // English first only when there is an English track (else the same copy as everyone's).
      let dub = false;
      if (it.dub) { try { dub = hasEnglishAudio((await probe(source)).streams); } catch { /* unreadable: plain copy */ } }
      const key = TravelStore.keyFor(source, quality, dub);
      const title = String(it.title || path.basename(source, path.extname(source))).replace(/\s+/g, ' ').trim().slice(0, 160);
      this.db.prepare(`INSERT INTO travel (user_id, kind, media_id, quality, title, copy_key, requested_at, dub, wait_ref, phone_only) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, kind, media_id, quality) DO UPDATE SET title = excluded.title, copy_key = excluded.copy_key, requested_at = excluded.requested_at, dub = excluded.dub, wait_ref = COALESCE(excluded.wait_ref, travel.wait_ref), phone_only = MAX(excluded.phone_only, travel.phone_only)`)
        .run(userId, it.kind, it.id, quality, title, key, this.now(), dub ? 1 : 0, it.wait ? JSON.stringify(TravelStore.waitRef(it.wait)) : null, it.wait?.phone_only ? 1 : 0);
      this.failed.delete(key); // asking again retries
      if (!this.ready(key)) this.enqueue({ key, kind: it.kind, id: it.id, quality, title, dub });
      out.push(this.row(userId, it.kind, it.id, quality));
    }
    this.order = null;
    this.drain();
    return out;
  }

  // ---- Waiting copies: an episode still downloading (ebi 2026-12-14). The server makes the copy once the file lands
  // (server.js resolveTravelWaits); until then it shows in the phone list as "Waiting for the download".
  static waitId(row) { return `${row.season}x${row.episode}-${Buffer.from(row.show).toString('base64url')}`; }
  static waitRef(row) {
    return { id: TravelStore.waitId(row), tmdbId: row.tmdb_id, season: row.season, episode: row.episode, at: row.requested_at };
  }
  waitsFor(userId) {
    return this.db.prepare('SELECT * FROM travel_wait WHERE user_id = ? ORDER BY requested_at DESC').all(userId);
  }
  allWaits() { return this.db.prepare('SELECT * FROM travel_wait ORDER BY requested_at').all(); }
  wait(userId, { tmdbId = null, show, season, episode, title, phoneOnly = false }, quality) {
    if (!validQuality(quality)) throw Object.assign(new Error('Choose a size.'), { status: 400 });
    const have = this.db.prepare('SELECT (SELECT COUNT(*) FROM travel WHERE user_id = ?) + (SELECT COUNT(*) FROM travel_wait WHERE user_id = ?) AS n').get(userId, userId).n;
    if (have >= MAX_PER_PERSON) {
      throw Object.assign(new Error(`You can keep ${MAX_PER_PERSON} phone copies at a time. Remove some you’ve finished with first.`), { status: 409 });
    }
    const name = String(title || show).replace(/\s+/g, ' ').trim().slice(0, 160);
    this.db.prepare(`INSERT INTO travel_wait (user_id, tmdb_id, show, season, episode, quality, title, requested_at, phone_only) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, show, season, episode, quality) DO UPDATE SET title = excluded.title, tmdb_id = excluded.tmdb_id, requested_at = excluded.requested_at, told = 0, phone_only = MAX(excluded.phone_only, travel_wait.phone_only)`)
      .run(userId, tmdbId, show, season, episode, quality, name, this.now(), phoneOnly ? 1 : 0);
  }
  toldWait(row) {
    this.db.prepare('UPDATE travel_wait SET told = 1 WHERE user_id = ? AND show = ? AND season = ? AND episode = ?').run(row.user_id, row.show, row.season, row.episode);
  }
  dropWait(row) {
    this.db.prepare('DELETE FROM travel_wait WHERE user_id = ? AND show = ? AND season = ? AND episode = ? AND quality = ?')
      .run(row.user_id, row.show, row.season, row.episode, row.quality);
  }

  remove(userId, kind, id, quality) {
    if (kind === 'wait') {
      for (const row of this.waitsFor(userId)) if (TravelStore.waitId(row) === id && row.quality === quality) this.dropWait(row);
      return;
    }
    this.db.prepare('DELETE FROM travel WHERE user_id = ? AND kind = ? AND media_id = ? AND quality = ?').run(userId, kind, id, quality);
    this.sweep();
  }

  markDownloaded(userId, key) {
    this.db.prepare('UPDATE travel SET downloaded_at = ? WHERE user_id = ? AND copy_key = ?').run(this.now(), userId, key);
  }

  // All of it has gone out to their device (server.js logSaving).
  markSaved(userId, key) {
    this.db.prepare('UPDATE travel SET saved_at = ? WHERE user_id = ? AND copy_key = ?').run(this.now(), userId, key);
  }

  // ---- Fetched for a phone and nothing else (DELETE_AFTER_PHONE, Oliver 2026-12-27) ----
  // Is someone already waiting for this one for their phone only? Then its download doesn't make it a library title.
  phoneOnlyWait({ tmdbId, season, episode }) {
    return Boolean(tmdbId && this.db.prepare('SELECT 1 FROM travel_wait WHERE phone_only = 1 AND tmdb_id = ? AND season = ? AND episode = ? LIMIT 1').get(tmdbId, season, episode));
  }
  // They pressed Download on it as well: it stays, like anything else they download. episodes null = the whole season.
  keepOnServer(userId, { tmdbId, season = -1, episodes = null }) {
    const hit = (s, e) => s === season && (!episodes?.length || episodes.includes(e));
    for (const w of this.db.prepare('SELECT * FROM travel_wait WHERE user_id = ? AND phone_only = 1 AND tmdb_id = ?').all(userId, tmdbId)) {
      if (hit(w.season, w.episode)) this.db.prepare('UPDATE travel_wait SET phone_only = 0 WHERE user_id = ? AND show = ? AND season = ? AND episode = ?').run(userId, w.show, w.season, w.episode);
    }
    for (const r of this.db.prepare('SELECT * FROM travel WHERE user_id = ? AND phone_only = 1').all(userId)) {
      const ref = JSON.parse(r.wait_ref || '{}');
      if (ref.tmdbId === tmdbId && hit(ref.season, ref.episode)) this.settlePhoneOnly(r.kind, r.media_id, userId);
    }
  }
  // Decided, one way or the other: not looked at again.
  settlePhoneOnly(kind, id, userId = null) {
    this.db.prepare('UPDATE travel SET phone_only = 0 WHERE kind = ? AND media_id = ? AND (? IS NULL OR user_id = ?)').run(kind, id, userId, userId);
  }
  // Videos whose every phone copy has been on its phone for graceMs (it still fetches subtitles and the intro's place
  // just after): [{ kind, id, title, users: who had it fetched, askedAt }]. Not while any copy of it is unsaved or still
  // waited for. A delete that keeps failing is given up after a day: the ordinary clean-up takes it.
  phoneOnlyDone(graceMs = 10 * 60_000) {
    const now = this.now(), out = [];
    for (const { kind, media_id: id } of this.db.prepare('SELECT DISTINCT kind, media_id FROM travel WHERE phone_only = 1').all()) {
      const rows = this.db.prepare('SELECT * FROM travel WHERE kind = ? AND media_id = ?').all(kind, id);
      if (!rows.every((r) => r.saved_at >= r.requested_at)) continue;
      const last = Math.max(...rows.map((r) => r.saved_at));
      if (now - last < graceMs || now - last > DAY) continue;
      const mine = rows.filter((r) => r.phone_only), refs = mine.map((r) => JSON.parse(r.wait_ref || '{}'));
      if (refs.some((ref) => this.db.prepare('SELECT 1 FROM travel_wait WHERE tmdb_id = ? AND season = ? AND episode = ? LIMIT 1').get(ref.tmdbId ?? null, ref.season ?? null, ref.episode ?? null))) continue;
      out.push({ kind, id, title: mine[0].title, users: [...new Set(mine.map((r) => r.user_id))], askedAt: Math.min(...refs.map((ref) => ref.at || 0)) });
    }
    return out;
  }

  // The person's row for a copy key (downloads are only for copies you asked for).
  rowByKey(userId, key) {
    return this.db.prepare('SELECT * FROM travel WHERE user_id = ? AND copy_key = ?').get(userId, key) || null;
  }

  usersOf(key) {
    return this.db.prepare('SELECT DISTINCT user_id FROM travel WHERE copy_key = ?').all(key).map((r) => r.user_id);
  }

  enqueue(job) {
    if (this.jobs.has(job.key)) return;
    this.jobs.set(job.key, { state: 'queued', percent: null });
    this.queue.push(job);
    this.order = null;
  }

  // Next job: people take turns (one person's whole season doesn't hold up someone else's one episode),
  // the earliest asked first among equals. `served` is who had a copy made most recently.
  pickIndex(queue, served, usersOf = (key) => this.usersOf(key)) {
    let best = -1, bestTurn = Infinity;
    queue.forEach((job, i) => {
      const users = usersOf(job.key);
      const turn = users.length ? Math.min(...users.map((u) => served.get(u) ?? -1)) : -1;
      if (turn < bestTurn) { best = i; bestTurn = turn; }
    });
    return best;
  }
  nextJob() {
    const i = this.pickIndex(this.queue, this.served);
    if (i < 0) return null;
    const [job] = this.queue.splice(i, 1);
    this.turn += 1;
    for (const u of this.usersOf(job.key)) this.served.set(u, this.turn);
    this.order = null;
    return job;
  }
  // How many copies are made before this queued one.
  ahead(key) {
    if (!this.order) {
      const queue = [...this.queue], served = new Map(this.served);
      const users = new Map(queue.map((j) => [j.key, this.usersOf(j.key)]));
      const usersOf = (key) => users.get(key) || [];
      let turn = this.turn;
      this.order = new Map();
      while (queue.length) {
        const [job] = queue.splice(this.pickIndex(queue, served, usersOf), 1);
        turn += 1;
        for (const u of usersOf(job.key)) served.set(u, turn);
        this.order.set(job.key, this.order.size);
      }
    }
    return (this.order.get(key) ?? 0) + (this.current ? 1 : 0);
  }

  // Requests nobody has touched in keepDays go, then copies nobody's list points at.
  sweep() {
    const cutoff = this.now() - this.keepDays * DAY;
    this.db.prepare('DELETE FROM travel WHERE MAX(requested_at, COALESCE(downloaded_at, 0)) < ?').run(cutoff);
    // A download that never finishes: the wait goes after twice the keep time.
    this.db.prepare('DELETE FROM travel_wait WHERE requested_at < ?').run(this.now() - 2 * this.keepDays * DAY);
    const wanted = new Set(this.db.prepare('SELECT DISTINCT copy_key FROM travel').all().map((r) => r.copy_key));
    let files = [];
    try { files = fs.readdirSync(this.dir); } catch { return; }
    for (const f of files) {
      const m = f.match(/^([a-f0-9]{24})\.mp4$/);
      if (m && !wanted.has(m[1]) && !this.jobs.has(m[1])) fs.rm(path.join(this.dir, f), { force: true }, () => {});
    }
    // A request removed while its copy waits in the queue: drop the job too, and stop making one nobody wants.
    this.queue = this.queue.filter((j) => wanted.has(j.key) || (this.jobs.delete(j.key), false));
    this.order = null;
    if (this.current && !wanted.has(this.current.key)) { this.current.cancelled = true; this.stop(); }
  }

  // Frees space for `need` bytes under maxBytes: copies everyone already downloaded, oldest first.
  makeRoom(need) {
    const sizes = new Map();
    for (const f of fs.readdirSync(this.dir)) {
      const m = f.match(/^([a-f0-9]{24})\.mp4$/);
      if (m) { try { sizes.set(m[1], fs.statSync(path.join(this.dir, f)).size); } catch { /* gone */ } }
    }
    let used = [...sizes.values()].reduce((a, b) => a + b, 0);
    if (used + need <= this.maxBytes) return true;
    const done = this.db.prepare(`SELECT copy_key, MIN(CASE WHEN downloaded_at >= requested_at THEN downloaded_at ELSE 0 END) AS got, MAX(requested_at) AS asked
      FROM travel GROUP BY copy_key HAVING got > 0 ORDER BY asked`).all();
    for (const r of done) {
      if (!sizes.has(r.copy_key)) continue;
      fs.rmSync(this.filePath(r.copy_key), { force: true });
      used -= sizes.get(r.copy_key);
      if (used + need <= this.maxBytes) return true;
    }
    return used + need <= this.maxBytes;
  }

  // Half-made copies from a server that stopped. Not fresh ones: during a live update the old server may still be
  // finishing one (make() waits for it).
  cleanTemps() {
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (/\.part\.(mp4|srt)$/.test(f) && !this.fresh(path.join(this.dir, f))) fs.rmSync(path.join(this.dir, f), { force: true });
      }
    } catch { /* none */ }
  }
  fresh(file, ms = FRESH_MS) {
    try { return this.now() - fs.statSync(file).mtimeMs < ms; } catch { return false; }
  }

  // Live update (supervisor.js): the new server takes over the queue (resume()), this one stops making copies.
  handOver() {
    this.closed = true;
    for (const job of this.queue) this.jobs.delete(job.key);
    this.queue = [];
    if (this.current) { this.current.cancelled = true; this.stop(); }
  }

  async drain() {
    if (this.running) return;
    this.running = true;
    try {
      this.caps ||= await capabilities();
      while (this.queue.length && !this.closed) {
        const job = this.nextJob();
        const users = this.usersOf(job.key);
        if (!users.length) { this.jobs.delete(job.key); continue; }
        this.current = job;
        try {
          await this.make(job, users);
          this.jobs.delete(job.key);
          const rows = this.db.prepare('SELECT * FROM travel WHERE copy_key = ?').all(job.key);
          this.onChange(users);
          if (rows.length) this.onReady(rows.map((r) => r.user_id), rows[0]);
        } catch (e) {
          this.jobs.delete(job.key);
          // Removed while being made, or handed over to a new server: not a failure.
          if (!job.cancelled) {
            this.failed.set(job.key, friendlyError(e));
            if (e.code !== 'ENOENT') console.warn(`[travel] ${job.title}: ${e.message || e}`);
          }
          this.onChange(this.usersOf(job.key));
        } finally { this.current = null; this.order = null; }
      }
    } finally { this.running = false; }
  }

  async make(job, users) {
    const state = this.jobs.get(job.key);
    state.state = 'making';
    state.percent = 0;
    state.startedAt = this.now();
    this.onChange(users);
    const tmp = path.join(this.dir, `${job.key}.part.mp4`);
    const out = this.filePath(job.key);
    // Another server (the old one during a live update) is still writing this copy: wait for it to finish or stop.
    while (this.fresh(tmp) && !this.ready(job.key) && !job.cancelled) await new Promise((r) => setTimeout(r, 5000).unref?.());
    if (this.ready(job.key)) return;
    if (job.cancelled) throw new Error('cancelled');
    const { source, subs: found = [] } = await this.resolve(job.kind, job.id, { dub: Boolean(job.dub), users });
    const info = await probe(source);
    // Subtitles are rewritten as UTF-8 (saved files come in all sorts of encodings).
    const subs = [];
    for (const s of found.slice(0, MAX_SUBS)) {
      try {
        const file = path.join(this.dir, `${job.key}.${s.lang}.part.srt`);
        await fsp.writeFile(file, await s.read());
        subs.push({ path: file, lang: s.lang });
      } catch { /* left out */ }
    }
    const duration = Number(info.format?.duration) || null;
    const audio = pickAudio(info.streams, { dub: job.dub }).length || 1;
    this.db.prepare('UPDATE travel SET duration = ?, audio = ? WHERE copy_key = ?').run(duration, audio, job.key);
    const estimate = estimateBytes(duration, job.quality, audio) || 0;
    if (!this.makeRoom(Math.round(estimate * 1.3))) {
      throw new Error(`Phone copies are full (${Math.round(this.maxBytes / 1024 ** 3)} GB). Remove some, or the server’s owner can raise TRAVEL_MAX_GB.`);
    }
    if (!this.caps.ffmpeg) throw new Error('ffmpeg isn’t installed on the server.');
    // Fastest first; a GPU or decoder hiccup falls back to plain software.
    const attempts = [];
    if (this.caps.nvenc) attempts.push({ encoder: 'nvenc', hwaccel: true }, { encoder: 'nvenc', hwaccel: false });
    attempts.push({ encoder: this.caps.x264 || !this.caps.nvenc ? 'x264' : 'nvenc', hwaccel: false });
    let last = null;
    try {
      for (const a of attempts) {
        if (job.cancelled) break;
        const args = travelArgs({ input: source, output: tmp, info, quality: job.quality, subs, title: job.title, dub: Boolean(job.dub), tonemap: this.caps.zscale, ...a });
        try {
          await this.run(args, duration, (pct) => {
            if (pct - (state.percent || 0) >= 2 || pct >= 100) { state.percent = pct; this.onChange(users); }
          });
          await fsp.rename(tmp, out);
          return;
        } catch (e) {
          last = e;
          await fsp.rm(tmp, { force: true }).catch(() => {});
          // ffmpeg ran out of disk or the source can't be read: another encoder won't help.
          if (/No space left|No such file|Permission denied/i.test(e.message)) break;
        }
      }
    } finally {
      for (const sub of subs) fsp.rm(sub.path, { force: true }).catch(() => {});
    }
    throw last;
  }

  run(args, duration, onPercent) {
    return new Promise((resolve, reject) => {
      let child;
      try { child = spawn(FFMPEG, args, { windowsHide: true }); } catch (e) { return reject(e); }
      this.child = child;
      trackChild(child, FFMPEG, args, 'travel');
      background(child);
      let err = '';
      child.stdout.on('data', (d) => {
        const secs = progressSeconds(d);
        if (secs != null && duration) onPercent(Math.min(99, Math.round((secs / duration) * 100)));
      });
      child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', reject);
      child.on('close', (code) => {
        this.child = null;
        if (code === 0) { onPercent(100); resolve(); } else reject(new Error(lastError(err)));
      });
    });
  }

  stop() { try { this.child?.kill(); } catch { /* gone */ } }

  // Startup: copies that were waiting when the server stopped are queued again (dub copies stay dub copies).
  resume() {
    this.sweep();
    // A copy cleared after everyone collected it stays gone. A new Make again request
    // or another person still waiting for that shared copy takes precedence.
    for (const r of this.db.prepare('SELECT * FROM travel WHERE downloaded_at IS NULL OR requested_at > downloaded_at ORDER BY requested_at').all()) {
      if (!this.ready(r.copy_key)) this.enqueue({ key: r.copy_key, kind: r.kind, id: r.media_id, quality: r.quality, title: r.title, dub: Boolean(r.dub) });
    }
    this.drain();
  }

  // Make one of your copies again (it failed, or was cleared away to make room): same size, same Dub/Sub.
  async again(userId, kind, id, quality) {
    const row = this.row(userId, kind, id, quality);
    if (!row) throw Object.assign(new Error('That copy isn’t in your list any more.'), { status: 404 });
    return this.request(userId, [{ kind, id, title: row.title, dub: Boolean(row.dub) }], quality);
  }
}

// Does this answer carry the video's last byte? Once it has gone out whole, the save is finished (ebi 2026-12-25). A
// download picked up again after a break ends with one of these too. `bytes=-500` is a player looking at the index.
export function sendsTheEnd(req, size) {
  if (req.method !== 'GET' || !(size > 0)) return false;
  const range = String(req.headers.range || '').trim();
  if (!range) return true;
  const m = /^bytes=(\d+)-(\d*)$/.exec(range);
  return Boolean(m) && Number(m[1]) < size && (m[2] === '' || Number(m[2]) >= size - 1);
}
