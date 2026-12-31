// Editor: the owner's video editor (House › Editor). A project is game clips back to back on one
// video track (each trimmed, framed for the project's shape, with its own volume per recorded audio
// track and the camera overlay), plus music lanes: audio files you upload, placed anywhere on the
// timeline, trimmed, faded and turned up or down. Rendering is one ffmpeg pass:
// every part is cut, framed, scaled to the chosen size and frame rate and joined; the music is mixed
// under the clips' sound; NVENC encodes it (x264 when NVENC can't). The copy lands in
// CLIPS_DIR/Edits, so it shows up on the Clips tab like any clip (share, download, trim).
// Who may use it is decided by server.js (the same people who see Clips).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import * as clips from './clips.js';
import { withoutPaths } from './plain-error.js';
import { trackChild } from './load.js';
import { background } from './priority.js';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const CLIPS_DIR = process.env.CLIPS_DIR ? path.resolve(process.env.CLIPS_DIR) : null;

export const ASPECTS = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '4:3': [4, 3], '21:9': [21, 9] };
export const RESOLUTIONS = [720, 1080, 1440, 2160];
// cq for NVENC, crf for x264. best = what camera burn-ins use (visually lossless, see clips.js).
export const QUALITY = { best: { cq: 12, crf: 8, max: '150M' }, high: { cq: 18, crf: 14, max: '80M' }, small: { cq: 25, crf: 21, max: '20M' } };
const PEAKS_PER_SEC = 40;
const MAX_SONG_S = 3 * 3600;

let root = null, cache = null;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const id12 = () => crypto.randomBytes(6).toString('hex');
const ID = /^[a-f0-9]{12}$/;
const CLIP_ID = /^[\w-]{16}$/;

export function initEditor({ dataDir, cacheDir = path.join(dataDir, 'cache') }) {
  root = path.join(dataDir, 'editor');
  cache = path.join(cacheDir, 'editor');
  for (const d of [path.join(root, 'projects'), path.join(root, 'audio'), path.join(cache, 'peaks'), path.join(cache, 'tracks'), path.join(cache, 'proxy')]) fs.mkdirSync(d, { recursive: true });
  pruneUploads().catch(() => {});
  setInterval(() => pruneUploads().catch(() => {}), 3600e3).unref();
  readAudioIndex();
}

// ---------- helpers ----------
const secs = (t) => (Math.round(Number(t) * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '') || '0';
const even = (n) => Math.max(2, 2 * Math.round(n / 2));
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const uid = (v) => (typeof v === 'string' && /^[\w-]{1,24}$/.test(v) ? v : id12());

function run(cmd, args, { signal, onProgress, onLine, bg = true } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    let child;
    try { child = spawn(cmd, args, { windowsHide: true }); } catch (e) { return reject(e); }
    if (signal) {
      const stop = () => child.kill('SIGKILL');
      signal.addEventListener('abort', stop, { once: true });
      child.on('close', () => signal.removeEventListener('abort', stop));
    }
    trackChild(child, cmd, args, 'editor');
    if (bg) background(child);
    const out = [];
    let err = '';
    child.stdout.on('data', (d) => {
      if (onProgress) { const t = String(d).match(/out_time_us=(\d+)/g)?.at(-1); if (t) onProgress(Number(t.slice(12)) / 1e6); }
      else out.push(d);
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); onLine?.(String(d)); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (signal?.aborted) return reject(signal.reason);
      if (code === 0) return resolve(Buffer.concat(out));
      const lines = err.trim().split(/\r?\n/).filter((l) => l && !/^Conversion failed/i.test(l));
      reject(new Error(lines.reverse().find((l) => /error|invalid|cannot|could not|not supported|no such|denied|failed|unable/i.test(l)) || lines[0] || `exit code ${code}`));
    });
  });
}
async function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}

// ---------- projects ----------
const projectFile = (id) => path.join(root, 'projects', `${id}.json`);
const renders = new Map(); // project id -> { ctl, state } while rendering

const TURN = { 90: 'transpose=1,', 180: 'hflip,vflip,', 270: 'transpose=2,' }; // a cut's rotation as ffmpeg filters
// Stacked layout: the camera gets a band across the picture (split = its share of the height) and the
// game fills the rest; zoom/x/y frame the camera inside its band like Fill frames a clip.
export const STACK = { split: 0.4, top: 'cam', zoom: 1, x: 0.5, y: 0.5 };
function blank(name) {
  const now = Date.now();
  return { id: id12(), name: name || 'Untitled edit', created: now, updated: now, aspect: '16:9', res: 1080, fps: 60, quality: 'best', bg: 'blur',
    clipVolume: 1, clipMuted: false, cam: { x: 0.73, y: 0.04, w: 0.24, crop: { l: 0, t: 0, r: 0, b: 0 } }, layout: 'overlay', stack: { ...STACK },
    video: [], lanes: [], render: null };
}
// Everything the page sends is checked and clamped; unknown keys are dropped.
export function cleanProject(p, prev) {
  p = p && typeof p === 'object' ? p : {};
  const crop = p.cam?.crop || {};
  const c = { l: num(crop.l, 0, 0.9, 0), t: num(crop.t, 0, 0.9, 0), r: num(crop.r, 0, 0.9, 0), b: num(crop.b, 0, 0.9, 0) };
  if (c.l + c.r > 0.9) c.r = 0.9 - c.l;
  if (c.t + c.b > 0.9) c.b = 0.9 - c.t;
  return {
    id: prev.id, created: prev.created, updated: Date.now(),
    name: str(p.name, 100) || prev.name || 'Untitled edit',
    aspect: ASPECTS[p.aspect] ? p.aspect : '16:9',
    res: RESOLUTIONS.includes(Number(p.res)) ? Number(p.res) : 1080,
    fps: [24, 30, 60].includes(Number(p.fps)) ? Number(p.fps) : 60,
    quality: QUALITY[p.quality] ? p.quality : 'best',
    bg: p.bg === 'black' ? 'black' : 'blur',
    clipVolume: num(p.clipVolume, 0, 2, 1), clipMuted: Boolean(p.clipMuted),
    saturation: num(p.saturation, 0, 2, 1), // colour for the whole edit; each cut has its own on top (eq=saturation)
    cam: { x: num(p.cam?.x, 0, 1, 0.73), y: num(p.cam?.y, 0, 1, 0.04), w: num(p.cam?.w, 0.05, 1, 0.24), crop: c,
      ...(Number(p.cam?.shape) >= 0.2 && Number(p.cam?.shape) <= 5 && { shape: Number(p.cam.shape) }) },
    layout: p.layout === 'stack' ? 'stack' : 'overlay',
    stack: { split: num(p.stack?.split, 0.2, 0.8, STACK.split), top: p.stack?.top === 'game' ? 'game' : 'cam',
      zoom: num(p.stack?.zoom, 1, 4, 1), x: num(p.stack?.x, 0, 1, 0.5), y: num(p.stack?.y, 0, 1, 0.5) },
    video: (Array.isArray(p.video) ? p.video : []).filter((v) => CLIP_ID.test(v?.clip) || v?.gap === true).slice(0, 300).map((v) => {
      const start = num(v.in, 0, 86400, 0);
      const group = typeof v.group === 'string' && /^[\w-]{1,24}$/.test(v.group) ? { group: v.group } : {};
      // a gap: black, with only the lanes heard, where a clip was deleted from over its separated sound
      if (v.gap === true) return { uid: uid(v.uid), gap: true, clip: '', title: '', game: '', in: start, out: num(v.out, start + 0.05, 86400, start + 1),
        framing: { mode: 'fill', zoom: 1, x: 0.5, y: 0.5 }, volume: 1, tracks: {}, cam: false, saturation: 1, silent: true, ...group };
      return { uid: uid(v.uid), clip: v.clip, title: str(v.title, 160), game: str(v.game, 100), in: start, out: num(v.out, start + 0.05, 86400, start + 1),
        framing: { mode: v.framing?.mode === 'fit' ? 'fit' : 'fill', zoom: num(v.framing?.zoom, 1, 6, 1), x: num(v.framing?.x, 0, 1, 0.5), y: num(v.framing?.y, 0, 1, 0.5) },
        volume: num(v.volume, 0, 2, 1), tracks: cleanTracks(v.tracks), cam: v.cam !== false, saturation: num(v.saturation, 0, 2, 1),
        // quarter turns clockwise, on top of a phone video's own rotation flag; framing is in the turned picture
        ...([90, 180, 270].includes(Number(v.rotate)) && { rotate: Number(v.rotate) }),
        // its sound was separated onto a lane (or its picture replaced): the cut itself is silent
        ...(v.silent === true && { silent: true }),
        // merged cuts share a group id; the editor keeps them together (no effect on the render)
        ...group };
    }),
    lanes: (Array.isArray(p.lanes) ? p.lanes : []).slice(0, 12).map((l, i) => ({
      uid: uid(l?.uid), name: str(l?.name, 40) || `Music ${i + 1}`, volume: num(l?.volume, 0, 2, 1), muted: Boolean(l?.muted),
      items: (Array.isArray(l?.items) ? l.items : []).filter((it) => ID.test(it?.audio) || CLIP_ID.test(it?.clip)).slice(0, 200).map((it) => {
        // a song, or the sound of a clip separated from its picture
        const song = ID.test(it.audio), longest = song ? MAX_SONG_S : 86400;
        const start = num(it.in, 0, longest, 0);
        return { uid: uid(it.uid), ...(song ? { audio: it.audio } : { clip: it.clip, title: str(it.title, 160), tracks: cleanTracks(it.tracks) }),
          at: num(it.at, 0, 86400, 0), in: start, out: num(it.out, start + 0.05, longest, start + 1),
          volume: num(it.volume, 0, 2, 1), fadeIn: num(it.fadeIn, 0, 30, 0), fadeOut: num(it.fadeOut, 0, 30, 0) };
      }),
    })),
    render: prev.render || null,
  };
}
async function readProject(id) {
  if (!ID.test(id)) throw bad('No such project.', 404);
  try { return JSON.parse(await fsp.readFile(projectFile(id), 'utf8')); } catch { throw bad('That project is gone.', 404); }
}
// one volume per recorded track (Game, Friends, You), by its number in the file
function cleanTracks(from) {
  const tracks = {};
  for (const [k, val] of Object.entries(from && typeof from === 'object' ? from : {})) if (/^\d{1,2}$/.test(k)) tracks[k] = num(val, 0, 2, 1);
  return tracks;
}
const withRender = (p) => {
  const r = renders.get(p.id)?.state;
  return r ? { ...p, render: r } : p;
};
export const duration = (p) => p.video.reduce((t, v) => t + (v.out - v.in), 0);
export async function listProjects() {
  const names = await fsp.readdir(path.join(root, 'projects')).catch(() => []);
  const out = [];
  for (const n of names) {
    if (!/^[a-f0-9]{12}\.json$/.test(n)) continue;
    try {
      const p = withRender(JSON.parse(await fsp.readFile(path.join(root, 'projects', n), 'utf8')));
      out.push({ id: p.id, name: p.name, updated: p.updated, created: p.created, aspect: p.aspect, res: p.res, duration: duration(p),
        clips: p.video.filter((v) => !v.gap).length, songs: p.lanes.reduce((n2, l) => n2 + l.items.filter((it) => it.audio).length, 0), cover: p.video.find((v) => v.clip)?.clip || null, render: p.render });
    } catch { /* half-written or broken: skipped */ }
  }
  return out.sort((a, b) => b.updated - a.updated);
}
export async function createProject(body) {
  const p = blank(str(body?.name, 100));
  const start = {}; // the camera place and layout the last edit used
  for (const k of ['cam', 'layout', 'stack']) if (body?.[k] != null) start[k] = body[k];
  if (Array.isArray(body?.clips) || Object.keys(start).length) Object.assign(p, cleanProject({ ...p, ...start, ...(Array.isArray(body?.clips) && { video: body.clips }) }, p));
  await writeJson(projectFile(p.id), p);
  return p;
}
export const getProject = async (id) => withRender(await readProject(id));
export async function saveProject(id, body) {
  const prev = await readProject(id);
  const p = cleanProject(body, prev);
  await writeJson(projectFile(id), p);
  return withRender(p);
}
export async function deleteProject(id) {
  await readProject(id);
  renders.get(id)?.ctl.abort(bad('The project was deleted.'));
  await fsp.rm(projectFile(id), { force: true });
  return { ok: true };
}

// ---------- songs ----------
let audioIndex = null; // id -> { id, url, kind, title, artist, file, duration, state, step, error, at }
const audioIndexFile = () => path.join(root, 'audio.json');
function readAudioIndex() {
  if (audioIndex) return audioIndex;
  try { audioIndex = JSON.parse(fs.readFileSync(audioIndexFile(), 'utf8')); } catch { audioIndex = {}; }
  return audioIndex;
}
let indexWrite = Promise.resolve();
function writeAudioIndex() {
  indexWrite = indexWrite.then(() => writeJson(audioIndexFile(), audioIndex)).catch((e) => console.warn(`[editor] couldn’t save the song list: ${e.message}`));
  return indexWrite;
}
const publicAudio = (a) => ({ id: a.id, kind: a.kind, title: a.title, artist: a.artist, duration: a.duration || 0, state: a.state, step: a.step || '', error: a.error || null, at: a.at });
export const listAudio = () => Object.values(readAudioIndex()).sort((a, b) => b.at - a.at).map(publicAudio);
function audioEntry(id) {
  const a = ID.test(id) && readAudioIndex()[id];
  if (!a) throw bad('That song isn’t here any more.', 404);
  return a;
}
export const getAudio = (id) => publicAudio(audioEntry(id));
export function audioFile(id) {
  const a = audioEntry(id);
  if (a.state !== 'ready' || !a.file) throw bad('That song isn’t ready.', 409);
  return path.join(root, 'audio', a.file);
}
export async function deleteAudio(id) {
  const a = audioEntry(id);
  delete audioIndex[id];
  await writeAudioIndex();
  if (a.file) await fsp.rm(path.join(root, 'audio', a.file), { force: true });
  await fsp.rm(path.join(cache, 'peaks', `a-${id}.json`), { force: true });
  return { ok: true };
}

// Songs are audio files sent from the page (one request: a song is a few MB, and Cloudflare takes up to 100).
const AUDIO_TYPES = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'audio/webm' };
const MAX_SONG_BYTES = 95 * 1024 * 1024;
export const audioType = (file) => AUDIO_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
export async function uploadAudio(req, rawName) {
  const name = str(rawName, 200) || 'Song';
  const ext = path.extname(name).toLowerCase();
  if (!AUDIO_TYPES[ext]) { req.resume(); throw bad('Upload a song: MP3, M4A, AAC, WAV, FLAC, OGG or Opus.'); }
  readAudioIndex();
  const a = { id: id12(), kind: 'file', url: null, title: path.basename(name, ext).replace(/[_]+/g, ' ').trim() || 'Song', artist: '', state: 'working', step: 'Uploading…', at: Date.now() };
  const file = `${a.id}${ext}`, full = path.join(root, 'audio', file);
  const fh = await fsp.open(full, 'w');
  let n = 0;
  try {
    for await (const c of req) { n += c.length; if (n > MAX_SONG_BYTES) throw bad('That file is too big for a song (95 MB at most).', 413); await fh.write(c); }
  } catch (e) { await fh.close(); await fsp.rm(full, { force: true }); throw e; }
  await fh.close();
  try {
    // the length, and a check that ffmpeg can read it at all; artist and title from its tags when it has them
    const out = await run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-select_streams', 'a:0', full], { bg: false });
    const info = JSON.parse(String(out));
    if (!info.streams?.length) throw new Error('no sound');
    const tags = Object.fromEntries(Object.entries(info.format?.tags || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    Object.assign(a, { file, duration: Number(info.format?.duration) || 0, state: 'ready', step: '', title: str(tags.title, 160) || a.title, artist: str(tags.artist, 160) });
  } catch {
    await fsp.rm(full, { force: true });
    throw bad('That file has no sound Lilin can read.');
  }
  audioIndex[a.id] = a;
  await writeAudioIndex();
  peaks(full, `a-${a.id}`).catch(() => {});
  return publicAudio(a);
}

// ---------- waveforms and preview audio ----------
// Loudness peaks, PEAKS_PER_SEC a second, 0–100: what the timeline draws.
const peaking = new Map();
export function peaks(file, key, stream = 'a:0') {
  const out = path.join(cache, 'peaks', `${key}.json`);
  if (peaking.has(out)) return peaking.get(out);
  const job = (async () => {
    try { return JSON.parse(await fsp.readFile(out, 'utf8')); } catch { /* not made yet */ }
    const RATE = 8000, per = RATE / PEAKS_PER_SEC;
    const raw = await run(FFMPEG, ['-hide_banner', '-nostdin', '-v', 'error', '-i', file, '-map', `0:${stream}`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-']);
    const n = Math.floor(raw.length / 2);
    const list = [];
    for (let i = 0; i < n; i += per) {
      let m = 0;
      for (let j = i; j < Math.min(n, i + per); j++) { const v = Math.abs(raw.readInt16LE(j * 2)); if (v > m) m = v; }
      list.push(Math.round(Math.sqrt(m / 32768) * 100)); // square root: quiet passages still show
    }
    const data = { rate: PEAKS_PER_SEC, duration: n / RATE, peaks: list };
    await writeJson(out, data);
    return data;
  })().finally(() => peaking.delete(out));
  peaking.set(out, job);
  return job;
}
export async function clipPeaks(id, track = 0) {
  const t = Math.trunc(num(track, 0, 15, 0));
  return peaks(await clips.clipFile(id), `c-${id}-${t}`, `a:${t}`);
}
// One recorded track of a clip on its own (a stream copy), so the preview can play Game, Friends
// and You at their own volumes; browsers only ever play a video's first audio track.
const extracting = new Map();
export async function clipTrack(id, track) {
  const t = Math.trunc(num(track, 0, 15, 0));
  const src = await clips.clipFile(id);
  const out = path.join(cache, 'tracks', `${id}-${t}.mp4`);
  if (fs.existsSync(out)) return out;
  if (!extracting.has(out)) {
    extracting.set(out, run(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-i', src, '-map', `0:a:${t}`, '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', `${out}.tmp`])
      .then(() => fsp.rename(`${out}.tmp`, out)).finally(() => extracting.delete(out)));
  }
  await extracting.get(out);
  return out;
}

// ---------- clip details for the editor ----------
// trimInfo plus what phone videos need: the picture's size as shown (iPhones store portrait video
// sideways with a rotation flag), whether it's HDR (tone-mapped to normal colour in renders) and
// only the audio tracks ffmpeg can decode (iPhones add a spatial-audio track it can't).
const DECODABLE = /^(aac|opus|mp3|mp2|ac3|eac3|flac|vorbis|alac|pcm_\w+)$/;
const HDR_TRANSFER = /smpte2084|arib-std-b67/;
export const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
export function rotationOf(v) {
  const side = (v?.side_data_list || []).find((d) => d.rotation != null);
  return Number(side?.rotation ?? v?.tags?.rotate ?? 0) || 0;
}
export function playableInBrowsers(v) {
  if (!v) return false;
  if (HDR_TRANSFER.test(v.color_transfer || '')) return false;
  if (v.codec_name === 'h264') return !/10|12|422|444/.test(v.pix_fmt || '');
  return ['av1', 'vp9', 'vp8'].includes(v.codec_name);
}
const infoCache = new Map(); // clip id -> { mtime, info }
async function probeStreams(file) {
  const out = await run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', file], { bg: false });
  return JSON.parse(String(out)).streams || [];
}
export async function mediaInfo(id) {
  const file = await clips.clipFile(id);
  const st = await fsp.stat(file);
  const hit = infoCache.get(id);
  let base = hit?.mtime === st.mtimeMs ? hit.info : null;
  if (!base) {
    const [t, streams] = await Promise.all([clips.trimInfo(id), probeStreams(file)]);
    const v = streams.find((x) => x.codec_type === 'video');
    const audio = streams.filter((x) => x.codec_type === 'audio');
    const rot = rotationOf(v), swap = Math.abs(rot) % 180 === 90;
    base = {
      duration: t.duration, frame: t.frame, exact: t.exact, cam: t.cam, events: t.events,
      width: (swap ? v?.height : v?.width) || t.width, height: (swap ? v?.width : v?.height) || t.height, rotation: rot,
      hdr: HDR_TRANSFER.test(v?.color_transfer || ''), codec: v?.codec_name || null,
      tracks: t.tracks.filter((tr) => DECODABLE.test(audio[tr.index]?.codec_name || '')),
      proxy: !playableInBrowsers(v),
    };
    infoCache.set(id, { mtime: st.mtimeMs, info: base });
  }
  const pr = proxies.get(id);
  const ready = base.proxy && fs.existsSync(proxyPath(id));
  if (base.proxy && !ready && !pr) makeProxy(id, file, base);
  return { ...base, proxyReady: ready, proxyProgress: pr?.progress || 0, proxyError: pr?.error || null };
}
// ---------- preview copies (phone video browsers can't play: HEVC, HDR, 10-bit) ----------
// H.264, short side at most 1080, normal colour. Only for the preview and the Clips tab's player:
// renders and trims always use the original.
const proxies = new Map(); // clip id -> { progress, error } while making (or after it failed)
const proxyPath = (id) => path.join(cache, 'proxy', `${id}.mp4`);
export const previewFile = (id) => (fs.existsSync(proxyPath(id)) ? proxyPath(id) : null);
function makeProxy(id, file, info) {
  const st = { progress: 0, error: null };
  proxies.set(id, st);
  const out = proxyPath(id), tmp = `${out}.tmp.mp4`;
  const vf = [info.hdr ? TONEMAP : null, "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)'", 'format=yuv420p'].filter(Boolean).join(',');
  const args = (enc) => ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats', '-i', file, '-map', '0:v:0',
    ...(info.tracks[0] ? ['-map', `0:a:${info.tracks[0].index}`] : []), '-vf', vf, ...enc, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tmp];
  const onProgress = (t) => { st.progress = Math.min(0.99, t / (info.duration || 1)); };
  (async () => {
    await fsp.mkdir(path.dirname(out), { recursive: true });
    try { await run(FFMPEG, args(['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', '0']), { onProgress }); }
    catch { await run(FFMPEG, args(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22']), { onProgress }); }
    await fsp.rename(tmp, out);
    proxies.delete(id);
  })().catch((e) => { st.error = withoutPaths(e.message); fsp.rm(tmp, { force: true }).catch(() => {}); console.warn(`[editor] preview copy of ${id} failed: ${e.message}`); });
}

// ---------- uploads (Clips › Uploads) ----------
// Videos from a phone, sent in pieces (Cloudflare takes 100 MB a request at most) into
// CLIPS_DIR/Uploads/.lilin-upload-<id>/ (a dot-folder: not a clip yet), then moved in whole.
const UPLOAD_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);
const CHUNK = 16 * 1024 * 1024;
const MAX_UPLOAD = 40 * 1024 ** 3;
const uploadsDir = () => path.join(CLIPS_DIR, 'Uploads');
const partDir = (id) => path.join(uploadsDir(), `.lilin-upload-${id}`);
export async function startUpload(body) {
  if (!CLIPS_DIR) throw bad('Set CLIPS_DIR first.');
  const name = str(body?.name, 200) || 'Video';
  const size = Number(body?.size);
  const ext = path.extname(name).toLowerCase() || (/quicktime/.test(String(body?.type)) ? '.mov' : '.mp4');
  if (!UPLOAD_EXT.has(ext)) throw bad('Upload a video: MP4, MOV, WebM or MKV.');
  if (!(size > 0) || size > MAX_UPLOAD) throw bad('That video is too big (40 GB at most).');
  await fsp.mkdir(uploadsDir(), { recursive: true });
  try {
    const fsInfo = await fsp.statfs(uploadsDir());
    if (fsInfo.bavail * fsInfo.bsize < size + 2 * 1024 ** 3) throw bad('There isn’t room for that video on the clips drive.', 507);
  } catch (e) { if (e.status) throw e; }
  const id = crypto.randomBytes(16).toString('hex');
  await fsp.mkdir(partDir(id), { recursive: true });
  await fsp.writeFile(path.join(partDir(id), 'data'), '');
  await writeJson(path.join(partDir(id), 'meta.json'), { name, size, ext, at: Date.now() });
  return { id, offset: 0, chunkSize: CHUNK };
}
async function uploadMeta(id) {
  if (!/^[a-f0-9]{32}$/.test(id) || !CLIPS_DIR) throw bad('No such upload.', 404);
  try { return JSON.parse(await fsp.readFile(path.join(partDir(id), 'meta.json'), 'utf8')); } catch { throw bad('That upload is gone. Start it again.', 404); }
}
export async function uploadStatus(id) {
  const m = await uploadMeta(id);
  if (m.clip) return { offset: m.size, size: m.size, done: true, clip: m.clip, title: m.title };
  return { offset: (await fsp.stat(path.join(partDir(id), 'data'))).size, size: m.size, done: false };
}
const appending = new Set();
export async function appendUpload(id, offset, req) {
  const m = await uploadMeta(id);
  if (m.clip) { req.resume(); return { offset: m.size }; }
  if (appending.has(id)) { req.resume(); throw bad('A piece of this upload is still arriving.', 409); }
  appending.add(id);
  const data = path.join(partDir(id), 'data');
  let have = 0;
  try {
    have = (await fsp.stat(data)).size;
    if (offset !== have) { req.resume(); return { offset: have }; } // the page resends from here
    const fh = await fsp.open(data, 'a');
    let n = 0;
    try {
      for await (const c of req) {
        n += c.length;
        if (n > CHUNK + 65536 || have + n > m.size) throw bad('That piece is too big.', 413);
        await fh.write(c);
      }
    } finally { await fh.close(); }
    return { offset: have + n };
  } catch (e) {
    await fsp.truncate(data, have).catch(() => {}); // a half piece is dropped; the page sends it again
    throw e;
  } finally { appending.delete(id); }
}
export async function finishUpload(id) {
  const m = await uploadMeta(id);
  if (m.clip) return { clip: m.clip, title: m.title };
  const data = path.join(partDir(id), 'data');
  if ((await fsp.stat(data)).size !== m.size) throw bad('The upload isn’t complete yet.', 409);
  const stem = path.basename(m.name, path.extname(m.name)).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[ .]+$/, '').slice(0, 100) || 'Video';
  let name = `${stem}${m.ext}`;
  for (let i = 2; fs.existsSync(path.join(uploadsDir(), name)); i++) name = `${stem} ${i}${m.ext}`;
  await fsp.rename(data, path.join(uploadsDir(), name));
  const rel = `Uploads/${name}`;
  const clip = (await clips.scan(true)).find((c) => c.rel === rel) || null;
  Object.assign(m, { clip: clip?.id || null, title: clip?.title || stem, done: Date.now() });
  await writeJson(path.join(partDir(id), 'meta.json'), m);
  if (clip) mediaInfo(clip.id).catch(() => {}); // starts the preview copy straight away when it needs one
  return { clip: m.clip, title: m.title };
}
export async function cancelUpload(id) {
  await uploadMeta(id).catch(() => null);
  if (/^[a-f0-9]{32}$/.test(id) && CLIPS_DIR) await fsp.rm(partDir(id), { recursive: true, force: true });
  return { ok: true };
}
// uploads left half-way for two days, and finished ones after an hour, are cleared away
export async function pruneUploads() {
  if (!CLIPS_DIR) return;
  for (const n of await fsp.readdir(uploadsDir()).catch(() => [])) {
    if (!n.startsWith('.lilin-upload-')) continue;
    const dir = path.join(uploadsDir(), n);
    let m = null;
    try { m = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8')); } catch { /* broken */ }
    const age = Date.now() - (m?.done || m?.at || 0);
    if (age > (m?.done ? 3600e3 : 2 * 86400e3)) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- rendering ----------
export function outputSize(aspect, res) {
  const [a, b] = ASPECTS[aspect] || ASPECTS['16:9'];
  return a >= b ? { w: even((res * a) / b), h: even(res) } : { w: even(res), h: even((res * b) / a) };
}
// Fill: the part of the clip that's shown, in clip pixels. zoom 1 = the biggest piece of the
// project's shape that fits; x, y slide it across what's left (0.5 = centred).
export function fillCrop(sw, sh, ratio, { zoom = 1, x = 0.5, y = 0.5 } = {}) {
  let w = sw / sh > ratio ? sh * ratio : sw, hgt = sw / sh > ratio ? sh : sw / ratio;
  w = Math.min(sw, even(w / zoom)); hgt = Math.min(sh, even(hgt / zoom));
  return { w, h: hgt, x: Math.round(((sw - w) * x) / 2) * 2, y: Math.round(((sh - hgt) * y) / 2) * 2 };
}
// Stacked layout: the bands in output pixels, and the part of the camera its band shows (camera pixels:
// the project's crop first, then Fill with the stack's zoom and position).
export function stackBoxes(p, W, H) {
  const st = p.stack || STACK;
  const camH = Math.min(H - 2, even(H * st.split)), gameH = H - camH;
  return st.top === 'game' ? { camY: gameH, camH, gameY: 0, gameH } : { camY: 0, camH, gameY: camH, gameH };
}
export function stackCamCrop(p, cam, ratio) {
  const c = p.cam?.crop || {}, st = p.stack || STACK;
  const px = Math.min(2 * Math.floor(((c.l || 0) * cam.width) / 2), cam.width - 2), py = Math.min(2 * Math.floor(((c.t || 0) * cam.height) / 2), cam.height - 2);
  const pw = Math.min(even(cam.width * (1 - (c.l || 0) - (c.r || 0))), cam.width - px), ph = Math.min(even(cam.height * (1 - (c.t || 0) - (c.b || 0))), cam.height - py);
  const f = fillCrop(pw, ph, ratio, st);
  return { w: f.w, h: f.h, x: px + f.x, y: py + f.y };
}
// the stretch of the clip the camera covers, in camera seconds (null = none worth showing)
export function camSpan(v, cam) {
  const a = Math.max(0, v.in - cam.offset), b = Math.min(cam.duration, v.out - cam.offset);
  return b - a > 0.05 ? { a, b } : null;
}
const NORM = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS';
// A clip's sound at `vol`: the mix as recorded, or its separate tracks at their own volumes. Adds what it
// needs to the graph and returns the chain so far (more filters go after it); null = nothing to hear.
function clipSound(graph, k, s, volumes, vol, name) {
  const tracks = s.tracks || [];
  const own = tracks.filter((t) => !t.mix);
  const mix = tracks.find((t) => t.mix);
  const custom = own.some((t) => (volumes?.[t.index] ?? 1) !== 1);
  if (!tracks.length || vol === 0) return null;
  if ((mix && !custom) || own.length <= 1) {
    const t = mix && !custom ? mix : own[0] || tracks[0];
    return `[${k}:a:${t.index}]${NORM},volume=${secs(vol * (t.mix ? 1 : volumes?.[t.index] ?? 1))}`;
  }
  const live = own.filter((t) => (volumes?.[t.index] ?? 1) > 0);
  if (!live.length) return null;
  live.forEach((t) => graph.push(`[${k}:a:${t.index}]${NORM},volume=${secs(volumes?.[t.index] ?? 1)}[${name}_${t.index}]`));
  return `${live.map((t) => `[${name}_${t.index}]`).join('')}amix=inputs=${live.length}:duration=longest:normalize=0,volume=${secs(vol)}`;
}
// The whole ffmpeg command for a project. sources: clip id -> { file, width, height, tracks, cam, camFile };
// songs: song id -> file. Pure, so the tests can read the graph.
// How colourful a cut renders: the edit's saturation times the cut's own (1 = as recorded, 0 = grey, 2 = double).
export const clipSaturation = (p, v) => Math.max(0, Math.min(3, (p.saturation ?? 1) * (v.saturation ?? 1)));
export function planRender(p, sources, songs, out, encoder) {
  const { w: W, h: H } = outputSize(p.aspect, p.res);
  const args = ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats'];
  const graph = [];
  let inputs = 0;
  const input = (file, from, len) => { args.push('-ss', secs(from), '-t', secs(len), '-i', file); return inputs++; };
  const lane = p.clipMuted ? 0 : p.clipVolume;
  let total = 0;
  p.video.forEach((v, i) => {
    if (v.gap) {
      const len = secs(v.out - v.in);
      graph.push(`color=c=black:s=${W}x${H}:r=${p.fps}:d=${len},scale=out_range=tv,format=yuv420p,setsar=1,setpts=PTS-STARTPTS[v${i}]`);
      graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${len},asetpts=PTS-STARTPTS[a${i}]`);
      total += v.out - v.in;
      return;
    }
    const s = sources[v.clip];
    if (!s) throw bad(`“${v.title || 'A clip'}” isn’t in Clips any more. Remove it from the timeline.`);
    const len = v.out - v.in;
    const k = input(s.file, v.in, len);
    // stacked: the game fills its band and the camera the other; a cut without camera fills the picture
    const span = v.cam && s.cam && s.camFile ? camSpan(v, s.cam) : null;
    const bands = p.layout === 'stack' && span ? stackBoxes(p, W, H) : null;
    const GW = W, GH = bands ? bands.gameH : H;
    // picture: framed, scaled, camera on top, then one frame rate and limited range for everyone
    const sat = clipSaturation(p, v);
    const start = `[${k}:v:0]setpts=PTS-STARTPTS,${s.hdr ? `${TONEMAP},` : ''}${Math.abs(sat - 1) > 0.005 ? `eq=saturation=${sat.toFixed(3)},` : ''}${TURN[v.rotate] || ''}`;
    if (v.framing.mode === 'fill') {
      const side = v.rotate % 180 === 90;
      const c = fillCrop(side ? s.height : s.width, side ? s.width : s.height, GW / GH, v.framing);
      graph.push(`${start}crop=${c.w}:${c.h}:${c.x}:${c.y},scale=${GW}:${GH}:flags=lanczos,setsar=1[p${i}]`);
    } else if (p.bg === 'black') {
      graph.push(`${start}scale=${GW}:${GH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${GW}:${GH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[p${i}]`);
    } else {
      const bw = even(GW / 8), bh = even(GH / 8);
      graph.push(`${start}split[f${i}][b${i}]`);
      graph.push(`[b${i}]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},gblur=sigma=6,eq=brightness=-0.06,scale=${GW}:${GH}:flags=bilinear[bb${i}]`);
      graph.push(`[f${i}]scale=${GW}:${GH}:force_original_aspect_ratio=decrease:flags=lanczos[ff${i}]`);
      graph.push(`[bb${i}][ff${i}]overlay=(W-w)/2:(H-h)/2,setsar=1[p${i}]`);
    }
    let last = `p${i}`;
    if (bands) {
      // the camera in its band, frozen on its first/last frame where it didn't record (a second or so at the edges)
      const { a, b } = span;
      const c = input(s.camFile, a, b - a);
      const cr = stackCamCrop(p, s.cam, W / bands.camH);
      graph.push(`[${c}:v:0]setpts=PTS-STARTPTS,crop=${cr.w}:${cr.h}:${cr.x}:${cr.y},scale=${W}:${bands.camH}:flags=lanczos,setsar=1,`
        + `tpad=start_duration=${secs(Math.max(0, s.cam.offset - v.in))}:start_mode=clone:stop_duration=${secs(len)}:stop_mode=clone,trim=duration=${secs(len)},format=yuv420p[c${i}]`);
      graph.push(`[p${i}]format=yuv420p[g${i}]`);
      graph.push(`${(p.stack || STACK).top === 'game' ? `[g${i}][c${i}]` : `[c${i}][g${i}]`}vstack=inputs=2[pc${i}]`);
      last = `pc${i}`;
    } else if (span) {
      const { a, b } = span;
      const box = clips.planOverlay(p.cam, { width: W, height: H }, s.cam);
      const c = input(s.camFile, a, b - a);
      const crop = box.crop ? `crop=${box.crop.w}:${box.crop.h}:${box.crop.x}:${box.crop.y},` : '';
      graph.push(`[${c}:v:0]setpts=PTS-STARTPTS+${secs(Math.max(0, s.cam.offset - v.in))}/TB,${crop}scale=${box.w}:${box.h}:flags=lanczos[c${i}]`);
      graph.push(`[${last}][c${i}]overlay=${box.x}:${box.y}:eof_action=pass:repeatlast=0[pc${i}]`);
      last = `pc${i}`;
    }
    graph.push(`[${last}]fps=${p.fps},scale=out_range=tv,format=yuv420p,tpad=stop_mode=clone:stop_duration=${secs(len)},trim=duration=${secs(len)},setpts=PTS-STARTPTS[v${i}]`);
    // sound: its own, or silence when it has none or it was separated from the picture
    const sound = v.silent ? null : clipSound(graph, k, s, v.tracks, v.volume * lane, `t${i}`);
    graph.push(sound ? `${sound},apad,atrim=duration=${secs(len)},asetpts=PTS-STARTPTS[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${secs(len)},asetpts=PTS-STARTPTS[a${i}]`);
    total += len;
  });
  if (!p.video.length) throw bad('Put a clip on the timeline first.');
  graph.push(`${p.video.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${p.video.length}:v=1:a=1[vcat][acat]`);
  // the lanes: each song or separated clip sound placed at its spot, faded, cut off where the video ends
  const music = [];
  for (const l of p.lanes) {
    if (l.muted || l.volume === 0) continue;
    for (const it of l.items) {
      if (it.at >= total - 0.05 || it.volume === 0) continue;
      const clip = it.clip ? sources[it.clip] : null;
      if (it.clip && !clip) throw bad(`The sound of “${it.title || 'a clip'}” isn’t in Clips any more. Remove it from the timeline.`);
      const file = clip ? clip.file : songs[it.audio];
      if (!file || (clip && !clip.tracks?.length)) continue;
      const full = it.out - it.in, len = Math.min(full, total - it.at);
      const k = input(file, it.in, len);
      let f = clip ? clipSound(graph, k, clip, it.tracks, it.volume * l.volume, `s${music.length}`) : `[${k}:a:0]${NORM},volume=${secs(it.volume * l.volume)}`;
      if (!f) continue; // every track of it is turned down
      if (it.fadeIn > 0) f += `,afade=t=in:st=0:d=${secs(Math.min(it.fadeIn, full))}`;
      if (it.fadeOut > 0) f += `,afade=t=out:st=${secs(Math.max(0, full - it.fadeOut))}:d=${secs(Math.min(it.fadeOut, full))}`;
      graph.push(`${f},adelay=${Math.round(it.at * 1000)}:all=1[m${music.length}]`);
      music.push(`[m${music.length}]`);
    }
  }
  if (music.length) graph.push(`[acat]${music.join('')}amix=inputs=${music.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.97:level=0[aout]`);
  else graph.push('[acat]alimiter=limit=0.97:level=0[aout]');
  const q = QUALITY[p.quality] || QUALITY.best;
  const video = encoder === 'nvenc'
    ? ['-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', String(q.cq), '-b:v', '0', '-maxrate', q.max, '-bufsize', q.max.replace(/\d+/, (n) => String(n * 2)), '-profile:v', 'high']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(q.crf), '-profile:v', 'high'];
  args.push('-filter_complex', graph.join(';'), '-map', '[vcat]', '-map', '[aout]', ...video, '-pix_fmt', 'yuv420p', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '320k', '-metadata', `title=${p.name}`, '-movflags', '+faststart', '-t', secs(total), out);
  return { args, total, width: W, height: H };
}

let queue = Promise.resolve(); // one render at a time: they share the GPU and the CPU decoding AV1
export async function startRender(id) {
  if (!CLIPS_DIR) throw bad('Set CLIPS_DIR first: renders go to its Edits folder.');
  const p = await readProject(id);
  if (!p.video.length) throw bad('Put a clip on the timeline first.');
  renders.get(id)?.ctl.abort(bad('Replaced by a newer render.'));
  const ctl = new AbortController();
  const state = { state: 'queued', progress: 0, at: Date.now(), error: null, title: null, clip: null, encoder: null };
  const entry = { ctl, state };
  renders.set(id, entry);
  const job = queue.then(async () => {
    ctl.signal.throwIfAborted();
    state.state = 'working';
    return renderProject(p, state, ctl.signal);
  });
  queue = job.catch(() => {});
  job.then((r) => Object.assign(state, { state: 'done', progress: 1, title: r.title, clip: r.clip, at: Date.now() }))
    .catch((e) => Object.assign(state, { state: ctl.signal.aborted && /newer|cancel|deleted/i.test(e.message) ? 'cancelled' : 'failed', error: withoutPaths(e.message), at: Date.now() }))
    .finally(async () => {
      if (renders.get(id) !== entry) return;
      renders.delete(id);
      try { const cur = await readProject(id); cur.render = state; await writeJson(projectFile(id), cur); } catch { /* deleted meanwhile */ }
    });
  return state;
}
export function cancelRender(id) {
  const r = renders.get(id);
  if (!r) throw bad('Nothing is rendering.', 409);
  r.ctl.abort(bad('Render cancelled.'));
  return { ok: true };
}
async function renderProject(p, state, signal) {
  const sources = {};
  for (const v of p.video) {
    if (v.gap || sources[v.clip]) continue;
    let info;
    try { info = await mediaInfo(v.clip); } catch { throw bad(`“${v.title || 'A clip'}” isn’t in Clips any more. Remove it from the timeline.`); }
    sources[v.clip] = { file: await clips.clipFile(v.clip), width: info.width, height: info.height, tracks: info.tracks, cam: info.cam, hdr: info.hdr,
      camFile: info.cam ? await clips.camFile(v.clip).catch(() => null) : null };
  }
  // clips that are only heard; a missing one stops the render in planRender, unless its lane is muted
  for (const l of p.lanes) for (const it of l.items) {
    if (!it.clip || sources[it.clip]) continue;
    try { sources[it.clip] = { file: await clips.clipFile(it.clip), tracks: (await mediaInfo(it.clip)).tracks }; } catch { /* gone */ }
  }
  const songs = {};
  for (const l of p.lanes) for (const it of l.items) if (it.audio) { try { songs[it.audio] = audioFile(it.audio); } catch { /* gone or still downloading: left out */ } }
  const dir = path.join(CLIPS_DIR, 'Edits');
  await fsp.mkdir(dir, { recursive: true });
  const stem = p.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[ .]+$/, '').slice(0, 100) || 'Edit';
  let name = `${stem}.mp4`;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stem} ${i}.mp4`;
  // a dot-folder: the clip scan skips it, and the rename at the end stays on the same drive
  const work = path.join(dir, `.lilin-render-${id12()}`);
  await fsp.mkdir(work, { recursive: true });
  const tmp = path.join(work, 'out.mp4');
  try {
    const tryWith = async (encoder) => {
      const plan = planRender(p, sources, songs, tmp, encoder);
      state.encoder = encoder;
      await run(FFMPEG, plan.args, { signal, onProgress: (t) => { state.progress = Math.min(0.99, Math.max(0, t / (plan.total || 1))); } });
    };
    const { w, h } = outputSize(p.aspect, p.res);
    if (w > 4096 || h > 4096) await tryWith('x264'); // past what NVENC's H.264 takes
    else {
      try { await tryWith('nvenc'); } catch (e) {
        if (signal.aborted) throw e;
        console.warn(`[editor] NVENC render failed (${e.message}); using x264`);
        state.progress = 0;
        await tryWith('x264');
      }
    }
    signal.throwIfAborted();
    let dest = path.join(dir, name);
    for (let i = 2; fs.existsSync(dest); i++) dest = path.join(dir, (name = `${stem} ${i}.mp4`));
    await fsp.rename(tmp, dest);
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
  }
  const rel = `Edits/${name}`;
  const clip = (await clips.scan(true)).find((c) => c.rel === rel)?.id || null;
  return { title: path.basename(name, '.mp4'), clip };
}

// ---------- HTTP (/api/editor/…) ----------
export async function handle(req, res, p, url, { sendJson, sendVideo, readJson }) {
  let m;
  const post = req.method === 'POST';
  if (p === '/api/editor/projects') return post ? sendJson(res, 200, await createProject(await readJson(req))) : sendJson(res, 200, { projects: await listProjects(), clipsDir: Boolean(CLIPS_DIR) });
  if ((m = p.match(/^\/api\/editor\/projects\/([a-f0-9]{12})$/))) return sendJson(res, 200, post ? await saveProject(m[1], await readJson(req, 2_000_000)) : { ...await getProject(m[1]), canSeparate: true, canGap: true }); // this server keeps separated sound, and gaps
  if ((m = p.match(/^\/api\/editor\/projects\/([a-f0-9]{12})\/delete$/)) && post) return sendJson(res, 200, await deleteProject(m[1]));
  if ((m = p.match(/^\/api\/editor\/projects\/([a-f0-9]{12})\/render$/)) && post) return sendJson(res, 202, await startRender(m[1]));
  if ((m = p.match(/^\/api\/editor\/projects\/([a-f0-9]{12})\/render\/cancel$/)) && post) return sendJson(res, 200, cancelRender(m[1]));
  if (p === '/api/editor/audio') {
    if (post) return sendJson(res, 201, await uploadAudio(req, url.searchParams.get('name')));
    return sendJson(res, 200, { audio: listAudio() });
  }
  if ((m = p.match(/^\/api\/editor\/audio\/([a-f0-9]{12})$/))) return sendJson(res, 200, getAudio(m[1]));
  if ((m = p.match(/^\/api\/editor\/audio\/([a-f0-9]{12})\/delete$/)) && post) return sendJson(res, 200, await deleteAudio(m[1]));
  if ((m = p.match(/^\/api\/editor\/audio\/([a-f0-9]{12})\/file$/))) { const f = audioFile(m[1]); return sendVideo(req, res, f, { headers: { 'Content-Type': audioType(f) } }); }
  if ((m = p.match(/^\/api\/editor\/audio\/([a-f0-9]{12})\/peaks$/))) return sendJson(res, 200, await peaks(audioFile(m[1]), `a-${m[1]}`));
  if ((m = p.match(/^\/api\/editor\/clips\/([\w-]{16})\/info$/))) return sendJson(res, 200, await mediaInfo(m[1]));
  if ((m = p.match(/^\/api\/editor\/clips\/([\w-]{16})\/video$/))) return sendVideo(req, res, previewFile(m[1]) || await clips.clipFile(m[1]));
  if ((m = p.match(/^\/api\/editor\/clips\/([\w-]{16})\/peaks$/))) return sendJson(res, 200, await clipPeaks(m[1], url.searchParams.get('track') || 0));
  if ((m = p.match(/^\/api\/editor\/clips\/([\w-]{16})\/track\/(\d{1,2})$/))) return sendVideo(req, res, await clipTrack(m[1], m[2]));
  if (p === '/api/editor/uploads' && post) return sendJson(res, 201, await startUpload(await readJson(req)));
  if ((m = p.match(/^\/api\/editor\/uploads\/([a-f0-9]{32})(?:\/(finish|cancel))?$/))) {
    if (!post && !m[2]) return sendJson(res, 200, await uploadStatus(m[1]));
    if (post && m[2] === 'finish') return sendJson(res, 200, await finishUpload(m[1]));
    if (post && m[2] === 'cancel') return sendJson(res, 200, await cancelUpload(m[1]));
    if (post) return sendJson(res, 200, await appendUpload(m[1], Number(url.searchParams.get('offset')), req));
  }
  throw bad('Not found.', 404);
}
