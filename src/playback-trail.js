// The trail of a sitting (public/playback-trail.js), on the server: what a player may say in it, what the server itself
// was doing at each moment (load.js around()), and what most likely caused each one. No database and no HTTP in here;
// pulse.js stores the trail with the sitting, tools/why-lag.mjs prints it.
const KINDS = ['start', 'stall', 'chop', 'crawl', 'resume', 'switch', 'net', 'hls', 'error', 'reconnect', 'cast', 'speed'];
const TROUBLE = ['stall', 'chop', 'crawl', 'error', 'reconnect'];
const TYPES = ['original', 'copy', 'hd', '1080', '720', '480'];
const MAX = 40;
const HOUR = 3600 * 1000;
const FRESH_MS = 19 * 60 * 1000; // load.js remembers the last 20 minutes

// name: [highest value, decimals]
const NUMBERS = { ms: [48 * HOUR, 0], pos: [100000, 1], buf: [36000, 1], rate: [16, 2], ap: [172800, 0], since: [60, 1], sk: [60, 1], dl: [10000, 1], rtt: [60000, 0],
  rs: [4, 0], ns: [3, 0], drop: [1e6, 0], total: [1e6, 0], speed: [2, 2], code: [999, 0], mbps: [10000, 1], x: [10000, 0], cores: [512, 0], mem: [1024, 1], sw: [20000, 0], sh: [20000, 0] };
const FLAGS = ['hid', 'off', 'open', 'fatal'];
const WORDS = { q: TYPES, to: TYPES, why: ['slow', 'pause', 'fast', 'picked'], by: ['playing', 'pause', 'seek', 'switch', 'left', 'hidden', 'reconnect', 'error'],
  type: ['wifi', 'cellular', 'ethernet', 'none', 'other', 'unknown', 'bluetooth', 'wimax', 'mixed'] };
const NAMES = ['what']; // hls.js' own error names, offline / online / changed: letters only, so nothing free-form gets in

export function cleanTrail(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const e of raw.slice(-MAX)) {
    if (!e || typeof e !== 'object' || !KINDS.includes(e.k) || !Number.isInteger(e.n) || e.n < 0 || e.n > 1e6 || !Number.isFinite(e.t)) continue;
    const c = { n: e.n, k: e.k, t: Math.max(0, Math.min(48 * HOUR, Math.round(e.t))) };
    for (const [key, [max, decimals]] of Object.entries(NUMBERS)) {
      if (typeof e[key] === 'number' && Number.isFinite(e[key]) && e[key] >= 0) c[key] = Math.min(max, Math.round(e[key] * 10 ** decimals) / 10 ** decimals);
    }
    for (const key of FLAGS) if (e[key]) c[key] = 1;
    for (const [key, list] of Object.entries(WORDS)) if (list.includes(e[key])) c[key] = e[key];
    for (const key of NAMES) if (typeof e[key] === 'string' && /^[A-Za-z]{1,40}$/.test(e[key])) c[key] = e[key];
    out.push(c);
  }
  return out;
}

// The server's side of each moment, looked up once, while it still remembers. A later beacon of the same sitting
// carries the same events again: they keep what was found the first time.
export function withServer(trail, { old = [], startedAt, now = Date.now(), around, upMs = Infinity, account = null }) {
  const before = new Map((old || []).filter((e) => e.srv && !e.open).map((e) => [e.n, e.srv]));
  return trail.map((e) => {
    const had = before.get(e.n);
    if (had) return { ...e, srv: had };
    if (!TROUBLE.includes(e.k) && e.k !== 'start') return e;
    const from = startedAt + e.t, to = e.k === 'start' ? from : from + (e.ms || 0);
    if (now - to > FRESH_MS || from > now + 60_000) return e;
    const srv = around?.(e.k === 'start' ? from - Math.min(e.ms || 0, 60_000) : from, Math.min(to, now), account) || {};
    const up = Math.round((upMs - (now - from)) / 1000); // seconds this process had been running; below 0: not yet
    if (up < 60) srv.up = up;
    return Object.keys(srv).length ? { ...e, srv } : e;
  });
}

// The likely cause of one moment: { cause, side: server|line|device|player|unknown, sure, why }. `sure` is false where the numbers
// only point that way. others: how many other people's videos froze within the same minute.
const DISK_BUSY = 90, IO_STUCK = 20, CPU_BUSY = 90;
export function explain(e, { others = 0, trail = [], needs = null } = {}) {
  if (!TROUBLE.includes(e.k)) return null;
  const s = e.srv || {};
  const near = (k, ms = 15_000) => trail.find((x) => x.k === k && Math.abs(x.t - e.t) <= ms + (e.ms || 0));
  const doing = s.jobs?.length ? ` (running: ${s.jobs.join(', ')})` : '';
  if (e.k === 'chop') {
    return { cause: 'choppy', side: 'device', sure: true, why: `the device dropped ${e.drop} of ${e.total} frames${e.buf > 5 ? ` with ${e.buf} s of video ready` : ''}: it can't keep up drawing it` };
  }
  if (e.k === 'crawl') return { cause: 'crawl', side: 'device', sure: false, why: `it played at ${Math.round((e.speed ?? 0) * 100)}% speed without stopping to load` };
  if (e.k === 'error' && [3, 4].includes(e.code)) return { cause: 'unplayable', side: 'player', sure: true, why: `the browser couldn't decode or open it (code ${e.code})` };
  if (e.off || near('net')?.what === 'offline') return { cause: 'offline', side: 'line', sure: true, why: 'the device had lost its connection' };
  if (near('net')?.what === 'changed') return { cause: 'network-change', side: 'line', sure: false, why: 'the device changed network right then' };
  if (e.ap >= 60) return { cause: 'after-pause', side: 'player', sure: true, why: `${e.since} s after a pause of ${Math.round(e.ap / 60)} min: the old connection was dead` };
  if (e.k === 'stall' && e.buf > 5 && e.rs >= 1) return { cause: 'stuck-player', side: 'device', sure: false, why: `it froze with ${e.buf} s of video ready: the player or its decoder, not loading` };
  if (s.up != null && Math.abs(s.up) <= 20) return { cause: 'update', side: 'server', sure: false, why: `Lilin was being updated right then (new version started ${s.up >= 0 ? `${s.up} s before` : `${-s.up} s after`})` };
  if (s.behind) return { cause: 'encoder', side: 'server', sure: true, why: `the live stream was made too slowly${doing}` };
  if (s.io >= IO_STUCK || s.disk >= DISK_BUSY) {
    return { cause: 'disk', side: 'server', sure: s.io >= IO_STUCK, why: `the media drive was ${s.disk ?? '?'}% busy, everything waited on it ${s.io ?? '?'}% of the time${doing}${s.down > 20 ? `, downloads at ${s.down} Mbps` : ''}` };
  }
  if (s.cpu >= CPU_BUSY) return { cause: 'cpu', side: 'server', sure: false, why: `the processor was ${s.cpu}% busy${doing}` };
  const hls = near('hls');
  if (hls?.code >= 500) return { cause: 'stream-error', side: 'server', sure: true, why: `the live stream answered ${hls.code} (${hls.what || 'error'})` };
  if (others > 0) return { cause: 'shared', side: 'server', sure: false, why: `${others} other ${others === 1 ? 'person' : 'people'} froze in the same minute: the server's line or the tunnel` };
  if (e.sk != null && e.sk < 10) return { cause: 'after-jump', side: 'player', sure: false, why: `${e.sk} s after a jump: it was still filling up` };
  if (s.sent != null) {
    return { cause: 'line', side: 'line', sure: false, why: `the server was fine (drive ${s.disk ?? '?'}%, processor ${s.cpu ?? '?'}%) and ${s.sent} Mbps got through to them${needs ? ` of the ${needs} it needs` : ''}: the way there` };
  }
  return { cause: 'unknown', side: 'unknown', sure: false, why: 'nothing kept from the server for that moment' };
}

// How many other people's videos froze within a minute of a moment (rows: { user, at, trail }).
export function othersAt(at, user, rows) {
  const who = new Set();
  for (const r of rows) if (r.user !== user && !who.has(r.user) && r.trail.some((e) => e.k === 'stall' && Math.abs(r.at + e.t - at) < 60_000)) who.add(r.user);
  return who.size;
}

const clock = (ms) => new Date(ms).toLocaleTimeString('sv-SE');
const span = (ms) => (ms >= 60_000 ? `${Math.round(ms / 6000) / 10} min` : `${Math.round(ms / 100) / 10} s`);
const film = (pos) => `${Math.floor(pos / 3600)}:${String(Math.floor(pos / 60) % 60).padStart(2, '0')}:${String(Math.floor(pos % 60)).padStart(2, '0')}`;
const SWITCHED = { slow: 'slow line', pause: 'fresh connection after a pause', fast: 'the line got faster', picked: 'picked in the menu' };
// The trail in words, a line per moment. startedAt: when the sitting began.
export function trailLines(trail, { startedAt, others = () => 0, needs = null } = {}) {
  return trail.map((e) => {
    const bits = [];
    if (e.k === 'start') bits.push(`first picture after ${span(e.ms || 0)}`, e.sw && `screen ${e.sw}x${e.sh}`, e.cores && `${e.cores} cores`, e.mem && `${e.mem} GB`);
    else if (e.k === 'stall') bits.push(`FROZE ${span(e.ms || 0)}${e.open ? ' (still going when last heard)' : e.by && e.by !== 'playing' ? `, ended by ${e.by}` : ''}`, `buffer ${e.buf ?? '?'} s`, `readyState ${e.rs ?? '?'}`);
    else if (e.k === 'chop') bits.push(`CHOPPY ${span(e.ms || 0)}: ${e.drop}/${e.total} frames dropped`, `buffer ${e.buf ?? '?'} s`);
    else if (e.k === 'crawl') bits.push(`PLAYED SLOWLY ${span(e.ms || 0)} (${Math.round((e.speed ?? 0) * 100)}%)`);
    else if (e.k === 'resume') bits.push(`back after a pause of ${span(e.ms || 0)}`);
    else if (e.k === 'switch') bits.push(`switched${e.to ? ` to ${e.to}` : ''}: ${SWITCHED[e.why] || '?'}`, e.mbps && `${e.mbps} Mbps assumed`);
    else if (e.k === 'speed') bits.push(`stood still ${Math.round(e.ms || 0)} ms as the speed went to ${e.rate ?? '?'}×`, e.what && `hold: ${e.what}`, `buffer ${e.buf ?? '?'} s`);
    else if (e.k === 'net') bits.push(`connection ${e.what || '?'}`, e.type);
    else if (e.k === 'cast') bits.push(`TV ${e.what || '?'}`);
    else if (e.k === 'hls') bits.push(`stream trouble: ${e.what || '?'}${e.code ? ` ${e.code}` : ''}${e.fatal ? ' (fatal)' : ''}`);
    else if (e.k === 'error') bits.push(`ERROR code ${e.code ?? 0}`);
    else if (e.k === 'reconnect') bits.push('"Reconnecting…"');
    if (e.q) bits.push(e.q);
    if (e.dl) bits.push(`browser says ${e.dl} Mbps${e.rtt ? `/${e.rtt} ms` : ''}`);
    if (e.x) bits.push(`${e.x} times`);
    const line = `${clock(startedAt + e.t)}${e.pos != null ? ` @${film(e.pos)}` : ''}  ${bits.filter(Boolean).join(' · ')}`;
    const x = explain(e, { trail, needs, others: others(startedAt + e.t) });
    return x ? `${line}\n    → ${x.side}${x.sure ? '' : ' (probably)'}: ${x.why}` : line;
  });
}
