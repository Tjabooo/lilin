// The server checks a downloaded subtitle's timing in the background and can move every line by many seconds (or
// swap the file for an upload that fits). The TV app used to keep the copy it loaded before that for the whole film.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('the TV app loads the subtitles again once the server has retimed or replaced them', async () => {
  const rs = await fs.readFile(new URL('../tv/rust/src/screens/player.rs', import.meta.url), 'utf8');
  // Asked for the video it plays (not only Play now), while the timing check runs.
  assert.match(rs, /"\/api\/subs\/sync\?kind=\{\}&id=\{\}&lang=\{\}", self\.media_kind\(\)/);
  assert.doesNotMatch(rs, /subs\/sync\?kind=part/);
  assert.match(rs, /let checking = res\.ok\(\) && \(state == "queued" \|\| state == "syncing"\)/);
  assert.match(rs, /let changed = res\.ok\(\) && !stamp\.is_empty\(\) && !self\.sub_stamp\.is_empty\(\) && stamp != self\.sub_stamp/);
  assert.match(rs, /self\.sub_watch = growing \|\| checking;/);
  // The copy from before the fix gives way even when the new file has fewer lines (another upload).
  assert.match(rs, /cues\.len\(\) >= self\.cues\.len\(\) \|\| \(t & SUB_NEW != 0 && !cues\.is_empty\(\)\)/);
});
