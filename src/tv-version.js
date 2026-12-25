// Which TV app this server hands out right now (GET /api/tv/version): `app` changes whenever the screens the TV loads
// at start change (public/tv-rs), `android` is the version of the Android app itself, when there is one. A running TV
// compares it with what it started with and starts over when nobody is using it (tv/rust/src/updates.rs).
// `now` is there after an owner pressed Update now (House → Server rules, POST /api/tv/update): TVs on an older version
// then start over as soon as they aren't playing. It counts for the version it was pressed for, not for later ones.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILES = ['host.js', 'lilin_tv.wasm'];

export function createTvVersion({ dir, android = () => null, file = null }) {
  let pushed = null; // the version an owner told every TV to get
  try { pushed = JSON.parse(fs.readFileSync(file, 'utf8')).app || null; } catch { /* never pressed */ }
  let last = { key: '', hash: null };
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
    return { app: now, android: android()?.versionCode || null, ...(now && now === pushed ? { now: true } : {}) };
  };
  version.pushed = () => { const now = app(); return Boolean(now) && now === pushed; }; // is the newest one being pushed?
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
