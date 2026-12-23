// House: the health of the home server itself, plus the machines that report in (laptop, desktop).
// Shown in the House tab, which only the server's owner sees (ADMIN_EMAILS, like Activity).
//
// Machines report with `agents/lilin-house` (a systemd timer on each Arch machine): a POST to
// /api/house/report carrying HOUSE_TOKEN. Reports are only accepted straight from the home network,
// never through Cloudflare, so the endpoint can't be written to from the internet even if the
// token leaked. The same token lets those machines read a short summary (/api/house/summary) for
// their status bar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import dgram from 'node:dgram';

const TOKEN = process.env.HOUSE_TOKEN || '';
const ADGUARD_URL = (process.env.ADGUARD_URL || '').replace(/\/+$/, '');
const ADGUARD_USER = process.env.ADGUARD_USER || '';
const ADGUARD_PASS = process.env.ADGUARD_PASS || '';
const FLARESOLVERR_URL = (process.env.FLARESOLVERR_URL || '').replace(/\/+$/, '');
const DISK_WARN = 0.9;                       // a disk this full is an issue
const QUIET_MS = 20 * 60 * 1000;             // a machine that hasn't reported for this long is "away"
const FORGET_MS = 30 * 24 * 3600 * 1000;     // and after this long it's dropped from the list
const BACKUP_WARN_MS = 7 * 24 * 3600 * 1000;
// The torrent VPN's watchdog status (tools/torrent-vpn; the copy any local user can read). Windows only by default.
const TORRENT_VPN_STATUS = process.env.TORRENT_VPN_STATUS
  || (process.platform === 'win32' ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'TorrentVpn-Status', 'status.json') : '');
const VPN_STALE_MS = 5 * 60 * 1000;          // the watchdog runs every minute: older than this = it stopped

let file = null;
let machines = {};
let dirs = [];          // [{ label, dir }]
let qbitAlive = null;   // async () => boolean, or null when qBittorrent isn't configured

export function initHouse({ dataDir, mediaDir, clipsDir, qbitCheck }) {
  file = path.join(dataDir, '.lilin-house.json');
  try { machines = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { machines = {}; }
  powerFile = path.join(dataDir, '.lilin-power.json');
  try { power = JSON.parse(fs.readFileSync(powerFile, 'utf8')); } catch { power = {}; }
  dirs = [mediaDir && { label: 'Media', dir: mediaDir }, clipsDir && { label: 'Clips', dir: clipsDir }].filter(Boolean);
  qbitAlive = qbitCheck;
}

export const houseConfigured = () => Boolean(TOKEN);

// "desktop" for a request from that machine: the address its last report or boot poll came from.
export function hostForIp(ip) {
  ip = clean(ip);
  if (!ip) return null;
  if (ip === '127.0.0.1' || ip === '::1') return 'this server';
  const all = [...Object.values(machines), ...Object.values(power)].sort((a, b) => b.at - a.at);
  return all.find((m) => m.ip === ip)?.host || null;
}

// ---------- who may report ----------
const clean = (ip) => String(ip || '').replace(/^::ffff:/i, '').replace(/%.*$/, '').trim();
function privateIp(ip) {
  ip = clean(ip);
  if (net.isIPv4(ip)) return /^(10\.|192\.168\.|127\.)/.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
  if (net.isIPv6(ip)) return ip === '::1' || /^f[cd]/i.test(ip) || /^fe[89ab]/i.test(ip);
  return false;
}
// Straight from the LAN: Cloudflare Tunnel traffic also arrives from a local address (cloudflared),
// but it always carries CF-Ray / CF-Connecting-IP, so those requests are refused.
const directFromLan = (req) => !req.headers['cf-ray'] && !req.headers['cf-connecting-ip'] && privateIp(req.socket.remoteAddress);
export function agentAllowed(req) {
  if (!TOKEN || !directFromLan(req)) return false;
  const given = Buffer.from(String(req.headers['x-lilin-token'] || ''));
  const want = Buffer.from(TOKEN);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

// ---------- reports from machines ----------
const str = (v, n = 120) => (typeof v === 'string' ? v.slice(0, n) : null);
const num = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Math.min(max, Number(v))) : null);

export function acceptReport(req, body) {
  const host = str(body.host, 40);
  if (!host || !/^[\w.-]+$/.test(host)) throw Object.assign(new Error('Report needs a host name.'), { status: 400 });
  const disks = (Array.isArray(body.disks) ? body.disks : []).slice(0, 8).map((d) => ({
    mount: str(d?.mount, 60), size: num(d?.size), used: num(d?.used),
  })).filter((d) => d.mount && d.size);
  machines[host] = {
    host,
    kind: ['laptop', 'desktop', 'server'].includes(body.kind) ? body.kind : 'desktop',
    os: str(body.os, 60),
    kernel: str(body.kernel, 60),
    uptime: num(body.uptime),
    load: num(body.load, 1000),
    cpus: num(body.cpus, 1024),
    mem: { total: num(body.mem?.total), avail: num(body.mem?.avail) },
    disks,
    failed: (Array.isArray(body.failed) ? body.failed : []).slice(0, 20).map((u) => str(u, 80)).filter(Boolean),
    updates: num(body.updates, 100000),
    lastBackup: num(body.last_backup),
    battery: body.battery && num(body.battery.pct, 100) !== null
      ? { pct: num(body.battery.pct, 100), status: str(body.battery.status, 20) } : null,
    secureBoot: typeof body.secure_boot === 'boolean' ? body.secure_boot : null,
    vpn: vpnReport(body.vpn),
    ip: clean(req.socket.remoteAddress),
    at: Date.now(),
  };
  for (const [h, m] of Object.entries(machines)) if (Date.now() - m.at > FORGET_MS) delete machines[h];
  try { fs.writeFileSync(file, JSON.stringify(machines)); } catch { /* kept in memory */ }
}

// What a machine's VPN client says (agents/lilin-house reads `mullvad status --json`). null = no VPN client.
const VPN_STATES = ['connected', 'connecting', 'disconnected', 'disconnecting', 'error'];
function vpnReport(v) {
  if (!v || typeof v !== 'object' || !VPN_STATES.includes(v.state)) return null;
  return {
    state: v.state,
    relay: str(v.relay, 60),
    city: str(v.city, 60),
    country: str(v.country, 60),
    exitIp: net.isIP(String(v.exit_ip || '')) ? String(v.exit_ip) : null,
    mullvadExit: typeof v.mullvad_exit === 'boolean' ? v.mullvad_exit : null,
    lockdown: typeof v.lockdown === 'boolean' ? v.lockdown : null,
    error: str(v.error, 160),
    lastDrop: num(v.last_drop),   // unix seconds of the last drop the machine noticed
  };
}

// ---------- power: wake a machine and choose what it boots ----------
// A machine that's off can't be told which OS to start, so the choice is made on the way up: GRUB
// always starts Linux first, and `lilin-house boot` (a root systemd timer on that machine: right
// after boot, then every 30 s) asks the server what to do. If another system was picked it sets
// GRUB's one-shot next entry (grub-reboot) and restarts into it. The same poll carries "restart
// into…" while the machine is on, and tells the server the MAC address and boot menu for next time.
// In Windows, `agents/lilin-house-windows.py` sends the same poll with `running: "windows"`. Windows
// can't read GRUB's menu, so the one Linux last sent is kept and its Windows entry marked current.
// Windows restarts into GRUB's default (Linux); a restart meant to end in Windows is then finished
// like a wake: Linux comes up, sees it was asked for Windows, and hands over.
const POWER_ON_MS = 90 * 1000;      // the boot poll runs every 30 s: silent this long = off
const WAKE_MS = 5 * 60 * 1000;      // a boot choice made when waking is honoured this long
const RESTART_MS = 2 * 60 * 1000;   // a restart that isn't picked up in this time is dropped
const POWER_FORGET_MS = 90 * 24 * 3600 * 1000;
const WOL_EXTRA = (process.env.WOL_BROADCAST || '').split(',').map((s) => s.trim()).filter((s) => net.isIPv4(s));
const MAC_RE = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

let powerFile = null;
let power = {};               // host -> what its last boot poll said, plus `last` (what Lilin last made it do)
const pending = new Map();    // host -> { action: 'wake' | 'restart', entry: GRUB title or null, at }

const savePower = () => { try { fs.writeFileSync(powerFile, JSON.stringify(power)); } catch { /* kept in memory */ } };
// "Windows Boot Manager (on /dev/nvme0n1p1)" -> "Windows"
const osLabel = (title) => String(title || '').replace(/\s*\(on \/dev\/[^)]*\)\s*$/, '').replace(/^Windows Boot Manager$/, 'Windows');
const httpErr = (status, message) => Object.assign(new Error(message), { status });

// Windows' own menu entry: the one Linux reported, else a stand-in until Linux has polled once.
const WINDOWS_ENTRY = 'Windows Boot Manager';
function inWindows(prevEntries) {
  const list = (prevEntries || []).map((e) => ({ ...e, current: false }));
  // GRUB entries with a custom id reach Lilin as "other": name the Linux one by its title
  if (!list.some((e) => e.os === 'linux')) for (const e of list) if (e.os === 'other' && /linux/i.test(e.title)) e.os = 'linux';
  const win = list.find((e) => e.os === 'windows');
  if (win) win.current = true;
  else list.push({ title: WINDOWS_ENTRY, os: 'windows', current: true });
  return list;
}

export function bootPoll(req, body) {
  const host = str(body.host, 40);
  if (!host || !/^[\w.-]+$/.test(host)) throw httpErr(400, 'Boot poll needs a host name.');
  const windows = body.running === 'windows';
  const entries = (Array.isArray(body.entries) ? body.entries : []).slice(0, 16).map((e) => ({
    title: str(e?.title, 160),
    os: ['linux', 'windows', 'other'].includes(e?.os) ? e.os : 'other',
    current: e?.current === true,
  })).filter((e) => e.title);
  const mac = String(body.mac || '').toLowerCase();
  const prev = power[host] || {};
  const m = power[host] = {
    host,
    running: windows ? 'windows' : 'linux',
    mac: MAC_RE.test(mac) ? mac : prev.mac || null,
    // Wake-on-LAN, the card and GRUB's default are Linux's view (ethtool, /etc/default/grub): keep them in Windows
    iface: windows ? prev.iface ?? str(body.iface, 20) : str(body.iface, 20),
    wired: windows ? prev.wired ?? body.wired === true : body.wired === true,
    wol: windows ? prev.wol ?? null : str(body.wol, 12),   // ethtool's Wake-on flags: "g" = magic packet; null = unknown
    entries: windows ? inWindows(prev.entries) : entries.length ? entries : prev.entries || [],
    default: windows ? prev.default ?? null : str(body.default, 160),  // the entry GRUB starts when nobody picks one
    ip: clean(req.socket.remoteAddress),
    uptime: num(body.uptime),
    at: Date.now(),
    last: prev.last || null,
  };
  for (const [h, x] of Object.entries(power)) if (Date.now() - x.at > POWER_FORGET_MS) delete power[h];

  let todo = null;
  const p = pending.get(host);
  if (p) {
    const current = m.entries.find((e) => e.current);
    const other = p.entry && p.entry !== current?.title ? p.entry : null;
    if (p.action === 'restart') {
      pending.delete(host);
      if (Date.now() - p.at < RESTART_MS) {
        todo = { reboot: true, entry: other };
        // Windows restarts into GRUB's default (Linux): to end up in Windows again, Linux hands over
        const final = m.entries.find((e) => e.title === (p.entry || current?.title));
        if (windows && final?.os === 'windows') pending.set(host, { action: 'wake', entry: final?.title || current?.title, at: Date.now() });
      }
    } else if (Date.now() - p.at > WAKE_MS) {
      pending.delete(host);
    } else if (Date.now() - (m.uptime ?? 0) * 1000 >= p.at - 60 * 1000) {
      // came up after the wake (a minute of slack for clocks): boot on into the system that was picked
      pending.delete(host);
      if (other) todo = { reboot: true, entry: other };
    }
  }
  if (todo) m.last = { action: 'restart', entry: todo.entry, at: Date.now() };
  savePower();
  return { ok: true, ...todo };
}

// The directed broadcast address of the server's network that `ip` is on (all private ones if
// unknown), plus 255.255.255.255 and anything in WOL_BROADCAST. Windows sends 255.255.255.255 out
// of one adapter only, so the directed one is what usually gets through.
function wakeTargets(ip) {
  const toInt = (s) => s.split('.').reduce((n, o) => ((n << 8) + Number(o)) >>> 0, 0);
  const out = new Set(WOL_EXTRA);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || !privateIp(a.address)) continue;
      if (a.mac === '00:00:00:00:00:00' || a.netmask === '255.255.255.255') continue; // VPN tunnel, not a LAN
      const addr = toInt(a.address);
      const mask = toInt(a.netmask);
      if (net.isIPv4(ip) && ((toInt(ip) & mask) >>> 0) !== ((addr & mask) >>> 0)) continue;
      const b = (addr | ~mask) >>> 0;
      out.add([24, 16, 8, 0].map((s) => (b >>> s) & 255).join('.'));
    }
  }
  out.add('255.255.255.255');
  return [...out];
}

// Wake-on-LAN magic packet: 6 x 0xFF, then the MAC 16 times. Sent three times to ports 9 and 7.
async function sendWake(mac, ip) {
  const bytes = Buffer.from(mac.replace(/:/g, ''), 'hex');
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(bytes)]);
  const sock = dgram.createSocket('udp4');
  let sent = 0;
  try {
    await new Promise((resolve, reject) => { sock.once('error', reject); sock.bind({ port: 0, exclusive: true }, () => { sock.off('error', reject); resolve(); }); });
    sock.on('error', () => { /* a failed send is counted below */ });
    sock.setBroadcast(true);
    const targets = wakeTargets(ip);
    for (let round = 0; round < 3; round++) {
      for (const addr of targets) {
        for (const port of [9, 7]) await new Promise((resolve) => sock.send(packet, port, addr, (err) => { if (!err) sent++; resolve(); }));
      }
      if (round < 2) await new Promise((r) => setTimeout(r, 150));
    }
  } finally { sock.close(); }
  if (!sent) throw httpErr(500, 'Couldn’t send the wake-up packet from the server.');
}

// action: 'wake' (it's off: send the magic packet; `entry` = what it should end up in) or
// 'restart' (it's on, in Linux or Windows: restart, into `entry` if that's another system).
// Returns { message } for the toast and { detail } for the activity log.
export async function powerAction(host, action, entry) {
  const m = power[host];
  if (!m) throw httpErr(404, `${host} hasn’t checked in with lilin-house boot yet.`);
  const target = entry == null || entry === '' ? null : m.entries.find((e) => e.title === entry);
  if (entry && !target) throw httpErr(400, 'That isn’t on its boot menu.');
  const on = Date.now() - m.at < POWER_ON_MS;
  const name = target ? osLabel(target.title) : null;
  if (action === 'restart') {
    if (!on) throw httpErr(409, `${host} isn’t on, so Lilin can’t restart it.`);
    pending.set(host, { action, entry: target?.title || null, at: Date.now() });
    const into = target && !target.current;
    return { message: into ? `Restarting ${host} into ${name} (within 30 s)` : `Restarting ${host} (within 30 s)`, detail: into ? `${host} into ${name}` : host };
  }
  if (action === 'wake') {
    if (on) throw httpErr(409, `${host} is already on.`);
    if (!m.mac) throw httpErr(409, `Lilin doesn’t know ${host}’s network card yet: run lilin-house boot on it once.`);
    await sendWake(m.mac, m.ip);
    pending.set(host, { action, entry: target?.title || null, at: Date.now() });
    m.last = { action: 'wake', entry: target?.title || null, at: Date.now() };
    savePower();
    return {
      message: name && target.os !== 'linux' ? `Waking ${host}: it starts Linux first, then restarts into ${name}` : `Waking ${host}`,
      detail: name ? `${host} into ${name}` : host,
    };
  }
  throw httpErr(400, 'Unknown power action.');
}

function powerView(m) {
  const on = Date.now() - m.at < POWER_ON_MS;
  const p = pending.get(m.host);
  const live = p && Date.now() - p.at < (p.action === 'wake' ? WAKE_MS : RESTART_MS) ? p : null;
  const current = on ? m.entries.find((e) => e.current) : null;
  const def = m.entries.find((e) => e.title === m.default);
  const notes = [];
  if (!m.mac) notes.push('Lilin doesn’t know its network card yet, so it can’t wake it.');
  else if (!m.wired) notes.push(`It’s on ${m.iface || 'Wi-Fi'}: Wake-on-LAN almost always needs a network cable.`);
  else if (m.wol != null && !m.wol.includes('g')) notes.push(`Wake-on-LAN is off on ${m.iface} and couldn’t be turned on (wol: ${m.wol || 'none'}).`);
  if (def && def.os !== 'linux') notes.push(`GRUB starts ${osLabel(def.title)} by default, so Lilin can only wake it into that. Set GRUB_DEFAULT to Linux.`);
  return {
    host: m.host,
    on,
    os: current ? osLabel(current.title) : null,
    seen: m.at,
    canWake: Boolean(m.mac),
    entries: m.entries.map((e) => ({ title: e.title, label: osLabel(e.title), os: e.os, current: Boolean(on && e.current) })),
    pending: live && { action: live.action, label: live.entry ? osLabel(live.entry) : null, at: live.at },
    last: m.last && { ...m.last, label: m.last.entry ? osLabel(m.last.entry) : null },
    notes,
  };
}

// ---------- the server's own health ----------
async function disk(dir) {
  try {
    const s = await fs.promises.statfs(dir);
    const size = s.blocks * s.bsize;
    return { size, used: size - s.bavail * s.bsize };
  } catch { return null; }
}

// CPU busy % over a short window (os.loadavg() is always 0 on Windows).
async function cpuBusy(ms = 400) {
  const snap = () => os.cpus().reduce((a, c) => {
    const t = c.times;
    a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq;
    return a;
  }, { idle: 0, total: 0 });
  const a = snap();
  await new Promise((r) => setTimeout(r, ms));
  const b = snap();
  const total = b.total - a.total;
  return total > 0 ? Math.round(100 * (1 - (b.idle - a.idle) / total)) : null;
}

const timeout = (ms) => AbortSignal.timeout(ms);
function tcpOpen(host, port, ms = 1500) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(ms, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

async function adguard() {
  if (!ADGUARD_URL) {
    // Not configured: at least check that something answers DNS on this machine.
    const up = await tcpOpen('127.0.0.1', 53);
    return { name: 'AdGuard Home', ok: up, detail: up ? 'DNS answering (set ADGUARD_URL for stats)' : 'nothing on port 53' };
  }
  const headers = ADGUARD_USER ? { Authorization: `Basic ${Buffer.from(`${ADGUARD_USER}:${ADGUARD_PASS}`).toString('base64')}` } : {};
  try {
    const r = await fetch(`${ADGUARD_URL}/control/status`, { headers, signal: timeout(3000) });
    // A refused login is an answer: say so, rather than "no answer" (AdGuard always asks for one)
    if (r.status === 401 || r.status === 403) {
      return { name: 'AdGuard Home', ok: false, detail: ADGUARD_USER ? 'login refused: check ADGUARD_USER / ADGUARD_PASS' : 'needs its login: set ADGUARD_USER and ADGUARD_PASS in .env' };
    }
    const st = await r.json();
    let detail = st.protection_enabled ? 'protection on' : 'protection OFF';
    try {
      const s = await (await fetch(`${ADGUARD_URL}/control/stats`, { headers, signal: timeout(3000) })).json();
      const q = s.num_dns_queries || 0;
      const b = s.num_blocked_filtering || 0;
      detail += ` · ${q.toLocaleString('en')} queries, ${q ? Math.round((100 * b) / q) : 0} % blocked (${s.time_units === 'days' ? '30 d' : '24 h'})`;
    } catch { /* status is enough */ }
    return { name: 'AdGuard Home', ok: Boolean(st.running) && Boolean(st.protection_enabled), detail };
  } catch (e) {
    return { name: 'AdGuard Home', ok: false, detail: `no answer at ${ADGUARD_URL}` };
  }
}

// The server's torrent tunnel: only qBittorrent uses it (split tunnel + kill switches, tools/torrent-vpn).
async function torrentVpn() {
  if (!TORRENT_VPN_STATUS) return null;
  let st;
  try { st = JSON.parse((await fs.promises.readFile(TORRENT_VPN_STATUS, 'utf8')).replace(/^\uFEFF/, '')); } catch (e) {
    return e.code === 'ENOENT' ? null : { ok: false, tunnel: 'unknown', problems: [`can’t read the watchdog status (${e.code || e.message})`] };
  }
  const at = Date.parse(st.at) || 0;
  const problems = (Array.isArray(st.problems) ? st.problems : []).map((p) => String(p).slice(0, 200));
  if (Date.now() - at > VPN_STALE_MS) problems.unshift(`the watchdog hasn’t run since ${new Date(at).toLocaleString('sv-SE')}`);
  const exit = st.exit || {};
  return {
    ok: Boolean(st.ok) && !problems.length,
    tunnel: st.tunnel === 'up' ? 'up' : 'down',
    relay: str(st.server, 60),
    exitIp: exit.ok ? str(exit.ip, 45) : null,
    city: exit.ok ? str(exit.city, 60) : null,
    country: exit.ok ? str(exit.country, 60) : null,
    mullvadExit: typeof exit.provider === 'boolean' ? exit.provider : null,
    torrentIp: str(st.qbit?.externalV4, 45),
    lastLeakAt: Date.parse(st.lastLeakAt) || null,
    lastDropAt: Date.parse(st.lastDropAt) || null,
    problems,
    at,
  };
}

async function services() {
  const out = [];
  if (qbitAlive) {
    let ok = false;
    try { ok = await qbitAlive(); } catch { /* down */ }
    out.push({ name: 'qBittorrent', ok, detail: ok ? 'Web UI answering' : 'Web UI not answering' });
  }
  if (FLARESOLVERR_URL) {
    let ok = false;
    try { ok = (await fetch(FLARESOLVERR_URL, { signal: timeout(3000) })).ok; } catch { /* down */ }
    out.push({ name: 'FlareSolverr', ok, detail: ok ? 'ready' : `no answer at ${FLARESOLVERR_URL}` });
  }
  out.push(await adguard());
  return out;
}

// ---------- the report the House tab shows ----------
const pct = (d) => (d.size ? d.used / d.size : 0);
const gb = (b) => `${Math.round(b / 1e9)} GB`;

// `systemd-run` names a one-off job itself (run-p2228064-i6393322.scope, run-u12.service): once it has ended the name
// says nothing, so those are counted. Everything with a name of its own (lilin.service, a mount) stays listed.
const ONE_OFF = /^(?:user:)?run-(?:u\d+|r[0-9a-f]{8,}|p\d+-i\d+|\d+)\.(?:scope|service|timer|path|socket)$/;
const oneOffs = (n) => `${n} one-off ${n === 1 ? 'job' : 'jobs'} failed`;
export function failedUnits(failed) {
  const named = failed.filter((u) => !ONE_OFF.test(u));
  return { named, oneOff: failed.length - named.length };
}

function machineIssues(m) {
  const issues = [];
  for (const d of m.disks) if (pct(d) >= DISK_WARN) issues.push(`${m.host}: ${d.mount} is ${Math.round(pct(d) * 100)} % full (${gb(d.size - d.used)} free)`);
  const { named, oneOff } = failedUnits(m.failed);
  if (named.length) issues.push(`${m.host}: failed ${named.length === 1 ? 'service' : 'services'} ${named.join(', ')}`);
  if (oneOff) issues.push(`${m.host}: ${oneOffs(oneOff)}`);
  if (m.lastBackup && Date.now() - m.lastBackup * 1000 > BACKUP_WARN_MS) issues.push(`${m.host}: last backup ${Math.round((Date.now() - m.lastBackup * 1000) / 86400000)} days ago`);
  if (m.battery && m.battery.pct <= 10 && m.battery.status !== 'Charging') issues.push(`${m.host}: battery at ${m.battery.pct} %`);
  if (m.secureBoot === false) issues.push(`${m.host}: Secure Boot is off`);
  if (m.vpn?.state === 'error') issues.push(`${m.host}: VPN is blocking traffic${m.vpn.error ? ` (${m.vpn.error})` : ''}`);
  if (m.vpn?.state === 'connected' && m.vpn.mullvadExit === false) issues.push(`${m.host}: VPN says connected but the exit ${m.vpn.exitIp || ''} isn’t Mullvad’s`);
  return issues;
}

const shownFailed = (failed) => { const { named, oneOff } = failedUnits(failed); return oneOff ? [...named, oneOffs(oneOff)] : named; };
export async function houseReport() {
  const [cpu, svc, disks, vpn] = await Promise.all([cpuBusy(), services(), Promise.all(dirs.map(async (d) => ({ label: d.label, dir: d.dir, ...(await disk(d.dir)) }))), torrentVpn()]);
  const server = {
    name: os.hostname(),
    os: `${os.type()} ${os.release()}`,
    uptime: Math.round(os.uptime()),
    cpu,
    mem: { total: os.totalmem(), avail: os.freemem() },
    disks: disks.filter((d) => d.size),
    services: svc,
    vpn,
  };
  const issues = [];
  for (const d of server.disks) if (pct(d) >= DISK_WARN) issues.push(`Server: ${d.label} drive is ${Math.round(pct(d) * 100)} % full (${gb(d.size - d.used)} free)`);
  for (const s of svc) if (!s.ok) issues.push(`Server: ${s.name}: ${s.detail}`);
  if (vpn && !vpn.ok) issues.push(`Server: torrent VPN ${vpn.tunnel}${vpn.problems.length ? `: ${vpn.problems[0]}` : ''}`);
  const list = Object.values(machines).sort((a, b) => a.host.localeCompare(b.host)).map((m) => ({
    ...m, failed: shownFailed(m.failed), away: Date.now() - m.at > QUIET_MS, issues: machineIssues(m),
  }));
  for (const m of list) if (!m.away) issues.push(...m.issues); // an away laptop's last report is old news
  const powerList = Object.values(power).sort((a, b) => a.host.localeCompare(b.host)).map(powerView);
  return { checkedAt: Date.now(), server, machines: list, power: powerList, issues, agents: houseConfigured() };
}

// For the machines themselves (token + LAN only): status bars and desktop panels (e.g. a Waybar module).
export async function houseSummary() {
  const r = await houseReport();
  return {
    ok: r.issues.length === 0,
    issues: r.issues,
    machines: r.machines.filter((m) => !m.away).map((m) => m.host),
    away: r.machines.filter((m) => m.away).map((m) => m.host),
    server: {
      name: r.server.name,
      uptime: r.server.uptime,
      disks: r.server.disks.map((d) => ({ label: d.label, free: d.size - d.used, size: d.size })),
      services: r.server.services.map((x) => ({ name: x.name, ok: x.ok })),
      vpn: r.server.vpn && { ok: r.server.vpn.ok, tunnel: r.server.vpn.tunnel, relay: r.server.vpn.relay, exitIp: r.server.vpn.exitIp },
    },
  };
}
