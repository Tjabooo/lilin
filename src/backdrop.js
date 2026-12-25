// Banner art for the Discover billboard. TMDB's default backdrop (backdrop_path) is whatever its editors
// last made primary, which can be a fan upload with three votes (The Odyssey 2026, 2026-11-17). Pick our
// own from the title's backdrops instead: no text baked in, 1440p wide or more (1080p when the title has
// none that big), and liked by many voters (average x log of the vote count, so a 5-vote 8.0 doesn't beat
// a 68-vote 5.5).
export const BANNER_WIDTHS = [2560, 1920];

const score = (b) => (Number(b.vote_average) || 0) * Math.log1p(Number(b.vote_count) || 0);

// backdrops: TMDB's images.backdrops. Returns their file_paths, best first; empty when nothing qualifies (keep the
// default). The ones after the first are for hero-cutouts.js, when the wave doesn't work on the best.
export function rankBackdrops(backdrops) {
  const textless = (backdrops || []).filter((b) => b?.file_path && b.iso_639_1 == null);
  const width = (b) => Number(b.width) || 0;
  return BANNER_WIDTHS.flatMap((min, i) => textless.filter((b) => width(b) >= min && (i === 0 || width(b) < BANNER_WIDTHS[i - 1]))
    .sort((a, b) => score(b) - score(a))).map((b) => b.file_path);
}
export const pickBackdrop = (backdrops) => rankBackdrops(backdrops)[0] || null;
