import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { accessUsers, unseatEmail, unseatUsers, seatsToFree } from '../src/cf-seats.js';

// A stand-in for Cloudflare's Access API: /access/users (paged, optional ?email=) and PATCH /access/seats.
async function fakeCloudflare(users) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: body ? JSON.parse(body) : null, auth: req.headers.authorization });
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && url.pathname === '/accounts/acc/access/users') {
        const email = url.searchParams.get('email');
        const rows = users.filter((u) => !email || u.email.includes(email)); // Cloudflare's filter isn't an exact match
        const per = Number(url.searchParams.get('per_page')); const page = Number(url.searchParams.get('page'));
        return res.end(JSON.stringify({ success: true, result: rows.slice((page - 1) * per, page * per), result_info: { total_count: rows.length } }));
      }
      if (req.method === 'PATCH' && url.pathname === '/accounts/acc/access/seats') {
        for (const s of JSON.parse(body)) Object.assign(users.find((u) => u.seat_uid === s.seat_uid), { access_seat: s.access_seat, gateway_seat: s.gateway_seat });
        return res.end(JSON.stringify({ success: true, result: [] }));
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ success: false, errors: [{ message: 'no route' }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { CF_API_BASE: `http://127.0.0.1:${server.address().port}`, CF_API_TOKEN: 'tok', CF_ACCOUNT_ID: 'acc' });
  return { calls, close: () => server.close() };
}
const user = (email, seated = true, extra = {}) => ({ email, seat_uid: `seat-${email}`, access_seat: seated, gateway_seat: false, ...extra });

test('unseatEmail frees only that exact address, without revoking anything', async () => {
  const users = [user('old@x.test'), user('old@x.test.other'), user('someone@x.test')];
  const cf = await fakeCloudflare(users);
  try {
    assert.equal(await unseatEmail(' Old@X.test '), 1);
    assert.deepEqual(users.map((u) => u.access_seat), [false, true, true]);
    const patch = cf.calls.filter((c) => c.method === 'PATCH');
    assert.deepEqual(patch.map((c) => c.body), [[{ seat_uid: 'seat-old@x.test', access_seat: false, gateway_seat: false }]]);
    assert.ok(cf.calls.every((c) => c.auth === 'Bearer tok' && !/revoke/.test(c.path)));
    assert.equal(await unseatEmail('old@x.test'), 0, 'no seat left: no PATCH');
    assert.equal(cf.calls.filter((c) => c.method === 'PATCH').length, 1);
    assert.equal(await unseatEmail('nobody@x.test'), 0);
    assert.equal(await unseatEmail('not-an-email'), 0);
  } finally { cf.close(); }
});

test('accessUsers pages through every user', async () => {
  const users = Array.from({ length: 230 }, (_, i) => user(`u${i}@x.test`));
  const cf = await fakeCloudflare(users);
  try {
    assert.equal((await accessUsers()).length, 230);
    assert.deepEqual(cf.calls.map((c) => c.query.page), ['1', '2', '3']);
    assert.equal(await unseatUsers([]), 0);
  } finally { cf.close(); }
});

test('Cloudflare errors are reported, not swallowed', async () => {
  const cf = await fakeCloudflare([]);
  process.env.CF_ACCOUNT_ID = 'other';
  try {
    await assert.rejects(accessUsers(), /Cloudflare refused: no route/);
  } finally { cf.close(); process.env.CF_ACCOUNT_ID = 'acc'; }
});

test('seatsToFree: no Lilin account (after a day) or idle for 15 days; owners and fresh sign-ins keep theirs', () => {
  const now = Date.parse('2026-12-05T05:00:00Z');
  const ago = (days) => new Date(now - days * 86400000).toISOString();
  const users = [
    user('active@x.test', true, { last_successful_login: ago(2) }),
    user('idle@x.test', true, { last_successful_login: ago(15.5) }),
    user('gone@x.test', true, { last_successful_login: ago(3) }),
    user('brandnew@x.test', true, { last_successful_login: ago(0.1) }),
    user('never@x.test', true),
    user('owner@x.test', true, { last_successful_login: ago(40) }),
    user('unseated@x.test', false, { last_successful_login: ago(90) }),
    { email: 'noseat@x.test', access_seat: true }, // no seat_uid: can't be freed
  ];
  const known = new Set(['active@x.test', 'idle@x.test', 'owner@x.test', 'never@x.test']);
  const picked = seatsToFree(users, { known, keep: ['OWNER@x.test'], now });
  assert.deepEqual(picked.map((p) => [p.email, p.reason]), [['idle@x.test', 'idle'], ['gone@x.test', 'no-account']]);
  assert.equal(Math.round(picked[0].days), 16);
  // an address without an account that never signed in at all goes too
  assert.deepEqual(seatsToFree([user('ghost@x.test')], { now }).map((p) => [p.reason, p.days]), [['no-account', null]]);
});
