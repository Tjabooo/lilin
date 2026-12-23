// The Comics front page's lists on disk (CACHE_DIR/<name>.json), so the first visit after an update or a restart shows the
// last ones at once while fresh ones load, instead of waiting several seconds for every source to answer again.
import fs from 'node:fs';
import path from 'node:path';

const MAX_AGE = 2 * 86400000;
export function keeper(name, dirOf) {
  const file = () => { const d = dirOf(); return d ? path.join(d, `${name}.json`) : null; };
  let timer = null;
  return {
    // What was kept, or null (nothing there, too old, or not readable).
    load() {
      try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); return Date.now() - d.at < MAX_AGE ? d.data : null; } catch { return null; }
    },
    // Written a few seconds after the last change: collect() → what to keep.
    save(collect, wait = 5000) {
      if (timer || !file()) return;
      timer = setTimeout(async () => {
        timer = null;
        const f = file();
        try { await fs.promises.mkdir(path.dirname(f), { recursive: true }); await fs.promises.writeFile(`${f}.tmp`, JSON.stringify({ at: Date.now(), data: collect() })); await fs.promises.rename(`${f}.tmp`, f); } catch { /* next change */ }
      }, wait);
      timer.unref();
    },
  };
}
