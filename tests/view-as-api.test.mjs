// View as against the real server: an owner looks at Lilin as a member. Every route that changes something is
// fired at it while viewing, and afterwards the database, the Activity log and "last seen" are exactly as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { killTree } from './kill-tree.mjs';
import { mutatingRoutes, SIDE_EFFECT_GETS, READ_SAMPLES } from './view-as-routes.mjs';

const OWNER = 'owner@view.test', CO = 'co@view.test', EBI = 'ebi@view.test';
const ID = 'cf-access-authenticated-user-email';

test('viewing as someone is read-only for them, from start to stop', { timeout: 120000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-view-as-api-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  // One film on the server (a stand-in file: nothing here plays it), so the library routes have something to say.
  await fs.mkdir(path.join(app, 'media', 'Dune (2021)'), { recursive: true });
  await fs.writeFile(path.join(app, 'media', 'Dune (2021)', 'Dune.2021.1080p.WEB-DL.mp4'), Buffer.alloc(4096, 1));
  await fs.utimes(path.join(app, 'media', 'Dune (2021)', 'Dune.2021.1080p.WEB-DL.mp4'), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: `${OWNER},${CO}`, MEDIA_DIR: path.join(app, 'media'), CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const base = () => `http://127.0.0.1:${port}`;
  // One request. `as`: who is signed in; `cookie`: the view's cookie; `page`: who the page says it is showing.
  const call = async (method, route, { as = OWNER, cookie = null, body, page = null, headers = {} } = {}) => {
    const response = await fetch(base() + route, { method, redirect: 'manual',
      headers: { ...(as ? { [ID]: as } : {}), ...(cookie ? { cookie: `lilin_view_as=${cookie}` } : {}), ...(page != null ? { 'x-lilin-view-as': String(page) } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined });
    let data = null;
    const text = await response.text();
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, data, said: response.headers.get('x-lilin-view-as'), setCookie: response.headers.getSetCookie().join('; ') };
  };
  const ok = async (method, route, opts) => { const r = await call(method, route, opts); assert.equal(r.status, 200, `${method} ${route}: ${JSON.stringify(r.data)}`); return r; };
  const startView = async (userId, as = OWNER) => {
    const r = await ok('POST', '/api/view-as/start', { as, body: { userId } });
    return /lilin_view_as=([^;]+)/.exec(r.setCookie)[1];
  };
  // Lookups shared by everyone, no person in them (Books cover art, comics' year/score and kind): cache like TMDB's.
  const SHARED_CACHES = new Set(['book_art', 'book_blurb', 'book_catalogue', 'book_writers', 'manga_facts', 'manga_kind']); // lookups shared by everyone, not hers
  // The hourly drive-usage sample (first one 15 s after start-up) is the server's own reading, not hers; slow CI runners reach it mid-test.
  const SERVER_OWN = new Set(['disk_usage']);
  // Everything in the accounts database, table by table.
  const dump = () => {
    const db = new DatabaseSync(path.join(app, '.lilin.db'), { readOnly: true });
    try {
      const out = {};
      for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
        if (SHARED_CACHES.has(name) || SERVER_OWN.has(name)) continue;
        const rows = db.prepare(`SELECT * FROM "${name}"`).all().map((row) => JSON.stringify(row)).sort();
        if (rows.length) out[name] = rows; // a table some page creates empty on first use (book_blurb) holds nothing of hers
      }
      return out;
    } finally { db.close(); }
  };
  const fileText = (name) => { try { return fsSync.readFileSync(path.join(app, name), 'utf8'); } catch { return null; } };

  try {
    // ---- three people, and some things of ebi's own ----
    const owner = (await ok('GET', '/api/me')).data.me;
    const co = (await ok('GET', '/api/me', { as: CO })).data.me;
    const ebi = (await ok('GET', '/api/me', { as: EBI })).data.me;
    assert.equal(owner.isOwner, true); assert.equal(co.isOwner, true); assert.equal(ebi.isOwner, false);
    await ok('POST', '/api/me', { as: EBI, body: { name: 'ebi', subLang: 'en', audioLang: 'ja', startView: 'library' } });
    await ok('POST', '/api/me/progress', { as: EBI, body: { ref: 'm:shows/nana/s01e03', time: 512, duration: 1400 } });
    await ok('POST', '/api/me/continue/hide', { as: EBI, body: { key: 'tv:42' } });
    await ok('GET', '/api/profiles/me', { as: EBI }); // her profile row exists from her own first look
    const film = (await ok('GET', '/api/library', { as: EBI })).data.server.find((f) => /Dune/.test(f.file));
    assert.ok(film, 'the film is on the server');
    assert.equal((await ok('POST', '/api/library/add', { as: EBI, body: { ids: [film.id] } })).data.added, 1);
    await ok('GET', '/api/status', { as: EBI });

    // ---- who may start one ----
    assert.equal((await call('POST', '/api/view-as/start', { as: EBI, body: { userId: owner.id } })).status, 403, 'a member can’t');
    assert.equal((await call('POST', '/api/view-as/start', { as: null, body: { userId: ebi.id } })).status, 403, 'nor the shared home account');
    assert.equal((await call('POST', '/api/view-as/start', { body: { userId: owner.id } })).status, 400, 'not yourself');
    assert.equal((await call('POST', '/api/view-as/start', { body: { userId: co.id } })).status, 403, 'another owner hasn’t allowed it');
    assert.equal((await call('POST', '/api/view-as/start', { body: { userId: 9999 } })).status, 404);
    assert.equal((await call('POST', '/api/view-as/start', { body: { userId: ebi.id }, headers: { origin: 'https://evil.example' } })).status, 403, 'not from another website');
    assert.equal((await ok('GET', '/api/view-as')).data.viewing, null);

    // ---- the owner looks as ebi ----
    const cookie = await startView(ebi.id);
    const status = (await ok('GET', '/api/status', { cookie })).data;
    assert.equal(status.me.id, ebi.id); assert.equal(status.me.name, 'ebi');
    assert.equal(status.me.settings.subLang, 'en'); assert.equal(status.me.settings.audioLang, 'ja'); assert.equal(status.me.settings.startView, 'library');
    assert.equal(status.admin, false, 'no owner tabs: it’s her Lilin');
    assert.equal(status.viewAs.id, ebi.id); assert.equal(status.viewAs.name, 'ebi');
    assert.ok(status.viewAs.expiresAt - status.viewAs.startedAt === 30 * 60000);
    const progress = (await ok('GET', '/api/me/progress', { cookie, page: ebi.id })).data;
    assert.equal(progress.progress['m:shows/nana/s01e03'].time, 512, 'her resume point');
    assert.ok(progress.hidden['tv:42'], 'what she took out of Continue watching');
    const lib = (await ok('GET', '/api/library', { cookie, page: ebi.id })).data;
    assert.deepEqual(lib.items.map((f) => f.id), [film.id], 'her library, not the owner’s (which is empty)');
    assert.deepEqual((await ok('GET', '/api/library')).data.items, []);
    assert.equal((await ok('GET', '/api/me', { cookie })).said, String(ebi.id), 'answers say whose Lilin they are');
    // without the view's cookie the same owner is simply themselves
    assert.equal((await ok('GET', '/api/me')).data.me.id, owner.id);
    // and the cookie in anyone else's hands is nothing (that request ends nothing of ebi's either)
    assert.equal((await ok('GET', '/api/me', { as: null, cookie })).data.me.id !== ebi.id, true);

    // ---- everything that changes something, fired while viewing ----
    await new Promise((r) => setTimeout(r, 300)); // let any write from the setup above land
    // Model an installed library. The first background claimFiles round can
    // otherwise write its one-time marker halfway through slower test runs.
    // Seed only this fixture and still compare the entire meta table below.
    const fixture = new DatabaseSync(path.join(app, '.lilin.db'));
    try { fixture.exec("INSERT OR IGNORE INTO meta (key, value) VALUES ('migrated', '1')"); }
    finally { fixture.close(); }
    const before = { db: dump(), activity: fileText('.lilin-activity.jsonl'), playing: fileText('.lilin-now-playing.json') };
    const lastSeenBefore = (await ok('GET', '/api/activity')).data.people.find((p) => p.user === EBI)?.at;
    assert.ok(lastSeenBefore, 'she has been seen (by herself)');

    const refused = async (method, route, opts = {}) => {
      const r = await call(method, route, { cookie, page: ebi.id, ...opts });
      assert.equal(r.status, 403, `${method} ${route} → ${r.status} ${JSON.stringify(r.data)}`);
      assert.match(r.data.error, /viewing Lilin as someone else/);
      assert.equal(r.said, String(ebi.id));
    };
    let fired = 0;
    for (const { paths } of mutatingRoutes()) {
      for (const p of paths) {
        if (p === '/api/auth/logout') continue; // ends the view: checked at the end
        await refused('POST', p, { body: { key: 'tv:1', name: 'changed', ref: 'm:shows/nana/s01e03', time: 1, duration: 2, userId: owner.id, ids: ['x'], id: 'x' } });
        fired++;
      }
    }
    assert.ok(fired > 150, `${fired} POST routes`);
    for (const method of ['PUT', 'PATCH', 'DELETE']) for (const p of ['/api/me', '/api/me/progress', '/api/library', '/api/watchlist', '/api/profiles/me']) await refused(method, p, { body: {} });
    for (const p of SIDE_EFFECT_GETS) await refused('GET', p);
    // a searched title is not logged as her search (the search itself needs TMDB; the guard is on the log)
    await call('GET', '/api/search?q=something+she+never+typed', { cookie, page: ebi.id });
    await call('GET', '/api/lines?q=never+said+this', { cookie, page: ebi.id });

    // ---- the reads are answered as her (whatever each has to say on an empty server), never refused ----
    for (const p of READ_SAMPLES) {
      if (p === '/api/events') continue;
      const r = await call('GET', p, { cookie, page: ebi.id });
      assert.ok(![401, 409].includes(r.status) && !/viewing Lilin as someone else/.test(r.data?.error || ''), `GET ${p} → ${r.status} ${JSON.stringify(r.data)}`);
      assert.equal(r.said, String(ebi.id), p);
    }
    assert.equal((await ok('GET', '/api/profiles/me', { cookie, page: ebi.id })).data.person.id, ebi.id);
    assert.equal((await call('GET', '/api/activity', { cookie, page: ebi.id })).status, 403, 'she can’t see Activity, so neither can a view of her');
    { // live updates: a stream as her, closed when the view ends (below)
      const ctl = new AbortController();
      const stream = await fetch(`${base()}/api/events`, { headers: { [ID]: OWNER, cookie: `lilin_view_as=${cookie}` }, signal: ctl.signal });
      assert.equal(stream.status, 200);
      ctl.abort();
    }
    await new Promise((r) => setTimeout(r, 4600)); // a search is written to Activity 4 s after it was made

    // ---- nothing of hers moved ----
    assert.deepEqual(dump(), before.db, 'the accounts database is exactly as it was');
    assert.equal(fileText('.lilin-activity.jsonl'), before.activity, 'no Activity line was written while viewing');
    assert.equal(fileText('.lilin-now-playing.json'), before.playing);
    const people = (await ok('GET', '/api/activity')).data.people;
    assert.equal(people.find((p) => p.user === EBI).at, lastSeenBefore, 'her last seen didn’t move');
    assert.equal(people.find((p) => p.user === EBI).now, undefined, 'and she isn’t "watching now"');
    const users = (await ok('GET', '/api/admin/users')).data.users;
    assert.equal(users.find((u) => u.id === ebi.id).name, 'ebi');

    // ---- Stop: back to the owner's own account, and it's all in Activity under the owner ----
    assert.deepEqual((await ok('POST', '/api/view-as/stop', { cookie, page: ebi.id, body: {} })).data, { ok: true });
    assert.equal((await ok('GET', '/api/me', { cookie })).data.me.id, owner.id, 'the old cookie opens nothing');
    assert.equal((await ok('GET', '/api/status')).data.viewAs, undefined);
    // a page still showing ebi (another tab) is told it's over, and none of its writes land on the owner's account
    for (const [method, p] of [['GET', '/api/me/progress'], ['POST', '/api/me/continue/hide'], ['POST', '/api/me']]) {
      const stale = await call(method, p, { page: ebi.id, body: method === 'POST' ? { key: 'tv:42', name: 'oops' } : undefined });
      assert.equal(stale.status, 409, `${method} ${p}`); assert.equal(stale.said, 'ended');
    }
    assert.equal((await ok('GET', '/api/me')).data.me.name, owner.name);
    const feed = (await ok('GET', '/api/activity')).data.events.filter((e) => e.action === 'viewas');
    assert.deepEqual(feed.map((e) => [e.user, e.detail]).reverse(), [[OWNER, 'started viewing as ebi'], [OWNER, 'stopped viewing as ebi']]);
    assert.equal((await ok('GET', '/api/activity')).data.events.some((e) => e.user === EBI && e.action === 'search'), false);

    // ---- another owner: only once she allows it, and then without her owner rights ----
    await ok('POST', '/api/me', { as: CO, body: { allowViewAs: true } });
    const coCookie = await startView(co.id);
    const asCo = (await ok('GET', '/api/status', { cookie: coCookie })).data;
    assert.equal(asCo.me.id, co.id); assert.equal(asCo.me.isOwner, false); assert.equal(asCo.admin, false); assert.equal(asCo.notes, false); assert.equal(asCo.clips, false);
    for (const p of ['/api/admin/users', '/api/access', '/api/house', '/api/admin/notes', '/api/clips']) assert.equal((await call('GET', p, { cookie: coCookie })).status, 403, p);
    assert.equal((await ok('GET', '/api/ideas', { cookie: coCookie })).data.all, undefined, 'not the owners’ inbox');
    // she switches it off again: the view ends on its next request
    await ok('POST', '/api/me', { as: CO, body: { allowViewAs: false } });
    assert.equal((await ok('GET', '/api/me', { cookie: coCookie })).data.me.id, owner.id);
    assert.equal((await call('POST', '/api/view-as/start', { body: { userId: co.id } })).status, 403);

    // ---- signing out ends a view ----
    const last = await startView(ebi.id);
    assert.equal((await call('POST', '/api/auth/logout', { cookie: last, body: {} })).status, 200);
    assert.equal((await ok('GET', '/api/me', { cookie: last })).data.me.id, owner.id);
    assert.equal((await ok('GET', '/api/view-as', { cookie: last })).data.viewing, null);
  } finally {
    killTree(child);
    await exited;
    await fs.rm(app, { recursive: true, force: true }).catch(() => {});
  }
});
