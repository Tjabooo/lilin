import { guarded } from './provider-health.js';
// Subtitles via the OpenSubtitles REST API.
// Downloads are saved beside the video as "<name>.<lang>.srt", so each is fetched once
// and is also visible to other players.
import { currentLanguage, tr } from './i18n.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanSubtitle, wantsReference, referenceFits, titleCased, titleKeyOf, looksEnglish } from './subfix.js';
import { tidySigns, SIGN_TAG } from './subsigns.js';
import { unrollCaptions, unshout, fillForeignParts, languageGaps, fillFromFull, markCapsSigns } from './subcaptions.js';
import { decodeSubtitle, normalizeSrt, sidecarLanguage } from './subtitle-text.js';
import { writeStateFile } from './state-file.js';

const API_KEY = process.env.OPENSUBTITLES_API_KEY || '';
const USER = process.env.OPENSUBTITLES_USER || '';
const PASS = process.env.OPENSUBTITLES_PASS || '';
const UA = 'Lilin v1.0';

export const LANG_NAMES = {
  en: 'English', sv: 'Swedish', da: 'Danish', no: 'Norwegian', fi: 'Finnish', is: 'Icelandic',
  de: 'German', nl: 'Dutch', fr: 'French', es: 'Spanish', 'pt-pt': 'Portuguese', 'pt-br': 'Portuguese (Brazil)',
  it: 'Italian', pl: 'Polish', cs: 'Czech', sk: 'Slovak', hu: 'Hungarian', ro: 'Romanian', el: 'Greek',
  tr: 'Turkish', ru: 'Russian', uk: 'Ukrainian', bg: 'Bulgarian', hr: 'Croatian', sr: 'Serbian', sl: 'Slovenian',
  et: 'Estonian', lv: 'Latvian', lt: 'Lithuanian', ar: 'Arabic', he: 'Hebrew', fa: 'Persian', hi: 'Hindi',
  th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', ja: 'Japanese', ko: 'Korean',
  'zh-cn': 'Chinese (Simplified)', 'zh-tw': 'Chinese (Traditional)', ka: 'Georgian', tl: 'Tagalog',
};
const LANGS = (process.env.SUB_LANGS || 'en,sv,da,no,fi,de,nl,fr,es,pt-pt,pt-br,it,pl,ar,tr,ka,tl')
  .split(',').map((s) => s.trim().toLowerCase()).filter((l) => LANG_NAMES[l]);
// A language's name in the viewer's own language where the system knows it.
function langName(code) {
  const viewer = currentLanguage();
  if (viewer === 'en') return LANG_NAMES[code];
  try {
    const [base, region] = code.split('-');
    const tag = code === 'zh-cn' ? 'zh-Hans' : code === 'zh-tw' ? 'zh-Hant' : region && region !== base ? `${base}-${region.toUpperCase()}` : base;
    const name = new Intl.DisplayNames([viewer], { type: 'language' }).of(tag);
    return name && name !== tag ? name[0].toLocaleUpperCase(viewer) + name.slice(1) : LANG_NAMES[code];
  } catch { return LANG_NAMES[code]; }
}
const langList = (codes) => LANGS.filter((c) => codes.has(c)).map((code) => ({ code, name: langName(code) }));
// Every language Lilin looks for (SUB_LANGS), for the default-subtitles setting.
export const subtitleLanguages = () => LANGS.map((code) => ({ code, name: langName(code) }));

export const subtitlesConfigured = () => Boolean(API_KEY);
export const validLang = (l) => Object.hasOwn(LANG_NAMES, String(l || '').toLowerCase());

const fail = (status, message) => Object.assign(new Error(message), { status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- API client ----------
let base = 'https://api.opensubtitles.com/api/v1';
let token = null;
let tokenAt = 0;
let lastCall = 0;
let chain = Promise.resolve();

// Requests are serialized and spaced to stay within the API's rate limits.
function osFetch(endpoint, opts = {}) {
  const run = chain.then(async () => {
    const wait = lastCall + 350 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const key = endpoint === '/login' ? 'sub-login' : endpoint === '/download' ? 'sub-download' : 'sub-search';
    return guarded(key, () => osFetchNow(endpoint, opts));
  });
  chain = run.catch(() => {});
  return run;
}

async function osFetchNow(endpoint, { method = 'GET', body } = {}) {
  if (!API_KEY) throw fail(503, 'Subtitles need an OpenSubtitles API key. Add OPENSUBTITLES_API_KEY to .env and restart.');
  const headers = { 'Api-Key': API_KEY, 'User-Agent': UA, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let r;
  try {
    r = await fetch(base + endpoint, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  } catch {
    throw fail(504, 'Couldn’t reach OpenSubtitles. Check the server’s internet connection.');
  }
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  if (r.status === 401 || r.status === 403) {
    if (endpoint === '/login') throw Object.assign(fail(502, 'OpenSubtitles rejected the login. Check OPENSUBTITLES_USER and OPENSUBTITLES_PASS.'), { providerReason: 'login' });
    // Leave room for the existing one-time token refresh on download.
    const rejected = fail(502, 'OpenSubtitles rejected the API key. Check OPENSUBTITLES_API_KEY in .env.');
    if (endpoint !== '/download' || !token) rejected.providerReason = 'key';
    throw rejected;
  }
  if (r.status === 429) throw fail(429, 'OpenSubtitles is busy. Try again in a few seconds.');
  if (r.status === 406 || (endpoint === '/download' && data.remaining != null && !data.link)) {
    noteDownloadsLeft(data.remaining ?? 0);
    const reset = data.reset_time ? tr(' It resets in {0}.', data.reset_time) : '';
    throw Object.assign(fail(429, `Today’s subtitle download limit is used up.${reset}${USER ? '' : tr(' Adding a free OpenSubtitles login to .env raises it.')}`), { quota: true });
  }
  if (!r.ok) throw fail(502, data.message || `OpenSubtitles responded with ${r.status}.`);
  return data;
}

async function login() {
  if (!USER || !PASS) return;
  if (token && Date.now() - tokenAt < 23 * 3600 * 1000) return; // tokens are valid for 24 h
  const data = await osFetch('/login', { method: 'POST', body: { username: USER, password: PASS } });
  token = data.token || null;
  tokenAt = Date.now();
  if (data.base_url) base = `https://${data.base_url}/api/v1`; // VIP accounts get a different host
}

// Parameters must be sorted and lower-case, or the API responds with a redirect.
function query(params) {
  const q = Object.entries(params)
    .filter(([, v]) => v != null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v).toLowerCase())}`)
    .join('&');
  return `/subtitles?${q}`;
}

// Episodes of a show Lilin has identified are searched by the show's TMDB ID: a title search for "Gotham" S01E02
// also returns Gotham Knights S01E02, and "Doctor Who" three different series.
function searchParams(info, extra = {}) {
  const episode = info.season != null || Boolean(info.tv);
  const show = episode ? info.parentTmdbId || null : null;
  return {
    query: (info.tmdbId && !episode) || show ? null : info.title,
    tmdb_id: !episode ? info.tmdbId : null,
    parent_tmdb_id: show,
    year: episode || info.tmdbId ? null : info.year,
    season_number: episode ? info.season : null,
    episode_number: episode ? info.episode : null,
    type: episode ? 'episode' : 'movie',
    ...extra,
  };
}

// ---------- file hash ----------
// OpenSubtitles hash: file size plus the 64-bit sum of the first and last 64 KB.
export async function movieHash(file) {
  const CHUNK = 65536;
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    if (size < CHUNK * 2) return null;
    const buf = Buffer.alloc(CHUNK * 2);
    await fh.read(buf, 0, CHUNK, 0);
    await fh.read(buf, CHUNK, CHUNK, size - CHUNK);
    let sum = BigInt(size);
    for (let i = 0; i < buf.length; i += 8) sum = (sum + buf.readBigUInt64LE(i)) & 0xFFFFFFFFFFFFFFFFn;
    return sum.toString(16).padStart(16, '0');
  } finally {
    await fh.close();
  }
}

// ---------- local subtitle files ----------
const stem = (file) => path.join(path.dirname(file), path.basename(file, path.extname(file)));
export const sidecarPath = (file, lang) => `${stem(file)}.${lang}.srt`;
// AI translations are saved as "Movie.sv.ai.srt", so what they are stays with the file when it moves.
const autoSidecarPath = (file, lang) => `${stem(file)}.${lang}.ai.srt`;
export const isAutoSidecar = (file) => /\.ai\.srt$/i.test(String(file || ''));
// A track the MP4 conversion is still writing ("Movie.en.lilin-tmp.srt", renamed to "Movie.en.srt" when it's done):
// not subtitles yet, and never to be read, timed or replaced while it's being written.
const isTempSidecar = (name) => /\.lilin-tmp\./i.test(name);
const isAutoUpload = (sub) => Boolean(sub.attributes?.ai_translated || sub.attributes?.machine_translated);
// Written by a person and covers the whole film (foreign-parts files only have the odd line).
const isProperUpload = (sub) => !isAutoUpload(sub) && !sub.attributes?.foreign_parts_only;

// Languages already saved beside a video ("Movie.en.srt", "Movie.sv.forced.srt", ...).
export function localLanguages(file) {
  adoptUntaggedSidecar(file);
  const name = path.basename(file, path.extname(file)).toLowerCase();
  const found = new Set();
  let entries = [];
  try { entries = fs.readdirSync(path.dirname(file)); } catch { return found; }
  for (const e of entries) {
    const lower = e.toLowerCase();
    if (!lower.startsWith(`${name}.`) || !lower.endsWith('.srt') || lower.endsWith('.forced.srt') || isTempSidecar(lower)) continue; // forced: shown while subtitles are off
    const code = lower.slice(name.length + 1, -4).split('.')[0];
    if (LANG_NAMES[code]) found.add(code);
  }
  // The release's own files ("Subs/…/2_English.srt"): taken the first time the language is picked.
  for (const code of releaseLanguages(file)) if (LANGS.includes(code)) found.add(code);
  return found;
}

const cueCount = (p) => { try { return (decodeText(fs.readFileSync(p), sidecarLanguage(p)).match(/-->/g) || []).length; } catch { return 0; } };

// Some releases ship their forced track (only the odd shouted line or sign) as the plain "<stem>.en.srt" and the
// real one as "<stem>.en.2.srt" / "<stem>.en.sdh.srt". When the plain file has under 100 lines and is a small fraction of a full sibling
// (anime fansubs can split typesetting into thousands of cues, so a big ratio alone proves nothing),
// it's renamed to "<stem>.<lang>.forced.srt" and the fullest sibling (non-SDH first) takes the plain name, so every
// reader of sidecarPath() sees the full track. Checked once per file version.
const promoted = new Map(); // exact path -> "size:mtime" already checked
export function promoteFullSidecar(file, lang) {
  const exact = sidecarPath(file, lang);
  let st;
  try { st = fs.statSync(exact); } catch { return exact; }
  const key = `${st.size}:${st.mtimeMs}`;
  if (promoted.get(exact) === key) return exact;
  promoted.set(exact, key);
  const dir = path.dirname(file);
  const prefix = `${path.basename(file, path.extname(file))}.${lang}.`.toLowerCase();
  let siblings = [];
  try {
    siblings = fs.readdirSync(dir).filter((e) => {
      const l = e.toLowerCase();
      return l.startsWith(prefix) && l.endsWith('.srt') && l !== path.basename(exact).toLowerCase() && !isAutoSidecar(e) && !/\.(forced|dub)\./i.test(l) && !isTempSidecar(l);
    });
  } catch { return exact; }
  if (!siblings.length) return exact;
  const own = cueCount(exact);
  const ranked = siblings.map((e) => ({ e, n: cueCount(path.join(dir, e)), sdh: /\.(sdh|cc|hi)\./i.test(e) }))
    .filter((s) => own < 100 && s.n >= 50 && own < s.n * 0.25)
    .sort((a, b) => (a.sdh - b.sdh) || (b.n - a.n));
  if (!ranked.length) return exact;
  const forced = `${stem(file)}.${lang}.forced.srt`;
  if (fs.existsSync(forced)) return exact;
  try {
    fs.renameSync(exact, forced);
    fs.renameSync(path.join(dir, ranked[0].e), exact);
    console.log(`[subtitles] ${path.basename(exact)}: was a forced-only track (${own} lines), now ${ranked[0].e} (${ranked[0].n} lines)`);
  } catch (e) {
    if (!fs.existsSync(exact) && fs.existsSync(forced)) try { fs.renameSync(forced, exact); } catch {}
    console.log(`[subtitles] ${path.basename(exact)}: forced-only swap failed: ${e.message}`);
  }
  try { const s2 = fs.statSync(exact); promoted.set(exact, `${s2.size}:${s2.mtimeMs}`); } catch {}
  return exact;
}

// Release packs often ship "<stem>.srt" with no language in the name (the Day of the Jackal WEB-DL pack: the
// streaming service's own English subtitles, the only ones that translate the Spanish scenes). An English one
// becomes "<stem>.en.srt". A downloaded "<stem>.en.srt" already there moves aside to "<stem>.en.download.srt" when
// the release's file is clearly fuller or translates foreign speech the download only names.
const adopted = new Map(); // bare path -> "size:mtime" already checked
export function adoptUntaggedSidecar(file) {
  const bare = `${stem(file)}.srt`;
  let st;
  try { st = fs.statSync(bare); } catch { return; }
  const key = `${st.size}:${st.mtimeMs}`;
  if (adopted.get(bare) === key) return;
  adopted.set(bare, key);
  let text;
  try { text = decodeText(fs.readFileSync(bare)); } catch { return; }
  const lines = (text.match(/-->/g) || []).length;
  if (lines < 100 || !looksEnglish(text)) return; // forced-only or another language: left alone
  const target = sidecarPath(file, 'en');
  try {
    if (fs.existsSync(target)) {
      // Only when clearly fuller, or when the download leaves foreign speech untranslated ("[IN SPANISH]:") and this doesn't.
      const have = cueCount(target);
      let gaps = 0;
      try { gaps = languageGaps(decodeText(fs.readFileSync(target))); } catch { /* unreadable: fuller wins */ }
      if (lines < have * 1.15 && !(gaps > 0 && languageGaps(text) < gaps && lines >= have * 0.9)) return;
      const aside = `${stem(file)}.en.download.srt`;
      if (fs.existsSync(aside)) return;
      fs.renameSync(target, aside);
    }
    fs.renameSync(bare, target);
    console.log(`[subtitles] ${path.basename(target)}: the release's own English subtitles (${lines} lines, untagged .srt)${fs.existsSync(`${stem(file)}.en.download.srt`) ? ', download kept as .en.download.srt' : ''}`);
  } catch (e) { console.log(`[subtitles] ${path.basename(bare)}: couldn't take the untagged subtitles: ${e.message}`); }
}

export function findSidecar(file, lang) {
  adoptUntaggedSidecar(file);
  const exact = sidecarPath(file, lang);
  if (fs.existsSync(exact)) return promoteFullSidecar(file, lang);
  const prefix = `${path.basename(file, path.extname(file))}.${lang}.`.toLowerCase();
  try {
    // Never the forced track (only the lines in another language): that's shown while subtitles are off.
    const hits = fs.readdirSync(path.dirname(file)).filter((e) => e.toLowerCase().startsWith(prefix) && e.toLowerCase().endsWith('.srt') && !e.toLowerCase().endsWith('.forced.srt') && !isTempSidecar(e));
    // Dub captions (".en.dub.srt") follow the English dub's script: only when nothing else is there.
    const hit = hits.find((e) => !isAutoSidecar(e) && !isDubSidecar(e)) || hits.find((e) => !isAutoSidecar(e)) || hits[0];
    if (hit) return path.join(path.dirname(file), hit);
  } catch { return null; }
  return adoptReleaseSubtitle(file, lang);
}

// ---------- dub captions ----------
// An anime's English dub says other words than the subtitles translated from the Japanese ("Jinwoo, are you still
// asleep?!" vs "You weren't still asleep, were you?"), so English subtitles over the dub read wrong (ebi 2026-12-14).
// Captions written for the dub are kept as "<video>.en.dub.srt" (taken from the dual-audio copy when the dub is
// grafted, src/dub-graft.js, or a "Dubtitles" track at conversion). Crunchyroll's closed captions (".en.sdh.srt",
// "English [CC]") are the dub's captions too, so those count when the video's own audio isn't English.
export const isDubSidecar = (name) => /\.dub\.srt$/i.test(String(name || ''));
export const dubSidecarPath = (file) => `${stem(file)}.en.dub.srt`;
export function findDubSidecar(file) {
  for (const p of [dubSidecarPath(file), `${stem(file)}.en.sdh.srt`, `${stem(file)}.en.cc.srt`]) if (fs.existsSync(p)) return p;
  return null;
}

// ---------- the release's own subtitle files ----------
// Many releases ship their subtitles as files of their own: RARBG's "Subs/<episode>/2_English.srt" (40 languages
// an episode), "Subs/English.srt" next to a film, or a bare "English.srt" in the film's folder. Lilin only used
// them to check timing, and then downloaded other subtitles from OpenSubtitles (seven of a day's twenty downloads
// for one season of a show whose English files sat right there), or showed none once the limit was used up.
// The best file for a language is copied to "<video>.<lang>.srt" the first time that language is looked for.
const RELEASE_CODES = {
  en: ['eng', 'en'], sv: ['swe', 'sv', 'svenska'], da: ['dan', 'dansk'], no: ['nor', 'nob', 'norsk', 'bokmal'], fi: ['fin', 'suomi'],
  is: ['ice', 'isl'], de: ['ger', 'deu', 'deutsch'], nl: ['dut', 'nld'], fr: ['fre', 'fra'], es: ['spa'], it: ['ita'], pl: ['pol'],
  cs: ['cze', 'ces'], sk: ['slo', 'slk'], hu: ['hun'], ro: ['rum', 'ron'], el: ['gre', 'ell'], tr: ['tur'], ru: ['rus'], uk: ['ukr'],
  bg: ['bul'], hr: ['hrv'], sr: ['srp'], sl: ['slv'], et: ['est'], lv: ['lav'], lt: ['lit'], ar: ['ara'], he: ['heb'], fa: ['per', 'fas'],
  hi: ['hin'], th: ['tha'], vi: ['vie'], id: ['ind'], ms: ['may', 'msa'], ja: ['jpn'], ko: ['kor'], ka: ['geo', 'kat'], tl: ['tgl', 'fil'],
};
const releaseWords = (lang) => (RELEASE_CODES[lang] ? [LANG_NAMES[lang].toLowerCase(), ...RELEASE_CODES[lang]] : []);
const VIDEO_NAME = /\.(mkv|mp4|m4v|mov|webm|avi)$/i;
const SUBS_FOLDER = /^(subs?|subtitles?)$/i;
// Subtitle files a release put beside or under a video's folder, as full paths. Files named for the video itself
// ("<video>.en.srt", "<video>.srt") are sidecars already and aren't listed.
function releaseFiles(file) {
  const dir = path.dirname(file);
  const stem = path.basename(file, path.extname(file)).toLowerCase();
  const entries = folderEntries(dir);
  if (!entries.length) return [];
  const srtIn = (d) => { try { return fs.readdirSync(d).filter((e) => /\.srt$/i.test(e) && !isTempSidecar(e)).map((e) => path.join(d, e)); } catch { return []; } };
  // A folder of its own: one video (samples aside). Only then do loose files belong to this video.
  const alone = entries.filter((e) => e.isFile() && VIDEO_NAME.test(e.name) && !/\bsample\b/i.test(e.name)
    && path.basename(e.name, path.extname(e.name)).toLowerCase() !== stem).length === 0;
  const out = [];
  for (const e of entries) {
    if (e.isDirectory() && SUBS_FOLDER.test(e.name)) {
      const sub = path.join(dir, e.name);
      let own = null;
      try { own = fs.readdirSync(sub).find((n) => n.toLowerCase() === stem); } catch { /* unreadable */ }
      if (own) out.push(...srtIn(path.join(sub, own)));
      else out.push(...srtIn(sub).filter((f) => alone || path.basename(f).toLowerCase().startsWith(stem)));
    } else if (alone && e.isFile() && /\.srt$/i.test(e.name) && !isTempSidecar(e.name) && !e.name.toLowerCase().startsWith(`${stem}.`)) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}
// A folder's entries, read again only when the folder changed (the library asks about every video in it).
const folders = new Map(); // dir -> { mtime, entries }
function folderEntries(dir) {
  try {
    const mtime = fs.statSync(dir).mtimeMs;
    const hit = folders.get(dir);
    if (hit && hit.mtime === mtime) return hit.entries;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    folders.set(dir, { mtime, entries });
    if (folders.size > 300) folders.delete(folders.keys().next().value);
    return entries;
  } catch { return []; }
}
const releaseLangOf = (name, lang) => {
  const words = new Set(path.basename(name, path.extname(name)).toLowerCase().split(/[^a-z]+/));
  return releaseWords(lang).some((w) => words.has(w));
};
// Languages the release's own files cover (by their names): shown as saved in the subtitle menu.
export function releaseLanguages(file) {
  const files = releaseFiles(file).map((f) => path.basename(f));
  if (!files.length) return [];
  return Object.keys(RELEASE_CODES).filter((lang) => files.some((f) => !/forced/i.test(f) && releaseLangOf(f, lang)));
}
const releaseChecked = new Map(); // "video|lang" -> folder state already looked at
const sdhShare = (text) => {
  const lines = text.split('\n').filter((l) => l.trim() && !l.includes('-->') && !/^\d+$/.test(l.trim()));
  return lines.length ? lines.filter((l) => /\[[^\]]+\]|\([^)]+\)|^[-\s]*[A-Z][A-Z .']+:/.test(l)).length / lines.length : 0;
};
export function adoptReleaseSubtitle(file, lang) {
  if (!RELEASE_CODES[lang]) return null;
  const dir = path.dirname(file);
  // Looked at once per state of the folders the files can be in (a download may still be adding them).
  const mtime = (d) => { try { return fs.statSync(d).mtimeMs; } catch { return 0; } };
  const stem = path.basename(file, path.extname(file));
  const subs = folderEntries(dir).filter((e) => e.isDirectory() && SUBS_FOLDER.test(e.name)).map((e) => path.join(dir, e.name));
  const state = [dir, ...subs, ...subs.map((d) => path.join(d, stem))].map(mtime).join(':');
  if (state === '0') return null; // no such folder (a Play now video that hasn't arrived)
  const key = `${file}|${lang}`;
  if (releaseChecked.get(key) === state) return null;
  releaseChecked.set(key, state);
  if (releaseChecked.size > 5000) releaseChecked.delete(releaseChecked.keys().next().value);
  const candidates = [];
  for (const f of releaseFiles(file)) {
    if (/forced/i.test(path.basename(f)) || !releaseLangOf(f, lang)) continue;
    let text;
    try { text = decodeText(fs.readFileSync(f), lang); } catch { continue; }
    const lines = (text.match(/-->/g) || []).length;
    // Forced-only files and ones in another language than their name says aren't the subtitles.
    if (lines < 100 || looksEnglish(text) !== (lang === 'en')) continue;
    candidates.push({ f, lines, sdh: /\b(sdh|hi|cc)\b|hearing/i.test(path.basename(f)) ? 1 : sdhShare(text) });
  }
  if (!candidates.length) return null;
  // The full subtitles without sound descriptions first; a file much shorter than the fullest is a partial one.
  const most = Math.max(...candidates.map((c) => c.lines));
  const best = candidates.filter((c) => c.lines >= most * 0.6).sort((a, b) => (a.sdh - b.sdh) || (b.lines - a.lines))[0];
  const target = sidecarPath(file, lang);
  try {
    fs.copyFileSync(best.f, target, fs.constants.COPYFILE_EXCL);
    console.log(`[subtitles] ${path.basename(target)}: the release's own ${LANG_NAMES[lang]} subtitles (${path.relative(dir, best.f)}, ${best.lines} lines)`);
    return target;
  } catch (e) {
    if (e.code === 'EEXIST') return target;
    console.log(`[subtitles] ${path.basename(best.f)}: couldn't take the release's subtitles: ${e.message}`);
    return null;
  }
}

// ---------- available languages ----------
const langCache = new Map(); // key -> { at, codes, proper }
const SIX_HOURS = 6 * 3600 * 1000;

// Searches don't count toward the download quota. Common languages fill the first pages, so a rare one
// can sit many pages in: each round asks only for what's still missing, until a round finds nothing new.
async function collectLanguages(info, found, extra, accept) {
  for (let round = 0; round < LANGS.length; round++) {
    const missing = LANGS.filter((l) => !found.has(l));
    if (!missing.length) break;
    const before = found.size;
    const data = await osFetch(query(searchParams(info, { languages: missing.sort().join(','), ...extra })));
    for (const s of data.data || []) {
      const l = String(s.attributes?.language || '').toLowerCase();
      if (LANG_NAMES[l] && accept(s)) found.add(l);
    }
    if (found.size === before) break;
  }
}

// { codes: every language online, proper: the ones with subtitles written by people }
async function remoteLanguages(info) {
  if (!API_KEY || !info.title) return { codes: new Set(), proper: new Set() };
  const key = JSON.stringify(info);
  const hit = langCache.get(key);
  if (hit && Date.now() - hit.at < SIX_HOURS) return hit;
  const proper = new Set();
  await collectLanguages(info, proper, { ai_translated: 'exclude' }, isProperUpload);
  const codes = new Set(proper);
  await collectLanguages(info, codes, {}, () => true);
  const entry = { at: Date.now(), codes, proper };
  langCache.set(key, entry);
  if (langCache.size > 300) langCache.delete(langCache.keys().next().value);
  return entry;
}

const autoLabelled = (l) => ({ ...l, name: `${l.name} (${tr('auto-translated')})`, auto: true });

// Languages for a local file: saved subtitles plus those available online.
export async function languagesForFile(file, info) {
  const local = localLanguages(file);
  // The video's own text tracks count as saved: choosing one costs no download.
  if (ownTracks) for (const l of await ownTracks.languages(file, info).catch(() => [])) if (LANG_NAMES[l]) local.add(l);
  let problem = null;
  let remote = { codes: new Set(), proper: new Set() };
  try { remote = await remoteLanguages(info); } catch (e) { problem = e.message; }
  const all = new Set([...local, ...remote.codes]);
  return {
    languages: langList(all).map((l) => {
      const saved = local.has(l.code);
      const savedAuto = saved && isAutoSidecar(findSidecar(file, l.code));
      const better = remote.proper.has(l.code);
      // "Not saved" when people's subtitles have turned up: choosing the language then fetches them.
      const entry = { ...l, saved: saved && !(savedAuto && better) };
      return (saved ? savedAuto : true) && !better ? autoLabelled(entry) : entry;
    }),
    ...(problem && { problem }),
    configured: Boolean(API_KEY),
  };
}

// Languages available online for a title that hasn't been downloaded yet.
export async function languagesForTitle(info) {
  const { codes, proper } = await remoteLanguages(info);
  return { languages: langList(codes).map((l) => (proper.has(l.code) ? l : autoLabelled(l))), configured: Boolean(API_KEY) };
}

// ---------- download ----------
const tokens = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));

const releaseSource = (s) => /blu[ ._-]?ray|b[dr]rip/i.test(s) ? 'bluray'
  : /web[ ._-]?(?:dl|rip)|webrip/i.test(s) ? 'web' : /hdtv|pdtv|dsr/i.test(s) ? 'tv' : /dvd/i.test(s) ? 'dvd' : null;

function score(sub, fileTokens, videoName, subtitleName) {
  const a = sub.attributes || {};
  let n = Math.log10((a.download_count || 0) + 1) * 10;
  if (a.moviehash_match === true) n += 1000;                  // exact release match
  // People's subtitles always win, even from another release: the timing check can fix timing, but
  // nothing fixes a machine reading the name "Sinon" as the French word for "otherwise".
  if (isAutoUpload(sub)) n -= 5000;
  if (a.hearing_impaired) n -= 5;                             // prefer regular subtitles
  if (a.foreign_parts_only) n -= 10000;                       // only the odd line: last resort
  for (const t of tokens(`${a.release || ''} ${subtitleName || ''}`)) if (fileTokens.has(t)) n += 15;
  const videoSource = releaseSource(videoName);
  const subSource = releaseSource(`${a.release || ''} ${subtitleName || ''}`);
  if (videoSource && subSource) n += videoSource === subSource ? 80 : -120;
  return n;
}

// The season and episode a subtitle file in a season upload is named for: "Show.S01E05", "Show_S01E05" (fansub names
// join words with underscores, which \b doesn't separate), "Show S01 E05", "Show 1x05". [season, episode] or null.
function episodeOfName(name) {
  const n = String(name || '');
  const m = /(?:^|[^a-z0-9])s(\d{1,2})[ ._-]?e(\d{1,3})(?!\d)/i.exec(n) || /(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?![\dp])/i.exec(n);
  return m ? [m[1], m[2]] : null;
}

// Multi-file uploads can contain an entire season; select the matching file, not just the first one.
export function selectSubtitle(results, file, info, lang) {
  const name = path.basename(file);
  const fileTokens = tokens(name);
  const sameEpisode = (season, episode) => (info.season == null || season == null || Number(season) === info.season)
    && (info.episode == null || episode == null || Number(episode) === info.episode);
  const candidates = [];
  for (const sub of results) {
    const a = sub.attributes || {};
    if (String(a.language || '').toLowerCase() !== lang || !sameEpisode(a.feature_details?.season_number, a.feature_details?.episode_number)) continue;
    if (info.tmdbId && a.feature_details?.tmdb_id && Number(a.feature_details.tmdb_id) !== Number(info.tmdbId)) continue;
    // Another show with a similar name (a title search found it).
    if (info.parentTmdbId && a.feature_details?.parent_tmdb_id && Number(a.feature_details.parent_tmdb_id) !== Number(info.parentTmdbId)) continue;
    for (const entry of a.files || []) {
      const ep = episodeOfName(entry.file_name);
      if (ep && !sameEpisode(ep[0], ep[1])) continue;
      if (entry.file_id) candidates.push({ sub, entry, score: score(sub, fileTokens, name, entry.file_name) });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

const inflight = new Map();
const upgradeChecked = new Map(); // key -> when we last looked for people's subtitles to replace an AI translation
// Returns the path of the saved subtitle, downloading the best match if needed. An AI translation
// is only kept until people's own subtitles turn up.
// pending: the video is still downloading (Play now) and isn't at `file` yet; the subtitles are saved there
// anyway (folder made if need be), so they're beside the video once it arrives.
// patient: nobody is waiting (the subtitle doctor, downloads asked for ahead of time): the video's own track is
// waited for however long the read takes. A viewer waits OWN_PATIENCE; a read slower than that (a 24 GB film on
// a busy drive) goes on in the background and takes the download's place when it's done.
// download: false = only what costs no OpenSubtitles download (the video's own track, the release's files);
// with nothing of that kind it throws the same "limit used up" error a download would (`quota`).
// showNow: a player is waiting with nothing on screen: subtitles already saved here are handed over within SHOW_NOW
// while the video's own track is still being read (readingOwn tells; the player loads it when it's there). ebi
// 2026-12-24: "Switch now" on Play now left the picture without subtitles for 30 s, though they were on the disk.
export function ensureSubtitle(file, info, lang, { pending = false, patient = false, showNow = false, download: mayDownload = true } = {}) {
  lang = String(lang).toLowerCase();
  if (!validLang(lang)) return Promise.reject(fail(400, 'Unknown language.'));
  // A bad or stale id resolves to a path that isn't there: don't spend an OpenSubtitles download on it.
  if (!pending && !fs.existsSync(file)) return Promise.reject(fail(404, 'That video isn’t on the server any more.'));
  const existing = findSidecar(file, lang);
  const key = `${file}|${lang}`;
  // The video's own track beats any download, also one saved earlier (checked once per file and server run).
  // A video still downloading may not have its own track's lines yet: a failed check is tried again a little later,
  // and the download it fell back on (OpenSubtitles, maybe for another cut) gives way once the track can be read.
  const growing = pending || Boolean(info?.growing || (info?.hashFile && info.hashFile !== file));
  const checked = Date.now() < (ownChecked.get(key) ?? 0);
  const ownFirst = ownTracks && !checked && (!existing || isAutoSidecar(existing) || ownTracks.replaceable(existing, { downloaded: picked.has(existing.toLowerCase()) }));
  if (!ownFirst) {
    if (existing && !isAutoSidecar(existing)) return Promise.resolve(existing);
    if (existing && !inflight.has(key) && Date.now() - (upgradeChecked.get(key) || 0) < SIX_HOURS) return Promise.resolve(existing);
  }
  // A look that may not download is its own job: a viewer asking meanwhile must still get a download.
  const jobKey = mayDownload ? key : `${key}|free`;
  if (!inflight.has(jobKey)) {
    const job = (async () => {
      if (ownFirst) {
        ownChecked.set(key, Infinity);
        // A read that failed (the file was busy, the read ran out of time) is tried again later: the track is there.
        const failed = (e) => { if (e?.retry) ownChecked.set(key, Date.now() + OWN_FAILED_RETRY); return null; };
        const reading = Promise.resolve().then(() => ownTracks.use(file, info, lang));
        const settled = reading.then(() => {}, () => {}).then(() => { if (ownReads.get(key) === settled) ownReads.delete(key); });
        ownReads.set(key, settled);
        let slow = null;
        const own = patient ? await reading.catch(failed)
          : await Promise.race([reading.catch(failed), new Promise((r) => { slow = setTimeout(() => r(SLOW), OWN_PATIENCE); slow.unref?.(); })]);
        clearTimeout(slow);
        if (own === SLOW) console.log(`[subtitles] ${path.basename(file)}: its own ${lang} track is taking a while to read; it replaces what's shown meanwhile once it's ready`);
        else if (!own && growing && ownChecked.get(key) === Infinity) ownChecked.set(key, Date.now() + OWN_RETRY);
        if (own && own !== SLOW) {
          // Still arriving: the complete stand-in is fetched now, so the player's first load already has it.
          if (growing && lang === 'en') standInFor(file, own).catch(() => {});
          if (existing && existing !== own) await fs.promises.rm(existing, { force: true }).catch(() => {});
          return own;
        }
        if (existing && !isAutoSidecar(existing)) return existing;
      }
      if (!mayDownload) {
        if (existing) return existing;
        throw Object.assign(fail(429, 'Today’s subtitle download limit is used up.'), { quota: true });
      }
      if (existing) upgradeChecked.set(key, Date.now());
      return existing ? download(file, info, lang, { properOnly: true }).catch(() => existing) : download(file, info, lang);
    })();
    inflight.set(jobKey, job.finally(() => inflight.delete(jobKey)));
  }
  const job = inflight.get(jobKey);
  if (!showNow || !existing || isAutoSidecar(existing)) return job;
  let timer = null;
  const saved = new Promise((r) => { timer = setTimeout(() => r(fs.existsSync(existing) ? existing : job), SHOW_NOW); });
  return Promise.race([job, saved]).finally(() => clearTimeout(timer));
}

// The read of the video's own track that's going on right now: a promise that resolves when it ends (it never
// rejects), or null. What's saved meanwhile may be replaced by it.
export const readingOwn = (file, lang) => ownReads.get(`${file}|${String(lang).toLowerCase()}`) || null;

// The video's own subtitle tracks (subsync.js, set by the server):
// { languages(file, info) → codes, use(file, info, lang) → saved path | null, replaceable(srt) → bool }
let ownTracks = null;
const ownChecked = new Map(); // key -> when the video's own track may be looked for again (Infinity: checked, done)
const OWN_RETRY = 2 * 60 * 1000;          // a video still downloading: its track may not have arrived yet
const OWN_FAILED_RETRY = 10 * 60 * 1000;  // the read itself failed
const OWN_PATIENCE = 25 * 1000;           // how long a viewer waits for the read before a download stands in
const SHOW_NOW = 1500;                    // … and before subtitles that are already saved are shown (showNow)
const ownReads = new Map(); // key -> the read of the video's own track going on now
const SLOW = Symbol('slow');
export function setOwnTracks(source) { ownTracks = source; }

// A subtitle file with only a handful of lines over a few minutes: a scrap, not the episode's subtitles.
export function isFragment(text) {
  const times = [...String(text).matchAll(/(\d{1,2}):(\d{2}):(\d{2})[,.]\d{1,3}\s*-->/g)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  if (times.length >= 40) return false;
  return times.length < 3 || Math.max(...times) - Math.min(...times) < 600;
}

async function download(file, info, lang, { properOnly = false } = {}) {
  const search = async (extra) => (await osFetch(query(searchParams(info, { languages: lang, ...extra })))).data || [];
  // Remuxing/re-encoding changes the hash; the original release is much more likely to be indexed.
  const hash = await movieHash(info.hashFile || file).catch(() => null);
  let results = await search({ moviehash: hash, ...(properOnly && { ai_translated: 'exclude' }) });
  // A hash search can come back with nothing but AI translations while people's subtitles for the same
  // film sit under another release, so look for those before settling.
  if (!results.some(isProperUpload)) results = [...results, ...await search({ ai_translated: 'exclude' })];
  if (!results.length && hash && !properOnly) results = await search({});
  // A show OpenSubtitles hasn't linked to its TMDB ID: by its name after all (other shows are filtered out).
  if (!results.some(isProperUpload) && info.parentTmdbId) {
    const byName = { ...info, parentTmdbId: null };
    results = [...results, ...(await osFetch(query(searchParams(byName, { languages: lang, ...(properOnly && { ai_translated: 'exclude' }) })))).data || []];
  }
  const name = LANG_NAMES[lang];
  // An upload that is only a scrap of the episode (a few lines, minutes long) is skipped for the next best.
  let pool = properOnly ? results.filter(isProperUpload) : results;
  const wrong = new Set([...(rejected.get(sidecarPath(file, lang).toLowerCase()) || []), ...(rejected.get(autoSidecarPath(file, lang).toLowerCase()) || [])]);
  if (wrong.size) pool = pool.filter((r) => !(r.attributes?.files || []).some((f) => wrong.has(f.file_id)));
  let best, text, dl;
  for (let tries = 0; ; tries++) {
    best = selectSubtitle(pool, file, info, lang);
    if (!best) throw fail(404, `OpenSubtitles has no ${name} subtitles for this.`);
    await login().catch((e) => console.warn(`[subtitles] ${e.message} Continuing without login.`));
    dl = null;
    try {
      dl = await osFetch('/download', { method: 'POST', body: { file_id: best.entry.file_id } });
    } catch (e) {
      // A 401 here is nearly always a stale login token (searches worked with the same key a moment ago):
      // log in again and try once more before calling it a bad key.
      if (e.status !== 502 || !/API key/.test(e.message)) throw e;
      token = null; tokenAt = 0;
      await login().catch(() => {});
      dl = await osFetch('/download', { method: 'POST', body: { file_id: best.entry.file_id } });
    }
    if (!dl.link) throw fail(502, 'OpenSubtitles didn’t return a download link.');
    let r;
    try { r = await fetch(dl.link, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); } catch {
      throw fail(504, 'The subtitle download didn’t finish.');
    }
    if (!r.ok) throw fail(502, `The subtitle download failed (${r.status}).`);
    text = decodeText(Buffer.from(await r.arrayBuffer()), lang);
    if (!/-->/.test(text)) throw fail(502, 'The subtitle file OpenSubtitles sent wasn’t readable.');
    if (!isFragment(text)) break;
    if (tries >= 2) throw fail(404, `OpenSubtitles only has scraps of ${name} subtitles for this.`);
    console.warn(`[subtitles] skipped a ${name} upload for ${path.basename(file)}: only a fragment of the episode`);
    noteDownloadsLeft(dl.remaining);
    const used = best.sub;
    pool = pool.filter((r) => r !== used);
  }
  const auto = isAutoUpload(best.sub);
  const out = auto ? autoSidecarPath(file, lang) : sidecarPath(file, lang);
  await fs.promises.mkdir(path.dirname(out), { recursive: true });
  await fs.promises.writeFile(out, text, 'utf8');
  if (!auto) await fs.promises.rm(autoSidecarPath(file, lang), { force: true }).catch(() => {});
  noteDownloadsLeft(dl.remaining);
  notePicked(out, best.entry.file_id);
  console.log(`[subtitles] saved ${path.basename(out)} (${dl.remaining ?? '?'} downloads left today)`);
  // Lets the timing check run (whether or not the file hash matched).
  try { onDownloaded?.(file, out, { exact: best.sub.attributes.moviehash_match === true }); } catch { /* best effort */ }
  return out;
}

// ---------- other uploads ----------
// When a downloaded subtitle can't be lined up with its video (made for another cut, or badly timed),
// the timing check (subsync.js) asks for the next best uploads of the same language and keeps the first
// that fits. Each file is downloaded at most once per subtitle; downloads stop well before the daily
// limit so people's own requests still go through.
const picked = new Map(); // subtitle path (lower case) -> file ids already used for it
let pickedFile = null;
function notePicked(out, fileId) {
  const k = out.toLowerCase();
  picked.set(k, [...new Set([...(picked.get(k) || []), fileId])]);
  if (picked.size > 2000) picked.delete(picked.keys().next().value);
  if (pickedFile) fs.promises.writeFile(pickedFile, JSON.stringify(Object.fromEntries(picked))).catch(() => {});
}
// Uploads the timing check found to be another film's subtitles (subsync.js wrongFilm), per subtitle path: never
// picked for that video again. Every upload tried for the file counts, the other uploads didn't fit either.
const rejected = new Map();
let rejectedFile = null;
export function rejectUpload(srt) {
  const k = srt.toLowerCase();
  const ids = picked.get(k) || [];
  if (!ids.length) return 0;
  rejected.set(k, [...new Set([...(rejected.get(k) || []), ...ids])]);
  picked.delete(k);
  if (rejected.size > 2000) rejected.delete(rejected.keys().next().value);
  if (rejectedFile) fs.promises.writeFile(rejectedFile, JSON.stringify(Object.fromEntries(rejected))).catch(() => {});
  if (pickedFile) fs.promises.writeFile(pickedFile, JSON.stringify(Object.fromEntries(picked))).catch(() => {});
  return ids.length;
}
const OTHER_RESERVE = 5;
export async function otherUploads(file, info, lang, srt, { limit = 2 } = {}) {
  if (!API_KEY || !info?.title) return [];
  if (downloadsLeft != null && downloadsLeft <= OTHER_RESERVE && Date.now() - downloadsLeftAt < DAY) return [];
  const used = new Set([...(picked.get(srt.toLowerCase()) || []), ...(rejected.get(srt.toLowerCase()) || [])]);
  const search = async (extra) => (await osFetch(query(searchParams(info, { languages: lang, ai_translated: 'exclude', ...extra })))).data || [];
  const hash = await movieHash(info.hashFile || file).catch(() => null);
  let results = [...(hash ? await search({ moviehash: hash }) : []), ...await search({})];
  if (!results.length && info.parentTmdbId) results = (await osFetch(query(searchParams({ ...info, parentTmdbId: null }, { languages: lang, ai_translated: 'exclude' })))).data || [];
  const seen = new Set();
  const out = [];
  let tries = 0;
  while (out.length < limit && tries < limit + 1) {
    const rest = results.filter((r) => isProperUpload(r) && !(r.attributes?.files || []).some((f) => used.has(f.file_id) || seen.has(f.file_id)));
    const best = selectSubtitle(rest, file, info, lang);
    if (!best) break;
    tries++;
    seen.add(best.entry.file_id);
    if (downloadsLeft != null && downloadsLeft <= OTHER_RESERVE) break;
    await login().catch(() => {});
    const text = await downloadReference({ attributes: { files: [best.entry] } }).catch(() => null);
    notePicked(srt, best.entry.file_id);
    if (text && /-->/.test(text)) out.push({ text, label: best.sub.attributes?.release || best.entry.file_name || 'OpenSubtitles' });
  }
  if (tries) console.log(`[subtitles] tried ${tries} other upload${tries === 1 ? '' : 's'} for ${path.basename(srt)} (${downloadsLeft ?? '?'} downloads left today)`);
  return out;
}

// UTF-8, UTF-16 or the language's old code page (see subtitle-text.js).
function decodeText(buf, lang = '') { return decodeSubtitle(buf, lang); }

// The server's look-up of a video's cast list (character names from TMDB), for subfix.js.
let charactersOf = null;
export function setCharacterSource(fn) { charactersOf = fn; }
async function charactersFor(file) {
  if (!charactersOf) return [];
  let timer;
  try {
    return await Promise.race([charactersOf(file), new Promise((r) => { timer = setTimeout(() => r([]), 2000); })]) || [];
  } catch { return []; } finally { clearTimeout(timer); }
}

// The forced track saved beside a video ("Movie.en.forced.srt": only the lines in another language, and
// signs), for showing while subtitles are off. Path, or null.
export const forcedSidecarPath = (file, lang) => `${stem(file)}.${lang}.forced.srt`;
export function forcedSidecar(file, lang) {
  const p = forcedSidecarPath(file, lang);
  return fs.existsSync(p) ? p : null;
}

export async function readSubtitle(file, lang, { forced = false, dub = false } = {}) {
  lang = String(lang).toLowerCase();
  const p = forced ? forcedSidecar(file, lang) : (dub && lang === 'en' && findDubSidecar(file)) || findSidecar(file, lang);
  if (!p) throw fail(404, 'Those subtitles aren’t on the server.');
  const [buf, st, characters] = await Promise.all([fs.promises.readFile(p), fs.promises.stat(p), lang === 'en' ? charactersFor(file) : []]);
  let text = normalizeSrt(decodeText(buf, lang));
  // Lines in another language (Spanish in an English show) often sit only in the forced track: added where
  // the full subtitles have nothing, or just "NURIA, IN SPANISH:".
  if (!forced && !/\.forced\./i.test(p)) {
    try { text = fillForeignParts(text, normalizeSrt(decodeText(await fs.promises.readFile(`${stem(file)}.${lang}.forced.srt`), lang))); } catch { /* no forced track */ }
  }
  // Read from a Play now video that's still arriving: a complete subtitle of the episode fills what hasn't (fillFromFull).
  if (lang === 'en' && !forced && !dub && ownTracks?.growing?.(p)) {
    const full = await standInFor(file, p, { wait: REF_WAIT_MS }).catch(() => null);
    if (full) text = fillFromFull(text, normalizeSrt(full));
  }
  // English text that came from OCR gets its names, acronyms and I/l mix-ups fixed (see subfix.js),
  // with a human-made subtitle of the same episode as a guide when one has been fetched.
  const reference = lang === 'en' ? await referenceFor(file, p, text, characters) : null;
  // 3D subtitles carry every line twice (one per eye, side by side); flat video shows one.
  text = dropStereoTwins(text);
  // Subtitle makers' credits and site ads.
  text = dropSubtitleCredits(text);
  // Fansub signs (text in the picture, typeset word by word or letter by letter) → one cue at the top.
  text = tidySigns(text, { mark: true });
  // TV captions: roll-up lines (each shown two or three times as they scroll) → plain two-line cues,
  // and ALL CAPS lowered so the English fixer can put sentence capitals and names back.
  text = unrollCaptions(text);
  let speakers = [];
  if (lang === 'en') ({ text, names: speakers } = unshout(text));
  // On-screen text in files without fonts (ALL CAPS over the dialogue): marked as signs too.
  text = markCapsSigns(text);
  const names = speakers.length ? [...characters, ...speakers] : characters;
  return bottomOnly(assBraces(cleanSubtitle(text, { lang, file: p, mtimeMs: st.mtimeMs, variant: 0, characters: names, reference })));
}

// Dialogue shows at the bottom and signs (on-screen text Lilin marked with SIGN_TAG: tidySigns, markCapsSigns) at the
// top, on every client (web, TV apps, Jellyfin, casting): a sign leaves {\an8} as its only tag. Every other ASS
// override tag ffmpeg keeps in SRT ({\an8} on dialogue, {\an7}, {\pos(...)}, {\fad(...)}) goes, so a file's own
// placement never moves dialogue (2026-12-08: misread fonts sent whole episodes to the top). Oliver 2026-12-16:
// "TV subs" and the dialogue under each other at the bottom were hard to read. ASS hard spaces (\h) become plain
// spaces; a line left empty goes, and so does a cue left with nothing to read.
export function bottomOnly(srt) {
  const blocks = String(srt).split(/\n\s*\n/);
  const out = [];
  for (const block of blocks) {
    const lines = block.replace(/^\s+/, '').split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) { if (block.trim()) out.push(block); continue; }
    const text = [];
    const sign = lines.slice(at + 1).some((l) => l.includes(SIGN_TAG));
    for (const raw of lines.slice(at + 1)) {
      const l = raw.replace(/\{\\[^}]*\}/g, '').replace(/(?:\\h)+/g, ' ').replace(/ {2,}/g, ' ').replace(/[ \t]+$/, '');
      if (l.replace(/<[^>]*>/g, '').trim()) text.push(l);
      else if (text.length) text[text.length - 1] += l.trim(); // only closing tags left: keep them on the line before
    }
    if (!text.length) continue;
    if (sign) text[0] = `{\\an8}${text[0]}`;
    out.push([...lines.slice(0, at + 1), ...text].join('\n'));
  }
  return out.join('\n\n') + '\n';
}

// Subtitles made for 3D side-by-side video repeat every cue with the same timing and text, placed once
// per eye ({\pos(480,1060)} and {\pos(1440,1060)}). Played flat, both copies land on top of each other,
// so a cue whose timing and text (tags aside) match an earlier cue of the same moment is dropped.
export function dropStereoTwins(srt) {
  const blocks = String(srt).split(/\n\s*\n/);
  const out = [];
  let timing = null;
  let seen = new Set();
  let dropped = 0;
  for (const block of blocks) {
    const lines = block.replace(/^\s+/, '').split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) { out.push(block); continue; }
    const t = lines[at].replace(/\s+/g, ' ').trim();
    if (t !== timing) { timing = t; seen = new Set(); }
    const text = lines.slice(at + 1).join('\n').replace(/\{\\[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
    if (text && seen.has(text)) { dropped++; continue; }
    seen.add(text);
    out.push(block);
  }
  return dropped ? out.join('\n\n') : srt;
}

// Credits and ads that subtitle makers put in their files ("Fixed & Synced by …", "Credits & Thanks to … for
// the sub", "www.OpenSubtitles.org", "Support us and become VIP member"). Subtitle sites and their ads go
// wherever they are; "… by someone" and web addresses only in the first three minutes or after the last
// five, where makers sign their work, so a character saying "it was fixed by Monday" mid-film stays.
const SUB_SITE = /open ?subtitles|addic7ed|subscene|podnapisi|subdl\.|tvsubtitles|osdb\.link|\byts\.(mx|ag|lt|am)\b|\byify\b|become vip member|advertise your (product|brand)|rate this subtitle/i;
// "… by <someone>": not "corrected by now" or "a big rip-off by the way" (both were real lines that went missing).
const SUB_SIGNED = /\b(re-?)?(sync(h)?(ed|ronized|ronised)?|resynced|subtitles?|subs|subtitled|captions?|captioned|captioning|corrected|fixed|rip(ped)?|transcribed|translated|translation|encoded|timing|timed|proofread|provided|ocr(ed)?)\b(?![-’'])[^\n]{0,40}?\bby\b(?!\s+(now|then|the|a|an|my|your|his|her|our|their|its|this|that|these|those|any|all|some|no|far|chance|mistake|accident|hand|me|you|him|them|us|it|itself|myself|yourself|himself|herself|ourselves|themselves|tomorrow|tonight|today|morning|noon|midnight|next|last|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d)\b)/i;
// The same credit in other languages, as streaming services sign their files: "Undertexter: Anna Svensson",
// "Översättning: …", "Tekst: …", "Suomennos: …", "Untertitel von …", "Sous-titres : …".
const SUB_SIGNED_LOCAL = /^[\s\-–‎]*(undertext(er|ning)?|översätt(ning|are)|svensk(a)? text(er|ning)?|tekst(er|ing)?|norske? tekst(er)?|danske? tekst(er)?|overs(æ|e)tt(else|er)|suomennos|tekstitys|untertitel(ung)?|übersetzung|sous-titres|sous-titrage|traduction|subt[ií]tulos|traducci[oó]n|sottotitoli|traduzione|ondertiteling|vertaling|napisy|tłumaczenie)\s*(av|af|von|de|par|por|di|door)?\s*:\s*\S[^\n]{0,60}$/i;
const SUB_THANKS = /\b(credits?|thanks)\b[^\n]{0,50}\b(subs?|subtitles?|captions?)\b/i;
const SUB_WEB = /\bwww\.[a-z0-9-]+\.[a-z]{2,}|https?:\/\//i;
const cueSecs = (t) => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(t); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0; };
export function dropSubtitleCredits(srt) {
  const blocks = String(srt).split(/\n\s*\n/);
  const cues = blocks.map((block) => {
    const lines = block.replace(/^\s+/, '').split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) return null;
    const text = lines.slice(at + 1).join(' ').replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim(); // {…}: tags, translator notes
    return { start: cueSecs(lines[at]), text };
  });
  const last = cues.reduce((m, c) => Math.max(m, c?.start || 0), 0);
  let dropped = 0;
  const out = blocks.filter((_, i) => {
    const c = cues[i];
    if (!c || !c.text) return true;
    const edge = c.start < 180 || c.start > last - 300;
    const credit = SUB_SITE.test(c.text) || (edge && (SUB_SIGNED.test(c.text) || SUB_SIGNED_LOCAL.test(c.text) || SUB_THANKS.test(c.text) || SUB_WEB.test(c.text)));
    if (credit) dropped++;
    return !credit;
  });
  return dropped ? out.join('\n\n') : srt;
}

// Text left in {…} by ASS subtitles that ffmpeg turned into SRT. Fansubs keep optional honorifics
// as {*-san} / {**-san} ("Hirasawa Yui{**-san}"): those show as "-san", like the Japanese audio
// says. Any other non-tag block is a translator's comment that players never show, so it goes;
// {\tag} blocks are removed later by srtToVtt (they carry positions).
export function assBraces(text) {
  return String(text).replace(/\{(?!\\)([^{}\n]*)\}/g, (_, inner) => {
    const m = /^\*+\s*(-?[^\s*{}\\][^{}\\]*?)\s*$/.exec(inner);
    return m ? m[1] : '';
  });
}

// ---------- reference subtitles ----------
// When an English subtitle's casing looks broken (OCR'd from the disc: "talk to cuddy", "an m. Night
// shyamalan movie", "a large coke"), Lilin fetches one popular human-made English subtitle of the
// same episode or film from OpenSubtitles and keeps it in the cache. subfix.js copies only how it
// capitalises words, never its text or timing. Downloads are limited per day, so references only
// use what's left above SUBTITLE_REFERENCE_RESERVE (10), keeping those for subtitles people ask for.
// SUBTITLE_REFERENCE=off turns it off.
let refDir = null;
let refInfo = null;
let downloadsLeft = null;
let downloadsLeftAt = 0;
const refJobs = new Map();
const refFailed = new Map(); // key -> when a fetch last failed (retried after an hour)
const REF_WAIT_MS = 5000;
const DAY = 24 * 3600 * 1000;
const refReserve = () => Math.max(0, Number(process.env.SUBTITLE_REFERENCE_RESERVE ?? 10) || 0);

// Downloads left today as OpenSubtitles last reported them (null when unknown or a day old).
export const downloadsLeftToday = () => (downloadsLeft != null && Date.now() - downloadsLeftAt < DAY ? downloadsLeft : null);
function noteDownloadsLeft(n) {
  if (n == null || !Number.isFinite(Number(n))) return;
  downloadsLeft = Number(n);
  downloadsLeftAt = Date.now();
}

// dir: where references are kept; info: video → { title, year, season, episode, tmdbId, parentTmdbId }.
export function setReferenceSource({ dir, info }) {
  refDir = dir;
  refInfo = info;
}

// One reference per video, whichever English sidecar (.en.srt, .en.sdh.srt) is shown.
const refKey = (srtPath) => crypto.createHash('sha1')
  .update(srtPath.replace(/\.(en|eng)(\.[a-z0-9]+)*\.srt$/i, '').toLowerCase()).digest('hex').slice(0, 24);

// ahead: fetching for the next episode in the background (that doesn't fetch the one after it).
async function referenceFor(video, srtPath, text, characters, { ahead = false } = {}) {
  if (!refDir || !refInfo || !API_KEY || process.env.SUBTITLE_REFERENCE === 'off') return null;
  const key = refKey(srtPath);
  const file = path.join(refDir, `${key}.srt`);
  try {
    const ref = decodeText(await fs.promises.readFile(file));
    // Saved before Title Case files were refused: dropped, and another upload is tried.
    if (titleCased(ref)) throw Object.assign(new Error('title case'), { titleCase: true });
    if (!ahead) prefetchNext(video, characters);
    return ref;
  } catch (e) {
    if (e?.titleCase) await fs.promises.rm(file, { force: true });
  }
  if (!refJobs.has(key)) {
    const none = await fs.promises.stat(path.join(refDir, `${key}.none`)).catch(() => null);
    if (none && Date.now() - none.mtimeMs < 30 * DAY) return null;
    if (Date.now() - (refFailed.get(key) || 0) < 3600 * 1000) return null;
    const title = titleKeyOf(srtPath);
    if (!wantsReference(text, { characters, title })) return null;
    const job = fetchReference(video, key, text, { characters, title })
      .then((ref) => {
        // Watching a season: the next episode gets its reference ahead of time.
        if (ref && !ahead) prefetchNext(video, characters);
        return ref;
      })
      .catch((e) => {
        refFailed.set(key, Date.now());
        console.warn(`[subtitles] no reference for ${path.basename(srtPath)}: ${e.message}`);
        return null;
      })
      .finally(() => refJobs.delete(key));
    refJobs.set(key, job);
  }
  // The first showing waits a little; if the download takes longer, the next one has it.
  let timer;
  const waited = await Promise.race([refJobs.get(key), new Promise((r) => { timer = setTimeout(() => r(null), REF_WAIT_MS); })]);
  clearTimeout(timer);
  return waited;
}

async function fetchReference(video, key, text, { characters, title }) {
  if (downloadsLeft != null && downloadsLeft <= refReserve() && Date.now() - downloadsLeftAt < DAY) return null;
  const info = refInfo(video);
  if (!info?.title) return null;
  const episode = info.season != null;
  const params = info.parentTmdbId
    ? { parent_tmdb_id: info.parentTmdbId, season_number: info.season, episode_number: info.episode, type: 'episode' }
    : searchParams(info);
  const results = (await osFetch(query({ ...params, languages: 'en', ai_translated: 'exclude' }))).data || [];
  // The most downloaded human-made one for this exact episode: popular files are the clean ones.
  const sameEpisode = (a) => !episode || (Number(a.feature_details?.season_number) === info.season
    && (info.episode == null || Number(a.feature_details?.episode_number) === info.episode));
  const candidates = results
    .filter((r) => isProperUpload(r) && String(r.attributes?.language).toLowerCase() === 'en' && sameEpisode(r.attributes) && r.attributes.files?.[0]?.file_id)
    .sort((a, b) => (a.attributes.hearing_impaired - b.attributes.hearing_impaired) || (b.attributes.download_count || 0) - (a.attributes.download_count || 0))
    .slice(0, 3);
  await fs.promises.mkdir(refDir, { recursive: true });
  const none = () => fs.promises.writeFile(path.join(refDir, `${key}.none`), '').then(() => null);
  if (!candidates.length) return none();
  await login().catch(() => {});
  // The most popular upload can still be unusable (Title Case, another cut): up to three are tried.
  for (const best of candidates) {
    if (downloadsLeft != null && downloadsLeft <= refReserve()) break;
    const ref = await downloadReference(best);
    if (/-->/.test(ref) && referenceFits(text, ref, { characters, title })) {
      await fs.promises.writeFile(path.join(refDir, `${key}.srt`), ref, 'utf8');
      console.log(`[subtitles] saved a reference for ${path.basename(video)} (${downloadsLeft ?? '?'} downloads left today)`);
      return ref;
    }
  }
  // The wrong episode, another language, Title Case or OCR'd itself: not used, and not fetched again for a month.
  console.log(`[subtitles] no reference for ${path.basename(video)} fit (${downloadsLeft ?? '?'} downloads left today)`);
  return none();
}

async function downloadReference(best) {
  let dl;
  try { dl = await osFetch('/download', { method: 'POST', body: { file_id: best.attributes.files[0].file_id } }); } catch (e) {
    if (e.quota) noteDownloadsLeft(0);
    throw e;
  }
  noteDownloadsLeft(dl.remaining);
  if (!dl.link) throw fail(502, 'no download link');
  const r = await fetch(dl.link, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw fail(502, `download failed (${r.status})`);
  return decodeText(Buffer.from(await r.arrayBuffer()));
}

// A complete English subtitle for a video whose own track is still being read from a Play now download (see
// fillFromFull). One download per video, kept beside the references; a human-made reference already saved is used
// as it is. wait: how long a viewer's request waits for the download (the next request has it otherwise).
const standIns = new Map(); // stand-in path -> job
const standInPath = (srtPath) => (refDir ? path.join(refDir, `${refKey(srtPath)}.standin.srt`) : null);
export function hasStandIn(srtPath) {
  const file = standInPath(srtPath);
  return Boolean(file && (fs.existsSync(file) || cachedReference(srtPath)));
}
async function standInFor(video, srtPath, { wait = 0 } = {}) {
  const file = standInPath(srtPath);
  if (!file || !refInfo || !API_KEY || process.env.SUBTITLE_STANDIN === 'off') return null;
  try { return decodeText(await fs.promises.readFile(file)); } catch { /* not fetched yet */ }
  const ref = cachedReference(srtPath);
  if (ref) return ref;
  if (!standIns.has(file)) {
    const none = await fs.promises.stat(`${file}.none`).catch(() => null);
    if (none && Date.now() - none.mtimeMs < DAY) return null;
    if (Date.now() - (refFailed.get(file) || 0) < 15 * 60 * 1000) return null;
    const job = fetchStandIn(video, file)
      .catch((e) => { refFailed.set(file, Date.now()); console.warn(`[subtitles] no stand-in for ${path.basename(video)}: ${e.message}`); return null; })
      .finally(() => standIns.delete(file));
    standIns.set(file, job);
  }
  if (!wait) return standIns.get(file);
  let timer;
  const got = await Promise.race([standIns.get(file), new Promise((r) => { timer = setTimeout(() => r(null), wait); })]);
  clearTimeout(timer);
  return got;
}
async function fetchStandIn(video, file) {
  if (downloadsLeft != null && downloadsLeft <= refReserve() && Date.now() - downloadsLeftAt < DAY) return null;
  const info = refInfo(video);
  if (!info?.title) return null;
  const episode = info.season != null;
  const params = info.parentTmdbId
    ? { parent_tmdb_id: info.parentTmdbId, season_number: info.season, episode_number: info.episode, type: 'episode' }
    : searchParams(info);
  const results = (await osFetch(query({ ...params, languages: 'en', ai_translated: 'exclude' }))).data || [];
  const sameEpisode = (a) => !episode || (Number(a.feature_details?.season_number) === info.season
    && (info.episode == null || Number(a.feature_details?.episode_number) === info.episode));
  // The upload made for this release first (its name shares the most words with the file's), then the most popular.
  const fileWords = new Set(path.basename(video).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
  const releaseScore = (r) => String(r.attributes?.release || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => fileWords.has(w)).length;
  const best = results
    .filter((r) => isProperUpload(r) && String(r.attributes?.language).toLowerCase() === 'en' && sameEpisode(r.attributes) && r.attributes.files?.[0]?.file_id)
    .sort((a, b) => (releaseScore(b) - releaseScore(a)) || (a.attributes.hearing_impaired - b.attributes.hearing_impaired)
      || (b.attributes.download_count || 0) - (a.attributes.download_count || 0))[0];
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  if (!best) { await fs.promises.writeFile(`${file}.none`, ''); return null; }
  await login().catch(() => {});
  const text = await downloadReference(best);
  if (!/-->/.test(text)) throw new Error('the download held no subtitles');
  await fs.promises.writeFile(file, text, 'utf8');
  console.log(`[subtitles] ${path.basename(video)}: a complete English subtitle stands in while its own track is still arriving (${downloadsLeft ?? '?'} downloads left today)`);
  return text;
}

// The reference saved for this subtitle, if any.
export function cachedReference(srtPath) {
  if (!refDir) return null;
  let ref;
  try { ref = fs.readFileSync(path.join(refDir, `${refKey(srtPath)}.srt`), 'utf8'); } catch { return null; }
  return titleCased(ref) ? null : ref;
}

const VIDEO_FILE = /\.(mkv|mp4|m4v|mov|webm|avi)$/i;
function prefetchNext(video, characters) {
  let names;
  try { names = fs.readdirSync(path.dirname(video)).filter((n) => VIDEO_FILE.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); } catch { return; }
  const at = names.indexOf(path.basename(video));
  const next = at >= 0 ? names[at + 1] : null;
  if (!next || !refDir) return;
  const nextVideo = path.join(path.dirname(video), next);
  const p = findSidecar(nextVideo, 'en');
  if (!p) return;
  if (refJobs.has(refKey(p)) || fs.existsSync(path.join(refDir, `${refKey(p)}.srt`))) return;
  fs.promises.readFile(p).then((buf) => referenceFor(nextVideo, p, decodeText(buf), characters, { ahead: true })).catch(() => {});
}

// SRT to WebVTT: header, dotted timestamps, ASS override tags removed. No cue gets a position: every
// subtitle shows at the bottom, {\an8} signs and captions included.
// Some files split one two-line subtitle into two cues with the same timing. The page draws those in
// order, but the browser's own caption drawing (iOS/iPadOS fullscreen, picture in picture) stacks them
// bottom-up, so the first line lands underneath. Same-timed neighbours become one cue, lines in order.
export function srtToVtt(srt) {
  const cues = [];
  for (const block of srt.replace(/^\s+/, '').split(/\n\s*\n/)) {
    // A sign (bottomOnly left it {\an8}): the cue id "sign" puts it at the top in Lilin's player, line:0 in others.
    const sign = /-->[^\n]*\n\{\\an8\}/.test(block);
    const cue = block
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      .replace(/^(.*-->\s*\S+).*$/m, '$1');
    const lines = cue.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) { cues.push({ raw: cue }); continue; }
    const timing = lines[at].trim();
    // An arrow in the text ("beast people" --> "beastkin") would end the cue in WebVTT.
    const text = lines.slice(at + 1).join('\n').replace(/\s+$/, '').replace(/-->/g, '--&gt;');
    const prev = cues[cues.length - 1];
    if (prev && prev.timing === timing && Boolean(prev.sign) === sign) {
      if (text) prev.text = prev.text ? `${prev.text}\n${text}` : text;
      continue;
    }
    cues.push(sign ? { head: `sign\n${timing} line:0`, timing, text, sign } : { head: lines.slice(0, at + 1).join('\n'), timing, text });
  }
  const body = cues.map((c) => c.raw ?? (c.text ? `${c.head}\n${c.text}` : c.head)).join('\n\n');
  return `WEBVTT\n\n${body}`;
}

// ---------- deferred downloads ----------
let wantsFile = null;
let onDownloaded = null;
let wants = {}; // infohash -> { name, langs: { en: 'waiting' | 'ready' | 'missing' | 'error' }, at }

export function initSubtitles({ dataDir, onDownload }) {
  onDownloaded = onDownload || null;
  wantsFile = path.join(dataDir, '.lilin-subs.json');
  pickedFile = path.join(dataDir, '.lilin-subtitle-picks.json');
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(pickedFile, 'utf8')))) picked.set(k, v); } catch { /* none yet */ }
  rejectedFile = path.join(dataDir, '.lilin-subtitle-rejects.json');
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(rejectedFile, 'utf8')))) rejected.set(k, v); } catch { /* none yet */ }
  try { wants = JSON.parse(fs.readFileSync(wantsFile, 'utf8')); } catch { wants = {}; }
}
const saveWants = () => { try { writeStateFile(wantsFile, JSON.stringify(wants, null, 2)); } catch { /* best effort */ } };

// Info hash from a magnet link, normalized to lower-case hex (magnets may use base32).
export function infoHashOf(magnet) {
  const m = /xt=urn:btih:([a-z0-9]+)/i.exec(magnet || '');
  if (!m) return null;
  const h = m[1];
  if (/^[a-f0-9]{40}$/i.test(h)) return h.toLowerCase();
  if (/^[a-z2-7]{32}$/i.test(h)) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const c of h.toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
    return bits.match(/.{4}/g).map((b) => parseInt(b, 2).toString(16)).join('');
  }
  return null;
}

export function wantSubtitles(magnet, langs, name) {
  const hash = infoHashOf(magnet);
  const list = [...new Set((langs || []).map((l) => String(l).toLowerCase()).filter(validLang))];
  if (!hash || !list.length) return false;
  wants[hash] = { name, langs: Object.fromEntries(list.map((l) => [l, 'waiting'])), at: Date.now() };
  saveWants();
  return true;
}

export const subtitleWants = (hash) => (wants[hash]
  ? Object.entries(wants[hash].langs).map(([code, state]) => ({ code, name: LANG_NAMES[code], state }))
  : null);

// Called periodically. finishedFile(hash) returns { file, info } (or a list of them: every episode of a season pack),
// or null while downloading. A language is ready once any of the videos has it; one an episode doesn't have online
// isn't held against the rest.
let processing = false;
export async function processWants(finishedFile) {
  if (processing || !API_KEY) return;
  processing = true;
  try {
    for (const [hash, w] of Object.entries(wants)) {
      if (Date.now() - w.at > 30 * 86400000) { delete wants[hash]; continue; } // expire after 30 days
      const waiting = Object.keys(w.langs).filter((l) => w.langs[l] === 'waiting');
      if (!waiting.length) continue;
      let found;
      try { found = await finishedFile(hash); } catch { continue; }
      const targets = (Array.isArray(found) ? found : [found]).filter(Boolean);
      if (!targets.length) continue;
      for (const lang of waiting) {
        let ready = 0;
        let problem = null;
        for (const target of targets) {
          try {
            await ensureSubtitle(target.file, target.info, lang, { patient: true });
            ready++;
          } catch (e) {
            if (e.quota) return; // retry after the quota resets (episodes already saved are found at once then)
            if (problem?.status !== 404 || e.status === 404) problem = e;
            console.warn(`[subtitles] ${w.name}${targets.length > 1 ? ` (${path.basename(target.file)})` : ''} (${lang}): ${e.message}`);
          }
        }
        w.langs[lang] = ready ? 'ready' : problem?.status === 404 ? 'missing' : 'error';
      }
    }
  } finally {
    saveWants();
    processing = false;
  }
}
