// Downloads qBittorrent stopped on a file error are checked and started again by Lilin (errored-downloads.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ErroredDownloads, RETRY_GAP, RETRY_MAX, RETRY_WINDOW } from '../src/errored-downloads.js';

const t = (hash, state) => ({ hash, state, name: `download ${hash}` });
const hashes = (list) => list.map((x) => [x.torrent.hash, x.attempt]);

test('a download in the error state is retried at once, then a little apart, a few times, and then left alone', () => {
  const e = new ErroredDownloads();
  const list = [t('AA', 'error'), t('bb', 'downloading'), t('cc', 'missingFiles'), t('dd', 'stalledDL')];
  assert.deepEqual(hashes(e.see(list, 0)), [['AA', 1]], 'only the errored one; deleted files are never fetched again unasked');
  assert.deepEqual(hashes(e.see(list, RETRY_GAP - 1)), [], 'still in error right after the try: wait');
  assert.deepEqual(hashes(e.see(list, RETRY_GAP)), [['AA', 2]]);
  assert.deepEqual(hashes(e.see(list, 2 * RETRY_GAP)), [['AA', 3]]);
  assert.equal(RETRY_MAX, 3);
  assert.deepEqual(hashes(e.see(list, 10 * RETRY_GAP)), [], 'three tries did not help (a full disk?): left as it is');
  assert.deepEqual(hashes(e.see(list, RETRY_WINDOW + 2 * RETRY_GAP + 1)), [['AA', 1]], 'hours later it gets another go');
});

test('one that recovered and fails again later counts its earlier tries; one being deleted is skipped', () => {
  const e = new ErroredDownloads();
  assert.deepEqual(hashes(e.see([t('aa', 'error')], 0)), [['aa', 1]]);
  assert.deepEqual(hashes(e.see([t('aa', 'downloading')], 60_000)), []);
  assert.deepEqual(hashes(e.see([t('aa', 'error')], 20 * 60_000)), [['aa', 2]]);
  assert.deepEqual(hashes(e.see([t('zz', 'error')], 0, (h) => h === 'zz')), []);
});
