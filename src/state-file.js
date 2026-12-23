// Writing a state file so that a crash can't leave half of it.
//
// fs.writeFileSync(file, …) empties the file and then fills it. Cut short in between (the power, the kernel's
// out-of-memory killer, a full disk) the file is left empty or half written; the next start can't read it, begins
// with nothing, and the first save after that overwrites what was left for good (invites, share links, the
// subtitle registry). Here the new contents go into "<file>.tmp" beside it and are renamed over the old file in one
// step, so the file always holds either the old contents or the new ones.
import fs from 'node:fs';

// A new file is for Lilin's own account only (these files say who watches, invites and asks for what).
export function writeStateFile(file, data, options = { mode: 0o600 }) {
  let target = file, mode = null;
  // A linked file (a .env kept elsewhere) is replaced where it really is; the new file keeps the old one's permissions.
  try { target = fs.realpathSync(file); mode = fs.statSync(target).mode & 0o777; } catch { /* first write */ }
  const tmp = `${target}.tmp`;
  try {
    fs.writeFileSync(tmp, data, options);
    if (mode != null) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
  } catch (e) {
    // The rename can fail where the write itself would not: Windows won't replace a file another program has open,
    // and a file mounted on its own (Docker) can't be replaced at all. Written in place then, as it always was.
    try { fs.unlinkSync(tmp); } catch { /* never made */ }
    fs.writeFileSync(target, data, options);
  }
}
