// A download qBittorrent stopped on a file error. It never starts again by itself, so it used to sit there until
// someone noticed and pressed Resume: 2026-12-09 (the first day on Linux, libtorrent 2.1 with memory-mapped files)
// Killing Eve S01 stopped three times with "partfile_write ... file too short" right after more of its episodes
// were switched on, while it was being watched: the stream waited 15 minutes in all, until its files were checked by
// hand. Checking the files and starting it again is exactly what Resume does, so Lilin now does that itself: a few
// times per download, a little apart, and then leaves it (a full disk won't get better by trying).
export const RETRY_GAP = 2 * 60_000;      // between two tries of one download
export const RETRY_MAX = 3;               // tries per download...
export const RETRY_WINDOW = 6 * 3600_000; // ...in this long

export class ErroredDownloads {
  constructor() { this.tries = new Map(); } // hash -> [when]
  // The downloads to check and start again now, from qBittorrent's list (any filter). skip(hash): leave it (being deleted).
  see(torrents, now = Date.now(), skip = () => false) {
    const out = [];
    for (const t of torrents || []) {
      const hash = String(t.hash || '').toLowerCase();
      // "missingFiles" is someone having deleted the files: never downloaded again unasked.
      if (!hash || t.state !== 'error' || skip(hash)) continue;
      const tries = (this.tries.get(hash) || []).filter((at) => now - at < RETRY_WINDOW);
      if (tries.length >= RETRY_MAX || (tries.length && now - tries.at(-1) < RETRY_GAP)) { this.tries.set(hash, tries); continue; }
      tries.push(now);
      this.tries.set(hash, tries);
      out.push({ torrent: t, attempt: tries.length });
    }
    for (const [hash, tries] of this.tries) if (!tries.some((at) => now - at < RETRY_WINDOW)) this.tries.delete(hash);
    return out;
  }
}
