// Is the connection qBittorrent downloads over passing traffic at all?
//
// A download with no seeders and no data for a while is removed and picked again (server.js deadSwarm), and one
// too slow for its picture likewise. With the line itself down (the torrent VPN's tunnel gone, the router
// restarting, the provider out) every download looks exactly like that: stalled, no seeders, no data. Without
// this check a 10-minute outage swapped every waiting download for its second-best release, and a 30-minute one
// deleted every half-done download with its files.
//
// The check is a plain TCP connection to a few well-known addresses, made from the address qBittorrent is bound
// to (so through the same tunnel and the same routing rules), at most once a minute and only while something is
// downloading. No data is sent. TORRENT_LINE_CHECK=off skips it (the line then always counts as working).
import net from 'node:net';
import os from 'node:os';

const HOSTS = {
  4: ['1.1.1.1', '8.8.8.8', '9.9.9.9'],
  6: ['2606:4700:4700::1111', '2001:4860:4860::8888', '2620:fe::fe'],
};

// Resolves to true when a TCP connection to host:port opens within `ms` (from `localAddress`, if given).
export function tcpOpens(host, { port = 443, localAddress = null, ms = 4000 } = {}) {
  return new Promise((resolve) => {
    let socket = null;
    const done = (ok) => { try { socket?.destroy(); } catch { /* closed */ } resolve(ok); };
    try { socket = net.connect({ host, port, ...(localAddress ? { localAddress } : {}) }); } catch { resolve(false); return; }
    socket.setTimeout(ms, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

// Where qBittorrent's traffic leaves from, given its preferences:
//   { address }     the address it is bound to (or its interface's), on this machine
//   { any: true }   it isn't bound, or its network can't be tested from here (qBittorrent on another machine,
//                   Windows interface ids): Lilin's own connection stands in
//   { down: true }  it is bound to an address or interface this machine doesn't have right now (a tunnel that is gone)
export function lineSource(prefs, { interfaces = os.networkInterfaces(), local = true, platform = process.platform } = {}) {
  if (!local) return { any: true };
  const address = String(prefs?.current_interface_address || '').trim();
  const iface = String(prefs?.current_network_interface || '').trim();
  if (address && !/^(0\.0\.0\.0|::)$/.test(address)) {
    const here = Object.values(interfaces).flat().some((a) => a?.address === address);
    return here ? { address } : { down: true };
  }
  if (iface) {
    if (platform === 'win32') return { any: true }; // qBittorrent's interface ids aren't the names Node lists
    const own = (interfaces[iface] || []).filter((a) => a && !a.internal);
    const pick = own.find((a) => a.family === 'IPv4') || own.find((a) => a.family === 'IPv6' && !/^fe80:/i.test(a.address));
    return pick ? { address: pick.address } : { down: true };
  }
  return { any: true };
}

// Is this URL's host this machine? (qBittorrent on another machine binds to interfaces Lilin can't see.)
export function isLocalUrl(url, interfaces = os.networkInterfaces()) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return false; }
  if (host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '::1') return true;
  return Object.values(interfaces).flat().some((a) => a?.address?.toLowerCase() === host);
}

// Watches the line. check() looks (at most once per `every` ms) and resolves to the time since which the line has
// been working without a break as far as Lilin has seen, or Infinity while it is down or hasn't been looked at.
// A download's idle time only counts from then: after an outage (or a restart of Lilin, or a pause in looking)
// every download gets its full waiting time again before it can count as dead.
//   prefs(): qBittorrent's /api/v2/app/preferences; local: qBittorrent runs on this machine.
export function createTorrentLine({
  prefs, local = true, enabled = true, probe = tcpOpens, now = () => Date.now(), every = 60_000,
  interfaces = () => os.networkInterfaces(), platform = process.platform, log = console,
} = {}) {
  let upSince = Infinity, checkedAt = 0, lookedAt = 0, busy = null, saidDown = false;

  // true / false, or null when there is no telling (qBittorrent didn't answer): what was known stays.
  async function look() {
    let source;
    try { source = lineSource(await prefs(), { interfaces: interfaces(), local, platform }); } catch { return null; }
    if (source.down) return { up: false, from: 'the address qBittorrent is bound to, which this machine doesn’t have right now' };
    const hosts = HOSTS[net.isIP(source.address || '') === 6 ? 6 : 4];
    const opened = await Promise.all(hosts.map((h) => probe(h, { localAddress: source.address || null })));
    return { up: opened.some(Boolean), from: source.address || 'this machine' };
  }

  async function check() {
    if (!enabled) return 0;
    if (now() - checkedAt < every) return upSince;
    busy ||= (async () => {
      try {
        const seen = await look();
        const gap = now() - lookedAt;
        checkedAt = now();
        if (!seen) return;
        lookedAt = now();
        if (!seen.up) {
          upSince = Infinity;
          if (!saidDown) log.warn?.(`[swarm] the torrent connection isn’t passing traffic (tried from ${seen.from}): stalled downloads are left alone until it is back`);
          saidDown = true;
        } else {
          // Working again, or working after Lilin hadn't looked for a while (nothing was downloading): counted from now.
          if (upSince === Infinity || gap > 5 * every) upSince = now();
          if (saidDown) log.warn?.('[swarm] the torrent connection is back');
          saidDown = false;
        }
      } catch { /* a check that fails changes nothing */ } finally { busy = null; }
    })();
    await busy;
    return upSince;
  }

  return { check, upSince: () => (enabled ? upSince : 0) };
}
