// Open on TV: a title page on a phone or computer opens the same page in the Lilin app on a TV.
// The TV app asks GET /api/tv/open while one of its menus is up, and the answer waits here until there's something to
// open (or `waitMs`). It asks again at once with ?got=ID, which is also how the phone hears that it opened. A TV that
// is playing something, sits on Who's watching? or is off doesn't ask, so nothing pops up over a video.
// A TV listens as the profile that's in: people reach the TVs they are signed in on themselves, and at home also the
// one on the shared Home network account. Nothing is kept: a message nobody took is gone after `answerMs`.
import crypto from 'node:crypto';

const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const picture = (v) => (/^https:\/\/image\.tmdb\.org\/[\w./-]{1,200}$/.test(String(v || '')) ? String(v) : null);
// What the TV gets: only what its title page needs, whatever was sent.
export function cleanTitle(t) {
  const type = t?.type === 'tv' ? 'tv' : t?.type === 'movie' ? 'movie' : null;
  const id = Number(t?.id), year = Number(t?.year);
  if (!type || !Number.isSafeInteger(id) || id <= 0) return null;
  return { type, id, title: text(t.title, 200), overview: text(t.overview, 1500), poster: picture(t.poster), backdrop: picture(t.backdrop),
    year: Number.isInteger(year) && year > 1800 && year < 3000 ? year : null };
}

export function createTvOpen({ now = () => Date.now(), waitMs = 15_000, answerMs = 10_000, graceMs = 8000 } = {}) {
  const tvs = new Map(); // device -> { userId, home, name, at, waiting: fn | null, sent: { id, title, done } | null }
  const listening = (tv) => Boolean(tv.waiting) || now() - tv.at < graceMs; // between two asks
  return {
    // One ask. onGone(fn): fn runs when the TV hangs up. Resolves to { open: { ...title, id_sent } | null }.
    listen(device, { userId, home = false, name = 'TV' }, { got = null, onGone = null } = {}) {
      let tv = tvs.get(device);
      if (!tv) tvs.set(device, (tv = { sent: null, waiting: null }));
      tv.waiting?.(null); // it asked again: the old ask is dead
      if (tv.sent && tv.userId !== userId) { tv.sent.done(false); tv.sent = null; } // another profile now
      Object.assign(tv, { userId, home, name, at: now() });
      if (got && tv.sent?.id === got) { tv.sent.done(true); tv.sent = null; }
      return new Promise((resolve) => {
        const answer = (open) => { clearTimeout(timer); if (tv.waiting === answer) tv.waiting = null; tv.at = now(); resolve({ open }); };
        const timer = setTimeout(() => answer(null), waitMs);
        tv.waiting = answer;
        onGone?.(() => { if (tv.waiting === answer) { answer(null); tv.at = 0; } });
        if (tv.sent) answer({ ...tv.sent.title, id_sent: tv.sent.id });
      });
    },
    // The TVs this person can open something on right now.
    reachable({ userId, atHome = false }) {
      return [...tvs].filter(([, tv]) => listening(tv) && (tv.userId === userId || (atHome && tv.home)))
        .map(([device, tv]) => ({ device, name: tv.name, home: tv.home }));
    },
    // Resolves to true once the TV has the page up, false when it didn't answer in time.
    send(device, title) {
      const tv = tvs.get(device);
      if (!tv) return Promise.resolve(false);
      tv.sent?.done(false);
      return new Promise((resolve) => {
        const sent = { id: crypto.randomBytes(6).toString('hex'), title,
          done: (ok) => { clearTimeout(timer); if (tv.sent === sent) tv.sent = null; resolve(ok); } };
        const timer = setTimeout(() => sent.done(false), answerMs);
        tv.sent = sent;
        tv.waiting?.({ ...title, id_sent: sent.id });
      });
    },
    // This worker steps back for an update: every TV asks again, and reaches the new one.
    close() { for (const tv of tvs.values()) tv.waiting?.(null); },
  };
}
