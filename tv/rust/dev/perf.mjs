// Measures how heavy the TV app is on a slow TV, in headless Chromium with the CPU slowed down:
//   node tv/rust/dev/perf.mjs http://localhost:8099/?android out-dir [slowdown, 6] [profile]
// Per part (moving along a row, down the rows, a title page, search): the page's work per frame (typical, 95th
// percentile, worst), frames that miss 30 fps, the time from a key to the frame that shows it, how much the GPU paints
// (in whole screens per frame), boxes, draw calls, and what text and pictures cost. "profile": the slowest functions too.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [url, out, slow = '6', prof] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tvperf-'));
const chrome = spawn(process.env.CHROME || 'chromium', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1920,1080', '--hide-scrollbars',
  '--force-device-scale-factor=1', '--mute-audio', '--disable-web-security', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const ws = await new Promise((ok) => { let b = ''; chrome.stderr.on('data', (d) => { b += d; const m = b.match(/listening on (ws:\/\/\S+)/); if (m) ok(m[1]); }); });
const page = (await (await fetch(`http://127.0.0.1:${new URL(ws).port}/json/list`)).json()).find((t) => t.type === 'page');
const sock = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => sock.addEventListener('open', r));
let id = 0; const waiting = new Map();
sock.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') console.log('error in the page:', m.params.exceptionDetails.exception?.description);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); sock.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result.result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(function () {
  var P = WebGLRenderingContext.prototype, C = CanvasRenderingContext2D.prototype, now = function () { return performance.now(); };
  var F = window.__F = {}, v = null;
  F.clear = function () { F.frames = []; F.cpu = []; F.at = []; F.keys = []; F.lag = []; F.text = [0, 0]; F.pics = [0, 0, 0]; F.cur = null; };
  F.clear();
  var sub = P.bufferSubData, de = P.drawElements, ti = P.texImage2D, ts = P.texSubImage2D, gd = C.getImageData, ft = C.fillText, raf = window.requestAnimationFrame;
  P.bufferSubData = function (t, o, d) {
    if (t === 34962) {
      var a = new Float32Array(d.buffer, d.byteOffset, d.byteLength / 4);
      if (o === 0) { if (!v) v = new Float32Array(16001 * 52); v.set(a); F.cur = { px: 0, quads: 0, calls: 0 }; F.frames.push(F.cur); } else v.set(a, o / 4);
    }
    return sub.apply(this, arguments);
  };
  P.drawElements = function (m, n, t, o) {
    if (F.cur && v) { F.cur.calls++; for (var i = o / 12; i < o / 12 + n / 6; i++) { var b = i * 52; F.cur.px += Math.abs((v[b + 39] - v[b]) * (v[b + 40] - v[b + 1])); F.cur.quads++; } }
    return de.apply(this, arguments);
  };
  function timed(f, sum, count) { return function () { var a = now(), r = f.apply(this, arguments); sum(now() - a, this, arguments, r); return r; }; }
  P.texImage2D = timed(ti, function (ms, _, a) { if (a.length === 6) { F.pics[0]++; F.pics[1] += ms; F.pics[2] += a[5].width * a[5].height * 4 / 1048576; } });
  P.texSubImage2D = timed(ts, function (ms) { F.text[1] += ms; });
  C.getImageData = timed(gd, function (ms) { F.text[0]++; F.text[1] += ms; });
  C.fillText = timed(ft, function (ms) { F.text[1] += ms; });
  window.requestAnimationFrame = function (f) { return raf.call(window, function (t) {
    var a = now(); f(t); var z = now(); F.cpu.push(z - a); F.at.push(a);
    if (F.keys.length) { F.keys.forEach(function (k) { F.lag.push(z - k); }); F.keys = []; }
  }); };
  document.addEventListener('keydown', function (e) { F.keys.push(e.timeStamp); }, true);
})();` });
await send('Emulation.setCPUThrottlingRate', { rate: Number(slow) || 1 });
await send('Page.navigate', { url });
const KEY = { L: 37, U: 38, R: 39, D: 40, E: 13, B: 10009 };
const key = async (k) => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: KEY[k], nativeVirtualKeyCode: KEY[k] });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: KEY[k], nativeVirtualKeyCode: KEY[k] });
};
const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, n + '.png'), Buffer.from(r.result.data, 'base64')); };
const q = (a, p) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
const n1 = (x) => x.toFixed(1).padStart(5);
async function part(name, keys, gap) {
  await ev('__F.clear(),1');
  if (prof) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 500 }); await send('Profiler.start'); }
  for (const k of keys) { await key(k); await sleep(gap); }
  await sleep(700);
  const r = JSON.parse(await ev('JSON.stringify({f:__F.frames,c:__F.cpu,l:__F.lag,a:__F.at,t:__F.text,p:__F.pics})'));
  const gaps = r.a.slice(1).map((x, i) => x - r.a[i]).filter((x) => x < 400); // while frames follow each other
  const px = r.f.map((x) => x.px / 2073600), avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  console.log(`${name.padEnd(11)} frames ${String(r.c.length).padStart(4)} | work ms p50 ${n1(q(r.c, .5))} p95 ${n1(q(r.c, .95))} max ${n1(Math.max(0, ...r.c))} over 33 ms ${String(r.c.filter((x) => x > 33).length).padStart(3)}`
    + ` | between frames p50 ${n1(q(gaps, .5))} p95 ${n1(q(gaps, .95))}`
    + ` | key ms p50 ${n1(q(r.l, .5))} max ${n1(Math.max(0, ...r.l))} | screens avg ${avg(px).toFixed(2)} max ${Math.max(0, ...px).toFixed(2)} | boxes ${q(r.f.map((x) => x.quads), .5)} calls ${q(r.f.map((x) => x.calls), .5)}`
    + ` | text ${r.t[0]} in ${r.t[1].toFixed(0)} ms | pics ${r.p[0]} in ${r.p[1].toFixed(0)} ms, ${r.p[2].toFixed(0)} MB`);
  if (prof) {
    const p = (await send('Profiler.stop')).result.profile, self = new Map(), by = new Map(p.nodes.map((n) => [n.id, n]));
    p.samples.forEach((s, i) => { const c = by.get(s).callFrame, k = `${c.functionName || '(anonymous)'}:${c.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + p.timeDeltas[i] / 1000); });
    [...self].filter(([k]) => !/^\((idle|program|root)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, ms]) => console.log(`      ${ms.toFixed(0).padStart(6)} ms ${k}`));
  }
}
await sleep(7000); await key('E'); await sleep(2500);
await shot('home');
await part('row right', [...'RRRRRRRR'], 350);
await part('rows down', [...'DDDDDD'], 450);
await shot('down');
await part('held right', [...'RRRRRRRRRRRRRRRR'], 90);
await part('rows up', [...'UUUUU'], 450);
await part('open title', ['E'], 2200); await shot('title');
await part('title page', [...'DDDRRRUUU'], 350);
sock.close(); chrome.kill();
await new Promise((r) => chrome.once('exit', r));
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still closing */ }
