// The TV player getting itself out of trouble (Leon 2026-12-21, Fire TV: a Play now stream of True Detective stalled
// at 1:36, reopened at 0:00, played to 1:36 again and stuck, round and round, while the download had finished).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gatewayAllows } from '../src/tv-gateway.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const rs = read('tv/rust/src/screens/player.rs');
const fn = (name) => {
  const at = rs.indexOf(`fn ${name}(`);
  assert.ok(at > 0, name);
  return rs.slice(at, rs.indexOf('\n    fn ', at + 10));
};

test('a reopen keeps the spot it was opening at, not the new stream’s 0:00', () => {
  // The new stream says 0 until its seek: while opening, the clock, the time on screen and a reopen keep open_at.
  assert.match(fn('open_stream'), /self\.opening = true;/);
  assert.match(fn('go'), /self\.opening = false;/);
  assert.match(fn('now_time'), /if self\.opening \{\s*return self\.time;/);
  assert.match(fn('playing_at'), /if self\.opening \|\| self\.reopening \{\s*return self\.open_at;/);
  assert.match(rs, /if self\.seek_target\.is_none\(\) && !self\.opening \{\s*self\.time = value \/ 1000\.0;/);
  // The spot is read before the reopen flags are set (else it would read open_at from the last time).
  const reopen = fn('reopen');
  assert.ok(reopen.indexOf('let at = self.playing_at();') < reopen.indexOf('self.reopening = true;'));
  const adaptive = fn('go_adaptive');
  assert.ok(adaptive.indexOf('let at = self.playing_at();') < adaptive.indexOf('self.reopening = true;'));
  // Retries only start over once it plays well past where it opened (the seek used to reset them every time).
  assert.match(rs, /!self\.opening && value \/ 1000\.0 > self\.open_at \+ 10\.0/);
  assert.doesNotMatch(rs, /if value > 1000\.0 \{\s*self\.retries = 0;/);
});

test('a reopen asks for a fresh link; Play now asks how the download is first', () => {
  assert.match(fn('reopen'), /self\.fresh_link\(cx\);/);
  assert.doesNotMatch(fn('reopen'), /REOPEN_T/);
  const fresh = fn('fresh_link');
  assert.match(fresh, /\/api\/part\/status\?id=\{\}/);
  assert.match(fresh, /\/api\/play-link\?kind=lib&id=\{\}&variant=\{\}&quality=abr/);
  // Finished (or gone from the server): over to the library file; else a new signed Play now link.
  assert.match(rs, /PART_CHECK => \{[\s\S]*?self\.find_finished\(cx, &lib_id, true\);[\s\S]*?res\.status == 404[\s\S]*?self\.part_fresh\(cx\);/);
  assert.match(fn('part_fresh'), /\/api\/part\/open\?id=\{\}/);
  assert.match(fn('hand_over'), /self\.swap\(cx, &item, at\);/);
});

test('Play now hands over to the finished file by itself while it plays', () => {
  assert.match(rs, /cx\.get\(&alloc::format!\("\/api\/part\/status\?id=\{\}", crate::util::enc\(s\(&self\.f, "id"\)\)\), self\.sid, PART_POLL\)/);
  assert.match(rs, /PART_POLL => \{[\s\S]*?crate::util::b\(&res\.json, "done"\) && !lib_id\.is_empty\(\) && self\.playing && !near_end/);
  // Both ways the app reaches Lilin let it ask (the TV gateway for apps outside the home).
  assert.ok(gatewayAllows('/api/part/status'));
  assert.ok(gatewayAllows('/api/part/open'));
});

test('the error card says what went wrong in words, and OK tries again', () => {
  const words = rs.slice(rs.indexOf('fn fail_words('), rs.indexOf('fn play_glyph('));
  for (const w of ['ERROR_CODE_', 'PLAYER_ERROR', 'HTTP_STATUS 404', 'DECOD', 'NETWORK']) assert.ok(words.includes(w), w);
  assert.match(rs, /if self\.failed && self\.menu\.is_none\(\) \{\s*match k\.code \{\s*key::ENTER \| key::PLAYPAUSE \| key::PLAY => self\.retry\(cx\),/);
  // One card for the player, Live TV and Watch Together, and OK does something on each.
  assert.match(read('tv/rust/src/screens/controls.rs'), /pub fn stopped\([\s\S]*?t!\("OK: try again   ·   Back: leave"\)/);
  for (const f of ['player', 'live', 'together']) assert.match(read(`tv/rust/src/screens/${f}.rs`), /controls::stopped\(cx, /, f);
  for (const f of ['live', 'together']) assert.match(read(`tv/rust/src/screens/${f}.rs`), /key::ENTER \| key::PLAYPAUSE \| key::PLAY if self\.failed => \{/, f);
});

test('no connection is said at once, and Samsung’s screensaver stays off only while a video plays', () => {
  assert.match(fn('lost'), /Can’t reach Lilin/);
  assert.match(rs, /FRESH_LINK => \{[\s\S]*?res\.status == 0 \{\s*self\.lost\(cx\);/);
  const host = read('public/tv-rs/host.js');
  assert.match(host, /av\.play\(\); saver\(false\);/);
  assert.match(host, /av\.pause\(\); saver\(true\);/);
  assert.match(host, /av_close: function \(\) \{\s*saver\(true\);/);
});

test('what somebody finished on a TV is kept per person', () => {
  assert.match(read('tv/rust/src/lib.rs'), /"lilin:tv-watched:\{\}", util::id\(&cx\.state\.me, "id"\)/);
  assert.match(read('tv/rust/src/screens/pair.rs'), /cx\.forget_person\(\);\s*cx\.state\.me =/);
});

test('the remote’s Menu key goes to the player’s buttons on Android TV and Fire TV', () => {
  const main = read('tv/android/app/src/main/java/app/lilin/tv/MainActivity.java');
  assert.match(main, /case KeyEvent\.KEYCODE_MENU: js = JS_MENU; break;/);
  assert.match(main, /JS_MENU = 10135/);
  assert.match(read('tv/rust/src/lib.rs'), /pub const MENU: i32 = 10135;/);
  assert.match(rs, /key::DOWN \| key::MENU => self\.to_buttons\(cx\),/);
  // Stop (the app's Home) leaves with the resume point even with the menu open.
  assert.match(rs, /key::STOP => \{\s*self\.menu = None;\s*self\.leave_player\(cx\);/);
});

// 12-14 and 12-15: a Fire TV and a Samsung asked for a download that had gone 102 and 30 times.
test('a removed download is given up on after one look, with a way on', () => {
  const arm = (name, next) => rs.slice(rs.indexOf(`            ${name} => {`), rs.indexOf(`            ${next} => {`));
  // The status poll says it's gone while the picture waits: out of the wait at once (it used to be ignored).
  assert.match(arm('PART_POLL', 'ADAPT_LINK'), /res\.status == 404 && self\.buffering_since > 0\.0[\s\S]*?if !self\.reopen\(cx\) \{\s*self\.fail/);
  // The switch to the adaptive stream asks first too, instead of opening the same gone download once more.
  assert.match(fn('go_adaptive'), /if part \{[\s\S]*?self\.fresh_link\(cx\);[\s\S]*?\} else \{/);
  assert.doesNotMatch(fn('go_adaptive'), /REOPEN_T/);
  // Gone and not in the library: the player stops (failed: no more reopening) and says so.
  assert.match(arm('PART_FRESH', 'PART_POLL'), /403 \| 404 \| 410\) \{[\s\S]*?self\.fail\(cx, ""\);[\s\S]*?was removed from the server[\s\S]*?return;/);
  assert.match(fn('watch_stall'), /\|\| self\.failed \{\s*return;/);
  // The Android player itself: a 404 isn't retried like a dropped connection.
  const java = read('tv/android/app/src/main/java/app/lilin/tv/VideoPlayer.java');
  assert.match(java, /info\.errorCount > GONE_RETRIES && isGone\(info\.exception\) \? C\.TIME_UNSET/);
});

// Until 2026-12-22 `opened` began at 0, the moment the app started: 25 s into the app, every library video whose link took
// longer than the first tick (half a second) counted as a slow start, went to the adaptive stream and was then opened
// from the beginning again by the link itself.
test('a slow start is counted from the video’s own link, and a late link doesn’t start it over', () => {
  assert.match(rs, /\n\s+opened: host::time\(\),/);
  assert.match(fn('watch_stall'), /let slow_start = !self\.framed && !self\.stream\.is_empty\(\) && t - self\.opened > 25000\.0;/);
  assert.match(rs, /\n            LINK => \{[^\n]*\n[^\n]*\n\s+if self\.adaptive \|\| self\.reopening \|\| !self\.stream\.is_empty\(\) \{\s*return;/);
});

test('the Android player never buffers more than the TV has memory for', () => {
  // ExoPlayer's own 144 MB target ran a Fire TV Stick out of memory about 100 s in (the picture stopped at 1:36).
  const java = read('tv/android/app/src/main/java/app/lilin/tv/VideoPlayer.java');
  assert.match(java, /\.setTargetBufferBytes\(bufferBytes\(\)\)/);
  const f = java.slice(java.indexOf('private int bufferBytes()'), java.indexOf('void prepare()'));
  assert.match(f, /rt\.maxMemory\(\)/);
  assert.match(f, /isLowRamDevice\(\)/);
  assert.match(f, /free \/ 2/);
});
