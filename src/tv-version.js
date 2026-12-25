// Which TV app this server hands out right now (GET /api/tv/version): `app` changes whenever the screens the TV loads
// at start change (public/tv-rs), `android` is the version of the Android app itself, when there is one. A running TV
// compares it with what it started with and starts over when nobody is using it (tv/rust/src/updates.rs).
// `now` is there after an owner pressed Update now (House → Server rules, POST /api/tv/update): TVs on an older version
// then start over as soon as they aren't playing. It counts for the version it was pressed for, not for later ones.
// `number` is the version people see (TV Settings, House → Machines): every new `app` gets the next one by itself, kept
// in `numbers` so an older TV's version still has its number.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILES = ['host.js', 'lilin_tv.wasm'];

export function createTvVersion({ dir, android = () => null, file = null, numbers = null }) {
  let pushed = null; // the version an owner told every TV to get
  try { pushed = JSON.parse(fs.readFileSync(file, 'utf8')).app || null; } catch { /* never pressed */ }
  let last = { key: '', hash: null };
  let known = []; // [{ app, number, at }], oldest first
  const readNumbers = () => {
    try { const list = JSON.parse(fs.readFileSync(numbers, 'utf8')); if (Array.isArray(list)) known = list; } catch { /* none yet */ }
  };
  if (numbers) readNumbers();
  const numberOf = (hash) => (hash && known.find((v) => v.app === hash)?.number) || null;
  function numbered(hash) {
    if (!numbers || !hash || numberOf(hash)) return numberOf(hash);
    readNumbers(); // during a live update the other process may have just numbered it
    if (numberOf(hash)) return numberOf(hash);
    const next = [...known, { app: hash, number: Math.max(0, ...known.map((v) => v.number || 0)) + 1, at: Date.now() }];
    try {
      fs.writeFileSync(`${numbers}.tmp`, JSON.stringify(next));
      fs.renameSync(`${numbers}.tmp`, numbers);
    } catch { return null; } // couldn't be kept: no number rather than one that changes
    known = next;
    return numberOf(hash);
  }
  function app() {
    try {
      const files = FILES.map((f) => path.join(dir, f));
      const key = files.map((f) => { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; }).join('|');
      if (key !== last.key) {
        const h = crypto.createHash('sha1');
        for (const f of files) h.update(fs.readFileSync(f));
        last = { key, hash: h.digest('hex').slice(0, 16) };
      }
      return last.hash;
    } catch { return null; } // mid-deploy, or no TV app here: the TV just asks again later
  }
  const version = () => {
    const now = app();
    const number = numbered(now);
    return { app: now, android: android()?.versionCode || null, ...(number ? { number } : {}), ...(now && now === pushed ? { now: true } : {}) };
  };
  version.pushed = () => { const now = app(); return Boolean(now) && now === pushed; }; // is the newest one being pushed?
  version.number = numberOf; // the number of any version this server has handed out
  version.push = () => {
    const now = app();
    if (!now) return false;
    if (file) {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ app: now, at: Date.now() }));
      fs.renameSync(`${file}.tmp`, file);
    }
    pushed = now;
    return true;
  };
  return version;
}
