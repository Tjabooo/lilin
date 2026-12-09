// A pack added for some of its episodes is trimmed once its file list arrives (server.js trimSeasonPack waits up to
// 45 s for it). A magnet whose list comes later than that used to be left as it was: every file switched on, so a
// "Complete Series" batch added for three episodes downloaded whole. The trim is now kept here and applied when
// the list does arrive, for as long as the download exists (up to a day).
import { packPlan } from './season.js';

const KEEP_MS = 24 * 3600e3;

// deps: { files(hash) -> qBittorrent's file list ([] while unknown), exists(hash) -> is the download still there,
//   skip(hash, indexes) -> switch those files off, remove(hash) -> remove the download with its files,
//   isVideo(name), log?(line) }
export class LateTrims {
  constructor(deps) { this.deps = deps; this.jobs = new Map(); this.busy = false; }
  get size() { return this.jobs.size; }
  // job: { seasonNo, owned, ctx?, only?, keepOthers?, name? } (packPlan's arguments).
  add(hash, job, now = Date.now()) { if (hash) this.jobs.set(String(hash).toLowerCase(), { ...job, at: now }); }
  drop(hash) { this.jobs.delete(String(hash || '').toLowerCase()); }
  async round(now = Date.now()) {
    if (this.busy || !this.jobs.size) return;
    this.busy = true;
    try {
      for (const [hash, job] of [...this.jobs]) {
        if (now - job.at > KEEP_MS) { this.jobs.delete(hash); continue; }
        try {
          if (!await this.deps.exists(hash)) { this.jobs.delete(hash); continue; }
          const files = await this.deps.files(hash);
          if (!files?.length) continue;
          this.jobs.delete(hash);
          const { covered, skip } = packPlan(files, job.seasonNo, job.owned, { ctx: job.ctx || null, only: job.only ?? null, isVideo: this.deps.isVideo, keepOthers: Boolean(job.keepOthers) });
          const label = job.name || hash;
          if (job.only != null && !covered.size) {
            // Added for chosen episodes it turns out not to hold: nothing of it is wanted.
            await this.deps.remove(hash);
            this.deps.log?.(`[downloads] removed "${label}": its file list came late and has none of the episodes it was added for`);
          } else if (skip.length) {
            await this.deps.skip(hash, skip);
            this.deps.log?.(`[downloads] "${label}": file list came late, ${skip.length} file(s) that weren’t asked for switched off`);
          }
        } catch { /* qBittorrent didn't answer: next round */ }
      }
    } finally { this.busy = false; }
  }
}
