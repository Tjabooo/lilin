// Private mode, temporary on purpose: while Lilin is closed to everyone (owners-only.json "everyone") except the
// accounts in its "allow" list, those accounts use Lilin without leaving anything others could see then or later:
// no Activity lines, Watching now, last seen or Pulse sittings (activity.js treats them like View as), and nobody else
// gets pushes. Their watch log is cleared from the day private mode began when Lilin reopens (maintenance.js off).
// With "deleteFinished" on as well, a film or episode they finish leaves the disk a few minutes later, so a small
// disk keeps room (the library lived on a disk that died). Everything stops by itself once owners-only.json is gone.
import fs from 'node:fs';
import path from 'node:path';

const DELAY_MS = 10 * 60 * 1000; // after the finish: credits may still be playing, or they press Back to rewatch
const MAX_TRIES = 6;

// everyone (DELETE_FINISHED in .env): the same finish = off the disk for everybody while Lilin is open, for what the
// person downloaded themselves (server.js remove decides which files that is).
export function createPrivateMode({ ownersOnly, queueFile, remove, rewatching = () => false, everyone = () => false, log = console }) {
  const on = () => ownersOnly.active() && ownersOnly.everyone() && ownersOnly.allow().length > 0;
  const allowed = (userId) => on() && ownersOnly.allow().includes(Number(userId));
  const deleting = () => (on() ? ownersOnly.deleteFinished() : Boolean(everyone()));
  // Does finishing something delete it for this person? Private mode: the allowed accounts. Open: everybody.
  const deletesFor = (userId) => (on() ? ownersOnly.deleteFinished() && allowed(userId) : Boolean(everyone()));
  // From when an allowed account's watching and reading is kept from everyone else (Friends tab, profiles), or null.
  const quietSince = (userId) => {
    if (!allowed(userId)) return null;
    const t = Date.parse(ownersOnly.privateSince?.() || '');
    return Number.isFinite(t) ? t : 0;
  };

  let queue = [];
  try { queue = JSON.parse(fs.readFileSync(queueFile, 'utf8')); if (!Array.isArray(queue)) queue = []; } catch { queue = []; }
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(queueFile), { recursive: true });
      fs.writeFileSync(`${queueFile}.tmp`, JSON.stringify(queue, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(`${queueFile}.tmp`, queueFile);
    } catch (e) { log.warn(`[private-mode] queue: ${e.message}`); }
  };

  // A finished film or episode (library ids: every version of it) is deleted DELAY_MS later.
  function finished(userId, { ids = [], ref = null, label = '' } = {}) {
    if (!deletesFor(userId)) return false;
    const list = [...new Set(ids.filter(Boolean).map(String))];
    if (!list.length) return false;
    queue = queue.filter((q) => !q.ids.some((id) => list.includes(id)));
    queue.push({ userId: Number(userId), ids: list, ref, label, due: Date.now() + DELAY_MS, tries: 0, open: !on() });
    save();
    return true;
  }

  let busy = false;
  async function tick(now = Date.now()) {
    if (busy) return;
    if (!deleting()) { if (queue.length) { queue = []; save(); } return; } // back to normal: nothing is deleted
    const due = queue.filter((q) => q.due <= now);
    if (!due.length) return;
    busy = true;
    try {
      for (const q of due) {
        if (q.ref && rewatching(q.userId, q.ref)) { queue = queue.filter((x) => x !== q); continue; } // started again
        try {
          const gone = await remove(q.userId, q.ids, { open: Boolean(q.open) });
          queue = queue.filter((x) => x !== q);
          log.log(`[private-mode] ${gone === 0 ? 'finished, kept (someone else’s, or still being watched)' : 'deleted after finishing'}: ${q.label || q.ids.join(', ')}`);
        } catch (e) {
          q.tries += 1;
          q.due = now + 5 * 60 * 1000;
          if (q.tries >= MAX_TRIES) queue = queue.filter((x) => x !== q);
          log.warn(`[private-mode] couldn't delete ${q.label || q.ids.join(', ')} (${q.tries}/${MAX_TRIES}): ${e.message}`);
        }
      }
    } finally { busy = false; save(); }
  }

  return { on, allowed, deleting, deletesFor, quietSince, finished, tick, pending: () => queue.slice() };
}
