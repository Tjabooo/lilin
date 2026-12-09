import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createTorrentLine, isLocalUrl, lineSource, tcpOpens } from '../src/torrent-line.js';

// A stalled download with no seeders is removed and picked again, unless the line itself is down: then every
// download looks like that, and removing them would throw away half-done downloads over a router restart.
const IFACES = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
  'wg-torrent': [{ address: '10.9.0.2', family: 'IPv4', internal: false }],
};

test('the line is tested from the address qBittorrent is bound to', () => {
  assert.deepEqual(lineSource({ current_interface_address: '10.9.0.2', current_network_interface: 'wg-torrent' }, { interfaces: IFACES }), { address: '10.9.0.2' });
  assert.deepEqual(lineSource({ current_interface_address: '', current_network_interface: 'wg-torrent' }, { interfaces: IFACES, platform: 'linux' }), { address: '10.9.0.2' });
  assert.deepEqual(lineSource({ current_interface_address: '0.0.0.0', current_network_interface: '' }, { interfaces: IFACES }), { any: true });
  // The tunnel is gone: its interface and address with it.
  const noTunnel = { lo: IFACES.lo, eth0: IFACES.eth0 };
  assert.deepEqual(lineSource({ current_interface_address: '10.9.0.2', current_network_interface: 'wg-torrent' }, { interfaces: noTunnel }), { down: true });
  assert.deepEqual(lineSource({ current_network_interface: 'wg-torrent' }, { interfaces: noTunnel, platform: 'linux' }), { down: true });
  // Not testable from here: qBittorrent on another machine, Windows' interface ids.
  assert.deepEqual(lineSource({ current_interface_address: '10.9.0.2' }, { interfaces: noTunnel, local: false }), { any: true });
  assert.deepEqual(lineSource({ current_network_interface: '{F1E2-GUID}' }, { interfaces: IFACES, platform: 'win32' }), { any: true });
});

test('qBittorrent on this machine is told from one elsewhere', () => {
  assert.equal(isLocalUrl('http://localhost:8081', IFACES), true);
  assert.equal(isLocalUrl('http://127.0.0.1:8081', IFACES), true);
  assert.equal(isLocalUrl('http://[::1]:8081', IFACES), true);
  assert.equal(isLocalUrl('http://192.168.1.20:8081', IFACES), true);
  assert.equal(isLocalUrl('http://192.168.1.99:8081', IFACES), false);
  assert.equal(isLocalUrl('http://qbittorrent:8080', IFACES), false);
  assert.equal(isLocalUrl('', IFACES), false);
});

test('waiting time only counts while the line works, and starts over after an outage', async () => {
  let t = 1_000_000, up = true, tunnel = true;
  const from = [], said = [];
  const line = createTorrentLine({
    prefs: async () => ({ current_interface_address: '10.9.0.2', current_network_interface: 'wg-torrent' }),
    interfaces: () => (tunnel ? IFACES : { lo: IFACES.lo, eth0: IFACES.eth0 }),
    probe: async (host, { localAddress }) => { from.push(localAddress); return up && host === '8.8.8.8'; }, // one answer is enough
    now: () => t, every: 60_000, log: { warn: (m) => said.push(m) },
  });
  assert.equal(line.upSince(), Infinity, 'not looked yet: nothing counts as dead');
  assert.equal(await line.check(), 1_000_000);
  assert.deepEqual([...new Set(from)], ['10.9.0.2']);
  t += 20_000;
  from.length = 0;
  assert.equal(await line.check(), 1_000_000);
  assert.equal(from.length, 0, 'looked at most once a minute');
  t += 60_000;
  assert.equal(await line.check(), 1_000_000, 'still up: counted from the first look');

  up = false; t += 60_000;
  assert.equal(await line.check(), Infinity, 'down: no download has waited long enough');
  t += 60_000;
  assert.equal(await line.check(), Infinity);
  assert.equal(said.filter((m) => /isn’t passing traffic/.test(m)).length, 1, 'said once');
  up = true; t += 60_000;
  assert.equal(await line.check(), t, 'back: waiting starts over from now');
  assert.ok(said.some((m) => /is back/.test(m)));

  // The tunnel's interface is gone: down without trying anything.
  tunnel = false; t += 60_000; from.length = 0;
  assert.equal(await line.check(), Infinity);
  assert.equal(from.length, 0);
  tunnel = true; t += 60_000;
  const back = t;
  assert.equal(await line.check(), back);

  // Nothing downloaded for an hour, so nobody looked: what happened meanwhile is unknown, counted from now.
  t += 3_600_000;
  assert.equal(await line.check(), t);
});

test('qBittorrent not answering changes nothing; the check can be switched off', async () => {
  let t = 5_000_000, fail = false;
  const line = createTorrentLine({
    prefs: async () => { if (fail) throw new Error('down'); return {}; },
    interfaces: () => IFACES, probe: async () => true, now: () => t, every: 60_000, log: {},
  });
  assert.equal(await line.check(), 5_000_000);
  fail = true; t += 60_000;
  assert.equal(await line.check(), 5_000_000);
  const off = createTorrentLine({ enabled: false, prefs: async () => { throw new Error('never asked'); } });
  assert.equal(await off.check(), 0);
  assert.equal(off.upSince(), 0);
});

test('tcpOpens: an open port answers true, a closed one or a foreign local address false', async (t) => {
  const server = net.createServer((s) => s.end());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const { port } = server.address();
  assert.equal(await tcpOpens('127.0.0.1', { port, ms: 2000 }), true);
  assert.equal(await tcpOpens('127.0.0.1', { port, localAddress: '127.0.0.1', ms: 2000 }), true);
  assert.equal(await tcpOpens('127.0.0.1', { port, localAddress: '203.0.113.7', ms: 2000 }), false); // not this machine's
  server.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await tcpOpens('127.0.0.1', { port, ms: 2000 }), false);
});
