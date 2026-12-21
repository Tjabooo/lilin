// Only failed upstream operations enter this map. A real request after the
// cooldown tests recovery. No background requests or credential changes.
export function providerGuard({ now = () => Date.now(), report = console.warn } = {}) {
  const failed = new Map();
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
      if (probe || !entry?.until) {
        failed.delete(key);
        if (probe) report('[provider]', key, 'recovered');
      }
      return result;
    } catch (error) {
      const entry = failed.get(key);
      if (!probe && entry?.until) throw error; // a sibling already opened it
      if (error.resourceMissing) {
        if (probe) { failed.delete(key); report('[provider]', key, 'recovered'); }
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
