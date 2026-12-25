// The wave on Discover's big pictures passes behind the people in them. For that every picture needs a mask of its
// background, made once by tools/hero-cutout.py (HERO_CUTOUT_PYTHON, optional) and kept in CACHE_DIR/hero-cutouts.
// A title's pictures are tried best liked first: the first with a clean cut-out becomes its banner. With none, the
// first where the wave can fade out around a missed face, then one with nobody in it; with none of those either
// its best liked picture, where the wave shows faintly across people but not across a face. A picture nobody has looked at never gets one: no wave across a face.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../tools/hero-cutout.py', import.meta.url));
export const RULES = 1;             // raise it when the tool judges differently: every picture is looked at again
export const PICTURES = 12;         // how many of a title's pictures are tried
const BATCH = 2;                    // titles per run of the tool (it loads the model once per run)
const NEEDS_MEMORY = 9 * 1024 ** 3; // the model peaks at 7 GB for a few seconds
const RETRY_MS = 10 * 60_000;
const KEEP_MS = 60 * 24 * 3600_000;
const MAX_BYTES = 12 * 1024 ** 2;

export const nameOf = (url) => crypto.createHash('sha1').update(url).digest('hex').slice(0, 20);
const smaller = (url) => url.replace(/(image\.tmdb\.org\/t\/p\/)(w780|original)\//, '$1w1280/');

// What a title shows, from what is known about its pictures. known: url → { grade } | undefined.
// → `pick`: { url, grade } for a picture with a wave, null for none; `todo` when pictures are still unseen.
// TMDB's order moves with its votes, so an unseen picture can turn up first any day: a title that has a clean one
// stays on it, and one with a lesser one keeps that until the new picture has been looked at.
export function choose(urls, known) {
  let faded = null, scene = null, poor = null, todo = false;
  for (const [i, url] of urls.entries()) {
    const k = known(url);
    if (!k) { todo = true; continue; }
    if (k.grade === 'clean' || (k.grade === 'scene' && i === 0)) return { pick: { url, ...k }, todo: false };
    if (k.grade === 'faded') faded ||= { url, ...k };
    if (k.grade === 'scene') scene ||= { url, ...k };
    if (k.grade === 'poor') poor ||= { url, ...k };
  }
  return { pick: faded || scene || (todo ? null : poor), todo };
}

export function createHeroCutouts({ dir, python, models, fetchImpl = fetch, run = runTool, freeMemory = () => os.freemem(), log = () => {}, retryMs = RETRY_MS }) {
  const indexFile = path.join(dir, 'index.json');
  let index = {};
  if (python) {
    fs.mkdirSync(dir, { recursive: true });
    try { const saved = JSON.parse(fs.readFileSync(indexFile, 'utf8')); if (saved.rules === RULES) index = saved.pictures || {}; } catch { /* first run */ }
  }
  const queue = new Map(); // first picture's url → the title's urls
  let working = null, pausedUntil = 0;
  const save = async () => {
    await fsp.writeFile(`${indexFile}.tmp`, JSON.stringify({ rules: RULES, pictures: index }));
    await fsp.rename(`${indexFile}.tmp`, indexFile);
  };
  const known = (url) => index[nameOf(url)];

  // A billboard title with its pictures (best liked first) → the same title, with `backdrop` and `cut` set.
  function dress(t, urls) {
    if (!python || !urls?.length) return t;
    const list = [...new Set(urls)].filter((u) => /^https:\/\//.test(u)).slice(0, PICTURES);
    if (!list.length) return t;
    const now = Date.now();
    for (const u of list) { const k = known(u); if (k) k.used = now; }
    const { pick, todo } = choose(list, known);
    if (todo) { queue.set(list[0], list); work(); }
    return pick ? { ...t, backdrop: pick.url, cut: { src: `/api/hero-cut/${nameOf(pick.url)}.webp` } } : t;
  }

  function work() {
    if (working || !queue.size || Date.now() < pausedUntil) return working;
    working = drain().catch((e) => { pausedUntil = Date.now() + retryMs; log(`[hero] ${e.message}`); })
      .finally(() => { working = null; if (queue.size) setTimeout(work, Math.max(1000, pausedUntil - Date.now())).unref(); });
    return working;
  }

  async function drain() {
    while (queue.size) {
      if (freeMemory() < NEEDS_MEMORY) throw new Error('not enough free memory for a cut-out right now, trying again later');
      const titles = [...queue].slice(0, BATCH);
      const tmp = await fsp.mkdtemp(path.join(dir, 'work-'));
      try {
        const jobs = (await Promise.all(titles.map(([, urls]) => Promise.all(urls.filter((u) => !known(u)).map((u) => download(u, tmp, u === urls[0]))))))
          .map((pics) => pics.filter(Boolean));
        const wanted = jobs.flat().length;
        if (!wanted) throw new Error('no banner picture could be fetched');
        const results = await run({ python, tool: TOOL, ask: { models, out: dir, threads: Math.min(6, Math.max(1, os.availableParallelism() >> 1)), jobs } });
        if (!results.length) throw new Error('the cut-out tool gave no answer');
        for (const r of results) index[r.name] = { grade: r.grade, why: r.why, used: Date.now() };
        await save();
        for (const [k] of titles) queue.delete(k);
        const n = (g) => results.filter((r) => r.grade === g).length;
        log(`[hero] ${titles.length} titles, ${results.length} pictures: ${n('clean')} clean, ${n('scene')} with nobody in them, ${n('faded')} faded, ${n('poor')} poor, ${n('none')} unreadable`);
      } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
    }
    await prune();
  }

  async function download(url, tmp, best) {
    try {
      const r = await fetchImpl(smaller(url), { signal: AbortSignal.timeout(20_000) });
      if (r.status === 404) { index[nameOf(url)] = { grade: 'none', why: 'gone', used: Date.now() }; return null; }
      if (!r.ok) return null;
      const body = Buffer.from(await r.arrayBuffer());
      if (!body.length || body.length > MAX_BYTES) return null;
      const file = path.join(tmp, nameOf(url));
      await fsp.writeFile(file, body);
      return { name: nameOf(url), path: file, best };
    } catch { return null; }
  }

  // Pictures nobody has been shown for two months.
  async function prune() {
    const old = Object.keys(index).filter((n) => Date.now() - (index[n].used || 0) > KEEP_MS);
    for (const n of old) { delete index[n]; await fsp.rm(path.join(dir, `${n}.webp`), { force: true }); }
    if (old.length) await save();
  }

  // The file behind /api/hero-cut/<name>.webp, or null.
  const file = (name) => (/^[0-9a-f]{20}\.webp$/.test(name) && index[name.slice(0, 20)]?.grade !== 'none' && index[name.slice(0, 20)] ? path.join(dir, name) : null);

  return { on: Boolean(python), dress, file, idle: () => working || Promise.resolve(), size: () => queue.size };
}

function runTool({ python, tool, ask }) {
  return new Promise((resolve, reject) => {
    const nice = process.platform !== 'win32';
    const child = execFile(nice ? 'nice' : python, [...(nice ? ['-n', '19', python] : []), '-I', tool], { timeout: 20 * 60_000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      const lines = String(stdout).split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      if (err && !lines.length) reject(new Error(String(stderr || err.message).trim().split('\n').pop()));
      else resolve(lines);
    });
    child.stdin.on('error', () => {}); // it died before reading: the callback has the reason
    child.stdin.end(JSON.stringify(ask));
  });
}
