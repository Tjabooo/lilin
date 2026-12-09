import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';

// The server loads the web app's language file too (src/notes.js → public/notes-import.js → public/i18n.js).
// Node 25+ has a localStorage of its own that warns when touched without --localstorage-file: every start of
// Lilin logged an ExperimentalWarning. Outside a page the file must leave it alone.
test('loading the web app’s language file on the server touches no browser storage', async () => {
  const file = pathToFileURL(fileURLToPath(new URL('../public/i18n.js', import.meta.url))).href;
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(file)}); console.log(m.lang);`]);
  assert.equal(stdout.trim(), 'en');
  assert.equal(stderr.trim(), '');
});
