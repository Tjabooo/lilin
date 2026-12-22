#!/usr/bin/env node
// Torrent VPN watchdog for Linux. Runs as root once a minute (torrent-vpn-watchdog.timer).
//
// The tunnel is a wg-quick interface with its own routing table (Table = N plus an `ip rule` for the
// tunnel address), and qBittorrent is bound to that interface, so its sockets can only leave through
// the tunnel and nothing moves while it's down. This keeps that in place:
//   - starts the tunnel (and qBittorrent, which systemd stops with it) when it's down
//   - re-adds the `ip rule` if it went missing
//   - re-sends the endpoint when the handshake goes stale, and after two tries moves to another server
//   - every 10 minutes reads AirVPN's status API and moves off a crowded server, or back to a server
//     earlier in the list (the preferred ones come first) once that has room again (same hysteresis as
//     the Windows watchdog: wanted twice in a row, 30 min after the last switch, waits up to 20 min
//     while a Play now download has connections)
//   - checks qBittorrent's binding, its public address and every socket qBittorrent and playhead own;
//     a connection outside the tunnel stops every torrent (and playhead). Once everything has been in order for
//     two passes in a row, the ones it stopped start again (not those already stopped before the alarm)
//   - every 10 minutes checks the exit IP through the tunnel
// Server switches rewrite the [Peer] of /etc/wireguard/<name>.conf and apply it with `wg syncconf`,
// so the interface stays up and qBittorrent keeps its binding.
//
// Writes <dataDir>/status.json (world-readable, same shape as the Windows one: Lilin's House tab
// reads it through TORRENT_VPN_STATUS) and state.json. Log lines go to the journal.
//
//   torrent-vpn.mjs [watchdog] [--quiet]    one watchdog pass
//   torrent-vpn.mjs servers                 every server, * = current, free bandwidth
//   torrent-vpn.mjs switch NAME             move to the server whose name matches NAME (regex)
//   torrent-vpn.mjs init [...]              write config.json (see init() below)
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';

const DATA_DIR = process.env.TORRENT_VPN_DIR || '/var/lib/torrent-vpn';
const CONFIG = path.join(DATA_DIR, 'config.json');
const STATE = path.join(DATA_DIR, 'state.json');
const STATUS = path.join(DATA_DIR, 'status.json');
const LOCK = path.join(DATA_DIR, '.lock');
const HEALTHY_S = 180;

const log = (msg) => console.log(msg);
const nowS = () => Math.floor(Date.now() / 1000);

function run(cmd, args, { input, timeout = 20000 } = {}) {
  return new Promise((resolve) => {
    const c = execFile(cmd, args, { timeout, maxBuffer: 8 * 2 ** 20 }, (err, stdout, stderr) =>
      resolve({ ok: !err, code: err ? err.code ?? 1 : 0, out: String(stdout), err: String(stderr || err?.message || '') }));
    if (input != null) c.stdin.end(input);
  });
}

const readJson = (f, fallback = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return fallback; } };
function writeJson(f, obj, mode) {
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, { mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, f);
}

// ---------- config ----------
// config.json: { name, address, table?, peers: [{ name, publicKey, presharedKey?, endpoint }], peerIndex,
//   loadUrl?, checkUrl?, envFile?, qbitUrl?, qbitInterface?, minFreeMbit?, moveMarginMbit?, playhead? }
// The private key stays in /etc/wireguard/<name>.conf; only the [Peer] part is rewritten.
function loadConfig() {
  const c = readJson(CONFIG);
  if (!c?.peers?.length) throw new Error(`no peers in ${CONFIG}`);
  c.name ||= 'wg-torrent';
  c.peerIndex = Math.min(Math.max(0, Number(c.peerIndex) || 0), c.peers.length - 1);
  return c;
}
const saveConfig = (c) => writeJson(CONFIG, c, 0o600);
const confPath = (c) => `/etc/wireguard/${c.name}.conf`;
const limits = (c) => {
  const minFree = Number(c.minFreeMbit) || 3000;
  const margin = Number(c.moveMarginMbit) || 2000;
  return { minFree, margin, roomy: minFree + margin };
};

// ---------- WireGuard ----------
async function handshakeAge(c) {
  const r = await run('wg', ['show', c.name, 'latest-handshakes']);
  if (!r.ok) return null;
  const t = Math.max(0, ...r.out.trim().split('\n').map((l) => Number(l.split('\t')[1]) || 0));
  return t ? nowS() - t : null;
}
async function liveEndpointIp(c) {
  const r = await run('wg', ['show', c.name, 'endpoints']);
  const ep = r.ok ? r.out.trim().split('\n')[0]?.split('\t')[1] : null;
  return ep && ep !== '(none)' ? ep.replace(/:\d+$/, '').replace(/^\[|\]$/g, '') : null;
}
const tunnelUp = async (c) => (await run('systemctl', ['is-active', '--quiet', `wg-quick@${c.name}`])).ok;

// The [Peer] block for one server, with the tunnel's allowed IPs and keepalive.
function peerBlock(peer) {
  return ['[Peer]', `PublicKey = ${peer.publicKey}`, ...(peer.presharedKey ? [`PresharedKey = ${peer.presharedKey}`] : []),
    `Endpoint = ${peer.endpoint}`, 'AllowedIPs = 0.0.0.0/1, 128.0.0.0/1', 'PersistentKeepalive = 25', ''].join('\n');
}
// Rewrite the conf's [Peer] and apply it to the live interface without taking it down.
async function switchPeer(c, index, why) {
  const peer = c.peers[index];
  const file = confPath(c);
  const text = fs.readFileSync(file, 'utf8');
  const iface = text.split(/^\[Peer\]/m)[0].trimEnd();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${iface}\n\n${peerBlock(peer)}`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  const from = c.peers[c.peerIndex]?.name;
  c.peerIndex = index;
  saveConfig(c);
  log(`switching ${from} -> ${peer.name} (${why})`);
  const started = nowS();
  if (await tunnelUp(c)) {
    // Drop the old peer first: AirVPN servers share one public key, so a peer that is merely updated
    // keeps its session and roams straight back to the old server the moment that one sends a keepalive.
    const peers = await run('wg', ['show', c.name, 'peers']);
    for (const pub of peers.out.split('\n').map((l) => l.trim()).filter(Boolean)) await run('wg', ['set', c.name, 'peer', pub, 'remove']);
    const strip = await run('wg-quick', ['strip', c.name]);
    if (!strip.ok) throw new Error(`wg-quick strip: ${strip.err.trim()}`);
    // wg reads the stripped config from a file (Node's stdin pipe is a socket, which wg can't fopen)
    const tmpConf = path.join(DATA_DIR, `.${c.name}.strip.conf`);
    fs.writeFileSync(tmpConf, strip.out, { mode: 0o600 });
    const r = await run('wg', ['syncconf', c.name, tmpConf]);
    fs.rmSync(tmpConf, { force: true });
    if (!r.ok) throw new Error(`wg syncconf: ${r.err.trim()}`);
  } else {
    await run('systemctl', ['start', `wg-quick@${c.name}`]);
  }
  const want = await peerIp(peer);
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const age = await handshakeAge(c);
    if (age != null && nowS() - age >= started && (!want || (await liveEndpointIp(c)) === want)) return true;
  }
  return false;
}
// A stale handshake: re-send the endpoint (re-resolves a host name, starts a new handshake).
async function poke(c) {
  const peer = c.peers[c.peerIndex];
  await run('wg', ['set', c.name, 'peer', peer.publicKey, 'endpoint', peer.endpoint]);
}

// The `ip rule` that sends the tunnel address's traffic to the tunnel's table (wg-quick PostUp).
async function ensureRule(c) {
  if (!c.address || !c.table) return true;
  const r = await run('ip', ['rule', 'show']);
  if (new RegExp(`from ${c.address.replace(/\./g, '\\.')} lookup ${c.table}\\b`).test(r.out)) return true;
  log(`ip rule for ${c.address} was missing; adding it`);
  return (await run('ip', ['rule', 'add', 'from', c.address, 'table', String(c.table), 'priority', '100'])).ok;
}

// ---------- server load (AirVPN's status API) ----------
async function serverLoad(c) {
  if (!c.loadUrl) return null;
  try {
    const j = await (await fetch(c.loadUrl, { signal: AbortSignal.timeout(15000) })).json();
    if (!Array.isArray(j.servers)) return null;
    const byIp = new Map();
    for (const s of j.servers) {
      const info = { name: s.public_name, loadPct: Number(s.currentload) || 0, freeMbit: (Number(s.bw_max) || 0) - (Number(s.bw) || 0), maxMbit: Number(s.bw_max) || 0, healthy: s.health === 'ok' };
      for (const k of ['ip_v4_in1', 'ip_v4_in2', 'ip_v4_in3', 'ip_v4_in4']) if (s[k]) byIp.set(String(s[k]), info);
    }
    return byIp;
  } catch { return null; }
}
const ipCache = new Map();
async function peerIp(peer) {
  const host = String(peer.endpoint).replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
  if (!ipCache.has(host)) ipCache.set(host, await dns.lookup(host, { family: 4 }).then((a) => a.address, () => null));
  return ipCache.get(host);
}
// The current server and the one to move to: the first in list order with roomy free bandwidth, else the freest.
async function serverChoice(c, load, skip = []) {
  const { roomy } = limits(c);
  const liveIp = (await liveEndpointIp(c)) || (await peerIp(c.peers[c.peerIndex]));
  const current = load.get(String(liveIp)) || null;
  let currentPos = -1; let first = -1; let most = -1;
  for (let i = 0; i < c.peers.length; i++) {
    const ip = await peerIp(c.peers[i]);
    if (ip === liveIp && currentPos < 0) currentPos = i;
    const s = load.get(String(ip));
    if (!s || !s.healthy || ip === liveIp || skip.includes(i)) continue;
    if (first < 0 && s.freeMbit >= roomy) first = i;
    if (most < 0 || s.freeMbit > load.get(String(await peerIp(c.peers[most]))).freeMbit) most = i;
  }
  const bestIndex = first >= 0 ? first : most;
  const best = bestIndex >= 0 ? load.get(String(await peerIp(c.peers[bestIndex]))) : null;
  return { current, best, bestIndex, currentPos: currentPos < 0 ? c.peerIndex : currentPos };
}
// Why the tunnel should move to choice.best, or null: the current server is unhealthy or crowded ('crowded'), or it
// is only a stand-in ('home'). The list is in order of preference (the nearest, fastest servers first), and after a
// failover the tunnel used to stay on whatever it landed on for as long as that had minFree free: 2026-12-09 it sat on
// the second server at 17 MB/s per connection (55 in all) while the first, twice as roomy, does line rate. So once a
// server earlier in the list is roomy again, the tunnel goes back to it, with the same hysteresis as any move.
// noHome: list positions that died too recently to go back to.
export function moveReason(c, choice, noHome = []) {
  if (!choice.best || !choice.current) return null;
  if (!choice.current.healthy) return 'crowded';
  const { minFree, margin, roomy } = limits(c);
  if (choice.current.freeMbit < minFree && choice.best.freeMbit >= choice.current.freeMbit + margin) return 'crowded';
  if (choice.bestIndex >= 0 && choice.bestIndex < choice.currentPos && choice.best.freeMbit >= roomy && !noHome.includes(choice.bestIndex)) return 'home';
  return null;
}
async function failoverPeer(c, skip) {
  const load = await serverLoad(c);
  if (load) {
    const choice = await serverChoice(c, load, [...skip, c.peerIndex]);
    if (choice.bestIndex >= 0) return choice.bestIndex;
  }
  for (let i = 1; i <= c.peers.length; i++) {
    const n = (c.peerIndex + i) % c.peers.length;
    if (!skip.includes(n)) return n;
  }
  return (c.peerIndex + 1) % c.peers.length;
}

// ---------- qBittorrent and playhead ----------
function envFile(c) {
  const env = {};
  try {
    for (const line of fs.readFileSync(c.envFile, 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch { /* none */ }
  return env;
}
async function qbit(c) {
  const env = c.envFile ? envFile(c) : {};
  const url = (c.qbitUrl || env.QBIT_URL || 'http://127.0.0.1:8081').replace(/\/+$/, '');
  const login = await fetch(`${url}/api/v2/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', Referer: url },
    body: new URLSearchParams({ username: env.QBIT_USER || '', password: env.QBIT_PASS || '' }), signal: AbortSignal.timeout(10000),
  });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const call = async (p, form) => {
    const r = await fetch(`${url}${p}`, {
      method: form ? 'POST' : 'GET', headers: { cookie, Referer: url, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form) : undefined, signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
    const t = await r.text();
    try { return JSON.parse(t); } catch { return t; }
  };
  return { url, call };
}

// Sockets owned by qBittorrent / playhead, split into leaks (traffic outside the tunnel) and strays (bound outside it, idle).
const LOCAL = /^(127\.|::1$|\[::1\]$)/;
// LAN and loopback peers (the WebUI, the home DNS server) are not torrent traffic.
const PRIVATE = /^\[?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1\]?$|f[cd]|fe80)/i;
export function judgeSockets(ssOutput, { address, iface, names }) {
  const leaks = []; const strays = [];
  for (const line of String(ssOutput).split('\n')) {
    const proc = /users:\(\("([^"]+)"/.exec(line)?.[1];
    if (!proc || !names.some((n) => proc.startsWith(n))) continue;
    const f = line.trim().split(/\s+/);
    const [proto, state, , , local, peer] = f;
    const localAddr = local.replace(/:[^:]+$/, '');
    const [addr, dev] = localAddr.split('%');
    if (dev === iface || addr === address || LOCAL.test(addr)) continue;
    const peerAddr = peer.replace(/:[^:]+$/, '');
    if (PRIVATE.test(peerAddr)) continue;
    const what = `${proc} ${proto} ${local} -> ${peer}`;
    if (state === 'ESTAB') leaks.push(what); else strays.push(what);
  }
  return { leaks, strays };
}
// After an alarm: what the watchdog stopped starts again once all is well (2026-12-21: qBittorrent fetching its country
// list looked like a leak, was over within two minutes, and a download sat stopped until the next day).
// state.leakStopped: hashes it stopped. Only after two good passes in a row, and at most three times in six hours: an
// alarm that keeps coming back is no false alarm, so then they stay stopped until the six hours have passed.
export const RESTART_AFTER_PASSES = 2, RESTART_MAX = 3, RESTART_WINDOW_S = 6 * 3600;
const STOPPED = /^(paused|stopped)/;
export function rememberStopped(state, torrents) {
  const running = (Array.isArray(torrents) ? torrents : []).filter((t) => t?.hash && !STOPPED.test(t.state || '')).map((t) => t.hash);
  state.leakStopped = [...new Set([...(state.leakStopped || []), ...running])];
  state.goodPasses = 0;
}
// { start: hashes to start now, held: how many stay stopped because of repeated alarms }
export function restartPlan(state, ok, now) {
  if (!state.leakStopped?.length) return { start: [], held: 0 };
  state.goodPasses = ok ? (state.goodPasses || 0) + 1 : 0;
  state.leakRestarts = (state.leakRestarts || []).filter((t) => now - t < RESTART_WINDOW_S);
  if (state.leakRestarts.length >= RESTART_MAX) return { start: [], held: state.leakStopped.length };
  return { start: state.goodPasses >= RESTART_AFTER_PASSES ? state.leakStopped : [], held: 0 };
}

async function sockets(c, names) {
  const r = await run('ss', ['-tunapH']);
  return judgeSockets(r.out, { address: c.address, iface: c.name, names });
}
async function playNowBusy(c) {
  const r = await run('ss', ['-tnpH', 'state', 'established', 'src', c.address]);
  return /users:\(\("playhead/.test(r.out);
}
async function homeIp() {
  try {
    const ip = (await (await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(8000) })).text()).trim();
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? ip : null;
  } catch { return null; }
}
async function exitCheck(c) {
  const r = await run('curl', ['-s', '-m', '12', '--interface', c.name, c.checkUrl || 'https://airvpn.org/api/whatismyip/']);
  if (!r.ok || !r.out.trim()) return { ok: false, ip: null, provider: null, error: 'no answer through the tunnel' };
  let j;
  try { j = JSON.parse(r.out); } catch { return { ok: false, ip: null, provider: null, error: 'unexpected answer' }; }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(j.ip))) return { ok: false, ip: null, provider: null, error: `no IP in the answer${j.status ? ` (status ${j.status})` : ''}` };
  let provider = null; let server = null; let country = j.country ?? null;
  if (j.mullvad_exit_ip != null) { provider = Boolean(j.mullvad_exit_ip); server = j.mullvad_exit_ip_hostname ?? null; }
  else if (j.airvpn != null) { provider = Boolean(j.airvpn); server = j.server_name ?? null; if (j.geo) country = j.geo.name ?? country; }
  return { ok: true, ip: j.ip, provider, city: j.city ?? null, country, server, error: null };
}

// ---------- one pass ----------
async function watchdog({ quiet }) {
  const c = loadConfig();
  const state = readJson(STATE, {});
  const now = nowS();
  const problems = [];
  const status = { at: new Date().toISOString(), name: c.name, address: c.address };
  const recentlyDead = () => Object.entries(state.deadPeers || {}).filter(([, t]) => now - t < 1800).map(([i]) => Number(i));

  // 1. Tunnel interface (qBittorrent is BindsTo= it, so it comes back up with it).
  if (!(await tunnelUp(c))) {
    log('tunnel was down; starting it');
    const r = await run('systemctl', ['start', `wg-quick@${c.name}`]);
    if (!r.ok) problems.push(`could not start the tunnel: ${r.err.trim().slice(0, 150)}`);
  }
  if (c.qbitUnit && !(await run('systemctl', ['is-active', '--quiet', c.qbitUnit])).ok && (await tunnelUp(c))) {
    log(`${c.qbitUnit} was down; starting it`);
    await run('systemctl', ['start', c.qbitUnit]);
  }

  // 2. Routing rule.
  const routeOk = await ensureRule(c);
  status.route = routeOk;
  if (!routeOk) problems.push('the tunnel routing rule is missing and could not be added');

  // 3. Handshake; re-send the endpoint, then move servers when the current one is dead.
  let age = await handshakeAge(c);
  status.handshakeAgeS = age;
  let healthy = age != null && age < HEALTHY_S;
  status.server = c.peers[c.peerIndex].name;
  if (healthy) {
    state.downSince = null; state.restarts = 0;
  } else {
    if (state.downSince == null) { state.dropAt = new Date().toISOString(); log('tunnel dropped (no recent handshake)'); }
    state.downSince ??= now;
    if (now - (state.lastRestart || 0) >= 120) {
      try {
        if ((state.restarts || 0) >= 2 && c.peers.length > 1) {
          (state.deadPeers ||= {})[c.peerIndex] = now;
          const next = await failoverPeer(c, recentlyDead());
          state.restarts = 0; state.lastSwitchAt = now;
          await switchPeer(c, next, `server ${status.server} not answering`);
        } else {
          log(`no handshake (age=${age}); re-sending the endpoint`);
          state.restarts = (state.restarts || 0) + 1;
          await poke(c);
        }
      } catch (e) { problems.push(`restart failed: ${e.message}`); }
      state.lastRestart = now;
    }
    problems.push(`tunnel has no recent handshake (down for ${Math.round((now - state.downSince) / 60)} min); torrents can't move until it's back`);
  }
  status.tunnel = healthy ? 'up' : 'down';

  // 3b. Server load, every 10 minutes while the tunnel is up.
  if (healthy && c.loadUrl && now - (state.loadAt || 0) >= 600) {
    state.loadAt = now;
    const load = await serverLoad(c);
    if (load) {
      const choice = await serverChoice(c, load, recentlyDead());
      const cur = choice.current; const best = choice.best;
      state.serverLoad = { server: cur?.name ?? null, loadPct: cur?.loadPct ?? null, freeMbit: cur?.freeMbit ?? null, maxMbit: cur?.maxMbit ?? null,
        best: best?.name ?? null, bestFreeMbit: best?.freeMbit ?? null, checkedAt: new Date().toISOString() };
      // A server that stopped answering is not gone back to for six hours (failover skips it for 30 minutes).
      const noHome = Object.entries(state.deadPeers || {}).filter(([, t]) => now - t < 6 * 3600).map(([i]) => Number(i));
      const reason = moveReason(c, choice, noHome);
      if (reason) {
        state.moveWanted = (state.moveWanted || 0) + 1;
        const busy = await playNowBusy(c);
        if (!busy) state.busySince = null; else state.busySince ??= now;
        const waited = now - (state.busySince ?? now);
        if (state.moveWanted >= 2 && now - (state.lastSwitchAt || 0) >= 1800 && (!busy || waited >= 1200)) {
          const why = reason === 'home' ? `${best.name} comes first in the list and has ${best.freeMbit} Mbit/s free again (${cur.name} was a stand-in)`
            : `${cur.name} has ${cur.freeMbit} Mbit/s free (${cur.loadPct} %), ${best.name} ${best.freeMbit}`;
          state.moveWanted = 0; state.busySince = null; state.lastSwitchAt = now; state.exitAt = 0;
          try {
            if (!(await switchPeer(c, choice.bestIndex, why))) log(`no handshake yet with ${best.name} after the switch`);
            age = await handshakeAge(c);
            status.handshakeAgeS = age;
            healthy = age != null && age < HEALTHY_S;
            status.tunnel = healthy ? 'up' : 'down';
            status.server = c.peers[c.peerIndex].name;
          } catch (e) { problems.push(`server switch failed: ${e.message}`); }
        }
      } else { state.moveWanted = 0; state.busySince = null; }
    }
  }
  status.serverLoad = state.serverLoad ?? null;

  // 4. qBittorrent: binding, public address, sockets. Playhead: sockets.
  const leaks = [];
  status.qbit = { reachable: false };
  try {
    const q = await qbit(c);
    const prefs = await q.call('/api/v2/app/preferences');
    if (prefs.current_network_interface !== c.name) {
      log(`qBittorrent was bound to "${prefs.current_network_interface || 'any interface'}"; binding it to ${c.name}`);
      await q.call('/api/v2/app/setPreferences', { json: JSON.stringify({ current_network_interface: c.name, upnp: false, lsd: false }) });
    }
    const info = await q.call('/api/v2/transfer/info');
    status.qbit = { reachable: true, interface: c.name, connection: info.connection_status, externalV4: info.last_external_address_v4 || null, dlSpeed: info.dl_info_speed, upSpeed: info.up_info_speed };

    if (!state.homeIp || now - (state.homeIpAt || 0) > 3600) { const h = await homeIp(); if (h) { state.homeIp = h; state.homeIpAt = now; } }
    const ext = info.last_external_address_v4;
    if (ext && state.homeIp && ext !== state.homeIp) state.seenVpnExternal = true;
    if (ext && state.homeIp && ext === state.homeIp && state.seenVpnExternal) leaks.push(`qBittorrent reports the home IP ${state.homeIp} as its public address`);

    const qs = await sockets(c, ['qbittorrent']);
    leaks.push(...qs.leaks);
    status.strays = qs.strays;
    if (qs.strays.length) problems.push(`qBittorrent has sockets outside the tunnel: ${qs.strays.join('; ')}`);
    const ph = await sockets(c, ['playhead']);
    if (ph.leaks.length) {
      log(`LEAK (playhead): ${ph.leaks.join('; ')} -> stopping playhead`);
      await run('pkill', ['-x', 'playhead']);
      leaks.push(...ph.leaks);
    }
    if (ph.strays.length) problems.push(`playhead has sockets outside the tunnel: ${ph.strays.join('; ')}`);
    if (leaks.length) {
      log(`LEAK: ${leaks.join('; ')} -> stopping all torrents`);
      // Which ones were running, to start those again later. Never in the way of the stop itself.
      rememberStopped(state, await q.call('/api/v2/torrents/info').catch(() => []));
      try { await q.call('/api/v2/torrents/stop', { hashes: 'all' }); } catch { await q.call('/api/v2/torrents/pause', { hashes: 'all' }); }
      state.leakAt = new Date().toISOString();
    }
  } catch (e) {
    problems.push(`qBittorrent: ${e.message}`);
  }
  status.leaks = leaks;
  status.lastLeakAt = state.leakAt ?? null;
  status.lastDropAt = state.dropAt ?? null;

  // 5. Exit check through the tunnel: every 10 minutes, right after it comes back, and before stopped torrents start again.
  let lastExit = state.exit ?? null;
  if (healthy && routeOk && (!lastExit || !state.wasHealthy || state.leakStopped?.length || now - (state.exitAt || 0) >= 600)) {
    const exit = await exitCheck(c);
    if (exit.ok && exit.ip !== lastExit?.ip) log(`exit IP ${exit.ip} (${exit.server || exit.city || ''}, ${exit.country || ''}) provider=${exit.provider}`);
    state.exit = exit; state.exitAt = now; lastExit = exit;
  }
  state.wasHealthy = healthy;
  status.exit = lastExit;
  if (healthy && lastExit && !lastExit.ok) problems.push(`exit check failed: ${lastExit.error}`);
  if (lastExit?.ok && lastExit.provider === false) problems.push(`the tunnel exits from ${lastExit.ip}, which the provider says is not one of theirs`);
  if (lastExit?.ok && state.homeIp && lastExit.ip === state.homeIp) problems.push('the tunnel exits from the home IP');

  // 6. Everything in order again after an alarm: start what was stopped for it.
  const fine = healthy && routeOk && !leaks.length && !problems.length;
  const { start, held } = restartPlan(state, fine && status.qbit.reachable && lastExit?.ok === true, now);
  if (start.length) {
    try {
      const q = await qbit(c);
      const hashes = start.join('|');
      try { await q.call('/api/v2/torrents/start', { hashes }); } catch { await q.call('/api/v2/torrents/resume', { hashes }); }
      log(`the leak alarm is over: ${start.length} torrent(s) it stopped started again`);
      state.leakStopped = []; state.goodPasses = 0;
      state.leakRestarts = [...(state.leakRestarts || []), now];
    } catch (e) { problems.push(`could not start the stopped torrents again: ${e.message}`); }
  }
  if (held) problems.push(`${held} torrent(s) stay stopped: the leak alarm keeps coming back`);

  status.problems = problems;
  status.ok = healthy && routeOk && !leaks.length && !problems.length;
  if (state.ok !== status.ok) log(`status ${status.ok ? 'OK' : `NOT OK: ${problems.join('; ')}`}`);
  state.ok = status.ok;
  writeJson(STATE, state, 0o600);
  writeJson(STATUS, status, 0o644);
  if (!quiet) console.log(JSON.stringify(status, null, 2));
}

async function servers() {
  const c = loadConfig();
  const load = await serverLoad(c);
  const live = await liveEndpointIp(c);
  for (let i = 0; i < c.peers.length; i++) {
    const ip = await peerIp(c.peers[i]);
    const s = load?.get(String(ip));
    const mark = ip === live ? '*' : ' ';
    console.log(`${mark} ${String(i).padStart(2)}  ${c.peers[i].name.padEnd(48)} ${s ? `${String(s.freeMbit).padStart(6)} Mbit/s free  ${String(s.loadPct).padStart(3)} %${s.healthy ? '' : '  (unhealthy)'}` : ''}`);
  }
}

async function switchTo(pattern) {
  const c = loadConfig();
  const re = new RegExp(pattern, 'i');
  const hits = c.peers.map((p, i) => [p, i]).filter(([p]) => re.test(p.name));
  if (hits.length !== 1) throw new Error(`"${pattern}" matches ${hits.length} servers: ${hits.map(([p]) => p.name).join(', ') || 'none'}`);
  const state = readJson(STATE, {});
  const ok = await switchPeer(c, hits[0][1], 'switched by hand');
  state.lastSwitchAt = nowS(); state.exitAt = 0;
  writeJson(STATE, state, 0o600);
  console.log(ok ? `now on ${hits[0][0].name}` : `switched to ${hits[0][0].name}, no handshake yet`);
}

// Write config.json from the live /etc/wireguard/<name>.conf (address, table, current server) plus a server
// list: the Windows watchdog's config.json, or any number of WireGuard .conf files from the provider.
async function init(args) {
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const name = opt('--name') || 'wg-torrent';
  const conf = fs.readFileSync(`/etc/wireguard/${name}.conf`, 'utf8');
  const val = (key, text = conf) => new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'mi').exec(text)?.[1] ?? null;
  const c = readJson(CONFIG, {});
  c.name = name;
  c.address = (val('Address') || '').split(',')[0].replace(/\/\d+$/, '').trim();
  c.table = Number(val('Table')) || null;
  c.loadUrl ??= 'https://airvpn.org/api/status/';
  c.checkUrl ??= 'https://airvpn.org/api/whatismyip/';
  if (opt('--env')) c.envFile = opt('--env');
  if (opt('--qbit-unit')) c.qbitUnit = opt('--qbit-unit');
  const peers = [];
  const win = opt('--windows-config');
  if (win) for (const p of readJson(win)?.peers || []) peers.push({ name: p.name, publicKey: p.publicKey, presharedKey: p.presharedKey || null, endpoint: p.endpoint });
  for (const f of args.filter((a, i) => a.endsWith('.conf') && args[i - 1] !== '--windows-config')) {
    const t = fs.readFileSync(f, 'utf8');
    peers.push({ name: path.basename(f, '.conf'), publicKey: val('PublicKey', t), presharedKey: val('PresharedKey', t), endpoint: val('Endpoint', t) });
  }
  if (peers.length) c.peers = peers;
  if (!c.peers?.length) throw new Error('no servers: pass --windows-config FILE or provider .conf files');
  const live = { publicKey: val('PublicKey', conf.split(/^\[Peer\]/m)[1] || ''), endpoint: val('Endpoint', conf.split(/^\[Peer\]/m)[1] || '') };
  const at = c.peers.findIndex((p) => p.publicKey === live.publicKey && p.endpoint === live.endpoint);
  if (at >= 0) c.peerIndex = at;
  else { c.peers.unshift({ name: `current (${live.endpoint})`, ...live, presharedKey: val('PresharedKey', conf.split(/^\[Peer\]/m)[1] || '') }); c.peerIndex = 0; }
  saveConfig(c);
  console.log(`${CONFIG}: ${c.peers.length} servers, current ${c.peers[c.peerIndex].name}, table ${c.table}, address ${c.address}`);
}

// One pass at a time (the timer and a manual switch can overlap).
function withLock(fn) {
  let fd;
  try { fd = fs.openSync(LOCK, 'wx'); } catch {
    const stale = Date.now() - (fs.statSync(LOCK, { throwIfNoEntry: false })?.mtimeMs ?? 0) > 5 * 60000;
    if (!stale) { console.error('another pass is running'); process.exit(0); }
    fs.rmSync(LOCK, { force: true });
    fd = fs.openSync(LOCK, 'wx');
  }
  fs.closeSync(fd);
  return fn().finally(() => fs.rmSync(LOCK, { force: true }));
}

const realArgv1 = (() => { try { return fs.realpathSync(process.argv[1] || ''); } catch { return ''; } })();
if (import.meta.url === `file://${realArgv1}`) {
  const [cmd = 'watchdog', arg] = process.argv.slice(2).filter((a) => a !== '--quiet');
  const quiet = process.argv.includes('--quiet');
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o755 });
  const jobs = { watchdog: () => watchdog({ quiet }), servers, switch: () => switchTo(arg || ''), init: () => init(process.argv.slice(3)) };
  if (!jobs[cmd]) { console.error('usage: torrent-vpn.mjs [watchdog [--quiet] | servers | switch NAME | init [--windows-config FILE] [--env FILE] [--qbit-unit UNIT] [server.conf ...]]'); process.exit(2); }
  withLock(jobs[cmd]).catch((e) => { console.error(e.message); process.exit(1); });
}
