// Which TV app this server hands out right now (GET /api/tv/version): `app` changes whenever the screens the TV loads
// at start change (public/tv-rs), `android` is the version of the Android app itself, when there is one. A running TV
// compares it with what it started with and starts over when nobody is using it (tv/rust/src/updates.rs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILES = ['host.js', 'lilin_tv.wasm'];

export function createTvVersion({ dir, android = () => null }) {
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
  return () => ({ app: app(), android: android()?.versionCode || null });
}
