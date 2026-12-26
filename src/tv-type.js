// Phone keyboard: while Search is open on a TV, a text box appears on the phone of whoever is signed in on that TV, if
// Lilin is open there; what they type goes into the TV's search field.
// The TV asks GET /api/tv/type while its search is up, and the answer waits here until there's something typed (or
// `waitMs`); it asks again at once with ?got=ID. ?done=1 says the search is closed. Only the account that's in on the TV
// is told, never the shared Home network one (anybody at home would get the box). Nothing is kept.
import crypto from 'node:crypto';

export const MOST = 60; // the TV's search field
export const cleanTyped = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').replace(/^ /, '').slice(0, MOST);

export function createTvType({ now = () => Date.now(), waitMs = 15_000, graceMs = 6000, changed = () => {} } = {}) {
  const tvs = new Map(); // device -> { userId, name, open, q, at, waiting, typed: { id, text } | null, timer }
  const newId = () => crypto.randomBytes(6).toString('hex');
  const forget = (device) => {
    const tv = tvs.get(device);
    if (!tv) return;
    clearTimeout(tv.timer);
    tvs.delete(device);
    tv.waiting?.(null);
    changed(tv.userId);
  };
  return {
    // One ask. onGone(fn): fn runs when the TV hangs up. Resolves to { typed: { id, text } | null }.
    listen(device, { userId, name = 'TV' }, { q = '', got = null, onGone = null } = {}) {
      let tv = tvs.get(device);
      if (tv && tv.userId !== userId) { forget(device); tv = null; } // another profile now
      const opened = !tv;
      if (!tv) tvs.set(device, (tv = { userId, open: newId(), typed: null, waiting: null }));
      clearTimeout(tv.timer);
      tv.waiting?.(null); // it asked again: the old ask is dead
      Object.assign(tv, { name, q: cleanTyped(q), at: now() });
      if (got && tv.typed?.id === got) tv.typed = null;
      if (opened) changed(userId);
      return new Promise((resolve) => {
        const answer = (typed) => {
          clearTimeout(timer);
          if (tv.waiting === answer) {
            tv.waiting = null;
            tv.timer = setTimeout(() => { if (tvs.get(device) === tv && !tv.waiting) forget(device); }, graceMs); // it didn't ask again
            tv.timer.unref?.();
          }
          resolve({ typed });
        };
        const timer = setTimeout(() => answer(null), waitMs);
        tv.waiting = answer;
        onGone?.(() => { if (tv.waiting === answer) answer(null); });
        if (tv.typed) answer(tv.typed);
      });
    },
    // The search on that TV is closed.
    done(device, userId) { if (tvs.get(device)?.userId === userId) forget(device); },
    // The TVs of theirs with Search open. `open` is new each time it's opened, so a box that was put away stays away.
    typing(userId) {
      return [...tvs.values()].filter((tv) => tv.userId === userId).sort((a, b) => b.at - a.at).map((tv) => ({ id: tv.open, name: tv.name, q: tv.q }));
    },
    // Puts the text in that TV's field (the newest only: letters typed while it was away come as one). False: closed.
    type(userId, open, text) {
      const tv = [...tvs.values()].find((x) => x.userId === userId && x.open === open);
      if (!tv) return false;
      tv.typed = { id: newId(), text: cleanTyped(text) };
      tv.q = tv.typed.text;
      tv.waiting?.(tv.typed);
      return true;
    },
    // This worker steps back for an update: every TV asks again, and reaches the new one.
    close() { for (const tv of tvs.values()) { clearTimeout(tv.timer); tv.waiting?.(null); } },
  };
}
