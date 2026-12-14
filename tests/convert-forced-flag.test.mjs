import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { plannedSidecars, settleFlaggedForced, FULL_TRACK_LINES } from '../src/convert.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-forced-'));
const file = path.join(dir, 'Show.S01E01.mkv');
const stem = path.join(dir, 'Show.S01E01');
const track = (index, title, { forced = 0, sdh = 0, lang = 'eng' } = {}) => ({
  index, codec_type: 'subtitle', codec_name: 'subrip',
  tags: { language: lang, title }, disposition: { forced, hearing_impaired: sdh },
});
// Netflix's Korean show: full English flagged forced, SDH, a real forced track, Korean forced.
const netflix = [track(2, 'English', { forced: 1 }), track(3, 'English (SDH)'), track(4, 'English (forced)', { forced: 1 }),
  track(5, 'Korean (forced)', { forced: 1, lang: 'kor' })];

test('a full track flagged forced takes the plain name, SDH gets .sdh', () => {
  const plan = plannedSidecars(file, netflix);
  assert.deepEqual(plan.map((s) => [s.index, path.basename(s.target)]),
    [[2, 'Show.S01E01.en.srt'], [3, 'Show.S01E01.en.sdh.srt']]);
  const settled = settleFlaggedForced(plan, () => FULL_TRACK_LINES + 200);
  assert.equal(settled.some((s) => s.dropped), false);
});

test('a short flagged track is dropped and SDH takes the plain name', () => {
  const plan = settleFlaggedForced(plannedSidecars(file, netflix), (tmp) => (tmp.includes('.en.lilin') && !tmp.includes('sdh') ? 12 : 600));
  const kept = plan.filter((s) => !s.dropped);
  assert.deepEqual(kept.map((s) => [s.index, path.basename(s.target)]), [[3, 'Show.S01E01.en.srt']]);
});

test('a short flagged track under a numbered name hands nothing on', () => {
  const plan = plannedSidecars(file, [track(2, 'English'), track(3, 'English (SDH)'), track(4, '', { forced: 1 })]);
  assert.deepEqual(plan.map((s) => [s.index, path.basename(s.target)]),
    [[2, 'Show.S01E01.en.srt'], [4, 'Show.S01E01.en.2.srt'], [3, 'Show.S01E01.en.sdh.srt']]);
  settleFlaggedForced(plan, (tmp) => (tmp === plan.find((s) => s.maybeFull).tmp ? 10 : 500));
  assert.equal(plan.find((s) => s.index === 3).target, `${stem}.en.sdh.srt`);
  assert.equal(plan.find((s) => s.index === 4).dropped, true);
});

test('tracks named forced or signs are still skipped', () => {
  const plan = plannedSidecars(file, [track(2, 'Signs & Songs'), track(3, 'English (forced)', { forced: 1 })]);
  assert.equal(plan.length, 0);
});
