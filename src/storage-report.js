// Aggregate-only inventory. Never infer ownership from a filename in another
// directory. Physical presence, a library entry and a saved place are independent.
export function storageReport(db, files, now = Date.now()) {
  const present = new Map(), stems = new Set();
  for (const { key, size } of files) {
    if (!key) continue;
    present.set(key, (present.get(key) || 0) + size);
    stems.add(key.split('/').pop());
  }
  const saved = new Set(), recent = new Set();
  const since = now - 7 * 86400e3;
  for (const r of db.prepare("SELECT ref, position, updated_at FROM progress WHERE ref LIKE 'm:%'").all()) {
    if (r.position > 0) saved.add(r.ref.slice(2));
    if (r.updated_at >= since) recent.add(r.ref.slice(2));
  }
  for (const r of db.prepare("SELECT DISTINCT ref FROM watch_log WHERE ref LIKE 'm:%' AND last_at >= ?").all(since)) recent.add(r.ref.slice(2));
  const parked = new Set(db.prepare('SELECT DISTINCT media_key FROM parked_films').all().map(r => r.media_key));
  const rows = db.prepare(`SELECT media_key AS key, count(*) AS holders,
    max(source = 'existing') AS manual, max(source = 'download') AS download FROM library GROUP BY media_key`).all();
  const absent = { keys: 0, holders: 0, manual: 0, download: 0, addedOnly: 0, saved: 0, parked: 0, sameStemElsewhere: 0 };
  const out = { keys: rows.length, onDisk: present.size, bytes: 0, protectedBytes: 0, unmatchedBytes: 0,
    savedKeys: saved.size, savedAbsent: 0, parkedKeys: parked.size, parkedAbsent: 0, absent };
  for (const key of saved) if (!present.has(key)) out.savedAbsent++;
  for (const key of parked) if (!present.has(key)) out.parkedAbsent++;
  for (const size of present.values()) out.bytes += size;
  for (const { key, holders, manual, download } of rows) {
    if (!present.has(key)) {
      absent.keys++;
      absent.holders += holders;
      absent[manual ? 'manual' : download ? 'download' : 'addedOnly']++;
      if (saved.has(key)) absent.saved++;
      if (parked.has(key)) absent.parked++;
      if (stems.has(key.split('/').pop())) absent.sameStemElsewhere++;
      continue;
    }
    // A lower bound. Active streams, pending claims and busy conversions can
    // protect additional downloads. Sizes are logical, including MP4 twins.
    if (manual || !download || saved.has(key) || recent.has(key)) out.protectedBytes += present.get(key);
    present.delete(key);
  }
  for (const size of present.values()) out.unmatchedBytes += size;
  out.protectedBytes += out.unmatchedBytes;
  return out;
}

// Count only observed returns of the same key during this worker's lifetime.
// Do not persist a second list of media or identify the person who fetched it.
export function pressureReturns() {
  const removed = new Map();
  return {
    removed(key, now = Date.now()) {
      if (removed.size >= 10000) removed.delete(removed.keys().next().value);
      removed.set(key, now);
    },
    returned(key, now = Date.now()) {
      const at = removed.get(key);
      return removed.delete(key) && now - at <= 7 * 86400e3;
    },
  };
}
