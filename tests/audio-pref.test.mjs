import test from 'node:test';
import assert from 'node:assert/strict';
import { preferredAudio, audioCode, trackDetails } from '../src/audio-pref.js';

const t = (index, language, def = false) => ({ index, language, default: def });

test('audio codes', () => {
  assert.equal(audioCode('eng'), 'en');
  assert.equal(audioCode('RUS'), 'ru');
  assert.equal(audioCode('en-US'), 'en');
  assert.equal(audioCode('und'), '');
  assert.equal(audioCode(null), '');
});

test('a Russian voice-over first on an English film starts on English', () => {
  const tracks = [t(1, 'rus'), t(2, 'ukr'), t(3, 'eng')];
  assert.equal(preferredAudio(tracks, { original: 'en' })?.index, 3);
  // TMDB unknown: a Russian/Ukrainian voice-over still gives way to English
  assert.equal(preferredAudio(tracks, {})?.index, 3);
});

test('an Italian dub first on an English film starts on English (ffprobe streams too)', () => {
  const streams = [{ index: 1, tags: { language: 'ita' }, disposition: { default: 1 } }, { index: 3, tags: { language: 'eng' }, disposition: { default: 0 } }];
  assert.equal(preferredAudio(streams, { original: 'en' })?.index, 3);
  // unknown original: Italian is not a voice-over language, so the file's default stays
  assert.equal(preferredAudio(streams, {}), null);
});

test('the default track is right: nothing to change', () => {
  assert.equal(preferredAudio([t(1, 'eng'), t(2, 'rus')], { original: 'en' }), null);
  assert.equal(preferredAudio([t(1, 'eng')], { original: 'ru' }), null);
  // a Russian film keeps its Russian
  assert.equal(preferredAudio([t(1, 'rus'), t(2, 'eng')], { original: 'ru' }), null);
});

test('their Audio language and an anime they asked dubbed come first', () => {
  const anime = [t(1, 'jpn', true), t(2, 'eng')];
  assert.equal(preferredAudio(anime, { original: 'ja' }), null);
  assert.equal(preferredAudio(anime, { original: 'ja', dub: true })?.index, 2);
  assert.equal(preferredAudio([t(1, 'eng'), t(2, 'swe')], { original: 'en', setting: 'sv' })?.index, 2);
  // a setting the file doesn't have falls through to the original language
  assert.equal(preferredAudio([t(1, 'rus'), t(2, 'eng')], { original: 'en', setting: 'sv' })?.index, 2);
});

test('the TV app hears what tells two tracks in one language apart, in the file\'s own order', () => {
  // probeAudio puts the default track first; a TV lists them as they lie in the file
  const probed = [
    { index: 2, audioIndex: 1, language: 'eng', channels: 6, title: '' },
    { index: 1, audioIndex: 0, language: 'eng', channels: 2, title: 'Stereo' },
    { index: 3, audioIndex: 2, language: 'eng', channels: 2, title: 'Audio Commentary' },
    { index: 4, audioIndex: 3, language: null, channels: null, title: 'SoundHandler' },
  ];
  assert.deepEqual(trackDetails(probed), [
    { language: 'en', channels: 2, title: '' },
    { language: 'en', channels: 6, title: '' },
    { language: 'en', channels: 2, title: 'Audio Commentary' },
    { language: '', channels: 0, title: '' },
  ]);
  assert.deepEqual(trackDetails(null), []);
});
