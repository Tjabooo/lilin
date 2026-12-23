import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutPaths } from '../src/plain-error.js';
import { friendlyError } from '../src/travel.js';

test('messages for the browser keep a file’s name and lose where it lies', () => {
  const cases = [
    ['Error opening input file /srv/media/Films/Some Film (2020)/Some Film.mkv.', 'Error opening input file Some Film.mkv.'],
    ['/home/someone/clips/a b/c.mp4: Permission denied', 'c.mp4: Permission denied'],
    ["EACCES: permission denied, open '/mnt/disk 1/x/y.srt'", "EACCES: permission denied, open 'y.srt'"],
    ["ENOSPC: rename '/srv/a/b.tmp' -> '/srv/a/b.mp4'", "ENOSPC: rename 'b.tmp' -> 'b.mp4'"],
    ['Could not write C:\\Users\\Someone\\Videos\\a film.mp4', 'Could not write a film.mp4'],
    ['Could not read \\\\nas\\share\\films\\a.mkv', 'Could not read a.mkv'],
  ];
  for (const [given, wanted] of cases) assert.equal(withoutPaths(given), wanted);
});

test('messages without a path stay as they are', () => {
  for (const s of ['The server’s disk is full. Try again later.', 'Pick 1/2 or 3/4', 'See https://example.com/home/page', 'Add TMDB_TOKEN to .env and restart.', 'no / here', '', null, undefined]) assert.equal(withoutPaths(s), s);
});

test('a phone copy that failed doesn’t say where the server keeps things', () => {
  assert.equal(friendlyError(new Error('[out#0] Error opening output /srv/scratch/travel/ab12.mp4: Permission denied')), '[out#0] Error opening output ab12.mp4: Permission denied');
});
