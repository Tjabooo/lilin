// Automatic subtitle timing.
// Downloaded subtitles are often made for a different release of the same film: they start a few
// seconds early or late, or drift because the release runs at another frame rate (23.976 vs 25 fps).
// This lines a subtitle file up against something already in sync with the video, in this order:
//   1. a text subtitle track embedded in the video (or the file it was converted from),
//   2. a subtitle file Lilin extracted from such a track during conversion,
//   3. the film's audio (when people are talking).
// Cue timings become on/off signals, are cross-correlated for each likely frame-rate ratio, and the
// best match is applied only when it is clearly better than the alternatives. The original file is
// kept so the change can be undone.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { trackChild } from './load.js';
import { background } from './priority.js';
import { decodeSubtitle, sidecarLanguage } from './subtitle-text.js';
import { looksEnglish } from './subfix.js';
import { writeStateFile } from './state-file.js';
import { withoutPaths } from './plain-error.js';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';
const AUTO = (process.env.SUBSYNC || 'on').toLowerCase() !== 'off';

const BIN = 0.04;            // coarse search resolution, seconds
const FINE = 0.01;           // reference resolution for the final refinement
const MAX_SHIFT = 600;       // largest correction considered, seconds
const MIN_CUES = 40;         // fewer cues than this can't be aligned reliably
const RATIOS = [1, 25 / (24000 / 1001), (24000 / 1001) / 25, 24 / (24000 / 1001), (24000 / 1001) / 24, 25 / 24, 24 / 25];
const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const BITMAP_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub']);
const ENGINE_VERSION = 3; // Parts for differently cut releases, a learned speech detector, hash matches checked too.

let registryFile = null;
let backupDir = null;
let registry = {};           // srt path -> entry (see stateOf)
let manualShift = () => 0;   // audio correction the viewer applied to a video, seconds
let ffmpegOk = null;

const keyOf = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
// Windows won't replace a file someone has open (the player reading the subtitles, a virus scan): rename
// fails with EPERM/EBUSY for a moment. Tried again for a few seconds, then copied over instead, so a timing
// fix never gets lost (Cheat Skill E01: a timing nudge failed while the episode played).
const BUSY = /EPERM|EBUSY|EACCES/;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function replaceFileSync(tmp, dest) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, dest); } catch (e) {
      if (!BUSY.test(e.code || '')) throw e;
      if (i >= 5) { fs.copyFileSync(tmp, dest); try { fs.unlinkSync(tmp); } catch { /* left for the next write */ } return; }
      pause(50); // short: this blocks the server
    }
  }
}
export async function replaceFile(tmp, dest) {
  for (let i = 0; ; i++) {
    try { return await fs.promises.rename(tmp, dest); } catch (e) {
      if (!BUSY.test(e.code || '')) throw e;
      if (i >= 20) { await fs.promises.copyFile(tmp, dest); await fs.promises.unlink(tmp).catch(() => {}); return; }
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
const save = () => { try { writeStateFile(registryFile, JSON.stringify(registry, null, 2)); } catch { /* best effort */ } };
const stamp = (p) => { try { const s = fs.statSync(p); return `${s.size}:${Math.floor(s.mtimeMs)}`; } catch { return null; } };

export const autoSyncEnabled = () => AUTO;

// Existing downloads deserve the improved timing check too, without overriding a manual choice.
export function ensureSync(srt, video) {
  const e = entryFor(srt);
  // Also files that were "checked" before the video had arrived (Play now): there was nothing to check against then.
  const blind = e?.state === 'unsure' && !e.reference && !e.error;
  // Couldn't be lined up before other uploads were tried: they are now, once.
  const untried = e?.state === 'unsure' && e.reference && !e.othersTried;
  // Failed against a video that is gone now (the upgrade's mkv, deleted by the MP4 conversion mid-check): try the file that's here.
  // Checked against its other subtitles while the video was still on its way: now against the video.
  const arrived = e?.state === 'waiting' && Boolean(video) && fs.existsSync(video);
  const moved = e?.state === 'failed' && Boolean(e.video) && (keyOf(e.video) !== keyOf(video || '') || !fs.existsSync(e.video));
  if (AUTO && !e?.trusted && e?.state !== 'undone' && !e?.manual && (e?.version !== ENGINE_VERSION || blind || untried || moved || arrived)) return queueSync(srt, video);
  return stateOf(srt);
}

export function initSubsync({ dataDir, cacheDir = path.join(dataDir, 'cache'), audioShift } = {}) {
  registryFile = path.join(dataDir, '.lilin-subsync.json');
  backupDir = path.join(cacheDir, 'subsync');
  if (audioShift) manualShift = audioShift;
  try { registry = JSON.parse(fs.readFileSync(registryFile, 'utf8')); } catch { registry = {}; }
  // Records from when the library lived on another system ("e:\\media\\…" on a Linux server) can never match a file again.
  for (const k of Object.keys(registry)) if (!path.isAbsolute(k)) delete registry[k];
  // Jobs interrupted by a restart run again.
  for (const [k, e] of Object.entries(registry)) {
    if (e.state === 'queued' || e.state === 'syncing') { e.state = null; if (e.video) setTimeout(() => queueSync(e.path || k, e.video), 15000); }
  }
}

// Subtitle files extracted from the video itself: already in sync, and usable as references.
export function markTrusted(srt) {
  registry[keyOf(srt)] = { path: srt, trusted: true, stamp: stamp(srt) };
  save();
}


function entryFor(srt) {
  const e = registry[keyOf(srt)];
  if (!e) return null;
  // The file was replaced or edited since: the record no longer applies.
  if (e.stamp && e.stamp !== stamp(srt) && e.state !== 'queued' && e.state !== 'syncing') { delete registry[keyOf(srt)]; return null; }
  return e;
}

const backupPath = (srt) => path.join(backupDir, `${crypto.createHash('sha1').update(keyOf(srt)).digest('hex').slice(0, 24)}.srt`);

// { state, offset, ratio, reference, canUndo, canSync, error } for the viewer.
// state: null | waiting | queued | syncing | synced | ok | unsure | failed | undone | trusted
// Read from a video that's still downloading (useOwnTrack growing): extracted again as more of it arrives.
export const isGrowing = (srt) => Boolean(entryFor(srt)?.growing);
export function stateOf(srt) {
  const e = entryFor(srt);
  const busy = e?.state === 'queued' || e?.state === 'syncing';
  return {
    state: e?.trusted ? 'trusted' : e?.state || null,
    offset: e?.offset ?? null,
    ratio: e?.ratio ?? null,
    parts: e?.sections?.length || 1,
    manual: e?.manual || 0,
    reference: e?.reference ?? null,
    error: withoutPaths(e?.error ?? null),
    at: e?.at ?? null,
    // Taken from a video that is still downloading: extracted again as more of it arrives.
    growing: Boolean(e?.growing),
    replaced: Boolean(e?.replaced),
    stamp: stamp(srt),
    canUndo: e?.state === 'synced' && fs.existsSync(backupPath(srt)),
    canSync: !e?.trusted && !busy && ffmpegOk !== false,
  };
}

// Restores the subtitle file as it was before the timing fix.
export function undoSync(srt) {
  const e = entryFor(srt);
  const backup = backupPath(srt);
  if (e?.state !== 'synced' || !fs.existsSync(backup)) throw Object.assign(new Error('There’s no timing fix to undo.'), { status: 409 });
  fs.copyFileSync(backup, srt);
  if (!backToOwn(srt, e)) registry[keyOf(srt)] = { path: srt, state: 'undone', stamp: stamp(srt), at: Date.now() };
  save();
  return stateOf(srt);
}
// The timing buttons on the video's own track, back at the original: it's that track again, and one read from a
// video still downloading goes on being read (felixthornqvist, JJK E57 2026-12-28: a step and back during Play now
// dropped the record, and the episode kept the first 29 seconds of its subtitles for good).
function backToOwn(srt, e) {
  if (!e?.own) return false;
  registry[keyOf(srt)] = { path: srt, trusted: true, stamp: stamp(srt), ...(e.growing && { growing: e.growing }) };
  return true;
}

// Moves every line by `seconds` (the manual timing buttons). The file as it was before any change is
// kept, so "Undo timing fix" always goes back to the original.
export function nudge(srt, seconds) {
  const e = entryFor(srt);
  if (e?.state === 'queued' || e?.state === 'syncing') throw Object.assign(new Error('The timing is being checked right now. Try again in a moment.'), { status: 409 });
  const backup = backupPath(srt);
  const changed = e?.state === 'synced' && fs.existsSync(backup);
  // Always recomputed from the original, so lines pushed before 0:00 come back when moved later again.
  const original = decode(fs.readFileSync(changed ? backup : srt), srt);
  if (!changed) { fs.mkdirSync(backupDir, { recursive: true }); fs.writeFileSync(backup, original, 'utf8'); }
  const auto = changed && e.offset != null ? e : null; // an automatic fix stays applied underneath
  const manual = round((changed ? e.manual || 0 : 0) + seconds);
  if (!auto && Math.abs(manual) < 0.001) { // back to the original
    fs.copyFileSync(backup, srt);
    if (backToOwn(srt, e)) { fs.rmSync(backup, { force: true }); save(); } else forget(srt);
    return stateOf(srt);
  }
  const tmp = `${srt}.subsync-tmp`;
  const parts = auto?.sections?.map((x) => ({ from: x.from, offset: x.offset + manual })) || null;
  fs.writeFileSync(tmp, retime(original, auto ? auto.ratio : 1, (auto ? auto.offset : 0) + manual, parts), 'utf8');
  replaceFileSync(tmp, srt);
  registry[keyOf(srt)] = {
    ...(auto || { offset: null, ratio: null, reference: null }),
    path: srt, state: 'synced', manual, stamp: stamp(srt), at: Date.now(),
    ...((e?.trusted || e?.own) && { own: true }), ...(e?.growing && { growing: e.growing }), // see backToOwn
  };
  save();
  return stateOf(srt);
}

// Drops records and backups for deleted subtitle files.
export function forget(srt) {
  if (!registry[keyOf(srt)]) return;
  delete registry[keyOf(srt)];
  fs.rmSync(backupPath(srt), { force: true });
  save();
}

// ---------- queue ----------
const queue = [];
let running = false;

// Aligns `srt` to `video` in the background. Returns the state right away.
export function queueSync(srt, video) {
  const k = keyOf(srt);
  const e = registry[k];
  if (e?.trusted) return stateOf(srt);
  if (e?.state === 'queued' || e?.state === 'syncing') return stateOf(srt);
  // A Play now video isn't where it's kept yet: the check runs once it is (ensureSync on the next showing).
  const siblingReady = () => path.dirname(video) === path.dirname(srt)
    && siblingsOf(srt).some((f) => entryFor(f)?.trusted || checkedAgainstVideo(entryFor(f)));
  if (!video || (!fs.existsSync(video) && !siblingReady())) {
    registry[k] = { path: srt, video, state: 'waiting', stamp: stamp(srt), at: Date.now() };
    save();
    return stateOf(srt);
  }
  // Re-checking a file that was already fixed starts again from the original.
  const fromBackup = e?.state === 'synced' && fs.existsSync(backupPath(srt));
  registry[k] = { path: srt, video, state: 'queued', at: Date.now() };
  queue.push({ srt, video, fromBackup, prior: fromBackup ? { offset: e.offset, ratio: e.ratio, sections: e.sections || null, reference: e.reference, manual: e.manual || 0 } : null });
  save();
  drain();
  return stateOf(srt);
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const { srt, video, fromBackup, prior } = queue.shift();
      const k = keyOf(srt);
      registry[k] = { ...registry[k], state: 'syncing' };
      try {
        const result = await syncFile(srt, video, fromBackup, prior);
        // Replaced meanwhile (the video's own track, a new download): that file's record stands.
        if (registry[k]?.state !== 'syncing') continue;
        // Set aside: no file, no record (a new download for the same name is checked from scratch).
        if (result.state === 'wrong') delete registry[k];
        else registry[k] = { path: srt, ...result, version: ENGINE_VERSION, stamp: stamp(srt), at: Date.now() };
        if (checkedAgainstVideo(registry[k])) {
          for (const f of siblingsOf(srt)) {
            const e = entryFor(f);
            if (e && (e.state === 'waiting' || (e.state === 'unsure' && !e.wrongChecked))) {
              if (e.state === 'unsure') e.wrongChecked = true;
              setTimeout(() => queueSync(f, e.video || video), 0);
            }
          }
        }
        const what = result.state === 'wrong' ? 'another film’s subtitles, set aside'
          : result.state === 'waiting' ? 'no confident match yet, checked again once the video is here' : result.replaced ? `replaced by another upload, shifted ${fmt(result.offset)}`
          : result.state === 'synced' ? `shifted ${fmt(result.offset)}${result.ratio !== 1 ? `, rate ×${result.ratio.toFixed(4)}` : ''}`
          : result.state === 'ok' ? 'already in sync' : 'no confident match, left unchanged';
        console.log(`[subsync] ${path.basename(srt)}: ${what} (reference: ${result.reference || 'none'})`);
      } catch (err) {
        if (err.superseded || registry[k]?.state !== 'syncing') {
          // The new file is checked like any other the next time it's shown (unless it has a record of its own).
          if (registry[k]?.state === 'syncing') { delete registry[k]; save(); }
          console.log(`[subsync] ${path.basename(srt)}: replaced while its timing was checked, left as it is now`);
          continue;
        }
        registry[k] = { path: srt, video, state: 'failed', version: ENGINE_VERSION, error: err.message, stamp: stamp(srt), at: Date.now() };
        console.warn(`[subsync] ${path.basename(srt)}: ${err.message}`);
      }
      save();
    }
  } finally {
    running = false;
  }
}
const fmt = (s) => `${s >= 0 ? '+' : '−'}${Math.abs(s).toFixed(2)} s`;

// ---------- the job ----------
// Writes the result over `srt`, unless the file changed since the check read it: a check takes a while (the audio:
// 10-20 s, and it may wait in the queue), and meanwhile the MP4 conversion or a new pick can put the video's own
// track there. That must not be overwritten with the retimed download it replaced.
async function writeChecked(srt, before, text) {
  if (stamp(srt) !== before) throw Object.assign(new Error('The subtitle file was replaced while its timing was checked.'), { superseded: true });
  const tmp = `${srt}.subsync-tmp`;
  await fs.promises.writeFile(tmp, text, 'utf8');
  await replaceFile(tmp, srt);
}

async function syncFile(srt, video, fromBackup = false, prior = null) {
  const backup = backupPath(srt);
  const before = stamp(srt);
  const text = decode(await fs.promises.readFile(fromBackup ? backup : srt), srt);
  // Replaced between the stamp and the read: what was read isn't the file that was stamped, so no result about it
  // stands (the new file is checked on its next showing).
  if (stamp(srt) !== before) throw Object.assign(new Error('The subtitle file was replaced while its timing was checked.'), { superseded: true });
  const cues = parseCues(text);
  if (cues.length < MIN_CUES) return { state: 'unsure', reference: null, error: 'Too few lines to check the timing.' };
  const lang = (/\.([a-z]{2,3}(?:-[a-z]{2})?)\.(?:[\w-]+\.)?srt$/i.exec(srt)?.[1] || '').toLowerCase();

  const attempts = [];
  const tracks = []; // every reference that loaded, kept for other uploads of the same subtitles
  // 1-3. Subtitle references.
  for (const ref of await subtitleReferences(srt, video, lang)) {
    const refCues = await ref.load().catch(() => null);
    if (!refCues || refCues.length < MIN_CUES) continue;
    const track = { label: ref.label, kind: 'subtitles', data: cueTrack(refCues) };
    tracks.push(track);
    const result = solve(cues, track.data, { kind: 'subtitles' });
    attempts.push({ ...result, reference: ref.label });
    if (result.confident) break;
  }
  // 4. Audio.
  if (!attempts.some((a) => a.confident)) {
    const voice = await voiceTrack(video);
    if (voice) {
      tracks.push({ label: 'audio', kind: 'audio', data: voice });
      const result = solve(cues, voice, { kind: 'audio' });
      attempts.push({ ...result, reference: 'audio' });
    }
  }
  const best = attempts.find((a) => a.confident);
  if (!best) {
    if (fromBackup) return { state: 'synced', ...prior }; // keep the earlier fix
    // Made for another cut (scenes moved, a recap added) or just badly timed: another upload of the same
    // subtitles may fit. Only tried when there was something to check against.
    const other = tracks.length ? await tryOtherUploads(srt, video, lang, text, tracks, before) : null;
    if (other) return other;
    if (stamp(srt) !== before) throw Object.assign(new Error('The subtitle file was replaced while its timing was checked.'), { superseded: true });
    if (wrongFilm(attempts)) return setAsideWrong(srt, video, lang, attempts);
    // The video isn't in place yet (Play now) and only its other subtitles were there to check against: checked
    // again against the video once it is.
    if (!fs.existsSync(video)) return { state: 'waiting', video, reference: attempts.map((a) => a.reference).join(', ') || null };
    return { state: 'unsure', reference: attempts.map((a) => a.reference).join(', ') || null, othersTried: Boolean(tracks.length && otherUploads) };
  }

  const tolerance = best.kind === 'audio' ? 0.25 : 0.12;
  if (best.ratio === 1 && best.sections.length === 1 && Math.abs(best.offset) < tolerance) {
    if (fromBackup) await writeChecked(srt, before, text); // the earlier fix wasn't needed after all
    return { state: 'ok', offset: 0, ratio: 1, reference: best.reference };
  }

  if (stamp(srt) !== before) throw Object.assign(new Error('The subtitle file was replaced while its timing was checked.'), { superseded: true });
  fs.mkdirSync(backupDir, { recursive: true });
  if (!fromBackup) await fs.promises.writeFile(backup, text, 'utf8');
  const sections = best.sections.length > 1 ? best.sections.map((x) => ({ from: round(x.from), offset: round(x.offset) })) : null;
  await writeChecked(srt, before, retime(text, best.ratio, best.offset, sections));
  return { state: 'synced', offset: round(best.offset), ratio: best.ratio, sections, reference: best.reference, confidence: round(best.z) };
}

// ---------- another film's subtitles ----------
// OpenSubtitles uploads are sometimes filed under the wrong film (Oliver 2026-12-15: The Death of Robin Hood got the
// Swedish subtitles of Masters of the Universe). Against a text reference (the video's own text track, or subtitles
// already checked against it) a wrong film's lines match nowhere: measured z 2.3-4.0 and distinct 1.01-1.11 for three
// wrong files (made-up dialogue of other films: z 3.7-4.7, distinct 1.02-1.23), z 12 / distinct 2.9 for the right
// one (the timing check itself wants z 10 / distinct 1.2). Bitmap
// tracks and the audio don't count: their matches are weaker, a hard-to-time but right file must not be thrown out.
const WRONG_Z = 5;
const WRONG_DISTINCT = 1.3;
const textReference = (a) => a.kind === 'subtitles' && !/bitmap/.test(a.reference || '');
export function wrongFilm(attempts) {
  const text = attempts.filter(textReference);
  return text.length > 0 && text.every((a) => (a.z ?? 0) < WRONG_Z && (a.distinct ?? 0) < WRONG_DISTINCT);
}
// Set by the server: (srt, video, lang) → the upload is never picked for this video again, another one is fetched.
let onWrongFilm = null;
export function setWrongFilm(fn) { onWrongFilm = fn; }
async function setAsideWrong(srt, video, lang, attempts) {
  const dir = path.join(backupDir || path.dirname(srt), 'wrong-film');
  fs.mkdirSync(dir, { recursive: true });
  // Moved, not deleted: kept in the cache in case the verdict was wrong.
  const kept = path.join(dir, `${Date.now()}-${path.basename(srt)}`);
  try { fs.renameSync(srt, kept); } catch { fs.copyFileSync(srt, kept); fs.unlinkSync(srt); }
  if (fs.existsSync(backupPath(srt))) fs.unlinkSync(backupPath(srt));
  try { onWrongFilm?.(srt, video, lang); } catch (e) { console.warn(`[subsync] ${path.basename(srt)}: ${e.message}`); }
  return { state: 'wrong', reference: attempts.filter(textReference).map((a) => a.reference).join(', ') };
}

// ---------- other uploads ----------
// Set by the server: (srt, video, lang) → up to two other OpenSubtitles uploads [{ text, label }] (downloads).
let otherUploads = null;
export function setOtherUploads(fn) { otherUploads = fn; }

async function tryOtherUploads(srt, video, lang, text, tracks, before = stamp(srt)) {
  if (!otherUploads) return null;
  let others = [];
  try { others = await otherUploads(srt, video, lang) || []; } catch (e) { console.warn(`[subsync] other uploads for ${path.basename(srt)}: ${e.message}`); }
  for (const other of others) {
    const cues = parseCues(other.text);
    if (cues.length < MIN_CUES) continue;
    for (const t of tracks) {
      const r = solve(cues, t.data, { kind: t.kind });
      if (!r.confident) continue;
      if (stamp(srt) !== before) throw Object.assign(new Error('The subtitle file was replaced while its timing was checked.'), { superseded: true });
      fs.mkdirSync(backupDir, { recursive: true });
      await fs.promises.writeFile(backupPath(srt), text, 'utf8'); // Undo goes back to the first download
      const sections = r.sections.length > 1 ? r.sections.map((x) => ({ from: round(x.from), offset: round(x.offset) })) : null;
      await writeChecked(srt, before, retime(other.text, r.ratio, r.offset, sections));
      const reference = `${t.label}, other subtitles (${other.label})`;
      return { state: 'synced', offset: round(r.offset), ratio: r.ratio, sections, reference, confidence: round(r.z), replaced: true };
    }
  }
  return null;
}

// ---------- the video's own subtitles ----------
// A text track inside the video is made for exactly that release: better than any download. Used for
// languages that have no subtitle file yet (or only a downloaded one), also while a Play now video is
// still arriving: then only the part that's there can be read, so it's read again every couple of minutes
// and once more when the download has finished.
const probeCache = new Map(); // file -> { at, size, all, streams }
async function probedTracks(file) {
  let size;
  try { size = fs.statSync(file).size; } catch { return { all: [], streams: [] }; }
  const hit = probeCache.get(file);
  if (hit && hit.size === size && Date.now() - hit.at < 10 * 60 * 1000) return hit;
  const info = await probe(file);
  const all = (info?.streams || []).filter((s) => s.codec_type === 'subtitle' && TEXT_SUBS.has(s.codec_name));
  const entry = { at: Date.now(), size, all, streams: all.filter((s) => !s.disposition?.forced && !/forced|\bsigns?\b/i.test(s.tags?.title || '')) };
  probeCache.set(file, entry);
  if (probeCache.size > 200) probeCache.delete(probeCache.keys().next().value);
  return entry;
}
// The regular text tracks: not flagged forced, not named forced or signs.
const textTracks = async (file) => (await probedTracks(file)).streams;

// A "<name>.subtitles.mks" (what the MP4 conversion keeps of a deleted original) holds subtitle tracks only, so the
// file "starts" at its first line. ffmpeg counts from a file's start unless told to keep its times: every line read
// from the archive came out early by that much (In the Mood for Love: 10.3 s, the first line at 0:00).
const isArchive = (file) => /\.subtitles\.mks$/i.test(String(file || ''));
const timeArgs = (file, keep = false) => (keep || isArchive(file) ? ['-copyts'] : []);
// One subtitle track can only be read by going through the whole file: 5 minutes was too short for a 24 GB film on
// a busy hard drive (the read was stopped, and a download for another cut took its place). A minute more per GB.
function readTimeout(file) {
  let gb = 0;
  try { gb = fs.statSync(file).size / 2 ** 30; } catch { /* gone: the read fails by itself */ }
  return Math.min(60, 5 + gb) * 60 * 1000;
}
// Chinese and Portuguese tags don't say which variant; those aren't guessed.
const guessable = (lang) => !/^(zh|pt)-/.test(lang);
const sdhLike = (s) => s.disposition?.hearing_impaired || /\bsdh\b|hearing|\bcc\b|dubtitle|commentary/i.test(s.tags?.title || '');
// disguised: also look for full subtitles that aren't labelled as such (see disguisedTrack): finished files only.
async function ownTrack(files, lang, { disguised = false } = {}) {
  if (!guessable(lang)) return null;
  for (const file of files) {
    if (!file) continue;
    const same = (await textTracks(file)).filter((s) => sameLang(s.tags?.language, lang));
    const pick = same.find((s) => !sdhLike(s)) || same[0];
    if (pick) return { file, index: pick.index };
  }
  if (disguised) {
    for (const file of files) {
      const found = file ? await disguisedTrack(file, lang) : null;
      if (found) return found;
    }
  }
  return null;
}

// Full subtitles that don't look like it to a player:
//  - flagged "forced" though they hold every line (Netflix marks the English track of a Korean or Japanese show
//    that way; HorribleSubs did it to its only track), and not named forced or signs;
//  - no language tag at all (TrollHD's Gilmore Girls, MeGusta's 37 unnamed tracks): counted as English when
//    the text reads as English.
// Lilin skipped both, so such a video got a download made for another release, or nothing once the daily
// download limit was used up. A track counts when it has at least SHORT_TRACK lines; the candidates are read
// in one pass over the file.
const DISGUISE_MAX = 8; // tracks looked at per file
const disguises = new Map(); // "file|lang" -> { size, index | null }
const untagged = (s) => !s.tags?.language || /^und$/i.test(s.tags.language);
const namedPartial = (s) => /forced|foreign|\bsigns?\b|songs?|comment/i.test(s.tags?.title || '');
async function disguisedTrack(file, lang) {
  let size;
  try { size = fs.statSync(file).size; } catch { return null; }
  const key = `${file}|${lang}`;
  const hit = disguises.get(key);
  if (hit && hit.size === size) return hit.index == null ? null : { file, index: hit.index, disguised: true };
  const { all } = await probedTracks(file);
  const candidates = all.filter((s) => !namedPartial(s) && ((s.disposition?.forced && sameLang(s.tags?.language, lang)) || (lang === 'en' && untagged(s))))
    .slice(0, DISGUISE_MAX);
  let index = null;
  if (candidates.length) {
    const texts = await tracksText(file, candidates.map((s) => s.index));
    const pick = candidates.find((s, i) => parseCues(texts[i]).length >= SHORT_TRACK && (!untagged(s) || looksEnglish(plainText(texts[i]))));
    if (pick) {
      index = pick.index;
      console.log(`[subsync] ${path.basename(file)}: track ${pick.index} (${untagged(pick) ? 'no language tag' : 'flagged forced'}) holds the full ${lang} subtitles`);
    }
  }
  disguises.set(key, { size, index });
  if (disguises.size > 500) disguises.delete(disguises.keys().next().value);
  return index == null ? null : { file, index, disguised: true };
}
// Several tracks of one file as SRT text, read in a single pass (each track by itself would read the file again).
async function tracksText(file, indexes) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lilin-subs-'));
  try {
    const outs = indexes.map((n) => path.join(dir, `${n}.srt`));
    await run(FFMPEG, ['-v', 'error', '-nostdin', ...timeArgs(file), '-i', file, ...indexes.flatMap((n, i) => ['-map', `0:${n}`, '-f', 'srt', '-y', outs[i]])],
      { timeoutMs: readTimeout(file) });
    return outs.map((f) => { try { return decode(fs.readFileSync(f)); } catch { return ''; } });
  } catch (e) {
    console.warn(`[subsync] checking ${path.basename(file)}'s unlabelled tracks: ${e.message}`);
    return indexes.map(() => '');
  } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
const sourcesOf = (file) => [file, originalOf(file)];

// The video's own forced track (only the lines in another language, and signs) for `lang`, saved as `out`
// once. Returns `out`, or null when there's no such track. Tracks tagged forced with as many lines as a
// full track aren't forced really, and aren't used.
const FORCED_MAX = 400;
export async function saveForcedTrack(file, lang, out) {
  if (!guessable(lang)) return null;
  for (const f of sourcesOf(file)) {
    if (!f) continue;
    let size;
    try { size = fs.statSync(f).size; } catch { continue; }
    const key = `forced:${f}`;
    let hit = probeCache.get(key);
    if (!hit || hit.size !== size) {
      const info = await probe(f);
      hit = { at: Date.now(), size, streams: (info?.streams || []).filter((t) => t.codec_type === 'subtitle' && TEXT_SUBS.has(t.codec_name)
        && (t.disposition?.forced || /forced|foreign/i.test(t.tags?.title || '')) && !/\bsigns?\b|songs?/i.test(t.tags?.title || '')) };
      probeCache.set(key, hit);
    }
    const pick = hit.streams.find((t) => sameLang(t.tags?.language, lang));
    if (!pick) continue;
    try {
      const text = decode(await run(FFMPEG, ['-v', 'error', ...timeArgs(f), '-i', f, '-map', `0:${pick.index}`, '-f', 'srt', 'pipe:1'], { timeoutMs: readTimeout(f) }));
      const count = parseCues(text).length;
      // Flagged forced but not named so, with a whole episode's worth of lines: the full subtitles (see disguisedTrack).
      const full = count > FORCED_MAX || (count >= SHORT_TRACK && !/forced|foreign/i.test(pick.tags?.title || ''));
      if (!count || full) { hit.streams = hit.streams.filter((t) => t !== pick); continue; } // not asked again
      const tmp = `${out}.subsync-tmp`;
      fs.writeFileSync(tmp, text, 'utf8');
      replaceFileSync(tmp, out);
      console.log(`[subsync] ${path.basename(out)}: the video's own forced ${lang} track (${count} lines)`);
      return out;
    } catch (e) { hit.streams = hit.streams.filter((t) => t !== pick); console.warn(`[subsync] forced ${lang} from ${path.basename(f)}: ${e.message}`); }
  }
  return null;
}

// Languages the video carries as text (ISO 639-1 codes, as the subtitle menu uses).
export async function embeddedLanguages(file) {
  const out = new Set();
  for (const f of sourcesOf(file)) {
    if (!f) continue;
    for (const s of await textTracks(f)) {
      const code = ISO3[String(s.tags?.language || '').toLowerCase()] || String(s.tags?.language || '').toLowerCase();
      if (/^[a-z]{2}$/.test(code)) out.add(code);
    }
  }
  return out;
}

// Fewer lines than this in a whole (finished) video means a forced track that isn't tagged as one: only the odd
// shouted line or sign (Rings of Power S03 WEB-DLs carry exactly that as their one English track).
export const FORCED_LIKE = 50;
// copyts: keep the file's own times. A file that's still arriving can miss its first pieces; ffmpeg then takes
// the first part it can read as time 0 and every line comes out early by the missing stretch (Overgeared E01: 2.0 s).
async function extractTo(src, out, { min = 1, before = null, copyts = false, notEnglish = false } = {}) {
  const text = decode(await run(FFMPEG, ['-v', 'error', ...timeArgs(src.file, copyts), '-i', src.file, '-map', `0:${src.index}`, '-f', 'srt', 'pipe:1'], { timeoutMs: readTimeout(src.file) }));
  const count = parseCues(text).length;
  // A track tagged with another language that is really English (the other half of the Initial D mix-up)
  // would show English under "Japanese": not saved.
  if (notEnglish && looksEnglish(plainText(text))) {
    console.log(`[subsync] ${path.basename(out)}: the video's own track is English, not used for this language`);
    return 0;
  }
  if (count < min) {
    if (count) console.log(`[subsync] ${path.basename(out)}: the video's own track has only ${count} lines (forced only), not used`);
    return 0;
  }
  before?.();
  // A read of a file that's still arriving can come out shorter than the last one (pieces fetched out of order).
  try { if (parseCues(decode(fs.readFileSync(out))).length > count && registry[keyOf(out)]?.growing) return 0; } catch { /* first copy */ }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.subsync-tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  replaceFileSync(tmp, out);
  return count;
}

// Some releases tag their tracks wrong: [a-S] Initial D carries the English dialogue (365 lines) as "jpn" and
// the English dub's songs and signs (59 lines) as "eng". A short English track gives way to another text track
// of the same file that is at least twice as long and reads as English.
const SHORT_TRACK = 150;
const plainText = (srt) => srt.replace(/<[^>]*>|\{[^}]*\}/g, ' ');
// Also while a Play now video is still arriving (Leon watched 4th Stage E08 that way and got only the signs):
// both tracks are read in one pass over the part that's there, and a choice that's settled is kept.
const disguiseChoice = new Map(); // file -> index of the English dialogue track
async function englishInDisguise(src, { growing = false } = {}) {
  const settled = disguiseChoice.get(src.file);
  if (settled != null) return { file: src.file, index: settled };
  try {
    const others = (await textTracks(src.file)).filter((t) => t.index !== src.index && !sameLang(t.tags?.language, 'en')).slice(0, DISGUISE_MAX);
    if (!others.length) return src;
    const texts = await tracksText(src.file, [src.index, ...others.map((t) => t.index)]);
    const count = parseCues(texts[0]).length;
    const keep = (index) => {
      disguiseChoice.set(src.file, index);
      if (disguiseChoice.size > 500) disguiseChoice.delete(disguiseChoice.keys().next().value);
    };
    if (count >= SHORT_TRACK) { keep(src.index); return src; }
    // Early in a download both tracks hold only the first minutes: a smaller floor, and nothing is settled yet.
    const floor = growing ? 20 : FORCED_LIKE;
    for (let i = 0; i < others.length; i++) {
      const text = texts[i + 1];
      const lines = parseCues(text).length;
      if (lines >= Math.max(2 * count, floor) && looksEnglish(plainText(text))) {
        const t = others[i];
        console.log(`[subsync] ${path.basename(src.file)}: track ${t.index} (tagged ${t.tags?.language || 'none'}) is the English dialogue, not the ${count}-line English track${growing ? ' (still downloading)' : ''}`);
        if (!growing || lines >= SHORT_TRACK) keep(t.index);
        return { file: src.file, index: t.index };
      }
    }
    if (!growing) keep(src.index);
  } catch (e) { console.warn(`[subsync] checking ${path.basename(src.file)}'s tracks: ${e.message}`); }
  return src;
}

// Saves the video's own `lang` track as `out`. source: the file to read (the partial file during Play now).
// Returns `out`, or null when the video has no such track. A read that fails (the file is busy, the read ran out of
// time) throws with `retry` set: the track is there, so it's worth asking again later.
export async function useOwnTrack(source, out, lang, { growing = false } = {}) {
  let src = await ownTrack(growing ? [source] : sourcesOf(source), lang, { disguised: !growing });
  if (!src) return null;
  if (lang === 'en' && !src.disguised) src = await englishInDisguise(src, { growing });
  const count = await extractTo(src, out, { min: growing ? 1 : FORCED_LIKE, copyts: growing, notEnglish: lang !== 'en', before: () => { if (fs.existsSync(out)) retire(out); } }).catch((e) => {
    console.warn(`[subsync] reading ${lang} from ${path.basename(src.file)}: ${e.message}`);
    throw Object.assign(new Error(`Couldn’t read the video’s own ${lang} subtitles: ${e.message}`), { retry: true });
  });
  if (!count) return null;
  registry[keyOf(out)] = { path: out, trusted: true, stamp: stamp(out), ...(growing && { growing: { lang, at: Date.now() } }) };
  save();
  console.log(`[subsync] ${path.basename(out)}: taken from the video's own ${lang} track (${count} lines${growing ? ', still downloading' : ''})`);
  return out;
}

// Reads a growing track again: at each of the player's checks (90 s apart) while the video downloads, and once it's
// complete. `seek`: the viewer jumped ahead, so the lines there may have arrived since the last read (Death Note E01:
// skipping to 4:32 three minutes into a Play now download found no subtitles until the next read): sooner.
const growJobs = new Map();
const GROW_GAP = 80 * 1000;
const GROW_GAP_SEEK = 15 * 1000;
export function refreshOwnTrack(srt, source, partial, { seek = false } = {}) {
  const k = keyOf(srt);
  const e = registry[k];
  if (!e?.growing) return Promise.resolve(false);
  if (growJobs.has(k)) return growJobs.get(k);
  if (partial && Date.now() - (e.growing.at || 0) < (seek ? GROW_GAP_SEEK : GROW_GAP)) return Promise.resolve(false);
  const job = (async () => {
    let src = await ownTrack(partial ? [source] : sourcesOf(source), e.growing.lang, { disguised: !partial });
    // The first read may have come too early to tell a mislabelled release (Leon's Initial D 4th Stage E07 kept
    // the 44-line signs track all the way through): every later read checks again.
    if (src && e.growing.lang === 'en' && !src.disguised) src = await englishInDisguise(src, { growing: partial });
    // Moved with the timing buttons meanwhile: the new lines go into the original, and the same move is made again.
    const fresh = `${backupPath(srt)}.fresh`;
    const count = src ? await extractTo(src, fresh, { min: partial ? 1 : FORCED_LIKE, copyts: partial }).catch((err) => {
      console.warn(`[subsync] reading ${path.basename(srt)} again: ${err.message}`);
      return 0;
    }) : 0;
    const now = registry[k]; // the buttons may have been used during the read
    if (!now?.growing) { fs.rmSync(fresh, { force: true }); return false; }
    const moved = now.state === 'synced' && now.manual && fs.existsSync(backupPath(srt)) ? now.manual : 0;
    const original = moved ? backupPath(srt) : srt;
    // A read of a file that's still arriving can come out shorter than the last one (pieces fetched out of order).
    const had = count ? parseCues(decode(fs.readFileSync(original), srt)).length : 0;
    const better = count > 0 && (!partial || count >= had);
    if (better) {
      const text = fs.readFileSync(fresh, 'utf8');
      if (moved) fs.writeFileSync(original, text, 'utf8');
      const tmp = `${srt}.subsync-tmp`;
      fs.writeFileSync(tmp, moved ? retime(text, 1, moved) : text, 'utf8');
      replaceFileSync(tmp, srt);
    }
    fs.rmSync(fresh, { force: true });
    if (moved) {
      const { growing, ...rest } = now;
      registry[k] = { ...rest, stamp: stamp(srt), ...(partial && { growing: { ...growing, at: Date.now() } }) };
      save();
      return better;
    }
    registry[k] = partial ? { ...now, stamp: stamp(srt), growing: { ...now.growing, at: Date.now() } }
      : { path: srt, trusted: true, stamp: stamp(srt) }; // complete now (or the track wasn't found: the copy stays)
    save();
    return better;
  })().finally(() => growJobs.delete(k));
  growJobs.set(k, job);
  return job;
}

// A downloaded subtitle file (or a partial read of the video's own track) that the video's own track
// may replace. Files a person put there, timed by hand or restored with Undo are left alone.
// downloaded: the file came from OpenSubtitles (no record here yet, e.g. saved while the video was still downloading).
export function replaceable(srt, { downloaded = false } = {}) {
  const e = entryFor(srt);
  if (!e) return downloaded;
  if (e.growing) return true;
  return !e.trusted && !e.manual && e.state !== 'undone';
}
// Keeps a copy of a subtitle file that's about to be replaced, in the cache.
export function retire(srt) {
  try {
    const dir = path.join(backupDir || path.dirname(srt), 'replaced');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(srt, path.join(dir, `${Date.now()}-${path.basename(srt)}`));
  } catch { /* best effort */ }
  forget(srt);
}

const round = (n) => Math.round(n * 1000) / 1000;

// ---------- SRT ----------
// srt: the sidecar the text belongs to (its language picks the old code page, see subtitle-text.js).
function decode(buf, srt = '') { return decodeSubtitle(buf, sidecarLanguage(srt)); }

const TIME = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
const secs = (m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;

export function parseCues(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.includes('-->')) continue;
    const [a, b] = line.split('-->');
    const ma = TIME.exec(a);
    const mb = TIME.exec(b);
    if (!ma || !mb) continue;
    const start = secs(ma);
    const end = secs(mb);
    if (end > start && end - start < 30) out.push({ start, end });
  }
  return out.sort((x, y) => x.start - y.start);
}

const stampOf = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

// Rewrites every timestamp as t × ratio + offset, leaving everything else untouched. With `sections`
// ([{ from, offset }] in original subtitle time), each line moves by the shift of the part it starts in.
export function retime(text, ratio, offset, sections = null) {
  return text.replace(/^(\s*)(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})(\s*-->\s*)(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})(.*)$/gm, (_, lead, a, arrow, b, rest) => {
    const start = secs(TIME.exec(a));
    const o = sections?.length ? shiftAt(sections, start) : offset;
    return `${lead}${stampOf(start * ratio + o)}${arrow}${stampOf(secs(TIME.exec(b)) * ratio + o)}${rest}`;
  });
}

// ---------- references ----------
function run(cmd, args, { maxBytes = 64 * 1024 * 1024, timeoutMs = 10 * 60 * 1000, onData } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(cmd, args, { windowsHide: true }); } catch (e) { return reject(e); }
    background(child);
    trackChild(child, cmd, args, 'subsync');
    const chunks = [];
    let size = 0;
    let err = '';
    let late = false;
    const timer = setTimeout(() => { late = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', (d) => {
      if (onData) return onData(d);
      size += d.length;
      if (size > maxBytes) child.kill(); else chunks.push(d);
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); ffmpegOk = false; reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) { ffmpegOk = true; resolve(Buffer.concat(chunks)); }
      else if (late) reject(new Error(`${path.basename(cmd)} took longer than ${Math.round(timeoutMs / 60000)} min and was stopped`));
      else reject(new Error(err.trim().split('\n').pop() || `${path.basename(cmd)} exited with ${code}`));
    });
  });
}

async function probe(file) {
  try { return JSON.parse((await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', file])).toString()); } catch { return null; }
}

const ISO3 = { jpn: 'ja', kor: 'ko', rus: 'ru', hun: 'hu', cze: 'cs', ces: 'cs', gre: 'el', ell: 'el', heb: 'he', hin: 'hi', ice: 'is', isl: 'is', nno: 'no', rum: 'ro', ron: 'ro', ukr: 'uk', eng: 'en', swe: 'sv', dan: 'da', nor: 'no', nob: 'no', fin: 'fi', ger: 'de', deu: 'de', dut: 'nl', nld: 'nl', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', pol: 'pl', ara: 'ar', tur: 'tr', por: 'pt', geo: 'ka', kat: 'ka', tgl: 'tl', fil: 'tl' };
const sameLang = (iso, lang) => {
  const code = ISO3[String(iso || '').toLowerCase()] || String(iso || '').toLowerCase();
  return Boolean(lang) && (code === lang || lang.startsWith(`${code}-`));
};

// A download whose timing was confirmed against the video's own subtitles (not just its sound). A confident match on
// bitmap captions counts too (a 4K disc encode often has only those); only a weak match there proves nothing.
const checkedAgainstVideo = (e) => Boolean(e && (e.state === 'ok' || e.state === 'synced')
  && /^(embedded |extracted |checked |release subtitles)/.test(e.reference || ''));
// The other subtitle files of the same video, by path.
function siblingsOf(srt) {
  const dir = path.dirname(srt);
  const stem = path.basename(srt).toLowerCase().replace(/\.[a-z]{2,3}(?:-[a-z]{2})?(?:\.[\w-]+)?\.srt$/, '');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => n.toLowerCase().startsWith(`${stem}.`) && n.toLowerCase().endsWith('.srt')).map((n) => path.join(dir, n))
    .filter((f) => keyOf(f) !== keyOf(srt));
}

// Candidate references, best first: embedded text tracks, then extracted sidecars.
async function subtitleReferences(srt, video, lang) {
  const refs = [];
  const files = [video];
  const original = originalOf(video);
  if (original && original !== video) files.push(original);
  for (const file of files) {
    const info = await probe(file);
    const subs = (info?.streams || []).filter((s) => s.codec_type === 'subtitle' && (TEXT_SUBS.has(s.codec_name) || BITMAP_SUBS.has(s.codec_name))
      && !s.disposition?.forced && !/forced/i.test(s.tags?.title || ''));
    // Same language first, then English, then the rest; full subtitles before SDH.
    const rank = (s) => (sameLang(s.tags?.language, lang) ? 0 : sameLang(s.tags?.language, 'en') ? 1 : 2) * 2
      + (s.disposition?.hearing_impaired || /sdh|hearing/i.test(s.tags?.title || '') ? 1 : 0);
    for (const s of subs.sort((a, b) => rank(a) - rank(b)).slice(0, 2)) {
      refs.push({
        label: `embedded ${s.tags?.language || ''}${BITMAP_SUBS.has(s.codec_name) ? ' bitmap' : ''} track`.replace(/\s+/g, ' '),
        load: async () => {
          if (TEXT_SUBS.has(s.codec_name)) return parseCues(decode(await run(FFMPEG, ['-v', 'error', ...timeArgs(file), '-i', file, '-map', `0:${s.index}`, '-f', 'srt', 'pipe:1'], { timeoutMs: readTimeout(file) })));
          // PGS/DVD captions are pictures, but their display/clear times are still exact references.
          // Read just those times: no OCR, additional subtitle download or video re-encode is needed.
          const data = JSON.parse((await run(FFPROBE, ['-v', 'error', '-select_streams', String(s.index), '-show_frames',
            '-show_entries', 'subtitle=pts_time,start_display_time,end_display_time,num_rects', '-of', 'json', file],
          { maxBytes: 8 * 1024 * 1024, timeoutMs: readTimeout(file) })).toString());
          const picture = info.streams.find((v) => v.codec_type === 'video' && !v.disposition?.attached_pic);
          return bitmapCues(data.frames || [], Number(picture?.start_time) || 0);
        },
      });
    }
  }
  const stem = path.basename(video, path.extname(video)).toLowerCase();
  let entries = [];
  try { entries = fs.readdirSync(path.dirname(video)); } catch { /* folder gone */ }
  for (const e of entries) {
    const full = path.join(path.dirname(video), e);
    const l = e.toLowerCase();
    if (!l.startsWith(`${stem}.`) || !l.endsWith('.srt') || keyOf(full) === keyOf(srt)) continue;
    const sibling = entryFor(full);
    if (!sibling?.trusted && !checkedAgainstVideo(sibling)) continue;
    refs.push({ label: `${sibling.trusted ? 'extracted' : 'checked'} ${e.slice(stem.length + 1, -4)} subtitles`, load: async () => parseCues(decode(await fs.promises.readFile(full), full)) });
  }
  // 3. Subtitles that came with the release (Subs/<video name>/*.srt, or Subs/*.srt next to a single film).
  for (const file of releaseSubtitles(video, entries).slice(0, 3)) {
    if (keyOf(file) === keyOf(srt)) continue;
    refs.push({ label: 'release subtitles', load: async () => parseCues(decode(await fs.promises.readFile(file), file)) });
  }
  return refs;
}

function releaseSubtitles(video, siblings) {
  const dir = path.dirname(video);
  const stem = path.basename(video, path.extname(video)).toLowerCase();
  const subs = siblings.find((e) => e.toLowerCase() === 'subs');
  if (!subs) return [];
  const list = (d) => { try { return fs.readdirSync(d).filter((e) => /\.srt$/i.test(e) && !/forced/i.test(e)).map((e) => path.join(d, e)); } catch { return []; } };
  let own = null;
  try { own = fs.readdirSync(path.join(dir, subs)).find((e) => e.toLowerCase() === stem); } catch { /* not a folder */ }
  let files = own ? list(path.join(dir, subs, own)) : [];
  if (!files.length) {
    const loose = list(path.join(dir, subs));
    const videos = siblings.filter((e) => VIDEO_FILE.test(e)).length;
    files = loose.filter((f) => path.basename(f).toLowerCase().startsWith(stem) || videos === 1);
  }
  // English first, then the longest (full subtitles rather than signs-only tracks).
  const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  return files.sort((a, b) => /eng/i.test(path.basename(b)) - /eng/i.test(path.basename(a)) || size(b) - size(a));
}
const VIDEO_FILE = /\.(mp4|m4v|mkv|mov|webm|avi)$/i;

// Bitmap decoders often report an indefinite end (UINT32_MAX); the next clear/display ends it.
export function bitmapCues(frames, videoStart = 0) {
  const cues = [];
  let pending = null;
  for (const frame of frames) {
    const pts = Number(frame.pts_time);
    if (!Number.isFinite(pts)) continue;
    const start = pts + (Number(frame.start_display_time) || 0) / 1000 - videoStart;
    if (pending) {
      const end = Math.min(start, pending.end);
      if (end > Math.max(0, pending.start) && end - pending.start < 60) cues.push({ start: Math.max(0, pending.start), end });
      pending = null;
    }
    if (Number(frame.num_rects) > 0) {
      const duration = Number(frame.end_display_time);
      pending = { start, end: Number.isFinite(duration) && duration < 3600000 ? pts + duration / 1000 - videoStart : Infinity };
    }
  }
  if (pending && Number.isFinite(pending.end) && pending.end > Math.max(0, pending.start) && pending.end - pending.start < 60) cues.push({ start: Math.max(0, pending.start), end: pending.end });
  return cues;
}

// The MKV/AVI an MP4 copy was made from, when it's still there. Once convert has deleted it, the
// "<name>.subtitles.mks" it saved holds the same subtitle tracks on the same timeline.
function originalOf(file) {
  const stem = path.join(path.dirname(file), path.basename(file, path.extname(file)));
  for (const ext of ['.mkv', '.avi', '.MKV', '.AVI', '.webm']) if (stem + ext !== file && fs.existsSync(stem + ext)) return stem + ext;
  if (fs.existsSync(`${stem}.subtitles.mks`)) return `${stem}.subtitles.mks`;
  return null;
}

// Reference track (10 ms resolution) from cues: 1 while a line is on screen.
function cueTrack(cues) {
  const len = Math.ceil((cues[cues.length - 1].end + 1) / FINE);
  const v = new Float32Array(len);
  for (const c of cues) fillRange(v, c.start / FINE, c.end / FINE, 1);
  return { step: FINE, values: zeroMean(v) };
}

// ---------- speech detection ----------
// Speech-likeness per 10 ms from the main audio track. Every 10 ms, 32 ms of 8 kHz audio is measured:
// loudness inside the voice band (300–3400 Hz) and outside it, how noise-like the voice band is, and how
// strongly the sound repeats at a voice pitch (80–400 Hz). Around each moment these become 18 features,
// such as local loudness and how much it flickers at syllable rate (speech rises and falls 3–8 times a
// second, music and noise much less), and pitch strength and how fast it changes. Each feature is
// standardised within the film, so loud and quiet mixes count the same, and the weights were fitted
// (logistic regression) to when subtitles are on screen in English and Japanese films and series.
const VOICE_WEIGHTS = [0.041, 0.2061, -0.1156, 0.1071, 0.1554, 0.3547, -0.2293, -0.0965, 0.1096, -0.0631, 0.2118, 0.2982,
  0.3047, 0.3715, 0.2236, 0.4112, 0.0998, -0.1165];
const VOICE_BIAS = 0.2734;
const RATE = 8000;
const WIN = 256;             // 32 ms
const HOP = RATE * FINE;     // 10 ms

// Centred moving average over ±w samples (shorter at the edges).
function smooth(x, w) {
  const n = x.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + x[i];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - w); const b = Math.min(n, i + w + 1); out[i] = (pre[b] - pre[a]) / (b - a); }
  return out;
}
const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
// log10, scaled so the film's 10th–90th percentile spans 0–1.
function level(x) {
  const out = Float64Array.from(x, (v) => Math.log10(v + 1e-9));
  const sorted = Float64Array.from(out).sort();
  const lo = percentile(sorted, 0.1);
  const span = Math.max(1e-3, percentile(sorted, 0.9) - lo);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / span;
  return out;
}
const map2 = (a, b, f) => Float64Array.from(a, (v, i) => f(v, b[i]));
const rms = (a, b, w) => smooth(map2(a, b, (x, y) => (x - y) ** 2), w).map(Math.sqrt);

// Per-frame measurements → speech-likeness per 10 ms.
export function speechScore({ es, el, eh, flat, harm }) {
  const le = level(es);
  const ll = level(el);
  const lh = level(eh);
  const ratio = Float64Array.from(es, (v, i) => Math.log10(v + 1e-9) - Math.log10(v + el[i] + eh[i] + 1e-9));
  const s5 = smooth(le, 5);
  const s12 = smooth(le, 12);
  const mod = rms(s5, smooth(le, 25), 50);
  const h10 = smooth(harm, 10);
  const le15 = smooth(le, 15);
  const step = Float64Array.from(le, (v, i) => (i ? Math.abs(v - le[i - 1]) : 0));
  const features = [
    le, le15, map2(le, smooth(le, 150), (a, b) => a - b), smooth(ratio, 10), ll, lh, smooth(flat, 10), h10, smooth(harm, 30), mod,
    smooth(step, 10), map2(le15, h10, (a, b) => a * b), rms(smooth(le, 3), s12, 30), rms(s12, smooth(le, 60), 80),
    rms(smooth(harm, 3), smooth(harm, 15), 40), smooth(mod, 50), map2(mod, h10, (a, b) => a * b), map2(le15, smooth(ll, 15), (a, b) => a - b),
  ];
  const n = le.length;
  const logit = new Float64Array(n).fill(VOICE_BIAS);
  features.forEach((f, j) => {
    let s = 0;
    let s2 = 0;
    for (let i = 0; i < n; i++) { s += f[i]; s2 += f[i] * f[i]; }
    const mean = s / n;
    const sd = Math.sqrt(Math.max(0, s2 / n - mean * mean)) + 1e-6;
    const w = VOICE_WEIGHTS[j] / sd;
    for (let i = 0; i < n; i++) logit[i] += (f[i] - mean) * w;
  });
  // Probability, less its average over the surrounding ±1.5 s: the moments speech starts and stops
  // are what pins the timing down, so slow swings between talky and quiet scenes are taken out.
  const p = Float64Array.from(logit, (x) => 1 / (1 + Math.exp(-x)));
  const around = smooth(p, 150);
  return Float32Array.from(p, (v, i) => v - around[i]);
}

// Streams 8 kHz mono PCM into per-frame measurements.
function frameMeter() {
  const ring = new Float32Array(WIN);
  const hann = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  const power = new Float64Array(WIN / 2 + 1);
  const out = { es: [], el: [], eh: [], flat: [], harm: [] };
  let pos = 0;
  let since = 0;
  const measure = () => {
    for (let i = 0; i < WIN; i++) { re[i] = ring[(pos + i) % WIN] * hann[i]; im[i] = 0; }
    fft(re, im, false);
    for (let k = 0; k <= WIN / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
    let es = 0;
    let el = 0;
    let eh = 0;
    let logs = 0;
    for (let k = 1; k < 10; k++) el += power[k];                                     // below 300 Hz
    for (let k = 10; k <= 108; k++) { es += power[k]; logs += Math.log(power[k] + 1e-12); } // voice band
    for (let k = 109; k <= WIN / 2; k++) eh += power[k];                              // above 3400 Hz
    // Autocorrelation of the voice band (inverse transform of its power), strongest at 80–400 Hz pitch.
    for (let k = 0; k < WIN; k++) { const b = k <= WIN / 2 ? k : WIN - k; re[k] = b >= 3 && b <= 108 ? power[b] : 0; im[k] = 0; }
    fft(re, im, true);
    let pitch = 0;
    for (let l = 20; l <= 100; l++) if (re[l] > pitch) pitch = re[l];
    out.es.push(es); out.el.push(el); out.eh.push(eh);
    out.flat.push(Math.exp(logs / 99) / (es / 99 + 1e-12));
    out.harm.push(re[0] > 0 ? pitch / re[0] : 0);
  };
  return {
    push(sample) {
      ring[pos] = sample;
      pos = (pos + 1) % WIN;
      if (++since === HOP) { since = 0; measure(); }
    },
    // Frame i ends at sample (i + 1)·HOP; its centre is half a window earlier.
    done() {
      const lead = Math.round((WIN / 2 - HOP) / HOP);
      const pad = (a) => Float64Array.from([...new Array(lead).fill(a[0] ?? 0), ...a]);
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, pad(v)]));
    },
  };
}

async function voiceTrack(video) {
  const info = await probe(video);
  const streams = info?.streams || [];
  const audios = streams.filter((s) => s.codec_type === 'audio');
  const main = audios.find((a) => a.disposition?.default) || audios[0];
  if (!main) return null;
  const vid = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  // PCM sample 0 is the audio track's first sample; on screen that's its start relative to the picture.
  const lead = (Number(main.start_time) || 0) - (Number(vid?.start_time) || 0);
  const shift = lead + (Number(manualShift(video)) || 0);
  // Dialogue sits in the centre channel of surround mixes.
  const center = /5\.1|7\.1/.test(main.channel_layout || '') ? 'pan=mono|c0=FC,' : '';
  const meter = frameMeter();
  let carry = null;
  await run(FFMPEG, ['-v', 'error', '-i', video, '-map', `0:${main.index}`, '-vn', '-sn', '-dn',
    '-af', `${center}aresample=${RATE}`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], {
    timeoutMs: 20 * 60 * 1000,
    onData: (d) => {
      if (carry) { d = Buffer.concat([carry, d]); carry = null; }
      const usable = d.length & ~1;
      for (let i = 0; i < usable; i += 2) meter.push(d.readInt16LE(i) / 32768);
      if (usable < d.length) carry = d.subarray(usable);
    },
  });
  const measured = meter.done();
  if (measured.es.length < 6000) return null; // under a minute of audio
  const voice = speechScore(measured);
  // Apply the start offset by moving samples so the track is in on-screen time.
  const move = Math.round(shift / FINE);
  let values = voice;
  if (move > 0) { values = new Float32Array(voice.length + move); values.set(voice, move); } else if (move < 0) values = voice.subarray(-move);
  return { step: FINE, values: zeroMean(values) };
}


// ---------- alignment ----------
function fillRange(v, a, b, value) {
  const i0 = Math.max(0, Math.floor(a));
  const i1 = Math.min(v.length - 1, Math.floor(b));
  for (let i = i0; i <= i1; i++) {
    const cover = Math.min(b, i + 1) - Math.max(a, i);
    if (cover > 0) v[i] += value * cover;
  }
}

function zeroMean(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i];
  const mean = sum / v.length;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] - mean;
  return out;
}

// Downsamples a reference track to the coarse bin size.
function coarse(ref) {
  const k = Math.round(BIN / ref.step);
  const out = new Float64Array(Math.ceil(ref.values.length / k));
  for (let i = 0; i < ref.values.length; i++) out[(i / k) | 0] += ref.values[i];
  return out;
}

// Subtitle cue mask. For audio, the part where a line usually lingers after speech ends is trimmed.
function cueMask(cues, ratio, offset, kind) {
  return cues.map((c) => {
    const dur = c.end - c.start;
    const end = kind === 'audio' ? c.end - Math.min(0.4, dur * 0.25) : c.end;
    return { start: c.start * ratio + offset, end: end * ratio + offset };
  });
}

// Peak of the cross-correlation of a cue mask with the coarse reference, and how far it stands
// above every other alignment in range (z: in standard deviations; distinct: against the runner-up
// more than 3 s away).
function correlation(mask, r, lagMax = Math.round(MAX_SHIFT / BIN)) {
  const len = Math.ceil((mask[mask.length - 1].end + 1) / BIN);
  const a = new Float64Array(len);
  for (const c of mask) fillRange(a, c.start / BIN, c.end / BIN, 1);
  let mean = 0;
  for (let i = 0; i < len; i++) mean += a[i];
  mean /= len;
  let norm = 0;
  for (let i = 0; i < len; i++) { a[i] -= mean; norm += a[i] * a[i]; }
  const corr = crossCorrelate(a, r, lagMax);
  let best = 0;
  for (let i = 1; i < corr.values.length; i++) if (corr.values[i] > corr.values[best]) best = i;
  let s = 0;
  let s2 = 0;
  for (const x of corr.values) { s += x; s2 += x * x; }
  const m = s / corr.values.length;
  const sd = Math.sqrt(Math.max(1e-12, s2 / corr.values.length - m * m));
  const away = Math.round(3 / BIN);
  let second = -Infinity;
  for (let i = 0; i < corr.values.length; i++) if (Math.abs(i - best) > away && corr.values[i] > second) second = corr.values[i];
  const peak = corr.values[best];
  return {
    offset: (best + corr.first) * BIN, score: peak / Math.sqrt(norm),
    z: (peak - m) / sd, distinct: (peak - m) / Math.max(1e-12, second - m),
  };
}

const zFloor = (kind) => (kind === 'audio' ? 8 : 10);

// Best single { ratio, offset } mapping subtitle time t to t × ratio + offset, and whether it's trustworthy.
export function align(cues, ref, { kind = 'subtitles', ratios = RATIOS } = {}) {
  const r = coarse(ref);
  const results = ratios.map((ratio) => ({ ratio, ...correlation(cueMask(cues, ratio, 0, kind), r) }));
  // A frame-rate change has to be clearly better than none.
  results.sort((x, y) => y.score - x.score);
  const plain = results.find((x) => x.ratio === 1);
  let pick = results[0];
  if (pick.ratio !== 1 && pick.score < plain.score * 1.15) pick = plain;
  const offset = refine(cues, ref, pick.ratio, pick.offset, kind);
  const confident = pick.z >= zFloor(kind) && pick.distinct >= 1.2;
  return { kind, ratio: pick.ratio, offset, z: pick.z, distinct: pick.distinct, confident, sections: [{ from: 0, offset }], ranked: results };
}

// ---------- sections ----------
// A subtitle made for another cut of the same film (an extra or missing scene, a recap, a longer
// intro, ad breaks, a different studio logo) is right in parts, and each part needs its own shift.
// Every line picks a shift from a grid around the overall match; consecutive lines keep the same one
// unless changing it gains more than SPLIT_COST well-placed lines' worth of overlap. The best choice
// for all lines together is found exactly by dynamic programming (a Viterbi path). Lines also stay in
// their original order. Each part must then stand out on its own, or it is merged into a neighbour.
const STEP = 0.1;            // grid, seconds
const RANGE = 300;           // shifts considered around the overall match, ± seconds
const SPLIT_COST = 10;       // gain a split must bring, in typical well-placed lines
const MIN_LINES = 8;         // shortest part
const PART_Z = 4;              // how clearly a part's own shift must stand out

function integral(ref) {
  const v = ref.values;
  const pre = new Float64Array(v.length + 1);
  for (let i = 0; i < v.length; i++) pre[i + 1] = pre[i] + v[i];
  return (t) => {
    const x = t / ref.step;
    if (x <= 0) return 0;
    if (x >= v.length) return pre[v.length];
    const i = Math.floor(x);
    return pre[i] + (pre[i + 1] - pre[i]) * (x - i);
  };
}

// Splits `cues` (already scaled by `ratio`) into parts with their own shift.
// Returns { value, parts: [{ first, last, offset }] } over cue indices.
export function sectionPath(mask, at, center, { stepCost } = {}) {
  const N = mask.length;
  const K = Math.round((2 * RANGE) / STEP) + 1;
  const lo = center - RANGE;
  const score = (i, k) => at(mask[i].end + lo + k * STEP) - at(mask[i].start + lo + k * STEP);
  // Typical gain of a well-placed line.
  const kc = Math.round(RANGE / STEP);
  const gains = [];
  for (let i = 0; i < N; i++) { const g = score(i, kc); if (g > 0) gains.push(g); }
  gains.sort((a, b) => a - b);
  const typical = gains.length ? gains[gains.length >> 1] : 1;
  const P = (stepCost ?? SPLIT_COST) * typical;

  let prev = new Float64Array(K);
  let cur = new Float64Array(K);
  const back = new Int16Array(N * K);
  const pm = new Float64Array(K);
  const pa = new Int32Array(K);
  for (let k = 0; k < K; k++) prev[k] = score(0, k);
  for (let i = 1; i < N; i++) {
    let m = -Infinity;
    let a = 0;
    for (let k = 0; k < K; k++) { if (prev[k] > m) { m = prev[k]; a = k; } pm[k] = m; pa[k] = a; }
    // A later part may start earlier by at most the gap to the previous line (order is kept).
    const g = Math.max(0, Math.floor((mask[i].start - mask[i - 1].start) / STEP));
    const row = i * K;
    for (let k = 0; k < K; k++) {
      const j = Math.min(K - 1, k + g);
      const stay = prev[k];
      const jump = pm[j] - P;
      if (stay >= jump) { cur[k] = stay + score(i, k); back[row + k] = k; } else { cur[k] = jump + score(i, k); back[row + k] = pa[j]; }
    }
    [prev, cur] = [cur, prev];
  }
  let k = 0;
  for (let j = 1; j < K; j++) if (prev[j] > prev[k]) k = j;
  const path = new Int32Array(N);
  for (let i = N - 1; i >= 0; i--) { path[i] = k; if (i) k = back[i * K + k]; }

  let parts = [];
  for (let i = 0; i < N; i++) {
    if (!parts.length || parts[parts.length - 1].k !== path[i]) parts.push({ first: i, last: i, k: path[i] });
    else parts[parts.length - 1].last = i;
  }
  const total = (p, kk) => { let s = 0; for (let i = p.first; i <= p.last; i++) s += score(i, kk); return s; };
  // How clearly a part's shift stands out among all shifts in range.
  const standout = (p) => {
    const curve = new Float64Array(K);
    for (let kk = 0; kk < K; kk++) curve[kk] = total(p, kk);
    let s = 0;
    let s2 = 0;
    for (const x of curve) { s += x; s2 += x * x; }
    const mean = s / K;
    const sd = Math.sqrt(Math.max(1e-12, s2 / K - mean * mean));
    return (curve[p.k] - mean) / sd;
  };
  // Merge the weakest part into the neighbour that suits its lines best, until every part holds up.
  for (;;) {
    if (parts.length < 2) break;
    let weakest = -1;
    let worst = Infinity;
    for (let j = 0; j < parts.length; j++) {
      const p = parts[j];
      const lines = p.last - p.first + 1;
      const z = lines < MIN_LINES ? -Infinity : standout(p);
      if (z < PART_Z && z < worst) { worst = z; weakest = j; }
    }
    if (weakest < 0) break;
    const p = parts[weakest];
    const left = parts[weakest - 1];
    const right = parts[weakest + 1];
    const into = !right || (left && total(p, left.k) >= total(p, right.k)) ? left : right;
    if (into === left) left.last = p.last; else right.first = p.first;
    parts.splice(weakest, 1);
    // Neighbours that now share a shift become one part.
    parts = parts.reduce((out, q) => {
      const tail = out[out.length - 1];
      if (tail && tail.k === q.k) tail.last = q.last; else out.push(q);
      return out;
    }, []);
  }
  // What the result is worth: overlap of every line, less the cost of each split.
  const value = parts.reduce((sum, p) => sum + total(p, p.k), 0) - P * (parts.length - 1);
  return { value, parts: parts.map((p) => ({ first: p.first, last: p.last, offset: lo + p.k * STEP })) };
}

// Shift of the part a line starting at subtitle time t belongs to.
export function shiftAt(sections, t) {
  let o = sections[0].offset;
  for (const s of sections) if (t >= s.from - 1e-6) o = s.offset; else break;
  return o;
}

// Full alignment: overall match, then parts, then 5 ms refinement of each part.
// Returns { kind, ratio, offset (largest part), sections: [{ from, offset }], z, distinct, confident }.
export function solve(cues, ref, { kind = 'subtitles' } = {}) {
  const base = align(cues, ref, { kind });
  const at = integral(ref);
  const r = coarse(ref);
  const tryRatio = (ratio, center) => {
    const mask = cueMask(cues, ratio, 0, kind);
    const { parts, value } = sectionPath(mask, at, center);
    const sections = parts.map((p) => {
      const sub = cues.slice(p.first, p.last + 1);
      return { from: cues[p.first].start, offset: refine(sub, ref, ratio, p.offset, kind), lines: p.last - p.first + 1 };
    });
    // The whole result, judged like a single shift: the re-timed lines against every other alignment.
    const placed = mask.map((c, i) => { const o = shiftAt(sections, cues[i].start); return { start: c.start + o, end: c.end + o }; });
    const check = correlation(placed, r);
    const main = sections.reduce((a, b) => (b.lines > a.lines ? b : a));
    return {
      kind, ratio, offset: main.offset, sections: sections.map(({ from, offset }) => ({ from, offset })),
      z: check.z, distinct: check.distinct, score: check.score, value,
      confident: Math.abs(check.offset) < 0.5 && check.z >= zFloor(kind) && check.distinct >= 1.2,
    };
  };
  // The likeliest frame rates are each tried with parts; a slow drift must not pass for a staircase of splits.
  const tried = new Set();
  const options = [];
  for (const c of [{ ratio: base.ratio, offset: base.offset }, ...base.ranked.slice(0, 3), base.ranked.find((x) => x.ratio === 1)]) {
    if (tried.has(c.ratio)) continue;
    tried.add(c.ratio);
    options.push(tryRatio(c.ratio, c.offset));
  }
  // Frame rates compete on the same measure: overlap of every line, less the cost of each split.
  const best = options.filter((o) => o.confident).sort((a, b) => b.value - a.value)[0];
  if (best) return best;
  return { ...base, confident: false };
}

// 10 ms refinement around the coarse result, scoring the overlap directly.
// Ties (a plateau) resolve to the middle of the plateau.
function refine(cues, ref, ratio, around, kind) {
  const v = ref.values;
  const pre = new Float64Array(v.length + 1);
  for (let i = 0; i < v.length; i++) pre[i + 1] = pre[i] + v[i];
  const at = (t) => {
    const x = t / ref.step;
    if (x <= 0) return 0;
    if (x >= v.length) return pre[v.length];
    const i = Math.floor(x);
    return pre[i] + (pre[i + 1] - pre[i]) * (x - i);
  };
  const mask = cueMask(cues, ratio, 0, kind);
  const scoreAt = (o) => { let s = 0; for (const c of mask) s += at(c.end + o) - at(c.start + o); return s; };
  const steps = [];
  for (let o = around - 0.2; o <= around + 0.2 + 1e-9; o += 0.005) steps.push({ o, s: scoreAt(o) });
  const top = Math.max(...steps.map((x) => x.s));
  const span = Math.max(...steps.map((x) => Math.abs(x.s))) || 1;
  const near = steps.filter((x) => x.s >= top - span * 0.002);
  return (near[0].o + near[near.length - 1].o) / 2;
}

// c[k] = Σ a[t]·r[t+k] for |k| ≤ lagMax, via FFT.
function crossCorrelate(a, r, lagMax) {
  let n = 1;
  while (n < a.length + r.length) n <<= 1;
  const ar = new Float64Array(n); const ai = new Float64Array(n);
  const rr = new Float64Array(n); const ri = new Float64Array(n);
  ar.set(a); rr.set(r);
  fft(ar, ai, false);
  fft(rr, ri, false);
  for (let i = 0; i < n; i++) { // conj(A)·R
    const re = ar[i] * rr[i] + ai[i] * ri[i];
    const im = ar[i] * ri[i] - ai[i] * rr[i];
    ar[i] = re; ai[i] = im;
  }
  fft(ar, ai, true);
  const lo = -Math.min(lagMax, a.length - 1);
  const hi = Math.min(lagMax, r.length - 1);
  const values = new Float64Array(hi - lo + 1);
  for (let k = lo; k <= hi; k++) values[k - lo] = ar[(k + n) % n] / n;
  return { first: lo, values };
}

const twiddles = new Map();
function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  let tw = twiddles.get(n);
  if (!tw) {
    tw = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) };
    for (let i = 0; i < n / 2; i++) { tw.cos[i] = Math.cos((2 * Math.PI * i) / n); tw.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    twiddles.clear();
    twiddles.set(n, tw);
  }
  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = tw.cos[k * stride];
        const wi = sign * tw.sin[k * stride];
        const i = start + k;
        const j = i + half;
        const tr = re[j] * wr - im[j] * wi;
        const ti = re[j] * wi + im[j] * wr;
        re[j] = re[i] - tr; im[j] = im[i] - ti;
        re[i] += tr; im[i] += ti;
      }
    }
  }
}
