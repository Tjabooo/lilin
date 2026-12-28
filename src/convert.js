// Background converter. Creates MP4 copies of containers Apple devices can't play (MKV, AVI, WebM, ...).
// Streams are copied where possible; video is re-encoded (NVENC, falling back to x264) only when required.
import { isHollow } from './hollow.js';
import { repairHeader } from './hevc-header.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { trackChild } from './load.js';
import { background, pauseProcess } from './priority.js';
import { GB, freeBytes, pickEvictions, sameDrive } from './disk-space.js';
import { diskSlot, diskSlotNow } from './disk-slots.js';
import { writeStateFile } from './state-file.js';
import { withoutPaths } from './plain-error.js';
import { preferredAudio } from './audio-pref.js';
import { isPaused } from './lifecycle.js';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';
const CONVERT_EXT = new Set(['.mkv', '.avi', '.webm', '.wmv', '.flv', '.ts', '.m2ts', '.mpg', '.mpeg']);
const AUDIO_COPY = new Set(['aac', 'mp3', 'ac3', 'eac3', 'alac']);        // Apple devices play these in MP4
// Audio every browser decodes. Chrome and Firefox can't play AC3/E-AC3/DTS, so output files
// get a stereo AAC track first, with the original tracks kept after it.
export const BROWSER_AUDIO = new Set(['aac', 'mp3']);
const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']); // image subs (PGS) can't go in MP4
const TMP_TAG = '.lilin-tmp';
// Downloaded MP4s are never modified (they may be seeding). If their audio isn't browser-compatible,
// a fixed copy is written to the cache directory and served to browsers only.
const FIX_EXT = new Set(['.mp4', '.m4v', '.mov']);
const INTERVAL_MS = 2 * 60 * 1000;
// HEVC files added within this many days get their H.264 browser copy in the background, right after
// they download, instead of when someone presses Play in a browser without HEVC. 0 turns it off.
const BROWSER_H264_DAYS = Number(process.env.BROWSER_H264_DAYS ?? 14);
// Browser copies are a cache: BROWSER_COPIES_MAX_GB caps their folder (0 = no cap) and MIN_FREE_GB is
// left free on every drive a conversion writes to. Copies watched longest ago are deleted to make room;
// one watched in the last RECENT_USE_MS never is. A job that still doesn't fit waits for a later scan.
const gbSetting = (value, fallback) => { const n = Number(value ?? fallback); return Number.isFinite(n) && n >= 0 ? n * GB : fallback * GB; };
const COPIES_MAX_BYTES = gbSetting(process.env.BROWSER_COPIES_MAX_GB, 150);
const MIN_FREE_BYTES = gbSetting(process.env.MIN_FREE_GB, 20);
const RECENT_USE_MS = 3 * 3600 * 1000;
// LIVE_BROWSER_STREAMS=1: no browser copies at all (audio-fixed or H.264). A browser that can't play a file as it is
// gets a live stream of it instead (phone-stream.js: the picture copied with the sound made live, or H.264 made live),
// and the copies already in the cache are deleted by the next scan. Off = browser copies as before.
// Read each time, so tests can switch it.
export const liveBrowserStreams = () => /^(1|on|true|yes)$/i.test(String(process.env.LIVE_BROWSER_STREAMS || '').trim());

const status = {
  enabled: false,
  reason: 'Starting…',
  encoder: null,       // 'nvenc' | 'x264'
  active: [],          // [{ lane, name, mode, purpose, percent, speed, eta }], one per running lane
  queued: 0,
  recentFailures: [],  // [{ name, error }]
  done: 0,
  lowSpace: null,      // why conversions are waiting for disk space, or null
};

let stateFile = null;
let liveCleanupLogged = false;
let failures = {};     // key -> { error, at }
// The recorded failure for a file key, or null. A transient one (see ffmpegError) is forgotten once its retryAt
// has passed, so the next scan or Play queues the file again.
function failedFor(key) {
  const f = failures[key];
  if (f?.retryAt && Date.now() >= f.retryAt) return null;
  return f || null;
}
let audioChecked = {}; // file key -> true once its audio is known to be browser-compatible and in sync
let syncShift = {};    // source key -> manual audio correction in seconds (negative = earlier)
let syncApplied = {};  // source key -> correction baked into the current copy
let copyUsed = {};     // cached copy file name -> last time it was streamed (ms)
// cached copy file name (H.264 copy or audio-fixed copy) -> when it was deleted to make room. The background
// scan never makes such a copy again (Play or the next-episode prep still does): otherwise more files than the
// cap holds keep pushing each other out and the same episodes are re-encoded over and over.
let copyEvicted = {};
const CHECK_VERSION = 'v3|'; // bump to re-check files after the audio checks change
const SYNC_TOLERANCE = 0.04; // seconds; below one video frame
let onConvertedHook = null;
let onSidecarHook = null;
let replaceableHook = null; // subtitle file → may the video's own track replace it?
let retireHook = null;      // subtitle file about to be replaced → keep a copy
let fixDir = null;     // cache directory for audio-fixed copies
// Conversions write their temporary MP4 on a faster scratch drive when it has room (SCRATCH_DIR), then
// copy the finished file next to the original in one sequential write. scratchRoomFn() = free bytes.
let scratchDir = null, scratchRoomFn = null;
let originalLanguageFn = null; // (file) -> 'en' | null: the language the title was made in (server.js originalLanguageOf)
const scratchJobs = new Map(); // temporary file on the scratch drive -> bytes promised to it
export function scratchReserved() {
  let n = 0;
  for (const [file, bytes] of scratchJobs) {
    let have = 0;
    try { have = fs.statSync(file).size; } catch { /* not started yet */ }
    n += Math.max(0, bytes - have);
  }
  return n;
}
let audioTrackDir = null;
let audioTrackBusy = false;
const audioTrackJobs = new Map();
let nvencBroken = false;
// Jobs run in two lanes side by side. 'copy' takes stream copies (Apple MP4s, audio fixes, saving an
// original's subtitles): disk-bound, a few minutes. 'encode' takes video re-encodes (H.264 browser
// copies, codecs Apple can't play): bound by the GPU's encoder (or the CPU without NVENC). They use
// different hardware, so a 20-minute H.264 copy no longer holds up the next film's MP4, and a
// downloaded HEVC MP4 gets its audio fix and its H.264 copy at the same time.
const LANES = ['copy', 'encode'];
const active = new Map(); // lane -> { job, slot }
const queue = [];
const activeJobs = () => [...active.values()].map((a) => a.job);
const kindOf = (job) => (job.retire ? 'retire' : job.h264 ? 'h264' : job.fix ? 'fix' : 'mp4');
// A job of this kind for this file is running or waiting.
const hasJob = (file, kind) => [...activeJobs(), ...queue].some((j) => j.file === file && kindOf(j) === kind);
const isActive = (file) => activeJobs().some((j) => j.file === file);

export const isTempFile = (name) => name.includes(TMP_TAG);

// ---------- subtitle tracks -> sidecar .srt files ----------
// Subtitles are saved beside the video as "<name>.<lang>.srt" (the format the subtitle menu
// and TVs already use) instead of being embedded: TVs such as Samsung's refuse MP4s with
// dozens of tracks as "unsupported", and releases often carry 30+ subtitle languages.
const ISO3 = {
  eng: 'en', swe: 'sv', dan: 'da', nor: 'no', nob: 'no', nno: 'no', fin: 'fi', ice: 'is', isl: 'is',
  ger: 'de', deu: 'de', dut: 'nl', nld: 'nl', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', pol: 'pl',
  cze: 'cs', ces: 'cs', slo: 'sk', slk: 'sk', hun: 'hu', rum: 'ro', ron: 'ro', gre: 'el', ell: 'el',
  tur: 'tr', rus: 'ru', ukr: 'uk', bul: 'bg', hrv: 'hr', srp: 'sr', slv: 'sl', est: 'et', lav: 'lv',
  lit: 'lt', ara: 'ar', heb: 'he', per: 'fa', fas: 'fa', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id',
  may: 'ms', msa: 'ms', jpn: 'ja', kor: 'ko', geo: 'ka', kat: 'ka', tgl: 'tl', fil: 'tl',
};

function subLanguage(stream) {
  const tag = String(stream.tags?.language || '').toLowerCase();
  const title = String(stream.tags?.title || '');
  if (tag === 'por' || tag === 'pt') return /bra[sz]il|\bbr\b|pt-br/i.test(title) ? 'pt-br' : 'pt-pt';
  if (tag === 'chi' || tag === 'zho' || tag === 'zh') return /tradition|\btw\b|\bhk\b|cantonese/i.test(title) ? 'zh-tw' : 'zh-cn';
  return ISO3[tag] || (/^[a-z]{2}$/.test(tag) ? tag : null);
}

// Sidecar files to write for a source file; existing ones (e.g. downloaded earlier) are kept.
function plannedSidecars(file, subs) {
  const stem = path.join(path.dirname(file), path.basename(file, path.extname(file)));
  // Fansub "Signs" / "Signs & Songs" tracks only carry on-screen text, like forced tracks, even when untagged.
  const namedForced = (s) => /forced|\bsigns?\b/i.test(s.tags?.title || '');
  const isForced = (s) => s.disposition?.forced || namedForced(s);
  // Flagged forced but not named so: Netflix flags the full English track of a Korean or Japanese show that way
  // (Dead-End Job, Love Next Door: only the SDH track came out, under the plain name). Planned like a regular track,
  // checked by its line count once read (settleFlaggedForced).
  const maybeFull = (s) => Boolean(s.disposition?.forced) && !namedForced(s);
  const isSdh = (s) => s.disposition?.hearing_impaired || /\bsdh\b|hearing|\bcc\b/i.test(s.tags?.title || '');
  // Dub-matched captions ("Dubtitles") follow the English dub's script, not the original audio.
  const isDubtitle = (s) => /dubtitle/i.test(s.tags?.title || '');
  const rank = (s) => (isSdh(s) ? 4 : 0) + (maybeFull(s) ? 2 : 0) + (isDubtitle(s) ? 1 : 0);
  const used = new Set();
  const out = [];
  // Regular tracks first so they get the plain "<lang>.srt" name; forced-only and signs tracks are skipped.
  const ordered = subs.filter((s) => !isForced(s) || maybeFull(s)).sort((a, b) => rank(a) - rank(b));
  for (const s of ordered) {
    const lang = subLanguage(s);
    if (!lang) continue;
    let name = `${stem}.${lang}.srt`;
    if (used.has(name)) {
      const sdh = `${stem}.${lang}.sdh.srt`;
      const dub = `${stem}.${lang}.dub.srt`; // subtitles.js findDubSidecar: shown while the English dub plays
      if (isDubtitle(s) && !used.has(dub)) name = dub;
      else if (isSdh(s) && !used.has(sdh)) name = sdh;
      else {
        let n = 2;
        while (used.has(`${stem}.${lang}.${n}.srt`)) n++;
        name = `${stem}.${lang}.${n}.srt`;
      }
    }
    used.add(name);
    // Kept, unless it's a downloaded file (or a partial read during Play now): the video's own track wins.
    if (fs.existsSync(name) && !replaceableHook?.(name)) continue;
    out.push({ index: s.index, target: name, tmp: name.replace(/\.srt$/, `${TMP_TAG}.srt`), lang, ...(maybeFull(s) && { maybeFull: true }) });
  }
  return out;
}
export { plannedSidecars };

// A flagged-forced track (see plannedSidecars) with fewer lines than full subtitles is a real forced track: it's
// dropped, and the next track of its language takes its name (the SDH track gets the plain name, as before).
export const FULL_TRACK_LINES = 150;
export function settleFlaggedForced(sidecars, countLines) {
  for (const sc of sidecars) {
    if (!sc.maybeFull || sc.dropped) continue;
    if (countLines(sc.tmp) >= FULL_TRACK_LINES) continue;
    sc.dropped = true;
    if (!sc.target.endsWith(`.${sc.lang}.srt`)) continue; // only the plain name is handed on
    const at = sidecars.indexOf(sc);
    const next = sidecars.find((o, i) => i > at && !o.dropped && o.lang === sc.lang);
    if (next) next.target = sc.target;
  }
  return sidecars;
}
const srtLines = (file) => { try { return (fs.readFileSync(file, 'utf8').match(/-->/g) || []).length; } catch { return 0; } };
export const needsConversion = (file) => CONVERT_EXT.has(path.extname(file).toLowerCase());
export const twinPath = (file) => path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.mp4`);
// Source file an MP4 copy was converted from, if any.
export function originalFor(file) {
  if (needsConversion(file)) return file;
  const stem = path.join(path.dirname(file), path.basename(file, path.extname(file)));
  for (const ext of CONVERT_EXT) {
    for (const e of [ext, ext.toUpperCase()]) if (fs.existsSync(stem + e)) return stem + e;
  }
  return null;
}

// Cache path for a file's audio-fixed copy, keyed by path, size and mtime.
export function fixPath(file) {
  if (!fixDir) return null;
  try {
    const st = fs.statSync(file);
    const id = crypto.createHash('sha1').update(`${path.resolve(file).toLowerCase()}|${st.size}|${Math.floor(st.mtimeMs)}`).digest('hex').slice(0, 24);
    return path.join(fixDir, `${id}.mp4`);
  } catch { return null; }
}
// Cache path for a file's H.264 browser copy (for browsers without HEVC), beside its audio-fixed copy.
export function h264Path(file) {
  const fixed = fixPath(file);
  return fixed && fixed.replace(/\.mp4$/, '-h264.mp4');
}
const canFix = (file) => FIX_EXT.has(path.extname(file).toLowerCase()) && !isTempFile(file);

// Returns the best file to stream: the MP4 copy if one exists, and for browsers the audio-fixed copy.
// TVs receive the original so surround audio is preserved.
// hevc: the browser plays HEVC itself, so it gets the HEVC file (full quality), never the H.264 copy.
// With LIVE_BROWSER_STREAMS on, browser copies are never served (even ones still in the cache, which the next scan
// deletes): every browser gets the file itself or a live stream of it (see liveNeed).
export function preferConverted(file, { browser = false, hevc = false } = {}) {
  const live = liveBrowserStreams();
  const h264 = (f) => {
    const copy = !live && browser && !hevc && h264Path(f);
    return copy && fs.existsSync(copy) ? copy : null;
  };
  if (needsConversion(file)) {
    const twin = twinPath(file);
    if (!fs.existsSync(twin)) return file;
    return h264(twin) || twin; // the MP4 copy already has browser audio
  }
  if (!live && canFix(file) && (browser || syncShift[failureKey(file)])) { // TVs too when a manual correction exists
    const copy = h264(file);
    if (copy) return copy;
    const fixed = fixPath(file);
    if (fixed && fs.existsSync(fixed)) return fixed;
  }
  return file;
}

// Drops queued work and cached copies for a deleted file.
export function forget(file) {
  const i = queue.findIndex((q) => q.file === file);
  if (i >= 0) queue.splice(i, 1);
  const fixed = fixPath(file);
  const h264 = h264Path(file);
  if (audioTrackDir) {
    const sources = new Set([audioSourceKey(file), audioSourceKey(preferConverted(file, { browser: true })),
      audioSourceKey(preferConverted(file, { browser: true, hevc: true }))]);
    try {
      for (const name of fs.readdirSync(audioTrackDir)) if ([...sources].some((key) => name.startsWith(`${key}-`))) {
        try { fs.rmSync(path.join(audioTrackDir, name), { force: true }); } catch { /* in use; stale cleanup retries */ }
      }
    } catch { /* no selections cached */ }
  }
  if (fixed) fs.rmSync(fixed, { force: true });
  if (h264) fs.rmSync(h264, { force: true });
}
// Stops a conversion of this file (or its MP4 copy) so it can be deleted: the job is marked cancelled
// (no fallback retries, no failure recorded), its ffmpeg is killed and the temp copy is cleaned up as
// on any failure. Resolves once the file is no longer busy, or false after `waitMs`.
export async function cancel(file, { waitMs = 15_000 } = {}) {
  const files = new Set([file, twinPath(file)].filter(Boolean));
  const jobs = activeJobs().filter((j) => files.has(j.file) || files.has(twinPath(j.file)));
  for (let i = queue.length - 1; i >= 0; i--) if (files.has(queue[i].file)) queue.splice(i, 1);
  if (!jobs.length) return !isBusy(file);
  for (const j of jobs) j.cancelled = true;
  for (const c of [...children, ...detachedRuns]) if ((c.lilinArgs || []).some((a) => files.has(a))) { try { c.kill(); } catch { /* already gone */ } }
  const until = Date.now() + waitMs;
  while (isBusy(file) && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
  return !isBusy(file);
}
// A conversion is reading or writing this file (or its MP4 copy).
export const isBusy = (file) => isActive(file) || (needsConversion(file) && isActive(twinPath(file)));

// Audio tracks of a file, default track first. Returns null when ffprobe is unavailable.
// What counts as in sync. B-frame H.264 starts its video one or two frames after the audio (x264's
// B-pyramid: 83 ms at 23.976 fps, e.g. YIFY films); that's the encoder's own delay, which browsers
// honour, not drift, and redoing the copy only makes the same file again. So video may start up to
// three frames late; audio starting late still gets the 50 ms limit.
const ALIGN_TOLERANCE = 0.05;
const VIDEO_DELAY_TOLERANCE = 0.13;
export const isAligned = (tracks) => {
  const offset = tracks?.[0]?.offset || 0;
  return offset >= -VIDEO_DELAY_TOLERANCE && offset <= ALIGN_TOLERANCE;
};
// A track's name: Matroska keeps it in `title`; an MP4 (our own conversions too) in `name` (udta), or in
// `handler_name` when that isn't just the muxer's generic "SoundHandler".
export const streamTitle = (s) => {
  const t = s?.tags || {};
  const handler = String(t.handler_name || '').trim();
  return String(t.title || t.TITLE || t.name || (/^(sound|video|subtitle|text)handler$|^core media|^iso media|^gpac|^mainconcept|^apple /i.test(handler) ? '' : handler)).trim() || null;
};
const audioCache = new Map();
export async function probeAudio(file) {
  const key = failureKey(file);
  if (audioCache.has(key)) return audioCache.get(key);
  const info = await probe(file);
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const videoStart = Number(video?.start_time) || 0;
  const audios = streams.filter((s) => s.codec_type === 'audio');
  const main = audios.find((a) => a.disposition?.default) || audios[0];
  const out = main ? [main, ...audios.filter((a) => a !== main)].map((a) => ({
    index: a.index, audioIndex: audios.indexOf(a), streamId: a.id || null,
    title: streamTitle(a), default: Boolean(a.disposition?.default),
    codec: a.codec_name, channels: a.channels || null, language: a.tags?.language || null,
    offset: Math.round(((Number(a.start_time) || 0) - videoStart) * 1000) / 1000, // start relative to video
  })) : [];
  audioCache.set(key, out);
  return out;
}

// Selections refer to the exact browser file: conversion can insert/reorder audio streams.
export function audioSourceKey(file) {
  return crypto.createHash('sha256').update(failureKey(file)).digest('hex').slice(0, 24);
}

export function selectedAudioPath(file, index, source) {
  if (!audioTrackDir || !Number.isSafeInteger(index) || index < 0 || !/^[a-f0-9]{24}$/.test(source)) return null;
  if (audioSourceKey(file) !== source) return null;
  const output = path.join(audioTrackDir, `${source}-${index}.mp4`);
  return fs.existsSync(output) ? output : null;
}

// The same audio in another copy of a video (converting can add, drop or reorder tracks): the same language,
// then the closest codec, channel count, title and position. null when that language isn't there.
export function matchAudioTrack(track, tracks) {
  const lang = (t) => String(t.language || 'und').toLowerCase();
  const score = (t) => (t.codec === track.codec) * 8 + (t.channels === track.channels) * 4
    + ((t.title || '') === (track.title || '')) * 2 + (t.audioIndex === track.audioIndex);
  return (tracks || []).filter((t) => lang(t) === lang(track)).sort((a, b) => score(b) - score(a))[0] || null;
}

// On browsers without audioTracks, keep the picture bit-for-bit and make one selected AAC track.
// Work happens while the existing stream keeps playing. Copies never replace a shared source.
export async function requestAudioTrack(file, index, source, { retry = false } = {}) {
  if (!Number.isSafeInteger(index) || index < 0) throw Object.assign(new Error('Invalid audio track.'), { status: 400 });
  if (source !== audioSourceKey(file)) throw Object.assign(new Error('Audio tracks changed. Open Audio and choose the language again.'), { status: 409 });
  const tracks = await probeAudio(file);
  if (!tracks?.some((track) => track.index === index)) throw Object.assign(new Error('That audio track is not available.'), { status: 400 });
  const existing = selectedAudioPath(file, index, source);
  if (existing) return { ready: true, file: existing };
  if (!audioTrackDir) throw Object.assign(new Error('Audio preparation is not ready yet. Try again.'), { status: 503 });
  const key = `${source}-${index}`;
  let job = audioTrackJobs.get(key);
  if (job?.error && retry) { audioTrackJobs.delete(key); job = null; }
  if (job?.error) throw Object.assign(new Error(job.error), { status: 503 });
  if (job) return { ready: false, state: 'preparing' };
  if (audioTrackBusy) return { ready: false, state: 'queued' };
  audioTrackBusy = true;
  job = {};
  audioTrackJobs.set(key, job);
  const output = path.join(audioTrackDir, `${key}.mp4`);
  const tmp = output.replace(/\.mp4$/, `${TMP_TAG}.mp4`);
  (async () => {
    try {
      const info = await probe(file);
      const video = info.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
      const audio = info.streams?.find((s) => s.codec_type === 'audio' && s.index === index);
      if (!video || !audio || source !== audioSourceKey(file)) throw new Error('Source changed');
      fs.mkdirSync(audioTrackDir, { recursive: true });
      // Remove stale selections lazily. Recently streamed copies are touched by handlePlay.
      for (const name of fs.readdirSync(audioTrackDir)) {
        const old = path.join(audioTrackDir, name);
        try { if (Date.now() - fs.statSync(old).mtimeMs > 7 * 86400000) fs.rmSync(old, { force: true }); } catch { /* in use */ }
      }
      // The viewer waits for this copy, so the index goes in reserved room (see moovReserve) rather
      // than a +faststart pass that rewrites the whole file once more; +faststart if it outgrows it.
      const reserve = moovReserve(info, video, [audio.sample_rate]);
      const copy = (faststart) => run(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-i', file,
        '-map', `0:${video.index}`, '-map', `0:${index}`, '-map_chapters', '0',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac:a', '2',
        '-filter:a', 'aresample=async=1000:first_pts=0',
        '-metadata:s:a:0', `language=${audio.tags?.language || 'und'}`, '-disposition:a:0', 'default',
        '-avoid_negative_ts', 'disabled', ...(faststart ? ['-movflags', '+faststart'] : ['-moov_size', String(reserve)]),
        '-f', 'mp4', tmp]); // someone is waiting for it: normal priority, not background
      try {
        await copy(!reserve);
      } catch (e) {
        if (!reserve || !/reserved_moov_size is too small/i.test(e.stderr || '')) throw e;
        fs.rmSync(tmp, { force: true });
        await copy(true);
      }
      if (source !== audioSourceKey(file)) throw new Error('Source changed');
      fs.renameSync(tmp, output);
      audioTrackJobs.delete(key);
    } catch {
      try { fs.rmSync(tmp, { force: true }); } catch { /* later cleanup */ }
      job.error = 'Couldn’t prepare this audio track. Try again.';
      // Do not expose ffmpeg stderr or filesystem paths in the player's error.
    } finally {
      audioTrackBusy = false;
      if (audioTrackJobs.size > 32) audioTrackJobs.delete(audioTrackJobs.keys().next().value);
    }
  })();
  return { ready: false, state: 'preparing' };
}

// Video every Apple device plays: 8-bit H.264, or HEVC labelled "hvc1". Downloads often carry HEVC
// labelled "hev1" (fine in Chrome and Edge, refused by Safari), 10-bit H.264 or AV1. Those get a
// browser copy: HEVC is just relabelled (fast, no quality loss); the others are re-encoded to H.264.
const videoCache = new Map();
export async function probeVideo(file) {
  if (!status.enabled) return null;
  const key = failureKey(file);
  if (videoCache.has(key)) return videoCache.get(key);
  const info = await probe(file);
  const v = (info.streams || []).find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const out = v ? { codec: v.codec_name, tag: v.codec_tag_string || null, tenBit: /10|12/.test(v.pix_fmt || '') } : null;
  videoCache.set(key, out);
  return out;
}
// The container's own length in seconds (same-name-film.js), read from a file that may still be
// downloading; null when ffprobe can't tell yet. A length ffmpeg only estimated (from the bitrate, which
// a half-empty file throws off) doesn't count. Given up after 20 s.
export function probeDuration(file) {
  if (!status.enabled) return Promise.resolve(null);
  return new Promise((resolve) => {
    let child, out = '', err = '';
    try { child = spawn(FFPROBE, ['-v', 'warning', '-show_entries', 'format=duration', '-of', 'json', file], { windowsHide: true }); } catch { return resolve(null); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve(null); }, 20_000);
    timer.unref?.();
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || /estimat/i.test(err)) return resolve(null);
      try { resolve(Number(JSON.parse(out)?.format?.duration) || null); } catch { resolve(null); }
    });
  });
}
// Stats for nerds: everything worth showing about a file's streams, from one ffprobe (cached per
// file version). describeProbe is pure, so tests can feed it ffprobe JSON.
const detailCache = new Map();
export async function probeDetails(file) {
  const key = failureKey(file);
  if (detailCache.has(key)) return detailCache.get(key);
  const out = describeProbe(JSON.parse(await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-show_chapters', file])));
  if (detailCache.size >= 200) detailCache.clear();
  detailCache.set(key, out);
  return out;
}
const numberOr = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const frameRate = (r) => { const [n, d] = String(r || '').split('/').map(Number); return n > 0 && d > 0 ? Math.round((n / d) * 1000) / 1000 : null; };
const ratio = (r) => { const [n, d] = String(r || '').split('/').map(Number); return n > 0 && d > 0 ? n / d : null; };
// Matroska keeps per-stream statistics in tags (BPS, NUMBER_OF_FRAMES), sometimes with a language suffix.
const statTag = (s, name) => {
  const tags = s.tags || {};
  const k = Object.keys(tags).find((t) => t.toUpperCase() === name || t.toUpperCase().startsWith(`${name}-`));
  return k ? numberOr(tags[k]) : null;
};
const bitDepthOf = (s) => numberOr(s.bits_per_raw_sample) || Number((String(s.pix_fmt || '').match(/p(9|10|12|14|16)(?:le|be)?$/) || [])[1]) || (s.pix_fmt ? 8 : null);
function hdrOf(v) {
  const side = v.side_data_list || [];
  const dv = side.find((d) => /dovi|dolby vision/i.test(d.side_data_type || ''));
  const transfer = v.color_transfer;
  const base = transfer === 'smpte2084' ? 'HDR10' : transfer === 'arib-std-b67' ? 'HLG' : 'SDR';
  if (dv) return `Dolby Vision${dv.dv_profile != null ? ` ${dv.dv_profile}${dv.dv_bl_signal_compatibility_id ? `.${String(dv.dv_bl_signal_compatibility_id).padStart(2, '0')}` : ''}` : ''}${base !== 'SDR' ? ` (${base} base)` : ''}`;
  return base;
}
export function describeProbe(info) {
  const f = info.format || {};
  const streams = info.streams || [];
  const flags = (s) => ({ default: Boolean(s.disposition?.default), forced: Boolean(s.disposition?.forced) });
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  let video = null;
  if (v) {
    const side = v.side_data_list || [];
    const mastering = side.find((d) => /mastering display/i.test(d.side_data_type || ''));
    const light = side.find((d) => /content light level/i.test(d.side_data_type || ''));
    const rotation = side.find((d) => d.rotation != null)?.rotation ?? numberOr(v.tags?.rotate);
    video = {
      index: v.index, codec: v.codec_name, codecLong: v.codec_long_name || null, profile: v.profile || null,
      level: numberOr(v.level), tag: v.codec_tag_string && !/^\[0\]/.test(v.codec_tag_string) ? v.codec_tag_string : null,
      width: v.width || null, height: v.height || null, sar: v.sample_aspect_ratio && v.sample_aspect_ratio !== '1:1' && v.sample_aspect_ratio !== '0:1' ? v.sample_aspect_ratio : null,
      dar: v.display_aspect_ratio && v.display_aspect_ratio !== '0:1' ? v.display_aspect_ratio : null,
      pixFmt: v.pix_fmt || null, bitDepth: bitDepthOf(v), chroma: v.chroma_location && v.chroma_location !== 'unspecified' ? v.chroma_location : null,
      fps: frameRate(v.avg_frame_rate) || frameRate(v.r_frame_rate), fieldOrder: v.field_order && v.field_order !== 'unknown' ? v.field_order : null,
      bitrate: numberOr(v.bit_rate) || statTag(v, 'BPS'), frames: numberOr(v.nb_frames) || statTag(v, 'NUMBER_OF_FRAMES'),
      range: v.color_range || null, space: v.color_space || null, transfer: v.color_transfer || null, primaries: v.color_primaries || null,
      hdr: hdrOf(v), refs: numberOr(v.refs), bFrames: numberOr(v.has_b_frames), rotation: rotation || null,
      mastering: mastering ? { maxLum: ratio(mastering.max_luminance), minLum: ratio(mastering.min_luminance) } : null,
      light: light ? { maxCll: numberOr(light.max_content), maxFall: numberOr(light.max_average) } : null,
    };
  }
  const audio = streams.filter((s) => s.codec_type === 'audio').map((a) => ({
    index: a.index, codec: a.codec_name, codecLong: a.codec_long_name || null, profile: a.profile || null,
    channels: a.channels || null, layout: a.channel_layout || null, sampleRate: numberOr(a.sample_rate), sampleFmt: a.sample_fmt || null,
    bitDepth: numberOr(a.bits_per_raw_sample) || null, bitrate: numberOr(a.bit_rate) || statTag(a, 'BPS'),
    language: a.tags?.language || null, title: streamTitle(a), ...flags(a),
  }));
  const subtitles = streams.filter((s) => s.codec_type === 'subtitle').map((s) => ({
    index: s.index, codec: s.codec_name, language: s.tags?.language || null, title: s.tags?.title || null, ...flags(s),
    hearingImpaired: Boolean(s.disposition?.hearing_impaired),
  }));
  return {
    container: f.format_long_name || f.format_name || null, format: f.format_name || null,
    size: numberOr(f.size), duration: numberOr(f.duration), bitrate: numberOr(f.bit_rate), start: numberOr(f.start_time),
    title: f.tags?.title || null, encoder: f.tags?.encoder || f.tags?.ENCODER || null, brand: f.tags?.major_brand || null,
    chapters: (info.chapters || []).length, video, audio, subtitles,
    attachments: streams.filter((s) => s.codec_type === 'attachment' || s.disposition?.attached_pic).length,
  };
}
// hevc: whether the browser asking can decode HEVC at all (Firefox usually can't).
// plays: what else it reported decoding smoothly (?plays=...): 'av1' and 'vp9' (10-bit 4K, the browser's own
// MediaCapabilities answer) play as they are; without them, those files need H.264.
export const PLAYS_VIDEO = new Set(['av1', 'vp9']);
export const videoBrowserSafe = (v, { hevc = true, plays = null } = {}) => !v || (v.codec === 'h264' && !v.tenBit) || (hevc && v.codec === 'hevc' && v.tag === 'hvc1')
  || (PLAYS_VIDEO.has(v.codec) && Boolean(plays?.has(v.codec)));

// LIVE_BROWSER_STREAMS: which live stream a browser needs for a file it can't play as it is, where a browser copy used
// to be made. vid = probeVideo, tracks = probeAudio of the file; hevc = the browser plays HEVC; plays = the extra
// audio codecs it decodes (Edge: ac3, eac3...) and the AV1/VP9 it decodes (PLAYS_VIDEO).
// - 'hd': a picture it can't decode (HEVC without HEVC, AV1 or VP9 it didn't report, 10-bit H.264...): H.264 made live,
//   up to 1080p.
// - 'copy': a picture it decodes with sound it doesn't (AC-3, E-AC-3, DTS, TrueHD), or sound that doesn't start with
//   the picture: the picture copied as it is, the sound made live as stereo AAC. HEVC labelled hev1 in a browser
//   that plays HEVC is copied too, relabelled hvc1 (what its browser copy did).
// - null: the file plays as it is.
// The server turns 'copy' into 'hd' when the file has no keyframe index to cut at (anything but MP4/MOV).
export function liveNeed(vid, tracks, { hevc = false, plays = new Set() } = {}) {
  if (!videoBrowserSafe(vid, { hevc, plays })) return vid.codec === 'hevc' && hevc ? 'copy' : 'hd';
  const main = tracks?.[0]?.codec;
  if (main && !(BROWSER_AUDIO.has(main) || plays.has(main))) return 'copy';
  if (tracks?.length && !isAligned(tracks)) return 'copy';
  return null;
}
// The original whose MP4 copy is being made right now (library items can't play until it's done).
export const convertingFile = () => activeJobs().find((j) => kindOf(j) === 'mp4')?.file || null;
export const VIDEO_NAMES = { hevc: 'HEVC (H.265)', h264: 'H.264', av1: 'AV1', vp9: 'VP9', mpeg4: 'MPEG-4' };

// The job that rebuilds a file's browser copy: a redo for converted files, a fix copy for downloaded MP4s.
function browserJob(file) {
  const original = originalFor(file);
  if (original) return { file: original, deleteOriginal: false, redo: fs.existsSync(twinPath(original)) };
  if (canFix(file)) return { file, fix: true };
  return null;
}

function runFirst(job) {
  const failed = failedFor(failureKey(job.file));
  if (failed) return { fixable: false, error: withoutPaths(failed.error) };
  const kind = kindOf(job);
  const running = [...active.values()].find((a) => a.job.file === job.file && kindOf(a.job) === kind);
  if (running) { running.job.force = true; syncPauses(); return { fixable: true, state: 'converting', percent: running.slot.percent ?? 0 }; }
  const i = queue.findIndex((q) => q.file === job.file && kindOf(q) === kind);
  const queued = i >= 0 ? queue.splice(i, 1)[0] : null;
  // A queued deletion of the original is dropped; the next scan queues it again once the copy is redone.
  if (kind === 'mp4') {
    const r = queue.findIndex((q) => q.file === job.file && q.retire);
    if (r >= 0) queue.splice(r, 1);
  }
  queue.unshift({ ...(queued || job), redo: job.redo, fix: job.fix, h264: job.h264, force: true });
  drain(onConvertedHook);
  const started = [...active.values()].find((a) => a.job.file === job.file && kindOf(a.job) === kind);
  return started
    ? { fixable: true, state: 'converting', percent: started.slot.percent ?? 0 }
    : { fixable: true, state: 'queued', percent: null };
}

// Moves a file whose audio won't play correctly in browsers to the front of the queue.
// Returns { fixable, state: 'converting' | 'queued', percent, error }.
// HEVC plays in Safari and in Chrome/Edge on most PCs, but not in Firefox. For a browser that can't
// play it, an H.264 browser copy is made of the file that's actually streamed (the MP4 copy, or the
// downloaded MP4). TVs keep getting the original.
export function requestBrowserVideo(file) {
  if (!status.enabled) return { fixable: false, error: status.reason };
  if (liveBrowserStreams()) return { fixable: false }; // streamed live instead (liveNeed)
  const target = needsConversion(file) ? twinPath(file) : file;
  if (canFix(target) && !fs.existsSync(target) && target !== file) {
    // Just downloaded: its MP4 copy (which the H.264 copy is made from) is still being made. Say so
    // instead of "can't play"; the player keeps asking and the H.264 copy starts once the MP4 is there.
    const failed = failedFor(failureKey(file));
    if (failed) return { fixable: false, error: withoutPaths(failed.error) };
    const running = [...active.values()].find((a) => a.job.file === file && kindOf(a.job) === 'mp4');
    if (running) return { fixable: true, state: 'converting', percent: running.slot.percent ?? 0 };
    if (hasJob(file, 'mp4')) return { fixable: true, state: 'queued', percent: null };
  }
  if (!canFix(target) || !fs.existsSync(target)) return { fixable: false };
  return runFirst({ file: target, fix: true, h264: true });
}

// Queues an H.264 browser copy at the BACK of the queue (nothing jumps ahead). Used to get the next
// episodes of a show ready while one is being watched in a browser without HEVC, so pressing Play on
// the next one starts right away instead of waiting for its copy. Returns true when one was queued.
export function queueBrowserVideo(file) {
  if (!status.enabled || liveBrowserStreams()) return false;
  const target = needsConversion(file) ? twinPath(file) : file;
  if (!canFix(target) || !fs.existsSync(target)) return false; // not converted yet: that comes first
  const copy = h264Path(target);
  if (!copy || fs.existsSync(copy) || failedFor(failureKey(target))) return false;
  if (hasJob(target, 'h264')) return false;
  queue.push({ file: target, fix: true, h264: true, prepare: true }); // someone is watching: may make room
  drain(onConvertedHook);
  return true;
}

// Gets the next episodes' browser copy with stereo AAC made ahead of time when their sound (E-AC-3, DTS...)
// doesn't play in the browser someone is watching in, so pressing Play on the next one starts with sound
// instead of silence while "Adding normal stereo sound" runs. Goes behind whatever someone is waiting for
// now (force) and ahead of the rest of the background queue. Returns true when it was queued or moved up.
export function queueBrowserAudio(file) {
  if (!status.enabled) return false;
  const job = browserJob(file);
  if (!job || failedFor(failureKey(job.file))) return false;
  if (job.fix && liveBrowserStreams()) return false; // a browser copy: streamed live instead
  const kind = kindOf(job);
  if (activeJobs().some((j) => j.file === job.file && kindOf(j) === kind)) return false;
  const i = queue.findIndex((q) => q.file === job.file && kindOf(q) === kind);
  const queued = i >= 0 ? queue.splice(i, 1)[0] : null;
  if (kind === 'mp4') { // a queued deletion of the original waits for the next scan (as in runFirst)
    const r = queue.findIndex((q) => q.file === job.file && q.retire);
    if (r >= 0) queue.splice(r, 1);
  }
  const at = queue.findIndex((q) => !q.force);
  queue.splice(at < 0 ? queue.length : at, 0, { ...(queued || job), redo: job.redo, fix: job.fix, prepare: true });
  drain(onConvertedHook);
  return true;
}

// An MKV (or another non-MP4) opened in a browser that can't play it at all (Safari) before its MP4 copy exists:
// the copy goes to the front of the queue. Returns true when it was moved up or is being made.
export function requestMp4Copy(file) {
  if (!status.enabled || !needsConversion(file) || fs.existsSync(twinPath(file)) || failedFor(failureKey(file))) return false;
  return Boolean(runFirst({ file }).fixable);
}

// With LIVE_BROWSER_STREAMS on, only an MKV's own MP4 copy (which replaces it) is still made; a downloaded MP4's
// browser copy isn't (the browser gets a live stream). That includes the relabelled copy a Samsung TV waits for
// (server.js tizenLink): it then gets the file as it is.
export function requestBrowserAudio(file) {
  if (!status.enabled) return { fixable: false, error: status.reason };
  const job = browserJob(file);
  if (job?.fix && liveBrowserStreams()) return { fixable: false };
  return job ? runFirst(job) : { fixable: false };
}

// Manual audio sync correction in seconds (negative moves audio earlier), rebuilt immediately.
export function setSync(file, shift) {
  if (!status.enabled) return { fixable: false, error: status.reason };
  const job = browserJob(file);
  if (!job) return { fixable: false, error: 'This file type can’t be corrected.' };
  // A downloaded MP4's correction lives in its browser copy, which LIVE_BROWSER_STREAMS turns off.
  if (job.fix && liveBrowserStreams()) return { fixable: false, error: 'Audio corrections need browser copies, which are turned off (LIVE_BROWSER_STREAMS).' };
  syncShift[failureKey(job.file)] = Math.round(shift * 1000) / 1000;
  saveFailures();
  const result = runFirst(job);
  // A downloaded MP4's H.264 copy carries the old timing: rebuild it too, after the audio fix.
  const copy = job.fix && h264Path(job.file);
  if (copy && fs.existsSync(copy) && !hasJob(job.file, 'h264')) { queue.push({ file: job.file, fix: true, h264: true, force: true }); drain(); }
  return result;
}

// { shift, applied, state } for the file a library entry was made from.
export function syncState(file) {
  const job = browserJob(file);
  if (!job) return { shift: 0, applied: 0, state: null };
  const key = failureKey(job.file);
  return { shift: syncShift[key] || 0, applied: syncApplied[key] || 0, state: jobState(job.file) };
}

export const jobState = (file) => (isActive(file) ? 'converting' : queue.some((q) => q.file === file && !q.retire) ? 'queued' : null);
// Title doctor (title-doctor.js): the failure on record for a file ({ error, at, retryAt }), or null. Nothing is retried by asking.
export const failureOf = (file) => { const f = failedFor(failureKey(file)); return f ? { error: withoutPaths(f.error), at: f.at || null, retryAt: f.retryAt || null } : null; };

// `current` (the first running job) is kept for older callers; `active` lists every running lane.
// Running and waiting jobs with their files, so the server can show each person only their own videos
// (the status itself carries no paths, it goes to every browser).
const failureFiles = new Map(); // error + name -> file, for recentFailures
export function jobFiles() {
  return {
    active: [...active.values()].map(({ job, slot }) => ({ file: job.file, kind: kindOf(job), slot: { ...slot } })),
    queued: queue.map((j) => ({ file: j.file, kind: kindOf(j) })),
    failures: status.recentFailures.map((f) => ({ ...f, file: failureFiles.get(f.error + f.name) || null })),
  };
}

export function converterStatus() {
  const running = status.active.map((s) => ({ ...s }));
  return { ...status, active: running, current: running[0] || null, queued: queue.length };
}

// ffmpeg processes the server started itself stop with it (probes, audio tracks, and conversions when
// CONVERT_DETACHED=off). Conversions run through convert-runner.js keep going and are picked up again
// (see runDetached). A copy is written under a temporary name and only renamed once complete, so an
// interrupted conversion never leaves a broken MP4.
const children = new Set();
function stopChildren() { for (const c of children) { try { c.kill(); } catch { /* already gone */ } } }
process.on('exit', stopChildren);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  try { process.on(sig, () => { stopChildren(); process.exit(0); }); } catch { /* signal not available here */ }
}

function run(cmd, args, { onStdout, priorityLow = false, slot = null } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(cmd, args, { windowsHide: true }); } catch (e) { return reject(e); }
    children.add(child);
    child.lilinArgs = args;
    trackChild(child, cmd, args, 'convert');
    child.on('close', () => children.delete(child));
    if (priorityLow) background(child);
    notePid(slot, child.pid);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; onStdout?.(d.toString()); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(ffmpegError(err, code))));
  });
}
// ---------- conversions that outlive a restart ----------
// The long ffmpeg runs (MP4 copies, browser copies, re-encodes) go through src/convert-runner.js, a small
// process of their own, so updating and restarting Lilin no longer kills a half-done encode and sends it
// back to the start of the queue. Each run has a folder in <data>/.lilin-convert-runs with spec.json (the command
// and everything needed to finish the copy), status.json (the runner's heartbeat and progress) and
// exit.json (ffmpeg's result). A server that starts while a run is going picks it up (adoptRuns) and
// finishes it like any other job. On Windows the runner is started through WMI: a child of the server
// would sit in the Lilin task's job object and be stopped with it. CONVERT_DETACHED=off runs ffmpeg
// inside the server again (the old behaviour: a restart starts the job over).
const DETACHED = (process.env.CONVERT_DETACHED || 'on').toLowerCase() !== 'off';
const RUNNER = fileURLToPath(new URL('./convert-runner.js', import.meta.url));
const HEARTBEAT_STALE_MS = 30_000; // the runner writes status.json every 2 s
let runsDir = null;
const detachedRuns = new Set(); // { lilinArgs, kill() } for cancel()
let launchWarned = false;
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const removeRun = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* next start cleans it */ } };

// Linux under systemd: stopping or restarting a service ends every process in its control group, detached or
// not, so a runner started as a plain child died with each restart and both lanes' jobs started over (seen on
// a user service, 2026-12-09). There the runner is started as a transient unit of its own (systemd-run), which
// is to systemd what the WMI launch is to the Windows task's job object. Only where Lilin may ask its service
// manager: a user service (systemctl --user), or a system service running as root. Returns systemd-run's
// arguments, or null to start the runner as a detached child (no systemd, Docker, a system service with User=).
export function systemdRunArgs(dir, { platform = process.platform, env = process.env, cgroup = null, uid = process.getuid?.() } = {}) {
  if (platform !== 'linux' || !env.INVOCATION_ID) return null; // INVOCATION_ID: set by systemd for what it starts
  let cg = cgroup;
  if (cg == null) { try { cg = fs.readFileSync('/proc/self/cgroup', 'utf8'); } catch { return null; } }
  if (!/\.service\s*$/m.test(cg)) return null;
  const userManager = /\/user@\d+\.service\//.test(cg);
  if (!userManager && uid !== 0) return null;
  // MemoryHigh keeps the written-but-not-yet-saved data small: the kernel lets a unit pile up a share of its memory, and
  // without a limit that was gigabytes, then written out in one go over everyone's reads (freezes up to 41 s, 2026-12-25).
  return [...(userManager ? ['--user'] : []), '--quiet', '--collect', `--unit=${runnerUnit(dir)}`, '--description=Lilin conversion',
    '--property=MemoryHigh=1536M',
    `--working-directory=${path.dirname(RUNNER)}`, process.execPath, RUNNER, dir];
}
const runnerUnit = (dir) => `lilin-convert-${path.basename(dir).replace(/[^A-Za-z0-9_.-]/g, '_')}`;
let systemdRunFailed = false;

function launchRunner(dir) {
  if (process.platform !== 'win32') {
    const detached = () => {
      const c = spawn(process.execPath, [RUNNER, dir], { detached: true, stdio: 'ignore', windowsHide: true });
      c.unref();
      return c.pid;
    };
    const args = systemdRunFailed ? null : systemdRunArgs(dir);
    if (!args) return Promise.resolve(detached());
    return new Promise((resolve) => {
      execFile('systemd-run', args, { timeout: 20000 }, (err, _out, stderr) => {
        if (!err) return resolve(null); // the runner's pid is in its status.json
        systemdRunFailed = true;
        console.warn(`[convert] couldn’t start a conversion as its own systemd unit (${lastLine(String(stderr || '')) || err.message}); restarting Lilin will start running conversions over.`);
        // Should the unit have started after all (a timeout), it must not write the same files as the fallback.
        execFile('systemctl', [...(args[0] === '--user' ? ['--user'] : []), 'stop', runnerUnit(dir)], { timeout: 10000 }, () => resolve(detached()));
      });
    });
  }
  const ps = "$ErrorActionPreference='Stop'; "
    + '$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; '
    + '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:LILIN_RUNNER_CMD; CurrentDirectory = $env:LILIN_RUNNER_CWD; ProcessStartupInformation = $si }; '
    + 'if ($r.ReturnValue -ne 0) { throw "Win32_Process.Create returned $($r.ReturnValue)" }; $r.ProcessId';
  return new Promise((resolve, reject) => {
    const env = { ...process.env, LILIN_RUNNER_CMD: `"${process.execPath}" "${RUNNER}" "${dir}"`, LILIN_RUNNER_CWD: path.dirname(RUNNER) };
    let out = '', err = '';
    let c;
    try { c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, env }); } catch (e) { return reject(e); }
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    c.on('error', reject);
    c.on('close', (code) => {
      const pid = Number(out.trim().split(/\s+/).pop());
      if (code === 0 && pid > 0) resolve(pid); else reject(new Error(lastLine(err) || `exit code ${code}`));
    });
  });
}

// Waits for a run to end, passing its progress on like ffmpeg's own -progress output.
// Resolves when ffmpeg exited 0; rejects like run() otherwise.
function watchRun(dir, { cmd, args, onStdout, priorityLow = false, started = Date.now(), slot = null }) {
  return new Promise((resolve, reject) => {
    let seenPid = null, last = '', pseudo = null, stopped = false;
    const entry = { lilinArgs: args, kill: () => {
      stopped = true;
      const pid = readJson(path.join(dir, 'status.json'))?.pid;
      try { if (pid) process.kill(pid); } catch { /* already gone */ }
    } };
    detachedRuns.add(entry);
    const end = (fn, value, code) => {
      clearInterval(timer);
      detachedRuns.delete(entry);
      pseudo?.emit('close', code);
      fn(value);
    };
    const check = () => {
      const st = readJson(path.join(dir, 'status.json'));
      if (st?.ffmpegPid && st.ffmpegPid !== seenPid) {
        seenPid = st.ffmpegPid;
        if (priorityLow) background({ pid: seenPid });
        notePid(slot, seenPid);
        pseudo = Object.assign(new EventEmitter(), { pid: seenPid });
        trackChild(pseudo, cmd, args, 'convert');
      }
      if (st && st.outTimeUs != null) {
        const line = `out_time_us=${st.outTimeUs}\nspeed=${st.speed ?? ''}\n`;
        if (line !== last) { last = line; onStdout?.(line); }
      }
      const exit = readJson(path.join(dir, 'exit.json'));
      if (exit) {
        if (exit.code === 0) return end(resolve, dir, 0);
        return end(reject, ffmpegError(exit.stderr, exit.code), exit.code);
      }
      if (stopped) return end(reject, Object.assign(new Error('stopped'), { stderr: '' }), 1);
      let beat = st?.at || started;
      try { beat = Math.max(beat, fs.statSync(path.join(dir, 'status.json')).mtimeMs); } catch { /* not written yet */ }
      if (Date.now() - beat > HEARTBEAT_STALE_MS) end(reject, Object.assign(new Error('the conversion process stopped'), { stderr: '', runnerLost: true }), 1);
    };
    const timer = setInterval(check, 1000);
    check();
  });
}

// run() for a conversion's ffmpeg, in a runner that survives a restart. `meta` is what a later server
// needs to finish the job (see adoptRuns). Resolves with the run folder; the caller removes it once the
// copy is in place. Falls back to run() when the runner can't be started.
async function runDetached(cmd, args, { onStdout, priorityLow, meta, slot }) {
  if (!DETACHED || !runsDir) { await run(cmd, args, { onStdout, priorityLow, slot }); return null; }
  const dir = path.join(runsDir, `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`);
  const started = Date.now();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const env = {};
    for (const k of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'TEMP', 'TMP']) if (process.env[k]) env[k] = process.env[k];
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify({ cmd, args, env, meta, started }, null, 1));
    await launchRunner(dir);
  } catch (e) {
    removeRun(dir);
    if (!launchWarned) { launchWarned = true; console.warn(`[convert] couldn’t start a separate conversion process (${e.message}); converting inside the server (a restart starts it over).`); }
    await run(cmd, args, { onStdout, priorityLow, slot });
    return null;
  }
  try {
    const done = await watchRun(dir, { cmd, args, onStdout, priorityLow, started, slot });
    claimRun(dir); // finishing it (moving the copy in, subtitles, the original) is this process's job now
    return done;
  } catch (e) { removeRun(dir); throw e; }
}

// Progress of an ffmpeg -progress stream into a lane's status slot.
function progressInto(slot, duration, started) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      const [k, v] = line.split('=');
      if (k === 'out_time_us' && duration) {
        const done = Number(v) / 1e6;
        const percent = Math.min(99.9, (done / duration) * 100);
        const elapsed = (Date.now() - started) / 1000;
        slot.percent = Math.round(percent * 10) / 10;
        slot.eta = percent > 1 ? Math.round((elapsed / percent) * (100 - percent)) : null;
      } else if (k === 'speed') {
        slot.speed = v.trim();
      }
    }
  };
}

// Picks the meaningful error line from ffmpeg's stderr (the last line is usually generic).
const ERRORISH = /error|invalid|cannot|could not|not supported|no such|denied/i;
const lastLine = (s) => {
  const lines = s.trim().split(/\r?\n/).filter((l) => l && !/^Conversion failed/i.test(l));
  return lines.reverse().find((l) => ERRORISH.test(l)) || lines[0] || '';
};
// The Error for an ffmpeg that exited non-zero. Without an error line in its output ffmpeg didn't stop over the
// file: it crashed or was killed (e.g. Windows out of memory, 12-07: every All of Us Are Dead episode "failed"
// within 3 s with its last stderr line, a metadata tag like "DURATION : 01:11:33", as the reason). Those are
// marked `transient` so the failure is retried later instead of sticking until the file changes.
const ffmpegError = (stderr, code) => {
  const line = lastLine(stderr || '');
  const transient = !ERRORISH.test(line);
  const msg = transient ? `ffmpeg stopped without an error (exit code ${code}); Lilin will try again` : line;
  return Object.assign(new Error(msg), { stderr: stderr || '', code, transient });
};

// Callers asking about the same file at once share one ffprobe run: on a busy hard drive a single
// probe can take seconds, and every page or player asking again used to start another one.
// Each caller still gets its own parsed copy.
const probing = new Map();
// How long a file's picture and sound run, in seconds (0 when unknown). Not the container's duration: an MKV's
// subtitle tracks often run on past the video (Erai-raws' Black Clover: subtitles end at 26:53, the episode at
// 23:54), and the container counts them, while the MP4 copy (subtitles as .srt beside it) doesn't. MKVs keep a
// stream's length in its DURATION tag; MP4s in the stream itself.
const tagSeconds = (s) => {
  const tags = s.tags || {};
  const k = Object.keys(tags).find((t) => /^DURATION(-|$)/i.test(t));
  const m = k && /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(String(tags[k]).trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
};
// ffprobe's field_order: tt/bb/tb/bt are interlaced; progressive and unknown aren't treated as such.
export const interlaced = (video) => /^(tt|bb|tb|bt)$/.test(String(video?.field_order || ''));
const isMedia = (s) => (s.codec_type === 'video' && !s.disposition?.attached_pic) || s.codec_type === 'audio';
// 0 when no picture or sound stream states its length (older MKV muxers write no DURATION tags).
function streamLength(info) {
  const lengths = (info?.streams || []).filter(isMedia).map((s) => Number(s.duration) || tagSeconds(s)).filter((n) => Number.isFinite(n) && n > 0);
  return lengths.length ? Math.max(...lengths) : 0;
}
export function mediaLength(info) {
  return streamLength(info) || Number(info?.format?.duration) || 0;
}
// Where a file's picture and sound really end, read around `at` seconds: the last video or audio packet
// within a minute after it (null when none is found there). For originals whose streams don't state
// their length and whose container length may be the subtitles' (Seisenshi's REBORN DVD rips).
async function mediaEndNear(file, info, at) {
  const media = new Set((info.streams || []).filter(isMedia).map((s) => String(s.index)));
  let out;
  try {
    out = await run(FFPROBE, ['-v', 'error', '-read_intervals', `${Math.max(0, at - 10).toFixed(3)}%+70`,
      '-show_entries', 'packet=stream_index,pts_time,duration_time', '-of', 'csv=p=0', file], { priorityLow: true });
  } catch { return null; }
  let end = null;
  for (const line of out.split(/\r?\n/)) {
    const [index, pts, duration] = line.split(',');
    const t = Number(pts) + (Number(duration) || 0);
    if (media.has(index) && Number.isFinite(t)) end = Math.max(end ?? 0, t);
  }
  return end;
}

async function probe(file) {
  const key = String(file);
  let pending = probing.get(key);
  if (!pending) {
    pending = run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file])
      .finally(() => probing.delete(key));
    probing.set(key, pending);
  }
  return JSON.parse(await pending);
}

// Room reserved at the start of the MP4 for its index (moov), so ffmpeg writes the index there when
// it finishes instead of rewriting the whole file afterwards: +faststart reads and writes every byte
// a second time, a quarter of a conversion's time on the media HDD. A House episode's index is about
// 15 bytes per packet; 32 plus 1 MB leaves plenty of room (the unused rest is a few MB of padding).
// A file that still outgrows it is converted again with +faststart. null when the length is unknown.
function moovReserve(info, video, audioRates) {
  const duration = Number(info.format?.duration) || Number(video.duration);
  if (!(duration > 0)) return null;
  const [n, d] = String(video.avg_frame_rate || video.r_frame_rate || '').split('/').map(Number);
  const fps = n > 0 && d > 0 ? Math.min(n / d, 240) : 60;
  const audioPackets = audioRates.reduce((sum, rate) => sum + (Number(rate) || 48000) / 1024, 0);
  return Math.ceil(duration * (fps + audioPackets) * 32 + 1024 * 1024);
}

// safeAudio: re-encode E-AC-3 instead of copying it. Some E-AC-3 tracks (notably Dolby Atmos,
// which carries a dependent substream) can't be written into MP4 by ffmpeg and make the
// muxer fail at the very end with "Error writing trailer: Invalid data found".
// faststart: index written with a second pass instead of in reserved room (see moovReserve).
// aacSurround: surround tracks that can't be copied become AAC instead of E-AC-3.
function plan(input, output, info, encoder, shift = 0, safeAudio = false, sidecars = [], forceH264 = false,
  { faststart = false, aacSurround = false, encodeVideo = false } = {}, original = null) {
  forceH264 ||= encodeVideo;
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new Error('No video stream found.');
  const audios = streams.filter((s) => s.codec_type === 'audio');
  const subs = streams.filter((s) => s.codec_type === 'subtitle' && TEXT_SUBS.has(s.codec_name));
  // A dub first in the release (Harry Potter S01: Italian, then English) goes behind the language the title was made in:
  // players that take a file's first track (AirPlay, smart TVs) start right, and can have the file itself, 4K included,
  // rather than a live 1080p stream made for its sound.
  const own = original && preferredAudio(audios, { original });
  const main = own || audios.find((a) => a.disposition?.default) || audios[0];
  if (own) audios.sort((a, b) => (b === own) - (a === own)); // its surround track right after the stereo one

  // The first audio track is always a stereo AAC version of the default track with its timing baked in:
  // start offsets are padded or trimmed, gaps filled with silence and any manual correction applied.
  // This keeps playback in sync on players that ignore MP4 edit lists or play samples back to back.
  // The original track is kept after it unless it's already stereo AAC.
  const keepMain = main && (main.codec_name !== 'aac' || (main.channels || 2) > 2);

  // If audio starts before the video, shift everything so the video starts at zero.
  const starts = streams.map((s) => Number(s.start_time)).filter(Number.isFinite);
  const videoLead = starts.length ? (Number(video.start_time) || 0) - Math.min(...starts) : 0;

  const args = ['-hide_banner', '-nostdin', '-y'];
  if (main && videoLead > SYNC_TOLERANCE) args.push('-itsoffset', (-videoLead).toFixed(3));
  // ffmpeg's VC-1 decoder is single-threaded: the GPU's decoder makes these encodes ~40 % faster
  // (measured on a GTX 1650). Not used for HEVC/H.264, where CPU decoding was as fast or faster.
  if (encoder === 'nvenc' && video.codec_name === 'vc1') args.push('-hwaccel', 'cuda');
  args.push('-i', input, '-map', `0:${video.index}`);
  if (main) args.push('-map', `0:${main.index}`);
  for (const a of audios) if (a !== main || keepMain) args.push('-map', `0:${a.index}`);

  let reencode = false;
  const tenBit = /10|12/.test(video.pix_fmt || '');
  if (video.codec_name === 'h264' && !tenBit) {
    args.push('-c:v', 'copy');
  } else if (video.codec_name === 'hevc' && !forceH264) {
    args.push('-c:v', 'copy', '-tag:v', 'hvc1'); // hvc1 tag required by Apple players
  } else {
    reencode = true;
    // Interlaced video (DVD and TV recordings in MPEG-2 or VC-1) would show combing on every movement in a browser.
    if (interlaced(video)) args.push('-vf', 'bwdif=mode=send_frame:deint=interlaced');
    args.push(...(encoder === 'nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '0']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']),
    '-pix_fmt', 'yuv420p', '-profile:v', 'high');
  }

  let out = 0;
  let surroundEac3 = false;
  if (main) {
    const move = shift ? `asetpts=PTS${shift > 0 ? '+' : '-'}${Math.abs(shift)}/TB,` : '';
    args.push('-c:a:0', 'aac', '-b:a:0', '192k', '-ac:a:0', '2',
      '-filter:a:0', `${move}aresample=async=1000:first_pts=0`,
      '-metadata:s:a:0', `language=${main.tags?.language || 'und'}`, '-metadata:s:a:0', 'title=Stereo');
    out = 1;
  }
  audios.forEach((a) => {
    if (a === main && !keepMain) return;
    const i = out++;
    if (safeAudio && a.codec_name === 'eac3') {
      // Plain Dolby Digital Plus keeps the surround channels; only the Atmos height data is lost.
      args.push(`-c:a:${i}`, 'eac3', `-b:a:${i}`, (a.channels || 2) > 2 ? '640k' : '224k');
    } else if (AUDIO_COPY.has(a.codec_name)) args.push(`-c:a:${i}`, 'copy');
    else if (!aacSurround && (a.channels || 2) > 2 && a.channels <= 6) {
      // Surround that Apple devices can't play (DTS, TrueHD, FLAC, ...) becomes E-AC-3 640k: ~14x
      // faster to encode than 5.1 AAC 384k, which held up the whole conversion, and measured closer
      // to the DTS source on every channel with the full frequency range kept. (7.1 stays AAC:
      // ffmpeg's E-AC-3 encoder stops at 5.1.)
      surroundEac3 = true;
      args.push(`-c:a:${i}`, 'eac3', `-b:a:${i}`, '640k');
    } else args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, (a.channels || 2) > 2 ? '384k' : '192k');
  });
  // Only the first audio track is marked default.
  for (let i = 0; i < out; i++) args.push(`-disposition:a:${i}`, i === 0 ? 'default' : '0');

  const outRates = [...(main ? [main.sample_rate] : []), ...audios.filter((a) => a !== main || keepMain).map((a) => a.sample_rate)];
  const reserve = faststart ? null : moovReserve(info, video, outRates);
  args.push('-avoid_negative_ts', 'disabled', ...(reserve ? ['-moov_size', String(reserve)] : ['-movflags', '+faststart']),
    '-progress', 'pipe:1', '-nostats', '-f', 'mp4', output);
  for (const sc of sidecars) args.push('-map', `0:${sc.index}`, '-c:s', 'srt', '-f', 'srt', sc.tmp);
  return { args, reencode, surroundEac3, duration: mediaLength(info) || Number(video.duration) || null };
}

async function convert(job, slot) {
  const { file } = job;
  const name = path.basename(file);
  const output = job.h264 ? h264Path(file) : job.fix ? fixPath(file) : twinPath(file);
  if (!output) throw new Error('No place to save the fixed copy.');
  // Mostly holes (hollow.js): ffmpeg can make a full-length copy of it with hardly any picture, and the length check passes.
  if (isHollow(fs.statSync(file, { throwIfNoEntry: false }))) throw new Error('most of the video is missing from the file (its download never finished)');
  if (job.fix) fs.mkdirSync(path.dirname(output), { recursive: true });
  const localTmp = job.fix
    ? output.replace(/\.mp4$/, `${TMP_TAG}.mp4`)
    : path.join(path.dirname(file), `${path.basename(file, path.extname(file))}${TMP_TAG}.mp4`);
  let tmp = localTmp;
  if (scratchDir && !job.fix) {
    try {
      const need = Math.ceil(fs.statSync(file).size * 1.1) + 256 * 1024 ** 2;
      if ((await scratchRoomFn()) >= need) {
        fs.mkdirSync(scratchDir, { recursive: true });
        const id = crypto.createHash('sha1').update(path.resolve(file).toLowerCase()).digest('hex').slice(0, 10);
        tmp = path.join(scratchDir, `${path.basename(file, path.extname(file))}-${id}${TMP_TAG}.mp4`);
        scratchJobs.set(tmp, need);
      }
    } catch { tmp = localTmp; }
  }
  const releaseScratch = () => { scratchJobs.delete(tmp); };
  try {
    fs.rmSync(tmp, { force: true });
  } catch (e) {
    // Still open: an ffmpeg left running by a previous server process. Try again on a later scan.
    if (/EBUSY|EPERM|EACCES/.test(e.code || '')) { e.retryLater = true; e.message = 'an earlier conversion is still finishing'; }
    releaseScratch();
    throw e;
  }

  let info;
  try { info = await probe(file); } catch (e) { releaseScratch(); throw e; }
  const key = failureKey(file);
  const shift = syncShift[key] || 0;
  let safeAudio = false;
  const sidecars = plannedSidecars(file, (info.streams || []).filter((st) => st.codec_type === 'subtitle' && TEXT_SUBS.has(st.codec_name)));
  const dropSidecarTemps = () => sidecars.forEach((sc) => fs.rmSync(sc.tmp, { force: true }));
  const fallbacks = { faststart: false, aacSurround: false, encodeVideo: false };
  // Only for the copy that takes the original's place; browser copies keep the order of the file they are made from.
  const original = job.fix || job.h264 ? null : await Promise.resolve(originalLanguageFn?.(file)).catch(() => null);
  let lastPlan = null, runDir = null;
  const attempt = async (encoder) => {
    const p = lastPlan = plan(file, tmp, info, encoder, shift, safeAudio, sidecars, Boolean(job.h264), fallbacks, original);
    const started = Date.now();
    Object.assign(slot, { name, mode: p.reencode ? 'Re-encoding' : job.fix ? 'Making a browser copy' : 'Repackaging', purpose: job.h264 ? 'browser-h264' : job.fix ? 'browser-audio' : 'apple', percent: 0, speed: null, eta: null });
    const meta = {
      job: { file, fix: Boolean(job.fix), h264: Boolean(job.h264), redo: Boolean(job.redo), force: Boolean(job.force), deleteOriginal: Boolean(job.deleteOriginal), prepare: Boolean(job.prepare) },
      lane: slot.lane, output, tmp, localTmp, sidecars, shift, duration: p.duration, scratchNeed: scratchJobs.get(tmp) || 0,
      slot: { mode: slot.mode, purpose: slot.purpose },
    };
    runDir = await runDetached(FFMPEG, p.args, { priorityLow: true, onStdout: progressInto(slot, p.duration, started), meta, slot });
    return p;
  };

  let encoder = nvencBroken ? 'x264' : 'nvenc';
  const needsEncode = plan(file, tmp, info, encoder, 0, false, [], Boolean(job.h264)).reencode;
  try {
    // Each fallback is tried at most once, so this always ends.
    for (;;) {
      try {
        await attempt(encoder);
        // A stream copy can end without an error and still leave a file nothing can open: the source's HEVC headers are
        // broken (an EMBER Horimiya BD pack, ebi 2026-12-16; even an MKV-to-MKV copy fails). Encode the picture instead.
        if (!lastPlan.reencode && !fallbacks.encodeVideo && fs.existsSync(tmp)) {
          const unreadable = await probe(tmp).then(() => null, (err) => (/invalid data/i.test(err.message) ? err : null));
          if (unreadable && await mendHeader(file, tmp, info)) console.log(`[convert] ${name}: its video header was damaged; put right in the copy, no encoding needed`);
          else if (unreadable) {
            console.warn(`[convert] ${name}: the repackaged copy couldn't be read (${unreadable.message}); encoding the video instead.`);
            keepUnreadableSample(file);
            fallbacks.encodeVideo = true;
            fs.rmSync(tmp, { force: true });
            dropSidecarTemps();
            continue;
          }
        }
        break;
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        dropSidecarTemps();
        if (job.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
        if (e.runnerLost) { e.retryLater = true; throw e; } // killed from outside (restart script, PC shutdown): not a failure of the file
        if (!fallbacks.faststart && /reserved_moov_size is too small/i.test(e.stderr || '')) {
          // Checked first: it also ends in "Error writing trailer", which isn't an audio or GPU problem.
          console.warn(`[convert] ${name}: the reserved MP4 index room was too small; converting again with +faststart.`);
          fallbacks.faststart = true;
        } else if (encoder === 'nvenc' && (needsEncode || fallbacks.encodeVideo)) {
          // NVENC unavailable: fall back to x264 for this and all later jobs.
          console.warn(`[convert] GPU encoding failed (${e.message}); using the CPU instead.`);
          nvencBroken = true;
          encoder = 'x264';
          status.encoder = 'x264';
        } else if (!safeAudio && /trailer|invalid data/i.test(e.message)
          && (info.streams || []).some((st) => st.codec_type === 'audio' && st.codec_name === 'eac3')) {
          console.warn(`[convert] ${name}: E-AC-3 audio couldn't be copied (${e.message}); re-encoding it instead.`);
          safeAudio = true;
        } else if (!fallbacks.aacSurround && lastPlan?.surroundEac3) {
          console.warn(`[convert] ${name}: E-AC-3 surround encoding failed (${e.message}); using AAC instead.`);
          fallbacks.aacSurround = true;
        } else {
          throw e;
        }
      }
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    releaseScratch();
    dropSidecarTemps();
    throw e;
  }
  try {
    await finishConvert({ job, slot, file, output, tmp, localTmp, sidecars, shift, releaseScratch });
  } finally { if (runDir) removeRun(runDir); }
}

// After ffmpeg succeeded: subtitles beside the video, the copy moved into place (from the scratch drive
// when it was made there), caches and records updated, and the original retired when asked.
async function finishConvert({ job, slot, file, output, tmp, localTmp, sidecars, shift, releaseScratch, started = 0 }) {
  // ffmpeg ends without an error on a source that breaks off partway (a download with pieces missing):
  // such a copy would replace the whole video in the library, so it isn't kept.
  const made = [tmp, localTmp].find((f) => fs.existsSync(f));
  if (made) {
    let short = null;
    try {
      const copyLength = mediaLength(await probe(made));
      const length = await originalLength(file, await probe(file), copyLength);
      if (lengthsDiffer(length, copyLength)) short = `the copy came out ${Math.round(copyLength)} s long, the original is ${Math.round(length)} s`;
    } catch (e) { short = `the copy couldn't be read (${e.message})`; }
    if (short) {
      for (const f of new Set([tmp, localTmp, ...sidecars.map((sc) => sc.tmp)])) fs.rmSync(f, { force: true });
      releaseScratch();
      throw new Error(short);
    }
  }
  settleFlaggedForced(sidecars, srtLines);
  for (const sc of sidecars) {
    if (sc.dropped) { fs.rmSync(sc.tmp, { force: true }); continue; }
    try {
      const taken = fs.existsSync(sc.target);
      if ((taken && !replaceableHook?.(sc.target)) || !fs.statSync(sc.tmp).size) fs.rmSync(sc.tmp, { force: true });
      else {
        if (taken) { retireHook?.(sc.target); console.log(`[convert] ${path.basename(sc.target)}: replaced by the video's own track`); }
        fs.renameSync(sc.tmp, sc.target);
        onSidecarHook?.(sc.target);
      }
    } catch { fs.rmSync(sc.tmp, { force: true }); }
  }
  // A restart in the middle of an earlier finish (picked up from a run folder): the copy may already be in place.
  const alreadyDone = started && !fs.existsSync(tmp) && !fs.existsSync(localTmp) && (() => {
    try { return fs.statSync(output).mtimeMs >= started; } catch { return false; }
  })();
  if (!alreadyDone) {
    try {
      if (tmp !== localTmp) {
        if (fs.existsSync(tmp)) {
          // Made on the scratch drive: one sequential copy next to the original, then the usual rename.
          try {
            await fs.promises.copyFile(tmp, localTmp);
          } finally { fs.rmSync(tmp, { force: true }); releaseScratch(); }
        } else releaseScratch(); // copied before a restart; only the rename was left
        tmp = localTmp;
      }
      fs.renameSync(tmp, output); // overwrites the previous copy on redo
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      // Previous copy is in use; retry on the next scan instead of recording a failure.
      if ((job.redo || job.force || started) && /EBUSY|EPERM|EACCES|ENOENT/.test(e.code || '')) { e.retryLater = true; }
      throw e;
    }
  }
  const key = failureKey(file);
  audioCache.clear();
  videoCache.clear();
  delete failures[key]; // an earlier failure no longer applies
  if (shift) syncApplied[key] = shift; else delete syncApplied[key]; // no correction is the default: nothing to remember
  saveFailures();
  if (job.deleteOriginal && !job.fix) await retireOriginal(file, slot);
}

// A run left by an earlier server process (see runDetached): finish it, or start the job over if it failed.
async function adoptRun(job, slot, { dir, spec }) {
  const m = spec.meta;
  const releaseScratch = () => { scratchJobs.delete(m.tmp); };
  const dropTemps = () => {
    fs.rmSync(m.tmp, { force: true });
    m.sidecars.forEach((sc) => fs.rmSync(sc.tmp, { force: true }));
    releaseScratch();
  };
  try {
    try {
      await watchRun(dir, { cmd: spec.cmd, args: spec.args, priorityLow: true, started: spec.started, slot,
        onStdout: progressInto(slot, m.duration, spec.started) });
    } catch (e) {
      try { dropTemps(); } catch { /* still open; cleanTemps later */ }
      if (job.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
      // Its fallbacks (CPU instead of GPU, other audio) live in convert(): start the job again from the queue.
      if (fs.existsSync(job.file)) queue.unshift({ ...m.job, force: true });
      throw Object.assign(new Error(`picked-up conversion ended (${e.message}); starting it again`), { retryLater: true });
    }
    claimRun(dir);
    await finishConvert({ job, slot, file: job.file, output: m.output, tmp: m.tmp, localTmp: m.localTmp, sidecars: m.sidecars,
      shift: m.shift || 0, releaseScratch, started: spec.started });
  } finally { removeRun(dir); }
}

// A run whose ffmpeg has ended is finished (copy moved in, subtitles saved, original deleted) by the process that
// saw it end, named in owner.json. During a live update the old worker keeps finishing what it began while the new
// one starts: the new one must not adopt that run too. nona 12-15: both copied the subtitles of an 88 GB remux
// into the same temp file at once, and with qBittorrent on the same drive Resident Evil couldn't start (35 s, gave up).
const OWNER_FILE = 'owner.json';
function claimRun(dir) {
  try { fs.writeFileSync(path.join(dir, OWNER_FILE), JSON.stringify({ pid: process.pid })); } catch { /* run folder gone */ }
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function runOwnedElsewhere(dir, self = process.pid) {
  const pid = Number(readJson(path.join(dir, OWNER_FILE))?.pid);
  return pid > 0 && pid !== self && pidAlive(pid);
}
const laterRuns = new Map(); // run folder -> lane, held while another process finishes it
let laterTimer = null;
function adoptLater(dir, lane, job) {
  // Hold its lane, so this process doesn't start another conversion on the same drive meanwhile (and the leftover
  // sweep leaves its temp files alone).
  active.set(lane, { job, slot: { lane, name: path.basename(job.file), mode: 'Finishing', purpose: null, percent: 0 } });
  laterRuns.set(dir, lane);
  if (laterTimer) return;
  laterTimer = setInterval(() => {
    for (const [d, l] of laterRuns) {
      if (fs.existsSync(d) && runOwnedElsewhere(d)) continue;
      laterRuns.delete(d);
      active.delete(l);
      if (fs.existsSync(d)) adoptRun_(path.basename(d)); // its owner stopped before it was done: finish it here
    }
    if (!laterRuns.size) { clearInterval(laterTimer); laterTimer = null; }
    drain();
  }, 15_000);
  laterTimer.unref?.();
}

// At startup: take over conversions still running in their own process (or finished while no server ran).
function adoptRuns() {
  let names = [];
  try { names = fs.readdirSync(runsDir); } catch { return; }
  for (const name of names) adoptRun_(name);
}
function adoptRun_(name) {
  {
    const dir = path.join(runsDir, name);
    const spec = readJson(path.join(dir, 'spec.json'));
    const st = readJson(path.join(dir, 'status.json'));
    const exited = fs.existsSync(path.join(dir, 'exit.json'));
    let beat = 0;
    try { beat = fs.statSync(path.join(dir, st ? 'status.json' : 'spec.json')).mtimeMs; } catch { /* gone */ }
    const alive = Date.now() - beat < HEARTBEAT_STALE_MS;
    const m = spec?.meta;
    if (!m?.job?.file || !m.lane || !LANES.includes(m.lane) || (!exited && !alive) || active.has(m.lane) || !fs.existsSync(m.job.file)) {
      if (alive && !exited && st?.pid) { try { process.kill(st.pid); } catch { /* gone */ } }
      if (m?.tmp) { try { fs.rmSync(m.tmp, { force: true }); m.sidecars?.forEach((sc) => fs.rmSync(sc.tmp, { force: true })); } catch { /* cleanTemps later */ } }
      removeRun(dir);
      return;
    }
    const job = { ...m.job, lane: m.lane };
    if (exited && runOwnedElsewhere(dir)) { adoptLater(dir, m.lane, job); return; }
    if (!exited && st?.ffmpegPid) pauseProcess(st.ffmpegPid, false); // a server that stopped while holding it back left it frozen
    if (m.tmp !== m.localTmp && m.scratchNeed) scratchJobs.set(m.tmp, m.scratchNeed);
    console.log(`[convert] picked up ${path.basename(job.file)}${exited ? ' (finished while Lilin was restarting)' : ' (still converting from before the restart)'}`);
    runJob(m.lane, job, { dir, spec });
  }
}

// ---------- deleting originals ----------
// With CONVERT_DELETE_ORIGINAL=on, a library original (never one qBittorrent still lists) is deleted
// once its MP4 copy is complete, also when the copy was made earlier while the download was still in
// qBittorrent. Picture and audio are already in the MP4, but image subtitles (PGS from Blu-rays, VobSub
// from DVDs) can't go in MP4, and forced or untagged text tracks get no .srt. So every subtitle track,
// plus the fonts styled ASS subtitles use, is first copied unchanged into "<name>.subtitles.mks" beside
// it (mpv, VLC and Plex load it as an external subtitle file). The original is kept if anything fails.
// A copy within 2 s (or 0.5 %) of its original is complete.
const lengthsDiffer = (original, copy) => original > 0 && Math.abs(copy - original) > Math.max(2, original * 0.005);
// The original's length to hold its MP4 copy against (info: its ffprobe). When its streams don't state their
// length and the container's may be the subtitles', where its picture and sound actually end is read.
export async function originalLength(file, info, copyLength) {
  const length = mediaLength(info);
  if (!lengthsDiffer(length, copyLength) || streamLength(info) || !(copyLength > 0)
    || !(info.streams || []).some((st) => st.codec_type === 'subtitle')) return length;
  const end = await mediaEndNear(file, info, copyLength);
  return end != null && !lengthsDiffer(end, copyLength) ? end : length;
}
export const subtitleArchivePath = (file) => path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.subtitles.mks`);
const retireSkipped = new Map(); // file key -> reason; checked again only after a restart or a change to the file

async function retireOriginal(file, slot = {}) {
  const name = path.basename(file);
  const keep = (reason) => {
    retireSkipped.set(failureKey(file), reason);
    console.warn(`[convert] keeping ${name}: ${reason}`);
    return false;
  };
  let info, copy;
  // The MP4 is made, the original was deleted, then its season pack was downloaded again for another episode: that puts
  // an empty file of the full size back in its place (hollow.js). Nothing in it to keep, and it was read again on every
  // scan (Rick and Morty S07E03, Malcolm in the Middle S02E01).
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (st && isHollow(st)) {
    const good = await probe(twinPath(file)).catch(() => null);
    const twin = fs.statSync(twinPath(file), { throwIfNoEntry: false });
    if (good && mediaLength(good) > 0 && (good.streams || []).some((x) => x.codec_type === 'video' && !x.disposition?.attached_pic) && twin && !isHollow(twin)) {
      console.log(`[convert] removing ${name}: an empty leftover, its MP4 copy is whole`);
      removeOriginal(file);
      return true;
    }
    return keep('most of it is missing, and so is a whole MP4 copy');
  }
  try { [info, copy] = await Promise.all([probe(file), probe(twinPath(file))]); }
  catch (e) { return keep(`it or its MP4 copy couldn't be read (${e.message})`); }
  const hasVideo = (i) => (i.streams || []).some((st) => st.codec_type === 'video' && !st.disposition?.attached_pic);
  if (hasVideo(info) && !hasVideo(copy)) return keep('the MP4 copy has no video');
  const copyLength = mediaLength(copy);
  const length = await originalLength(file, info, copyLength);
  if (lengthsDiffer(length, copyLength)) return keep(`the MP4 copy is ${Math.round(copyLength)} s long, the original ${Math.round(length)} s`);
  const subs = (info.streams || []).filter((st) => st.codec_type === 'subtitle');
  const archive = subtitleArchivePath(file);
  if (subs.length && !fs.existsSync(archive)) {
    const tmp = archive.replace(/\.mks$/, `${TMP_TAG}.mks`);
    Object.assign(slot, { name, mode: 'Saving subtitles', purpose: 'subtitles', percent: 0, speed: null, eta: null });
    const save = async (fonts) => {
      fs.rmSync(tmp, { force: true });
      await run(FFMPEG, ['-v', 'error', '-y', '-i', file, '-map', '0:s', ...(fonts ? ['-map', '0:t?'] : []),
        '-c', 'copy', '-f', 'matroska', tmp], { priorityLow: true });
      const saved = (await probe(tmp)).streams?.filter((st) => st.codec_type === 'subtitle').length || 0;
      if (saved !== subs.length) throw new Error(`only ${saved} of ${subs.length} subtitle tracks were copied`);
    };
    try {
      try { await save(true); }
      catch { await save(false); } // an attachment ffmpeg can't copy; the subtitles matter, the fonts less
      fs.renameSync(tmp, archive);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      return keep(`its subtitles couldn't be saved (${e.message})`);
    }
  }
  removeOriginal(file);
  return true;
}

// Deletes an original after its MP4 copy is made. Windows refuses while something has the file open
// (playback, antivirus, Explorer previews), so a locked file is retried on later scans instead of
// counting as a failed conversion.
let pendingDeletes = [];
// Linux deletes a file someone is still reading without complaint, and the next read of it fails: a Play now stream
// whose download finished mid-watch, a live stream or a direct play of the original. wimbygrimby 12-13 (Tanya Kach,
// Chrome away): the MKV went at 17:52 while Play now still read it; the stream ran dry 7 min later and froze 120 s.
// So an original being watched waits in pendingDeletes (retried every scan) until nobody has read it for a while.
const SERVED_RECENTLY_MS = 5 * 60_000;
const servedAt = new Map(); // file -> when it was last served straight to a player
let inUseHook = null;
export function originalInUse(file, now = Date.now()) {
  const at = servedAt.get(file);
  if (at && now - at < SERVED_RECENTLY_MS) return true;
  if (at) servedAt.delete(file);
  try { return Boolean(inUseHook?.(file)); } catch { return false; }
}
function removeOriginal(file) {
  if (originalInUse(file)) {
    if (!pendingDeletes.includes(file)) {
      pendingDeletes.push(file);
      console.log(`[convert] ${path.basename(file)} is being watched; it will be deleted once nobody is.`);
      saveFailures();
    }
    return;
  }
  try {
    fs.rmSync(file, { force: true });
    pendingDeletes = pendingDeletes.filter((f) => f !== file);
  } catch (e) {
    if (!/EBUSY|EPERM|EACCES/.test(e.code || '')) { console.warn(`[convert] couldn’t delete ${path.basename(file)}: ${e.message}`); return; }
    if (!pendingDeletes.includes(file)) {
      pendingDeletes.push(file);
      console.warn(`[convert] ${path.basename(file)} is in use; it will be deleted once it's free.`);
    }
  }
  saveFailures();
}
// Temporary files left by a conversion that was interrupted (server restarted, PC turned off).
function cleanTemps(candidates) {
  const dirs = new Set(candidates.map((c) => path.dirname(c.file)));
  if (fixDir) dirs.add(fixDir);
  if (scratchDir) dirs.add(scratchDir);
  for (const dir of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const e of entries) {
      if (!isTempFile(e)) continue;
      const full = path.join(dir, e);
      if (scratchJobs.has(full)) continue;
      const running = activeJobs().some(({ file }) => { // conversions running now
        const stem = path.join(path.dirname(file), path.basename(file, path.extname(file)));
        return full.startsWith(`${stem}.`)
          || [fixPath(file), h264Path(file)].some((o) => o && full === o.replace(/\.mp4$/, `${TMP_TAG}.mp4`));
      });
      if (running) continue;
      try {
        if (Date.now() - fs.statSync(full).mtimeMs < 10 * 60 * 1000) continue; // possibly being written right now
        fs.rmSync(full, { force: true });
        console.log(`[convert] removed leftover ${e}`);
      } catch { /* still open; next time */ }
    }
  }
}

function retryDeletes() {
  for (const file of [...pendingDeletes]) {
    if (!fs.existsSync(file) || !fs.existsSync(twinPath(file))) pendingDeletes = pendingDeletes.filter((f) => f !== file);
    else if (!isActive(file)) removeOriginal(file);
  }
}

// A copy nothing can open because the source's HEVC header is damaged: the header built again (hevc-header.js). True when
// the copy opens and its first seconds play without a complaint; otherwise the picture is encoded as before.
async function mendHeader(file, copy, info) {
  const video = (info.streams || []).find((st) => st.codec_type === 'video' && !st.disposition?.attached_pic);
  if (video?.codec_name !== 'hevc') return false;
  try {
    const header = await run(FFPROBE, ['-v', 'quiet', '-show_streams', '-show_data', '-select_streams', String(video.index), '-of', 'json', file])
      .then((out) => Buffer.from((JSON.parse(out).streams?.[0]?.extradata || '').split('\n').map((l) => l.slice(10, 50).replace(/\s/g, '')).join(''), 'hex')).catch(() => null);
    const depth = Number(/p(10|12)/.exec(video.pix_fmt || '')?.[1]) || 8;
    const chroma = /^yuv444/.test(video.pix_fmt || '') ? 3 : /^yuv422/.test(video.pix_fmt || '') ? 2 : 1;
    if (!repairHeader(copy, { header, depth, chroma })) return false;
    await probe(copy);
    await run(FFMPEG, ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-t', '5', '-i', copy, '-map', '0:v:0', '-f', 'null', '-']);
    return true;
  } catch (e) { console.warn(`[convert] ${path.basename(file)}: its header couldn't be put right (${e.message.split('\n')[0].slice(0, 160)})`); return false; }
}

// Encoding costs 15 minutes and some sharpness where a copy takes one, and nobody has seen yet what is wrong with those
// headers: the originals are gone by the time anyone looks. The first megabytes of the last three are kept beside the
// converter's scratch folder ("unreadable") to find out.
const SAMPLE_BYTES = 16 * 1024 ** 2;
function keepUnreadableSample(file) {
  if (!scratchDir) return;
  try {
    const dir = path.join(path.dirname(scratchDir), 'unreadable');
    fs.mkdirSync(dir, { recursive: true });
    const buf = Buffer.alloc(Math.min(SAMPLE_BYTES, fs.statSync(file).size));
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    fs.writeFileSync(path.join(dir, path.basename(file)), buf);
    const kept = fs.readdirSync(dir).map((n) => ({ n, at: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.at - a.at);
    for (const { n } of kept.slice(3)) fs.rmSync(path.join(dir, n), { force: true });
  } catch (e) { console.warn(`[convert] no sample kept of ${path.basename(file)}: ${e.message}`); }
}

const failureKey = (file) => {
  try { const s = fs.statSync(file); return `${file}|${s.size}|${Math.floor(s.mtimeMs)}`; } catch { return file; }
};

// Written beside the file and renamed over it: a server killed mid-write (power cut, out of memory) used to
// leave half a file, which reads as "nothing saved": every recorded failure retried, every copy's audio checked
// again and people's manual audio corrections gone.
function saveFailures() {
  if (!stateFile) return;
  try { writeStateFile(stateFile, JSON.stringify({ failures, audioChecked, syncShift, syncApplied, pendingDeletes, copyUsed, copyEvicted }, null, 2)); } catch { /* best effort */ }
}

// Removes cached copies whose source file no longer exists or has changed.
function cleanFixDir(keep) {
  let entries = [];
  try { entries = fs.readdirSync(fixDir); } catch { return; }
  for (const e of entries) {
    if (keep.has(e)) continue;
    const full = path.join(fixDir, e);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs < 60 * 60 * 1000) continue; // skip recent files
      fs.rmSync(full, { force: true });
    } catch { /* gone already */ }
  }
}
// Records that a cached copy was streamed, so making room deletes copies nobody watches first.
// Saved at most every ten minutes per copy (a film streams as hundreds of range requests).
export function noteServed(file) {
  if (file) servedAt.set(file, Date.now());
  if (!fixDir || !file || !samePathCI(path.dirname(file), fixDir)) return;
  const name = path.basename(file);
  const now = Date.now();
  if (now - (copyUsed[name] || 0) < 10 * 60 * 1000) return;
  copyUsed[name] = now;
  saveFailures();
}

function cachedCopies() {
  let names = [];
  try { names = fs.readdirSync(fixDir); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (!name.endsWith('.mp4') || isTempFile(name)) continue;
    try {
      const st = fs.statSync(path.join(fixDir, name));
      if (st.isFile()) out.push({ name, size: st.size, used: Math.max(copyUsed[name] || 0, st.mtimeMs) });
    } catch { /* deleted meanwhile */ }
  }
  return out;
}

// Rough size of a job's output: an H.264 re-encode of HEVC can be about twice the source.
function outputEstimate(job) {
  try { return fs.statSync(job.file).size * (job.h264 ? 2 : 1.1); } catch { return 0; }
}

// Deletes the least recently watched cached copies until `job`'s output fits (job null: until the folder
// is under its cap; background browser copies only check, see mayEvict). Throws { lowSpace } when it still doesn't fit; the job is tried again on a later scan.
async function makeRoom(job) {
  if (!fixDir) return;
  const output = job && (job.h264 ? h264Path(job.file) : job.fix ? fixPath(job.file) : twinPath(job.file));
  const outDir = output ? path.dirname(output) : fixDir;
  if (job?.fix) fs.mkdirSync(outDir, { recursive: true });
  const busy = new Set(activeJobs().flatMap((j) => [fixPath(j.file), h264Path(j.file)]).filter(Boolean).map((f) => path.basename(f)));
  // Background browser copies never push others out: the next scan would queue the evicted ones again.
  // They still have to COUNT toward the cap, though. Otherwise a background H.264 job can pretend the
  // cache is empty, push it over the limit, and make the next scan delete a different copy that then
  // gets queued for re-encoding. Busy copies also count, but cannot be removed.
  const mayEvict = !job || !job.fix || job.force || job.prepare;
  const copies = cachedCopies().map((c) => ({ ...c, evictable: mayEvict && !busy.has(c.name) }));
  const free = job ? await freeBytes(outDir) : null;
  const { names, fits, overCap } = pickEvictions(copies, {
    need: job ? outputEstimate(job) : 0,
    inFolder: Boolean(job?.fix),
    maxBytes: COPIES_MAX_BYTES,
    free,
    minFree: MIN_FREE_BYTES,
    sameDrive: !job || job.fix || sameDrive(fixDir, outDir),
    keepSince: Date.now() - RECENT_USE_MS,
    // Someone pressed Play and is staring at "Waiting to start": the cap is for the cache, not for them.
    // Without this, a batch of freshly prepared next-episode copies (protected for RECENT_USE_MS) kept a
    // 17 GB film waiting for hours.
    softCap: Boolean(job?.force && !job.prepare),
  });
  for (const name of names) {
    try {
      fs.rmSync(path.join(fixDir, name), { force: true });
      delete copyUsed[name];
      copyEvicted[name] = Date.now();
      console.log(`[convert] removed browser copy ${name} to make room`);
    } catch { /* in use; next time */ }
  }
  if (names.length) { videoCache.clear(); audioCache.clear(); saveFailures(); }
  if (job && fits && overCap) console.log(`[convert] going over BROWSER_COPIES_MAX_GB=${COPIES_MAX_BYTES / GB} for ${path.basename(job.file)}: someone is waiting for it`);
  if (!job || fits) { if (job) status.lowSpace = null; return; }
  const why = free != null && free - outputEstimate(job) < MIN_FREE_BYTES
    ? `${outDir} is nearly full (${(free / GB).toFixed(1)} GB free, MIN_FREE_GB=${MIN_FREE_BYTES / GB})`
    : `browser copies are at their cap (BROWSER_COPIES_MAX_GB=${COPIES_MAX_BYTES / GB})`;
  if (status.lowSpace !== why) console.warn(`[convert] waiting for disk space: ${why}`);
  status.lowSpace = why;
  throw Object.assign(new Error(`Not enough disk space: ${why}.`), { lowSpace: true });
}

// True if the default audio track isn't browser-compatible or doesn't start with the video,
// or the video itself won't play in Safari (see videoBrowserSafe). Cached per file version.
async function audioNeedsFix(file) {
  const key = CHECK_VERSION + failureKey(file);
  if (audioChecked[key]) return false;
  let audio;
  let video;
  try { [audio, video] = await Promise.all([probeAudio(file), probeVideo(file)]); } catch { return false; }
  const audioOk = !audio?.length || (BROWSER_AUDIO.has(audio[0].codec) && isAligned(audio));
  if (audioOk && videoBrowserSafe(video)) {
    audioChecked[key] = true;
    saveFailures();
    return false;
  }
  return true;
}

// The H.264 browser-copy job for a streamed MP4 (a converted copy or a downloaded MP4) if it's HEVC,
// was added recently (`added` is the library file the user downloaded) and has no H.264 copy yet.
// Firefox can't play HEVC, so without this its first Play starts a long re-encode.
async function browserH264Job(target, added) {
  if (!(BROWSER_H264_DAYS > 0) || !canFix(target)) return null;
  if (hasJob(target, 'h264') || failedFor(failureKey(target))) return null;
  const copy = h264Path(target);
  if (!copy || fs.existsSync(copy) || copyEvicted[path.basename(copy)]) return null;
  try {
    const st = fs.statSync(added);
    if (Date.now() - Math.max(st.birthtimeMs || 0, st.mtimeMs) > BROWSER_H264_DAYS * 864e5) return null;
  } catch { return null; }
  const v = await probeVideo(target).catch(() => null);
  if (v?.codec !== 'hevc') return null;
  return { file: target, fix: true, h264: true };
}

// Before H.264 copies had their own file they replaced the audio-fixed copy, so browsers that play
// HEVC got the re-encode too. Such a copy moves to its own place; the audio fix is made again.
async function moveOldH264Copy(file) {
  const fixed = fixPath(file);
  const copy = h264Path(file);
  if (!fixed || !copy || isActive(file) || fs.existsSync(copy) || !fs.existsSync(fixed)) return;
  const [src, old] = await Promise.all([probeVideo(file).catch(() => null), probeVideo(fixed).catch(() => null)]);
  if (src?.codec !== 'hevc' || old?.codec !== 'h264') return;
  try { fs.renameSync(fixed, copy); videoCache.clear(); audioCache.clear(); console.log(`[convert] ${path.basename(file)}: H.264 browser copy moved to its own file.`); }
  catch { /* in use; next scan */ }
}

// Which lane a job runs in: video re-encodes go to 'encode', everything else to 'copy'.
async function laneOf(job) {
  if (job.retire) return 'copy';
  if (job.h264) return 'encode';
  const v = await probeVideo(job.file).catch(() => null);
  return !v || (v.codec === 'h264' && !v.tenBit) || v.codec === 'hevc' ? 'copy' : 'encode';
}

// Files a job reads and writes (or deletes); two jobs may run together unless one writes what the other uses.
function touches(job) {
  if (job.retire) return { reads: [job.file, twinPath(job.file)], writes: [job.file, subtitleArchivePath(job.file)] };
  if (job.h264) return { reads: [job.file], writes: [h264Path(job.file)] };
  if (job.fix) return { reads: [job.file], writes: [fixPath(job.file)] };
  return { reads: [job.file], writes: [twinPath(job.file), ...(job.deleteOriginal ? [job.file, subtitleArchivePath(job.file)] : [])] };
}
const samePathCI = (a, b) => Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
function clashes(job) {
  const mine = touches(job);
  return activeJobs().some((other) => {
    const theirs = touches(other);
    const hit = (writes, used) => writes.some((w) => used.some((u) => samePathCI(w, u)));
    return hit(mine.writes, [...theirs.reads, ...theirs.writes]) || hit(theirs.writes, mine.reads);
  });
}

// True when a queued job no longer needs doing.
function stale(job) {
  if (!fs.existsSync(job.file)) return true;
  if (job.retire) return !fs.existsSync(twinPath(job.file));
  if (job.force) return false;
  if (job.h264) return fs.existsSync(h264Path(job.file) || '');
  if (job.fix) return fs.existsSync(fixPath(job.file) || '');
  return !job.redo && fs.existsSync(twinPath(job.file));
}

// ---------- holding back while someone's video starts ----------
// A first-time watch (cold start) wants the GPU encoder (live phone/bridge streams) and the media drive
// to itself. While one is starting, background conversions (scans, next-episode copies, fixes) are frozen
// and new ones wait; a conversion someone is waiting on (force) keeps going. Frozen ffmpegs keep their
// progress and carry on when the start has settled (cold-start.js holds for at most COLD_MAX).
const slotPid = new WeakMap(); // lane status slot -> its ffmpeg's pid
const pausedPids = new Set();
let holding = false;
function notePid(slot, pid) { if (slot && pid) { slotPid.set(slot, pid); syncPauses(); } }
function syncPauses() {
  const want = new Set();
  for (const { job, slot } of active.values()) {
    const pid = slotPid.get(slot);
    const hold = holding && !job.force && Boolean(pid);
    if (hold) want.add(pid);
    if (hold) slot.paused = true; else delete slot.paused;
  }
  for (const pid of want) if (!pausedPids.has(pid)) { pauseProcess(pid, true); pausedPids.add(pid); }
  for (const pid of [...pausedPids]) if (!want.has(pid)) { pauseProcess(pid, false); pausedPids.delete(pid); }
}
export function holdBackground(on) {
  if (holding === Boolean(on)) return;
  holding = Boolean(on);
  const had = pausedPids.size;
  syncPauses();
  if (holding && pausedPids.size) console.log(`[convert] paused ${pausedPids.size} background conversion(s) while a video starts`);
  if (!holding && had) console.log('[convert] background conversions carry on');
  if (!holding) drain();
}

// Starts the next job for every idle lane (queue order, skipping jobs that would clash with a running one).
let scheduling = false, scheduleAgain = false;
async function drain() {
  if (isPaused()) return; // a worker stepping back for a live update starts nothing new; the new one does
  if (scheduling) { scheduleAgain = true; return; }
  scheduling = true;
  try {
    do {
      scheduleAgain = false;
      for (const job of [...queue]) if (!job.lane) job.lane = await laneOf(job);
      for (const lane of LANES) {
        if (active.has(lane)) continue;
        for (let i = 0; i < queue.length; i++) {
          const job = queue[i];
          if (stale(job)) { queue.splice(i--, 1); continue; }
          if (job.lane !== lane || clashes(job) || (holding && !job.force)) continue;
          queue.splice(i, 1);
          runJob(lane, job);
          break;
        }
      }
    } while (scheduleAgain);
  } finally { scheduling = false; }
}

// A fresh MP4 copy that still fails audioNeedsFix would be queued for a redo on every scan, and the redo
// makes the same file again (House S06E01 was re-encoded 12 times). Once made, it's accepted as it is.
async function settleCopyCheck(original) {
  const copy = twinPath(original);
  if (!fs.existsSync(copy) || !(await audioNeedsFix(copy))) return;
  audioChecked[CHECK_VERSION + failureKey(copy)] = true;
  saveFailures();
  console.warn(`[convert] ${path.basename(copy)} still fails the browser check right after converting; keeping it instead of redoing it.`);
}

async function runJob(lane, job, adopted = null) {
  const slot = { lane, name: path.basename(job.file), mode: 'Starting', purpose: null, percent: 0, speed: null, eta: null, ...(adopted?.spec.meta.slot || {}) };
  active.set(lane, { job, slot });
  status.active.push(slot);
  try {
    if (job.retire) {
      try { await retireOriginal(job.file, slot); }
      catch (e) { console.warn(`[convert] couldn’t delete ${path.basename(job.file)}: ${e.message}`); }
      return;
    }
    if (adopted) {
      const release = diskSlotNow(job.file); // already reading the drive: counts toward its turn
      try { await adoptRun(job, slot, adopted); } finally { release(); }
    } else {
      await makeRoom(job);
      // On a queued hard drive, wait for a turn (disk-slots.js). A copy someone is waiting to play goes now.
      const release = job.force ? () => {} : await diskSlot(job.file);
      try { await convert(job, slot); } finally { release(); }
    }
    status.done += 1;
    console.log(`[convert] done: ${path.basename(job.file)}${job.h264 ? ' (H.264 browser copy)' : job.fix ? ' (browser copy)' : ''}`);
    if (!job.fix) await settleCopyCheck(job.file);
    onConvertedHook?.();
    if (!job.fix) convertSoon(); // a new MP4 copy may still need its H.264 browser copy (browserH264Job)
  } catch (e) {
    if (e.lowSpace) return; // logged once by makeRoom; the next scan queues it again
    if (job.cancelled) { console.log(`[convert] stopped: ${path.basename(job.file)} (being deleted)`); return; }
    if (e.retryLater) {
      const why = e.message?.includes('earlier') || e.runnerLost ? `${e.message}, will retry` : e.message?.startsWith('picked-up') ? e.message : 'copy is in use, will retry';
      console.warn(`[convert] ${path.basename(job.file)}: ${why}.`);
      return;
    }
    const full = e.message || String(e), msg = withoutPaths(full); // the log keeps the paths; the status goes to every browser
    console.warn(`[convert] failed: ${path.basename(job.file)}: ${full}`);
    const key = failureKey(job.file);
    // A crash without an error line (transient) is tried again after 30 min, 1 h, 2 h; then it sticks like any failure.
    const tries = e.transient ? (failures[key]?.tries || 0) + 1 : 0;
    failures[key] = e.transient && tries <= 3 ? { error: msg, at: Date.now(), tries, retryAt: Date.now() + 30 * 60_000 * 2 ** (tries - 1) } : { error: msg, at: Date.now() };
    saveFailures();
    failureFiles.set(msg + path.basename(job.file), job.file);
    status.recentFailures = [{ name: path.basename(job.file), error: msg }, ...status.recentFailures].slice(0, 5);
  } finally {
    active.delete(lane);
    status.active = status.active.filter((x) => x !== slot);
    syncPauses();
    drain();
  }
}

// Look for new files soon instead of at the next two-minute round (a downloaded episode just finished).
let scanNow = null, scanSoonTimer = null;
export function convertSoon() {
  if (!scanNow || scanSoonTimer) return;
  scanSoonTimer = setTimeout(() => { scanSoonTimer = null; scanNow(); }, 3000);
}

// listCandidates(): Promise<[{ file, deleteOriginal }] | null>
// null means the inventory is temporarily unavailable; skip the whole scan, including destructive cache cleanup.
export async function startConverter({ dataDir, cacheDir = path.join(dataDir, 'cache'), listCandidates, onConverted, onSidecar, replaceable = null, retire = null, scratchDir: scratch = null, scratchRoom = null, inUse = null, originalLanguage = null }) {
  onSidecarHook = onSidecar || null;
  inUseHook = inUse;
  replaceableHook = replaceable;
  retireHook = retire;
  scratchDir = scratch && scratchRoom ? path.resolve(scratch) : null;
  scratchRoomFn = scratchRoom;
  originalLanguageFn = originalLanguage;
  const audioRoot = process.env.AUDIO_FIX_DIR ? path.resolve(process.env.AUDIO_FIX_DIR) : path.join(cacheDir, 'audio');
  audioTrackDir = path.join(audioRoot, 'tracks');
  if ((process.env.CONVERT || 'on').toLowerCase() === 'off') {
    status.reason = 'Turned off (CONVERT=off in .env).';
    return;
  }
  try {
    await run(FFPROBE, ['-version']);
    const encoders = await run(FFMPEG, ['-hide_banner', '-encoders']);
    status.encoder = encoders.includes('h264_nvenc') ? 'nvenc' : 'x264';
    nvencBroken = status.encoder !== 'nvenc';
  } catch {
    status.reason = 'Needs ffmpeg. Install it with: winget install Gyan.FFmpeg — then restart.';
    return;
  }
  stateFile = path.join(dataDir, '.lilin-convert.json');
  runsDir = path.join(dataDir, '.lilin-convert-runs');
  fixDir = audioRoot;
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (saved.failures) {
      failures = saved.failures;
      audioChecked = Object.fromEntries(Object.entries(saved.audioChecked || {}).filter(([k]) => k.startsWith(CHECK_VERSION)));
      syncShift = saved.syncShift || {};
      syncApplied = Object.fromEntries(Object.entries(saved.syncApplied || {}).filter(([, v]) => v)); // zeros say nothing (one per converted file, kept for good before)
      pendingDeletes = saved.pendingDeletes || [];
      copyUsed = saved.copyUsed || {};
      // Kept while the source is in the library (pruned in the scan): a time limit would let the
      // background scan make the copy again later and restart the evict/re-encode cycle.
      copyEvicted = saved.copyEvicted || {};
      // Earlier versions recorded a locked original as a failed conversion although its copy was made.
      for (const [key, f] of Object.entries(failures)) {
        const file = key.split('|')[0];
        if (!/EBUSY|resource busy|locked/i.test(f.error || '') || !fs.existsSync(twinPath(file))) continue;
        delete failures[key];
        if (fs.existsSync(file) && !pendingDeletes.includes(file)) pendingDeletes.push(file);
      }
      // Earlier versions recorded an ffmpeg that crashed or was killed (no error line: its last output was a metadata
      // tag) as a lasting failure. Those get the retry a transient failure gets now (see ffmpegError).
      for (const f of Object.values(failures)) {
        if (!f.retryAt && /^\s*(DURATION|handler_name|_STATISTICS_TAGS)\s*:|received signal/.test(f.error || '')) Object.assign(f, { tries: 1, retryAt: 0 });
      }
    } else failures = saved;
  } catch { failures = {}; }
  onConvertedHook = onConverted;
  status.enabled = true;
  status.reason = null;
  adoptRuns(); // before the first scan, so it doesn't queue (or clean up after) what's still running

  const tick = async () => {
    retryDeletes();
    try {
      const candidates = await listCandidates();
      if (candidates == null) return; // unknown inventory: preserve cached browser copies and retry next scan
      cleanTemps(candidates);
      for (const c of candidates) {
        if (!needsConversion(c.file) || isTempFile(c.file)) continue;
        if (failedFor(failureKey(c.file))) continue; // failed before; retried only if the file changes
        if (isActive(c.file) || queue.some((q) => q.file === c.file)) continue;
        if (fs.existsSync(twinPath(c.file))) {
          if (await audioNeedsFix(twinPath(c.file))) queue.push({ ...c, deleteOriginal: false, redo: true });
          // A copy made while qBittorrent still had the download: delete the original now that it's gone.
          else if (c.deleteOriginal && !pendingDeletes.includes(c.file) && !retireSkipped.has(failureKey(c.file))) {
            queue.push({ file: c.file, retire: true });
          }
          continue;
        }
        queue.push(c);
      }
      // Downloaded MP4s with browser-incompatible audio.
      const keep = new Set();
      // LIVE_BROWSER_STREAMS: no browser copies are made, and none are kept: cleanFixDir deletes the ones in the cache.
      const live = liveBrowserStreams();
      if (live) {
        const old = cachedCopies().filter((c) => Date.now() - (copyUsed[c.name] || 0) > 60 * 60 * 1000);
        if (old.length && !liveCleanupLogged) console.log(`[convert] LIVE_BROWSER_STREAMS is on: deleting ${old.length} browser copies (${(old.reduce((n, c) => n + c.size, 0) / GB).toFixed(1)} GB)`);
        liveCleanupLogged = true;
      }
      for (const c of candidates) { // H.264 browser copies of MP4 copies
        if (live) break;
        const twin = needsConversion(c.file) && twinPath(c.file);
        const fixed = twin && fixPath(twin);
        if (!fixed) continue;
        keep.add(path.basename(fixed)).add(path.basename(h264Path(twin)));
        if (!fs.existsSync(twin)) continue;
        await moveOldH264Copy(twin); // a twin's fix copy was only ever its H.264 copy
        const job = await browserH264Job(twin, c.file);
        if (job) queue.push(job);
      }
      for (const c of candidates) {
        if (live) break;
        if (!canFix(c.file) || originalFor(c.file)) continue;
        const fixed = fixPath(c.file);
        if (!fixed) continue;
        keep.add(path.basename(fixed)).add(path.basename(h264Path(c.file)));
        await moveOldH264Copy(c.file);
        const h264 = await browserH264Job(c.file, c.file); // runs beside the audio fix below (another lane)
        if (h264) queue.push(h264);
        if (fs.existsSync(fixed) || failedFor(failureKey(c.file))) continue;
        if (copyEvicted[path.basename(fixed)]) continue; // removed to make room: only Play makes it again
        if (hasJob(c.file, 'fix')) continue;
        if (await audioNeedsFix(c.file)) queue.push({ file: c.file, fix: true });
      }
      cleanFixDir(keep);
      // Single-audio copies (requestAudioTrack) were cleaned up by the next one being made; with live streams none are
      // made, so the last ones would stay. A stream of one keeps it touched (server.js streamFile).
      if (live) {
        try {
          for (const name of fs.readdirSync(audioTrackDir)) {
            const f = path.join(audioTrackDir, name);
            try { if (Date.now() - fs.statSync(f).mtimeMs > 6 * 3600 * 1000) fs.rmSync(f, { force: true }); } catch { /* in use */ }
          }
        } catch { /* none */ }
      }
      let pruned = false;
      for (const name of Object.keys(copyEvicted)) if (!keep.has(name)) { delete copyEvicted[name]; pruned = true; }
      if (pruned) saveFailures();
      await makeRoom(null).catch(() => {}); // a lowered BROWSER_COPIES_MAX_GB takes effect without new copies
      drain(onConverted);
    } catch (e) {
      console.warn(`[convert] scan failed: ${e.message}`);
    }
  };
  scanNow = tick;
  setTimeout(tick, 5000);
  setInterval(tick, INTERVAL_MS).unref(); // the HTTP server keeps the process alive, not this
}
