// View as (src/view-as.js): an owner looks at Lilin as someone else, read-only. The rules, without a server:
// what a view may read, that everything else is refused, who may view whom, and that it ends by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createViewAs, decide, mayView, READS, VIEW_AS_COOKIE, VIEW_AS_MS, VIEWING, PAGE_CLAIM } from '../src/view-as.js';
import { allowedSource, mutatingRoutes, samplesOf, SIDE_EFFECT_GETS, READ_SAMPLES } from './view-as-routes.mjs';

const IDENTITY = 'cf-access-authenticated-user-email';

// ---------- the guard: what a request may be while viewing ----------
test('every route the server accepts a POST on is refused while viewing', () => {
  const routes = mutatingRoutes();
  // the reader found every pattern in handleRequest's list (so nothing there goes untested)
  const text = allowedSource();
  assert.equal(routes.length, (text.match(/url\.pathname === '/g) || []).length + (text.match(/url\.pathname\.startsWith\('/g) || []).length
    + (text.match(/\.test\(url\.pathname\)/g) || []).length, 'a route pattern in the allowed list was not understood');
  assert.ok(routes.length > 40, 'the router’s list was read');
  let checked = 0;
  for (const { pattern, paths } of routes) {
    for (const p of paths) {
      const verdict = decide('POST', p);
      if (p === '/api/auth/logout') assert.equal(verdict, 'ends', 'signing out ends the view (and stays the owner’s own sign-out)');
      else assert.equal(verdict, 'refuse', `POST ${p} (${pattern})`);
      checked++;
    }
  }
  assert.ok(checked > 150);
});

test('no method but GET and HEAD gets through, on any path', () => {
  const paths = [...mutatingRoutes().flatMap((r) => r.paths), ...READ_SAMPLES, ...SIDE_EFFECT_GETS, '/', '/index.html', '/app.js', '/c/abc', '/signin', '/api', '/api/', '/api/unknown/new-route', '/play/x'];
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT', 'post', 'PROPFIND', '']) {
    for (const p of paths) {
      const verdict = decide(method, p);
      if (p === '/api/auth/logout' && method.toUpperCase() === 'POST') continue;
      assert.equal(verdict, 'refuse', `${method} ${p}`);
    }
  }
  // the view's own routes are answered by view-as.js itself, as the owner
  for (const p of ['/api/view-as', '/api/view-as/start', '/api/view-as/stop']) assert.equal(decide('POST', p), 'control');
});

test('GETs that play, download, join, mark or belong to the owner are refused', () => {
  for (const p of SIDE_EFFECT_GETS) for (const method of ['GET', 'HEAD']) assert.equal(decide(method, p), 'refuse', `${method} ${p}`);
  // anything under /api nobody has read and listed is refused too: a route added later stays shut until it is
  for (const p of ['/api/brand-new', '/api/me/secret', '/api/statusx', '/api/status/', '/api/me/', '/api//me', '/API/me', '/api/library/add', '/api/profiles/me/banner'])
    assert.equal(decide('GET', p), 'refuse', p);
});

test('the reads a view is served, and only those', () => {
  for (const p of READ_SAMPLES) for (const method of ['GET', 'HEAD']) assert.equal(decide(method, p), 'viewed', `${method} ${p}`);
  // every pattern on the list has a sample here, and every sample is on the list
  for (const r of READS) assert.ok(READ_SAMPLES.some((p) => r.test(p)), `no sample for ${r}`);
  // The list itself, spelled out: adding to it is a decision (read the route first), so it fails here until copied.
  assert.deepEqual(READS.map((r) => r.source), [
    '^\\/api\\/status$', '^\\/api\\/me$', '^\\/api\\/me\\/(?:progress|for-you|recent-search|wrapped)$',
    '^\\/api\\/whats-new$', '^\\/api\\/push$', '^\\/api\\/ideas$', '^\\/api\\/travel$', '^\\/api\\/medialog$',
    '^\\/api\\/library$', '^\\/api\\/watchlist$', '^\\/api\\/downloads$', '^\\/api\\/convert$',
    '^\\/api\\/discover\\/(?:home|coming-soon|aired|list|genres|genre|moods)$', '^\\/api\\/docs\\/(?:home|category)$',
    '^\\/api\\/vibes(?:\\/[a-z0-9-]{1,40})?$', '^\\/api\\/search$', '^\\/api\\/lines$', '^\\/api\\/svt\\/title$',
    '^\\/api\\/title\\/(?:movie|tv)\\/\\d+\\/(?:trailer|cast|page|details|dub)$', '^\\/api\\/tv\\/\\d+\\/(?:seasons|ratings|season\\/\\d+)$',
    '^\\/api\\/filler\\/tv\\/\\d+$', '^\\/api\\/card\\/(?:movie|tv)\\/\\d{1,9}$', '^\\/api\\/art$',
    '^\\/api\\/media\\/(?:lib|dl)\\/[A-Za-z0-9_-]+\\/still$',
    '^\\/api\\/avatar\\/\\d{1,9}$', '^\\/api\\/social\\/(?:title|ratings|popular)$', '^\\/api\\/reviews$', '^\\/api\\/lists(?:\\/[a-z0-9]{10})?$',
    '^\\/api\\/friends$', '^\\/api\\/moments$', '^\\/api\\/profiles\\/me$', '^\\/api\\/profiles\\/me\\/hidden$',
    '^\\/api\\/profiles\\/(?:\\d{1,9}|@[A-Za-z0-9._]{1,24})(?:\\/(?:diary|reviews|liked|banner|anime\\/mal|anime\\/anilist))?$',
    '^\\/api\\/profiles\\/\\d{1,9}\\/comments$',
    '^\\/api\\/watch\\/(?:parties|open)$', '^\\/api\\/activity$',
    '^\\/api\\/events$',
    '^\\/api\\/me\\/(?:fits|time-left|previously|queue|shuffle)$', '^\\/api\\/wraps\\/\\d{1,9}$',
    '^\\/api\\/manga\\/(?:home|browse|search|discover|row|open|art|import)$', '^\\/api\\/manga\\/(?:series|cover)\\/\\d{1,9}$',
    '^\\/api\\/books\\/(?:library|discover|discover\\/book|art|catalogue|catalogue\\/(?:genre|search|book|copy)|quotes)$',
    '^\\/api\\/books\\/cover\\/\\d{1,9}$', '^\\/api\\/books\\/\\d{1,9}(?:\\/(?:marks|friends))?$',
    '^\\/api\\/reading\\/stats$',
  ]);
  // every pattern is anchored at both ends: no prefix or suffix slips past
  for (const r of READS) assert.ok(r.source.startsWith('^') && r.source.endsWith('$') && !r.flags, String(r));
  // the app's own files and the public pages are nobody's account: served as usual
  for (const p of ['/', '/index.html', '/app.js', '/style.css', '/c/abc', '/c/icons/icon-192.png', '/signin', '/manifest.webmanifest']) assert.equal(decide('GET', p), 'own', p);
});

test('the sample maker covers each branch of a pattern', () => {
  assert.deepEqual(samplesOf('^\\/api\\/(me|me\\/progress)$'), ['/api/me', '/api/me/progress']);
  assert.deepEqual(samplesOf('^\\/api\\/lists(?:\\/[a-z0-9]{10}(?:\\/(?:add|remove))?)?$'), ['/api/lists', '/api/lists/aaaaaaaaaa', '/api/lists/aaaaaaaaaa/add', '/api/lists/aaaaaaaaaa/remove']);
  assert.deepEqual(samplesOf('^\\/c\\/i\\/[\\w-]+\\/?$'), ['/c/i/a', '/c/i/a/']);
});

// ---------- who may view whom ----------
test('only owners view, never themselves, and other owners only when they allow it', () => {
  const owner = { id: 1, isOwner: true, settings: {} };
  const coOwner = { id: 2, isOwner: true, settings: {} };
  const member = { id: 3, isOwner: false, settings: {} };
  const restricted = { id: 4, isOwner: false, restricted: true, settings: {} };
  assert.deepEqual(mayView(owner, member), { ok: true });
  assert.deepEqual(mayView(owner, restricted), { ok: true });
  assert.equal(mayView(member, restricted).status, 403, 'a member can’t view anyone');
  assert.equal(mayView(member, owner).status, 403);
  assert.equal(mayView(null, member).status, 403, 'nobody signed in');
  assert.equal(mayView({ ...member, settings: { allowViewAs: true } }, restricted).status, 403, 'the switch gives a member nothing');
  assert.equal(mayView(owner, owner).status, 400, 'not yourself');
  assert.equal(mayView(owner, null).status, 404);
  assert.equal(mayView(owner, coOwner).status, 403, 'another owner: no, by default');
  assert.equal(mayView(coOwner, owner).status, 403, 'either way round');
  assert.equal(mayView(owner, { ...coOwner, settings: { allowViewAs: 'yes' } }).status, 403, 'only a real true');
  assert.deepEqual(mayView(owner, { ...coOwner, settings: { allowViewAs: true } }), { ok: true }, 'an owner who switched it on');
});

// ---------- a view from start to end ----------
function world() {
  const people = new Map([
    [1, { id: 1, email: 'owner@x.test', name: 'Oliver', isOwner: true, settings: {} }],
    [2, { id: 2, email: 'co@x.test', name: 'Co', isOwner: true, settings: {} }],
    [3, { id: 3, email: 'ebi@x.test', name: 'ebi', isOwner: false, settings: {} }],
    [4, { id: 4, email: 'home', name: 'Home network', isOwner: false, settings: {} }],
  ]);
  const log = [];
  let t = 1_000_000;
  const view = createViewAs({
    userById: (id) => people.get(id) || null,
    userByEmail: (email) => [...people.values()].find((u) => u.email === email) || null,
    record: (req, detail, user) => log.push({ user, detail, agent: req?.headers?.['user-agent'] || null }),
    readJson: async (req) => req.body || {},
    now: () => t, timers: false,
  });
  const res = () => {
    const headers = {};
    return { headers, body: null, status: null, closed: [], destroyed: false,
      setHeader(k, v) { headers[k.toLowerCase()] = v; }, getHeader(k) { return headers[k.toLowerCase()]; },
      writeHead(status, h) { this.status = status; for (const [k, v] of Object.entries(h || {})) headers[k.toLowerCase()] = v; },
      end(body) { this.body = body ? JSON.parse(body) : null; }, once(ev, fn) { this.closed.push(fn); }, destroy() { this.destroyed = true; } };
  };
  const req = (method, p, { as = 'owner@x.test', cookie = null, headers = {}, body = null } = {}) => ({
    method, body, socket: {}, headers: { ...(as ? { [IDENTITY]: as } : {}), ...(cookie ? { cookie: `other=1; ${VIEW_AS_COOKIE}=${cookie}` } : {}), 'user-agent': 'test-browser', ...headers } });
  const send = async (method, p, opts) => {
    const q = req(method, p, opts), r = res();
    let error = null, answered = false;
    try { answered = await view.apply(q, r, new URL(p, 'http://localhost')); } catch (e) { error = e; }
    return { req: q, res: r, error, answered };
  };
  const cookieFrom = (r) => { const c = [].concat(r.headers['set-cookie'] || []).join(';'); const m = new RegExp(`${VIEW_AS_COOKIE}=([^;]*)`).exec(c); return m ? m[1] : null; };
  const start = async (userId, opts) => { const r = await send('POST', '/api/view-as/start', { ...opts, body: { userId } }); return { ...r, cookie: cookieFrom(r.res) }; };
  return { people, log, view, send, start, cookieFrom, clock: { get now() { return t; }, add(ms) { t += ms; } } };
}

test('starting needs an owner; the cookie it sets is only a pointer', async () => {
  const w = world();
  assert.equal((await w.start(3, { as: 'ebi@x.test' })).error.status, 403, 'a member can’t start one');
  assert.equal((await w.start(3, { as: null })).error.status, 403, 'nor the shared home account');
  assert.equal((await w.start(2)).error.status, 403, 'another owner, not allowed');
  assert.equal((await w.start(1)).error.status, 400, 'yourself');
  assert.equal((await w.start(99)).error.status, 404);
  assert.equal((await w.start('3; DROP')).error.status, 404, 'ids are numbers');
  assert.equal(w.view.size(), 0);
  assert.deepEqual(w.log, [], 'nothing refused is logged as a view');

  const s = await w.start(3);
  assert.equal(s.error, null);
  assert.equal(s.res.body.viewing.id, 3);
  assert.equal(s.res.body.viewing.expiresAt - s.res.body.viewing.startedAt, VIEW_AS_MS, '30 minutes');
  const setCookie = [].concat(s.res.headers['set-cookie']).join();
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /Max-Age=1800/);
  assert.ok(s.cookie.length >= 40, 'a random token');
  assert.deepEqual(w.log, [{ user: 'owner@x.test', detail: 'started viewing as ebi', agent: 'test-browser' }], 'logged under the owner');

  // the cookie without the owner: nothing. Signed out, or as the person themselves, it changes nothing about the request
  for (const as of [null, 'ebi@x.test']) {
    const r = await w.send('GET', '/api/me', { as, cookie: s.cookie });
    assert.equal(r.error, null);
    assert.equal(r.req.viewAs, undefined);
    assert.equal(r.req.headers[IDENTITY], as || undefined);
    assert.equal(r.req.headers[VIEWING], undefined);
    if (as) break; // someone else signed in on that browser also ends the view (below)
    assert.equal(w.view.size(), 1, 'a request without any identity (a public file) leaves the view alone');
  }
  assert.equal(w.view.size(), 0, 'another person signed in on the same browser: the view is over');
  assert.equal(w.log.at(-1).detail, 'viewing as ebi ended (signed out)');
});

test('while viewing: reads are served as the person, marked; everything else is refused', async () => {
  const w = world();
  const { cookie } = await w.start(3);
  const read = await w.send('GET', '/api/me/progress', { cookie });
  assert.equal(read.error, null); assert.equal(read.answered, false);
  assert.equal(read.req.headers[IDENTITY], 'ebi@x.test', 'the identity the rest of Lilin reads');
  assert.equal(read.req.headers[VIEWING], '1');
  assert.equal(read.req.viewAs.targetId, 3); assert.equal(read.req.viewAs.ownerId, 1);
  assert.ok(Object.isFrozen(read.req.viewAs));
  assert.equal(read.res.headers['x-lilin-view-as'], '3', 'the page is told whose Lilin the answer is');
  assert.deepEqual(w.view.stateFor(read.req).name, 'ebi');

  for (const [method, p] of [['POST', '/api/me'], ['POST', '/api/me/progress'], ['DELETE', '/api/me'], ['PUT', '/api/library'], ['GET', '/api/play-link'], ['GET', '/api/admin/users'],
    ['GET', '/play/lib/abc/browser/1/sig'], ['POST', '/c/i/abc'], ['POST', '/api/push/subscribe'], ['GET', '/api/notices'], ['POST', '/api/notices/abcdef12/seen']]) {
    const r = await w.send(method, p, { cookie });
    assert.equal(r.error?.status, 403, `${method} ${p}`);
    assert.equal(r.req.headers[IDENTITY], 'owner@x.test', 'a refused request is never turned into the person’s');
    assert.equal(r.req.viewAs, undefined);
    assert.equal(r.res.headers['x-lilin-view-as'], '3');
  }
  // a house agent's token doesn't ride along
  assert.equal((await w.send('GET', '/api/library', { cookie, headers: { 'x-lilin-as': 'owner' } })).error.status, 403);
  // the app's files and public pages: untouched, as the owner
  const page = await w.send('GET', '/app.js', { cookie });
  assert.equal(page.error, null); assert.equal(page.req.viewAs, undefined); assert.equal(page.req.headers[IDENTITY], 'owner@x.test');
  // the shared home account has no email: its identity is "no identity"
  const home = await w.start(4, { cookie });
  const asHome = await w.send('GET', '/api/me', { cookie: home.cookie });
  assert.equal(asHome.req.headers[IDENTITY], undefined); assert.equal(asHome.req.viewAs.targetId, 4);
  assert.equal(w.view.size(), 1, 'starting again replaced the first view');
});

test('nobody can mark their own requests as a view', async () => {
  const w = world();
  for (const as of ['ebi@x.test', 'owner@x.test', null]) {
    const r = await w.send('GET', '/api/me', { as, headers: { [VIEWING]: '1' } });
    assert.equal(r.req.headers[VIEWING], undefined, 'thrown away before anything reads it');
    assert.equal(r.req.viewAs, undefined);
  }
  const forged = await w.send('POST', '/api/me', { as: 'ebi@x.test', cookie: 'a'.repeat(43) });
  assert.equal(forged.error, null, 'a made-up cookie is nothing: her own request goes on as hers');
  assert.equal(forged.req.viewAs, undefined);
  assert.match([].concat(forged.res.headers['set-cookie']).join(), /Max-Age=0/, 'and is cleared');
});

test('it ends by itself after 30 minutes, and the page is told', async () => {
  const w = world();
  const { cookie } = await w.start(3);
  w.clock.add(VIEW_AS_MS - 1);
  assert.equal((await w.send('GET', '/api/me', { cookie })).req.viewAs.targetId, 3, 'still on at 29:59.999');
  w.clock.add(1);
  const after = await w.send('GET', '/api/me', { cookie });
  assert.equal(after.req.viewAs, undefined); assert.equal(after.req.headers[IDENTITY], 'owner@x.test', 'back to the owner’s own account');
  assert.match([].concat(after.res.headers['set-cookie']).join(), /Max-Age=0/);
  assert.equal(w.view.size(), 0);
  assert.deepEqual(w.log.at(-1), { user: 'owner@x.test', detail: 'viewing as ebi ended by itself after 30 min', agent: 'test-browser' });
  // A page still showing ebi says so on each call: it gets nothing (not even its own writes as the owner) until it reloads.
  for (const [method, p] of [['GET', '/api/me'], ['POST', '/api/me/continue/hide'], ['POST', '/api/me/progress']]) {
    const stale = await w.send(method, p, { headers: { [PAGE_CLAIM]: '3' } });
    assert.equal(stale.error?.status, 409, `${method} ${p}`);
    assert.equal(stale.res.headers['x-lilin-view-as'], 'ended');
  }
  // with nobody asking, the sweep ends it (the server runs it on a timer)
  await w.start(3);
  w.clock.add(VIEW_AS_MS + 5);
  w.view.sweep();
  assert.equal(w.view.size(), 0);
  assert.equal(w.log.filter((l) => /ended by itself/.test(l.detail)).length, 2);
});

test('Stop, signing out, and losing the right all end it', async () => {
  const w = world();
  let { cookie } = await w.start(3);
  const stopped = await w.send('POST', '/api/view-as/stop', { cookie });
  assert.equal(stopped.answered, true); assert.deepEqual(stopped.res.body, { ok: true });
  assert.match([].concat(stopped.res.headers['set-cookie']).join(), /Max-Age=0/);
  assert.equal(w.log.at(-1).detail, 'stopped viewing as ebi');
  assert.equal((await w.send('GET', '/api/me', { cookie })).req.viewAs, undefined, 'the old cookie is dead');
  assert.deepEqual((await w.send('POST', '/api/view-as/stop', {})).res.body, { ok: true }, 'Stop twice is fine');

  ({ cookie } = await w.start(3));
  const out = await w.send('POST', '/api/auth/logout', { cookie });
  assert.equal(out.error, null); assert.equal(out.req.viewAs, undefined); assert.equal(out.req.headers[IDENTITY], 'owner@x.test', 'the sign-out is the owner’s own');
  assert.equal(w.view.size(), 0);

  ({ cookie } = await w.start(3));
  w.people.get(1).isOwner = false; // taken off ADMIN_EMAILS
  assert.equal((await w.send('GET', '/api/me', { cookie })).req.viewAs, undefined);
  assert.equal(w.log.at(-1).detail, 'viewing as ebi ended (no longer allowed)');
  w.people.get(1).isOwner = true;

  ({ cookie } = await w.start(3));
  w.people.get(3).isOwner = true; // she became an owner (and hasn't allowed it)
  assert.equal((await w.send('GET', '/api/me', { cookie })).req.viewAs, undefined);
  w.people.get(3).isOwner = false;

  ({ cookie } = await w.start(3));
  w.people.delete(3); // her account is gone
  assert.equal((await w.send('GET', '/api/me', { cookie })).req.viewAs, undefined);
  assert.equal(w.view.size(), 0);
});

test('the status route says who is being viewed; the live stream closes with the view', async () => {
  const w = world();
  assert.deepEqual((await w.send('GET', '/api/view-as', {})).res.body.viewing, null);
  const { cookie } = await w.start(3);
  assert.equal((await w.send('GET', '/api/view-as', { cookie })).res.body.viewing.name, 'ebi');
  assert.deepEqual((await w.send('GET', '/api/view-as', { as: 'ebi@x.test' })).res.body.viewing, null, 'she is not told anything');
  const stream = await w.send('GET', '/api/events', { cookie });
  assert.equal(stream.req.viewAs.targetId, 3);
  await w.send('POST', '/api/view-as/stop', { cookie });
  assert.equal(stream.res.destroyed, true);
  // a page showing one person while the browser's view is of another reloads
  const again = await w.start(3);
  const wrong = await w.send('GET', '/api/me', { cookie: again.cookie, headers: { [PAGE_CLAIM]: '4' } });
  assert.equal(wrong.error.status, 409);
  assert.equal((await w.send('GET', '/api/me', { cookie: again.cookie, headers: { [PAGE_CLAIM]: '3' } })).error, null);
});

// ---------- the rest of Lilin honours the mark ----------
test('accounts and Activity write nothing for a request served as someone', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-view-as-'));
  process.env.ADMIN_EMAILS = 'owner@x.test,co@x.test';
  const accounts = await import('../src/accounts.js');
  const activity = await import('../src/activity.js');
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@x.test', 'co@x.test'], mediaDir: null });
  activity.initActivity({ dataDir: dir });
  const asHer = { headers: { [IDENTITY]: 'ebi@x.test' } };
  const ebi = accounts.userFor(asHer); // her own first visit
  const co = accounts.userFor({ headers: { [IDENTITY]: 'co@x.test' } });
  assert.equal(co.isOwner, true);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(dir, '.lilin.db'), { readOnly: true });
  const seenAt = () => db.prepare('SELECT last_seen FROM users WHERE id = ?').get(ebi.id).last_seen;
  const users = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  db.prepare('SELECT 1').get();
  const before = seenAt(), count = users();

  // a visit two minutes later would normally be noted; one made while viewing isn't
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 60000;
  try {
    const viewed = { headers: { [IDENTITY]: 'ebi@x.test', [VIEWING]: '1' }, viewAs: { ownerId: 1, targetId: ebi.id } };
    const u = accounts.userFor(viewed);
    assert.equal(u.id, ebi.id); assert.equal(u.name, ebi.name);
    assert.equal(seenAt(), before, 'last seen untouched');
    assert.equal(users(), count);
    // an owner who allowed being viewed is served without their owner rights
    const asCo = accounts.userFor({ headers: { [IDENTITY]: 'co@x.test', [VIEWING]: '1' }, viewAs: { ownerId: 1, targetId: co.id } });
    assert.equal(asCo.isOwner, false); assert.equal(asCo.canSeeNotes, false); assert.equal(asCo.canSeeClips, false);
    assert.equal(asCo.canDownload, true, 'what she may do as a person stays');
    assert.equal(activity.isAdmin({ headers: { [IDENTITY]: 'co@x.test', [VIEWING]: '1' } }), false);
    assert.equal(activity.isAdmin({ headers: { [IDENTITY]: 'co@x.test' } }), true);
    // someone who no longer exists: an error, never a new account
    assert.throws(() => accounts.userFor({ headers: {}, viewAs: { targetId: 999 } }), /No such person/);
    assert.equal(users(), count);

    // Activity: nothing under her name, by the request or by its headers alone (a search is logged later from headers)
    for (const req of [viewed, { headers: viewed.headers }]) {
      activity.seen(req);
      activity.record(req, 'search', 'something she never typed');
      activity.record(req, 'play', 'A film');
      activity.playing(req, { ref: 'm:x', title: 'A film', time: 10, duration: 100 });
      activity.closingPlayer(req, 'm:x', { time: 20, duration: 100 });
      activity.stoppedPlaying(req, 'm:x');
    }
    const report = activity.report();
    assert.deepEqual(report.events, []);
    assert.deepEqual(report.people, []);
    assert.equal(fs.existsSync(path.join(dir, '.lilin-activity.jsonl')), false, 'not a line written');
    // her own request, for contrast
    activity.seen(asHer); activity.record(asHer, 'search', 'hers');
    assert.equal(activity.report().events.length, 1);
    // really hers again: a visit is noted
    accounts.userFor(asHer);
    assert.ok(seenAt() > before);
  } finally { Date.now = realNow; db.close(); }
});

test('an owner can switch on being viewed, and only an explicit yes counts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-view-as-set-'));
  const accounts = await import('../src/accounts.js');
  accounts.initAccounts({ dataDir: dir, adminEmails: ['co@x.test'], mediaDir: null });
  const co = accounts.userFor({ headers: { [IDENTITY]: 'co@x.test' } });
  assert.equal(co.settings.allowViewAs, undefined, 'off unless switched on');
  assert.equal(accounts.updateMe(co, { allowViewAs: 'true' }).settings.allowViewAs, undefined);
  assert.equal(accounts.updateMe(co, { allowViewAs: true }).settings.allowViewAs, true);
  assert.equal(accounts.updateMe(accounts.userById(co.id), { name: 'Co' }).settings.allowViewAs, true, 'other saves leave it');
  assert.equal(accounts.updateMe(accounts.userById(co.id), { allowViewAs: false }).settings.allowViewAs, undefined);
});
