// How many are really sharing a release right now, asked of the public trackers before Lilin picks one.
//
// The sites' own numbers can be years old: 2026-12-22 a Deadpool 2 listed with 95 seeders had 6, and a film started after
// six minutes. The Pirate Bay and Knaben are nearly always right; 1337x, whose rows carry no hash, is not.
//
// UDP tracker protocol (BEP 15): connect, then scrape up to 74 hashes in one packet. Nobody is told that Lilin wants the
// release, but the trackers do see the hashes, so the question must leave where qBittorrent's traffic does: from the
// address it is bound to (the VPN tunnel). Without that address nothing is asked and the sites' numbers stand.
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import { lineSource } from './torrent-line.js';

export const TRACKERS = ['tracker.opentrackr.org:1337', 'open.stealth.si:80', 'tracker.torrent.eu.org:451', 'exodus.desync.com:6969', 'open.demonii.com:1337'];
const PER_PACKET = 74;
const WAIT_MS = 1200;        // for all trackers together
const ENOUGH = 3;            // this many answers will do...
const ENOUGH_MS = 200;       // ...after a moment for the rest
const CACHE_MS = 5 * 60_000;
const DNS_MS = 30 * 60_000;
const PREFS_MS = 60_000;
const PROTOCOL = Buffer.from('0000041727101980', 'hex');

export const hashIn = (r) => /btih:([a-f0-9]{40})(?![a-f0-9])/i.exec(r?.magnet || '')?.[1]?.toLowerCase() || null;

// Where to ask from: { address }, { any: true } (qBittorrent uses the plain connection itself) or null: don't ask.
export function askFrom(prefs, options = {}) {
  const source = lineSource(prefs, options);
  if (source.address) return /^\d+\.\d+\.\d+\.\d+$/.test(source.address) ? { address: source.address } : null; // (IPv4 trackers)
  const bound = String(prefs?.current_network_interface || '').trim()
    || String(prefs?.current_interface_address || '').trim().replace(/^(0\.0\.0\.0|::)$/, '');
  return source.any && prefs && !bound && options.local !== false ? { any: true } : null;
}

// answers: one array per tracker that answered, [{ seeders, done, leechers } | null, …] in the order of the hashes.
// → the live count per hash; null when too few answered or none of them has heard of it.
export function combine(answers, count) {
  return Array.from({ length: count }, (_, i) => {
    const rows = answers.map((a) => a[i]).filter(Boolean);
    if (rows.length < 2 || !rows.some((r) => r.seeders || r.done || r.leechers)) return null;
    return Math.max(...rows.map((r) => r.seeders));
  });
}

// One tracker, one packet of hashes. Resolves to the answers, or null.
export function scrape({ ip, port, hashes, address = null, signal, socketFor = () => dgram.createSocket('udp4') }) {
  return new Promise((resolve) => {
    let socket;
    const done = (value) => { signal.removeEventListener('abort', stop); try { socket?.close(); } catch { /* closed */ } socket = null; resolve(value); };
    const stop = () => done(null);
    if (signal.aborted) { resolve(null); return; }
    signal.addEventListener('abort', stop, { once: true });
    const id = crypto.randomBytes(4);
    const send = (b) => socket?.send(b, port, ip, (e) => { if (e) done(null); });
    try {
      socket = socketFor();
      socket.on('error', () => done(null));
      socket.on('message', (m, from) => {
        if (from.address !== ip || m.length < 8 || !m.subarray(4, 8).equals(id)) return;
        const action = m.readUInt32BE(0);
        if (action === 0 && m.length >= 16) {
          send(Buffer.concat([m.subarray(8, 16), Buffer.from([0, 0, 0, 2]), id, ...hashes.map((h) => Buffer.from(h, 'hex'))]));
        } else if (action === 2) {
          done(hashes.map((_, i) => { const at = 8 + i * 12; return m.length >= at + 12 ? { seeders: m.readUInt32BE(at), done: m.readUInt32BE(at + 4), leechers: m.readUInt32BE(at + 8) } : null; }));
        } else done(null);
      });
      const hello = () => send(Buffer.concat([PROTOCOL, Buffer.alloc(4), id]));
      if (address) socket.bind({ address, port: 0 }, hello); else hello();
    } catch { done(null); }
  });
}

// prefs(): qBittorrent's preferences. local: it runs on this machine. → { check(results), confirm(result) }
export function createLiveSeeders({ prefs, local = true, enabled = true, trackers = TRACKERS, ask = scrape, lookup = (h) => dns.lookup(h, 4).then((x) => x.address),
  now = () => Date.now(), waitMs = WAIT_MS, sourceOf = (p) => askFrom(p, { local }) } = {}) {
  const known = new Map();   // hash -> { at, seeders (null: nobody knew) }
  const asking = new Map();  // hash -> the round it's in (Best Quality searches six ways at once and finds the same ones)
  const ips = new Map();
  let from = null, fromAt = -Infinity;

  async function source() {
    if (now() - fromAt < PREFS_MS) return from;
    from = sourceOf(await prefs());
    fromAt = now();
    return from;
  }
  async function ipOf(host) {
    const had = ips.get(host);
    if (had && now() - had.at < DNS_MS) return had.ip;
    const ip = await lookup(host).catch(() => null);
    if (ip) ips.set(host, { ip, at: now() });
    return ip;
  }
  async function round(hashes) {
    const at = await source().catch(() => null);
    if (!at) return;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), waitMs);
    const answers = [];
    let soon = null;
    await Promise.race([new Promise((r) => { stop.signal.addEventListener('abort', r, { once: true }); }), Promise.all(trackers.map(async (t) => {
      const [host, port] = t.split(':');
      const ip = await ipOf(host);
      const got = ip && await ask({ ip, port: Number(port), hashes, address: at.address || null, signal: stop.signal });
      if (!got) return;
      answers.push(got);
      if (answers.length >= ENOUGH) soon ??= setTimeout(() => stop.abort(), ENOUGH_MS);
    }))]);
    clearTimeout(timer); clearTimeout(soon); stop.abort();
    if (answers.length < 2) return; // the trackers can't be reached: the sites' numbers stand, asked again next time
    combine(answers, hashes.length).forEach((seeders, i) => known.set(hashes[i], { at: now(), seeders }));
    if (known.size > 5000) for (const [h, k] of known) if (now() - k.at > CACHE_MS) known.delete(h);
  }
  const fresh = (h) => { const k = known.get(h); return k && now() - k.at < CACHE_MS ? k : null; };
  async function learn(hashes) {
    const need = [...new Set(hashes)].filter((h) => !fresh(h));
    const mine = need.filter((h) => !asking.has(h));
    for (let i = 0; i < mine.length; i += PER_PACKET) {
      const part = mine.slice(i, i + PER_PACKET);
      const job = round(part).catch(() => {}).finally(() => { for (const h of part) asking.delete(h); });
      for (const h of part) asking.set(h, job);
    }
    await Promise.all([...new Set(need.map((h) => asking.get(h)))]);
  }
  // A result with its live count: `seeders` is the trackers' number, `listed` the site's. Copies, never the search's own rows.
  // None at the trackers but some at the site: one, so it stays a last resort (a few are only found without a tracker).
  const counted = (r) => {
    const k = r.source === 'nyaa' ? null : fresh(hashIn(r) || ''); // Nyaa runs its own tracker: its numbers are live
    return k && k.seeders != null ? { ...r, seeders: Math.max(k.seeders, Math.min(1, r.seeders)), listed: r.listed ?? r.seeders, live: true } : { ...r };
  };
  return {
    async check(results) {
      if (enabled) await learn(results.filter((r) => r.source !== 'nyaa').map(hashIn).filter(Boolean));
      return enabled ? results.map(counted) : results;
    },
    // One hash (a 1337x row, once its page gave the magnet) → its live count, or null.
    async confirm(hash) {
      if (!enabled || !/^[a-f0-9]{40}$/i.test(hash || '')) return null;
      await learn([hash.toLowerCase()]);
      return fresh(hash.toLowerCase())?.seeders ?? null;
    },
  };
}
