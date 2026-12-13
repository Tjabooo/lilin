import test from 'node:test';
import assert from 'node:assert/strict';
import { litBox, mergeBox, zoomTransform, nextZoom, validZoom, ZOOM_MAX, zoomFor, rememberZoom } from '../public/player-zoom.js';

// A w × h RGBA frame, black except rows y0..y1 (lit grey).
function frame(w, h, y0, y1, x0 = 0, x1 = w - 1, v = 60) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) d.set([v, v, v, 255], (y * w + x) * 4);
  return d;
}

test('litBox finds baked-in letterbox bars and ignores black frames', () => {
  assert.deepEqual(litBox(frame(64, 144, 25, 118), 64, 144), { x0: 0, y0: 25 / 144, x1: 1, y1: 119 / 144 });
  assert.equal(litBox(new Uint8ClampedArray(64 * 144 * 4), 64, 144), null);
  const d = frame(64, 144, 0, 143, 8, 55);
  assert.deepEqual(litBox(d, 64, 144), { x0: 8 / 64, y0: 0, x1: 56 / 64, y1: 1 });
});

test('mergeBox keeps the widest picture and distrusts slivers', () => {
  const a = { x0: 0, y0: 0.2, x1: 1, y1: 0.8 };
  assert.equal(mergeBox(null, a), a);
  assert.deepEqual(mergeBox(a, { x0: 0, y0: 0.18, x1: 1, y1: 0.7 }), { x0: 0, y0: 0.18, x1: 1, y1: 0.8 });
  assert.equal(mergeBox(a, { x0: 0.4, y0: 0.45, x1: 0.6, y1: 0.55 }), a); // a title on black
});

test('zoomTransform: a 2.74:1 film baked into 1920×1080 on a 16:9 screen', () => {
  const stage = { w: 1920, h: 1080 };
  const box = { x0: 0, y0: 190 / 1080, x1: 1, y1: 890 / 1080 };
  assert.deepEqual(zoomTransform('fit', 1920, 1080, stage, box), { scale: 1, x: 0, y: 0 });
  const fill = zoomTransform('fill', 1920, 1080, stage, box);
  assert.ok(Math.abs(fill.scale - 1080 / 700) < 0.001);
  assert.equal(fill.y, 0); // centred bars: nothing to shift
  const zoom = zoomTransform('zoom', 1920, 1080, stage, box);
  assert.ok(zoom.scale > 1 && zoom.scale < fill.scale);
  // The same film without bars in the file (3840×1396) fills the same way.
  assert.ok(Math.abs(zoomTransform('fill', 3840, 1396, stage).scale - fill.scale) < 0.01);
  // A 16:9 show on a 16:9 screen never zooms; nothing grows past the cap.
  assert.deepEqual(zoomTransform('fill', 1920, 1080, stage), { scale: 1, x: 0, y: 0 });
  assert.equal(zoomTransform('fill', 1920, 1080, stage, { x0: 0, y0: 0.45, x1: 1, y1: 0.75 }).scale, ZOOM_MAX);
  // Off-centre bars: the picture is moved to the middle.
  assert.ok(zoomTransform('fill', 1920, 1080, stage, { x0: 0, y0: 0.1, x1: 1, y1: 0.6 }).y > 0);
});

test('modes cycle fit → zoom → fill and unknown values fall back to fit', () => {
  assert.equal(nextZoom('fit'), 'zoom');
  assert.equal(nextZoom('fill'), 'fit');
  assert.equal(validZoom('huge'), 'fit');
});

test('picture size is remembered per title, never carried into the next one', () => {
  const map = rememberZoom({}, 'film:clayface', 'zoom');
  assert.equal(zoomFor(map, 'film:clayface'), 'zoom');
  assert.equal(zoomFor(map, 'show:initial d'), 'fit');
  assert.equal(zoomFor(map, null), 'fit');
  assert.deepEqual(rememberZoom(map, 'film:clayface', 'fit'), {});
  assert.equal(Object.keys(rememberZoom({ a: 'zoom', b: 'fill' }, 'c', 'zoom', 2)).length, 2);
});
