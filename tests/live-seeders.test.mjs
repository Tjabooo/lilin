import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { askFrom, combine, createLiveSeeders, hashIn, scrape } from '../src/live-seeders.js';
import { chooseLive } from '../src/smart-download.js';

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const row = (hash, seeders, o = {}) => ({ source: 'tpb', name: hash?.[0] || 'x', seeders, ...(hash ? { magnet: `magnet:?xt=urn:btih:${hash}&dn=x` } : {}), ...o });
const vpn = { current_network_interface: 'wg0', current_interface_address: '10.0.0.2' };

test('asked only from where qBittorrent’s own traffic leaves', () => {
  const at = (prefs, interfaces, o = {}) => askFrom(prefs, { interfaces, platform: 'linux', ...o });
  assert.deepEqual(at(vpn, { wg0: [{ address: '10.0.0.2', family: 'IPv4' }] }), { address: '10.0.0.2' });
  assert.equal(at(vpn, { eth0: [{ address: '192.0.2.5', family: 'IPv4' }] }), null, 'the tunnel is gone: not over the plain line');
  assert.equal(at({ current_network_interface: 'wg0' }, {}), null);
  assert.equal(at({ current_network_interface: '{1234}' }, {}, { platform: 'win32' }), null, 'bound to something Lilin can’t use');
  assert.equal(at(vpn, {}, { local: false }), null, 'qBittorrent on another machine');
  assert.deepEqual(at({ current_network_interface: '', current_interface_address: '' }, {}), { any: true });
  assert.equal(at(null, {}), null);
});

test('the highest count among the trackers counts, and unknown is not zero', () => {
  const r = (seeders, done = 0, leechers = 0) => ({ seeders, done, leechers });
  assert.deepEqual(combine([[r(6, 90), r(0), r(0, 5)], [r(4, 80), r(0), r(0)]], 3), [6, null, 0]);
  assert.deepEqual(combine([[r(6)]], 1), [null], 'one tracker is not enough');
});

test('speaks the UDP tracker protocol, and gives up when told', async (t) => {
  const server = dgram.createSocket('udp4');
  let silent = false;
  server.on('message', (m, from) => {
    if (silent) return;
    const tid = m.subarray(12, 16);
    if (m.readUInt32BE(8) === 0) { server.send(Buffer.concat([Buffer.alloc(4), tid, Buffer.from('1122334455667788', 'hex')]), from.port, from.address); return; }
    assert.equal(m.subarray(0, 8).toString('hex'), '1122334455667788');
    const hashes = (m.length - 16) / 20, out = Buffer.alloc(8 + hashes * 12);
    out.writeUInt32BE(2, 0); tid.copy(out, 4);
    for (let i = 0; i < hashes; i++) out.writeUInt32BE(i + 5, 8 + i * 12);
    server.send(out, from.port, from.address);
  });
  await new Promise((r) => server.bind(0, '127.0.0.1', r));
  t.after(() => server.close());
  const ask = (ms) => scrape({ ip: '127.0.0.1', port: server.address().port, hashes: [A, B], address: '127.0.0.1', signal: AbortSignal.timeout(ms) });
  assert.deepEqual((await ask(2000)).map((x) => x.seeders), [5, 6]);
  silent = true;
  assert.equal(await ask(60), null);
  assert.equal(await scrape({ ip: '127.0.0.1', port: 9, hashes: [A], address: '203.0.113.1', signal: AbortSignal.timeout(2000) }), null, 'an address this machine doesn’t have');
});

test('listed counts become live ones, without touching the search’s rows or asking twice', async () => {
  let asked = 0, source = { any: true };
  const counts = { [A]: { seeders: 6, done: 9, leechers: 0 }, [B]: { seeders: 0, done: 0, leechers: 0 }, [C]: { seeders: 0, done: 4, leechers: 1 } };
  const live = createLiveSeeders({ prefs: async () => ({}), sourceOf: () => source, trackers: ['x:1', 'y:1'], lookup: async () => '192.0.2.1',
    ask: async ({ hashes }) => { asked++; return hashes.map((h) => counts[h]); } });
  const rows = [row(A, 95), row(B, 12), row(C, 4), row(A, 95, { source: 'nyaa' }), row(null, 900, { ref: '/torrent/1/x' })];
  const [one, two] = await Promise.all([live.check(rows), live.check(rows)]);
  assert.deepEqual(one.map((r) => r.seeders), [6, 12, 1, 95, 900]);
  assert.deepEqual([one[0].listed, one[0].live, rows[0].seeders], [95, true, 95]);
  assert.deepEqual(two, one);
  assert.equal(asked, 2, 'each tracker once');
  assert.equal(await live.confirm(A.toUpperCase()), 6);
  assert.equal(hashIn(rows[4]), null);
  source = null;
  const cut = createLiveSeeders({ prefs: async () => ({}), sourceOf: () => null, ask: async () => { throw new Error('never'); } });
  assert.deepEqual((await cut.check(rows)).map((r) => r.seeders), [95, 12, 4, 95, 900], 'nowhere safe to ask from: the sites’ numbers');
});

test('a pick from 1337x is checked first; a stale one costs the other unchecked rows their numbers', async () => {
  const pool = [{ name: 'stale', ref: '/1', seeders: 95 }, { name: 'also unchecked', ref: '/2', seeders: 80 }, { name: 'checked', magnet: 'magnet:', seeders: 40, live: true }];
  const choose = () => ({ pick: [...pool].filter((r) => r.seeders >= 10).sort((a, b) => b.seeders - a.seeders)[0] || pool[0] });
  const asked = [];
  const best = await chooseLive(choose, pool, { confirmSeeders: async (r) => { asked.push(r.name); return 6; } });
  assert.equal(best.pick.name, 'checked');
  assert.deepEqual(asked, ['stale']);
  const fine = [{ name: 'fresh', ref: '/1', seeders: 95 }];
  assert.equal((await chooseLive(() => ({ pick: fine[0] }), fine, { confirmSeeders: async () => 90 })).pick.seeders, 90);
  const unknown = [{ name: 'fresh', ref: '/1', seeders: 95 }];
  assert.equal((await chooseLive(() => ({ pick: unknown[0] }), unknown, { confirmSeeders: async () => null })).pick.seeders, 95);
});
