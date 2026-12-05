// Filler guide (src/filler.js): which episodes of a long anime are filler or mixed canon/filler, from Anime Filler
// List. Library shows carry it as fillerGuide ({ filler: [[season, from, to]], mixed: [...], url }) in TMDB's numbering;
// the title page of an anime that isn't in the library asks /api/filler/tv/<id>.
// - Episode rows get a quiet Filler or Mixed tag. Canon carries nothing, nor do episodes the list doesn't have yet.
// - The season line says how many this season has, with the Skip filler switch.
// - Skip filler (per person: Settings → Watching, or that switch): Up next and Continue watching pass over filler
//   episodes, here or not, and the Up next card says what it skipped. Nothing is hidden: filler stays in the list and
//   plays when someone picks it. Mixed episodes are never skipped.
import { T } from './i18n.js';

const within = (list, season, episode) => (list || []).some((r) => r[0] === season && episode >= r[1] && episode <= r[2]);
// 'filler', 'mixed' or null (canon, or not on the list).
export function kindOf(guide, season, episode) {
  if (!guide || !Number.isInteger(season) || !Number.isInteger(episode)) return null;
  return within(guide.filler, season, episode) ? 'filler' : within(guide.mixed, season, episode) ? 'mixed' : null;
}
export const skipOn = (prefs) => prefs?.skipFiller === 'skip';
// nextLibraryEpisode's skip option: this show's filler episodes, when Skip filler is on (null otherwise).
export const skipper = (guide, on) => (on && guide?.filler?.length ? (season, episode) => kindOf(guide, season, episode) === 'filler' : null);
// Episodes of each kind in one season: { filler, mixed }.
export function seasonCounts(guide, season) {
  const count = (list) => (list || []).filter((r) => r[0] === season).reduce((n, r) => n + r[2] - r[1] + 1, 0);
  return { filler: count(guide?.filler), mixed: count(guide?.mixed) };
}
export const tagText = (kind) => (kind === 'filler' ? T('Filler') : kind === 'mixed' ? T('Mixed') : '');
export const skippedText = (n) => (!(n > 0) ? '' : n === 1 ? T('Skipping 1 filler episode') : T('Skipping {0} filler episodes', n));
export function countsText({ filler, mixed }) {
  if (!filler && !mixed) return T('No filler this season');
  return [filler && (filler === 1 ? T('1 filler') : T('{0} filler', filler)), mixed && (mixed === 1 ? T('1 mixed') : T('{0} mixed', mixed))]
    .filter(Boolean).join(' · ');
}

// deps: h, cachedFor, prefs(), saveMe(patch), toggle(checked, onChange, label), shows() (state.libraryShows), library().
export function createFiller({ h, cachedFor, prefs, saveMe, toggle, shows, library }) {
  const fetched = new Map(); // tmdbId -> guide | null (asked once a page visit; cachedFor keeps the answer an hour)
  const on = () => skipOn(prefs());
  const libraryGuide = (showId) => (shows() || []).find((s) => s.id === showId)?.fillerGuide || null;

  // The guide for a title page: the library show's, else the server's answer (redraw() once it lands).
  function guideFor(t, show, redraw) {
    if (show?.fillerGuide) return show.fillerGuide;
    const id = t?.id;
    const animeish = show?.anime || (Array.isArray(t?.genres) && t.genres.includes(16));
    if (id == null || t.type === 'movie' || !animeish) return null;
    if (fetched.has(id)) return fetched.get(id);
    fetched.set(id, null);
    const ask = (again) => cachedFor(`/api/filler/tv/${id}`, again ? 0 : 60 * 60 * 1000).then((d) => {
      if (d?.guide) { fetched.set(id, d.guide); redraw(); }
      else if (d?.pending && !again) setTimeout(() => ask(true), 10000); // being read right now: once more
    }, () => {});
    ask(false);
    return null;
  }

  // The quiet tag on an episode row (or null).
  function tag(guide, season, episode) {
    const kind = kindOf(guide, season, episode);
    return kind && h('span', { class: `filler-tag is-${kind}`, title: kind === 'mixed' ? T('Mixed canon and filler') : T('Filler: not from the original story') }, tagText(kind));
  }

  // Under the season's own line: "Filler guide · 5 filler · 2 mixed", and the Skip filler switch.
  function seasonLine(guide, season, redraw) {
    if (!guide) return null;
    const counts = seasonCounts(guide, season);
    const control = toggle(on(), (v) => saveMe({ skipFiller: v ? 'skip' : 'play' }).then(redraw, redraw), T('Skip filler'));
    return h('div', { class: 'filler-line' },
      h('p', { class: 'filler-counts' },
        h('a', { href: guide.url, target: '_blank', rel: 'noopener noreferrer', title: T('From Anime Filler List') }, T('Filler guide')),
        ' · ', countsText(counts)),
      h('div', { class: 'filler-skip' },
        h('span', { 'aria-hidden': 'true', onclick: () => control.querySelector('input')?.click() }, T('Skip filler')), control));
  }

  // Settings → Watching.
  function settings(settingsRow, rerender) {
    return settingsRow(T('Anime filler'), on()
      ? T('Up next passes over filler episodes of long anime and says how many it skipped. They stay in the episode list.')
      : T('Episode lists of long anime mark filler and mixed episodes. Up next plays every episode.'),
    toggle(on(), (v) => saveMe({ skipFiller: v ? 'skip' : 'play' }).then(rerender, rerender), T('Skip filler')));
  }

  // nextLibraryEpisode's options for what's playing (its show looked up afresh, as nextLibraryEpisode does).
  const nextOptions = (playing) => {
    const ref = playing?.id || playing?.key;
    const show = ref && (library() || []).find((f) => f.id === ref)?.show;
    return { skip: skipper(show ? libraryGuide(show) : null, on()) };
  };
  // Continue watching: an episode Skip filler passes over.
  const skips = (f) => Boolean(on() && f?.show && kindOf(libraryGuide(f.show), f.season, f.episode) === 'filler');

  // The Up next card's line under the title ("Skipping 3 filler episodes"); el: the card's text column.
  let line = null;
  function upNextNote(el, next) {
    const text = skippedText(next?.skipped);
    if (!line && !text) return '';
    if (!line) { line = h('p', { class: 'up-next-skipped' }); el?.append(line); }
    if (line.textContent !== text) line.textContent = text;
    line.hidden = !text;
    return text;
  }

  // The Up next card's Filler / Mixed tag beside its "Up next" label (the credits card shows the same card), so a
  // filler episode is flagged before it starts. label: the card's label; next: what Up next offers (or null).
  let pill = null, pillFor = '';
  function upNextTag(label, next) {
    const kind = next && next.show ? kindOf(libraryGuide(next.show), next.season, next.episode) : null;
    if (pillFor === (kind || '')) return kind;
    pillFor = kind || '';
    pill?.remove();
    pill = kind ? tag(libraryGuide(next.show), next.season, next.episode) : null;
    if (pill) { pill.classList.add('up-next-filler'); label?.append(pill); }
    return kind;
  }

  return { guideFor, tag, seasonLine, settings, nextOptions, skips, upNextNote, upNextTag };
}
