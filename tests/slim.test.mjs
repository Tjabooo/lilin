import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { slim, slimJs, slimCss } from '../src/slim.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const run = (code) => new Function(slimJs(code))();

test('slimJs drops comments and loose spaces, and nothing that looks like them', () => {
  assert.equal(slimJs('const a = 1; // one\n  /* two */ let b = a + 2;\n'), 'const a=1;\nlet b=a + 2;\n');
  assert.equal(run('return "// no" + \'/* no */\' + `// ${ "a  b" /* yes */ } /* no  */  x`;'), '// no/* no */// a  b /* no  */  x');
  assert.equal(run('return `a ${ [1, 2].map((x) => `<${ x }>`).join(" ") }  b`;'), 'a <1> <2>  b');
  assert.deepEqual(run('const s = "a//b/*c"; return [s.replace(/\\/\\//g, "-"), /[/"]/.test(s), 8 / 2 / 2, (4) / 2];'), ['a-b/*c', true, 2, 2]);
  assert.equal(run('if (true) /x/.test("x"); const a = 1, b = 2; return a + +b - -a;'), 4);
  assert.equal(run('const x = 3\nconst y = 4 // no semicolons\nreturn x\n  * y'), 12);
  assert.equal(run('const o = { return: 6 }; return o.return / 2 / 3;'), 1);
});

test('slimJs keeps every line, so an error still points at the right one', () => {
  const src = 'let a; /* one\n two\n three */\n// four\nlet b;';
  assert.equal(slimJs(src).split('\n').length, src.split('\n').length);
});

test('a script it can’t be sure about goes out as it is', () => {
  assert.throws(() => slimJs('const f = {} / 2;'));
  assert.equal(slim(Buffer.from('// x\nconst f = {} / 2;'), 'text/javascript'), null);
  assert.equal(slim(Buffer.from('<!-- x -->'), 'text/html; charset=utf-8'), null);
});

test('slimCss keeps strings, urls, selectors and empty values', () => {
  assert.equal(slimCss('/* x */\n.a  .b , .c > d {\n  color : red ;\n  content: "/* no */  ;";\n}\n'), '.a .b , .c > d{color : red;content: "/* no */  ;";}');
  assert.equal(slimCss('a { --x: ; background: url(data:image/svg+xml;utf8,a/*b*/c); }'), 'a{--x: ;background: url(data:image/svg+xml;utf8,a/*b*/c);}');
  assert.equal(slimCss('.a/* x */.b { margin: 0 /* y */ 1px }'), '.a/**/.b{margin: 0 1px}');
  assert.equal(slimCss('.a :hover { width: calc(1px + 2px) }'), '.a :hover{width: calc(1px + 2px)}');
});

test('every script in public/ comes out smaller, stable and valid', () => {
  const names = fs.readdirSync(PUBLIC).filter((n) => n.endsWith('.js'));
  for (const name of names) {
    const src = fs.readFileSync(path.join(PUBLIC, name), 'utf8');
    const out = slimJs(src);
    assert.ok(out.length < src.length, name);
    assert.equal(slimJs(out), out, `${name}: twice is the same as once`);
  }
  for (const name of ['app.js', 'manga.js', 'comic-reader.js', 'book-reader.js']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: slimJs(fs.readFileSync(path.join(PUBLIC, name), 'utf8')), encoding: 'utf8' });
    assert.equal(r.status, 0, `${name}: ${r.stderr?.slice(0, 300)}`);
  }
});
