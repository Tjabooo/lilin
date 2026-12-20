import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
// Windows checkouts may have CRLF line endings.
const read = (f) => fs.readFileSync(new URL(f, root), 'utf8').replace(/\r\n/g, '\n');

// install.sh and install.ps1 move a fixed list of application files on update (everything else in the folder is
// data: .env, the database, state files). A program file missing from the list stays at the old version, or is
// missing entirely on a fresh install, so every tracked top-level script and the What's new notes must be listed.
function shellItems() {
  return read('install.sh').match(/^APP_ITEMS="([^"]+)"/m)[1].split(/\s+/);
}
function powershellItems() {
  const block = read('install.ps1').match(/^\$AppItems = ([\s\S]+?)\n\n/m)[1];
  return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}
function trackedTopLevel() {
  try {
    return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && !f.includes('/'));
  } catch { return null; }
}

test('both installers move the same application files', () => {
  assert.deepEqual([...shellItems()].sort(), [...powershellItems()].sort());
});

test('the installers carry every program file the server and service need', () => {
  const items = new Set(shellItems());
  for (const f of ['server.js', 'supervisor.js', 'setup.js', 'maintenance.js', 'once-link.js', 'package.json',
    'whats-new.json', 'whats-new.sv.json', 'src', 'public', 'agents', 'tools', 'start-lilin.cmd']) {
    assert.ok(items.has(f), `${f} is missing from the installers' file list`);
  }
});

test('every tracked top-level script is in the installers\' file list', (t) => {
  const tracked = trackedTopLevel();
  if (!tracked) return t.skip('not a git checkout');
  const items = new Set(shellItems());
  const missing = tracked.filter((f) => /\.(js|mjs|cmd)$/.test(f) || /^whats-new.*\.json$/.test(f)).filter((f) => !items.has(f));
  assert.deepEqual(missing, []);
});
