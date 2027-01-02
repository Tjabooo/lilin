import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as accounts from '../src/accounts.js';

test('no "ask to invite" passes on to everyone who joins through that person', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-invite-tree-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@x.test', 'root@x.test'] });
  const asks = (email) => accounts.accountFor(email).canAskInvite;
  const root = accounts.accountFor('root@x.test');
  accounts.database().prepare('UPDATE users SET no_invite_asks = 1 WHERE id = ?').run(root.id);
  assert.equal(asks('root@x.test'), true, 'owners always can');
  accounts.rememberInviteMaker('aaaaaaaa', root.id);
  accounts.joinedWith({ id: 'aaaaaaaa', by: null }, 'child@x.test');
  accounts.joinedWith({ id: 'bbbbbbbb', by: accounts.accountFor('child@x.test').id }, 'grandchild@x.test');
  accounts.rememberInviteMaker('cccccccc', accounts.accountFor('owner@x.test').id);
  accounts.joinedWith({ id: 'cccccccc', by: null }, 'friend@x.test');
  accounts.joinedWith({ id: 'dddddddd', by: null }, 'unknown@x.test');
  assert.deepEqual(['child', 'grandchild', 'friend', 'unknown'].map((n) => asks(`${n}@x.test`)), [false, false, true, true]);
});
