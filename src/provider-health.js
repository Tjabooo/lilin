// Only failed upstream operations enter this map. A real request after the
// cooldown tests recovery. No background requests or credential changes.
export function providerGuard({ now = () => Date.now(), report = console.warn } = {}) {
  const failed = new Map();
  // Watch can outlive a worker, especially after an owner fixes a key and reloads.
  // Let it reconcile older failures against the first real success in this process.
  const confirmed = new Set();
  function healthy(key, probe) {
    failed.delete(key);
    if (probe || !confirmed.has(key)) {
      if (confirmed.size >= 128) confirmed.delete(confirmed.values().next().value);
      confirmed.add(key);
      report('[provider]', key, 'recovered');
    }
  }
  return async function guarded(key, request) {
    const prior = failed.get(key);
    if (prior?.until > now() || prior?.probing) {
      throw Object.assign(new Error('This source is temporarily unavailable. Try another source or try again later.'), { status: 503, cooling: true });
    }
    const probe = Boolean(prior?.until);
    if (probe) prior.probing = true;
    try {
      const result = await request();
      const entry = failed.get(key);
      if (probe || !entry?.until) healthy(key, probe);
      return result;
    } catch (error) {
      const entry = failed.get(key);
      if (!probe && entry?.until) throw error; // a sibling already opened it
      if (error.resourceMissing) {
        if (probe) healthy(key, true);
        throw error;
      }
      const reason = error.providerReason || (error.quota ? 'quota' : error.status === 429 ? 'limited' : 'unreachable');
      const count = entry && now()-entry.at < 600000 ? entry.count+1 : 1;
      const trip = probe || count >= 3 || ['login','key','quota','limited','incompatible'].includes(reason);
      if (!failed.has(key) && failed.size >= 128) failed.delete(failed.keys().next().value);
      const delay = { login: 1800, key: 1800, quota: 3600, limited: 300, incompatible: 3600 }[reason] || 300;
      failed.set(key, { count, at: now(), until: trip ? now()+delay*1000 : 0 });
      if (trip) report('[provider]', key, reason);
      throw error;
    }
  };
}

export const guarded = providerGuard();

// The upstream's own words, for the log: each problem of a source once, then a count at most every `every` while it
// keeps failing, and one line when it works again. A different error from the same source is new and shows at once.
export function failureLog({ now = () => Date.now(), log = console.warn, every = 6 * 3600_000 } = {}) {
  const failing = new Map(); // source -> { total, kinds: Map(kind -> { quiet, at }) }
  // The same error about another title or address is the same error.
  const kindOf = (message) => message.split('\n')[0].replace(/https?:\/\/\S+/g, 'URL').replace(/\d{4,}/g, '#').slice(0, 200);
  const hours = (ms) => `${Math.max(1, Math.round(ms / 3600_000))} h`;
  return {
    failed(source, message) {
      const text = String(message || 'failed');
      let s = failing.get(source);
      if (!s) {
        if (failing.size >= 128) failing.delete(failing.keys().next().value);
        failing.set(source, s = { total: 0, kinds: new Map() });
      }
      s.total++;
      const kind = kindOf(text);
      const seen = s.kinds.get(kind);
      if (!seen) {
        if (s.kinds.size >= 32) s.kinds.delete(s.kinds.keys().next().value);
        s.kinds.set(kind, { quiet: 0, at: now() });
        log(`${source}: ${text.replace(/\s+/g, ' ').trim().slice(0, 300)}`);
        return;
      }
      seen.quiet++;
      if (now() - seen.at < every) return;
      log(`${source}: still failing, ${seen.quiet} more in the last ${hours(now() - seen.at)}: ${kind}`);
      s.kinds.set(kind, { quiet: 0, at: now() });
    },
    worked(source) {
      const s = failing.get(source);
      if (!s) return;
      failing.delete(source);
      log(`${source}: works again after ${s.total} failure${s.total === 1 ? '' : 's'}`);
    },
  };
}
