// imdb: IMDb's episode scores for the Episode ratings grid (episode-ratings.js), where TMDB's own are too thin. TMDB's
// episode votes come from few people: most anime and small shows get 0-4 per episode, so their grid stayed blank,
// while IMDb has dozens to hundreds. IMDb's free datasets (datasets.imdbws.com, for personal, non-commercial use) list
// every episode (title.episode, ~56 MB gzipped) and every title's average and vote count (title.ratings, ~9 MB). Both
// are sorted by id, so they're joined while streaming, once a week. Kept: each show's rated episodes plus how many
// episodes each of its seasons has (to line IMDb's numbering up with TMDB's), packed in typed arrays: ~900k
// episodes, ~15 MB in memory and in CACHE_DIR. title.basics (~230 MB) adds each episode's title as a 32-bit key
// (titleKey), so seasons whose episode counts differ (IMDb counting an OVA) can still be lined up by title.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const BASE = process.env.IMDB_DATASETS_URL || 'https://datasets.imdbws.com';
export const REFRESH = 7 * 24 * 3600 * 1000;
const RETRY = 6 * 3600 * 1000;
const MAX_NO = 0xffff;   // season/episode numbers above this are dates (daily shows): left out
const ROW = 4;           // rows: season << 16 | episode, rating x10, votes, title key
const SEA = 3;           // seasons: number, episodes, highest episode number
const ID = /^tt\d+$/;
const FORMAT = 2;        // 2: rows carry title keys (an older copy is read again)

let dir = null;
let db = empty();
let running = null;

// An episode title as a 32-bit key (FNV-1a over lowercase letters and digits, accents dropped), or 0 for titles that
// say nothing ("Episode #1.3", "Episode 12", "Part 2"). The page's TMDB names go through the same function.
export function titleKey(name) {
  const t = String(name || '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^0-9a-z]+/g, '');
  if (t.length < 3 || /^(?:episode|ep|chapter|part|vol|volume)?\d+$/.test(t)) return 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0;
  return h || 1;
}

function empty(at = 0) { return { at, index: new Map(), rows: new Uint32Array(0), seasons: new Uint32Array(0) }; }

// Lines of an async iterable of TSV lines (header first) → their fields.
async function* fields(lines) {
  let first = true;
  for await (const line of lines) {
    if (first) { first = false; continue; }
    if (line) yield line.split('\t');
  }
}

// Joins the datasets. episodes: lines of title.episode (tconst, parentTconst, seasonNumber, episodeNumber),
// ratings: lines of title.ratings (tconst, averageRating, numVotes), basics (optional): lines of title.basics
// (tconst, titleType, primaryTitle, …); all sorted by tconst as IMDb ships them.
export async function build(episodes, ratings, at = Date.now(), basics = null) {
  const rIt = fields(ratings)[Symbol.asyncIterator]();
  let r = (await rIt.next()).value;
  const bIt = basics ? fields(basics)[Symbol.asyncIterator]() : null;
  let b = bIt ? (await bIt.next()).value : null;
  const rated = new Map();   // parent -> flat [season, episode, rating x10, votes, …]
  const counts = new Map();  // `${parent}\t${season}` -> episodes * 65536 + highest episode number
  for await (const [t, parent, s, e] of fields(episodes)) {
    const season = Number(s), no = Number(e);
    if (!(season >= 1 && season <= MAX_NO && no >= 1 && no <= MAX_NO) || !Number.isInteger(season) || !Number.isInteger(no)) continue;
    const k = `${parent}\t${season}`;
    const c = counts.get(k) || 0;
    counts.set(k, (Math.floor(c / 65536) + 1) * 65536 + Math.max(c % 65536, no));
    while (r && r[0] < t) r = (await rIt.next()).value;
    if (!r || r[0] !== t) continue;
    const avg = Number(r[1]), votes = Number(r[2]);
    if (!(avg > 0) || !(votes > 0)) continue;
    while (b && b[0] < t) b = (await bIt.next()).value;
    let list = rated.get(parent);
    if (!list) rated.set(parent, list = []);
    list.push(season, no, Math.round(avg * 10), votes, b && b[0] === t ? titleKey(b[2]) : 0);
  }
  const bySeason = new Map(); // parent -> flat [season, episodes, highest, …], only for shows with a rated episode
  for (const [k, c] of counts) {
    const tab = k.indexOf('\t');
    const parent = k.slice(0, tab);
    if (!rated.has(parent)) continue;
    let list = bySeason.get(parent);
    if (!list) bySeason.set(parent, list = []);
    list.push(Number(k.slice(tab + 1)), Math.floor(c / 65536), c % 65536);
  }
  let nRows = 0, nSea = 0;
  for (const [p, list] of rated) { nRows += list.length / 5; nSea += (bySeason.get(p)?.length || 0) / 3; }
  const out = empty(at);
  out.rows = new Uint32Array(nRows * ROW);
  out.seasons = new Uint32Array(nSea * SEA);
  let ri = 0, si = 0;
  for (const [p, list] of rated) {
    const items = [];
    for (let i = 0; i < list.length; i += 5) items.push(list.slice(i, i + 5));
    items.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const sea = [];
    const sl = bySeason.get(p) || [];
    for (let i = 0; i < sl.length; i += 3) sea.push(sl.slice(i, i + 3));
    sea.sort((a, b) => a[0] - b[0]);
    out.index.set(p, [ri, items.length, si, sea.length]);
    for (const [s, e, x, v, k] of items) { out.rows.set([(s << 16 | e) >>> 0, x, v, k], ri * ROW); ri++; }
    for (const [s, n, m] of sea) { out.seasons.set([s, n, m], si * SEA); si++; }
  }
  return out;
}

// A show's IMDb episodes: { rows: [{ s, e, rating, votes, t (titleKey, 0 = none) }], seasons: [{ s, count, max }] }, or null when IMDb has no
// rated episode of it (or the datasets haven't been read yet).
export function episodesOf(imdbId) {
  const at = ID.test(String(imdbId || '')) && db.index.get(imdbId);
  if (!at) return null;
  const [rs, rn, ss, sn] = at;
  const rows = [], seasons = [];
  for (let i = rs; i < rs + rn; i++) {
    const w = db.rows[i * ROW];
    rows.push({ s: w >>> 16, e: w & 0xffff, rating: db.rows[i * ROW + 1] / 10, votes: db.rows[i * ROW + 2], t: db.rows[i * ROW + 3] });
  }
  for (let i = ss; i < ss + sn; i++) seasons.push({ s: db.seasons[i * SEA], count: db.seasons[i * SEA + 1], max: db.seasons[i * SEA + 2] });
  return { rows, seasons };
}

export const ready = () => db.index.size > 0;
export const use = (next) => { db = next; }; // tests

// ---- On disk: imdb-episodes.bin (rows then seasons) + imdb-episodes.json (when, sizes, index) ----
const files = () => ({ bin: path.join(dir, 'imdb-episodes.bin'), json: path.join(dir, 'imdb-episodes.json') });

function load() {
  try {
    const { bin, json } = files();
    const meta = JSON.parse(fs.readFileSync(json, 'utf8'));
    const buf = fs.readFileSync(bin);
    if (meta.v !== FORMAT || buf.length !== (meta.rows * ROW + meta.seasons * SEA) * 4) return;
    const words = new Uint32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    db = { at: meta.at, index: new Map(meta.index.map(([p, ...x]) => [p, x])), rows: words.subarray(0, meta.rows * ROW), seasons: words.subarray(meta.rows * ROW) };
  } catch { /* first start: read below */ }
}

async function save(next) {
  const { bin, json } = files();
  await fs.promises.mkdir(dir, { recursive: true });
  const both = Buffer.concat([Buffer.from(next.rows.buffer, next.rows.byteOffset, next.rows.byteLength),
    Buffer.from(next.seasons.buffer, next.seasons.byteOffset, next.seasons.byteLength)]);
  await fs.promises.writeFile(`${bin}.part`, both);
  await fs.promises.rename(`${bin}.part`, bin);
  await fs.promises.writeFile(json, JSON.stringify({ v: FORMAT, at: next.at, rows: next.rows.length / ROW, seasons: next.seasons.length / SEA,
    index: [...next.index].map(([p, x]) => [p, ...x]) }));
}

const linesOf = (file) => readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });

async function download(name, fetcher) {
  const file = path.join(dir, `${name}.tsv.gz`);
  const r = await fetcher(`${BASE}/${name}.tsv.gz`, { signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!r.ok || !r.body) throw new Error(`${name} answered ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(`${file}.part`));
  await fs.promises.rename(`${file}.part`, file);
  return file;
}

// Reads the datasets again when the copy here is a week old (in the background; one at a time).
export function refresh({ fetcher = fetch, now = Date.now() } = {}) {
  if (!dir || running || now - (db.at || 0) < REFRESH) return running || Promise.resolve(false);
  running = (async () => {
    const got = [];
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      got.push(await download('title.episode', fetcher), await download('title.ratings', fetcher), await download('title.basics', fetcher));
      const next = await build(linesOf(got[0]), linesOf(got[1]), now, linesOf(got[2]));
      if (next.index.size < 1000) throw new Error('the datasets look cut short');
      await save(next);
      db = next;
      console.log(`[imdb] episode scores for ${next.index.size} shows`);
      return true;
    } catch (e) {
      console.log(`[imdb] ${e.message || e}`);
      db.at = now - REFRESH + RETRY; // try again in a few hours
      return false;
    } finally {
      for (const f of got) fs.promises.rm(f, { force: true }).catch(() => {});
      running = null;
    }
  })();
  return running;
}

// cacheDir: where the packed copy lives. Loads it, and reads the datasets when it's missing or a week old.
export function init({ cacheDir, fetcher = fetch, enabled = true } = {}) {
  if (!enabled || !cacheDir) return Promise.resolve(false);
  dir = cacheDir;
  load();
  return refresh({ fetcher });
}
