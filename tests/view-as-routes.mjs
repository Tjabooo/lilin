// Shared by the View as tests: every route the server lets through with a method other than GET, read from the
// router itself (handleRequest's `allowed` list in src/server.js), turned into real paths. A route added there later
// is tested without anyone remembering to list it here.
import fs from 'node:fs';

const serverSource = () => fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');

// The text of `const allowed = …;` in handleRequest.
export function allowedSource(src = serverSource()) {
  const from = src.indexOf('const allowed = req.method === \'GET\'');
  const to = src.indexOf('if (!allowed) throw new HttpError(405', from);
  if (from < 0 || to < 0) throw new Error('handleRequest’s allowed list has moved: update tests/view-as-routes.mjs');
  return src.slice(from, to);
}

// Paths that match a route pattern: one for every branch of every alternation (capped), built from the pattern's
// own text. Covers what the router's patterns use: groups, alternation, classes, \d \w, ? * + {n} {n,m}.
export function samplesOf(source, cap = 400) {
  let i = 0;
  const cross = (a, b) => { const out = []; for (const x of a) for (const y of b) { out.push(x + y); if (out.length >= cap) return out; } return out; };
  const classChar = () => {
    // inside [...]: the first thing it allows ([^/] and the like: a letter it doesn't exclude)
    const negated = source[i] === '^';
    if (negated) i++;
    const listed = [];
    while (source[i] !== ']') {
      if (source[i] === '\\') { const e = source[i + 1]; i += 2; listed.push(e === 'd' ? '7' : e === 'w' ? 'a' : e); }
      else listed.push(source[i++]);
    }
    i++; // ]
    if (!negated) return listed[0];
    const free = ['a', 'b', 'x', '7'].find((c) => !listed.includes(c));
    if (!free) throw new Error(`a class too odd to sample in ${source}`);
    return free;
  };
  const atom = () => {
    const ch = source[i++];
    if (ch === '(') {
      if (source.startsWith('?:', i)) i += 2;
      const inner = alternation();
      if (source[i++] !== ')') throw new Error(`unclosed group in ${source}`);
      return inner;
    }
    if (ch === '[') return [classChar()];
    if (ch === '\\') { const e = source[i++]; return [e === 'd' ? '7' : e === 'w' ? 'a' : e]; }
    if (ch === '.') return ['x'];
    if (ch === '^' || ch === '$') return [''];
    return [ch];
  };
  const quantified = () => {
    const base = atom();
    const q = source[i];
    if (q === '?') { i++; return ['', ...base]; }
    if (q === '*') { i++; return ['', ...base]; }
    if (q === '+') { i++; return base; }
    if (q === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));
      i += m[0].length;
      const n = Number(m[1]);
      const repeated = base.map((s) => s.repeat(Math.max(n, 1)));
      return n === 0 ? ['', ...repeated] : repeated;
    }
    return base;
  };
  const sequence = () => {
    let out = [''];
    while (i < source.length && source[i] !== '|' && source[i] !== ')') out = cross(out, quantified());
    return out;
  };
  function alternation() {
    let out = sequence();
    while (source[i] === '|') { i++; out = out.concat(sequence()); }
    return out.slice(0, cap);
  }
  const all = [...new Set(alternation())];
  const re = new RegExp(source);
  const good = all.filter((s) => re.test(s));
  if (!good.length) throw new Error(`no sample path could be made for ${source}: add one by hand to EXTRA_PATHS in tests/view-as-routes.mjs`);
  return good;
}

// Paths for route patterns the sample maker can't read (none today). Add one here if a new route's pattern needs it.
export const EXTRA_PATHS = [];
const trySamples = (source) => { try { return samplesOf(source); } catch { return []; } };

// Every path the router accepts a POST on: [{ pattern, paths }].
export function mutatingRoutes(src = serverSource()) {
  const text = allowedSource(src);
  const routes = [];
  for (const m of text.matchAll(/url\.pathname === '([^']+)'/g)) routes.push({ pattern: m[1], paths: [m[1]] });
  for (const m of text.matchAll(/url\.pathname\.startsWith\('([^']+)'\)/g)) routes.push({ pattern: `${m[1]}*`, paths: [`${m[1]}play`, `${m[1]}some-tv/control`] });
  for (const m of text.matchAll(/\/(\^(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+)\/i?\.test\(url\.pathname\)/g)) {
    const byHand = EXTRA_PATHS.filter((p) => new RegExp(m[1]).test(p));
    routes.push({ pattern: m[1], paths: byHand.length ? [...new Set([...byHand, ...trySamples(m[1])])] : samplesOf(m[1]) });
  }
  return routes;
}

// GETs that do something (start playback or a download, join a room, mark something, cost a quota) or belong to the
// owner: none of them is on the list a view may read.
export const SIDE_EFFECT_GETS = [
  '/api/play-link', '/api/part/open', '/api/part/status', '/api/tv/play', '/api/tv/screensaver', '/api/tv/pair/info', '/api/tv/pair/poll', '/api/tv/profiles/inbox',
  '/api/stream/lib/abc', '/api/stream/dl/abcdef0123', '/api/stream-info', '/api/speedtest', '/api/bitrates', '/api/network',
  '/api/cast/devices', '/api/cast/sessions', '/api/cast/tv1/status',
  '/api/media/lib/abc/audio', '/api/media/lib/abc/credits', '/api/media/lib/abc/intro', '/api/media/lib/abc/recap', '/api/media/lib/abc/theme',
  '/api/media/lib/abc/preview', '/api/media/lib/abc/preview/3.jpg', '/api/media/lib/abc/original', '/api/media/lib/abc/travel',
  '/api/subs/langs', '/api/subs/sync', '/api/subs/file/lib/abc/en.vtt',
  '/api/travel/file/0123456789abcdef01234567', '/api/library/delete-info', '/api/library/identify',
  '/api/downloads/smart/0123456789ab', '/api/torrents/search', '/api/torrents/magnet', '/api/title/movie/5/copies', '/api/title/movie/5/song',
  '/api/magic-search', '/api/match', '/api/match/aaaaaaaaaaaaaaaaaaaaaa',
  '/api/medialog/connect', '/api/medialog/callback', '/api/jellyfin', '/api/notices', '/api/notices/pending', '/api/ghosts',
  '/api/live', '/api/live/channels', '/api/watch/clock',
  '/api/watch/aaaaaaaaaaaaaaaaaaaaaaaa/preview', '/api/watch/aaaaaaaaaaaaaaaaaaaaaaaa/events', '/api/watch/aaaaaaaaaaaaaaaaaaaaaaaa/play-link',
  '/api/watch/aaaaaaaaaaaaaaaaaaaaaaaa/part-status', '/api/watch/aaaaaaaaaaaaaaaaaaaaaaaa/invitees',
  '/api/friends/search', '/api/invites', '/api/invite-requests', '/api/profiles/me/letterboxd/import', '/api/profiles/3/comments/4/image',
  '/api/auth/status', '/api/auth/devices',
  // the owner's own pages: a view never has owner rights, even of an owner who allowed being viewed
  '/api/admin/users', '/api/admin/settings', '/api/admin/storage', '/api/admin/notes', '/api/admin/notes/1', '/api/admin/title-doctor',
  '/api/access', '/api/house', '/api/house/summary', '/api/house/load', '/api/house/screentime', '/api/clips', '/api/clips/renders/0123456789abcdef',
  '/api/scout/ideas',
  // the readers: opening a chapter downloads ahead, and reading is what a view doesn't do
  '/api/manga/chapter/12', '/api/manga/page/12/0', '/api/manga/epub', '/api/books/4/chapter/1', '/api/books/4/res', '/api/books/4/file', '/api/books/4/who',
  '/api/reading/define',
  '/play/lib/abc/browser/1/sig', '/play/dl/abc/tv/1/sig/file.mkv', '/play',
];

// One path for every pattern a view may read (src/view-as.js READS), in the same order.
export const READ_SAMPLES = [
  '/api/status', '/api/me', '/api/me/progress', '/api/me/for-you', '/api/me/recent-search', '/api/me/wrapped',
  '/api/whats-new', '/api/push', '/api/ideas', '/api/travel', '/api/medialog',
  '/api/library', '/api/watchlist', '/api/downloads', '/api/convert',
  '/api/discover/home', '/api/discover/coming-soon', '/api/discover/aired', '/api/discover/list', '/api/discover/genres', '/api/discover/genre', '/api/discover/moods',
  '/api/docs/home', '/api/docs/category', '/api/vibes', '/api/vibes/cosy-night', '/api/search', '/api/lines', '/api/svt/title',
  '/api/title/movie/603/trailer', '/api/title/tv/1399/cast', '/api/title/movie/603/page', '/api/title/tv/1399/details', '/api/title/tv/1399/dub',
  '/api/tv/1399/seasons', '/api/tv/1399/ratings', '/api/tv/1399/season/2', '/api/filler/tv/1399', '/api/card/movie/603', '/api/art',
  '/api/media/lib/abc/still', '/api/media/dl/abc/still',
  '/api/avatar/3', '/api/social/title', '/api/social/ratings', '/api/social/popular', '/api/reviews', '/api/lists', '/api/lists/abcdefghij',
  '/api/friends', '/api/moments', '/api/profiles/me', '/api/profiles/me/hidden',
  '/api/profiles/3', '/api/profiles/@ebi', '/api/profiles/3/diary', '/api/profiles/3/reviews', '/api/profiles/3/liked', '/api/profiles/3/banner',
  '/api/profiles/3/anime/mal', '/api/profiles/3/anime/anilist', '/api/profiles/3/comments',
  '/api/watch/parties', '/api/watch/open', '/api/activity', '/api/events',
  '/api/me/fits', '/api/me/time-left', '/api/me/previously', '/api/me/queue', '/api/me/shuffle', '/api/wraps/7', // the 12-09 sweep's reads
  '/api/manga/home', '/api/manga/browse', '/api/manga/search', '/api/manga/discover', '/api/manga/row', '/api/manga/open', '/api/manga/art', '/api/manga/import',
  '/api/manga/series/12', '/api/manga/cover/12',
  '/api/books/library', '/api/books/discover', '/api/books/discover/book', '/api/books/art', '/api/books/catalogue', '/api/books/catalogue/genre',
  '/api/books/catalogue/search', '/api/books/catalogue/book', '/api/books/catalogue/copy', '/api/books/quotes',
  '/api/books/cover/4', '/api/books/4', '/api/books/4/marks', '/api/books/4/friends',
  '/api/reading/stats', // Comics and Books (ebi 12-15)
];
