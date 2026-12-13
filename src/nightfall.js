// nightfall: a one-off scene in the player for one account, armed by hand on the server:
//   node src/nightfall.js arm <userId>   |   node src/nightfall.js disarm   |   node src/nightfall.js status
// While armed, that person's /api/status carries me.fx.nightfall and public/nightfall.js plays it once, at a random
// point of their next film or episode. The page reports it played (POST /api/me/fx) and the server disarms it.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DATA_DIR } from './paths.js';
import { writeStateFile } from './state-file.js';

const FILE = path.join(DATA_DIR, '.lilin-nightfall.json');

function read() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; }
}
const write = (s) => writeStateFile(FILE, `${JSON.stringify(s, null, 2)}\n`);

// Never aimed at these accounts, whatever the state file says: ebi (user 11) has Long QT syndrome, where a
// startle can trigger a dangerous heart rhythm (she told us 2026-12-13). Jump scares are off for her for good.
export const PROTECTED = new Set([11]);
export const armedFor = (userId) => { const s = read(); return Boolean(s.armed && userId != null && s.user === userId && !PROTECTED.has(userId)); };

// Called by the page as it starts: the scene never plays twice, even on another device.
export function played(userId) {
  const s = read();
  if (!s.armed || s.user !== userId) return false;
  write({ ...s, armed: false, playedAt: new Date().toISOString() });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [cmd, id] = process.argv.slice(2);
  if (cmd === 'arm' && PROTECTED.has(Number(id))) { console.error(`refused: user ${id} must never get a jump scare (medical)`); process.exit(3); }
  if (cmd === 'arm' && /^\d+$/.test(id || '')) write({ armed: true, user: Number(id), armedAt: new Date().toISOString() });
  else if (cmd === 'disarm') write({ ...read(), armed: false });
  else if (cmd !== 'status') { console.error('usage: node src/nightfall.js arm <userId> | disarm | status'); process.exit(2); }
  console.log(read());
}
