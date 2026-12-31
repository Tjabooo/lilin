// Editor (src/editor.js): output sizes, Fill crops, what a saved project may hold, and the ffmpeg graph.
import test from 'node:test';
import assert from 'node:assert/strict';
import { outputSize, fillCrop, cleanProject, planRender, rotationOf, playableInBrowsers, TONEMAP, stackBoxes, stackCamCrop } from '../src/editor.js';
import { turnCut, turned } from '../public/editor.js';

test('output sizes follow the shape, short side = the chosen size', () => {
  assert.deepEqual(outputSize('16:9', 1080), { w: 1920, h: 1080 });
  assert.deepEqual(outputSize('9:16', 1080), { w: 1080, h: 1920 });
  assert.deepEqual(outputSize('1:1', 720), { w: 720, h: 720 });
  assert.deepEqual(outputSize('4:5', 1080), { w: 1080, h: 1350 });
  assert.deepEqual(outputSize('nonsense', 1440), { w: 2560, h: 1440 });
});

test('Fill crops the biggest piece of the shape, zoomed and slid, in even pixels', () => {
  assert.deepEqual(fillCrop(2560, 1440, 9 / 16), { w: 810, h: 1440, x: 876, y: 0 });
  assert.deepEqual(fillCrop(2560, 1440, 9 / 16, { zoom: 1, x: 0, y: 0.5 }), { w: 810, h: 1440, x: 0, y: 0 });
  assert.deepEqual(fillCrop(2560, 1440, 9 / 16, { zoom: 1, x: 1, y: 0.5 }), { w: 810, h: 1440, x: 1750, y: 0 });
  const z = fillCrop(2560, 1440, 16 / 9, { zoom: 2, x: 0.5, y: 0.5 });
  assert.deepEqual(z, { w: 1280, h: 720, x: 640, y: 360 });
});

test('a saved project keeps only what it may hold, clamped', () => {
  const p = cleanProject({ name: '  My edit  ', aspect: '9:16', res: 999, fps: 50, quality: 'ultra', clipVolume: 9,
    video: [{ clip: 'bad id' }, { clip: 'AbCdEfGhIjKlMnOp', in: 5, out: 2, framing: { mode: 'fit', zoom: 40 }, tracks: { 1: 5, x: 1 }, extra: 1 }],
    lanes: [{ items: [{ audio: 'nope' }, { audio: 'a1b2c3d4e5f6', at: -3, in: 1, out: 4, fadeIn: 99 }] }] }, { id: 'abc', created: 1 });
  assert.equal(p.name, 'My edit');
  assert.equal(p.aspect, '9:16');
  assert.equal(p.res, 1080);
  assert.equal(p.fps, 60);
  assert.equal(p.quality, 'best');
  assert.equal(p.clipVolume, 2);
  assert.equal(p.video.length, 1);
  const v = p.video[0];
  assert.ok(v.out > v.in);
  assert.equal(v.framing.mode, 'fit');
  assert.equal(v.framing.zoom, 6);
  assert.deepEqual(v.tracks, { 1: 2 });
  assert.equal(v.extra, undefined);
  assert.equal(v.group, undefined);
  const g = cleanProject({ video: [{ clip: 'AbCdEfGhIjKlMnOp', group: 'ab12cd34' }, { clip: 'AbCdEfGhIjKlMnOp', group: '<b>' }] }, { id: 'abc', created: 1 });
  assert.equal(g.video[0].group, 'ab12cd34', 'merged cuts keep their block');
  assert.equal(g.video[1].group, undefined);
  assert.equal(p.lanes[0].items.length, 1);
  assert.equal(p.lanes[0].items[0].at, 0);
  assert.equal(p.lanes[0].items[0].fadeIn, 30);
  assert.equal(p.lanes[0].name, 'Music 1');
});

test('phone videos: rotation and what browsers can play', () => {
  assert.equal(rotationOf({ side_data_list: [{ rotation: -90 }] }), -90);
  assert.equal(rotationOf({ tags: { rotate: '90' } }), 90);
  assert.equal(playableInBrowsers({ codec_name: 'h264', pix_fmt: 'yuv420p' }), true);
  assert.equal(playableInBrowsers({ codec_name: 'hevc', pix_fmt: 'yuv420p' }), false);
  assert.equal(playableInBrowsers({ codec_name: 'av1', pix_fmt: 'yuv420p10le', color_transfer: 'arib-std-b67' }), false);
  assert.equal(playableInBrowsers({ codec_name: 'h264', pix_fmt: 'yuv420p10le' }), false);
});

const TRACKS = [{ index: 0, mix: true, label: 'Mix' }, { index: 1, mix: false, label: 'Game' }, { index: 2, mix: false, label: 'Friends' }, { index: 3, mix: false, label: 'You', mic: true }];
const base = (over = {}) => cleanProject({ aspect: '9:16', res: 1080, fps: 60, quality: 'high', ...over }, { id: 'abc', created: 1 });
const graphOf = (plan) => plan.args[plan.args.indexOf('-filter_complex') + 1];

test('the render: parts cut, framed and joined; the mix when nothing changed, the tracks when it did', () => {
  const p = base({ video: [
    { clip: 'AAAAAAAAAAAAAAAA', in: 2, out: 6, framing: { mode: 'fill', zoom: 1, x: 0.5, y: 0.5 } },
    { clip: 'BBBBBBBBBBBBBBBB', in: 0, out: 3, framing: { mode: 'fit' }, tracks: { 3: 0 } },
  ] });
  const src = { file: '/c.mp4', width: 2560, height: 1440, tracks: TRACKS, cam: null, hdr: false };
  const plan = planRender(p, { AAAAAAAAAAAAAAAA: src, BBBBBBBBBBBBBBBB: { ...src, file: '/d.mp4', hdr: true } }, {}, '/out.mp4', 'nvenc');
  const g = graphOf(plan);
  assert.equal(plan.total, 7);
  assert.deepEqual([plan.width, plan.height], [1080, 1920]);
  assert.match(g, /\[0:v:0\]setpts=PTS-STARTPTS,crop=810:1440:876:0,scale=1080:1920/);
  assert.match(g, /\[0:a:0\]aresample/); // part 1: the recorded mix as it is
  assert.match(g, new RegExp(`\\[1:v:0\\]setpts=PTS-STARTPTS,${TONEMAP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},split`)); // HDR phone video: tone-mapped
  assert.match(g, /gblur/); // Fit on a blurred picture
  assert.match(g, /\[1:a:1\].*\[1:a:2\]/); // part 2: Game and Friends mixed, You (0 %) left out
  assert.doesNotMatch(g, /\[1:a:3\]/);
  assert.match(g, /concat=n=2:v=1:a=1\[vcat\]\[acat\]/);
  assert.ok(plan.args.includes('h264_nvenc'));
  assert.deepEqual(plan.args.slice(plan.args.indexOf('-ss'), plan.args.indexOf('-ss') + 6), ['-ss', '2', '-t', '4', '-i', '/c.mp4']);
});

test('the render: the camera on top, songs placed, faded and cut where the video ends', () => {
  const p = base({ video: [{ clip: 'AAAAAAAAAAAAAAAA', in: 10, out: 20, cam: true }],
    lanes: [{ volume: 0.5, items: [{ audio: 'a1b2c3d4e5f6', at: 4, in: 30, out: 60, volume: 0.8, fadeIn: 1, fadeOut: 2 }] }, { muted: true, items: [{ audio: 'a1b2c3d4e5f6', at: 0, in: 0, out: 5 }] }] });
  const cam = { offset: 3, duration: 30, width: 1280, height: 720 };
  const plan = planRender(p, { AAAAAAAAAAAAAAAA: { file: '/c.mp4', width: 2560, height: 1440, tracks: TRACKS, cam, camFile: '/c.cam.mp4' } }, { a1b2c3d4e5f6: '/song.m4a' }, '/out.mp4', 'x264');
  const g = graphOf(plan);
  assert.ok(plan.args.includes('/c.cam.mp4'));
  assert.match(g, /overlay=\d+:\d+:eof_action=pass/);
  // the song: 6 s of it fit before the video ends (from 4 s to 10 s), at 0.8 × 0.5
  const i = plan.args.indexOf('/song.m4a');
  assert.deepEqual(plan.args.slice(i - 5, i + 1), ['-ss', '30', '-t', '6', '-i', '/song.m4a']);
  assert.match(g, /volume=0\.4,afade=t=in:st=0:d=1,afade=t=out:st=28:d=2,adelay=4000:all=1\[m0\]/);
  assert.match(g, /amix=inputs=2:duration=first/); // the muted lane isn't in it
  assert.ok(plan.args.includes('libx264'));
});

test('the render refuses an empty timeline and clips that are gone', () => {
  assert.throws(() => planRender(base(), {}, {}, '/o.mp4', 'nvenc'), /clip on the timeline/);
  assert.throws(() => planRender(base({ video: [{ clip: 'AAAAAAAAAAAAAAAA', title: 'Ace', in: 0, out: 1 }] }), {}, {}, '/o.mp4', 'nvenc'), /Ace/);
});

test('stacked layout: camera band on top, game below, a cut without camera fills the picture', () => {
  const p = cleanProject({ aspect: '9:16', res: 1080, layout: 'stack', stack: { split: 0.4, top: 'cam', zoom: 9, x: 2 }, cam: { crop: { l: 0.33, t: 0, r: 0.14, b: 0 } },
    video: [{ clip: 'AAAAAAAAAAAAAAAA', in: 0, out: 3, cam: true }, { clip: 'AAAAAAAAAAAAAAAA', in: 3, out: 6, cam: false }] }, { id: 'x', created: 1, name: 't' });
  assert.deepEqual(p.stack, { split: 0.4, top: 'cam', zoom: 4, x: 1, y: 0.5 }, 'clamped');
  assert.deepEqual(stackBoxes(p, 1080, 1920), { camY: 0, camH: 768, gameY: 768, gameH: 1152 });
  const cam = { offset: 1, duration: 4, width: 1920, height: 1080 };
  const plan = planRender(p, { AAAAAAAAAAAAAAAA: { file: '/c.mp4', width: 2560, height: 1440, tracks: [{ index: 0 }], cam, camFile: '/c.cam.mp4' } }, {}, '/out.mp4', 'x264');
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.match(graph, /scale=1080:1152:flags=lanczos,setsar=1\[p0\]/, 'game fills its band');
  assert.match(graph, /scale=1080:768:flags=lanczos,setsar=1,tpad=start_duration=1:start_mode=clone/, 'camera fills its band, first frame held until it starts');
  assert.match(graph, /\[c0\]\[g0\]vstack=inputs=2\[pc0\]/, 'camera on top');
  assert.match(graph, /scale=1080:1920:flags=lanczos,setsar=1\[p1\]/, 'no camera = the whole picture');
  assert.equal((graph.match(/vstack/g) || []).length, 1);
  p.stack.top = 'game';
  assert.match(planRender(p, { AAAAAAAAAAAAAAAA: { file: '/c.mp4', width: 2560, height: 1440, tracks: [{ index: 0 }], cam, camFile: '/c.cam.mp4' } }, {}, '/o.mp4', 'x264').args.join(' '), /\[g0\]\[c0\]vstack/);
  const cr = stackCamCrop(p, cam, 1080 / 768);
  assert.ok(cr.x >= 2 * Math.floor((0.33 * 1920) / 2) && cr.x + cr.w <= 1920 - Math.floor(0.14 * 1920) + 2 && cr.h <= 1080, 'inside the kept part');
});

test('a turned cut: only quarter turns are kept, and the crop is taken from the turned picture', () => {
  const cut = (rotate, framing = { mode: 'fill' }) => ({ clip: 'AAAAAAAAAAAAAAAA', in: 0, out: 2, rotate, framing });
  assert.deepEqual(base({ video: [90, 180, 270, 0, 45, 'constructor', null].map((r) => cut(r)) }).video.map((v) => v.rotate), [90, 180, 270, undefined, undefined, undefined, undefined]);
  const src = { AAAAAAAAAAAAAAAA: { file: '/c.mp4', width: 2560, height: 1440, tracks: TRACKS, cam: null } };
  const g = (v) => graphOf(planRender(base({ video: [v] }), src, {}, '/out.mp4', 'x264'));
  assert.match(g(cut(90)), /setpts=PTS-STARTPTS,transpose=1,crop=1440:2560:0:0,scale=1080:1920/, 'sideways 16:9 fills 9:16 whole');
  assert.match(g(cut(270)), /transpose=2,crop=1440:2560:0:0/);
  assert.match(g(cut(180)), /hflip,vflip,crop=810:1440:876:0/);
  assert.match(g(cut(90, { mode: 'fit' })), /transpose=1,split/, 'the blurred picture behind Fit turns too');
  assert.doesNotMatch(g(cut(0)), /transpose|hflip/);
});

test('the page: a quarter turn keeps the same spot in the middle, four are back where they began', () => {
  const v = { framing: { mode: 'fill', zoom: 2, x: 0.2, y: 0.7 } };
  turnCut(v);
  assert.equal(v.rotate, 90);
  assert.ok(Math.abs(v.framing.x - 0.3) < 1e-9 && v.framing.y === 0.2);
  assert.deepEqual(turned(v, 2560, 1440), { w: 1440, h: 2560 });
  turnCut(v); turnCut(v); turnCut(v);
  assert.equal('rotate' in v, false);
  assert.ok(Math.abs(v.framing.x - 0.2) < 1e-9 && Math.abs(v.framing.y - 0.7) < 1e-9);
  assert.deepEqual(turned(v, 2560, 1440), { w: 2560, h: 1440 });
});

test('sound apart from the picture: the cut is silent, its sound plays from the lane, the new picture is another clip', () => {
  const p = base({ video: [{ clip: 'BBBBBBBBBBBBBBBB', in: 7, out: 11, silent: true }],
    lanes: [{ items: [{ clip: 'AAAAAAAAAAAAAAAA', title: 'Ace', at: 0, in: 100, out: 104, volume: 0.5, tracks: { 3: 0, x: 1 } }] }] });
  assert.equal(p.video[0].silent, true);
  assert.deepEqual(p.lanes[0].items[0].tracks, { 3: 0 });
  assert.equal(p.lanes[0].items[0].audio, undefined);
  const src = { AAAAAAAAAAAAAAAA: { file: '/old.mp4', tracks: TRACKS }, BBBBBBBBBBBBBBBB: { file: '/new.mp4', width: 2560, height: 1440, tracks: TRACKS } };
  const plan = planRender(p, src, {}, '/out.mp4', 'x264'), g = graphOf(plan), i = plan.args.indexOf('/old.mp4');
  assert.deepEqual(plan.args.slice(i - 5, i + 1), ['-ss', '100', '-t', '4', '-i', '/old.mp4']);
  assert.match(g, /\[0:v:0\]/);
  assert.doesNotMatch(g, /\[0:a:|\[1:v:/, 'nothing heard from the new clip, nothing seen of the old one');
  assert.match(g, /anullsrc=r=48000:cl=stereo,atrim=duration=4/);
  assert.match(g, /\[1:a:1\].*\[1:a:2\].*amix=inputs=2:duration=longest:normalize=0,volume=0\.5,adelay=0:all=1\[m0\]/);
  assert.doesNotMatch(g, /\[1:a:3\]/, 'a track turned down stays out');
  // all as recorded = the mix; the old clip gone = said out loud, unless its lane is muted
  p.lanes[0].items[0].tracks = {};
  assert.match(graphOf(planRender(p, src, {}, '/o.mp4', 'x264')), /\[1:a:0\]aresample/);
  delete src.AAAAAAAAAAAAAAAA;
  assert.throws(() => planRender(p, src, {}, '/o.mp4', 'x264'), /sound of “Ace”/);
  p.lanes[0].muted = true;
  assert.doesNotThrow(() => planRender(p, src, {}, '/o.mp4', 'x264'));
  assert.equal(base({ video: [{ clip: 'AAAAAAAAAAAAAAAA', silent: 'yes' }] }).video[0].silent, undefined);
});

test('a gap: black and silent for its length, the lane sound plays through it, no clip needed', () => {
  const p = base({ video: [{ clip: 'BBBBBBBBBBBBBBBB', in: 0, out: 2 }, { gap: true, in: 0, out: 3, clip: 'x', cam: true }, { clip: 'BBBBBBBBBBBBBBBB', in: 2, out: 4 }, { gap: 'yes' }],
    lanes: [{ items: [{ clip: 'BBBBBBBBBBBBBBBB', at: 2, in: 10, out: 13 }] }] });
  assert.equal(p.video.length, 3);
  assert.deepEqual([p.video[1].gap, p.video[1].clip, p.video[1].cam, p.video[1].silent], [true, '', false, true]);
  const plan = planRender(p, { BBBBBBBBBBBBBBBB: { file: '/b.mp4', width: 2560, height: 1440, tracks: TRACKS } }, {}, '/out.mp4', 'x264'), g = graphOf(plan);
  assert.equal(plan.total, 7);
  assert.match(g, /color=c=black:s=1080x1920:r=60:d=3,[^;]*\[v1\];anullsrc=r=48000:cl=stereo,atrim=duration=3,asetpts=PTS-STARTPTS\[a1\]/);
  assert.match(g, /adelay=2000:all=1/);
  assert.match(g, /concat=n=3/);
});
