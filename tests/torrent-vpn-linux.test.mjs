// The Linux torrent VPN watchdog's server choice (tools/torrent-vpn/linux/torrent-vpn.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveReason, rememberStopped, restartPlan, judgeSockets } from '../tools/torrent-vpn/linux/torrent-vpn.mjs';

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

// 2026-12-21: a false alarm stopped Blue Spring Ride E07 and nothing ever started it again.
test('after a leak alarm, what it stopped starts again once two passes in a row are fine', () => {
  const state = {};
  rememberStopped(state, [{ hash: 'a', state: 'stalledDL' }, { hash: 'b', state: 'stoppedDL' }, { hash: 'c', state: 'uploading' }, { hash: 'd', state: 'pausedUP' }]);
  rememberStopped(state, [{ hash: 'a', state: 'stoppedDL' }, { hash: 'e', state: 'downloading' }]); // the alarm again a minute later
  assert.deepEqual(state.leakStopped, ['a', 'c', 'e'], 'not the ones that were stopped already');
  assert.deepEqual(restartPlan(state, false, 1000).start, []);
  assert.deepEqual(restartPlan(state, true, 1060).start, [], 'one good pass is not enough');
  assert.deepEqual(restartPlan(state, false, 1120).start, [], 'trouble again: counting starts over');
  assert.deepEqual(restartPlan(state, true, 1180).start, []);
  assert.deepEqual(restartPlan(state, true, 1240).start, ['a', 'c', 'e']);
});

test('no alarm: nothing is ever started', () => {
  for (const state of [{}, { leakStopped: [] }]) for (let i = 0; i < 4; i++) assert.deepEqual(restartPlan(state, true, i * 60), { start: [], held: 0 });
});

test('an alarm that keeps coming back leaves the torrents stopped until six hours have passed', () => {
  const state = { leakStopped: ['a', 'b'], leakRestarts: [1000, 2000, 3000], goodPasses: 5 };
  assert.deepEqual(restartPlan(state, true, 4000), { start: [], held: 2 });
  assert.deepEqual(restartPlan(state, true, 1000 + 6 * 3600).start, ['a', 'b']);
});

test('when qBittorrent cannot list its torrents, the stop still goes ahead', () => {
  const state = {};
  rememberStopped(state, undefined);
  assert.deepEqual(state.leakStopped, []);
});

test('the leak check itself is as strict as before', () => {
  const line = 'tcp ESTAB 0 0 192.168.50.67:35726 172.67.75.166:443 users:(("qbittorrent-nox",pid=905,fd=9))';
  assert.equal(judgeSockets(line, { address: '10.1.1.1', iface: 'wg-torrent', names: ['qbittorrent'] }).leaks.length, 1);
});
