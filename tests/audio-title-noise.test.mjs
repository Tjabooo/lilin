import test from 'node:test';
import assert from 'node:assert/strict';
import { audioChoices } from '../public/player-audio.js';
import { streamTitle } from '../src/convert.js';

test('release track titles keep only what the label lacks', () => {
  const tracks = [
    { index: 1, audioIndex: 0, language: 'eng', title: 'Stereo', channels: 2, codec: 'aac', default: true },
    { index: 2, audioIndex: 1, language: 'eng', title: 'English (5.1) (DTS)', channels: 6, codec: 'eac3' },
    { index: 3, audioIndex: 2, language: 'eng', title: 'English (5.1) (Dolby Digital)', channels: 6, codec: 'ac3' },
    { index: 4, audioIndex: 3, language: 'eng', title: 'Audio Commentary', channels: 2, codec: 'ac3' },
  ];
  assert.deepEqual(audioChoices(tracks).map((t) => t.label),
    ['English · Stereo', 'English · 5.1 · EAC3', 'English · 5.1 · AC3', 'English · Audio Commentary · Stereo']);
});

test('MP4 track names come from the name tag, not the generic handler', () => {
  assert.equal(streamTitle({ tags: { handler_name: 'SoundHandler', name: 'Audio Commentary' } }), 'Audio Commentary');
  assert.equal(streamTitle({ tags: { handler_name: 'SoundHandler' } }), null);
  assert.equal(streamTitle({ tags: { title: 'Director commentary' } }), 'Director commentary');
  assert.equal(streamTitle({ tags: { handler_name: 'Japanese dub' } }), 'Japanese dub');
});
