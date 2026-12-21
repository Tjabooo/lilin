// Dub grafting: an anime episode keeps its own video and gains the English dub as one more audio track.
//
// When an anime is downloaded, a dual-audio release of it is fetched beside it (server.js). Once both copies of
// an episode are on the server, this takes the English track out of the dual-audio copy, finds how far apart the
// two copies are by lining up their Japanese audio, and writes the episode again with the dub added (shifted to
// match). The dual-audio copy is then deleted. Copies that don't line up (a different cut, other episode
// lengths) are left as they are: the dual-audio copy stays as a version of its own.
//
// Pure-ish: ffmpeg/ffprobe and a small JSON state file; server.js decides which pairs to try.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';
const RATE = 8000;            // Hz: plenty for lining up speech and music
const FRAME = 80;             // samples per envelope frame (10 ms)
const FPS = RATE / FRAME;
const WINDOW = 150;           // seconds of the episode compared at each point
const REACH = 30;             // seconds either way the dual-audio copy may be shifted
const AGREE = 0.08;           // seconds: both points must give the same shift (else the cuts differ)
const MIN_SCORE = 0.45;       // correlation a match needs to count
const TMP_TAG = '.lilin-tmp'; // convert.js isTempFile: scans skip it

let stateFile = null;
let state = { v: 3, grafted: {}, failed: {}, tries: {}, english: {}, companions: {}, companionFiles: {}, lost: {} };

export function init({ dataDir }) {
  stateFile = path.join(dataDir, 'dub-graft.json');
  try { state = { grafted: {}, failed: {}, tries: {}, english: {}, companions: {}, companionFiles: {}, lost: {}, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* first run */ }
  // v2 (2026-11-21): fetches queued before then lost their episode list and asked for whole seasons. Start over.
  if (!state.v) { state.tries = {}; state.v = 2; save(); }
  // v3 (2026-12-05): the matcher measured loudness on one 10 ms grid, so copies starting half a frame apart could
  // score under MIN_SCORE (JoJo 22: 0.43), and a source cut short read as "score -Infinity". Pairs it refused for
  // not matching get one more try with the overlapping two-grid matcher.
  if (state.v < 3) {
    for (const [k, f] of Object.entries(state.failed)) if (/didn't match/.test(f?.error || '')) delete state.failed[k];
    state.v = 3; save();
  }
}
function save() {
  if (!stateFile) return;
  try { fs.writeFileSync(stateFile, JSON.stringify(state)); } catch (e) { console.warn(`[dub] couldn't save state: ${e.message}`); }
}
const fileKey = (file) => path.resolve(file).toLowerCase();

// This file got a dub grafted into it (so it counts as a dubbed copy).
export const hasGraft = (file) => Boolean(state.grafted[fileKey(file)]);
// Dub fetches per title/season: { at, count }. server.js retries weekly for a while (dubs come out later).
export const tryOf = (key) => state.tries[key] || null;
export function noteTry(key, info) { state.tries[key] = { ...(state.tries[key] || {}), ...info }; save(); }
export const allTries = () => Object.entries(state.tries);
// Downloads a dub fetch added (torrent hash -> when), and the files they brought (by path): copies that are only
// here for their English track, whatever their file names say ("Perfect.Blue...Remux-CiNEPHiLES.mkv" came from
// "[CiNEPHiLES] Perfect Blue ... [Dual-Audio]", 2026-12-08). server.js maps hashes to files while qBittorrent has them.
export function noteCompanion(hash) { if (hash) { state.companions[String(hash).toLowerCase()] = Date.now(); save(); } }
export const isCompanion = (hash) => Boolean(hash && state.companions[String(hash).toLowerCase()]);
export function noteCompanionFile(file) {
  const k = fileKey(file);
  if (state.companionFiles[k]) return false;
  state.companionFiles[k] = true; save(); return true;
}
// Copies that replaced a dubbed copy without bringing the dub along (a quality upgrade swapped a file that had a
// grafted English track, 2026-12-13 Solo Leveling): server.js fetches their dub again even though the season's
// fetch already ran, once per file.
export function noteLost(file) { state.lost[fileKey(file)] = Date.now(); save(); }
export const isLost = (file) => Boolean(state.lost[fileKey(file)]);
export function clearLost(file) { if (state.lost[fileKey(file)]) { delete state.lost[fileKey(file)]; save(); } }
export const isCompanionFile = (file) => Boolean(state.companionFiles[fileKey(file)]);

const pairKey = (target, source) => {
  let size = 0;
  try { size = fs.statSync(source).size; } catch { /* gone */ }
  return `${fileKey(target)}|${fileKey(source)}|${size}`;
};
export const pairFailed = (target, source) => Boolean(state.failed[pairKey(target, source)]);

// Anime files that turned out to carry an English track, whatever their names say: a dual-audio pack's folder and
// files often don't ("[sam] Kuroshitsuji [BD 1080p FLAC]" inside "... [Dual-Audio]"). Keyed by path and size, so a
// replaced file is looked at again. englishOf: true / false, or undefined when not looked at yet.
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
export function englishOf(file) {
  const e = state.english[fileKey(file)];
  return e && e.size === sizeOf(file) ? e.en : undefined;
}
export function noteEnglish(file, tracks) {
  const en = (tracks || []).some((t) => langOf({ tags: { language: t.language, title: t.title } }) === 'en');
  state.english[fileKey(file)] = { en, size: sizeOf(file) };
  return en;
}
// Forget files that are gone (call with every library path now and then).
export function pruneEnglish(files) {
  const keep = new Set(files.map(fileKey));
  let changed = false;
  for (const k of Object.keys(state.english)) if (!keep.has(k)) { delete state.english[k]; changed = true; }
  for (const k of Object.keys(state.companionFiles)) if (!keep.has(k)) { delete state.companionFiles[k]; changed = true; }
  const old = Date.now() - 90 * 24 * 3600 * 1000;
  for (const [h, at] of Object.entries(state.companions)) if (at < old) { delete state.companions[h]; changed = true; }
  if (changed) save();
}
export const saveEnglish = () => save();

// ---- languages ----
const ENGLISH = /^(en|eng|english)$/i;
const JAPANESE = /^(ja|jp|jpn|japanese)$/i;
const langOf = (s) => {
  const tag = String(s.tags?.language || '').trim();
  if (ENGLISH.test(tag)) return 'en';
  if (JAPANESE.test(tag)) return 'ja';
  const title = String(s.tags?.title || s.tags?.name || s.tags?.handler_name || '');
  if (/\benglish\b|\beng\b|\bdub\b/i.test(title)) return 'en';
  if (/\bjapanese\b|\bjpn?\b|\boriginal\b/i.test(title)) return 'ja';
  return tag && !/^und$/i.test(tag) ? tag.toLowerCase() : null;
};

function run(cmd, args, { binary = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true });
    const out = []; let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(binary ? Buffer.concat(out) : Buffer.concat(out).toString('utf8'))
      : reject(new Error(err.trim().split('\n').pop() || `${path.basename(cmd)} exited with ${code}`))));
  });
}

async function probe(file) {
  const json = JSON.parse(await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]));
  const streams = json.streams || [];
  const audio = streams.filter((s) => s.codec_type === 'audio');
  return { duration: Number(json.format?.duration) || 0, streams, audio };
}

// What a file has to offer: its English track and the track to line up by (Japanese, else its first).
export async function audioPlan(file) {
  const info = await probe(file);
  const english = info.audio.find((s) => langOf(s) === 'en') || null;
  const japanese = info.audio.find((s) => langOf(s) === 'ja') || info.audio.find((s) => s !== english) || null;
  return { ...info, english, japanese };
}

// Loudness every 10 ms from `start` for `length` seconds, normalised (mean 0, deviation 1).
async function samplesOf(file, streamIndex, start, length) {
  const raw = await run(FFMPEG, ['-v', 'error', '-ss', String(Math.max(0, start)), '-t', String(length), '-i', file,
    '-map', `0:${streamIndex}`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { binary: true });
  return new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
}

// Loudness per 10 ms step, each measured over 20 ms (SPAN frames), starting `phase` samples in. The overlap keeps two
// copies whose step grids sit half a frame apart comparable: with plain 10 ms blocks a 5 ms offset alone dropped a
// perfect match to a score of 0.37 (the copies' starts fall anywhere between two of our frames).
const SPAN = 2;
function envelope(samples, phase = 0) {
  const width = SPAN * FRAME;
  const n = Math.max(0, Math.floor((samples.length - phase - width) / FRAME) + 1);
  const env = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const from = phase + i * FRAME;
    for (let j = from; j < from + width; j++) sum += samples[j] * samples[j];
    env[i] = Math.log1p(Math.sqrt(sum / width));
  }
  // Changes in loudness, not loudness itself: two masters at different volumes still line up.
  const diff = new Float64Array(Math.max(0, n - 1));
  for (let i = 1; i < n; i++) diff[i - 1] = env[i] - env[i - 1];
  let mean = 0; for (const v of diff) mean += v; mean /= diff.length || 1;
  let dev = 0; for (const v of diff) dev += (v - mean) ** 2; dev = Math.sqrt(dev / (diff.length || 1)) || 1;
  for (let i = 0; i < diff.length; i++) diff[i] = (diff[i] - mean) / dev;
  return diff;
}

// Best lag of a inside b: { lag (frames, with a parabolic fraction), score }, or null when b can't hold a.
function bestLag(a, b) {
  const maxLag = b.length - a.length;
  if (maxLag < 0) return null;
  const scores = new Float64Array(maxLag + 1);
  let best = -Infinity, at = 0;
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * b[i + lag];
    scores[lag] = s / a.length;
    if (scores[lag] > best) { best = scores[lag]; at = lag; }
  }
  let frac = 0;
  if (at > 0 && at < maxLag) {
    const l = scores[at - 1], r = scores[at + 1], d = l - 2 * best + r;
    if (d < 0) frac = 0.5 * (l - r) / d;
  }
  return { lag: at + frac, score: best };
}

// Shift (seconds) such that the source at time t + shift is the target at time t, and how sure (0..1).
// The source is measured on two grids half a frame apart and the better one counts, so wherever the copies' starts
// fall between our 10 ms frames, one grid is within a quarter frame of the target's.
async function shiftAt(target, tTrack, source, sTrack, at) {
  const reach = Math.min(REACH, at);
  const [ta, sb] = await Promise.all([samplesOf(target, tTrack, at, WINDOW), samplesOf(source, sTrack, at - reach, WINDOW + reach + REACH)]);
  const a = envelope(ta);
  if (a.length < FPS * 30) return null;
  let found = null;
  for (const phase of [0, FRAME / 2]) {
    const r = bestLag(a, envelope(sb, phase));
    if (r && (!found || r.score > found.score)) found = { shift: (r.lag + phase / FRAME) / FPS - reach, score: r.score };
  }
  return found || { short: sb.length / RATE };
}

// How far the source copy is from the target, or { error } when they don't line up.
export async function findShift(target, source, tPlan, sPlan) {
  const length = Math.min(tPlan.duration, sPlan.duration);
  if (length < 120) return { error: 'too short to line up' };
  const points = [Math.min(120, length * 0.15), Math.max(length * 0.65, Math.min(120, length * 0.15) + WINDOW)]
    .filter((p) => p + WINDOW <= length + 1);
  if (!points.length) return { error: 'too short to line up' };
  const found = [];
  for (const at of points) {
    const r = await shiftAt(target, tPlan.japanese.index, source, sPlan.japanese.index, at);
    if (r?.short != null) return { error: `the dual-audio copy's audio stops ${Math.round(r.short)} s after ${Math.round(at - Math.min(REACH, at))} s (an unfinished file or a different cut)` };
    if (!r || r.score < MIN_SCORE) return { error: `the audio didn't match at ${Math.round(at)} s (score ${r ? r.score.toFixed(2) : 'none'})` };
    found.push(r);
  }
  if (found.length > 1 && Math.abs(found[0].shift - found[1].shift) > AGREE) {
    return { error: `the copies drift apart (${found.map((f) => f.shift.toFixed(2)).join(' s vs ')} s): a different cut` };
  }
  const shift = found.reduce((n, f) => n + f.shift, 0) / found.length;
  return { shift: Math.round(shift * 1000) / 1000, score: Math.min(...found.map((f) => f.score)) };
}

// Writes target again with source's English track added after its own audio, shifted to line up.
// Returns the temp file; the caller swaps it in (the target may be playing).
async function writeGrafted(target, source, tPlan, sPlan, shift) {
  const ext = path.extname(target);
  const tmp = path.join(path.dirname(target), `${path.basename(target, ext)}${TMP_TAG}-dub${ext}`);
  fs.rmSync(tmp, { force: true });
  const n = tPlan.audio.length;
  // shift > 0: the dub starts later in the source, so skip that much of it; < 0: delay it.
  const seek = shift > 0 ? ['-ss', String(shift)] : [];
  const delay = shift < 0 ? ['-itsoffset', String(-shift)] : [];
  // Only as much of the dub as the episode is long (a longer source would make the episode longer).
  const length = ['-t', String(Math.max(1, tPlan.duration - Math.max(0, -shift)).toFixed(3))];
  const mp4 = /\.(mp4|m4v|mov)$/i.test(ext);
  const args = ['-v', 'error', '-y', '-i', target, ...seek, ...delay, ...length, '-i', source,
    '-map', '0:v?', '-map', '0:a', '-map', '0:s?', ...(mp4 ? [] : ['-map', '0:t?']), '-map', `1:${sPlan.english.index}`, '-map_metadata', '0', '-map_chapters', '0',
    '-c', 'copy', `-c:a:${n}`, 'aac', `-b:a:${n}`, '192k', `-ac:a:${n}`, '2',
    `-metadata:s:a:${n}`, 'language=eng', `-metadata:s:a:${n}`, 'title=English', `-disposition:a:${n}`, '0',
    ...(mp4 ? ['-movflags', '+faststart', '-f', 'mp4'] : ['-f', 'matroska']), tmp];
  try { await run(FFMPEG, args); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  const out = await probe(tmp).catch(() => null);
  if (!out || out.audio.length !== n + 1 || Math.abs(out.duration - tPlan.duration) > 2) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`the new copy came out wrong (${out ? `${out.audio.length} audio tracks, ${Math.round(out.duration)} s` : 'unreadable'})`);
  }
  return tmp;
}

// ---- dub captions ----
// The dual-audio copy's captions for the dub ("English [CC]", "Dubtitles", Crunchyroll's closed captions) say what
// the dub says; the target's English subtitles translate the Japanese and read wrong over the dub (ebi 2026-12-14).
// They're kept beside the target as "<target>.en.dub.srt", shifted like the audio (subtitles.js findDubSidecar).
const TEXT_SUBS = new Set(['ass', 'ssa', 'subrip', 'srt', 'mov_text', 'webvtt', 'text']);
const DUB_CAPTIONS = /dub|\bcc\b|closed.?caption|\bsdh\b|hearing/i;
const stemOf = (file) => path.join(path.dirname(file), path.basename(file, path.extname(file)));
export const captionsPath = (target) => `${stemOf(target)}.en.dub.srt`;
// Every time stamp moved back by `shift` seconds (the source at t + shift is the target at t), never below zero.
export function shiftSrt(text, shift) {
  const ms = Math.round(shift * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return String(text).replace(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})/g, (_, h, m, sec, f) => {
    const t = Math.max(0, ((+h * 60 + +m) * 60 + +sec) * 1000 + +f - ms);
    return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(Math.floor(t / 1000) % 60)},${pad(t % 1000, 3)}`;
  });
}
export function captionStream(streams) {
  return (streams || []).find((s) => s.codec_type === 'subtitle' && TEXT_SUBS.has(s.codec_name) && langOf(s) === 'en'
    && (s.disposition?.hearing_impaired || DUB_CAPTIONS.test(s.tags?.title || '')) && !/signs|songs|forced/i.test(s.tags?.title || '')) || null;
}
async function keepCaptions(target, source, sPlan, shift) {
  const out = captionsPath(target);
  if (fs.existsSync(out)) return false;
  let text = null;
  for (const p of [`${stemOf(source)}.en.dub.srt`, `${stemOf(source)}.en.sdh.srt`, `${stemOf(source)}.en.cc.srt`]) {
    try { text = fs.readFileSync(p, 'utf8'); break; } catch { /* not there */ }
  }
  const stream = text == null ? captionStream(sPlan.streams) : null;
  if (stream) text = await run(FFMPEG, ['-v', 'error', '-i', source, '-map', `0:${stream.index}`, '-c:s', 'srt', '-f', 'srt', '-']);
  if (!text || !/-->/.test(text)) return false;
  fs.writeFileSync(out, shiftSrt(text, shift));
  return true;
}

// Only the dub captions of source, for a target that already has the English dub (grafted before captions were
// kept, or its own English track): lined up by the Japanese audio like a graft. { ok } | { error } | { busy }.
export const hasCaptions = (target) => fs.existsSync(captionsPath(target));
export async function addCaptions(target, source) {
  if (hasCaptions(target)) return { error: 'it already has dub captions' };
  let tPlan, sPlan;
  try { [tPlan, sPlan] = await Promise.all([audioPlan(target), audioPlan(source)]); } catch (e) { return { busy: true, error: e.message }; }
  if (!tPlan.japanese || !sPlan.japanese) return { error: 'no Japanese track to line them up by' };
  const lined = await findShift(target, source, tPlan, sPlan).catch((e) => ({ error: e.message }));
  if (lined.error) return lined;
  const kept = await keepCaptions(target, source, sPlan, lined.shift).catch((e) => { console.warn(`[dub] captions of ${path.basename(source)}: ${e.message}`); return false; });
  if (!kept) return { error: 'no dub captions in it' };
  console.log(`[dub] took the dub captions of ${path.basename(source)} for ${path.basename(target)} (shift ${lined.shift} s)`);
  return { ok: true, shift: lined.shift };
}

// Grafts source's English dub into target. { ok } | { error } (remembered: that pair isn't tried again)
// | { busy } (try again later). beforeSwap(): drop cached copies of the old target.
export async function graft(target, source, { beforeSwap = () => {} } = {}) {
  const fail = (error) => {
    state.failed[pairKey(target, source)] = { error, at: Date.now() };
    save();
    console.warn(`[dub] ${path.basename(source)} → ${path.basename(target)}: ${error}`);
    return { error };
  };
  let tPlan, sPlan;
  try { [tPlan, sPlan] = await Promise.all([audioPlan(target), audioPlan(source)]); } catch (e) { return { busy: true, error: e.message }; }
  if (tPlan.english) return fail('it already has English audio');
  if (!sPlan.english) return fail('the dual-audio copy has no English track');
  if (!tPlan.japanese || !sPlan.japanese) return fail('no Japanese track to line them up by');
  const lined = await findShift(target, source, tPlan, sPlan).catch((e) => ({ error: e.message }));
  if (lined.error) return fail(lined.error);
  let tmp;
  console.log(`[dub] ${path.basename(source)} lines up with ${path.basename(target)} at ${lined.shift} s (match ${lined.score.toFixed(2)})`);
  try { tmp = await writeGrafted(target, source, tPlan, sPlan, lined.shift); } catch (e) { return fail(e.message); }
  const { mtime, atime } = fs.statSync(target);
  try {
    beforeSwap();
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (/EBUSY|EPERM|EACCES/.test(e.code || '')) return { busy: true, error: 'in use' };
    return fail(e.message);
  }
  try { fs.utimesSync(target, atime, mtime); } catch { /* keeps its place in Recently added either way */ }
  const captions = await keepCaptions(target, source, sPlan, lined.shift).catch((e) => { console.warn(`[dub] captions of ${path.basename(source)}: ${e.message}`); return false; });
  state.grafted[fileKey(target)] = { from: path.basename(source), shift: lined.shift, at: Date.now(), captions };
  save();
  console.log(`[dub] added the English dub of ${path.basename(source)} to ${path.basename(target)} (shift ${lined.shift} s, match ${lined.score.toFixed(2)})`);
  return { ok: true, shift: lined.shift };
}

export const _test = { langOf, findShift, shiftSrt, captionStream };
