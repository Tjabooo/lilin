// A tiny server run by supervisor.js in tests/live-update.test.mjs, wired up like src/server.js.
import http from 'node:http';
import fs from 'node:fs';
import * as lifecycle from '../../src/lifecycle.js';

if (process.env.HANDOVER_FAIL && fs.existsSync(process.env.HANDOVER_FAIL)) process.exit(3); // a broken update

let ticks = 0;
setInterval(() => { ticks++; }, 20).unref(); // background work
const server = http.createServer(lifecycle.handler((req, res) => {
  if (req.url === '/pid') return res.end(JSON.stringify({ pid: process.pid, ticks, ...lifecycle.status() }));
  if (req.url === '/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': hi\n\n'); return; }
  if (req.url === '/stream') {
    // 30 chunks, 100 ms apart: a film still streaming from the old worker while the new one takes over.
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Pid': String(process.pid) });
    let n = 0;
    const t = setInterval(() => { res.write(Buffer.alloc(1000, 1)); if (++n === 30) { clearInterval(t); res.end(); } }, 100);
    return;
  }
  res.statusCode = 404; res.end();
}));
lifecycle.attach(server);
server.listen(Number(process.env.PORT), '127.0.0.1');
