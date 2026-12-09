// The Linux torrent VPN watchdog's server choice (tools/torrent-vpn/linux/torrent-vpn.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveReason } from '../tools/torrent-vpn/linux/torrent-vpn.mjs';

const c = {}; // defaults: minFree 3000, margin 2000, roomy 5000
const server = (name, freeMbit, healthy = true) => ({ name, freeMbit, healthy, loadPct: 50, maxMbit: 20000 });

test('a crowded or unhealthy server is left for one with clearly more room (unchanged)', () => {
  assert.equal(moveReason(c, { current: server('Formosa', 2000), best: server('Segin', 9000), bestIndex: 1, currentPos: 0 }), 'crowded');
  assert.equal(moveReason(c, { current: server('Formosa', 2000), best: server('Segin', 3500), bestIndex: 1, currentPos: 0 }), null, 'not enough more');
  assert.equal(moveReason(c, { current: server('Formosa', 9000, false), best: server('Segin', 3500), bestIndex: 1, currentPos: 0 }), 'crowded');
  assert.equal(moveReason(c, { current: server('Formosa', 9000), best: server('Segin', 15000), bestIndex: 1, currentPos: 0 }), null, 'the preferred server has room: stay');
  assert.equal(moveReason(c, { current: null, best: server('Segin', 15000), bestIndex: 1, currentPos: 0 }), null);
});

// 2026-12-09: on Segin (second in the list, 5090 Mbit/s free: above minFree, so it stayed) at 17 MB/s per connection
// while Formosa (first, 10323 free) does line rate.
test('a stand-in server gives way once a server earlier in the list has room again', () => {
  const choice = { current: server('Segin', 5090), best: server('Formosa', 10323), bestIndex: 0, currentPos: 1 };
  assert.equal(moveReason(c, choice), 'home');
  assert.equal(moveReason(c, { ...choice, best: server('Formosa', 4000) }), null, 'the preferred one is not roomy yet');
  assert.equal(moveReason(c, choice, [0]), null, 'it stopped answering a few hours ago: not yet');
  assert.equal(moveReason(c, { current: server('Segin', 5090), best: server('Menkent', 12000), bestIndex: 6, currentPos: 1 }), null, 'a later server with more room is no reason');
});
