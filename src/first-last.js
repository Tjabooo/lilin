// qBittorrent's "Download first and last pieces first" is lost whenever a file priority changes.
// It sets the piece priorities straight after asking libtorrent for the new file priorities, but libtorrent applies
// file priorities later (after a disk job) and then recomputes every piece priority from them, wiping the first/last
// ones. The flag still reads as on. Seen 2026-12-21: Killing Eve S01E04 at 53 % with its last pieces never asked
// for; switching the flag off and on fetched them within 15 s. Play now needs the end of a Matroska/MP4 file early
// (the index is there), and Lilin changes file priorities all the time (episode order, keep-ahead, packs).
//
// FirstLastKeeper: after Lilin changes a torrent's file priorities, wait for libtorrent and switch the flag off and on
// again for torrents that have it on. Several changes in a row become one re-apply.
export const REAPPLY_MS = 3_000;

export class FirstLastKeeper {
  // info(hash) = the torrent from qBittorrent (or null); toggle(hash) = toggleFirstLastPiecePrio once.
  constructor({ info, toggle, delay = REAPPLY_MS, log = console }) {
    Object.assign(this, { info, toggle, delay, log });
    this.timers = new Map();
  }

  touch(hash) {
    const h = String(hash || '').toLowerCase();
    if (!/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(h)) return;
    clearTimeout(this.timers.get(h));
    const timer = setTimeout(() => {
      this.timers.delete(h);
      this.reapply(h).catch((error) => this.log.warn?.(`[downloads] first/last pieces: ${error.message}`));
    }, this.delay);
    timer.unref?.();
    this.timers.set(h, timer);
  }

  async reapply(hash) {
    const t = await this.info(hash);
    if (!t?.f_l_piece_prio || Number(t.progress) >= 1) return false;
    await this.toggle(hash);
    await this.toggle(hash);
    return true;
  }

  close() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
