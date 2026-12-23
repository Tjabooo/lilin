// Pictures from comic sources and cover hosts, passed on as they came: an SVG among them must not be a page of this
// site when it's opened on its own, and a cached file that goes missing ends one response, not the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { cover } from '../src/manga.js';
import { pipeFile } from '../src/send-file.js';

const serve = async (handler) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1'); await once(s, 'listening'); return { s, url: `http://127.0.0.1:${s.address().port}` }; };

test('a source’s SVG is sent without the right to run scripts', async () => {
  const from = await serve((req, res) => { res.writeHead(200, { 'content-type': 'image/svg+xml' }); res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'); });
  const keep = process.env.MANGA_URL;
  process.env.MANGA_URL = from.url;
  const site = await serve((req, res) => { cover(res, 7).catch(() => res.destroy()); });
  try {
    const r = await fetch(`${site.url}/x`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'.*sandbox/);
    await r.text();
  } finally { if (keep == null) delete process.env.MANGA_URL; else process.env.MANGA_URL = keep; from.s.close(); site.s.close(); }
});

test('a cached picture that is gone ends its response only', async () => {
  const site = await serve((req, res) => { if (req.url === '/ok') return res.end('ok'); res.writeHead(200, { 'content-length': 5 }); return pipeFile(res, '/nowhere/at/all.jpg'); });
  try {
    await assert.rejects(fetch(`${site.url}/gone`).then((r) => r.text()));
    assert.equal(await (await fetch(`${site.url}/ok`)).text(), 'ok');
  } finally { site.s.close(); }
});
