// Where Lilin keeps its state. DATA_DIR defaults to the application folder, which is where every
// release before 1.1 kept it, so existing installations keep working without a migration.
import fs from 'node:fs';
import path from 'node:path';
import { APP_DIR } from './env.js';

export { APP_DIR };
export const PUBLIC_DIR = path.join(APP_DIR, 'public');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : APP_DIR;
// Copies Lilin can always make again (browser copies, previews, share copies). CACHE_DIR puts them on
// another drive than the state, e.g. a big media drive instead of a small system SSD.
export const CACHE_DIR = process.env.CACHE_DIR ? path.resolve(process.env.CACHE_DIR) : path.join(DATA_DIR, 'cache');

// State files and folders that belong to an installation. Used by the data-dir guard, backups,
// `setup.js migrate-data` and `setup.js doctor`. cache/ is rebuilt automatically and isn't listed.
export const STATE_FILES = [
  '.lilin.db', '.lilin.db-wal', '.lilin.db-shm', '.lilin-secret',
  '.lilin-activity.jsonl', '.lilin-clip-titles.json', '.lilin-convert.json', '.lilin-credits.json',
  '.lilin-episode-order.json', '.lilin-house.json', '.lilin-invites.json', '.lilin-load.json',
  '.lilin-power.json', '.lilin-screentime.json', '.lilin-shares.json', '.lilin-shows.json',
  '.lilin-subfiles.json', '.lilin-subs.json', '.lilin-subsync.json',
];
export const STATE_DIRS = ['.lilin-notes-files', '.lilin-notes-imports', '.lilin-avatars'];

// Everything an installation keeps in `dataDir`: the names above plus whatever else sits there under a ".lilin"
// name, so a newer feature's file (push subscriptions, profile banners, comment pictures, the sign-in key, ...) is
// never left out of a backup or left behind by a move just because nobody added it to a list.
// Not state: temp files, copies set aside by hand (".lilin.db.pre-x", "*.bak*") and the Windows launcher's flag.
const NOT_STATE = /\.(tmp|part)$|\.bak|\.pre-|^\.lilin-stopped$|^\.lilin-tmp/;
export function stateEntries(dataDir = DATA_DIR) {
  const found = new Set([...STATE_FILES, ...STATE_DIRS, 'dub-graft.json'].filter((n) => fs.existsSync(path.join(dataDir, n))));
  let names = [];
  try { names = fs.readdirSync(dataDir); } catch { /* no folder yet */ }
  for (const n of names) if (/^\.lilin[-.]/.test(n) && !NOT_STATE.test(n)) found.add(n);
  return [...found].sort();
}

// Refuses to start with an empty DATA_DIR while the application folder still holds a database:
// that would quietly start a second, empty installation and strand everyone's accounts.
export function dataDirProblem(dataDir = DATA_DIR, appDir = APP_DIR) {
  if (path.resolve(dataDir) === path.resolve(appDir)) return null;
  const here = (dir) => fs.existsSync(path.join(dir, '.lilin.db'));
  if (!here(dataDir) && here(appDir)) {
    return `DATA_DIR is ${dataDir}, but the existing database is still in ${appDir}. `
      + 'Stop Lilin and run `node setup.js migrate-data` to move it, or remove DATA_DIR from .env.';
  }
  return null;
}

export function ensureDataDir(dataDir = DATA_DIR) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
}

// Files in the data folder that hold secrets: the key that signs play links and sessions, the sign-in
// provider's private key, the database (password hashes, sessions, Notes) and the push keys.
export const SECRET_FILES = ['.lilin-secret', '.lilin-oidc-key.pem', '.lilin.db', '.lilin.db-wal', '.lilin.db-shm', '.lilin-push.json'];

// Which of these files other accounts on the machine can read (POSIX: any "group" or "others" bit).
export function readableByOthers(files) {
  return files.filter((f) => { try { return (fs.statSync(f).mode & 0o077) !== 0; } catch { return false; } });
}

// Makes Lilin's own secret files readable by the account Lilin runs as only. New files get the system's
// default (readable by everyone), and files copied from a Windows drive or out of a backup arrive wide open:
// every other account and service on the machine could then read the signing key and the accounts.
// Returns the files it closed. Nothing to do on Windows (the folder's access list decides there).
export function closeSecrets(dataDir = DATA_DIR, platform = process.platform) {
  if (platform === 'win32') return [];
  const closed = [];
  for (const f of readableByOthers(SECRET_FILES.map((name) => path.join(dataDir, name)))) {
    try { fs.chmodSync(f, 0o600); closed.push(f); } catch { /* not ours to change (another owner, a read-only mount) */ }
  }
  return closed;
}
