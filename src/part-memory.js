// What a Play now stream needs to outlive this process: which file each part id reads, and which part ids were swapped
// for a spare (cold-start). A reload starts a new worker with empty maps, and by then the download may have finished and
// left qBittorrent, so the new worker can't ask qBittorrent any more. dino 12-16 (Tropic Thunder): the 19:08 reload
// answered his stream "That download no longer exists." although the finished file was right there in the library.
import fs from 'node:fs';

const FILE_MS = 2 * 24 * 3600_000; // a film paused overnight and picked up the next evening
const ALIAS_MS = 12 * 3600_000;    // as long as a stream link lives
const SAVE_MS = 2000;

export class PartMemory {
  constructor(file, { now = () => Date.now() } = {}) {
    this.file = file;
    this.now = now;
    this.files = new Map();   // part id -> { file, finalFile, name, size, at }
    this.aliases = new Map(); // old part id -> { to, at }
    this.timer = null;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, v] of Object.entries(saved.files || {})) if (v && typeof v.size === 'number') this.files.set(k, v);
      for (const [k, v] of Object.entries(saved.aliases || {})) if (v?.to) this.aliases.set(k, v);
    } catch { /* nothing saved yet */ }
    this.prune();
  }

  prune() {
    const now = this.now();
    for (const [k, v] of this.files) if (!(now - v.at < FILE_MS)) this.files.delete(k);
    for (const [k, v] of this.aliases) if (!(now - v.at < ALIAS_MS)) this.aliases.delete(k);
  }

  rememberFile(id, { file, finalFile, name, size }) {
    const known = this.files.get(id);
    if (known && known.file === file && known.finalFile === finalFile && known.size === size && this.now() - known.at < 3600_000) return;
    this.files.set(id, { file, finalFile, name, size, at: this.now() });
    this.save();
  }

  fileOf(id) {
    const rec = this.files.get(id);
    return rec && this.now() - rec.at < FILE_MS ? rec : null;
  }

  // A part id that is still being watched keeps its record fresh.
  touch(id) {
    const rec = this.files.get(id);
    if (rec && this.now() - rec.at > 3600_000) { rec.at = this.now(); this.save(); }
  }

  setAlias(from, to) {
    this.aliases.set(String(from).toLowerCase(), { to, at: this.now() });
    this.save();
  }

  alias(from) {
    const rec = this.aliases.get(String(from).toLowerCase());
    return rec && this.now() - rec.at < ALIAS_MS ? rec.to : null;
  }

  save() {
    if (this.timer || !this.file) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, SAVE_MS);
    this.timer.unref?.();
  }

  flush() {
    if (!this.file) return;
    this.prune();
    const body = JSON.stringify({ files: Object.fromEntries(this.files), aliases: Object.fromEntries(this.aliases) });
    try {
      fs.writeFileSync(`${this.file}.tmp`, body);
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch { /* next save tries again */ }
  }
}
