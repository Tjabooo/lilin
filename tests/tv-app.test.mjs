import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('There is one TV app: the Tizen shell loads /tv under the Lilin package', () => {
  const config = read('tv/tizen/config.xml.in');
  const shell = read('tv/tizen/shell.js');
  assert.match(config, /LilTvApp01\.Lilin/);
  assert.match(config, /<name>Lilin<\/name>/);
  assert.match(shell, /\/tv-rs\/host\.js/);
  assert.doesNotMatch(shell + config, /tv-preview|LilTvPrv01/);
  assert.equal(fs.existsSync(new URL('../public/tv-preview', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../tv/tizen-preview', import.meta.url)), false);
});

test('Tizen shell parses as old-browser JavaScript', () => {
  assert.doesNotThrow(() => new vm.Script(read('tv/tizen/shell.js')));
});

test('Rust TV app: every line has Swedish, and the shells start it with no JavaScript app to fall back on', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(read('public/tv/sv.js'), sandbox);
  const strings = sandbox.window.LilinTvStrings;
  const dir = new URL('../tv/rust/src/', import.meta.url);
  const src = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.rs')).map((f) => fs.readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const lines = [...src.matchAll(/(?<![A-Za-z_])t!\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.ok(lines.length > 100);
  for (const line of lines) assert.ok(line in strings, line);
  const shell = read('tv/tizen/shell.js');
  assert.match(shell, /\/tv-rs\/host\.js/);
  assert.match(shell, /onFail: retry/);
  const android = read('tv/android/app/src/main/assets/shell.html');
  for (const s of [shell, android]) assert.doesNotMatch(s, /\/tv\/(tv|logic)\.js|tv\.css|tv-engine/);
  for (const gone of ['tv.js', 'tv.css', 'logic.js']) assert.equal(fs.existsSync(new URL('../public/tv/' + gone, import.meta.url)), false, gone);
});

test('Rust TV host is old-browser JavaScript and the built app is in public/', () => {
  const host = read('public/tv-rs/host.js');
  assert.doesNotThrow(() => new vm.Script(host));
  assert.doesNotMatch(host, /\?\./, 'Chrome 69 must not see optional chaining');
  assert.doesNotMatch(host, /\?\?/, 'Chrome 69 must not see nullish coalescing');
  const wasm = fs.readFileSync(new URL('../public/tv-rs/lilin_tv.wasm', import.meta.url));
  assert.deepEqual([...wasm.subarray(0, 4)], [0, 0x61, 0x73, 0x6d]);
  // Every function Rust imports is one host.js provides.
  const mod = new WebAssembly.Module(wasm);
  for (const imp of WebAssembly.Module.imports(mod)) assert.match(host, new RegExp('\\b' + imp.name + ': '), imp.name);
});

test('Rust TV app survives a lost WebGL context (Fire TV drops them under memory pressure)', () => {
  const host = read('public/tv-rs/host.js');
  // The browser only gives a context back when the loss was prevented; then everything on the GPU is built again.
  assert.match(host, /webglcontextlost[\s\S]*?preventDefault\(\)/);
  assert.match(host, /webglcontextrestored[\s\S]*?glSetup\(\)[\s\S]*?textReset\(\)[\s\S]*?gl_restored\(\)/);
  const mod = new WebAssembly.Module(fs.readFileSync(new URL('../public/tv-rs/lilin_tv.wasm', import.meta.url)));
  assert.ok(WebAssembly.Module.exports(mod).some((e) => e.name === 'gl_restored'));
  // Text lines are read back from their canvas: it must stay in memory, not on the GPU.
  assert.match(host, /getContext\('2d', \{ willReadFrequently: true \}\)/);
});

test('The TV splash keeps its logo: the wordmark is there before the first frame, never typed in another font meanwhile', () => {
  const host = read('public/tv-rs/host.js');
  assert.match(host, /fontsReady\(\),\s*markReady\(\),/);
  assert.match(host, /url === markUrl && mark[\s\S]*?upload\(first\)/, 'past the one-picture-a-frame queue');
  assert.match(read('tv/rust/src/lib.rs'), /ui::wordmark_first\(&mut a\.cx\)/);
  assert.match(read('tv/rust/src/ui.rs'), /None if cx\.im\.failed\(&url\) => \{[^}]*"LILIN"/);
});

test('A pointer (LG’s Magic Remote) clicks what it’s on: host.js passes it on, and every screen says where its things are', () => {
  const host = read('public/tv-rs/host.js');
  const mod = new WebAssembly.Module(fs.readFileSync(new URL('../public/tv-rs/lilin_tv.wasm', import.meta.url)));
  const out = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const name of ['point', 'tap', 'wheel']) assert.ok(out.includes(name), name);
  for (const type of ['mousemove', 'mousedown', 'mouseup', 'wheel', 'cursorStateChange']) assert.ok(host.includes(`['${type}', on`), type);
  // Two functions with one name: the later one quietly takes over (all text was gone when `place` did).
  const app = host.slice(host.indexOf('function startApp('));
  const names = [...app.matchAll(/^    function (\w+)\(/gm)].map((m) => m[1]);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
  // A new screen that takes keys has to take clicks too. The splash has nothing to press.
  const dir = new URL('../tv/rust/src/screens/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    const parts = fs.readFileSync(new URL(f, dir), 'utf8').split(/^impl Screen for /m).slice(1);
    for (const part of parts) {
      const name = part.match(/^\w+/)[0], body = part.slice(0, part.indexOf('\n}\n'));
      if (name !== 'Boot') assert.match(body, /fn tap\(/, `${f}: ${name}`);
    }
  }
});
