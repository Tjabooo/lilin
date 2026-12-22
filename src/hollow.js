// A video whose data never arrived: qBittorrent gives a switched-off episode its full size as soon as a piece shared
// with a wanted neighbour is written, and the rest is holes that read as zeros. Its length still looks right (the index
// and the last seconds are often in those pieces), so only the room it takes on disk tells.
// Hannibal S03E12, 2026-12-21: 40 MB of a 1.2 GB episode, taken for the real one, converted, original deleted.
const SLACK = 8 * 1024 * 1024;
export function isHollow(st) {
  // No block count (Windows) or none at all for a file with a size (some network drives): can't tell, so no.
  if (!st || !Number.isFinite(st.blocks) || !(st.blocks > 0) || !(st.size > 0)) return false;
  return st.size - st.blocks * 512 > Math.max(SLACK, st.size * 0.02);
}
