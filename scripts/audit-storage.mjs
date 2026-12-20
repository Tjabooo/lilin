// Read-only cross-check independent of the worker's cached library. No paths,
// filenames or individual account details go to standard output.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../src/paths.js';
import { EXTRAS_FOLDER } from '../src/download-paths.js';
import { storageReport } from '../src/storage-report.js';

async function main() {
  if (!process.env.MEDIA_DIR) throw new Error('Missing media root');
  const root = path.resolve(process.env.MEDIA_DIR);
  const files = [];
  let excluded = 0;
  async function walk(dir, depth) {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (/^[.$]/.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 6 && !(depth >= 2 && EXTRAS_FOLDER.test(e.name))) await walk(full, depth + 1);
        else excluded++;
      } else if (e.isFile() && /\.(mp4|m4v|mov|mkv|webm|avi)$/i.test(e.name) && !/\bsample\b/i.test(e.name) && !e.name.includes('.lilin-tmp')) {
        const key = path.relative(root, full).slice(0, -path.extname(e.name).length).split(path.sep).join('/').toLowerCase();
        files.push({ key, size: (await fs.stat(full)).size });
      }
    }
  }
  await walk(root, 0);
  const db = new DatabaseSync(path.join(DATA_DIR, '.lilin.db'), { readOnly: true });
  try {
    db.exec('BEGIN');
    console.log(JSON.stringify({ excludedDirectories: excluded, ...storageReport(db, files) }));
  } finally { db.close(); }
}

main().catch(() => { console.error('Inventory incomplete. Check the media root, access and database schema.'); process.exitCode = 1; });
