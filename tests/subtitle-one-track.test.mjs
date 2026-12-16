// "Double subtitles": the web player keeps exactly one subtitle track on (the chosen language, or the forced track
// while subtitles are off), also in the browser's own player (iOS fullscreen, picture in picture).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const between = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

function player({ native = false } = {}) {
  const elements = []; // <track> elements, oldest first
  const inFile = [];   // tracks from inside the file (mp4 mov_text on Safari)
  const track = (language, extra = {}) => ({ kind: 'subtitles', language, mode: 'disabled', activeCues: [], ...extra });
  const context = vm.createContext({
    ccActive: null, ccForced: null, nativeSubs: native, party: null, subTrack: null, drawn: 0,
    offsetCues() {}, renderCues() { context.drawn++; },
    video: {
      get textTracks() { return [...inFile, ...elements.map((el) => el.track)]; },
      querySelectorAll: () => elements,
    },
  });
  vm.runInContext(between('const ownTracks = ()', '// Signs (on-screen text the server marked'), context);
  return {
    context, inFile,
    add(language) { const el = { track: track(language) }; elements.push(el); return el.track; },
    addInFile(language) { const t = track(language); inFile.push(t); return t; },
    apply(state) { Object.assign(context, state); vm.runInContext('applySubModes()', context); },
    modes: () => elements.map((el) => `${el.track.language}:${el.track.mode}`),
  };
}

test('two copies of the chosen language never draw together: the newest is on, the other off', () => {
  for (const native of [false, true]) {
    const p = player({ native });
    p.add('en'); p.add('sv'); const newest = p.add('en');
    p.apply({ ccActive: 'en' });
    const on = native ? 'showing' : 'hidden';
    assert.deepEqual(p.modes(), ['en:disabled', 'sv:disabled', `en:${on}`]);
    assert.equal(vm.runInContext('subTrack', p.context), native ? null : newest);
  }
});

test('the forced track shows only while subtitles are off, never beside a language', () => {
  const p = player();
  p.add('en-x-forced'); p.add('en');
  p.apply({ ccActive: 'en', ccForced: 'en-x-forced' });
  assert.deepEqual(p.modes(), ['en-x-forced:disabled', 'en:hidden']);
  p.apply({ ccActive: null, ccForced: 'en-x-forced' });
  assert.deepEqual(p.modes(), ['en-x-forced:hidden', 'en:disabled']);
});

test('subtitle tracks from inside the file stay off next to Lilin’s own, in the browser’s player too', () => {
  const p = player({ native: true });
  const inside = p.addInFile('en');
  inside.mode = 'showing'; // iOS turned it on by itself
  p.add('en');
  p.apply({ ccActive: 'en' });
  assert.equal(inside.mode, 'disabled');
  assert.deepEqual(p.modes(), ['en:showing']);
});
