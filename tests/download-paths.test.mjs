import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { downloadDestination, downloadFilePath, promoFiles, unseenFiles } from '../src/download-paths.js';

const root = path.resolve('media-root');

test('categorized downloads go to Movies or TV', () => {
  assert.equal(downloadDestination(root, { film: { id: 123 } }), path.join(root, 'Movies'));
  assert.equal(downloadDestination(root, { mediaType: 'movie' }), path.join(root, 'Movies'));
  assert.equal(downloadDestination(root, { mediaType: 'tv' }), path.join(root, 'TV'));
});

test('TV release names are classified, including season packs', () => {
  for (const name of ['House.M.D.S02E01.1080p', 'House.M.D.S02.COMPLETE', 'House.M.D.Season.2', 'House.M.D.2x03']) {
    assert.equal(downloadDestination(root, { name }), path.join(root, 'TV'), name);
  }
});

test('unrecognized and unspecific torrents retain the qBittorrent default', () => {
  assert.equal(downloadDestination(root, { name: 'Unidentified.Media.Release' }), null);
  assert.equal(downloadDestination(null, { mediaType: 'tv' }), null);
});

test('torrent file paths stay inside their save directory on either slash convention', () => {
  assert.equal(downloadFilePath(root, 'Show/episode.mp4'), path.join(root, 'Show', 'episode.mp4'));
  assert.equal(downloadFilePath(root, 'Show\\episode.mp4'), path.join(root, 'Show', 'episode.mp4'));
  for (const name of ['../outside.mp4', '..\\outside.mp4', '/outside.mp4', 'C:\\outside.mp4', 'C:outside.mp4', '.', 'bad\0.mp4']) {
    assert.equal(downloadFilePath(root, name), null, name);
  }
});

test('a film download\'s extras are the files the library never shows', () => {
  const isVideo = (n) => /\.(mkv|mp4)$/i.test(n);
  const R = 'The Witch (2016) (2160p BluRay x265 10bit DV HDR DTS-HD MA 5.1 r00t)';
  const files = [`${R}/The Witch (2016) (2160p BluRay x265 10bit DV HDR r00t).mkv`, `${R}/Featurettes/A Primal Folktale.mkv`,
    `${R}/Featurettes/Interviews/A Pious Wife - Actor Kate Dickie.mkv`, `${R}/The Witch.nfo`, `${R}/._The Witch.mkv`,
    `${R}\\Behind the Scenes\\Day 1.mkv`, 'Other.Film.2020/Featuretes/Laughs Montage.mkv']
    .map((name, index) => ({ name, index, priority: 1 }));
  assert.deepEqual(unseenFiles(files, isVideo), [1, 2, 4, 5, 6]);
  assert.deepEqual(unseenFiles(files.map((f) => (f.index === 2 ? { ...f, priority: 0 } : f)), isVideo), [1, 4, 5, 6], 'already off');
  // Nothing but extras (or a torrent without a folder of its own): left alone.
  assert.deepEqual(unseenFiles([{ name: `${R}/Extras/a.mkv`, priority: 1 }, { name: `${R}/Extras/b.mkv`, priority: 1 }], isVideo), []);
  assert.deepEqual(unseenFiles([{ name: 'Film.2020.mkv', priority: 1 }, { name: 'Extras/a.mkv', priority: 1 }], isVideo), []);
});

test('promo clips and samples beside a real film are switched off', () => {
  const isVideo = (n) => /\.(mkv|mp4)$/i.test(n);
  const MB = 1024 ** 2;
  const files = [
    { name: 'Clayface 2026 KINGDOM-RG/Clayface 2026 KINGDOM.mp4', size: 6000 * MB },
    { name: 'Clayface 2026 KINGDOM-RG/KINGDOM  RG.mp4', size: 4.3 * MB },
    { name: 'Clayface 2026 KINGDOM-RG/Sample/clayface-sample.mkv', size: 80 * MB },
    { name: 'Clayface 2026 KINGDOM-RG/KINGDOM RG.nfo', size: 0.01 * MB },
  ];
  assert.deepEqual(promoFiles(files, isVideo), [1, 2]);
  // Already off, or no real film beside them: left alone.
  assert.deepEqual(promoFiles(files.map((f, i) => (i === 1 ? { ...f, priority: 0 } : f)), isVideo), [2]);
  assert.deepEqual(promoFiles([{ name: 'a.mp4', size: 40 * MB }, { name: 'b.mp4', size: 0.2 * MB }], isVideo), []);
  // A season pack's episodes are similar sizes: nothing is a clip.
  assert.deepEqual(promoFiles([{ name: 'S01E01.mkv', size: 900 * MB }, { name: 'S01E02.mkv', size: 1100 * MB }], isVideo), []);
});
