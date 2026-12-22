import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const loader = source.slice(source.indexOf('function currentPeople('), source.indexOf('// ---------- the desktop app'));
const users = [
  { id: 1, email: 'owner@example.test', isOwner: true },
  { id: 2, email: null },
  { id: 3, email: 'member@example.test' },
  { id: 4, email: 'local@example.test' },
  { id: 5, email: 'former@example.test' },
];
function fixture(access) {
  const state = {};
  const api = async (path) => {
    if (path === '/api/admin/users') return { users };
    assert.equal(path, '/api/access');
    if (access instanceof Error) throw access;
    return access;
  };
  const load = vm.runInNewContext(loader + '\nloadPeople', { state, api });
  return async () => { await load(); return state.people.map((u) => u.id); };
}

test('People follows removal and readmission while keeping owners, Home, pending passwords and local logins', async () => {
  const access = { configured: true, members: ['MEMBER@example.test'], passwords: ['local@example.test'] };
  const load = fixture(access);
  assert.deepEqual(await load(), [1, 2, 3, 4]);
  access.members.push('former@example.test');
  assert.deepEqual(await load(), [1, 2, 3, 4, 5]);
  access.members = [];
  access.passwords = null;
  assert.deepEqual(await load(), [1, 2]);
  assert.equal(users.length, 5);
});

test('People keeps accounts visible when membership cannot be checked', async () => {
  for (const access of [{ configured: false, members: [] }, { configured: true, members: null, error: 'offline' }, new Error('offline')]) {
    assert.deepEqual(await fixture(access)(), [1, 2, 3, 4, 5]);
  }
});
