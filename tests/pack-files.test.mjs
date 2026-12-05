// Which files of a season pack a season Download keeps (season.js packPlan / packFileEpisodes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { episodesIn } from '../src/season.js';
import { packTitle } from '../src/recommend.js';

test('spelled-out episode numbers are single episodes, not season packs', () => {
  assert.deepEqual(episodesIn('Man Vs Wild S01EP03 1080p DSCP WEB-DL Multi Audio AAC2.0 x264-TBMovies.mkv', 1), [3]);
  assert.deepEqual(episodesIn('The Simpsons S38 Episode 02 HDTV X 264 NO GROUP', 38), [2]);
  assert.deepEqual(episodesIn('Show S01 Ep 05 720p', 1), [5]);
  assert.equal(packTitle('The Simpsons S38 Episode 02 HDTV X 264 NO GROUP', 38), null);
  assert.equal(packTitle('Show Season 2 Episode 5 1080p', 2), null);
  assert.equal(packTitle('Man Vs Wild S01EP03 1080p', 1), null);
  assert.equal(packTitle('Man Vs Wild S01 1080p DSCP WEB-DL', 1)?.trim(), 'Man Vs Wild');
  assert.equal(packTitle('Show S01 Episodes 1-10 720p', 1)?.trim(), 'Show');
});
