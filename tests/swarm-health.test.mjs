// Dead and slow downloads are only judged while qBittorrent itself is online (swarm-health.js): with the torrent
// tunnel down, or qBittorrent just back after a stop, every download in progress looks like a dead swarm.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessionOnline, SwarmClock, deadFor, tunnelState, neverCame } from '../src/swarm-health.js';

const MIN = 60e3;
const T0 = Date.parse('2026-12-09T12:00:00Z');
const info = (over = {}) => ({ connection_status: 'connected', dht_nodes: 362, ...over });
// A download as qBittorrent lists it: stalled with no seeder, last data `idleMin` minutes before T0.
const stalled = (idleMin, over = {}) => ({ state: 'stalledDL', dlspeed: 0, num_seeds: 0, num_leechs: 0, progress: 0.4, availability: 0,
  added_on: (T0 - 600 * MIN) / 1000, last_activity: (T0 - idleMin * MIN) / 1000, ...over });

test('the session is online unless the tunnel is down, qBittorrent is disconnected, or nothing at all is reachable', () => {
  assert.equal(sessionOnline({ info: info(), torrents: [stalled(5)] }), true, 'one dead swarm on a healthy session');
  assert.equal(sessionOnline({ info: info(), torrents: [stalled(5)], tunnel: 'down' }), false, 'the watchdog says the tunnel is down');
  assert.equal(sessionOnline({ info: info(), torrents: [stalled(5)], tunnel: 'up' }), true);
  assert.equal(sessionOnline({ info: info({ connection_status: 'disconnected' }), torrents: [stalled(5)] }), false);
  assert.equal(sessionOnline({ info: null, torrents: [stalled(5)] }), false, 'qBittorrent did not say');
  assert.equal(sessionOnline({ info: info({ dht_nodes: 0 }), torrents: [stalled(5)], dhtSeen: true }), false, 'no peer anywhere and the DHT emptied');
  assert.equal(sessionOnline({ info: info({ dht_nodes: 0 }), torrents: [stalled(5)], dhtSeen: false }), true, 'DHT switched off: 0 nodes says nothing');
  assert.equal(sessionOnline({ info: info({ dht_nodes: 0 }), torrents: [stalled(5), stalled(0, { num_leechs: 3 })], dhtSeen: true }), true, 'a peer is connected');
});

test('a download is dead only after its wait of online time: an outage starts every wait over', () => {
  const clock = new SwarmClock(T0 - 300 * MIN); // Lilin has been up for five hours
  const t = stalled(45);
  assert.equal(clock.see({ info: info(), torrents: [t] }, T0 - 50 * MIN), T0 - 300 * MIN);
  assert.equal(deadFor(t, { now: T0, onlineSince: clock.since }).idle, 45 * MIN, 'online all along: its own idle time counts');
  // The tunnel drops for 40 minutes (the watchdog says so), then comes back at T0.
  assert.equal(clock.see({ info: info(), torrents: [t], tunnel: 'down' }, T0 - 40 * MIN), null);
  assert.equal(deadFor(t, { now: T0 - 1, onlineSince: clock.since }).idle, 0, 'while it is cut off nothing has been idle by its own fault');
  assert.equal(clock.see({ info: info(), torrents: [t], tunnel: 'up' }, T0), T0);
  assert.equal(deadFor(t, { now: T0 + 5 * MIN, onlineSince: clock.since }).idle, 5 * MIN, '45 minutes without data, but only 5 of them online');
  assert.equal(deadFor(t, { now: T0 + 31 * MIN, onlineSince: clock.since }).idle, 31 * MIN);
  // qBittorrent itself stopped answering (stopped with the tunnel, a reboot): the same.
  clock.down();
  assert.equal(clock.since, null);
  assert.equal(clock.see({ info: info(), torrents: [t] }, T0 + 60 * MIN), T0 + 60 * MIN);
});

test('Lilin starting counts as "online since now": it cannot know how long qBittorrent has been up', () => {
  const clock = new SwarmClock(T0);
  const t = stalled(500); // looked dead for hours before the restart (or qBittorrent was down for hours)
  clock.see({ info: info(), torrents: [t] }, T0 + 1000);
  assert.equal(deadFor(t, { now: T0 + 9 * MIN, onlineSince: clock.since }).idle, 9 * MIN);
  assert.equal(deadFor(t, { now: T0 + 11 * MIN, onlineSince: clock.since }).idle, 11 * MIN);
});

test('an emptied DHT only counts once it has had nodes', () => {
  const clock = new SwarmClock(T0);
  assert.equal(clock.see({ info: info({ dht_nodes: 0 }), torrents: [stalled(5)] }, T0 + 1), T0, 'never had nodes: DHT is off');
  clock.see({ info: info({ dht_nodes: 300 }), torrents: [stalled(5)] }, T0 + 2);
  assert.equal(clock.see({ info: info({ dht_nodes: 0 }), torrents: [stalled(5)] }, T0 + 3), null);
});

test('what counts as possibly dead is unchanged: stalled or waiting for its file list, no seeder, missing pieces nobody has', () => {
  const at = { now: T0, onlineSince: 0 };
  assert.equal(deadFor(stalled(45, { state: 'downloading' }), at), null);
  assert.equal(deadFor(stalled(45, { num_seeds: 1 }), at), null);
  assert.equal(deadFor(stalled(45, { dlspeed: 1000 }), at), null);
  assert.equal(deadFor(stalled(45, { availability: 1.2 }), at), null, 'the leechers hold every piece between them');
  assert.deepEqual(deadFor(stalled(45), at), { partial: true, since: T0 - 45 * MIN, idle: 45 * MIN });
  assert.deepEqual(deadFor(stalled(12, { state: 'metaDL', progress: 0 }), at), { partial: false, since: T0 - 12 * MIN, idle: 12 * MIN });
});

test('the tunnel state comes from the watchdog’s status file; a stale or missing file says nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-swarm-'));
  const file = path.join(dir, 'status.json');
  const write = (st) => fs.writeFileSync(file, JSON.stringify(st));
  try {
    assert.equal(await tunnelState(''), null);
    assert.equal(await tunnelState(path.join(dir, 'none.json')), null);
    write({ at: new Date(T0).toISOString(), tunnel: 'up' });
    assert.equal(await tunnelState(file, T0 + MIN), 'up');
    write({ at: new Date(T0).toISOString(), tunnel: 'down' });
    assert.equal(await tunnelState(file, T0 + MIN), 'down');
    assert.equal(await tunnelState(file, T0 + 6 * MIN), null, 'the watchdog stopped writing: unknown');
    fs.writeFileSync(file, 'not json');
    assert.equal(await tunnelState(file, T0), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('trackersSayDead: every answering tracker knows no seeder and the peers lack pieces', async () => {
  const { trackersSayDead } = await import('../src/swarm-health.js');
  const now = 10_000_000;
  const t = { state: 'downloading', progress: 0.67, num_seeds: 0, availability: 0.922, added_on: (now - 5 * 60e3) / 1000 };
  const trk = (seeds, status = 2) => ({ url: 'udp://tracker.example:1337/announce', status, num_seeds: seeds });
  const dht = { url: '** [DHT] **', status: 2, num_seeds: 0 };
  assert.equal(trackersSayDead(t, [dht, trk(0), trk(0), trk(-1, 4)], { now }), true);
  assert.equal(trackersSayDead(t, [trk(0), trk(3)], { now }), false, 'one tracker knows a seeder');
  assert.equal(trackersSayDead(t, [dht, trk(-1, 4)], { now }), false, 'no tracker answered');
  assert.equal(trackersSayDead({ ...t, availability: 1.4 }, [trk(0)], { now }), false, 'the peers have it all between them');
  assert.equal(trackersSayDead({ ...t, num_seeds: 1 }, [trk(0)], { now }), false, 'a seeder is connected');
  assert.equal(trackersSayDead({ ...t, added_on: (now - 40e3) / 1000 }, [trk(0)], { now }), false, 'too soon');
  assert.equal(trackersSayDead({ ...t, added_on: (now - 70e3) / 1000 }, [trk(0)], { now }), true, 'a minute is enough');
  assert.equal(trackersSayDead(t, [trk(0)], { now, onlineSince: now - 30e3 }), false, 'online too briefly');
  assert.equal(trackersSayDead(t, [trk(0)], { now, onlineSince: null }), false, 'offline');
  assert.equal(trackersSayDead({ ...t, added_on: (now - 40 * 60e3) / 1000 }, [trk(0)], { now }), false, 'not a fresh pick');
});

test('a download that was tried and never got a byte is not on its way, stopped or not', () => {
  // 2026-12-28, 11.22.63 E08 as qBittorrent listed it: tried for 25 minutes, then stopped by the episode order.
  const t = { state: 'stoppedDL', progress: 0, downloaded: 0, dlspeed: 0, num_seeds: 0, num_complete: 0, num_leechs: 0, availability: 0, time_active: 1520 };
  assert.equal(neverCame(t), true);
  assert.equal(neverCame({ ...t, state: 'metaDL' }), true);
  assert.equal(neverCame({ ...t, time_active: 40 }), false, 'held back before it was ever tried');
  assert.equal(neverCame({ ...t, num_complete: 2 }), false, 'a tracker knows a seeder');
  assert.equal(neverCame({ ...t, progress: 0.1, downloaded: 5e6 }), false, 'it has some data');
  assert.equal(neverCame({ ...t, state: 'queuedDL' }), false);
});
