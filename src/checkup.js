// "Is everything okay?" (House and House → Machines): one press looks at everything a film needs on its way to a screen.
// Each check answers in a few seconds or counts as not answering. The result is codes and numbers; public/checkup.js
// turns them into plain words. The checks themselves come in as deps (server.js), so the verdicts are testable.
const LIMIT = 12_000;
const TIGHT = 0.9;            // a drive this full is worth a look
const FULL_BYTES = 5e9;       // less than this left: downloads and conversions stop

const inTime = (p, ms) => {
  let timer;
  return Promise.race([p, new Promise((_, bad) => { timer = setTimeout(() => bad(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
};

// state: 'ok' | 'look' (works, worth a look) | 'bad' (broken)
export const VERDICTS = {
  lilin: (r) => (r?.writable ? { state: 'ok', code: 'lilin-ok', n: r.uptime } : { state: 'bad', code: 'lilin-readonly' }),
  drives: (r) => (r || []).map((d) => {
    const free = d.size - d.used, base = { name: d.label, free };
    if (d.writable === false) return { ...base, state: 'bad', code: 'drive-readonly' };
    if (free < FULL_BYTES) return { ...base, state: 'bad', code: 'drive-full' };
    return d.used / d.size >= TIGHT ? { ...base, state: 'look', code: 'drive-tight' } : { ...base, state: 'ok', code: 'drive-ok' };
  }),
  downloads: (r) => {
    if (r.tunnel === 'down') return { state: 'bad', code: 'downloads-vpn' };
    if (!r.answers) return { state: 'bad', code: 'downloads-off' };
    if (r.connection === 'disconnected') return { state: 'bad', code: 'downloads-cut' };
    if (r.failed) return { state: 'look', code: 'downloads-failed', n: r.failed };
    if (r.pausedUntil) return { state: 'ok', code: 'downloads-paused', at: r.pausedUntil };
    return { state: 'ok', code: r.active ? 'downloads-running' : 'downloads-idle', n: r.active };
  },
  subtitles: (r) => {
    if (r.refused) return { state: 'bad', code: 'subs-key' };
    if (!r.ok) return { state: 'bad', code: 'subs-off' };
    return r.left === 0 ? { state: 'look', code: 'subs-spent' } : { state: 'ok', code: 'subs-ok', n: r.left ?? null };
  },
  titles: (r) => (r.ok ? { state: 'ok', code: 'titles-ok' } : { state: 'bad', code: 'titles-off' }),
  video: (r) => (r.ok ? { state: 'ok', code: 'video-ok' } : { state: 'bad', code: 'video-off' }),
  outside: (r) => (r.ok ? { state: 'ok', code: 'outside-ok' } : { state: 'bad', code: 'outside-off' }),
  machines: (r) => (r.issues.length ? { state: 'look', code: 'machines-issues', lines: r.issues } : { state: 'ok', code: 'machines-ok', n: r.count }),
};

// deps: a function per check above, returning (a promise of) its facts, or null when this Lilin doesn't use it.
export async function checkup(deps, { limit = LIMIT, now = () => Date.now() } = {}) {
  const rows = await Promise.all(Object.keys(VERDICTS).filter((id) => deps[id]).map(async (id) => {
    try {
      const facts = await inTime(Promise.resolve().then(deps[id]), limit);
      return facts == null ? [] : [VERDICTS[id](facts)].flat().map((v) => ({ id, ...v }));
    } catch (e) {
      console.warn(`[checkup] ${id}: ${e.message}`);
      return [{ id, state: 'bad', code: 'no-answer' }];
    }
  }));
  const list = rows.flat();
  const rank = { bad: 0, look: 1, ok: 2 };
  return { at: now(), bad: list.filter((x) => x.state === 'bad').length, look: list.filter((x) => x.state === 'look').length,
    rows: list.map((x, i) => [x, i]).sort((a, b) => rank[a[0].state] - rank[b[0].state] || a[1] - b[1]).map(([x]) => x) };
}
