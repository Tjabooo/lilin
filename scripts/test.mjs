// npm test: the test files under one throwaway temp folder that goes when they finish. Many tests make their own
// folders in the system temp dir and leave them behind; after enough runs those filled /tmp.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-tests-'));
const files = process.argv.slice(2);
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=8', ...(files.length ? files : ['tests/*.test.mjs'])], {
  stdio: 'inherit', env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir },
});
fs.rmSync(dir, { recursive: true, force: true });
process.exit(r.status ?? 1);
