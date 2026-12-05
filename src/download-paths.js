// Destination for new torrents. Explicit catalogue identity takes precedence;
// recognizable TV releases can also be routed when added from a manual search.
// Unknown torrents use qBittorrent's default save path (Downloads).
import path from 'node:path';

// qBittorrent file names are relative to save_path. Reject an unexpected absolute path or
// traversal before it can reach streaming, conversion or deletion code.
export function downloadFilePath(savePath, name) {
  if (!savePath || typeof name !== 'string' || !name || name.includes('\0')) return null;
  const relative = name.replace(/[\\/]/g, path.sep);
  if (path.isAbsolute(relative) || /^[a-z]:/i.test(relative)) return null;
  const root = path.resolve(savePath), full = path.resolve(root, relative);
  const rel = path.relative(root, full);
  return rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? full : null;
}

export function downloadDestination(mediaDir, { mediaType, film, name = '' } = {}) {
  if (!mediaDir) return null;
  if (film || mediaType === 'movie') return path.join(mediaDir, 'Movies');
  if (mediaType === 'tv' || /\bS\d{1,2}\s?E\d{1,3}\b|\bS\d{1,2}(?!\s?E\d)\b|\bSeason[ ._-]*\d{1,2}\b|\b\d{1,2}x\d{2,3}\b/i.test(name)) {
    return path.join(mediaDir, 'TV');
  }
  return null;
}

// Folders of a film's or show's extras. The library never lists what's in them (server.js scanLibrary), so a film
// Download switches their videos off instead of downloading them ("Featuretes" is how some uploads spell it).
export const EXTRAS_FOLDER = /^(extras?|featurett?es?|behind[ ._-]the[ ._-]scenes|deleted[ ._-]scenes|interviews?|scenes|shorts?|trailers?|bonus|special[ ._-]features|other)$/i;

// Indexes of a torrent's files the library would never show: videos in an extras folder inside the torrent's own
// folder, and macOS "._" leftovers. Never every video: a torrent of nothing but extras is left alone.
// (2026-12-05: The Witch, Blackfish, A Clockwork Orange and a dozen more films brought their featurettes, which were
// downloaded and converted to MP4 for nobody.)
export function unseenFiles(files, isVideo) {
  const videos = files.map((f, i) => ({ index: f.index ?? i, f })).filter(({ f }) => isVideo(f.name));
  const unseen = videos.filter(({ f }) => {
    const parts = String(f.name).split(/[\\/]/);
    return parts.at(-1).startsWith('._') || parts.slice(1, -1).some((dir) => EXTRAS_FOLDER.test(dir));
  });
  return unseen.length < videos.length ? unseen.filter(({ f }) => f.priority !== 0).map(({ index }) => index) : [];
}
