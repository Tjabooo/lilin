// Lilin web client. Plain ES modules, no build step.
import { T, lang, langTag, locale, LANGUAGES, saveLanguage, translatePage } from './i18n.js';
import { WatchSession, offsetCues } from './watch-sync.js';
import { createNotesView } from './notes-view.js';
import { createLiveView, channelName, clock as liveClock, programmeLine } from './live.js';
import { createLiveChat, liveWatchers } from './live-chat.js'; // livechat
import { nextLibraryEpisode, isNextEpisodeTime, nextEpisodePromptAt, upNextShowing, AUTOPLAY_SECONDS, tvIntroShowing, tvNextShowing, tvFinished } from './player-next.js';
import { audioChoices, audioLanguage, nativeAudioMapping, nativeDefaultTrack, sameAudio } from './player-audio.js';
import { createSeekPreview } from './seek-preview.js';
import { measureSpeed, knownMbps, speedWithin, slowForUhd, versionForSpeed, streamFor, fits, noteSlowLine, rememberSpeed, HEADROOM, STREAM_KBPS } from './connection.js';
import * as pushDevice from './notifications.js';
import { createStreamStats } from './player-stats.js';
import { createHoldSpeed, createSeekMap, createAmbient } from './player-qol.js';
import { createPictureZoom, zoomLabel } from './player-zoom.js'; // player-zoom: Fit / Zoom / Fill (cog + Z) // player-qol: hold for 2×, the seek bar's map, ambient glow
import { createPlaybackPulse } from './pulse-beacon.js'; // pulse: how each sitting went, for House → Pulse
import { watchTags, watchRows } from './activity-watch.js';
import { createPulse } from './pulse.js'; // pulse: the Pulse page and the drives' fill forecast
import { playPartial, loadHls, fmtEta as fmtWait } from './player-partial.js';
import { SUB_SIZES, SUB_BACKGROUNDS, SUB_POSITIONS, subLook, subRaise, createNightAudio,
  SLEEP_MINUTES, sleepTimer, sleepSecondsLeft, sleepFade, sleepLabel } from './player-comfort.js';
import { comingUp, watchStatus, listLine, todayIso } from './watchlist.js';
import { createRightNow } from './right-now.js';
import { travelTitle, sizeWords, stateWords, travelSummary, travelOrder, timeLeft } from './travel.js';
import { libraryUnion, transferState, transferAttention, transferPaused, packScope } from './library-downloads.js';
import { createSocial, titleKeyOf, REACTIONS, countdownText, startLabel, namesText, fmtHours } from './social.js';
import { createReviews } from './reviews.js'; // reviews: stars + written reviews
import { rateHooks } from './social.js'; // reviews: the Review button beside the thumbs
import { createDocumentaries } from './documentaries.js';
import { createAnimeHome, animeSections, ANIME_TOP, ANIME_UPCOMING } from './anime-home.js'; // Discover → Anime: AniList-style sections + Genres
import { createVibes, genreForMood } from './vibes.js'; // vibes: Discover's Moods row and pages
import { createHomeLayout } from './home-layout.js'; // Customize home: hide and move Discover's rows
import { createHistoryCleanup } from './history-cleanup.js'; // owners: You → Clean up history
import { createTimePlanUi } from './time-plan-ui.js'; // timeplan: Got 45 minutes?, a show's time to finish, Up next's end time
import { createPeople } from './people.js';
import { createFriends } from './friends.js'; // friends
import { createTogether } from './together.js'; // together: watch-along pacts with a friend
import { createProfiles } from './profiles.js'; // profiles: everyone's own page
import { createLists } from './lists.js'; // lists: shelves on profiles, with their own links
import { createMoments } from './moments.js'; // friends: Moments
import { createManga } from './manga.js'; // read: manga, manhwa and manhua
import { createBooks } from './books.js'; // books: the Books tab
import { createFriendsFeed } from './friends-feed.js'; // the Friends tab
import { createEditor, createUploads } from './editor.js'; // editor: House › Editor, and Clips › Uploads
import { createGhosts } from './ghosts.js'; // ghost reactions: emoji left at a moment for friends who watch later
import { createMatch } from './match.js'; // pick: Pick together (swipe to match)
import { createInvite } from './invite.js'; // one Invite sheet: Lilin, Friend, Room, Pick, Moment
import { createBillboard } from './billboard.js';
import { fitTrailer, HD_HINT } from './trailer-size.js';
import { trailerSrc, trailerControls } from './trailer-controls.js';
import { createPeek } from './peek.js';
import { createComingSoon as createComingSoonView } from './coming-soon.js'; // comingsoon
import { createScout, scoutWaiting } from './scout.js'; // scout: the idea scout's cards in the owner's inbox
import { createTitleDetails } from './details.js'; // details: More details at the bottom of title pages
import { createThemeMusic, themeUrl } from './theme-music.js'; // theme: theme music on show pages
import { ROUTES, allowedRoute, tabsFor, pagesOf, resolve, linkRoute, startRoute } from './routes.js'; // the shell: tabs, addresses, Back
import { createMedialog, targetOf as medialogTarget, logo as medialogLogo } from './medialog.js'; // medialog: a connected Medialog account
import { createFinishCard } from './finish-card.js'; // finish: a show's own Wrapped when you finish it
import { createSearch } from './search.js'; // search: titles + Go to (places.js)
import { createQuoteLines } from './quote-search.js'; // lines: quote search in the search layer
import { titleModel } from './title-model.js'; // the one title page: its state, gold button, chips and ⋯ menu
import { createCreditsCard } from './credits-card.js'; // the credits card: picture in the corner, song + Up next
import { createDaypart } from './daypart.js'; // Discover by time of day: morning + late-night rows and look
import { createHoliday, tiltForYou } from './holiday.js'; // holidays: a row near the top + For you leans toward it
import { createChannelStatic, STATIC_MIN_MS } from './channel-static.js'; // Live TV: grain + corner number on a channel switch
import { createNightfall } from './nightfall.js'; // nightfall: a one-off scene for one account, armed on the server
import { createPauseScreen } from './pause-screen.js'; // the pause screen: logo + synopsis after a few seconds paused
import { createStay } from './stinger.js'; // stinger: a scene during or after a film's credits (page, pause, credits card, room)
import { createFiller } from './filler.js'; // filler: long anime's filler/mixed tags, Skip filler for Up next
import { createSpoilers } from './spoilers.js'; // spoilers: later episodes stay hidden until you get there
import { createPreviously } from './previously.js'; // previously: "Last time" when you come back to a show or film
import { createPlayQueue } from './play-queue.js'; // queue: Tonight's queue (Play next / Add to queue) and Shuffle
import { createPlayerEpisodes } from './player-episodes.js'; // player-episodes: the player's Episodes panel (jump to any season and episode)
import { placeAfter } from './queue-model.js'; // queue: a shuffled episode never moves a show's place back
import { createDoze, autoFlag } from './doze.js'; // doze: Still watching? and You dozed off (sleep-aware autoplay)
import { createEpisodeRatings } from './episode-ratings.js'; // ratings: the folded Episode ratings grid on show pages
import { createGettingReady } from './getting-ready.js';
import { createTaste, tasteOf, hasTaste, tasteSeeds, tasteSets, rankWithTaste, rotate, chipId } from './taste.js'; // taste: You → Your taste steers For you
import { createTitleDoctor } from './title-doctor.js'; // title doctor: the owner's sheet about a title's files (its ⋯ menu)
import { createPrivacy } from './privacy.js';
import { createViewAs, viewAsHeaders, viewAsAnswer, canViewAs } from './view-as.js'; // view as: the owner's read-only look at Lilin as someone else
import { seasonTitle } from './season-names.js'; // "Fourth Stage E08" where TMDB's season number alone misleads
import { createHouseHub } from './house-hub.js'; // House hub for owners: On now, Since you looked, quick actions, Arrange
import { createKeep } from './keep.js'; // keep in Lilin (beta): a 1080p copy saved in the browser, for airplane mode
import { createNotices } from './notices.js'; // owner popups: shown once on the next open, OK to carry on // play first: the player's Getting it ready screen

translatePage();
saveLanguage(lang);
const $ = (sel, el = document) => el.querySelector(sel);

// DOM builder. Text is always inserted as text, never parsed as HTML.
// The DOM's own append/replaceChildren/... drop false, null and undefined like h() does, so the
// `cond && node` pattern can't print "false" on screen (Browse sheet, delete dialog).
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const name of ['append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith']) {
    const native = proto[name];
    if (typeof native !== 'function') continue;
    proto[name] = function (...nodes) { return native.apply(this, nodes.filter((n) => n != null && n !== false)); };
  }
}

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

const ICONS = {
  airplay: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-1"/><path d="M12 14l5 6H7z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/></svg>',
  skip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l8 7-8 7zM14 5l8 7-8 7z"/></svg>',
  tv: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16.5V20"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  filter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16l-6.2 7.3V19l-3.6 1.6v-7.8z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M10 4h4M6.5 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10 11v6M14 11v6"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/></svg>', // read
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4M12 2V1"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  bulb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z"/></svg>',
  cup: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h11v5.5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5c-.6.9.6 1.6 0 2.5M12 3.5c-.6.9.6 1.6 0 2.5"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  upgrade: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V9M7 14l5-5 5 5M5 4h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  laptop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="5" width="15" height="10.5" rx="1.5"/><path d="M2.5 19h19"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.2"/><path d="M12 6.5v7M9.2 10.8l2.8 2.8 2.8-2.8M10.5 18h3"/></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/></svg>',
  volumeHigh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  back10: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M6.5 3v3.9h3.9"/><text x="12.2" y="15.2" text-anchor="middle">10</text></svg>',
  fwd10: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M17.5 3v3.9h-3.9"/><text x="11.8" y="15.2" text-anchor="middle">10</text></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  fullscreenExit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  party: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9.5" r="2.3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M14.5 15.2A4.3 4.3 0 0 1 21 18.5"/></svg>',
  camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.5" r="3.2"/></svg>',
  crown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.5 3 8l5 4 4-6 4 6 5-4-1 9.5z"/></svg>',
  pip: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><rect class="fill" x="12" y="11.5" width="6.5" height="5" rx="1"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4.5c4.5-2.5 7.5 2.5 14 0v9c-6.5 2.5-9.5-2.5-14 0"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v11M7.5 8 12 3.5 16.5 8M6 12.5v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="M20.5 15.5l-4.8-4.8L6 19.5"/></svg>',
  // profiles
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.3 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.3-3.5-8.5S9.6 5.9 12 3.5z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-2.6 3.4M6.4 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.4-.6 4.7-1.4M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17"/></svg>',
  'eye-off': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.9 5.8A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.3 7.4A16.5 16.5 0 0 0 2.5 12S6 18.5 12 18.5a9.5 9.5 0 0 0 4.4-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M3.5 3.5l17 17"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/></svg>',
  friends: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.6 14.7c1.6.7 2.6 2.4 2.9 4.8"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  rewatch: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 0 1-13.2 4.9M4.5 12A7.5 7.5 0 0 1 17.7 7.1"/><path d="M18 3v4.5h-4.5M6 21v-4.5h4.5"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  // play first: the quiet mark on titles that play at once (they're on the server)
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h6M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01M18 15v5M15.5 17.5h5"/></svg>',
  smile: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.2c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2M9.2 9.6h.01M14.8 9.6h.01"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.5 2.7C19.5 15.4 12 20 12 20Z"/></svg>',
  palette: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.6-1-2.6 0-.9.7-1.5 1.6-1.5h2.1a4 4 0 0 0 4-4c0-4.1-3.8-7.2-8.5-7.2Z"/><path d="M7.8 11.5h.01M10 7.8h.01M14.2 7.8h.01"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c.6 4.2 2.3 5.9 6.5 6.5-4.2.6-5.9 2.3-6.5 6.5-.6-4.2-2.3-5.9-6.5-6.5 4.2-.6 5.9-2.3 6.5-6.5ZM18.5 15.5c.3 1.8 1 2.5 2.8 2.8-1.8.3-2.5 1-2.8 2.8-.3-1.8-1-2.5-2.8-2.8 1.8-.3 2.5-1 2.8-2.8Z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M13.2 2.8 5.6 13.1h5.6l-1 8.1 7.7-10.4h-5.6z"/></svg>',
  // queue: the play queue, Play next and Shuffle
  queue: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h10M4 11.5h10M4 16.5h6"/><path class="fill" d="M15.5 13.2v6.6l5-3.3z"/></svg>',
  playNext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.5h9M4 12.5h6"/><path class="fill" d="M12.5 4.2v7.6l6.5-3.8z"/><path d="M17 15v5M14.5 17.5h5"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5h3.2c2 0 3.2 1 4.3 2.7l2 3.6c1.1 1.7 2.3 2.7 4.3 2.7h3.2M3.5 16.5h3.2c1.2 0 2.1-.4 2.9-1.1M20.5 7.5h-3.2c-1.2 0-2.1.4-2.9 1.1M18 5l2.5 2.5L18 10M18 14l2.5 2.5L18 19"/></svg>',
  magic: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M10 3.5c.5 3.6 2.4 5.5 6 6-3.6.5-5.5 2.4-6 6-.5-3.6-2.4-5.5-6-6 3.6-.5 5.5-2.4 6-6zM18 14c.25 1.8 1.2 2.75 3 3-1.8.25-2.75 1.2-3 3-.25-1.8-1.2-2.75-3-3 1.8-.25 2.75-1.2 3-3z"/></svg>',
};
const icon = (name) => { const s = h('span'); s.innerHTML = ICONS[name]; return s.firstChild; };

// A random ID for this browser, so each phone sees its own TV remotes.
const CLIENT_ID = (() => {
  const make = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('');
  try {
    let id = localStorage.getItem('lilin:client');
    if (!id) { id = make(); localStorage.setItem('lilin:client', id); }
    return id;
  } catch { return make(); }
})();

// This page only: live updates (see connectLive) skip changes this page already shows itself.
const TAB_ID = Math.random().toString(36).slice(2, 12);
async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(path, { ...opts, headers: { ...opts.headers, 'X-Lilin-Client': CLIENT_ID, 'X-Lilin-Tab': TAB_ID, 'X-Lilin-Lang': lang, ...viewAsHeaders() } });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    if (await signedOut()) throw new Error(T('You’ve been signed out. Sign in again to carry on.'));
    // The browser's own words ("Failed to fetch", "Load failed", …) mean nothing to anyone, and they're always English.
    throw Object.assign(new Error(T('No connection to Lilin. Check your Wi-Fi and try again.')), { offline: true, cause: err });
  }
  viewAsAnswer(r); // view as: reloads when the page and the server disagree about whose Lilin this is
  let data = {};
  try { data = await r.json(); } catch { /* non-JSON */ }
  if (r.status === 401 && data.signin) { toSignIn(); throw Object.assign(new Error(T('Sign in to carry on.')), { status: 401 }); }
  if (!r.ok) throw Object.assign(new Error(data.error || T('The server responded with {0}.', r.status)), { status: r.status });
  return data;
}

// Lilin's own sign-in (auth.js): a 401 with `signin` means this browser needs to sign in.
function toSignIn() {
  location.assign(`/signin?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
}

// When the Cloudflare Access sign-in runs out, API calls get redirected to Cloudflare's login page,
// which fetch can't follow (it's another site), so they fail as network errors. Telling the two apart:
// a redirect seen without following it means signed out. Then a reload goes through the sign-in.
let signedOutShown = false;
async function signedOut() {
  let r;
  try { r = await fetch('/api/me', { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(3000) }); } catch { return false; } // really offline
  if (r.type !== 'opaqueredirect') return false;
  if (!signedOutShown) {
    signedOutShown = true;
    document.body.append(h('div', { class: 'signed-out', role: 'alert' },
      h('p', {}, h('strong', {}, T('You’ve been signed out.')), T(' Your sign-in ran out; sign in again to carry on where you were.')),
      h('button', { class: 'play-btn', onclick: () => location.reload() }, T('Sign in again'))));
  }
  return true;
}

// ---------- formatting ----------
function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toFixed(i >= 3 ? 1 : 0)} ${u[i]}`;
}
function fmtEta(s) {
  if (s == null) return null;
  if (s < 60) return T('under a minute left');
  if (s < 3600) return T('{0} min left', Math.round(s / 60));
  const hrs = Math.floor(s / 3600);
  return T('{0} h {1} min left', hrs, Math.round((s % 3600) / 60));
}
// "14 min", "2 h 5 min": the time-left cell in the download details sheet.
function fmtEtaShort(s) { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? T('{0} min', m) : T('{0} h {1} min', Math.floor(m / 60), m % 60); }
function fmtTime(s) {
  s = Math.floor(s);
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh ? `${hh}:${String(mm).padStart(2, '0')}` : `${mm}`) + `:${String(ss).padStart(2, '0')}`;
}
function fmtAgo(ms) {
  if (!ms) return null;
  const days = (Date.now() - ms) / 86400000;
  if (days < 1) return T('today');
  if (days < 2) return T('yesterday');
  if (days < 45) return T('{0} days ago', Math.round(days));
  if (days < 365) return T('{0} months ago', Math.round(days / 30));
  const yrs = Math.round(days / 365);
  return (yrs > 1 ? T('{0} years ago', yrs) : T('{0} year ago', yrs));
}
const pad2 = (n) => String(n).padStart(2, '0');
// A library episode of a show whose season has its own TMDB name reads "Fourth Stage E08" (Initial D: TMDB's season 3).
const showSeasonTitle = (f) => (f.show ? seasonTitle(state.libraryShows.find((x) => x.id === f.show)?.seasons?.find((x) => x.number === f.season)?.name) : null);
const episodeLabel = (f) => {
  if (f.season == null) return null;
  const named = showSeasonTitle(f);
  if (f.episode == null) return named || T('Season {0}', f.season);
  return named ? `${named} ${T('E{0}', pad2(f.episode))}` : T('S{0} E{1}', pad2(f.season), pad2(f.episode));
};
const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

// ---------- state ----------
const state = {
  view: 'discover', route: 'discover', sub: null, // routes.js: the view on screen, its address and the page inside it
  sessions: [],
  convert: null,
  status: { search: false, library: false, downloads: false, torrents: false, subtitles: false },
  library: [],
  libraryShows: [], // episodes grouped into shows (server side, TMDB posters per season)
  libraryError: null,
  downloads: [],
  downloadsError: null,
  server: [],       // videos on the server that aren't in this person's library
  me: null,         // who's signed in, with their settings (accounts.js)
  rules: null,      // the server's rules (owner settings)
  progress: {},     // where this person stopped watching, from any device
  hidden: {},       // taken out of Continue watching: title key → when (server time), from any device
  libFilter: 'all',
};// Page filters (Library, Activity, House → Machines, Game clips, Notes): what's typed in each page's own field.
const pageFilters = { library: '', activity: '', house: '', clips: '', notes: '' };

const canDownload = () => state.status.downloads && state.me?.canDownload !== false;
const prefs = () => state.me?.settings || {};
// filler: Filler / Mixed tags on long anime's episodes and the Skip filler switch (filler.js)
const fillerGuide = createFiller({ h, cachedFor, prefs, saveMe: (patch) => saveMe(patch), toggle, shows: () => state.libraryShows, library: () => state.library });
// spoilers: in a show you've started, episodes past your next one keep their picture and description hidden (spoilers.js)
const spoilers = createSpoilers({ h, icon, prefs, saveMe: (patch) => saveMe(patch), select,
  facts: (key) => {
    const id = Number(key.slice(3));
    const show = state.libraryShows.find((x) => Number(x.tmdbId) === id);
    const eps = show ? [...state.library, ...(state.server || [])].filter((f) => f.show === show.id && f.season != null && f.episode != null) : [];
    // A file holding two episodes ("S01E01-E02") is finished under its first number: its last one counts as seen too.
    const seen = [...(state.seen?.[key] || [])];
    for (const f of eps) if (f.episodeEnd > f.episode && seen.includes(`${f.season}:${f.episode}`)) seen.push(`${f.season}:${f.episodeEnd}`);
    return { seen, finished: state.finished?.[key], partial: eps.filter((f) => partlyWatched(savedProgress(libraryFile(f)))),
      seasons: [...(showSeasons.get(id) || []).map((x) => ({ number: x.number, first: x.first, count: x.episodes })),
        ...(show?.seasons || []).map((x) => ({ number: x.number, first: x.first, count: x.total }))] };
  } });
// spoilers: Up next past your next episode (a gap in what's here): '' nothing hidden, 'art' its picture, 'all' its name too.
// Filler passed over on purpose (Skip filler) isn't a gap.
function upNextHidden(playing, next) {
  if (!next?.show || next.season == null || next.skipped) return '';
  const hide = spoilers.view(titleKeyOf({ show: next.show }), { current: playing?.season != null && playing.show === next.show
    ? { season: playing.season, episode: playing.episodeEnd ?? playing.episode } : null }).hides(next.season, next.episode);
  return hide ? (hide.title ? 'all' : 'art') : '';
}
// previously: "Last time" before a show or film you come back to after 10 days or more (previously.js)
const lastTime = createPreviously({ h, icon, api, prefs, saveMe: (patch) => saveMe(patch), toggle, episodeLabel, art: (src) => wideArt([src]),
  showSheet: (node) => {
    const opener = document.activeElement;
    $('#picker-body').replaceChildren(node);
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus?.({ preventScroll: true })));
  },
  closeSheet: () => closeTopOverlay(), target: (f) => lastTimeTarget(f) });
// What "Last time" would be about for a video Play is about to start: a show left at this episode (its key and when
// anything of it was last watched), or a film left partway. null = nothing to remind of.
function lastTimeTarget(f) {
  if (!f || f.kind !== 'lib' || f.playNow) return null;
  if (f.show && f.season != null) {
    const key = titleKeyOf({ show: f.show });
    const up = key && nextUp(f.show);
    if (!up || up.kind === 'start' || up.f.season !== f.season || up.f.episode !== f.episode) return null; // only the episode Play would pick
    const at = Math.max(state.finished?.[key]?.at || 0, ...state.library.filter((x) => x.show === f.show).map((x) => savedProgress(libraryFile(x))?.at || 0));
    return { id: key, key, at, title: state.libraryShows.find((x) => x.id === f.show)?.title || f.title,
      next: up.kind === 'next' ? { season: f.season, episode: f.episode } : null };
  }
  const p = savedProgress(f);
  if (!partlyWatched(p)) return null;
  return { id: progressRef(f), ref: progressRef(f), at: p.at || 0, title: f.filmTitle || f.title, overview: f.overview || '', art: f.backdrop || null };
}
// The title page's own "Last time" card (under its buttons): its Continue starts what the page's Play would.
function lastTimeOnPage(c) {
  const file = c.tv ? (c.up && !c.up.f.converting ? libraryFile(c.up.f) : null) : c.file();
  return file && !file.converting ? lastTime.pageCard(lastTimeTarget(file), () => openPlayer(file)) : null;
}

// Local files (library + finished downloads) that belong to a TMDB title.
// ---------- versions (src/versions.js) ----------
// Two files of one film or episode (a 4K and a 1080p) arrive from the server as one item with
// `versions`, best first. Which one plays here: the one you picked for the title, else the one you
// picked for its season (matched by quality and source, so one choice covers a season pack), else
// the best one, or on a phone the lightest 720p/1080p one. Picks are kept per device.
// The connection test runs a few seconds after the app opens, so pressing Play rarely waits for it (connection.js).
setTimeout(() => { measureSpeed().catch(() => {}); }, 5000);
const VERSION_PICKS = 'lilin:versions';
let versionPicks = {};
try { versionPicks = JSON.parse(localStorage.getItem(VERSION_PICKS)) || {}; } catch { /* blocked */ }
const versionSeasonKey = (f) => (/^ep:/.test(f?.versionKey || '') ? f.versionKey.replace(/^ep:/, 'season:').replace(/:\d+$/, '') : null);
// Best first, like the server's versions: resolution, then size.
const COPY_QUALITY = { '2160p': 5, '1440p': 4, '1080p': 3, '720p': 2, SD: 1 };
const rankCopies = (list) => [...list].sort((a, b) => (COPY_QUALITY[b.versionQuality] || 0) - (COPY_QUALITY[a.versionQuality] || 0)
  || (b.size || 0) - (a.size || 0));
function chooseVersion(all) {
  const picked = all.find((v) => v.mediaKey === versionPicks[all[0].versionKey]);
  if (picked) return picked;
  const season = versionSeasonKey(all[0]);
  const bySeason = season && all.find((v) => v.versionSignature === versionPicks[season]);
  if (bySeason) return bySeason;
  // Asked for this anime dubbed: a dual-audio copy unless they chose another one above.
  const dubs = all.filter((v) => v.preferDub);
  const list = dubs.length ? dubs : all;
  if (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 600) {
    return [...list].reverse().find((v) => ['720p', '1080p'].includes(v.versionQuality)) || list.at(-1);
  }
  return list[0];
}
// Deleted files leave at once: a title keeps its other versions.
function dropFromLibrary(ids) {
  const gone = new Set(ids);
  const items = (state.libraryItems || state.library).flatMap((x) => {
    if (!(x.versions?.length > 1)) return gone.has(x.id) ? [] : [x];
    const left = x.versions.filter((v) => !gone.has(v.id));
    return !left.length ? [] : left.length === 1 ? [left[0]] : [{ ...left[0], versions: left }];
  });
  state.libraryItems = items;
  state.library = items.map(applyVersion);
}
const applyVersion = (item) => (item.versions?.length > 1 ? { ...chooseVersion(item.versions), versions: item.versions } : item);
// Every file behind these items (all versions), for deleting or keeping a whole title or season.
const allVersions = (files) => files.flatMap((f) => (f.versions?.length > 1 ? f.versions : [f]));
// season: the choice applies to the whole season (and replaces per-episode choices in it).
function setVersionPick(f, v, { season = false } = {}) {
  const sk = versionSeasonKey(f);
  if (season && sk) {
    versionPicks[sk] = v.versionSignature;
    const prefix = sk.replace(/^season:/, 'ep:') + ':';
    for (const k of Object.keys(versionPicks)) if (k.startsWith(prefix)) delete versionPicks[k];
  } else if (f.versionKey) versionPicks[f.versionKey] = v.mediaKey;
  const keys = Object.keys(versionPicks);
  if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete versionPicks[k];
  try { localStorage.setItem(VERSION_PICKS, JSON.stringify(versionPicks)); } catch { /* blocked */ }
  state.library = (state.libraryItems || state.library).map(applyVersion);
  updateUpNext();
}
// A season where episodes have versions: one choice for all of them, by quality and source
// ("4K · WEB-DL" / "1080p · BluRay"); episodes without that version keep theirs.
function seasonVersionPick(ready, onPicked) {
  const versioned = ready.filter((f) => f.versions?.length > 1);
  if (!versioned.length) return null;
  const options = new Map();
  for (const v of versioned.flatMap((f) => f.versions)) {
    if (!options.has(v.versionSignature)) options.set(v.versionSignature, v.versionLabel.replace(/ · [\d.]+ [GM]B$/, ''));
  }
  if (options.size < 2) return null;
  const counts = new Map();
  for (const f of versioned) counts.set(f.versionSignature, (counts.get(f.versionSignature) || 0) + 1);
  const current = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const n = versioned.length;
  return h('div', { class: 'season-versions' }, versionSelect({
    id: `ver-${versionSeasonKey(versioned[0])}`, label: T('Quality for this season'),
    options: [...options].map(([value, label]) => ({ value, label })), value: current,
    onPick: (sig) => { setVersionPick(versioned[0], { versionSignature: sig }, { season: true }); patchUnifiedLibrary(); onPicked(); },
  }), h('p', { class: 'muted version-hint' }, T('{0} more than one version. Your choice is remembered on this device.', plural(n, T('episode has'), T('episodes have')))));
}
// A film with versions: which one Play starts.
function filmVersionPick(t, onPicked) {
  const f = matchesFor(t).find((x) => x.kind === 'lib' && x.versions?.length > 1);
  if (!f) return null;
  return versionSelect({
    id: `ver-${f.versionKey}`, options: f.versions.map((v) => ({ value: v.mediaKey, label: v.versionLabel })), value: f.mediaKey,
    onPick: (key) => { setVersionPick(f, f.versions.find((v) => v.mediaKey === key)); patchUnifiedLibrary(); onPicked(); },
  });
}
// A small "Quality" select for a title or a season with versions. options: [{ value, label }].
function versionSelect({ id, label = T('Quality'), options, value, onPick }) {
  const sel = h('select', { class: 'sub-select version-select', id },
    options.map((o) => h('option', { value: o.value }, o.label)));
  sel.value = value;
  sel.addEventListener('change', () => onPick(sel.value));
  return h('div', { class: 'version-pick' }, h('label', { for: id }, label), sel);
}

function localFiles() {
  return [
    ...state.library.map((f) => ({ ...f, kind: 'lib', key: f.id, done: true })),
    ...state.downloads.filter((d) => d.mine !== false).map((d) => ({ ...d, title: d.canonicalTitle || d.title, show: d.showId || d.show, kind: 'dl', key: d.hash, file: d.name })),
  ];
}
const sameTitle = (t) => {
  const n = norm(t.title);
  return (f) => {
    if (t.type !== 'tv') {
      if (f.season != null || f.show || f.movieAmbiguous) return false;
      // A different (or unresolved) ID must never fall through to a title/year guess.
      if (t.id != null) return f.tmdbId != null && Number(f.tmdbId) === Number(t.id);
      return norm(f.title) === n && (!f.year || !t.year || f.year === t.year);
    }
    if (f.mediaType === 'tv' && f.tmdbId != null) return Number(f.tmdbId) === Number(t.id);
    if (f.tmdbId && f.season == null) return false;
    if (f.show?.startsWith('tv-')) return f.show === `tv-${t.id}`;
    return f.season != null && norm(f.title) === n;
  };
};
const byEpisode = (a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0);
function matchesFor(t) {
  return localFiles().filter(sameTitle(t)).sort(byEpisode);
}
// The same title on the server but not in this person's library: offered as "Add to my library".
function serverMatchesFor(t) {
  return state.server.filter(sameTitle(t)).map((f) => ({ ...f, kind: 'lib', key: f.id, done: true })).sort(byEpisode);
}

// ---------- themes (Settings → Appearance) ----------
// Each theme sets the colour tokens style.css is built on. A custom theme picks four colours and the
// rest are mixed from them. The result is cached in localStorage so index.html can paint the right
// colours before this script loads (no flash of the default theme).
const THEMES = {
  // Lilin's own: ink, bone and signal red (the screen's light). Dusk and Bone are the same identity's sky and paper.
  lilin: { name: 'Lilin', bg: '#140A14', surface: '#1D121C', raised: '#2A1C28', line: '#3A2A36', text: '#EFE8E1', muted: '#B8AAB2', accent: '#FB2C16', alert: '#FF9B85' },
  dusk: { name: T('Dusk'), bg: '#17111F', surface: '#211A2C', raised: '#2D2440', line: '#3C3152', text: '#EFE8E1', muted: '#B3A8C4', accent: '#A58BC9', alert: '#FF9B85' },
  bone: { name: T('Bone'), bg: '#EFE8E1', surface: '#F8F4EF', raised: '#E4DBD2', line: '#D3C7BC', text: '#140A14', muted: '#6B5A66', accent: '#D42A14', alert: '#B42318' },
  midnight: { name: T('Midnight'), bg: '#0E1320', surface: '#161D2E', raised: '#1F2840', line: '#2A3552', text: '#E8EEF8', muted: '#96A3BD', accent: '#5CC8FF', alert: '#FF8A8A' },
  forest: { name: T('Forest'), bg: '#0F1A14', surface: '#16241C', raised: '#1E3127', line: '#2A4134', text: '#E9F2EA', muted: '#9DB5A4', accent: '#9BE07A', alert: '#FF9B85' },
  ember: { name: T('Ember'), bg: '#161312', surface: '#221D1B', raised: '#2E2724', line: '#3D3430', text: '#F5EDE8', muted: '#B3A49C', accent: '#FF7A3D', alert: '#FF8A8A' },
  lagoon: { name: T('Lagoon'), bg: '#0B1A1C', surface: '#112629', raised: '#183337', line: '#22444A', text: '#E3F4F4', muted: '#93B8BA', accent: '#3DDBC4', alert: '#FF9B85' },
  synth: { name: T('Synthwave'), bg: '#140F24', surface: '#1D1633', raised: '#281E45', line: '#352858', text: '#F0EAFF', muted: '#A99BC9', accent: '#FF5FA2', alert: '#FFB36B' },
  noir: { name: T('Noir'), bg: '#111111', surface: '#1B1B1B', raised: '#262626', line: '#333333', text: '#F2F2F2', muted: '#A0A0A0', accent: '#E8E8E8', alert: '#FF8A8A' },
  paper: { name: T('Paper'), bg: '#F7F2EA', surface: '#FFFDF9', raised: '#EFE7DB', line: '#DDD2C2', text: '#241A14', muted: '#6E6157', accent: '#C2410C', alert: '#B42318' },
  daylight: { name: T('Daylight'), bg: '#F2F5FA', surface: '#FFFFFF', raised: '#E5EBF4', line: '#D2DAE7', text: '#141B2B', muted: '#5A6478', accent: '#2563EB', alert: '#C0262D' },
  // PATTERN's colour schemes (github.com/Tjabooo/pattern, the desktop theme switcher), same hex as its themes/*.toml
  'pt-ember': { name: T('Ember'), bg: '#120D0A', surface: '#1B1410', raised: '#231A14', line: '#3A2C22', text: '#D8CBBF', muted: '#B2A397', accent: '#FF8C1A', alert: '#E5484D' },
  'pt-neon': { name: T('Neon'), bg: '#0F0F1E', surface: '#1A1A2F', raised: '#1F1F36', line: '#2A2A45', text: '#E0E0F0', muted: '#9D9DBF', accent: '#9B5DE5', alert: '#FF5252' },
  'pt-dogma': { name: T('Dogma'), bg: '#0B0F0E', surface: '#111816', raised: '#16201D', line: '#22332E', text: '#D3E2DC', muted: '#9DB3AA', accent: '#3FE08C', alert: '#E5484D' },
  'pt-pattern-blue': { name: T('Pattern Blue'), bg: '#070B14', surface: '#0D1422', raised: '#121B2C', line: '#1C2A45', text: '#D6E2F5', muted: '#9FB1CF', accent: '#2F7BFF', alert: '#FF3B4E' },
  'pt-seele': { name: T('SEELE'), bg: '#060606', surface: '#0E0E0E', raised: '#151515', line: '#272524', text: '#E8E2DA', muted: '#AAA39B', accent: '#E3132C', alert: '#FF4A3D' },
  'pt-unit': { name: T('Unit-01'), bg: '#0D0A14', surface: '#161123', raised: '#1C162C', line: '#2B2342', text: '#E4DDF0', muted: '#AA9FC3', accent: '#93E43A', alert: '#FF5577' },
  'pt-sakura': { name: T('Sakura'), bg: '#140D12', surface: '#1E141B', raised: '#261A22', line: '#3A2833', text: '#F2DFE7', muted: '#C6A9B6', accent: '#FF8FB4', alert: '#FF5A5F' },
  'pt-matcha': { name: T('Matcha'), bg: '#0F120D', surface: '#171B14', raised: '#1E2219', line: '#2D3426', text: '#E5E7D6', muted: '#B5B9A3', accent: '#A9CA6A', alert: '#E2645A' },
  'pt-abyss': { name: T('Abyss'), bg: '#030C13', surface: '#07151F', raised: '#0B1C28', line: '#132E3E', text: '#CFE8F0', muted: '#8FB5C3', accent: '#22D3EE', alert: '#FF5D73' },
  'pt-glacier': { name: T('Glacier'), bg: '#0D1218', surface: '#141B23', raised: '#19222C', line: '#263240', text: '#DDE6EE', muted: '#A6B4C2', accent: '#8DC9EE', alert: '#EC6A76' },
  'pt-tokyo': { name: T('Tokyo-3'), bg: '#0A0C12', surface: '#12151E', raised: '#181B26', line: '#252A38', text: '#E8E4D8', muted: '#ACA99B', accent: '#FFD034', alert: '#FF4D5E' },
  'pt-copper': { name: T('Copper'), bg: '#0D1110', surface: '#141A18', raised: '#1A221F', line: '#28332F', text: '#DDE3DC', muted: '#A9B4AD', accent: '#4FC0A9', alert: '#E0605A' },
  'pt-coral': { name: T('Coral'), bg: '#0B111C', surface: '#121A28', raised: '#172132', line: '#22304A', text: '#E3E9F2', muted: '#A9B5C9', accent: '#FF7466', alert: '#FF4D6A' },
  'pt-mint-chip': { name: T('Mint Chip'), bg: '#120E0C', surface: '#1B1512', raised: '#231B17', line: '#362A24', text: '#EFE4DB', muted: '#C0B1A5', accent: '#7FE4B6', alert: '#EF5F67' },
  'pt-merlot': { name: T('Merlot'), bg: '#120A0D', surface: '#1C1015', raised: '#25151B', line: '#3B2129', text: '#F1E0E3', muted: '#C4A8AE', accent: '#E0567A', alert: '#FF4F4F' },
  'pt-graphite': { name: T('Graphite'), bg: '#0E0E0F', surface: '#161617', raised: '#1D1D1E', line: '#2D2D30', text: '#E6E6E6', muted: '#ABABAD', accent: '#F0F0F0', alert: '#FF5F57' },
  'pt-paper': { name: T('Paper'), bg: '#F2EDE3', surface: '#E8E1D4', raised: '#DED6C7', line: '#C8BEA9', text: '#26221C', muted: '#4F4840', accent: '#D2452F', alert: '#B42318' },
};
const THEME_FIELDS = [['bg', T('Background')], ['surface', T('Panels')], ['text', T('Text')], ['accent', T('Accent')]];

const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbHex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, t) => rgbHex(hexRgb(a).map((v, i) => v + (hexRgb(b)[i] - v) * t)); // t of the way from a to b
const luminance = (hex) => {
  const [r, g, b] = hexRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
// A TMDB rating the same way everywhere: one decimal, in the reader's language ("8.0", Swedish "8,0").
const fmtRating = (r) => Number(r).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
// WCAG contrast ratio between two colours (1 to 21).
const contrastRatio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// A saved theme ({ preset } or { preset: 'custom', colors }) -> the full set of colours.
function themeColors(theme) {
  const preset = THEMES[theme?.preset] || THEMES[state.rules?.defaultTheme] || THEMES.lilin;
  if (theme?.preset !== 'custom' || !theme.colors) return preset;
  const { bg, surface, text, accent } = theme.colors;
  const light = luminance(bg) > 0.5;
  return {
    name: T('Custom'), bg, surface, text, accent,
    raised: mix(surface, text, 0.08), line: mix(surface, text, 0.16), muted: mix(text, bg, 0.38),
    alert: light ? '#B42318' : '#FF9B85',
  };
}

// The tab icon in the theme's colours: the LN monogram (public/favicon.svg) in the accent, letters in the on-accent ink.
const ICON_PATH = 'M168.0 176.0H292.0V788.0H168.0Z M128.0 176.0H332.0V206.0H128.0Z M291.0 758.0 L418.0 758.0 L488.0 648.0 L488.0 788.0 L291.0 788.0Z M488.0 176.0H518.0V788.0H488.0Z M488.0 176.0 L632.0 176.0 L848.0 852.0 L704.0 852.0Z M818.0 176.0H848.0V852.0H818.0Z M788.0 176.0H878.0V206.0H788.0Z M458.0 176.0H498.0V206.0H458.0Z M0.0 778.0H1024.0V788.0H0.0Z';
const themeIcon = (accent, ink) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="${accent}"/><path fill="${ink}" d="${ICON_PATH}"/></svg>`)}`;

function applyTheme(theme) {
  const c = themeColors(theme);
  const light = luminance(c.bg) > 0.5;
  // Text on the accent (primary buttons): whichever of a dark or light ink reads better on it.
  const darkInk = luminance(c.bg) < 0.15 ? c.bg : '#141414';
  const lightInk = luminance(c.bg) > 0.8 ? c.bg : '#FFFFFF';
  const onAccent = contrastRatio(darkInk, c.accent) >= contrastRatio(lightInk, c.accent) ? darkInk : lightInk;
  const vars = {
    '--velvet': c.bg, '--curtain': c.surface, '--seat': c.raised, '--line': c.line,
    '--paper': c.text, '--dust': c.muted, '--bulb': c.accent, '--alert': c.alert,
    '--bulb-dim': `${c.accent}33`, '--on-bulb': onAccent,
    // Big bold labels (Play, Next episode) stay white unless white really can't be read on the accent.
    '--on-bulb-bold': contrastRatio('#FFFFFF', c.accent) >= 3 ? '#FFFFFF' : onAccent,
  };
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.colorScheme = light ? 'light' : 'dark';
  root.dataset.scheme = light ? 'light' : 'dark';
  pageThemeColor = c.bg;
  if (!current) setTheme(c.bg);
  const favicon = themeIcon(c.accent, onAccent);
  const link = document.getElementById('favicon');
  if (link && link.getAttribute('href') !== favicon) link.setAttribute('href', favicon);
  try { localStorage.setItem('lilin:theme', JSON.stringify({ vars, scheme: light ? 'light' : 'dark', icon: favicon })); } catch { /* blocked */ }
}

// ---------- shared UI bits ----------
function notice(title, text, retry) {
  return h('div', { class: 'notice' },
    h('h3', {}, title),
    h('p', {}, text),
    retry && h('button', { class: 'retry', onclick: retry }, T('Try again')));
}

// The signal panel (PHASE LOCK draws it, other skins hide it): two traces, you and the other side, out of phase on a
// grid, with keys above and a readout under them. The invite and the password step use it.
const signalTrace = (period, amp) => {
  const pts = [];
  for (let x = -period; x <= 600 + period; x += 5) pts.push(`${x} ${(60 - amp * Math.sin((x / period) * Math.PI * 2)).toFixed(1)}`);
  return `M${pts.join(' L')}`;
};
function signalPanel(keyA, keyB, read) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'sigp-waves');
  svg.setAttribute('viewBox', '0 0 600 120');
  svg.setAttribute('preserveAspectRatio', 'none');
  for (const [cls, period, amp] of [['sigp-a', 150, 34], ['sigp-b', 96, 24]]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', cls);
    path.setAttribute('d', signalTrace(period, amp));
    svg.append(path);
  }
  return h('div', { class: 'sigp', 'aria-hidden': 'true' },
    h('p', { class: 'sigp-keys' }, h('span', { class: 'sigp-ka' }, keyA), h('span', { class: 'sigp-kb' }, keyB)),
    svg, h('p', { class: 'sigp-read' }, read));
}

// An empty state with personality: a lilin sign with a few bulbs lit, a line, and one way forward.
function emptyState(title, text, action) {
  return h('div', { class: 'notice empty-state' },
    h('div', { class: 'lilin-sign', 'aria-hidden': 'true' },
      h('div', { class: 'lilin-sign-bulbs' }, Array.from({ length: 9 }, () => h('i'))),
      h('div', { class: 'lilin-sign-word' }, 'Lilin'),
      h('div', { class: 'lilin-sign-bulbs' }, Array.from({ length: 9 }, () => h('i')))),
    h('h3', {}, title),
    h('p', {}, text),
    action && h('button', { type: 'button', class: 'play-btn', onclick: action.run }, action.icon && icon(action.icon), action.label));
}

function skeletonGrid(n = 8) {
  return h('ul', { class: 'grid', 'aria-hidden': 'true' },
    Array.from({ length: n }, () => h('li', { class: 'skeleton' }, h('div', { class: 'poster' }), h('div', { class: 'bar' }))));
}

let toastTimer;
// In the player, a note at the top (Making a version…, Off air) would sit under the toast: the toast goes below it.
function placeToast(t) {
  const note = document.body.classList.contains('in-player') ? $('#player-note') : null;
  const below = note && !note.hidden ? note.getBoundingClientRect().bottom : 0;
  t.style.top = below > 0 ? `${Math.round(below + 10)}px` : '';
}
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  placeToast(t);
  t.classList.remove('has-action');
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// A toast with one button (Undo). It stays a little longer than a plain one.
function actionToast(msg, label, action, ms = 6000) {
  const t = $('#toast');
  placeToast(t);
  t.replaceChildren(h('span', {}, msg), h('button', { type: 'button', class: 'toast-action', onclick: () => { t.classList.remove('show'); action(); } }, label));
  t.classList.add('show', 'has-action');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Deleting waits a few seconds behind an Undo toast: the items leave the screen at once, the server
// is only asked when the time is up (or right away if the page is closed or hidden meanwhile).
const UNDO_MS = 6000;
const pendingDeletes = new Set();
const pendingDeleteIds = () => new Set([...pendingDeletes].flatMap((j) => j.ids));
function undoableDelete({ ids, message, commit, after }) {
  const job = { ids, done: false };
  const refresh = async () => { await Promise.all([loadLibrary(), loadDownloads()]); if (state.view === 'library') renderLibrary(); if (state.view === 'downloads') renderDownloads(); };
  job.run = async (keepalive = false) => {
    if (job.done) return;
    job.done = true; clearTimeout(job.timer);
    try { const r = await commit(keepalive); after?.(r); }
    catch (err) { toast(err.message || T('Couldn’t delete that.')); }
    finally { pendingDeletes.delete(job); setTimeout(refresh, 4000); } // after the server's own clean-up
  };
  pendingDeletes.add(job);
  dropFromLibrary(ids);
  libraryRenderPending = true;
  if (state.view === 'library') renderLibrary();
  job.timer = setTimeout(() => job.run(), UNDO_MS);
  actionToast(message, T('Undo'), () => {
    if (job.done) return;
    job.done = true; clearTimeout(job.timer); pendingDeletes.delete(job);
    librarySignature = null; // the next load puts them back even if nothing changed on the server
    refresh();
  }, UNDO_MS);
}
const flushDeletes = () => { for (const j of [...pendingDeletes]) j.run(true); };
addEventListener('pagehide', flushDeletes);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDeletes(); });

function resumeKey(f) { return `resume:${f.kind}:${f.key}`; }
// Where this person stopped, synced through the server so it resumes on their other devices too.
// Library videos go by their media key, which stays the same when the MP4 copy replaces the original.
const progressRef = (f) => (f.mediaKey ? `m:${f.mediaKey}` : `${f.kind === 'dl' ? 'd' : 'l'}:${f.key}`);
function savedProgress(f) {
  // Versions share one watch position (the server saves it on all of them): the newest one counts.
  const synced = (f.versions?.length > 1 ? f.versions.map((v) => state.progress[progressRef(v)]).filter(Boolean)
    .sort((a, b) => (b.at || 0) - (a.at || 0))[0] : null) || state.progress[progressRef(f)];
  if (synced) return synced;
  // A film taken off the disk after a day untouched (server movie-park.js): any new copy starts at the kept place.
  const parked = f.season == null && f.tmdbId != null && (state.parked || []).find((p) => p.tmdbId === Number(f.tmdbId));
  if (parked) return { time: parked.time, duration: parked.duration, at: parked.at };
  // The same for an episode of a show whose files went (the place someone had in it, kept on the server).
  const keptEp = f.season != null && (state.parkedShows || []).find((p) => p.time > 0 && p.season === f.season && p.episode === f.episode
    && (f.show === `tv-${p.tmdbId}` || Number(f.tmdbId) === p.tmdbId));
  if (keptEp) return { time: keptEp.time, duration: keptEp.duration, at: keptEp.at };
  if (viewAsUi.viewing()) return null; // view as: this browser's own resume points aren't theirs
  // doze: Go back (here or on another device) took this resume point away: this browser's own copy goes too
  if (dozeUndone.has(progressRef(f))) { try { localStorage.removeItem(resumeKey(f)); } catch { /* blocked */ } return null; }
  try { return JSON.parse(localStorage.getItem(resumeKey(f))); } catch { return null; }
}
let dozeUndone = new Set();
async function loadProgress() {
  try { const data = await api('/api/me/progress'); state.progress = data.progress || {}; state.parked = data.parked || []; state.parkedShows = data.parkedShows || []; state.finished = data.finished || {}; state.seen = data.seen || {}; state.hidden = data.hidden || {};
    dozeUndone = new Set(dozeUI.load(data.doze)); } catch { /* local copy only */ } // doze: "You dozed off" offers
}

// ---------- My list (watchlist.js; the server downloads everything on it, src/watchlist.js) ----------
const watch = { items: [], autoDownload: false, revision: 0 };
const watchItem = (type, id) => watch.items.find((i) => i.type === type && i.id === Number(id)) || null;
async function loadWatchlist() {
  if (!state.status.search) return;
  try { Object.assign(watch, await api('/api/watchlist')); watch.revision++; } catch { return; }
  refreshWatchViews();
}
// Every place that shows the list: My list buttons in open sheets and on Coming soon cards, Discover's My list row.
function refreshWatchViews() {
  document.querySelectorAll('.watch-box').forEach((box) => box._update?.());
  refreshSavedRow();
  document.querySelectorAll('.cs-save').forEach((b) => b._update?.()); // comingsoon: My list on its cards
  document.querySelectorAll('.ff-pick-save').forEach((b) => b._update?.());
}
// queue: Discover's "Your queue" row follows the queue (added from a title page over it, edited in its sheet).
function refreshQueueRow() {
  const body = $('#discover-body');
  if (state.view !== 'discover' || instantPage() || disc.list || disc.genre || vibesUi.active() || !body.querySelector('.discover-controls')) return;
  const old = body.querySelector('.queue-shelf'), fresh = playQueue.homeRow();
  if (old) old.replaceWith(fresh || '');
  else if (fresh && disc.home?.tab === disc.type && !state.me?.settings?.home?.[disc.type]?.hidden?.includes('queue')) {
    (body.querySelector('.discover-content > .continue-shelf') || body.querySelector('.discover-controls')).after(fresh);
  }
}
function refreshSavedRow() {
  const body = $('#discover-body');
  if (state.view !== 'discover' || instantPage() || disc.list || disc.genre || !body.querySelector('.discover-controls')) return;
  const old = body.querySelector('.saved-shelf'), fresh = savedRow();
  if (old) old.replaceWith(fresh || '');
  else if (fresh) (body.querySelector('.discover-content > .continue-shelf') || body.querySelector('.discover-controls')).after(fresh);
}
async function setWatch(t, flags) {
  const { item } = await api('/api/watchlist', jsonPost({ type: t.type, tmdbId: t.id, ...flags }));
  watch.items = watch.items.filter((i) => !(i.type === t.type && i.id === Number(t.id)));
  if (item) watch.items.unshift(item);
  watch.revision++;
  refreshWatchViews();
  return item;
}
// What adding something to My list sets off: it downloads by itself (when this person may download).
function listToast(item, t) {
  if (!item) return T('Removed from My list');
  if (!watch.autoDownload) return T('Added to My list');
  if (t.type === 'tv') return T('Added to My list. It downloads by itself, and new episodes follow as they air.');
  return item.state === 'got' || matchesFor(t).some((f) => f.done) ? T('Added to My list')
    : T('Added to My list. It downloads by itself once a good copy is out, and you’ll get a notification.');
}
const watchlistToast = (text) => toast(text);
// The My list button (box.save; the title page puts it in its button bar, lead: it's the gold button) and one
// status line under it.
function watchBox(t, { lead = null } = {}) {
  const box = h('div', { class: 'watch-box' });
  let busy = false;
  box.save = h('button', { type: 'button', class: `${lead === 'save' ? 'play-btn action-btn' : 'chip'} watch-toggle`, 'data-act': 'save', onclick: async () => {
    if (busy) return;
    busy = true; box.classList.add('is-busy');
    try {
      const on = Boolean(watchItem(t.type, t.id)?.saved);
      toast(listToast(await setWatch(t, { saved: !on }), t));
    } catch (err) { toast(err.message); } finally { busy = false; box.classList.remove('is-busy'); box._update(); }
  } });
  box.follow = null; // shows on My list are followed (src/watchlist.js)
  box._update = () => {
    if (!box.isConnected && box._drawn) return;
    box._drawn = true;
    const item = watchItem(t.type, t.id);
    const on = Boolean(item?.saved);
    const inLibrary = t.type !== 'tv' && matchesFor(t).some((f) => f.done);
    box.save.classList.toggle('is-on', on); box.save.setAttribute('aria-pressed', String(on));
    box.save.setAttribute('aria-label', on ? T('Remove from My list') : T('Add to My list'));
    box.save.replaceChildren(icon(on ? 'check' : 'plus'), h('span', {}, T('My list')));
    const line = watchStatus(item, { today: todayIso(), autoDownload: watch.autoDownload, inLibrary });
    box.replaceChildren(...[line && h('p', { class: 'watch-status', role: 'status' }, line)].filter(Boolean));
    box.hidden = !line;
  };
  box._update();
  return box;
}

// A followed show's page was opened: its episodes that arrived by themselves aren't news any more.
function markShowSeen(tmdbId) {
  const item = watchItem('tv', tmdbId);
  if (!item?.newEpisodes?.length) return;
  item.newEpisodes = [];
  watch.revision++;
  api('/api/watchlist/seen', jsonPost({ tmdbId })).catch(() => {});
}

// A small menu behind a ⋯ button (a <details>, so it works without script tricks); closes on outside clicks and Escape.
function rowMenu(label, items) {
  // The summary is a 44 px tap area; the visible ⋯ is the span inside it (ebi 12-17: every ⋯ the same).
  const summary = h('summary', { class: 'hit44 row-more-hit', 'aria-label': label, title: label }, h('span', { class: 'row-more-btn', 'aria-hidden': 'true' }, icon('more')));
  const menu = h('details', { class: 'row-more' }, summary, h('div', { class: 'row-menu' },
    items.filter(Boolean).map(([ic, text, run, cls]) => h('button', { type: 'button', class: `row-menu-item ${cls || ''}`.trim(), onclick: (e) => {
      e.stopPropagation();
      menu.open = false;
      run(summary);
    } }, ic, h('span', {}, text)))));
  menu.addEventListener('toggle', () => {
    if (!menu.open) return;
    // Opens upward when there's no room below (a short title page, the last row of a list).
    const list = menu.querySelector('.row-menu');
    list.classList.remove('is-up');
    const box = list.getBoundingClientRect(), floor = Math.min(innerHeight, menu.closest('.sheet')?.getBoundingClientRect().bottom ?? innerHeight);
    if (box.bottom > floor - 8 && box.top - box.height - summary.offsetHeight > 8) list.classList.add('is-up');
    menu.querySelector('.row-menu-item:not([hidden])')?.focus();
  });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { e.stopPropagation(); menu.open = false; summary.focus(); } });
  return menu;
}
// The same actions spelled out as a row of chips where there's room (style.css swaps them for the ⋯ menu on phones).
function rowActions(label, items) {
  const chips = h('div', { class: 'row-actions', role: 'group', 'aria-label': label },
    items.filter(Boolean).map(([ic, text, run, cls]) => h('button', { type: 'button', class: `chip ${cls || ''}`.trim(),
      onclick: (e) => { e.stopPropagation(); run(e.currentTarget); } }, ic.cloneNode(true), h('span', {}, text))));
  return h('div', { class: 'row-tools' }, chips, rowMenu(label, items));
}
document.addEventListener('click', (e) => { for (const m of document.querySelectorAll('details.row-more[open], details.season-menu[open]')) if (!m.contains(e.target)) m.open = false; });

// ---------- Download to phone (travel.js; the server makes the copies, src/travel.js) ----------
// Small MP4s to watch offline: Small (480p) or Standard (720p), or the file at full quality.
// The picker sheet shows one video's choices, a season's, or your list ("For your phone").
const travelView = { items: [], loaded: false, open: null }; // open: () => redraw the picker while it shows travel
async function loadTravel() {
  try { travelView.items = (await api('/api/travel')).items; travelView.loaded = true; } catch { return; }
  travelView.open?.();
  if (state.view === 'library') renderLibrary();
}
function travelOverlay(opener, draw) {
  travelView.open = draw;
  draw();
  if ($('#picker').hidden || !$('#picker').classList.contains('open')) {
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { travelView.open = null; opener?.focus({ preventScroll: true }); }));
  }
}
// The iPhone home-screen app can't download anything and isn't signed in in Safari (ebi 2026-12-14): it opens the
// signed link (saveUrl, src/server.js handleSave) in Safari, which downloads it to Files. Copy link in case it doesn't.
function travelLink(url, label = T('Download'), saveUrl = null, cls = 'chip travel-get') {
  if (!iosHomeScreen() || !saveUrl) return h('a', { class: cls, href: url, download: '', onclick: () => savedWhere() }, icon('download'), label);
  const full = new URL(saveUrl, location.origin).href;
  return h('span', { class: 'travel-safari' },
    h('a', { class: cls, href: `x-safari-${full}` }, icon('download'), T('Download in Safari')),
    h('button', { type: 'button', class: 'chip', onclick: async () => {
      try { await navigator.clipboard.writeText(full); toast(T('Link copied. Paste it in Safari to download.')); } catch { toast(full); }
    } }, T('Copy link')));
}
// Where the file ends up (people downloaded a copy and couldn't find it, or couldn't play it from Files).
function savedWhere() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  if (ios) toast(T('Downloading to Files › Downloads. Open it there to watch, or Share › Save Video to keep it in Photos.'), 7000);
  else if (/Android/.test(ua)) toast(T('Downloading. When it’s done, open it from the notification or Files › Downloads.'), 7000);
}
// Asked for on a computer: a code the phone's camera scans to download the copy there, no sign-in needed.
async function travelQr(item, back) {
  let data = null, error = null;
  const code = () => { const box = h('div', { class: 'travel-qr' }); box.innerHTML = data.svg; return box; }; // our own SVG
  const draw = () => $('#picker-body').replaceChildren(
    h('h2', { id: 'picker-title' }, T('Download on your phone')),
    h('p', { class: 'muted picker-sub' }, item.title),
    data ? code() : h('p', { class: 'searching', role: 'status' }, error || T('Making the code…')),
    h('p', { class: 'muted travel-note' }, T('Point your phone’s camera at the code and open the link: the copy downloads straight to the phone. The code works for {0} hours.', data?.hours || 12)),
    h('button', { type: 'button', class: 'retry', onclick: back }, T('Back')));
  travelOverlay(null, draw);
  try { data = await api(`/api/travel/qr/${encodeURIComponent(item.key)}`); } catch (err) { error = err.message; }
  if (travelView.open === draw) draw();
}
const travelQrButton = (item, back) => !touchDevice() && item.key && h('button', { type: 'button', class: 'chip', title: T('Show a code to scan with your phone'), onclick: () => travelQr(item, back) }, icon('phone'), T('To my phone'));
// Anime with an English dub: a phone copy is either the dub, or the original audio with the subtitles drawn into the
// picture (ebi 2026-12-14: say which one you're getting). The pick is remembered for the anime, like the player's.
function travelAudioPick(choice, onPick) {
  return h('div', { class: 'travel-audio' },
    segmented([['dub', T('Dub')], ['sub', T('Sub')]], choice, onPick, T('Audio')),
    h('p', { class: 'muted travel-audio-note' }, choice === 'dub'
      ? T('English audio, no subtitles on the picture. The original audio comes along as a second track.')
      : T('Original audio with English subtitles burned into the picture.')));
}
async function askTravel(items, quality, btn, audio = null) {
  if (btn) btn.disabled = true;
  try {
    travelView.items = (await api('/api/travel', jsonPost({ items, quality, ...(audio ? { audio } : {}) }))).items;
    travelView.loaded = true;
    return true;
  } catch (err) { toast(err.message); return false; } finally { if (btn) btn.disabled = false; }
}
function travelProgress(item) {
  return item.state === 'making' && h('div', { class: 'resume-track travel-track', role: 'progressbar', 'aria-valuenow': item.percent ?? 0, 'aria-valuemin': 0, 'aria-valuemax': 100 },
    h('i', { style: `width:${item.percent ?? 0}%` }));
}

// "English" for "en", in the page's language.
function subLanguage(code) {
  try { return new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }).of(code) || code; } catch { return code; }
}
// ---- The Download to phone sheets (ebi 2026-12-14: "premium, used every day"): pick a size on a card, one big button
// does the rest and turns into the progress of your copy. Shared by one video, a season and a still-downloading episode.
const TRAVEL_NOTES = { small: 'For a phone screen', standard: 'Sharp on a tablet or laptop', full: 'Full picture, subtitles drawn in' };
function travelSizeNote(quality, choice) {
  if (quality === 'full' && choice === 'dub') return T('Full picture, English audio');
  return TRAVEL_NOTES[quality] ? T(TRAVEL_NOTES[quality]) : '';
}
function travelBadge(state, item) {
  const words = { ready: T('Ready'), making: item?.percent != null ? `${item.percent}%` : T('Making'), queued: T('In line'), waiting: T('Waiting'), failed: T('Failed') }[state];
  return words ? h('span', { class: `travel-badge is-${state}` }, words) : '';
}
// One size: a radio card.
function travelSizeCard({ quality, label, height, meta, badge, selected, onPick }) {
  return h('button', { type: 'button', role: 'radio', class: 'travel-size', 'aria-checked': String(selected), onclick: onPick },
    h('span', { class: 'travel-size-head' },
      h('b', {}, T(label)),
      quality === 'standard' ? h('span', { class: 'travel-size-rec' }, T('Recommended')) : '',
      h('span', { class: 'travel-size-res' }, `${height}p`)),
    h('span', { class: 'travel-size-meta' }, meta.filter(Boolean).join(' · ')),
    badge || '');
}
// The big button under the cards, for the picked size's state. `act` has make() and cancel().
function travelAction(item, act) {
  const cancel = () => h('button', { type: 'button', class: 'travel-cancel', onclick: (e) => { e.currentTarget.disabled = true; act.cancel(); } }, T('Cancel'));
  const hint = (text) => h('p', { class: 'travel-hint' }, text);
  switch (item.state) {
    case 'ready': return h('div', { class: 'travel-action' },
      travelLink(item.url, item.size ? T('Download · {0}', fmtBytes(item.size)) : T('Download'), item.saveUrl, 'btn-primary stroke-icon travel-primary'),
      travelQrButton(item, act.back) || '',
      hint(T('It plays offline in your phone’s own video player.')));
    case 'making': return h('div', { class: 'travel-action' },
      h('div', { class: 'travel-progress', role: 'progressbar', 'aria-valuenow': item.percent ?? 0, 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('i', { style: `width:${Math.max(2, item.percent ?? 0)}%` }),
        h('span', {}, [item.percent != null ? T('Making your copy… {0}%', item.percent) : T('Making your copy…'), item.eta ? timeLeft(item.eta) : ''].filter(Boolean).join(' · '))),
      cancel(), hint(T('You can close this. With notifications on, you’ll hear when it’s ready.')));
    case 'queued': case 'waiting': return h('div', { class: 'travel-action' },
      h('div', { class: 'travel-progress is-waiting', role: 'status' }, h('span', {}, item.step || stateWords(item))),
      cancel(), hint(T('You can close this. With notifications on, you’ll hear when it’s ready.')));
    case 'failed': return h('div', { class: 'travel-action' },
      h('p', { class: 'travel-error', role: 'alert' }, item.error || T('Couldn’t make it')),
      h('button', { type: 'button', class: 'btn-primary stroke-icon travel-primary', onclick: (e) => { e.currentTarget.disabled = true; act.make(); } }, T('Try again')));
    default: return h('div', { class: 'travel-action' },
      h('button', { type: 'button', class: 'btn-primary stroke-icon travel-primary', onclick: (e) => { e.currentTarget.disabled = true; act.make(); } },
        icon('download'), item.readyNow ? T('Get it now') : act.makeLabel || T('Make my copy')),
      hint(item.readyNow ? T('Already made, so it’s ready straight away.') : act.hint || T('Made on the server in a few minutes. You can close this meanwhile.')));
  }
}
const travelMinutes = (secs) => secs ? T('{0} min', Math.max(1, Math.round(secs / 60))) : '';

// Keep in Lilin (keep.js): the part of the sheet that saves a copy inside the browser.
const keep = createKeep({ h, icon, toast, fmtBytes, api, jsonPost: (body) => jsonPost(body), me: () => state.me, redraw: () => travelView.open?.(), languageName: subLanguage });

function openTravel(file, opener) {
  const f = { ...file, kind: file.kind || 'lib' };
  const id = mediaId(f), title = travelTitle(f);
  let data = null, error = null, audio = null, picked = null;
  const base = `/api/media/${f.kind}/${encodeURIComponent(id)}/travel`;
  const fetchOptions = async () => {
    try { data = await api(audio ? `${base}?audio=${audio}` : base); error = null; } catch (err) { error = err.message; }
    if (travelView.open === draw) draw();
  };
  const remove = async (quality) => {
    try { travelView.items = (await api('/api/travel/remove', jsonPost({ kind: f.kind, id, quality }))).items; } catch (err) { toast(err.message); }
    fetchOptions();
  };
  function draw() {
    const choice = data?.audio?.available ? data.audio.choice : null;
    // Your copy of each size (Dub and Sub are separate copies); the sheet's own numbers where your list has none yet.
    const items = (data?.qualities || []).map((q) => {
      const mine = travelView.items.find((i) => i.kind === f.kind && i.id === id && i.quality === q.quality && (!choice || Boolean(i.dub) === (choice === 'dub')));
      return mine ? { ...q, ...mine, estimate: mine.estimate || q.estimate } : { ...q, state: 'none', readyNow: q.state === 'ready' };
    });
    const rank = { ready: 0, making: 1, queued: 2, failed: 3 };
    const mineFirst = items.filter((i) => i.state in rank).sort((a, b) => rank[a.state] - rank[b.state])[0];
    if (!items.some((i) => i.quality === picked)) picked = (mineFirst || items.find((i) => i.quality === 'standard') || items[0])?.quality || null;
    const item = items.find((i) => i.quality === picked);
    const more = data && h('details', { class: 'travel-more' },
      h('summary', { class: 'muted' }, data.original.subsOutside ? T('Original file and subtitles (for VLC and the like)')
        : [T('The original file, ready now'), data.original.size && fmtBytes(data.original.size)].filter(Boolean).join(' · ')),
      h('ul', { class: 'rows travel-list' }, extraRows()));
    function extraRows() {
      return [h('li', { class: 'row travel-row' },
        h('div', { class: 'row-text' },
          h('div', { class: 'row-title' }, data.original.subsOutside ? T('Original file') : T('Full quality')),
          h('div', { class: 'row-meta' }, [data.original.size && fmtBytes(data.original.size), T('The file as it is, ready now'),
            data.original.subsOutside && T('No subtitles: only for players that load an .srt')].filter(Boolean).map((t) => h('span', {}, t)))),
        h('div', { class: 'row-actions' }, travelLink(data.original.url, undefined, data.original.saveUrl))),
      // The subtitles on their own: for players that can't show the copy's own track (Windows Media Player, ebi 2026-12-14).
      data.subs?.length > 0 ? h('li', { class: 'row travel-row' },
        h('div', { class: 'row-text' },
          h('div', { class: 'row-title' }, T('Subtitles')),
          h('div', { class: 'row-meta' }, h('span', {}, T('An .srt file, for a player that doesn’t show them (Import subtitle file)')))),
        h('div', { class: 'row-actions' }, data.subs.map((sub) => h('a', { class: 'chip travel-get', href: sub.url, download: '' }, icon('download'), subLanguage(sub.lang))))) : ''];
    }
    $('#picker-body').replaceChildren(
      h('h2', { id: 'picker-title' }, T('Download to phone')),
      h('p', { class: 'muted picker-sub' }, [title, travelMinutes(data?.duration)].filter(Boolean).join(' · ')),
      choice ? travelAudioPick(choice, (key) => { audio = key; data = { ...data, audio: { ...data.audio, choice: key } }; draw(); fetchOptions(); }) : '',
      !data ? h('p', { class: 'searching', role: 'status' }, error || T('Working out the sizes…'))
        : h('div', { class: 'travel-sizes', role: 'radiogroup', 'aria-label': T('Size') }, items.map((i) => travelSizeCard({
          quality: i.quality, label: i.label, height: i.height, selected: i.quality === picked, onPick: () => { picked = i.quality; draw(); },
          meta: [sizeWords(i, fmtBytes), travelSizeNote(i.quality, choice)],
          badge: travelBadge(i.state, i) || (i.readyNow ? travelBadge('ready', i) : '') }))),
      item ? travelAction(item, {
        make: async () => { if (await askTravel([{ kind: f.kind, id, title }], item.quality, null, choice)) fetchOptions(); else draw(); },
        cancel: () => remove(item.quality),
        back: () => travelOverlay(opener, draw),
      }) : '',
      data ? keep.section({ kind: f.kind, id, dub: choice === 'dub', subs: data.subs, duration: data.duration,
        item: travelView.items.find((i) => i.kind === f.kind && i.id === id && i.quality === keep.quality() && (!choice || Boolean(i.dub) === (choice === 'dub'))),
        make: async () => { await askTravel([{ kind: f.kind, id, title }], keep.quality(), null, choice); draw(); } }) : '',
      more || '',
      travelView.items.length > 0 ? h('button', { type: 'button', class: 'retry travel-all', onclick: () => openTravelList() }, T('All phone copies')) : '');
  }
  travelOverlay(opener, draw);
  if (!travelView.loaded) loadTravel();
  fetchOptions();
}

// Small and Standard for sheets without a file to measure yet (a season, a still-downloading episode).
const TRAVEL_SIZES = [{ quality: 'small', label: 'Small', height: 480, per: 'About 230 MB per half hour' }, { quality: 'standard', label: 'Standard', height: 720, per: 'About 520 MB per half hour' }];

// A whole season in one go: pick a size, then the list shows each episode as it's made.
function openTravelSeason(files, label, opener) {
  const items = files.map((f) => ({ kind: 'lib', id: f.id, title: travelTitle(f) }));
  // Dub or sub, read from one dubbed episode (the server falls back to the plain copy where an episode has no dub).
  let choice = null, picked = 'standard';
  const dubbed = files.find((f) => isDubbedCopy(f));
  if (dubbed) {
    api(`/api/media/lib/${encodeURIComponent(dubbed.id)}/travel`).then((d) => {
      if (d?.audio?.available && !choice) { choice = d.audio.choice; if (travelView.open === draw) draw(); }
    }).catch(() => {});
  }
  function draw() {
    const n = items.length;
    $('#picker-body').replaceChildren(
      h('h2', { id: 'picker-title' }, T('Season to phone')),
      h('p', { class: 'muted picker-sub' }, n === 1 ? T('{0} · {1} episode', label, n) : T('{0} · {1} episodes', label, n)),
      choice ? travelAudioPick(choice, (key) => { choice = key; draw(); }) : '',
      h('div', { class: 'travel-sizes', role: 'radiogroup', 'aria-label': T('Size') }, TRAVEL_SIZES.map((s) => travelSizeCard({
        ...s, selected: s.quality === picked, onPick: () => { picked = s.quality; draw(); }, meta: [T(s.per), travelSizeNote(s.quality, choice)] }))),
      travelAction({ state: 'none' }, {
        makeLabel: n === 1 ? T('Make 1 episode') : T('Make {0} episodes', n),
        hint: T('Episodes are made one at a time. Each gets its own Download button in the list when it’s ready.'),
        make: async () => { if (await askTravel(items, picked, null, choice)) openTravelList(); else draw(); },
      }));
  }
  travelOverlay(opener, draw);
}

// An episode (or a film) that's still downloading: pick a size now, the server makes the copy as soon as it lands
// (ebi 2026-12-14; films: David 2026-12-16).
// fetch: the download command for one that isn't on Lilin at all: the server gets it first, then makes the copy.
function openTravelWait({ film = false, show, tmdbId, season, episode, title, fetch = null }, opener) {
  let picked = null, error = null;
  const redraw = () => { if (travelView.open === draw) draw(); };
  const dropWait = async (item) => { travelView.items = (await api('/api/travel/remove', jsonPost({ kind: item.kind, id: item.id, quality: item.quality }))).items; };
  function draw() {
    const waiting = (q) => travelView.items.find((i) => i.kind === 'wait' && i.title === title && i.quality === q);
    picked ||= TRAVEL_SIZES.find((s) => waiting(s.quality))?.quality || 'standard';
    // Once it's here the wait turns into a real copy with the same title: the sheet follows it to Download.
    const mine = waiting(picked) || travelView.items.find((i) => i.kind !== 'wait' && i.title === title && i.quality === picked);
    $('#picker-body').replaceChildren(
      h('h2', { id: 'picker-title' }, T('Download to phone')),
      h('p', { class: 'muted picker-sub' }, title),
      h('div', { class: 'travel-sizes', role: 'radiogroup', 'aria-label': T('Size') }, TRAVEL_SIZES.map((s) => travelSizeCard({
        ...s, selected: s.quality === picked, onPick: () => { picked = s.quality; draw(); }, meta: [T(s.per), T(TRAVEL_NOTES[s.quality])],
        badge: waiting(s.quality) ? travelBadge('waiting') : '' }))),
      travelAction(mine ? mine.kind !== 'wait' ? mine : { ...mine, state: 'waiting', step: fetch && downloadCommands.get(commandKey(fetch))?.busy ? T('Finding the best copy…') : null }
        : error ? { state: 'failed', error } : { state: 'none' }, {
        makeLabel: fetch ? T('Download it and make my copy') : T('Make it when it’s downloaded'),
        hint: fetch ? T('It isn’t on Lilin yet, so the server downloads it first and then makes your copy. You can close this (with notifications on, you’ll hear when it’s ready).')
          : film ? T('This film is still downloading. The server makes your copy as soon as it’s here (with notifications on, you’ll hear when it’s ready).')
          : T('This episode is still downloading. The server makes your copy as soon as it’s here (with notifications on, you’ll hear when it’s ready).'),
        make: async () => {
          error = null;
          try { travelView.items = (await api('/api/travel/wait', jsonPost({ film, show, tmdbId, season, episode, title, quality: picked }))).items; travelView.loaded = true; } catch (err) { toast(err.message); return redraw(); }
          if (!fetch) return redraw();
          // The wait is saved first, so closing Lilin while the server searches loses nothing. Nothing found: no wait left behind.
          const run = runDownloadCommand(fetch);
          redraw();
          const result = commandResult(await run);
          if (result?.retry) {
            error = result.text || T('Couldn’t make it');
            for (const item of travelView.items.filter((i) => i.kind === 'wait' && i.title === title)) await dropWait(item).catch(() => {});
          }
          redraw();
        },
        cancel: async () => {
          try { await dropWait(mine); } catch (err) { toast(err.message); }
          redraw();
        },
      }),
      travelView.items.length > 0 ? h('button', { type: 'button', class: 'retry travel-all', onclick: () => openTravelList() }, T('All phone copies')) : '');
  }
  travelOverlay(opener, draw);
  if (!travelView.loaded) loadTravel();
}

// Phone copies as rows, with Download buttons as copies finish: in the For your phone sheet and House › Downloads.
function travelRows(items, redraw) {
  return items.map((item) => h('li', { class: 'row travel-row' },
    h('div', { class: 'row-text' },
      h('div', { class: 'row-title' }, item.title),
      h('div', { class: `row-meta${item.state === 'failed' ? ' is-error' : ''}` }, [item.label && T(item.label), item.dub && T('Dub'), sizeWords(item, fmtBytes), stateWords(item),
        item.downloadedAt && T('Downloaded')].filter(Boolean).map((t) => h('span', {}, t))),
      travelProgress(item)),
    h('div', { class: 'row-actions' },
      (item.state === 'failed' || item.state === 'none') && item.kind !== 'wait' && h('button', { type: 'button', class: 'chip', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { travelView.items = (await api('/api/travel/again', jsonPost({ kind: item.kind, id: item.id, quality: item.quality }))).items; } catch (err) { toast(err.message); }
        redraw();
      } }, item.state === 'failed' ? T('Try again') : T('Make again')),
      item.url && travelLink(item.url, undefined, item.saveUrl),
      item.url && travelQrButton(item, () => openTravelList()),
      h('button', { type: 'button', class: 'cast-btn del-btn', title: T('Remove'), 'aria-label': T('Remove {0} ({1}) from your phone list', item.title, item.label), onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { travelView.items = (await api('/api/travel/remove', jsonPost({ kind: item.kind, id: item.id, quality: item.quality }))).items; } catch (err) { toast(err.message); }
        redraw();
        if (state.view === 'library') renderLibrary();
      } }, icon('trash')))));
}
// Everything you asked for, with Download buttons as copies finish.
function openTravelList(opener) {
  function draw() {
    const items = travelOrder(travelView.items);
    $('#picker-body').replaceChildren(
      h('h2', { id: 'picker-title' }, T('For your phone')),
      h('p', { class: 'muted picker-sub' }, travelSummary(items, items.length === 1 ? T('1 copy') : T('{0} copies', items.length)) || T('Nothing yet. Open a film or episode and choose Download to phone.')),
      h('ul', { class: 'rows travel-list' }, travelRows(items, draw)),
      ...(items.length ? [h('p', { class: 'muted travel-note' }, T('Removing one here doesn’t touch the copy already on your phone. Copies leave the server a week after you last download them.'))] : []));
  }
  travelOverlay(opener, draw);
  loadTravel();
}

// ---------- Discover ----------
let searchCtrl;
const disc = { type: 'all', genre: null, sort: 'popular', list: null, genres: null, cache: new Map() };
const TYPE_LABELS = [['all', T('All')], ['movie', T('Films')], ['tv', T('Shows')], ['anime', T('Anime')], ['drama', T('Asian drama')], ['docs', T('Documentaries')]];
// Types the Instant page has no filter of its own for (it shows everything instead).
const allOnInstant = (type) => (['docs', 'anime', 'drama'].includes(type) ? 'all' : type);
const SORT_LABELS = [['popular', T('Popular')], ['rating', T('Top rated')], ['newest', T('Newest')]];

async function cachedApi(url, signal) {
  if (disc.cache.has(url)) return disc.cache.get(url);
  const data = await api(url, { signal });
  disc.cache.set(url, data);
  if (disc.cache.size > 60) disc.cache.delete(disc.cache.keys().next().value);
  return data;
}

// ---- Instant: what's on the server plays at once (play first: there is no library to browse) ----
// Everything here, yours or anyone's, as Discover titles: films by TMDB id (or name and year), shows by their TMDB id.
// Kept until the library changes. instantKey(t) says whether a card's title is one of them.
const instantCache = { library: null, server: null, list: [], keys: new Set() };
function instantTitles() {
  if (instantCache.library === state.library && instantCache.server === state.server) return instantCache.list;
  const films = new Map(), shows = new Map(), keys = new Set(), dubbed = new Set();
  const added = (f) => f.addedAt || f.added || 0;
  for (const f of [...state.library, ...state.server]) {
    if (f.season != null || f.show) {
      const id = /^tv-(\d+)$/.exec(String(f.show || ''))?.[1];
      if (!id) continue;
      if (f.hasDub) dubbed.add(`tv:${id}`);
      const x = shows.get(id) || { added: 0, episodes: 0 };
      x.added = Math.max(x.added, added(f)); x.episodes++;
      shows.set(id, x);
      continue;
    }
    if (f.movieAmbiguous || (!f.tmdbId && !f.filmTitle)) continue;
    const key = f.tmdbId ? `movie:${f.tmdbId}` : `name:${norm(f.filmTitle)}:${f.year || ''}`;
    if (f.hasDub && f.tmdbId) dubbed.add(key);
    const old = films.get(key);
    if (old) { old.added = Math.max(old.added, added(f)); continue; }
    films.set(key, { added: added(f), t: { type: 'movie', id: f.tmdbId ?? null, title: f.filmTitle || f.title, year: f.year, poster: f.poster,
      backdrop: f.backdrop, rating: f.rating, overview: f.overview } });
  }
  const list = [...films.values()];
  for (const s of state.libraryShows) {
    const id = s.tmdbId != null ? String(s.tmdbId) : /^tv-(\d+)$/.exec(String(s.id || ''))?.[1];
    const x = id && shows.get(id);
    if (!x) continue;
    list.push({ added: x.added, t: { type: 'tv', id: Number(id), title: s.title, year: s.year, poster: s.poster, backdrop: s.backdrop, overview: s.overview } });
  }
  for (const { t } of list) if (t.id != null) keys.add(`${t.type}:${t.id}`);
  list.sort((a, b) => b.added - a.added);
  Object.assign(instantCache, { library: state.library, server: state.server, list, keys, dubbed });
  return list;
}
const instantKey = (t) => t?.id != null && (t.type === 'movie' || t.type === 'tv') && (instantTitles(), instantCache.keys.has(`${t.type}:${t.id}`));
// On a card, the billboard or a peek: a small lightning mark when it plays at once. SVT Play titles match by name.
function isInstant(t) {
  if (!t) return false;
  if (t.type === 'svt') { const n = norm(t.title); return [...state.library, ...state.server].some((f) => norm(f.filmTitle || f.title) === n); }
  return instantKey(t) || (t.id == null && matchesFor(t).some((f) => f.done));
}
// An anime with an English track on the server (dual audio, a grafted dub or English found in the file): DUB on its card.
const hasDubOnServer = (t) => t?.id != null && (t.type === 'movie' || t.type === 'tv') && (instantTitles(), Boolean(instantCache.dubbed?.has(`${t.type}:${t.id}`)));
const dubMark = (t) => (hasDubOnServer(t) ? h('span', { class: 'dub-mark', title: T('English dub'), 'aria-label': T('English dub') }, T('Dub')) : null);
function ownershipBadge(t, { words = false } = {}) {
  if (!isInstant(t)) return null;
  return h('span', { class: `instant-mark${words ? ' has-words' : ''}`, title: T('Plays instantly'), 'aria-label': words ? null : T('Plays instantly') },
    icon('bolt'), words && h('span', {}, T('Plays instantly')));
}

// Posters fade in from their own colour: a card starts as a block of its poster's main colour (worked out once, the
// first time the poster loads, and remembered on this device) and crossfades into the picture, instead of grey
// boxes popping in. TMDB posters get their colour via rememberTone; other art just fades in.
const TONE_KEY = 'lilin.posterTones';
let tones = null, toneSave = 0;
const toneStore = () => (tones ||= (() => { try { return JSON.parse(localStorage.getItem(TONE_KEY)) || {}; } catch { return {}; } })());
const tmdbArt = (url) => /^https:\/\/image\.tmdb\.org\/t\/p\//.test(url);
const toneId = (url) => String(url).replace(/^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\//, '');
const posterTone = (url) => (tmdbArt(url) ? toneStore()[toneId(url)] || null : null);
// The colour is read from TMDB's tiny w92 copy through /api/art (same origin), never from the poster itself:
// a crossorigin poster fails outright on iPhones (Safari's cache), which left "?" boxes on every card.
function rememberTone(url) {
  const store = toneStore(), id = toneId(url);
  if (store[id] || !/^[A-Za-z0-9_-]{4,64}\.(jpg|png)$/.test(id)) return;
  const img = new Image();
  img.onload = () => sampleTone(store, id, img);
  img.src = `/api/art?path=${encodeURIComponent(`/t/p/w92/${id}`)}`;
}
function sampleTone(store, id, img) {
  try {
    const c = document.createElement('canvas'); c.width = 6; c.height = 9;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 6, 9);
    const d = g.getImageData(0, 0, 6, 9).data, n = d.length / 4, sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; }
    store[id] = `#${sum.map((v) => Math.round(v / n * 0.82).toString(16).padStart(2, '0')).join('')}`;
  } catch { return; }
  clearTimeout(toneSave);
  toneSave = setTimeout(() => {
    const keys = Object.keys(store);
    for (const k of keys.slice(0, Math.max(0, keys.length - 1500))) delete store[k]; // the newest 1500 posters
    try { localStorage.setItem(TONE_KEY, JSON.stringify(store)); } catch { /* full: next time */ }
  }, 2000);
}
// A poster's colour as a promise (ticket stubs on profiles): remembered, or read now from the tiny copy.
function toneFor(url) {
  const known = posterTone(url);
  if (known || !tmdbArt(url)) return Promise.resolve(known);
  const store = toneStore(), id = toneId(url);
  if (!/^[A-Za-z0-9_-]{4,64}\.(jpg|png)$/.test(id)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { sampleTone(store, id, img); resolve(store[id] || null); };
    img.onerror = () => resolve(null);
    img.src = `/api/art?path=${encodeURIComponent(`/t/p/w92/${id}`)}`;
  });
}
function toneArt(url, tone) {
  const tmdb = tmdbArt(url);
  const img = h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', class: 'tone-art',
    onload: () => {
      img.classList.add('is-in');
      if (tmdb && !tone) (window.requestIdleCallback || setTimeout)(() => rememberTone(url));
    },
    onerror: () => img.classList.add('is-in') });
  if (img.complete && img.naturalWidth) img.classList.add('is-in', 'is-instant'); // already in memory: no fade
  return img;
}

// SVT Play's art is wide and comes without posters, so its cards are wide and carry its name.
const isSeries = (t) => t.type === 'tv' || t.kind === 'series';
// The rating sits in the caption, not on the art, so it never fights the status badge on small cards.
function titleCard(t) {
  const svt = t.type === 'svt';
  const art = svt ? t.wide || t.poster : t.poster;
  const tone = art ? posterTone(art) : null;
  const button = h('button', { class: `title-card${svt ? ' is-wide' : ''}`, onclick: (e) => { if (peek.swallow(e)) return; openDetails(t, e.currentTarget); } },
    h('div', { class: 'poster', style: tone ? `--tone:${tone}` : null },
      art
        ? toneArt(art, tone)
        : h('div', { class: 'poster-fallback' }, t.title),
      ownershipBadge(t),
      dubMark(t),
      t.fresh && h('span', { class: 'new-badge' }, freshTag(t.fresh)),
      svt && h('span', { class: 'svt-mark' }, 'SVT Play')),
    h('div', { class: 'name' }, t.title),
    // Narrow grid cards drop the Film/Series word (style.css) so the rating always fits.
    t.fresh ? h('div', { class: 'sub' }, freshLine(t.fresh),
      t.rating ? h('span', { class: 'star', 'aria-label': T('Rated {0} out of 10', fmtRating(t.rating)) }, ` · ★ ${fmtRating(t.rating)}`) : null)
    : h('div', { class: 'sub' }, t.year ? String(t.year) : '',
      h('span', { class: t.year ? 'kind' : null }, `${t.year ? ' · ' : ''}${isSeries(t) ? T('Series') : T('Film')}`),
      t.rating ? h('span', { class: 'star', 'aria-label': T('Rated {0} out of 10', fmtRating(t.rating)) }, ` · ★ ${fmtRating(t.rating)}`) : null));
  button._title = t; // peek.js: the preview on hover or long press
  return h('li', {}, button);
}
// New episodes this week (src/new-episodes.js): what just came out. The tag: New season / New series for a month,
// New episode for a week; the line under the card: "S3 · E5 · 2 days ago".
const freshTag = (f) => (f.kind === 'series' ? T('New series') : f.kind === 'season' ? T('New season') : T('New episode'));
function freshLine(f) {
  const days = Math.round((Date.parse(`${isoToday()}T00:00:00Z`) - Date.parse(`${f.date}T00:00:00Z`)) / 86400000);
  const when = days <= 0 ? T('today') : days === 1 ? T('yesterday') : T('{0} days ago', days);
  return `S${f.season} · E${f.episode} · ${when}`;
}
// An episode that aired in the last week gets a New tag in the season list.
const freshEpisode = (airDate) => /^\d{4}-\d{2}-\d{2}$/.test(airDate || '') && airDate <= isoToday()
  && Date.parse(`${isoToday()}T00:00:00Z`) - Date.parse(`${airDate}T00:00:00Z`) <= 7 * 86400000;
const newMark = () => h('span', { class: 'ep-new' }, T('New'));
const titleGrid = (items) => h('ul', { class: 'grid' }, items.map(titleCard));

const genreNames = (t) => (disc.genres || [])
  .filter((g) => t.genres?.includes(t.type === 'tv' ? g.tv : g.movie))
  .map((g) => g.name).slice(0, 2);
const genreFits = (g) => (disc.type === 'movie' ? g.movie : disc.type === 'tv' ? g.tv : disc.type === 'docs' ? false
  : disc.type === 'anime' ? Boolean(g.movie || g.tv) && g.movie !== 16 // anime: all of it is Animation already
  : disc.type === 'drama' ? Boolean(g.movie || g.tv) && g.movie !== 16 && g.movie !== 99 : g.movie || g.tv); // Asian drama: live action

function segmented(options, value, onPick, label) {
  return h('div', { class: 'segmented', role: 'group', 'aria-label': label },
    options.map(([key, text]) => h('button', {
      type: 'button', 'aria-pressed': String(key === value), onclick: () => onPick(key),
    }, text)));
}

// Discover home keeps your place: opening a mood, genre, documentary category or See all remembers how far down the
// page you were and how far along each row, and coming back (‹ Discover) puts you there again. Rows fill in after
// the page draws, so it keeps placing you for a few seconds, and stops the moment you scroll or tap yourself.
let discSpot = null, discRestore = null;
const discoverAtHome = () => state.view === 'discover' && !instantPage() && !vibesUi.active() && !disc.list && !disc.genre
  && !(disc.type === 'docs' && documentaries.inCategory());
// Each row by its name (the nth row of that name when two share one).
function discoverRows() {
  const seen = new Map();
  return [...$('#discover-body').querySelectorAll('.shelf-items')].map((el) => {
    const name = el.closest('section[aria-label]')?.getAttribute('aria-label') || el.getAttribute('aria-label') || '';
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    return [`${name}#${n}`, el];
  });
}
function leaveDiscoverHome() {
  if (!discoverAtHome()) return;
  const rows = Object.fromEntries(discoverRows().filter(([, el]) => el.scrollLeft > 0).map(([key, el]) => [key, el.scrollLeft]));
  // The row nearest the top of the screen anchors the place: rows above it can still be filling in on the way back.
  const top = [...$('#discover-body').querySelectorAll('.shelf[aria-label]')].find((el) => el.getBoundingClientRect().bottom > 0);
  const anchor = top && { name: top.getAttribute('aria-label'), at: top.getBoundingClientRect().top };
  discSpot = { type: disc.type, y: window.scrollY, rows, anchor: window.scrollY > 0 ? anchor : null };
}
function restoreDiscoverHome() {
  discRestore?.();
  const spot = discSpot;
  discSpot = null;
  if (!spot || spot.type !== disc.type || (spot.y <= 0 && !Object.keys(spot.rows).length)) return;
  const rows = new Map(Object.entries(spot.rows));
  let still = 0, timer = 0;
  const stop = () => {
    clearInterval(timer);
    for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.removeEventListener(e, stop, true);
    if (discRestore === stop) discRestore = null;
  };
  const step = () => {
    if (!discoverAtHome()) return stop();
    for (const [key, el] of discoverRows()) {
      const want = rows.get(key);
      if (want == null) continue;
      if (Math.abs(el.scrollLeft - want) > 4) el.scrollTo({ left: want, behavior: 'instant' });
      if (Math.abs(el.scrollLeft - want) <= 4) rows.delete(key);
    }
    const anchor = spot.anchor && [...$('#discover-body').querySelectorAll('.shelf[aria-label]')].find((el) => el.getAttribute('aria-label') === spot.anchor.name);
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const target = Math.max(0, Math.min(max, anchor ? window.scrollY + anchor.getBoundingClientRect().top - spot.anchor.at : spot.y));
    if (Math.abs(window.scrollY - target) > 1) { window.scrollTo({ top: target, behavior: 'instant' }); still = 0; } else still++;
    if (still >= 6 && !rows.size && (anchor || !spot.anchor)) stop(); // in place and nothing moved for a moment
  };
  for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(e, stop, { capture: true, passive: true });
  timer = setInterval(step, 80);
  setTimeout(stop, 4000);
  discRestore = stop;
  requestAnimationFrame(step);
}

function pickDiscover(changes) {
  if (changes.genre) leaveDiscoverHome();
  // On For you, All · Films · Shows · Anime · Asian drama switch For you itself instead of dropping you on that tab's home.
  const keep = changes.type && changes.type !== 'docs' && disc.list?.key === 'for-you' ? disc.list : null;
  Object.assign(disc, changes, { list: keep });
  documentaries.reset();
  vibesUi.reset(); // vibes
  if (disc.genre && !genreFits(disc.genre)) disc.genre = null;
  window.scrollTo({ top: 0 });
  renderDiscover();
}
// The one control row, on every width: All · Films · Shows · Anime · Documentaries, then Genres, which opens the genre chips
// under the row. A picked genre turns the chip into "Comedy ✕". In the page flow under the billboard and Right now;
// everything above it is yours and unfiltered, everything below follows it.
function discoverControls() {
  const pick = pickDiscover;
  const open = Boolean(disc.genresOpen && !disc.genre);
  const chips = h('div', { class: 'genre-chips', id: 'genre-chips', role: 'group', 'aria-label': T('Genre'), hidden: !open },
    (disc.genres || []).filter(genreFits).map((g) => h('button', { type: 'button', class: 'chip', onclick: () => pick({ genre: g, genresOpen: false }) }, g.name)));
  const toggle = disc.genre
    ? h('button', { type: 'button', class: 'chip genres-toggle', 'aria-pressed': 'true', 'aria-label': T('{0}: show all genres', disc.genre.name), onclick: () => pick({ genre: null }) },
      h('span', {}, disc.genre.name), icon('close'))
    : h('button', { type: 'button', class: 'chip genres-toggle', 'aria-expanded': String(open), 'aria-controls': 'genre-chips', onclick: () => {
      disc.genresOpen = chips.hidden;
      chips.hidden = !chips.hidden;
      toggle.setAttribute('aria-expanded', String(!chips.hidden));
    } }, h('span', {}, T('Genres')), h('i', { class: 'chev', 'aria-hidden': 'true' }));
  // Instant: only what's on the server (it plays at once); its own address, #discover/instant.
  const instant = disc.type !== 'docs' && h('button', { type: 'button', class: 'chip instant-toggle', 'aria-pressed': String(instantPage()),
    onclick: () => setView(instantPage() ? 'discover' : 'discover/instant') }, icon('bolt'), h('span', {}, T('Instant')));
  // Customize home (home-layout.js): on the home of every tab but Documentaries
  const custom = disc.type !== 'docs' && !instantPage() && !disc.list && !disc.genre && h('button', { type: 'button', class: 'chip hl-chip',
    title: T('Customize home'), 'aria-label': T('Customize home'), onclick: (e) => openCustomizeHome(e.currentTarget) }, icon('pencil'));
  return h('div', { class: 'discover-controls' },
    h('div', { class: 'dc-line' }, instantPage() ? segmented(TYPE_LABELS.slice(0, 3), allOnInstant(disc.type), (type) => pick({ type }), T('Show'))
      : segmented(disc.list?.key === 'for-you' ? TYPE_LABELS.filter(([t]) => t !== 'docs') : TYPE_LABELS, disc.type, (type) => pick({ type }), T('Show')), disc.type !== 'docs' && !instantPage() && toggle, instant, custom),
    disc.type !== 'docs' && !disc.genre && !instantPage() && chips);
}
const instantPage = () => state.route === 'discover/instant';

function heroSlide(t) {
  const meta = [t.year, isSeries(t) ? T('Series') : T('Film'), t.type === 'svt' && 'SVT Play', t.rating && `★ ${fmtRating(t.rating)}`, ...genreNames(t)].filter(Boolean);
  return h('li', { class: 'hero-slide' },
    h('button', { class: 'hero-card', onclick: (e) => openDetails(t, e.currentTarget) },
      h('img', { src: t.backdrop, alt: '', decoding: 'async' }),
      h('div', { class: 'hero-text' },
        ownershipBadge(t),
        h('div', { class: 'hero-title' }, t.title),
        h('div', { class: 'hero-meta' }, meta.join(' · ')),
        h('p', { class: 'hero-overview' }, t.overview))));
}

function carousel(title, list, seeAll = null, cls = '') {
  const move = (direction) => list.scrollBy({ left: direction * Math.max(160, list.clientWidth * 0.85),
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  const prev = h('button', { type: 'button', class: 'carousel-arrow', disabled: true, 'aria-label': T('Previous in {0}', title), onclick: () => move(-1) }, icon('back'));
  const next = h('button', { type: 'button', class: 'carousel-arrow next', 'aria-label': T('Next in {0}', title), onclick: () => move(1) }, icon('back'));
  let section, observer, shown = false;
  const measure = () => {
    // Library shelves are rebuilt in place; a removed one stops watching its size.
    if (list.isConnected === false && shown) { observer?.disconnect(); return null; }
    if (list.isConnected) shown = true;
    return [list.scrollLeft <= 2, list.scrollLeft + list.clientWidth >= list.scrollWidth - 2];
  };
  const apply = (m) => {
    if (!m) return;
    [prev.disabled, next.disabled] = m;
    prev.hidden = next.hidden = prev.disabled && next.disabled; // everything fits: no arrows
    // soft edges: the row fades out on a side that has more to scroll to
    list.classList?.toggle('fade-start', !prev.disabled);
    list.classList?.toggle('fade-end', !next.disabled);
  };
  const update = () => apply(measure());
  // New rows and resizes: measured together in one frame (one layout for the page, not one per row).
  const later = () => inOneFrame(measure, apply);
  list.addEventListener('scroll', update, { passive: true });
  section = h('section', { class: `shelf carousel ${cls}`.trim(), 'aria-label': title },
    h('div', { class: 'shelf-head' }, h('h3', {}, title),
      h('div', { class: 'carousel-controls' }, seeAll, prev, next)), list);
  observer = new ResizeObserver(later);
  observer.observe(list);
  if (!cls) searchCtrl?.signal.addEventListener('abort', () => observer.disconnect(), { once: true }); // Discover rows
  later();
  return section;
}

// Layout reads for many rows in one frame: every row measured first, then every row changed. Measure, change,
// measure, change made the browser lay the whole page out once per row (ebi 12-15: slow tab switches).
let frameQueue = null;
function inOneFrame(measure, apply) {
  if (frameQueue) { frameQueue.push([measure, apply]); return; }
  frameQueue = [[measure, apply]];
  requestAnimationFrame(() => { const q = frameQueue; frameQueue = null; q.map(([m, a]) => [m(), a]).forEach(([v, a]) => a(v)); });
}

function row(r) {
  return carousel(r.title, h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': r.title }, r.items.map(titleCard)), seeAllFor(r));
}

// ---------- shared by the billboard, peek and title pages ----------
// TMDB backdrops come 780 px wide; screens with the pixels for it get the 1280 px version.
// Banner-sized art: TMDB's w1280 on mid screens, the original file (usually 1080p-4K) once the screen is
// wider than 1280 real pixels, where w1280 would be stretched (a 1440p monitor blew it up 2x).
function bigArt(url, max = Infinity) {
  if (!url || !/image\.tmdb\.org\/t\/p\/w780\//.test(url)) return url;
  const px = innerWidth * (devicePixelRatio || 1);
  const size = max > 1280 && px > 1400 ? 'original' : max > 780 && px > 900 ? 'w1280' : null;
  return size ? url.replace('/t/p/w780/', `/t/p/${size}/`) : url;
}
const metaFor = (t) => [t.year, isSeries(t) ? T('Series') : T('Film'), t.type === 'svt' && 'SVT Play', t.rating && `★ ${fmtRating(t.rating)}`, ...genreNames(t)].filter(Boolean).join(' · ');
// A title page's extras (logo art, runtime, genres, cast, similar titles: /api/title/:type/:id/page), kept for hours.
const pageInfo = (type, id) => cachedFor(`/api/title/${type}/${id}/page`, 6 * 3600 * 1000).then((d) => d.page);

// Films whose first release date (TMDB's, on cards) is still ahead. The title page knows more: page.release.
const isoToday = () => new Date().toISOString().slice(0, 10);
const filmUnreleased = (t) => t.type === 'movie' && /^\d{4}-\d{2}-\d{2}/.test(t.date || t.releaseDate || '') && (t.date || t.releaseDate).slice(0, 10) > isoToday();
// Nothing to add yet, from what a card knows: a future film, a film from the Coming soon row (the server
// already ran filmOut on those: in cinemas but not out to stream counts as not out), or a new series whose
// first episode hasn't aired. A new season of a running show still has its earlier seasons to add.
const cardUnreleased = (t) => t.type === 'movie' ? filmUnreleased(t) || Boolean(t.soon)
  : t.type === 'tv' && (t.soon?.kind === 'premiere' || (/^\d{4}-\d{2}-\d{2}/.test(t.date || '') && t.date.slice(0, 10) > isoToday()));
// What the Coming soon button's line says, from page.release (server.js titlePage, watchlist.js filmOut).
function comingSoonText(rel) {
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const today = isoToday();
  const line = (rel.kind === 'digital' || rel.kind === 'disc') && rel.date > today
    ? T(rel.kind === 'digital' ? 'Out to stream {0}' : 'Out on disc {0}', day(rel.date))
    : rel.cinema && rel.cinema > today ? T('In cinemas {0}', day(rel.cinema))
    : rel.cinema && rel.expect ? T('In cinemas now · streaming expected around {0}', day(rel.expect))
    : T('Not out yet · no release date');
  return canGet() ? `${line}. ${T('Save it and Lilin adds it once a good copy is out.')}` : `${line}.`;
}

// The one thing worth doing with a title from a card or the billboard: Play. It plays at once when it's on the
// server, else it gets ready in the player (playTitle). Nothing to play yet (not out, or nobody may fetch it): the
// title page says why.
function quickAction(t) {
  if (!t?.id || !['movie', 'tv'].includes(t.type)) return null;
  if (t.type === 'tv') {
    if (!isInstant(t) && !canGet()) return null;
    if (cardUnreleased(t) && !isInstant(t)) return null; // not aired yet: the corner Follow is the action
    return { icon: 'play', label: T('Play'), run: (b) => playShow(t, b) };
  }
  const s = titleState(t);
  const file = s.ready.find((f) => !f.converting);
  if (file) return { icon: 'play', label: partlyWatched(savedProgress(file)) ? T('Resume') : T('Play'), run: () => openPlayer(file) };
  if (s.ready.length) return null; // being prepared: the page shows where it is
  if (s.onServer.length || s.active.length) return { icon: 'play', label: T('Play'), run: (b) => playTitle({ t }, b) };
  if (!canGet() || cardUnreleased(t)) return null; // still to come: the page says Coming soon
  return { icon: 'play', label: T('Play'),
    // The card's dates can't see a film that's in cinemas but not out to stream (filmOut's 90 days):
    // the title page's release info settles it, and the card drops its Play when it says not out.
    stale: () => (state.status.search ? pageInfo('movie', t.id) : Promise.resolve(null))
      .then((page) => Boolean(page?.release && !page.release.out)).catch(() => false),
    run: (b) => playTitle({ t }, b) };
}

// Owners: Download straight from a card's peek (hover, or long press on a phone) without opening the title
// (ebi 2026-12-14). A film starts at once, the same smart download as the title page's ⋯ Download without playing;
// a show opens a small sheet: pick the season, then the whole season or just the episodes you tick.
const ownerDownloads = () => Boolean(state.me?.isOwner) && !viewAsUi.viewing() && canGet();
function cardDownload(t) {
  if (!t?.id || !['movie', 'tv'].includes(t.type) || !ownerDownloads() || cardUnreleased(t)) return null;
  if (t.type === 'movie') return { label: T('Download'), run: () => quickDownload({ type: 'movie', tmdbId: t.id, asServer: true }, t.title) };
  return { label: T('Download'), run: (opener) => openQuickDownload(t, opener) };
}
async function quickDownload(body, name) {
  toast(T('Looking for {0}…', name));
  const r = commandResult(await runDownloadCommand(body)); // started / partial: runDownloadCommand says so itself
  if (r?.text && !r.partial) toast(`${name}: ${r.text}`);
}
const quickDl = { open: null };
function openQuickDownload(t, opener) {
  const today = isoToday();
  const s = titleState(t);
  const have = [...s.files, ...s.onServer].filter((f) => f.season != null && f.episode != null);
  // With 4K on, only a 4K copy counts as here: a 1080p one gets upgraded (Upgrade quality, for them or the server).
  const here = (n, e) => have.some((f) => f.season === n && f.episode === e && (!sharp || f.versionQuality === '2160p'));
  const soft = (n) => have.some((f) => f.season === n && f.versionQuality !== '2160p');
  let seasons = null, season = null, error = null;
  const episodes = new Map(); // season -> [{ number, name, airDate }] | 'loading' | 'failed'
  const picked = new Set();
  // For: the server (nobody's library) or a person (theirs, as if they had pressed Download). 4K: the season's 4K
  // when there is one, instead of the 1080p episodes default to.
  let forWho = '', sharp = false;
  if (!quickDl.people) quickDl.people = api('/api/notices').then((r) => (r.people || []).toSorted((a, b) => String(a.name).localeCompare(String(b.name))), () => []);
  quickDl.people.then((list) => { quickDl.list = list; redraw(); });
  const aired = (e) => Boolean(e.airDate) && e.airDate <= today;
  const redraw = () => { if (quickDl.open === draw) draw(); };
  function pickSeason(n) {
    season = n; picked.clear();
    if (!episodes.has(n)) {
      episodes.set(n, 'loading');
      cachedFor(`/api/tv/${t.id}/season/${n}`, 60 * 60 * 1000)
        .then((d) => episodes.set(n, d.episodes || []), () => episodes.set(n, 'failed')).then(redraw);
    }
    redraw();
  }
  function go(body) {
    closeTopOverlay();
    const who = forWho && (quickDl.list || []).find((p) => String(p.id) === forWho);
    // the server's download, not the owner's (ebi 2026-12-16); or someone's own
    // 4K over episodes that are here in 1080p: the season's Upgrade quality (it replaces them episode by episode).
    if (sharp && soft(body.season)) body = { type: 'tv', tmdbId: body.tmdbId, season: body.season, upgrade: true };
    body = { ...body, ...(who ? { forUser: who.id } : body.upgrade ? {} : { asServer: true }), ...(sharp ? { prefer: '2160p' } : {}) };
    const name = body.episodes?.length === 1 ? `${t.title} S${body.season}E${body.episodes[0]}` : `${t.title} · ${T('Season {0}', body.season)}`;
    quickDownload(body, who ? T('{0} for {1}', name, who.name) : name);
  }
  function draw() {
    const eps = episodes.get(season);
    const list = Array.isArray(eps) ? eps : [];
    const missing = list.filter((e) => aired(e) && !here(season, e.number));
    const chosen = [...picked].sort((a, b) => a - b);
    const body = season == null ? null : chosen.length
      ? { type: 'tv', tmdbId: t.id, season, episodes: chosen, range: chosen.length > 1 && chosen.at(-1) - chosen[0] === chosen.length - 1 }
      : { type: 'tv', tmdbId: t.id, season };
    const status = error || (!seasons ? T('Looking up the seasons…')
      : eps === 'loading' ? T('Looking up the episodes…') : eps === 'failed' ? T('Couldn’t load this season’s episodes.')
      : Array.isArray(eps) && !list.some(aired) ? T('Nothing from this season is out yet.')
      : Array.isArray(eps) && !missing.length ? T('Every episode of this season is already here.') : null);
    $('#picker-body').replaceChildren(
      h('h2', { id: 'picker-title' }, T('Download')),
      h('p', { class: 'muted picker-sub' }, t.title),
      seasons?.length > 1 && h('div', { class: 'qd-seasons', role: 'group', 'aria-label': T('Season') }, seasons.map((x) =>
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(x.number === season), onclick: () => pickSeason(x.number) }, T('Season {0}', x.number)))),
      Array.isArray(eps) && list.length ? h('ul', { class: 'qd-eps', 'aria-label': T('Episodes') }, list.map((e) => {
        const got = here(season, e.number), out = aired(e);
        return h('li', {}, h('button', { type: 'button', class: `qd-ep${got ? ' is-here' : ''}`, disabled: got || !out, 'aria-pressed': String(picked.has(e.number)),
          title: [T('Episode {0}', e.number), e.name, got ? T('On the server') : !out ? (e.airDate ? T('Airs {0}', e.airDate) : T('Not out yet')) : null].filter(Boolean).join(' · '),
          onclick: () => { if (!picked.delete(e.number)) picked.add(e.number); draw(); } }, got ? icon('check') : String(e.number)));
      })) : null,
      status && h('p', { class: 'muted', role: 'status' }, status),
      h('div', { class: 'qd-for' },
        h('label', { for: 'qd-for' }, T('For')),
        h('select', { class: 'sub-select', id: 'qd-for', onchange: (e) => { forWho = e.target.value; draw(); } },
          h('option', { value: '', selected: !forWho }, T('The server')),
          (quickDl.list || []).map((p) => h('option', { value: String(p.id), selected: forWho === String(p.id) }, p.handle ? `${p.name} (@${p.handle})` : p.name))),
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sharp), title: T('The season’s 4K copy when there is one'), onclick: () => { sharp = !sharp; draw(); } }, '4K')),
      h('div', { class: 'qd-actions' },
        h('button', { type: 'button', class: 'play-btn', disabled: !body || !missing.length, onclick: () => go(body) }, icon('download'),
          h('span', {}, !chosen.length ? T('Whole season') : chosen.length === 1 ? T('Episode {0}', chosen[0]) : T('{0} episodes', chosen.length))),
        chosen.length > 0 && h('button', { type: 'button', class: 'chip', onclick: () => { picked.clear(); draw(); } }, T('Clear'))),
      h('p', { class: 'muted travel-note' }, T('Tick episodes for just those, or take the whole season. What’s already here is skipped, and several missing episodes come as one season pack.')));
  }
  quickDl.open = draw;
  draw();
  if ($('#picker').hidden || !$('#picker').classList.contains('open')) {
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { if (quickDl.open === draw) quickDl.open = null; opener?.focus({ preventScroll: true }); }));
  }
  tvSeasons(t.id).then((list) => {
    seasons = (list || []).filter((x) => !x.upcoming || have.some((f) => f.season === x.number));
    if (!seasons.length) seasons = list || [];
    const mine = Math.max(0, ...have.map((f) => f.season));
    pickSeason(seasons.find((x) => x.number === mine)?.number ?? seasons[0]?.number ?? 1);
  }, (err) => { error = err.message; redraw(); });
}

const wordedBadge = (t) => ownershipBadge(t, { words: true });
const billboard = createBillboard({ h, icon, cachedFor, pageInfo, openDetails, quickAction, ownershipBadge: wordedBadge, metaFor, bigArt });
const peek = createPeek({ h, icon, pageInfo, openDetails, quickAction, ownershipBadge, metaFor, bigArt, ownerDownload: cardDownload });
// The header sits over the billboard while there is one (style.css: body.has-billboard).
new MutationObserver(() => document.body.classList.toggle('has-billboard', state.view === 'discover' && Boolean($('#discover-body .billboard'))))
  .observe($('#discover-body'), { childList: true, subtree: true });

// ---------- Discover: rows of your own ----------
// Anime: episodes of library shows TMDB calls anime (films carry no such flag, so they stay out).
const animeShow = (id) => state.libraryShows.some((s) => s.id === id && s.anime);
// Asian drama: library shows made in Korean, Chinese or Japanese that aren't anime (films carry no language, so they stay out).
const dramaShow = (id) => state.libraryShows.some((s) => s.id === id && s.drama);
const homeType = (f) => (disc.type === 'all' ? true : disc.type === 'anime' ? Boolean(f.show) && animeShow(f.show)
  : disc.type === 'drama' ? Boolean(f.show) && dramaShow(f.show) : disc.type === 'tv' ? f.season != null || Boolean(f.show) : f.season == null && !f.show);
// Continue watching, on Discover too: landscape cards that resume where you stopped.
// ---- where to pick a show up ----
// The server keeps the last episode you finished of each show (state.finished, "tv:ID" → { season, episode, at });
// finishing one here updates it at once.
function noteFinished(f, at = Date.now()) {
  const key = f?.season != null && titleKeyOf(f);
  if (!key || !/^tv:/.test(key)) return;
  // queue: a shuffled episode is watched, but never moves the show's place back (queue-model.js placeAfter)
  state.finished = { ...(state.finished || {}), [key]: placeAfter(state.finished?.[key], f, { shuffled: Boolean(f.shuffled), at }) };
  const seen = state.seen?.[key] || [];
  state.seen = { ...(state.seen || {}), [key]: [...seen, `${f.season}:${f.episode}`] };
}
// Finished this episode of this show at some point (any device)? showKey: "tv:1399".
const seenEpisode = (showKey, season, episode) => Boolean(showKey && episode != null && state.seen?.[showKey]?.includes(`${season}:${episode}`));
const watchedMark = () => h('span', { class: 'watched-mark' }, icon('check'), T('Watched'));
const watchedBadge = () => h('span', { class: 'watched-badge', 'aria-hidden': 'true' }, icon('check'));
const byEpisodeOrder = (a, b) => (a.season - b.season) || (a.episode - b.episode);
// queue: a shuffled episode left partway keeps its resume point on its own row, but isn't the show's place in Continue
// watching while the show has one (the last episode finished in order).
const shuffledAside = (f, progress) => Boolean(progress?.loose && f.season != null && state.finished?.[titleKeyOf(f)]);
// The newest of: an episode you're partway through, or the one after the last you finished. Nothing watched
// yet: the first episode. Returns { f, progress, kind: 'resume' | 'next' | 'start', at } or null (all caught up).
function nextUp(showId, files = state.library) {
  const eps = [...new Map(files.filter((f) => f.show === showId && f.season != null && f.episode != null)
    .sort(byEpisodeOrder).map((f) => [`${f.season}:${f.episode}`, f])).values()];
  if (!eps.length) return null;
  const main = eps.some((f) => f.season > 0) ? eps.filter((f) => f.season > 0) : eps; // specials only when that's all there is
  const partial = eps.map((f) => ({ f, progress: savedProgress(libraryFile(f)) })).filter((x) => partlyWatched(x.progress) && !shuffledAside(x.f, x.progress)) // queue
    .sort((a, b) => (b.progress.at || 0) - (a.progress.at || 0))[0];
  const fin = state.finished?.[titleKeyOf({ show: showId })];
  const next = fin && main.find((f) => (f.season > fin.season || (f.season === fin.season && f.episode > fin.episode)) && !fillerGuide.skips(f)); // filler: Skip filler
  // Partway through the finished episode itself or the one after it: resume it whatever the clocks say (a rewatch,
  // or the next one). Any other episode only when it's newer than the finish: an old peek at a later season
  // mustn't take the place of the episode they just reached.
  const resumeAnyway = (f) => (f.season === fin.season && f.episode === fin.episode) || (next && f.season === next.season && f.episode === next.episode);
  if (partial && (!fin || resumeAnyway(partial.f) || (partial.progress.at || 0) >= fin.at)) return { ...partial, kind: 'resume', at: partial.progress.at || 0 };
  if (fin) {
    // Started and quit at once (not "partway" yet): still the newest thing of this show.
    const touched = next && savedProgress(libraryFile(next))?.at;
    return next ? { f: next, progress: null, kind: 'next', at: Math.max(fin.at, touched || 0) } : null;
  }
  return { f: main[0], progress: null, kind: 'start', at: 0 };
}
// "Up next" cards for Continue watching: shows whose last finished episode has a next one ready, and
// nothing partway through (that card is already there).
function upNextItems(files) {
  const shows = [...new Set(files.filter((f) => f.show && f.season != null).map((f) => f.show))];
  return shows.map((id) => nextUp(id, files)).filter((x) => x?.kind === 'next' && !hiddenFromContinue(x.f, { at: x.at }));
}

// Taken out of Continue watching (the ⋯ menu), kept on the server so every device agrees: title → when.
// Goes by the whole title (a show, not one episode), so an older half-watched episode can't take its place.
// Watching anything of it again brings it back.
const continueKey = (f) => titleKeyOf(f) || (f.show ? `show:${f.show}` : progressRef(libraryFile(f)));
const hiddenFromContinue = (f, progress) => { const at = state.hidden?.[continueKey(f)]; return at != null && at >= (progress?.at || 0); };
// Hides from before they were synced lived in this browser only (one video each): move them over once.
const LEGACY_HIDDEN = 'continue:hidden';
let legacyHiddenMoved = false;
function moveLegacyHidden(files) {
  if (legacyHiddenMoved || !files.length) return;
  legacyHiddenMoved = true;
  let old;
  try { old = JSON.parse(localStorage.getItem(LEGACY_HIDDEN)); } catch { return; }
  if (!old || typeof old !== 'object') return;
  const byRef = new Map(files.map((f) => [progressRef(libraryFile(f)), f]));
  const moves = [];
  for (const [ref, at] of Object.entries(old)) {
    const f = byRef.get(ref);
    if (!f) continue;
    const key = continueKey(f);
    if ((state.hidden[key] || 0) < at) state.hidden = { ...state.hidden, [key]: at };
    moves.push(api('/api/me/continue/hide', jsonPost({ key, at })));
  }
  Promise.all(moves).then(() => { try { localStorage.removeItem(LEGACY_HIDDEN); } catch { /* blocked */ } }, () => { legacyHiddenMoved = false; });
}
// Play now: a video started while it was still downloading isn't in the library yet, so its card comes from the
// download. Same media key as the finished file, so the library's own card takes over once it's done.
function playNowContinue() {
  const have = new Set((state.library || []).map((f) => f.mediaKey).filter(Boolean));
  const out = [];
  for (const d of state.downloads || []) {
    if (d.mine === false || !d.canPlayNow || d.done) continue;
    const picks = d.mediaType === 'tv' && d.episodes?.length ? d.episodes.filter((ep) => ep.fileIndex != null).map((ep) => [ep, ep]) : (d.files || []).map((f) => [f, null]);
    for (const [file, ep] of picks) {
      if (!file.mediaKey || !file.started || file.available || have.has(file.mediaKey)) continue;
      const f = { ...playNowItem(d, file, ep), playNow: true, poster: d.poster || null, backdrop: d.backdrop || null };
      const progress = savedProgress(f);
      if (partlyWatched(progress) && !hiddenFromContinue(f, progress)) out.push({ f, progress, at: progress.at || 0 });
    }
  }
  return out;
}
// Films taken off the disk after a day untouched (server movie-park.js): the card stays, and opens the film's page,
// where Play now fetches it again and starts at the kept place (savedProgress). Gone once any copy is here or coming.
function parkedContinue(keep) {
  const here = new Set([...(state.library || []), ...(state.server || [])].filter((f) => f.season == null && f.tmdbId != null).map((f) => Number(f.tmdbId)));
  for (const d of state.downloads || []) if (d.tmdbId != null && d.mediaType !== 'tv') here.add(Number(d.tmdbId));
  const out = [];
  for (const p of state.parked || []) {
    if (here.has(p.tmdbId)) continue;
    const f = { parked: true, playNow: true, kind: 'parked', key: `parked-${p.tmdbId}`, mediaKey: p.mediaKey || undefined, tmdbId: p.tmdbId,
      title: p.title, filmTitle: p.title, poster: p.poster || null, backdrop: p.backdrop || null, season: null, episode: null };
    const progress = { time: p.time, duration: p.duration, at: p.at };
    if (keep(f) && !hiddenFromContinue(f, progress)) out.push({ f, progress, at: p.at || 0 });
  }
  // Shows whose files went: the episode they were partway through, or the one up next. Gone once any of it is here.
  const shows = new Set([...(state.library || []), ...(state.server || [])].filter((f) => f.season != null).map((f) => f.show).filter(Boolean));
  for (const d of state.downloads || []) if (d.tmdbId != null && d.mediaType === 'tv') shows.add(`tv-${d.tmdbId}`);
  for (const p of state.parkedShows || []) {
    const show = `tv-${p.tmdbId}`;
    if (shows.has(show)) continue;
    const f = { parked: true, playNow: true, kind: 'parked', key: `parked-tv-${p.tmdbId}`, show, tmdbId: p.tmdbId, isShow: true,
      title: p.title, filmTitle: p.title, poster: p.poster || null, backdrop: p.backdrop || null, season: p.season, episode: p.episode };
    const progress = p.time > 0 ? { time: p.time, duration: p.duration, at: p.at } : null; // null: Up next
    if (keep(f) && !hiddenFromContinue(f, progress || { at: p.at })) out.push({ f, progress, at: p.at || 0 });
  }
  return out;
}
// What Continue watching shows (Discover and Library both use this, so they always agree): everything partway
// plus Up next cards, newest first, one card per show (its latest), at most 12. keep: which Play now cards fit.
function continueItems(files, keep = () => true) {
  if (!viewAsUi.viewing()) moveLegacyHidden(state.library || []); // view as: this browser's old hides are the owner's
  const watching = [...files.map((f) => ({ f, progress: savedProgress(libraryFile(f)) }))
    .filter((x) => partlyWatched(x.progress) && !hiddenFromContinue(x.f, x.progress) && !shuffledAside(x.f, x.progress)).map((x) => ({ ...x, at: x.progress.at || 0 })), // queue: shuffledAside
  ...upNextItems(files), ...playNowContinue().filter((x) => keep(x.f)), ...parkedContinue(keep)]
    .sort((a, b) => b.at - a.at);
  const seen = new Set(), items = [];
  for (const x of watching) {
    const key = x.f.show || x.f.mediaKey || x.f.id;
    if (seen.has(key) || items.length >= 12) continue;
    seen.add(key); items.push(x);
  }
  return items;
}
const continueSig = (items) => items.map(({ f, progress }) => `${f.id}:${Math.round(progress?.time || 0)}`).join('|');
let continueShown = '';
function continueRow() {
  const items = continueItems(state.library.filter(homeType), homeType);
  continueShown = continueSig(items);
  const cards = items.map(({ f, progress }) => continueCard(f, progress));
  return cards.length ? continueShelf(cards) : null;
}
// The library or a watch position changed while Discover is open: its Continue watching row follows when its cards
// would change. Oliver 12-16: a Play now download finished as he closed the player, so it had no card yet; the
// library copy landed 10 s later and the row only showed it after a reload.
function followContinueShelf() {
  const old = state.view === 'discover' && !current && $('#discover-body .discover-content > .continue-shelf');
  if (!old || continueSig(continueItems(state.library.filter(homeType), homeType)) === continueShown) return;
  const fresh = continueRow(), x = old.querySelector('.shelf-items')?.scrollLeft || 0;
  if (fresh) { old.replaceWith(fresh); const list = fresh.querySelector('.shelf-items'); if (list) list.scrollLeft = x; } else old.remove();
}
// New episodes: shows you follow, or watch and still have in your library, whose latest episode came OUT (TMDB's
// air date, not when Lilin got it) in the last two weeks and you haven't seen it yet. Shows already in Continue
// watching stay there. A show you removed from your library (only someone else's copy left) stays out unless you follow it.
// One you removed from Continue watching stays out until a newer episode airs.
const reallyWatched = (p) => p?.duration > 0 && p.time >= Math.min(600, p.duration * 0.25);
async function newEpisodeItems(signal) {
  const followed = new Set(watch.items.filter((i) => i.type === 'tv' && i.follow).map((i) => Number(i.id)));
  const continuing = new Set(continueItems(state.library).map((x) => x.f.show).filter(Boolean));
  const mine = new Set(state.library.map((f) => f.show).filter(Boolean));
  const shows = [];
  for (const s of state.libraryShows) {
    if (s.tmdbId == null || continuing.has(s.id) || (disc.type === 'anime' && !s.anime) || (disc.type === 'drama' && !s.drama)) continue;
    if (!mine.has(s.id) && !followed.has(Number(s.tmdbId))) continue;
    const fin = state.finished?.[`tv:${s.tmdbId}`];
    // Really watched: a finished episode, or a real stretch of one (10 min, or a quarter of a short one). A few
    // seconds of trying a file out doesn't make it a show you watch.
    const watched = Boolean(fin) || [...state.library, ...state.server].some((f) => f.show === s.id && reallyWatched(savedProgress(libraryFile(f))));
    if (watched || followed.has(Number(s.tmdbId))) shows.push(s);
  }
  if (!shows.length) return [];
  const { items: aired = {} } = await cachedApi(`/api/discover/aired?ids=${shows.map((s) => s.tmdbId).slice(0, 80).join(',')}`, signal);
  const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const out = [];
  for (const s of shows) {
    const e = aired[s.tmdbId];
    if (!e || e.date < since) continue;
    const fin = state.finished?.[`tv:${s.tmdbId}`];
    if (fin && (fin.season > e.season || (fin.season === e.season && fin.episode >= e.episode))) continue;
    if (seenEpisode(`tv:${s.tmdbId}`, e.season, e.episode)) continue;
    // Removed from Continue watching: stays out of here too, until an episode comes out after that.
    const hid = Math.max(state.hidden?.[`tv:${s.tmdbId}`] || 0, state.hidden?.[`show:${s.id}`] || 0);
    if (hid && hid >= Date.parse(`${e.date}T00:00:00Z`)) continue;
    out.push({ s, e });
  }
  return out.sort((a, b) => b.e.date.localeCompare(a.e.date)).slice(0, 20);
}
async function newEpisodesRow(signal) {
  if (disc.type === 'movie') return null;
  const items = await newEpisodeItems(signal);
  if (!items.length) return null;
  const cards = items.map(({ s, e }) => {
    const li = titleCard({ type: 'tv', id: s.tmdbId, title: s.title, year: s.year, poster: s.poster, backdrop: s.backdrop, overview: s.overview });
    li.querySelector('.poster').append(h('span', { class: 'new-badge' }, T('New episodes')));
    li.querySelector('.sub').textContent = freshLine(e);
    return li;
  });
  return carousel(T('New episodes'), h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': T('New episodes') }, cards), null, 'home-shelf');
}
// My list (the My list button on a title page), right under Continue watching: everything on it, newest first. Each
// card says where it stands: when it's out, on its way, ready, new episodes.
function savedRow() {
  const items = watch.items.filter((i) => i.saved && (disc.type === 'all' || disc.type === i.type));
  if (!items.length) return null;
  const cards = items.map((i) => {
    const t = { type: i.type, id: i.id, title: i.title, year: i.year, poster: i.poster, backdrop: i.backdrop };
    const li = titleCard(t);
    const here = i.type === 'movie' ? matchesFor(t) : [];
    const line = listLine(i, { today: todayIso(), autoDownload: watch.autoDownload, ready: here.some((f) => f.done), coming: here.some((f) => !f.done) });
    if (line) li.querySelector('.sub').textContent = line;
    const fresh = i.newEpisodes?.length || 0;
    if (fresh) li.querySelector('.poster')?.append(h('span', { class: 'new-badge' }, T('New episodes')));
    return li;
  });
  return carousel(T('My list'), h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': T('My list') }, cards), null, 'home-shelf saved-shelf');
}
// Instant (#discover/instant): everything on the server, newest first or A–Z, a page at a time.
const INSTANT_SORTS = [['newest', T('Newest')], ['title', 'A–Z']];
function instantView(content) {
  const type = allOnInstant(disc.type);
  let list = instantTitles().filter((x) => type === 'all' || x.t.type === type);
  if (disc.instantSort === 'title') list = list.toSorted((a, b) => String(a.t.title).localeCompare(String(b.t.title), locale));
  const grid = h('ul', { class: 'grid' });
  const more = h('button', { class: 'load-more', hidden: true }, T('Load more'));
  let shown = 0;
  const card = (t) => { const li = titleCard(t); li.querySelector('.instant-mark')?.remove(); return li; }; // all of them play at once
  const page = () => { grid.append(...list.slice(shown, shown + 60).map((x) => card(x.t))); shown += 60; more.hidden = shown >= list.length; };
  more.addEventListener('click', page);
  const head = h('div', { class: 'instant-head' },
    h('p', { class: 'muted' }, list.length === 1 ? T('1 title plays right away') : T('{0} titles play right away', list.length)),
    list.length > 1 && segmented(INSTANT_SORTS, disc.instantSort || 'newest', (v) => { disc.instantSort = v; renderDiscover(); }, T('Sort by')));
  if (!list.length) {
    content.replaceChildren(emptyState(T('Nothing here plays instantly yet'), T('Press Play on anything in Discover. It’s ready in about a minute, and after that it plays at once for everyone.')));
    return;
  }
  page();
  content.replaceChildren(head, grid, more);
}
// What you watched last (with a TMDB id), newest first: the seeds for For you.
function watchedSeeds() {
  const shows = new Map(state.libraryShows.map((x) => [x.id, x]));
  const seeds = [], seen = new Set();
  const items = state.library.filter(homeType).map((f) => ({ f, p: savedProgress(libraryFile(f)) })).filter((x) => x.p?.at)
    .sort((a, b) => b.p.at - a.p.at);
  for (const { f } of items) {
    const show = shows.get(f.show);
    const seed = show?.tmdbId ? { type: 'tv', id: show.tmdbId, title: show.title } : f.tmdbId && f.season == null ? { type: 'movie', id: f.tmdbId, title: f.filmTitle || f.title } : null;
    if (!seed || seen.has(`${seed.type}:${seed.id}`)) continue;
    seen.add(`${seed.type}:${seed.id}`); seeds.push(seed);
    if (seeds.length >= 4) break;
  }
  return seeds;
}
const ownedTitle = (t) => matchesFor(t).some((f) => f.done) || (t.type === 'tv' && state.libraryShows.some((x) => x.tmdbId === t.id));
// For you: titles like what you really watch. The server ranks your titles by watch hours, recent hours counting
// most (GET /api/me/for-you, profiles.js forYouSeeds), each with a weight (top = 1); a title's score is the weights
// of the seeds recommending it, higher up their lists counting more. Without 20+ minutes of anything yet, the last
// few things opened stand in, lightly. Its See all page groups them by seed ("Because you watched …").
// taste: with a taste picked (You → Your taste), up to 3 favourites a day are seeds too, two loved genres a day add
// their popular titles, loved genres push matches up and skipped ones drop out.
// Anime and Asian drama: the seeds are what you watch on that tab (server.js tabSeedsFor).
const forYouCache = new Map(); // 'all' | 'anime' | 'drama' → { at, seeds }
async function forYouSeeds() {
  const tab = disc.type === 'anime' || disc.type === 'drama' ? disc.type : 'all';
  const hit = forYouCache.get(tab);
  let watched = hit && Date.now() - hit.at < 5 * 60e3 ? hit.seeds : null;
  if (!watched) {
    try { watched = (await api(`/api/me/for-you${tab === 'all' ? '' : `?type=${tab}`}`)).seeds || []; forYouCache.set(tab, { at: Date.now(), seeds: watched }); } catch { watched = []; }
  }
  if (!watched.length) watched = watchedSeeds().slice(0, 3).map((x) => ({ ...x, weight: 0.4 }));
  const seen = new Set(watched.map((x) => `${x.type}:${x.id}`));
  return [...watched, ...tasteSeeds(tasteOf(state.me)).filter((x) => !seen.has(`${x.type}:${x.id}`)).map((x) => ({ ...x, weight: 0.6 }))];
}
async function forYouTaste(signal) {
  const taste = tasteOf(state.me);
  if (!hasTaste(taste)) return null;
  const genres = disc.genres?.length ? disc.genres : (await cachedApi('/api/discover/genres', signal).catch(() => null))?.genres || [];
  return { taste, genres, sets: tasteSets(taste, genres) };
}
async function forYouGroups(seeds, signal, mine) {
  const loved = mine ? rotate(mine.genres.filter((g) => mine.taste.love.includes(chipId(g))), 2) : [];
  const [pages, pools] = await Promise.all([
    Promise.all(seeds.map((x) => pageInfo(x.type, x.id).catch(() => null))),
    Promise.all(loved.map((g) => cachedApi(`/api/discover/genre?type=${disc.type}&movie=${g.movie || ''}&tv=${g.tv || ''}&sort=popular&page=1`, signal).catch(() => null)))]);
  if (signal.aborted) return [];
  const seedKeys = new Set(seeds.map((x) => `${x.type}:${x.id}`)); // what you watch already isn't a suggestion
  const keep = (list) => list.filter((t) => !ownedTitle(t) && !seedKeys.has(`${t.type}:${t.id}`) && fitsTab(t));
  return [...seeds.map((seed, i) => ({ seed: { ...seed, title: pages[i]?.title || seed.title }, weight: seed.weight ?? 1, items: keep(pages[i]?.similar || []) })),
    ...loved.map((g, i) => ({ seed: { title: g.name, genre: true }, weight: 0.3, items: keep(pools[i]?.results || []) }))];
}
function forYouItems(groups, mine) {
  const tally = new Map();
  for (const { items, weight = 1 } of groups) items.forEach((t, i) => {
    const key = `${t.type}:${t.id}`, hit = tally.get(key) || { t, n: 0 };
    hit.n += weight * (1 - 0.5 * (i / Math.max(items.length, 1))); // TMDB's first recommendations are its surest
    tally.set(key, hit);
  });
  const hits = mine ? rankWithTaste([...tally.values()], mine.taste, mine.sets) : [...tally.values()];
  return hits.sort((a, b) => b.n - a.n || (b.t.rating || 0) - (a.t.rating || 0)).map((x) => x.t).slice(0, 20);
}
// Whether a card belongs on this Discover tab. Anime: animation made in Japanese; Asian drama: Korean, Chinese or
// Japanese live action (server.js tab-taste.js has the same rules). Cards cached before they carried `lang` pass
// on Anime by their genre alone.
const DRAMA_LANG = new Set(['ko', 'zh', 'cn', 'ja']), DRAMA_NOT = new Set([16, 99, 10762, 10763, 10764, 10767]);
function fitsTab(t, type = disc.type) {
  const g = t.genres || [];
  if (type === 'anime') return g.includes(16) && (!t.lang || t.lang === 'ja');
  if (type === 'drama') return DRAMA_LANG.has(t.lang) && !g.some((x) => DRAMA_NOT.has(x));
  return type === 'all' || t.type === type;
}
// Anime and Asian drama: the category rows you watch most of move up, right under the tab's own first rows.
function tasteOrder(rows, moods) {
  const all = new Set((moods || []).map((m) => m.key));
  const liked = (moods || []).filter((m) => m.score > 0).map((m) => m.key);
  const at = rows.findIndex((r) => all.has(r.key));
  if (!liked.length || at < 0) return rows;
  const up = liked.map((k) => rows.find((r) => r.key === k)).filter(Boolean);
  return [...rows.slice(0, at), ...up, ...rows.slice(at).filter((r) => !up.includes(r))];
}
// For you and up to two "Because you watched …" rows share one pass over the seeds. The Because rows are your
// most-watched titles' own recommendations, without what For you already shows (5+ left, or no row).
const forYouSeeAll = () => h('button', { class: 'see-all', onclick: () => { leaveDiscoverHome(); disc.list = { key: 'for-you', title: T('For you') }; window.scrollTo({ top: 0 }); renderDiscover(); } }, T('See all'));
async function forYouRows(seeds, signal) {
  const mine = await forYouTaste(signal);
  const [groups, holidayPool] = await Promise.all([forYouGroups(seeds, signal, mine), holidayUi.pool(signal).catch(() => [])]);
  const items = tiltForYou(forYouItems(groups, mine), holidayPool, { mix: 1, lift: 0, skip: (t) => ownedTitle(t) || !fitsTab(t), type: disc.type }); // one holiday pick, not a takeover
  if (signal.aborted) return null;
  const row = items.length >= 4 ? carousel(T('For you'), h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': T('For you') }, items.map(titleCard)), forYouSeeAll(), 'home-shelf') : null;
  return { row, because: becauseRows(groups, row ? items : []) };
}
function becauseRows(groups, shown) {
  const key = (t) => `${t.type}:${t.id}`;
  const seen = new Set(shown.map(key));
  const rows = [];
  for (const g of groups) {
    if (rows.length >= 2) break;
    if (g.seed.genre || g.seed.fave) continue; // only what you really watched
    const items = g.items.filter((t) => !seen.has(key(t)));
    if (items.length < 5) continue;
    items.forEach((t) => seen.add(key(t)));
    const title = T('Because you watched {0}', g.seed.title);
    rows.push(carousel(title, h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': title }, items.map(titleCard)), forYouSeeAll(), 'home-shelf because-shelf'));
  }
  if (!rows.length) return null;
  const out = document.createDocumentFragment();
  out.append(...rows);
  return out;
}
async function forYouPage(content, signal) {
  content.replaceChildren(skeletonGrid());
  const mine = await forYouTaste(signal);
  const groups = (await forYouGroups(await forYouSeeds(), signal, mine))
    .map((g) => (mine ? { ...g, items: rankWithTaste(g.items.map((t) => ({ t, n: 0 })), mine.taste, mine.sets).map((x) => x.t) } : g))
    .filter((g) => g.items.length);
  if (signal.aborted) return;
  const tune = h('button', { type: 'button', class: 'taste-tune', onclick: () => setView('you/taste') }, icon('magic'), mine ? T('Tune your taste') : T('Pick genres and favourites'));
  content.replaceChildren(tune, ...(groups.length ? groups.map((g) => h('section', { class: 'lib-group' },
    h('h3', { class: 'lib-subhead' }, g.seed.genre ? T('Because you love {0}', g.seed.title) : g.seed.fave ? T('Because {0} is a favourite', g.seed.title) : T('Because you watched {0}', g.seed.title)), titleGrid(g.items)))
    : [notice(T('Nothing here'), T('Watch something, or pick a few favourites in You → Your taste, and Lilin finds more like it.'))]));
}
// Popular and Top rated on All: TMDB's film and show lists woven into one row (the TV apps keep both rows).
const MERGED_ROWS = { 'popular-movie': ['popular-tv', 'Popular'], 'top-movie': ['top-tv', 'Top rated'] };
function mergeHomeRows(rows) {
  const out = [];
  for (const r of rows) {
    if (Object.values(MERGED_ROWS).some(([tv]) => tv === r.key) && rows.some((x) => MERGED_ROWS[x.key]?.[0] === r.key)) continue;
    const pair = MERGED_ROWS[r.key] && rows.find((x) => x.key === MERGED_ROWS[r.key][0]);
    if (!pair) { out.push(r); continue; }
    const items = [], seen = new Set();
    for (let i = 0; i < Math.max(r.items.length, pair.items.length); i++) for (const t of [r.items[i], pair.items[i]]) {
      if (t && !seen.has(`${t.type}:${t.id}`)) { seen.add(`${t.type}:${t.id}`); items.push(t); }
    }
    out.push({ key: r.key, keys: [r.key, pair.key], title: T(MERGED_ROWS[r.key][1]), items });
  }
  return out;
}
// Rows that arrive later fill a slot, so nothing above them jumps.
function rowSlot(promise, signal) {
  const slot = h('div', { class: 'row-slot' });
  promise.then((el) => { if (signal.aborted || !slot.isConnected) return; slot.replaceWith(el || ''); }).catch(() => slot.remove());
  return slot;
}
// Shaped like what's coming: the billboard, then rows of posters.
function homeSkeleton() {
  const posters = (n) => h('ul', { class: 'shelf-items', 'aria-hidden': 'true' }, Array.from({ length: n }, () => h('li', { class: 'skeleton' }, h('div', { class: 'poster' }), h('div', { class: 'bar' }))));
  return h('div', { class: 'home-skeleton', 'aria-busy': 'true', 'aria-label': T('Loading…') },
    h('div', { class: 'billboard skel-billboard' }, h('div', { class: 'bb-copy' }, h('div', { class: 'skel skel-line wide' }), h('div', { class: 'skel skel-line' }), h('div', { class: 'skel skel-btn' }))),
    ...[0, 1].map(() => h('div', { class: 'shelf' }, h('div', { class: 'skel skel-line shelf-skel-head' }), posters(8))));
}

// Paged grid for a genre or a "See all" list, with a Load more button.
async function pagedGrid(content, urlFor, signal, gridClass = 'grid', cardOf = titleCard) {
  const seen = new Set();
  const grid = h('ul', { class: gridClass });
  const more = h('button', { class: 'load-more', hidden: true }, T('Load more'));
  let page = 0;
  const load = async () => {
    more.disabled = true;
    more.textContent = T('Loading…');
    try {
      const data = await cachedApi(urlFor(page + 1), signal);
      if (page === 0) {
        if (!data.results.length) { content.replaceChildren(notice(T('Nothing here'), T('Try another genre or type.'))); return; }
        content.replaceChildren(grid, more);
      }
      page = data.page;
      const fresh = data.results.filter((t) => !seen.has(`${t.type}:${t.id}`)); // pages can overlap
      fresh.forEach((t) => seen.add(`${t.type}:${t.id}`));
      grid.append(...fresh.map(cardOf));
      more.hidden = page >= data.totalPages;
    } catch (err) {
      if (err.name === 'AbortError') return;
      if (page === 0) content.replaceChildren(notice(T('Couldn’t load this'), err.message, () => { content.replaceChildren(skeletonGrid()); load(); }));
      else toast(err.message);
    } finally {
      more.disabled = false;
      more.textContent = T('Load more');
    }
  };
  more.addEventListener('click', load);
  content.replaceChildren(skeletonGrid());
  await load();
}

// Discover's home, at most 13 blocks: billboard · Right now · (the control row) · Continue watching · Holiday · Moods ·
// Trending · For you · Popular on Lilin · then TMDB's rows (on All, Popular and Top rated are one row each).
// Films and Shows keep the same order with their own TMDB rows. Sub-pages (See all, a genre, a mood) have no Right now.
async function renderDiscover() {
  const body = $('#discover-body');
  const heading = $('#discover-heading');
  heading.textContent = T('Discover');
  heading.classList.add('sr-only');

  if (!state.status.search) {
    body.replaceChildren(notice(T('Discover isn’t set up yet'),
      T('Add a free TMDB token as TMDB_TOKEN in the .env file, then restart the server.')));
    return;
  }

  searchCtrl?.abort();
  searchCtrl = new AbortController();
  const { signal } = searchCtrl;

  if (!disc.genres) {
    try { disc.genres = (await cachedApi('/api/discover/genres', signal)).genres; } catch { disc.genres = []; }
    if (signal.aborted) return;
  }
  const content = h('div', { class: 'discover-content' });
  // vibes: a mood's page has its own header and type filter
  if (vibesUi.active()) { body.replaceChildren(content); return vibesUi.render(content, signal); }
  const home = !disc.list && !disc.genre;
  if (instantPage()) {
    body.replaceChildren(h('h3', { class: 'instant-title' }, icon('bolt'), T('Plays instantly')), discoverControls(), content);
    if (!state.status.library) { content.replaceChildren(notice(T('Nothing here plays instantly yet'), T('No media folder is configured.'))); return; }
    instantView(content);
    return;
  }
  body.replaceChildren(...(home ? [] : [discoverControls()]), content);
  if (discoverAtHome()) restoreDiscoverHome(); // back from a category: where you were

  if (disc.type === 'docs') {
    if (documentaries.inCategory()) { body.prepend(discoverControls()); return documentaries.render(content, signal); }
    await documentaries.render(content, signal);
    if (!signal.aborted && !body.querySelector('.discover-controls')) content.prepend(...homeTop(null)); // no billboard today
    return;
  }

  if (disc.list?.key === 'for-you') {
    content.before(h('div', { class: 'discover-head' },
      h('button', { class: 'back-link', onclick: () => { disc.list = null; renderDiscover(); } }, T('‹ Discover')), h('h3', {}, disc.list.title)));
    return forYouPage(content, signal);
  }
  if (disc.list && comingSoon.handles(disc.list.key)) return comingSoon.page(content, signal); // comingsoon: its own page
  if (disc.list) {
    const { keys } = disc.list;
    content.before(h('div', { class: 'discover-head' },
      h('button', { class: 'back-link', onclick: () => { disc.list = null; renderDiscover(); } }, T('‹ Discover')),
      h('h3', {}, disc.list.title),
      keys && segmented([[keys[0], T('Films')], [keys[1], T('Shows')]], disc.list.key, (key) => { disc.list = { ...disc.list, key }; renderDiscover(); }, T('Show'))));
    if (disc.list.key === ANIME_UPCOMING) return pagedGrid(content, (page) => `/api/discover/list?key=${disc.list.key}&page=${page}`, signal, 'grid cs-grid', upcomingCard);
    return pagedGrid(content, (page) => `/api/discover/list?key=${disc.list.key}&page=${page}`, signal);
  }

  if (disc.genre) {
    const g = disc.genre;
    content.before(h('div', { class: 'discover-head' },
      h('button', { class: 'back-link', onclick: () => { disc.genre = null; renderDiscover(); } }, T('‹ Discover')),
      h('h3', {}, g.name),
      segmented(SORT_LABELS, disc.sort, (sort) => { disc.sort = sort; renderDiscover(); }, T('Sort by'))));
    return pagedGrid(content, (page) => `/api/discover/genre?type=${disc.type}&movie=${g.movie || ''}&tv=${g.tv || ''}&sort=${disc.sort}&page=${page}`, signal);
  }

  content.replaceChildren(homeSkeleton());
  // Anime and Asian drama: no daypart or holidays. For you, Moods and Popular on Lilin keep to that tab, built from
  // what you watch there (server.js tab-taste.js); its categories ranked by it lead Moods and move up as rows.
  const anime = disc.type === 'anime' || disc.type === 'drama';
  const tabMoods = anime ? cachedApi(`/api/discover/moods?type=${disc.type}`, signal).catch(() => null) : null;
  try {
    const data = await cachedApi(`/api/discover/home?type=${disc.type}`, signal);
    const ranked = anime ? await Promise.race([tabMoods, new Promise((r) => setTimeout(r, 800))]) : null; // never holds the page long
    // Popular on Lilin arrives separately (it's quick, but shouldn't hold up TMDB's rows).
    const popularSlot = h('div', { class: 'popular-slot' });
    const rawRows = disc.type === 'all' ? mergeHomeRows(data.rows) : tasteOrder(data.rows, ranked?.moods);
    const rows = disc.type === 'anime' ? [] : rawRows.map((r) => (comingSoon.handles(r.key) ? comingSoon.row(r) : row(r))); // comingsoon: dated cards
    const [trending, ...rest] = rows;
    const moods = disc.type === 'anime' ? null : anime ? vibesUi.tabRow(tabMoods, signal) : pickUi.tile(signal).catch(() => null) // pick: the first Moods tile
      .then((pick) => vibesUi.row(disc.type, signal, { lead: pick })); // vibes: the Moods row
    const fy = forYouSeeds().then((seeds) => (seeds.length || hasTaste(tasteOf(state.me)) ? forYouRows(seeds, signal) : null));
    // One seasonal slot: a holiday row in its week (Christmas, Halloween…), else Good morning / Late night (daypart)
    const moment = !anime && holidayUi.row(disc.type, signal).catch(() => null).then((r) => r || daypartUi.row(disc.type, signal));
    // Every block has an id, so Customize home (home-layout.js) can hide and move it per tab.
    const tmdbIds = rawRows.map((r) => r.key);
    // Anime (anime-home.js): a few AniList-style sections, your two genres, and every genre in one Genres block.
    const ani = disc.type === 'anime' ? animeSections(data.rows, ranked?.moods) : null;
    const aniBlock = (r) => ({ id: r.key, title: r.title, el: r.key === ANIME_TOP ? animeHome.topList(r)
      : r.key === ANIME_UPCOMING ? carousel(r.title, h('ul', { class: 'shelf-items cs-items', tabindex: '0', 'aria-label': r.title }, r.items.map(upcomingCard)), seeAllFor(r)) : row(r) });
    const lilinBlock = { id: 'popular-lilin', title: T('Popular on Lilin'), el: popularSlot };
    const listBlocks = ani
      ? [...ani.main.slice(0, 2).map(aniBlock), lilinBlock, ...ani.liked.map(aniBlock), ...ani.main.slice(2).map(aniBlock)]
      : [{ id: tmdbIds[0], title: rawRows[0]?.title, el: trending }, lilinBlock,
        ...rest.map((el, i) => ({ id: tmdbIds[i + 1], title: rawRows[i + 1].title, el }))];
    const moodsBlock = ani
      ? { id: 'moods', title: T('Genres'), el: rowSlot(Promise.resolve(tabMoods).then((m) => animeHome.genreBlock(animeSections(data.rows, m?.moods).genres)), signal) }
      : { id: 'moods', title: T('Moods'), el: rowSlot(moods, signal) };
    const blocks = [
      { id: 'continue', title: T('Continue watching'), el: continueRow() },
      { id: 'queue', title: T('Your queue'), el: playQueue.homeRow() }, // queue: only while something is queued
      { id: 'my-list', title: T('My list'), el: savedRow() }, // My list: right under Continue watching
      disc.type !== 'movie' && sharesSocial() && { id: 'with-friends', title: T('Watching with friends'), el: rowSlot(pactsUI.homeRow(signal, disc.type), signal) }, // together: pacts, then friends part-way through what you watch
      { id: 'new-episodes', title: T('New episodes'), el: rowSlot(newEpisodesRow(signal), signal) },
      { id: 'time-fit', title: T('Got some time?'), el: rowSlot(timePlanUi.row(disc.type, signal), signal) }, // timeplan: what fits in the time you have
      { id: 'for-you', title: T('For you'), el: rowSlot(fy.then((x) => x?.row || null), signal) },
      { id: 'because', title: T('Because you watched …'), el: rowSlot(fy.then((x) => x?.because || null), signal) },
      moment && { id: 'moment', title: T('Holidays and time of day'), el: rowSlot(moment, signal) },
      moodsBlock,
      ...listBlocks,
    ].filter((b) => b && b.id);
    disc.home = { tab: disc.type, list: blocks.map(({ id, title }) => ({ id, title })) };
    content.replaceChildren(...[
      ...homeTop(data.featured.length ? billboard(data.featured, { signal, label: anime ? T('New this season') : T('Trending this week') }) : null),
      ...homeLayout.apply(disc.type, blocks),
      h('div', { class: 'hl-foot' }, h('button', { type: 'button', class: 'chip hl-open', onclick: (e) => openCustomizeHome(e.currentTarget) }, icon('pencil'), h('span', {}, T('Customize home')))),
    ].filter(Boolean));
    if (popularSlot.isConnected) social.popularShelf(disc.type, { carousel, titleCard, signal }).then((shelf) => { if (shelf && !signal.aborted) popularSlot.replaceWith(shelf); });
  } catch (err) {
    if (err.name !== 'AbortError') content.replaceChildren(notice(T('Couldn’t load Discover'), err.message, renderDiscover));
  }
}
// The top of Discover (and of Documentaries): search (phones), the billboard and the control row.
// (The "Right now" strip is off: Oliver found it annoying. right-now.js stays for now; unused.)
function homeTop(bb) {
  return [bb, discoverControls()].filter(Boolean);
}
// Documentaries draws its own billboard: the same top goes with it.
const docsBillboard = (items, o) => { const f = document.createDocumentFragment(); f.append(...homeTop(billboard(items, o))); return f; };

// ---- Right now (right-now.js): what it ranks, and what its rows do ----
const rnData = { parties: null, partiesAt: 0, wrapped: undefined };
function rightNowContext() {
  const jobs = state.convert?.active || (state.convert?.current ? [state.convert.current] : []);
  return {
    now: Date.now(), locale, owner: Boolean(state.status?.admin), entries: unifiedLibrary(),
    parties: (rnData.parties || []).map((p) => ({ token: p.token, startsAt: p.startsAt, started: p.started, mine: p.mine, host: p.host,
      title: partyTitle(p.media), poster: state.library.find((f) => f.id === p.media?.id)?.poster })),
    played: (f) => Boolean(savedProgress(libraryFile(f))),
    convert: (e) => jobs.find((j) => e.files.some((f) => f.converting && j.name === f.file))?.percent ?? null,
    travel: travelView.items, touch: touchDevice(), wrapped: rnData.wrapped || null,
  };
}
// Parties (a minute old at most) and the Wrapped season arrive after the page; the strip updates when they do.
async function loadRightNow(force = false) {
  const jobs = [];
  if (force || Date.now() - rnData.partiesAt > 60000) {
    rnData.partiesAt = Date.now();
    jobs.push(api('/api/watch/parties').then((d) => { rnData.parties = d.parties || []; }).catch(() => {}));
  }
  const year = state.status?.wrapped?.year;
  if (year && rnData.wrapped === undefined) {
    rnData.wrapped = null;
    let hidden = null, seen = null;
    try { hidden = localStorage.getItem('lilin:wrappedHidden'); seen = localStorage.getItem('lilin:wrappedSeen'); } catch { /* private mode */ }
    if (hidden !== String(year)) jobs.push(api(`/api/me/wrapped?year=${year}`).then((w) => { if (!w.empty) rnData.wrapped = { year, again: seen === String(year) }; }).catch(() => {}));
  }
  if (!jobs.length) return;
  await Promise.all(jobs);
  rightNow.update();
}
async function runRightNow(a, opener) {
  if (a.do === 'join') return offerWatchRoom(a.token);
  if (a.do === 'route') return setView(a.to);
  if (a.do === 'title') return openUnifiedTitle(a.entry, opener);
  if (a.do === 'wrapped') return openWrapped(a.year, opener);
  if (a.do === 'travel') return openTravelList(opener);
  if (a.do === 'play') {
    const e = a.entry;
    e.files.forEach(rightNow.played);
    const up = e.show && nextUp(e.show.id);
    if (up?.f || e.files[0]) return openPlayer(libraryFile(up?.f || e.files[0]));
    const x = entryTarget(e);
    return x ? playTitle(x, opener) : openUnifiedTitle(e, opener);
  }
}
// A Right now row's title as a Play target: a film, or the episode a show's transfer brings.
function entryTarget(e) {
  const d = e.transfers[0];
  if (!d?.tmdbId) return null;
  const t = { type: e.show || d.mediaType === 'tv' ? 'tv' : 'movie', id: Number(d.tmdbId), title: e.name, poster: e.poster, backdrop: d.backdrop };
  if (t.type === 'movie') return { t };
  const ep = d.episodes?.[0] || (d.episode != null ? { season: d.season, episode: d.episode } : null);
  return ep ? { t, season: ep.season, episode: ep.episode } : null;
}
const rightNow = createRightNow({ h, icon, toast, context: rightNowContext, run: runRightNow });
// ---------- Library ----------
let libraryRequest = null;
let libraryLastChecked = 0;
let libraryProgressRevision = 0;
function invalidateLibraryProgress() { libraryProgressRevision++; }
let librarySignature = null;
let libraryRenderPending = false;
let libraryRefreshNeeded = false;
const libraryContentSignature = (data) => JSON.stringify([
  [...data.items].sort((a, b) => String(a.id).localeCompare(String(b.id))),
  [...(data.server || [])].sort((a, b) => String(a.id).localeCompare(String(b.id))),
  [...(data.shows || [])].sort((a, b) => String(a.id).localeCompare(String(b.id))),
]);
function loadLibrary() {
  if (!state.status.library) return Promise.resolve(false);
  if (libraryRequest) return libraryRequest;
  libraryLastChecked = Date.now();
  libraryRequest = (async () => {
    try {
      const data = await api('/api/library', { signal: AbortSignal.timeout(15000) });
      const signature = libraryContentSignature(data);
      const changed = signature !== librarySignature || state.libraryError !== null;
      if (signature !== librarySignature) {
        state.libraryItems = data.items;
        state.library = data.items.map(applyVersion);
        if (pendingDeletes.size) dropFromLibrary([...pendingDeleteIds()]); // still inside their Undo time
        state.server = data.server || [];
        state.libraryShows = data.shows || [];
        librarySignature = signature;
      }
      state.libraryError = null;
      libraryRenderPending ||= changed;
      updateUpNext();
      return changed;
    } catch (err) {
      const changed = state.libraryError !== err.message;
      state.libraryError = err.message;
      libraryRenderPending ||= changed;
      return changed;
    } finally { libraryRequest = null; }
  })();
  return libraryRequest;
}

// Background refreshes leave open sheets and the player intact. Restore the focused card and
// scroll position when the library itself changes; unchanged responses never rebuild its DOM.
function renderUpdatedLibrary() {
  if (!libraryRenderPending || state.view !== 'library' || overlayStack.length) return;
  const body = $('#library-body');
  const focused = document.activeElement;
  const key = focused?.getAttribute?.('data-library-focus');
  if (body.contains(focused) && !key) return; // an unkeyed control is currently being used
  const matches = key ? [...body.querySelectorAll('[data-library-focus]')].filter((el) => el.getAttribute('data-library-focus') === key) : [];
  const index = matches.indexOf(focused);
  const x = window.scrollX, y = window.scrollY;
  renderLibrary();
  if (key) [...body.querySelectorAll('[data-library-focus]')].filter((el) => el.getAttribute('data-library-focus') === key)[Math.max(0, index)]?.focus({ preventScroll: true });
  window.scrollTo(x, y);
}

async function loadConvert() {
  try { const next = await api(`/api/convert?plays=${extraPlayable()}`); if (state.convert?.current?.name && state.convert.current.name !== next.current?.name) libraryRefreshNeeded = true; state.convert = next; } catch { state.convert = null; }
}

// What each conversion job is for (src/convert.js sets `purpose`): one file can get two jobs,
// an MP4 for Apple devices and later an H.264 copy for browsers that can't play HEVC.
const CONVERT_PURPOSE = {
  apple: T('Making an MP4 copy that plays on iPhone and Apple TV'),
  'browser-h264': T('Making a one-time H.264 copy for browsers that can’t play HEVC. You can already watch it.'),
  'browser-audio': T('Making a browser copy with audio every browser can play. You can already watch it.'),
  subtitles: T('Saving the original’s subtitles before it’s removed'),
};

// Conversion progress banner shown at the top of the library.
let convertFailuresOpen = false;
function renderConvertBanner() {
  const el = $('#convert-banner');
  if (!el) return;
  const c = state.convert;
  const parts = [];
  const running = c?.active || (c?.current ? [c.current] : []);
  if (running.length) {
    running.forEach((cur, i) => {
      const bits = [h('strong', {}, `${cur.percent || 0}%`),
        cur.mode === 'Re-encoding' ? T('re-encoding') : cur.mode === 'Saving subtitles' ? T('saving subtitles') : T('quick repackage'),
        cur.speed && T('{0} speed', cur.speed),
        cur.eta != null && fmtEta(cur.eta),
        i === running.length - 1 && c.queued > 0 && T('{0} more waiting', c.queued)];
      parts.push(h('div', { class: 'convert-job' },
        h('div', { class: 'row-title' }, T('Preparing playback: {0}', cur.name)),
        h('div', { class: 'dl-state' }, CONVERT_PURPOSE[cur.purpose] || CONVERT_PURPOSE.apple),
        h('div', { class: 'bulbs', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100',
          'aria-valuenow': String(Math.floor(cur.percent || 0)), 'aria-label': T('Conversion progress'),
          style: `--p:${cur.percent || 0}%` }, h('i')),
        h('div', { class: 'dl-stats' }, bits.filter(Boolean).map((b) => (b instanceof Node ? b : h('span', {}, b))))));
    });
  } else if (c && !c.enabled && c.reason && !/turned off/i.test(c.reason)) {
    parts.push(h('div', { class: 'dl-state' }, T('Automatic MP4 conversion is off. {0}', c.reason)));
  }
  // The banner redraws on every poll (2 s on Downloads); skip identical redraws and keep the failures fold as it was
  // left, it snapped shut after a few seconds (ebi 2026-12-16).
  const key = JSON.stringify([running, c?.enabled, c?.reason, c?.queued, c?.recentFailures]);
  if (el._key === key) return;
  el._key = key;
  if (c?.recentFailures?.length) {
    parts.push(h('details', { class: 'convert-failures', open: convertFailuresOpen || null, ontoggle: (e) => { convertFailuresOpen = e.currentTarget.open; } },
      h('summary', {}, (c.recentFailures.length > 1 ? T('{0} files couldn’t be converted', c.recentFailures.length) : T('{0} file couldn’t be converted', c.recentFailures.length))),
      h('ul', {}, c.recentFailures.map((f) => h('li', {}, h('strong', {}, f.name), ` ${f.error}`)))));
  }
  el.hidden = !parts.length;
  el.replaceChildren(...parts);
}

// The owner's Downloads page (House › Downloads) keeps its rows here between renders.
let libraryUI = null;
const unifiedLibrary = () => libraryUnion(state.library, state.libraryShows, state.downloads);
// "Pappa", "Pappa and Anita", "Pappa, Anita and Home network"
const nameList = (names) => names.length < 2 ? names.join('') : T('{0} and {1}', names.slice(0, -1).join(', '), names[names.length - 1]);
// The people this person shares one library with (the owner sets it in House › People).
const libraryMates = () => (state.me?.sharedWith || []).map((m) => m.name);

// ---- House › Downloads (owners): there is no Library tab any more (play first) ----
// The old Library view (#view-library) draws the owner's Downloads page: transfers that need a look and the ones on
// their way, copies for this phone and the clean-up rule.
// Rows are kept between renders, so polling never steals focus.
function renderLibrary() {
  libraryRenderPending = false;
  const body = $('#library-body');
  if (!libraryUI || !body.contains(libraryUI.root)) {
    const root = h('div', { class: 'house-downloads' });
    libraryUI = { root, content: root, dl: null };
    body.replaceChildren(root);
  }
  renderLibraryDownloads(state.me?.isOwner ? libraryUnion(state.library, state.libraryShows, state.downloads, { everyone: true }) : unifiedLibrary());
  updateOpenTitle();
}

// "214 titles · 1.2 TB" and the cleanup rule.
function libraryFoot(all) {
  const mine = state.library;
  const line = [plural(all.filter((e) => e.files.length).length, 'title'), fmtBytes(mine.reduce((n, f) => n + (f.size || 0), 0))].join(' · ');
  // the readout on top already says how many titles and how much space (owners); the line stays for everyone else
  return [!state.me?.isOwner && h('p', {}, line),
    h('p', { class: 'muted' }, T('Downloads older than a month that nobody has watched in 30 days are deleted, to keep space free. Press Play and they come back.'))].filter(Boolean);
}

// ---- Downloads: everything about transfers, in one place ----
// Preparing playback, Needs attention and On the way (one row per title, ⋯ = its transfers), then
// On this phone and the line about what's here.
const touchDevice = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
function renderLibraryDownloads(all) {
  if (!libraryUI.dl) {
    const actions = h('div', { class: 'lib-actions' },
      state.status.torrents && canDownload() && h('button', { type: 'button', class: 'chip', onclick: (e) => findTorrents('', e.currentTarget) }, icon('search'), T('Find torrents')));
    const section = (title, cls = 'rn-list') => { const list = h('ul', { class: cls }); return { list, node: h('section', { class: 'shelf dl-section', 'aria-label': title, hidden: true }, h('h3', { class: 'lib-subhead' }, title), list) }; };
    libraryUI.dl = { attention: section(T('Needs attention')), onway: section(T('On the way')), phone: section(T('On this phone'), 'rows travel-list'),
      rows: new Map(), notices: h('div'), empty: h('div'), foot: h('div', { class: 'library-foot' }), read: h('div', { class: 'dl-read-slot' }) };
    const d = libraryUI.dl;
    libraryUI.content.append(...[d.read, actions.childElementCount && actions,
      h('section', { class: 'shelf dl-section' }, h('div', { class: 'dl convert-banner', id: 'convert-banner', hidden: true })),
      d.attention.node, d.onway.node, d.empty, d.phone.node, d.notices, d.foot].filter(Boolean));
  }
  const d = libraryUI.dl;
  const attention = all.filter((e) => e.attention), onway = all.filter((e) => !e.attention && (e.active.length || e.preparing));
  const seen = new Set();
  for (const [sec, list] of [[d.attention, attention], [d.onway, onway]]) {
    list.forEach((e, i) => {
      let row = d.rows.get(e.key);
      if (!row) { row = downloadRow(e); d.rows.set(e.key, row); }
      updateDownloadRow(row, e);
      seen.add(e.key);
      if (sec.list.children[i] !== row) sec.list.insertBefore(row, sec.list.children[i] || null);
    });
    sec.node.hidden = !list.length;
  }
  for (const [key, row] of d.rows) if (!seen.has(key)) { row.remove(); d.rows.delete(key); }
  downloadsReadout(d.read, all, attention, onway);
  const busy = attention.length + onway.length > 0 || Boolean(state.convert?.active?.length || state.convert?.current);
  const emptyKey = busy ? '' : 'empty';
  if (d.empty.dataset.key !== emptyKey) {
    d.empty.dataset.key = emptyKey;
    // Pulse's quiet panel instead of the marquee empty state (ebi 12-15 "ugly, reminds me of marquee"): a flat, unlit
    // meter and two lines
    d.empty.replaceChildren(busy ? '' : h('div', { class: 'dl-idle' },
      h('span', { class: 'dl-idle-kick' }, T('Idle')),
      h('span', { class: 'dl-idle-meter', 'aria-hidden': 'true' }),
      h('strong', { class: 'dl-idle-word' }, T('Nothing on its way')),
      h('p', { class: 'dl-idle-text' }, T('Everything people press Play on that isn’t here yet shows here while it downloads.'))));
  }
  const footKey = JSON.stringify([all.filter((e) => e.files.length).length, state.library.reduce((n, f) => n + (f.size || 0), 0)]);
  if (d.foot.dataset.key !== footKey) {
    d.foot.dataset.key = footKey;
    d.foot.replaceChildren(...libraryFoot(all));
  }
  const copies = travelOrder(travelView.items);
  d.phone.node.hidden = !copies.length && !touchDevice();
  const phoneKey = JSON.stringify(copies.map((i) => [i.id, i.quality, i.state, i.percent, i.url, i.downloadedAt]));
  if (d.phone.key !== phoneKey) {
    d.phone.key = phoneKey;
    d.phone.list.replaceChildren(...(copies.length ? travelRows(copies, () => { d.phone.key = null; renderLibrary(); })
      : [h('li', { class: 'muted dl-none' }, T('Copies you save to watch offline show here.'))]));
  }
  const errors = [state.downloadsError && T('Downloads unavailable: {0}', state.downloadsError)].filter(Boolean);
  if (d.notices.textContent !== errors.join(' ')) d.notices.replaceChildren(...errors.map(message => h('p', { class: 'library-source-notice', role: 'status' }, message)));
  renderConvertBanner();
}
// House → Downloads' readout, in Pulse's language (ebi 12-15): a lamp (red while something needs a look), what's
// happening in one big line, the speed, and cells for on the way, needs a look, titles here and space used. Redrawn
// only when what it says changes (the list under it ticks every few seconds).
function downloadsReadout(slot, all, attention, onway) {
  const speed = onway.reduce((n, e) => n + (e.speed > 0 ? e.speed : 0), 0);
  const titles = all.filter((e) => e.files.length).length;
  const used = state.library.reduce((n, f) => n + (f.size || 0), 0);
  const words = attention.length ? (attention.length === 1 ? T('1 download needs a look') : T('{0} downloads need a look', attention.length))
    : onway.length ? (onway.length === 1 ? T('1 title on the way') : T('{0} titles on the way', onway.length)) : T('Nothing downloading');
  const sub = [speed > 0 ? `${fmtBytes(speed)}/s` : onway.length ? T('waiting for peers') : T('all quiet'), T('{0} on the server', plural(titles, 'title'))].join(' · ');
  const key = JSON.stringify([words, sub, onway.length, attention.length, titles, Math.round(used / 1e9)]);
  if (slot.dataset.key === key) return;
  slot.dataset.key = key;
  // "37 MB": the number big, the unit small beside it, so the cell never wraps onto two lines.
  const value = (n) => { const m = /^([\d.,]+)\s+(\S+)$/.exec(String(n)); return m ? [m[1], h('span', { class: 'hx-unit' }, m[2])] : [String(n)]; };
  const cell = (n, label, hot) => h('div', { class: `hx-cell${hot ? ' is-hot' : ''}` }, h('b', {}, ...value(n)), h('small', {}, label));
  slot.replaceChildren(h('div', { class: `hx-read dl-read${attention.length ? ' has-issues' : onway.length ? '' : ' is-wait'}` },
    h('div', { class: 'hx-state' },
      h('span', { class: 'hx-kick' }, h('i', { class: 'hx-lamp', 'aria-hidden': 'true' }), T('Downloads')),
      h('strong', { class: 'hx-word' }, words),
      h('span', { class: 'hx-sub' }, sub)),
    h('div', { class: 'hx-cells' },
      cell(onway.length, T('On the way')),
      cell(attention.length, T('Need a look'), attention.length > 0),
      cell(titles, T('Titles here')),
      cell(fmtBytes(used).replace(/\s+/, ' '), T('Space used')))));
}
// One title's downloads as a row: art, name, state and percent, a bar, and ⋯ for the transfers (Pause, Delete, Retry).
function downloadRow(e) {
  const row = h('li', { class: 'rn-row' },
    h('button', { type: 'button', class: 'rn-open', 'data-library-focus': `dl-${e.key}`, onclick: (ev) => openUnifiedTitle(row._entry, ev.currentTarget) },
      h('span', { class: 'rn-thumb' }), h('span', { class: 'rn-text' }, h('strong', { class: 'rn-title' }), h('span', { class: 'rn-sub' }))),
    h('b', { class: 'rn-pct', 'aria-hidden': 'true' }),
    h('button', { type: 'button', class: 'hit44 rn-more', 'data-library-focus': `dl-more-${e.key}`, onclick: (ev) => openTransferDetails(row._entry, ev.currentTarget) }, h('span', { class: 'icon-btn rn-more-face', 'aria-hidden': 'true' }, icon('more'))),
    h('span', { class: 'rn-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i')));
  return row;
}
// "Started by ebi", "Started by Oliver and ebi" (owners see every download, so each row says whose it is).
function startedBy(e) {
  const list = e.active.length ? e.active : e.transfers;
  if (!state.me?.isOwner || !list.length) return '';
  const names = [...new Set(list.map((d) => (d.owner && d.owner === state.me?.name ? T('you') : d.owner || T('the server'))))];
  return T('Started by {0}', nameList(names));
}
function updateDownloadRow(row, e) {
  const old = row._entry;
  row._entry = e;
  if (!old || old.poster !== e.poster) row.querySelector('.rn-thumb').replaceChildren(e.poster ? h('img', { src: e.poster, alt: '', loading: 'lazy', decoding: 'async' }) : icon('download'));
  const pct = e.progress == null ? null : Math.floor(e.progress * 100);
  row.querySelector('.rn-title').textContent = e.name;
  const sub = row.querySelector('.rn-sub');
  // Once it's downloaded, "100%" says nothing: the state says what's happening now (with its own percent).
  sub.textContent = [e.state, e.speed > 0 && `${fmtBytes(e.speed)}/s`, startedBy(e)].filter(Boolean).join(' · ');
  // the percent stands on its own on the right, as a readout (Pulse's language); the bar under the text says it too
  const pctEl = row.querySelector('.rn-pct');
  if (pctEl) pctEl.textContent = pct != null && pct < 100 ? `${pct}%` : '';
  row.classList.toggle('is-alert', e.attention);
  row.classList.toggle('is-paused', e.state === T('Paused'));
  row.querySelector('.rn-more').setAttribute('aria-label', T('Download details for {0}', e.name));
  const bar = row.querySelector('.rn-bar');
  bar.hidden = pct == null;
  bar.setAttribute('aria-label', T('{0} download progress', e.name));
  if (pct != null) { bar.setAttribute('aria-valuenow', String(pct)); bar.firstChild.style.width = `${pct}%`; }
}

function openUnifiedTitle(entry, opener) {
  const hashes = entry.transfers.map(d => d.hash);
  if (entry.show) return openShow(entry.show.id, opener, hashes);
  if (entry.files.length) return openFilm(entry.files[0], opener);
  openTitle({ fileId: `entry:${entry.key}`, hashes }, opener);
}
// ---------- shows ----------
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? T(one) : T(many)}`;
const episodeCount = (files) => new Set(files.map((f) => `${f.season}:${f.episode}`)).size;
// TMDB's season names are cached in English; the plain ones have a translation of their own.
const localSeasonName = (name, n) => (/^(Season \d+|Specials)$/.test(String(name || '')) || !name ? seasonName(n) : name);
const seasonName = (n) => (n === 0 ? T('Specials') : T('Season {0}', n));

// Library cards share the same identity as playback, including old browser resume points.
const libraryFile = (f) => ({ ...f, kind: 'lib', key: f.id, done: true });
// Partway: past 1 %, or a minute in (1 % of a four-hour film is 2.5 min), and not at the end.
// 90 % in counts as finished (the server's FINISHED_SHARE): long credits, or the last scene skipped.
const FINISHED_SHARE = 0.9;
const partlyWatched = (p) => p?.duration > 0 && (p.time >= 60 || p.time / p.duration > 0.01) && p.time / p.duration < FINISHED_SHARE;

function libraryEntries(items) {
  const shows = new Map(state.libraryShows.map((s) => [s.id, s]));
  const grouped = new Map();
  const entries = [];
  for (const f of items) {
    const show = shows.get(f.show);
    if (!show) { entries.push({ name: f.filmTitle || f.title, files: [f] }); continue; }
    if (!grouped.has(show.id)) {
      const entry = { show, name: show.title, files: [] };
      grouped.set(show.id, entry);
      entries.push(entry);
    }
    grouped.get(show.id).files.push(f);
  }
  return entries;
}

// Continue watching scrolls like the Discover rows: arrows beside the title, hidden while every card fits.
function continueShelf(cards) {
  return carousel(T('Continue watching'),
    h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': T('Continue watching') }, cards), null, 'library-shelf continue-shelf');
}

// 16:9 artwork (episode stills, backdrops). Each source is tried in turn, then a themed placeholder.
// A source is a URL, or { src, contain: true } for a portrait poster shown whole. With `sizes`, TMDB's
// small stills also offer the 780px version, for large cards on high-density screens.
function wideArt(sources, cls = '', sizes = null) {
  const list = sources.map((s) => (typeof s === 'string' ? { src: s } : s)).filter((s) => s?.src);
  const next = () => {
    const s = list.shift();
    const srcset = sizes && /\/t\/p\/w300\//.test(s?.src) ? `${s.src} 300w, ${s.src.replace('/t/p/w300/', '/t/p/w780/')} 780w` : null;
    return s ? h('img', { src: s.src, srcset, sizes: srcset && sizes, alt: '', loading: 'lazy', decoding: 'async', class: s.contain ? 'is-contained' : null, onerror: (e) => e.currentTarget.replaceWith(next()) })
      : h('div', { class: 'wide-art-fallback', 'aria-hidden': 'true' }, icon('tv'));
  };
  return h('div', { class: `wide-art ${cls}`.trim() }, next());
}
// TMDB art for an episode: its own still, then the show's backdrop.
const episodeArt = (still, show, cls, sizes) => wideArt([still, show?.backdrop], cls, sizes);

// Continue watching: a sharp frame where you stopped, grabbed from the video by the server (cached there,
// times rounded to 10 s). It fades in over the still once it has loaded; if the video is gone the still stays.
function stoppedFrame(id, time, art) {
  const url = `/api/media/lib/${encodeURIComponent(id)}/still?t=${Math.floor(time / 10) * 10}`;
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    if (!art.isConnected && !art.parentNode) return;
    const frame = h('span', { class: 'continue-frame', 'aria-hidden': 'true' }, h('i', { style: `background-image:url("${url}")` }));
    art.insertBefore(frame, art.querySelector('.poster-progress'));
    requestAnimationFrame(() => requestAnimationFrame(() => frame.classList.add('is-in')));
  };
  img.src = url;
}
const CONTINUE_SIZES = '(min-width: 1600px) 420px, (min-width: 900px) 340px, (min-width: 600px) 300px, 74vw'; // --row-wide
// Continue watching: landscape cards that resume playback. Episodes show their still, films a backdrop.
function continueCard(f, progress) {
  const show = state.libraryShows.find((s) => s.id === f.show);
  const name = show?.title || f.filmTitle || f.title;
  // progress null = "Up next": the episode after the last one you finished.
  const left = progress ? T('{0} min left', Math.max(1, Math.ceil((progress.duration - progress.time) / 60))) : T('Up next');
  const pct = progress ? progress.time / progress.duration * 100 : 0;
  // No countdown to the automatic delete (play first): one that leaves just gets ready again when it's played.
  const art = f.season != null && !f.playNow ? episodeArt(f.still, show, '', CONTINUE_SIZES) : wideArt([f.backdrop, { src: f.poster, contain: true }]);
  // spoilers: an Up next card past your next episode (a gap in what's here; filler passed over doesn't count) keeps its picture hidden
  const hidden = !progress && !f.playNow && f.show && f.season != null && spoilers.view(titleKeyOf({ show: f.show }),
    { skip: (sn, k) => fillerGuide.skips({ show: f.show, season: sn, episode: k }) }).hides(f.season, f.episode);
  if (hidden) spoilers.veil(art);
  if (progress) art.append(h('span', { class: 'poster-progress', 'aria-label': T('{0}% watched', Math.round(pct)) }, h('i', { style: `width:${pct}%` })));
  if (progress?.time > 20 && f.id) stoppedFrame(f.id, progress.time, art);
  return dozeUI.note(h('li', { class: `continue-card${progress ? '' : ' is-up-next'}` }, // doze: "You may have fallen asleep in…" under the card
    h('button', { type: 'button', class: 'hit44 continue-hit', 'aria-label': T('More for {0}', name), title: T('More'), onclick: (e) => openContinueMenu(f, progress, name, e.currentTarget) }, h('span', { class: 'continue-more', 'aria-hidden': 'true' }, icon('more'))),
    h('button', { type: 'button', class: 'title-card', 'data-library-focus': `play-${f.id || f.key}`, onclick: (e) => (f.parked ? continueDetails(f, null, e.currentTarget) : openPlayer(f.playNow ? f : libraryFile(f))) },
      art, h('div', { class: 'name' }, h('span', { class: 'continue-title', title: T('Details'),
        // The name opens the title page instead of playing (the rest of the card still resumes).
        onclick: (e) => { e.stopPropagation(); continueDetails(f, show, e.currentTarget.closest('button')); } }, name)),
      f.season != null && f.episodeName && !hidden?.title && h('div', { class: 'sub continue-episode' }, f.episodeName),
      h('div', { class: 'sub' }, [episodeLabel(f), left, f.parked && T('Downloads again when you play')].filter(Boolean).join(' · ')))), f);
}

// A Continue watching card's title page. Play now cards (still downloading) open the TMDB title.
function continueDetails(f, show, opener) {
  if (show) return openShow(show.id, opener);
  if (f.playNow) return f.tmdbId != null ? openDetails({ type: f.season != null || f.show ? 'tv' : 'movie', id: Number(f.tmdbId), title: f.filmTitle || f.title }, opener) : null;
  return openFilm(f, opener);
}
// The ⋯ on a Continue watching card: mark it watched (everywhere), or just take it off the row.
function openContinueMenu(f, progress, name, opener) {
  const file = f.playNow ? f : libraryFile(f), ref = progressRef(file);
  const label = [name, f.season != null && episodeLabel(f)].filter(Boolean).join(' · ');
  // The card goes at once (on Discover and in the library); the next library render agrees.
  const refresh = () => {
    const li = opener?.closest('li'), list = li?.parentElement;
    li?.remove();
    if (list && !list.children.length) list.closest('.continue-shelf')?.remove();
    invalidateLibraryProgress(); libraryRenderPending = true;
  };
  const choose = (fn) => () => { closeTopOverlay(); fn(); refresh(); };
  const watched = choose(() => {
    delete state.progress[ref];
    try { localStorage.removeItem(resumeKey(file)); } catch { /* blocked */ }
    noteFinished(f);
    api('/api/me/progress', jsonPost({ ref, time: null, duration: progress?.duration || 0, watched: 0, about: watchAbout(file) })).catch(() => toast(T('Couldn’t save that. Try again.')));
  });
  const hide = choose(() => {
    // Hidden at once here; the server's own time replaces the placeholder (progress times are server times too).
    const key = continueKey(f);
    state.hidden = { ...(state.hidden || {}), [key]: Number.MAX_SAFE_INTEGER };
    api('/api/me/continue/hide', jsonPost({ key })).then((r) => { state.hidden = { ...state.hidden, [key]: r.at }; }, () => {
      state.hidden = { ...state.hidden }; delete state.hidden[key];
      invalidateLibraryProgress(); libraryRenderPending = true;
      toast(T('Couldn’t save that. Try again.'));
    });
  });
  // A readout (where you are) over a numbered command list, in the panel language of the rest of the skin.
  const pct = progress?.duration ? Math.min(100, progress.time / progress.duration * 100) : 0;
  const details = () => dismissTopOverlay().catch(() => {}).then(() => continueDetails(f, f.show != null && state.libraryShows.find((s) => s.id === f.show), opener));
  const act = (n, ic, text, note, onclick) => h('button', { type: 'button', class: 'cm-act', onclick },
    h('span', { class: 'cm-ix', 'aria-hidden': 'true' }, n), icon(ic),
    h('span', { class: 'cm-txt' }, h('b', {}, text), h('small', {}, note)),
    h('span', { class: 'cm-go', 'aria-hidden': 'true' }, icon('chevron')));
  const sub = [episodeLabel(f), f.season != null && f.episodeName].filter(Boolean).join(' · ');
  // queue: this film or episode into the play queue (not one that's still downloading)
  const queued = !f.playNow && queueItemOf(f, name);
  const toQueue = (next) => () => { closeTopOverlay(); playQueue.add(queued, { next }); };
  $('#picker-body').replaceChildren(h('div', { class: 'cm' },
    h('p', { class: 'ph-kick cm-kick' }, T('Continue watching')),
    h('h2', { id: 'picker-title', class: 'cm-title', 'aria-label': label }, name),
    sub && h('p', { class: 'cm-sub' }, sub),
    h('div', { class: 'cm-read' },
      progress && h('span', { class: 'cm-meter', 'aria-hidden': 'true' }, h('i', { style: `width:${pct}%` })),
      h('span', {}, progress ? T('{0} min left', Math.max(1, Math.ceil(((progress.duration || 0) - (progress.time || 0)) / 60))) : T('Up next'))),
    h('div', { class: 'cm-list' },
      act('01', 'info', T('Details'), T('Open the title page'), details),
      act('02', 'check', T('Mark as watched'), T('Counts as finished on all your devices'), watched),
      act('03', 'eyeOff', T('Remove from Continue watching'), T('Hidden on all your devices. Your place is kept.'), hide),
      queued && act('04', 'playNext', T('Play next'), T('First in your queue'), toQueue(true)),
      queued && act('05', 'queue', T('Add to queue'), T('Last in your queue'), toQueue(false)))));
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus({ preventScroll: true })));
}

// ---------- Play: the only action (play first) ----------
// target: { t } a film (or a show: its next episode), or { t, season, episode } one episode. Yours plays; someone
// else's copy here joins your library and plays; anything else opens the player on Getting it ready
// (getting-ready.js) while the server finds a copy (a cold start, src/cold-start.js) and the start of the video
// arrives, and the picture takes over by itself. body: the smart-download request that fetches it (films pass their
// own, with the Dubbed choice); none = only wait for what's already coming.
const isEpisodeTarget = (x) => x.season != null && x.episode != null;
const sameEpisode = (x, f) => f.season === x.season && f.episode === x.episode;
function targetFile(x) {
  const files = x.t.type === 'tv' ? matchesFor(x.t).filter((f) => f.kind === 'lib') : titleState(x.t).ready.filter((f) => f.kind === 'lib');
  return files.find((f) => (isEpisodeTarget(x) ? sameEpisode(x, f) : f.season == null) && !f.converting) || null;
}
function targetServerCopy(x, { dub = false } = {}) {
  const copies = rankCopies(serverMatchesFor(x.t).filter((f) => (isEpisodeTarget(x) ? sameEpisode(x, f) : f.season == null)));
  if (dub) return copies.find(isDubbedCopy) || null;
  // The copy this device would pick among versions, never simply the newest file (a 20 s intro clip once won that).
  return copies.length > 1 ? chooseVersion(copies) : copies[0] || null;
}
// This person's transfers that bring the target (a film's, or the ones carrying that episode).
function targetTransfers(x) {
  const { active } = titleState(x.t);
  if (!isEpisodeTarget(x)) return active;
  return active.filter((d) => (d.episodes || []).some((ep) => sameEpisode(x, ep)) || (d.season === x.season && (d.episode == null || d.episode === x.episode)));
}
// A stream of it while it downloads (Play now), once the transfer knows its files.
// Several transfers can carry it (the episode's own download and a season pack fetched for the next ones): the copy
// this person already started stays, else the sharpest this screen shows, never just the newest transfer (a 4K
// viewer was moved to a 1080p pack's copy on reopening the player).
const PLAYS_THROUGH_S = 45 * 60; // a transfer whose whole rest arrives within about an episode plays without waiting
const playsThrough = (d) => Boolean(d.done || d.transferComplete || (d.eta != null && d.eta <= PLAYS_THROUGH_S));
function targetPart(x) { return targetPartChoice(x)?.item || null; }
function targetPartChoice(x) {
  const found = [];
  for (const d of targetTransfers(x)) {
    if (!d.canPlayNow) continue;
    if (isEpisodeTarget(x)) {
      const ep = (d.episodes || []).find((e) => sameEpisode(x, e) && !e.available && e.fileIndex != null);
      if (ep) { found.push({ d, item: playNowItem(d, ep, ep), progress: Number(ep.progress) || 0 }); continue; }
    }
    const main = playNowCandidate(d);
    if (main && (!isEpisodeTarget(x) || d.episode === x.episode)) found.push({ d, item: playNowItem(d, main, isEpisodeTarget(x) ? x : null), progress: Number(main.progress) || 0 });
  }
  if (found.length < 2) return found[0] || null;
  const started = (c) => (c.item.mediaKey && state.progress[progressRef(c.item)]?.time > 0 ? 1 : 0);
  const sharp = sharpScreen();
  const fit = (c) => { const q = COPY_QUALITY[c.d.quality] || 3; return sharp ? q : q > 3 ? 0 : q; };
  // One that arrives in time beats a sharper one that would keep buffering (a 4K fetched ahead on a slow swarm gets a
  // 1080p next to it: server.js lightFollowUps).
  const through = (c) => (playsThrough(c.d) ? 1 : 0);
  return found.sort((a, b) => started(b) - started(a) || through(b) - through(a) || fit(b) - fit(a) || b.progress - a.progress)[0];
}
// A library copy below what this screen shows, while a sharper transfer of it is about to be whole: that one plays.
function sharperPart(x, mine) {
  if (!sharpScreen() || (COPY_QUALITY[mine?.versionQuality] || 3) >= COPY_QUALITY['2160p']) return null;
  const c = targetPartChoice(x);
  return c && (COPY_QUALITY[c.d.quality] || 0) > (COPY_QUALITY[mine?.versionQuality] || 3) && playsThrough(c.d) ? c.item : null;
}
async function addAndPlay(copy, opts = {}) {
  await api('/api/library/add', jsonPost({ ids: [copy.id] }));
  await libraryRequest; // a read that started before the add wouldn't show it
  await loadLibrary();
  patchUnifiedLibrary();
  const added = state.library.find((f) => f.mediaKey === copy.mediaKey) || state.library.find((f) => f.id === copy.id);
  if (!added) throw new Error(T('That didn’t work. Try again.'));
  return opts.inShell ? loadPlayerMedia(libraryFile(added)) : openPlayer(libraryFile(added));
}
async function playTitle(x, opener, { body = null, dub = false } = {}) {
  if (viewAsUi.noPlay()) return; // view as: read-only, nothing plays
  const mine = targetFile(x);
  if (mine) return openPlayer(sharperPart(x, mine) || libraryFile(mine));
  const copy = targetServerCopy(x, { dub });
  if (copy) { try { await addAndPlay(copy); } catch (err) { toast(err.message); } return; }
  const fetch = body || (canGet() && x.t.id != null ? (isEpisodeTarget(x)
    ? { type: 'tv', tmdbId: x.t.id, season: x.season, episodes: [x.episode] }
    : { type: 'movie', tmdbId: x.t.id }) : null);
  if (!fetch && !targetTransfers(x).length) { toast(T('This isn’t on Lilin yet.')); return; }
  // together: an episode that still has to be fetched takes you past your pact partner all the same: ask first
  const ep = isEpisodeTarget(x) && x.t.id != null ? { tmdbId: Number(x.t.id), season: x.season, episode: x.episode } : null;
  if (pactsUI.gated(ep) && !(await pactsUI.gate(ep))) return;
  getReady(x, fetch, opener);
}

// The run behind the Getting it ready screen: one at a time, ended by the picture, Cancel or Back.
let readyRun = null;
const gettingReady = createGettingReady({ h, icon, mount: $('#player'),
  onBack: () => closeTopOverlay(),
  onCancel: () => cancelReady(),
  onRetry: () => { if (readyRun?.body) { readyRun.idleSince = 0; runDownloadCommand(readyRun.body); readyTick(); } },
  onReport: (what) => reportFailedPlay(readyRun?.x, what) });
// Report on a failed Getting it ready: what was asked for and why it failed go to the owner's Bugs list (House → Ideas).
async function reportFailedPlay(x, { message = '', title = '', sub = '' } = {}) {
  const t = x?.t;
  const ep = x && isEpisodeTarget(x) ? `S${String(x.season).padStart(2, '0')} E${String(x.episode).padStart(2, '0')}` : '';
  const shown = [t?.title || title, ep || sub].filter(Boolean).join(' · ');
  const id = t?.id != null ? [t.type || (ep ? 'tv' : 'movie'), t.id, ep ? `s${x.season}e${x.episode}` : null].filter(Boolean).join(':') : '';
  try {
    await api('/api/ideas', jsonPost({ kind: 'play', text: '', about: { title: shown || T('Something'), id, why: message } }));
    ideasView.loaded = false;
    toast(T('Reported. Thanks, it’s on the list.'));
    return true;
  } catch (err) {
    if (/already reported/i.test(err.message || '')) { toast(T('Already reported. It’s on the list.')); return true; }
    toast(err.message || T('Couldn’t send that. Try again.'));
    return false;
  }
}
function getReady(x, body, opener, { inShell = false } = {}) {
  // inShell (queue): the player is already open on something else, and this takes its place
  if (inShell) { stopReady({ quiet: true }); resetPlayerMedia(); } else openPlayerShell({ opener, title: x });
  const art = bigArt(x.t.backdrop, 1280) || x.t.poster || null;
  gettingReady.show({ title: x.t.title, sub: isEpisodeTarget(x) ? episodeLabel(x) : '', art });
  readyLogo(x.t);
  readyRun = { x, body, since: Date.now(), before: new Set(targetTransfers(x).map((d) => d.hash)), handed: false, timer: 0, reads: 0 };
  if (body && !targetTransfers(x).length && !downloadCommands.get(commandKey(body))?.busy) runDownloadCommand(body);
  readyTick();
}
// The title's logo art for the Getting it ready screen (it fills up as the progress). A big screen gets TMDB's
// original file (w500 is soft at the size it's drawn); dark lettering is drawn light over the dark picture.
function readyLogo(t) {
  if (!t?.id || !['movie', 'tv'].includes(t.type) || !state.status.search) return;
  pageInfo(t.type, t.id).then(async (page) => {
    if (!page?.logo?.url) return;
    const big = innerWidth * (devicePixelRatio || 1) > 700;
    const url = big ? page.logo.url.replace('/t/p/w500/', '/t/p/original/') : page.logo.url;
    const dark = await logoIsDark(page.logo.url);
    if (readyRun?.x.t === t) gettingReady.logo(url, { dark });
  }).catch(() => {});
}
function stopReady({ quiet = false } = {}) {
  const run = readyRun;
  if (!run) return;
  readyRun = null;
  clearTimeout(run.timer);
  gettingReady.hide(true);
  // Back while it's still coming: it carries on, and Play picks it up again (it shows in Right now meanwhile).
  if (!quiet && !run.cancelled && (run.handed || !run.x || targetTransfers(run.x).length || downloadCommands.get(commandKey(run.body || {}))?.busy)) {
    toast(T('It keeps getting ready. Press Play again any time.'));
  }
}
// Cancel: what this Play started stops (others who want it keep it: /leave), then the player closes.
async function cancelReady() {
  const run = readyRun;
  if (!run) return closeTopOverlay();
  run.cancelled = true;
  const failed = gettingReady.phase() === 'failed';
  closeTopOverlay();
  if (failed || !run.x) return; // an SVT Play copy finishes anyway (it's quick and small)
  const cmd = run.body && downloadCommands.get(commandKey(run.body));
  if (cmd?.busy) await new Promise((r) => { const wait = () => (cmd.busy ? setTimeout(wait, 500) : r()); wait(); });
  await loadDownloads();
  // A film's own transfers stop; for an episode only what this Play started (a season pack may carry the next ones).
  const started = targetTransfers(run.x).filter((d) => d.mine !== false && (!isEpisodeTarget(run.x) || !run.before.has(d.hash)));
  for (const d of started) await api(`/api/downloads/${encodeURIComponent(d.hash)}/leave`, jsonPost({})).catch(() => {});
  if (started.length) { invalidateDownloadsRead(); await loadDownloads(); patchUnifiedLibrary(); }
}
async function readyTick() {
  const run = readyRun;
  if (!run || run.handed) return;
  clearTimeout(run.timer);
  const { x } = run;
  const mine = targetFile(x);
  if (mine) { run.handed = true; return loadPlayerMedia(libraryFile(mine)); }
  const copy = run.body ? null : targetServerCopy(x);
  if (copy) { run.handed = true; return addAndPlay(copy, { inShell: true }).catch((err) => { gettingReady.update({ phase: 'failed', message: err.message }); }); }
  const part = targetPart(x);
  if (part) { run.handed = true; return loadPlayerMedia(part); }
  const cmd = run.body && downloadCommands.get(commandKey(run.body));
  const result = commandResult(cmd);
  const transfers = targetTransfers(x);
  // The search ended without a failure, yet nothing arrived in a minute: say so instead of finding forever.
  if (cmd && !cmd.busy && !transfers.length) run.idleSince ||= Date.now(); else run.idleSince = 0;
  const lost = run.idleSince && Date.now() - run.idleSince > 60000;
  if (!transfers.length && (result?.retry || lost)) { gettingReady.update({ phase: 'failed', message: result?.text, canRetry: Boolean(run.body) }); return; }
  if (cmd?.busy || !transfers.length) gettingReady.update({ phase: 'finding' });
  else gettingReady.update({ phase: 'connecting' });
  // Faster than the page's own polling while someone waits; the library every few rounds (a finished copy).
  run.timer = setTimeout(async () => {
    if (readyRun !== run) return;
    run.reads++;
    await Promise.all([loadDownloads(), run.reads % 4 === 0 || transfers.some((d) => d.done || Number(d.progress) >= 1) ? loadLibrary() : null]);
    readyTick();
  }, 1500);
}

// Waiting for something that plays only once it's whole (SVT Play): check() → { id } a library id when it's here,
// { progress } while it comes, { failed } when it can't. The same screen, the same Back and Cancel.
function waitAndPlay({ title, sub = '', art = null, check, opener }) {
  openPlayerShell({ opener });
  gettingReady.show({ title, sub, art: bigArt(art, 1280) || art });
  const run = readyRun = { x: null, since: Date.now(), before: new Set(), handed: false, timer: 0 };
  const tick = async () => {
    if (readyRun !== run) return;
    let r = null;
    try { r = await check(); } catch { /* the next round asks again */ }
    if (readyRun !== run) return;
    if (r?.id) {
      await Promise.all([loadLibrary(), loadDownloads()]).catch(() => {});
      const f = localFiles().find((x) => x.id === r.id);
      if (f && readyRun === run) { run.handed = true; return loadPlayerMedia(libraryFile(f)); }
    }
    gettingReady.update(r?.failed ? { phase: 'failed', message: r.failed } : { phase: 'whole', startProgress: r?.progress ?? 0 });
    if (!r?.failed) run.timer = setTimeout(tick, 2500);
  };
  tick();
}

// A show's Play: where you are (Resume, the next one), else the episode after the last you finished, else the
// first, here or fetched. The seasons TMDB knows decide when a season ends; without them it's a fair guess.
const showSeasons = new Map(); // tmdb id -> TMDB's seasons, once asked
function knowSeasons(id) {
  if (id == null || showSeasons.has(id) || !state.status.search) return;
  showSeasons.set(id, null);
  tvSeasons(id).then((list) => { showSeasons.set(id, list || []); updateOpenTitle(); }, () => showSeasons.set(id, []));
}
function showNextTarget(t, up = null) {
  if (up && !up.f.converting) return { t, season: up.f.season, episode: up.f.episode, kind: up.kind, f: up.f, progress: up.progress };
  knowSeasons(t.id);
  const seasons = (showSeasons.get(t.id) || []).filter((s) => s.number > 0);
  const fin = t.id != null ? state.finished?.[`tv:${t.id}`] : null;
  const first = (n) => seasons.find((s) => s.number === n)?.first || 1;
  let season = fin ? fin.season : seasons[0]?.number ?? 1;
  let episode = fin ? fin.episode + 1 : first(season);
  const se = seasons.find((s) => s.number === season);
  if (se?.episodes && episode > first(season) + se.episodes - 1) {
    const next = seasons.find((s) => s.number > season);
    if (!next || next.upcoming) return null; // all caught up
    season = next.number; episode = first(season);
  }
  if (seasons.length && seasons.find((s) => s.number === season)?.upcoming && !targetServerCopy({ t, season, episode })) return null;
  return { t, season, episode, kind: fin ? 'next' : 'start' };
}
function playShow(t, opener) {
  const id = t.id != null ? state.libraryShows.find((s) => Number(s.tmdbId) === Number(t.id))?.id : null;
  const x = showNextTarget(t, id ? nextUp(id) : null);
  if (!x) return toast(T('You’re all caught up.'));
  return playTitle(x, opener);
}

// ---------- the title page: one page for every title, its buttons by state (title-model.js) ----------
// Discover's title page, the library's film page and its show page were three pages; openTitle draws one for all.
// ref: { t } a TMDB title (Discover, search, More like this, Coming up), { fileId } a library video, { showId } a
// library show, { fileId: 'entry:KEY' } a download with nothing ready yet; hashes: the downloads it was opened on.
// titleModel picks the page's one gold button; quiet chips sit beside it and a ⋯ menu holds the rest. The page is
// redrawn when its state changes (a download finished, a file left), except while someone types in it; the buttons
// update in place in between (commandViews).
const titleView = { ref: null, key: '', hero: null, heroKey: '', showId: null, season: new Map(), release: new Map() };
const stopTrailer = () => { $('#sheet-body .trailer-frame')?.remove(); document.body.classList.remove('trailer-live'); };
function openTitle(ref, opener) {
  peek.hide();
  const sheet = $('#sheet');
  // From inside an open title page (More like this): that title opens right here, and Back comes back.
  if (titleView.ref && sheet.classList.contains('open') && opener && sheet.contains(opener)) {
    const back = sheetState();
    stopTrailer();
    titleView.ref = ref; titleView.hero = null;
    renderTitle();
    sheet.scrollTo({ top: 0 });
    pushOverlay(() => { stopTrailer(); back(); });
    return;
  }
  titleView.ref = ref; titleView.hero = null;
  const onClosed = () => {
    stopTrailer(); // closing the sheet stops the trailer
    titleView.ref = null; titleView.showId = null; titleView.hero = null;
    opener?.focus({ preventScroll: true });
  };
  renderTitle();
  pushOverlay(showSheet(sheet, $('#sheet-backdrop'), onClosed));
}
// The old ways in stay, so cards, the billboard, peek, Coming soon and House › Downloads open titles as before.
function openDetails(t, opener) {
  if (t.type === 'svt') return documentaries.openTitle(t, opener);
  openTitle({ t }, opener);
}
function openFilm(f, opener) { openTitle({ fileId: f.id, mediaKey: f.mediaKey || null }, opener); }
function openShow(id, opener, hashes = null) {
  const tmdbId = unifiedLibrary().find((e) => e.show?.id === id)?.show?.tmdbId;
  if (tmdbId) markShowSeen(tmdbId);
  openTitle({ showId: id, hashes }, opener);
}
// What the title page shows now, as a function that puts it back (after going deeper with More like this).
function sheetState() {
  const ref = titleView.ref, top = $('#sheet').scrollTop;
  return () => {
    titleView.ref = ref; titleView.hero = null;
    renderTitle();
    requestAnimationFrame(() => { $('#sheet').scrollTop = top; });
  };
}
// An open title page is redrawn when what it shows changes (a download finished, a file left), except
// while someone is typing in it. A focused button doesn't count: holding the redraw for that left a
// finished download stuck on "Almost ready 100%" until the page was reloaded.
function sheetBusy() {
  const el = document.activeElement;
  return Boolean(el && $('#sheet-body').contains(el) && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable));
}
// When a conversion finishes the library lists the MP4 copy under a new id: follow the same video (same mediaKey),
// so an open page doesn't claim it was removed. A page opened on a download follows it to the film it became: same
// file (media key) or same TMDB film. Until the server links the two they can sit in separate entries, and the page
// then stayed on the finished download ("Almost ready 100%") until a reload.
function followTitle(ref) {
  if (ref.fileId && ref.mediaKey && !String(ref.fileId).startsWith('entry:') && !state.library.some((f) => f.id === ref.fileId)) {
    const moved = state.library.find((f) => f.mediaKey === ref.mediaKey);
    if (moved) ref.fileId = moved.id;
  }
  if (!ref.hashes?.length || ref.showId) return;
  const transfers = state.downloads.filter((d) => ref.hashes.includes(d.hash));
  // Remembered while the download is listed: it leaves the list once finished.
  if (transfers.length) ref.follow = {
    keys: new Set(transfers.flatMap((d) => (d.files || []).map((f) => f.mediaKey)).filter(Boolean)),
    ids: new Set(transfers.flatMap((d) => d.libraryIds || [])),
    tmdb: transfers.map((d) => d.mediaType !== 'tv' && d.tmdbId).find(Boolean) || null,
  };
  const done = !transfers.length || transfers.every((d) => d.done || Number(d.progress) >= 1);
  if (!done || !ref.follow) return;
  const { keys, ids, tmdb } = ref.follow;
  const f = state.library.find((x) => ids.has(x.id) || (x.mediaKey && keys.has(x.mediaKey)))
    || (tmdb && state.library.find((x) => x.season == null && Number(x.tmdbId) === Number(tmdb)));
  if (!f) return;
  ref.hashes = null; ref.follow = null; ref.fileId = f.id; ref.mediaKey = f.mediaKey || null;
}
// What a ref points at now: the TMDB title (made from the library's when it came from there), its Library entry
// and, for a library video, the file itself.
function titleSource(ref) {
  followTitle(ref);
  const lib = unifiedLibrary();
  const byHash = (e) => ref.hashes?.some((hash) => e.transfers.some((d) => d.hash === hash));
  let entry = null;
  if (ref.showId) entry = lib.find((e) => e.show && (e.show.id === ref.showId || byHash(e)));
  else if (ref.fileId) entry = lib.find((e) => ref.fileId === `entry:${e.key}` || e.files.some((f) => f.id === ref.fileId) || byHash(e));
  else if (ref.t?.id != null) entry = lib.find(ref.t.type === 'tv' ? (e) => e.show?.tmdbId != null && Number(e.show.tmdbId) === Number(ref.t.id)
    : (e) => e.type === 'movie' && e.files.some((f) => f.season == null && f.tmdbId != null && Number(f.tmdbId) === Number(ref.t.id)));
  const film = ref.fileId && !String(ref.fileId).startsWith('entry:')
    ? entry?.files.find((f) => f.id === ref.fileId) || entry?.files[0] || state.library.find((f) => f.id === ref.fileId) : null;
  let t = ref.t || null;
  if (!t && entry?.show) {
    const s = entry.show;
    t = { type: 'tv', id: s.tmdbId ?? null, title: s.title, year: s.year, backdrop: s.backdrop, overview: s.overview, poster: s.poster };
  } else if (!t && film) {
    t = { type: 'movie', id: film.season == null && !film.movieAmbiguous ? film.tmdbId ?? null : null, title: film.filmTitle || film.title,
      year: film.year, backdrop: film.backdrop, overview: film.overview, rating: film.rating, poster: film.poster };
  } else if (!t && entry) {
    const d = entry.transfers[0];
    t = { type: entry.type === 'tv' ? 'tv' : 'movie', id: d?.tmdbId ?? null, title: entry.name, year: d?.year, backdrop: d?.backdrop, poster: entry.poster };
  }
  return { t, entry, film };
}
// Everything the page needs about its title, and the model's verdict on it.
function titleContext(ref) {
  const { t, entry, film } = titleSource(ref);
  if (!t) return { gone: true, key: 'gone' };
  const tv = t.type === 'tv';
  // Films with a TMDB id go by the title (every version, your downloads, others' copies); shows in your library
  // and videos without one go by their Library entry.
  const byTitle = tv ? !entry : t.id != null;
  const entryNow = () => titleSource(ref).entry;
  const stateOf = byTitle ? () => titleState(t) : () => {
    const e = entryNow(), files = (e?.files || []).map(libraryFile);
    return { files, ready: files, onServer: serverMatchesFor(t), transfers: e?.transfers || [], active: e?.active || [] };
  };
  const s = stateOf();
  const mine = s.ready.filter((f) => (tv ? f.season != null : true));
  const libFiles = mine.filter((f) => f.kind === 'lib');
  const file = () => { const r = stateOf().ready; return r.find((f) => f.kind === 'lib' && !f.converting) || r.find((f) => f.kind === 'lib') || null; };
  const showId = tv ? entry?.show?.id ?? null : null;
  const up = showId ? nextUp(showId) : null;
  const f0 = file();
  const facts = {
    type: tv ? 'tv' : 'movie', mine: mine.length, preparing: mine.length > 0 && mine.every((f) => f.converting),
    play: tv ? (up && !up.f.converting ? up.kind : null) : partlyWatched(f0 && savedProgress(f0)) ? 'resume' : 'play',
    onServer: tv ? serverOnlyEpisodes(s).length : s.onServer.length,
    transfers: s.active.length, playNow: s.active.length === 1 && Boolean(playNowFile(s.active[0])),
    canGet: canGet(), tmdb: t.id != null, search: Boolean(state.status.search),
    unreleased: tv ? cardUnreleased(t) : titleView.release.get(t.id) ?? cardUnreleased(t),
    profile: Boolean(state.me?.email && !state.me.restricted), // hide from profile: only people with a profile
    owner: Boolean(state.me?.isOwner), admin: Boolean(state.status.admin), ambiguous: Boolean(film?.movieAmbiguous), anime: true, // Dubbed shows once the server says it's anime
    versions: tv ? 0 : (f0?.versions?.length || 0),
    shuffle: tv && t.id != null && state.status.search ? playQueue.episodic(t) : false, // queue: sitcoms, cartoons, procedurals
  };
  const model = titleModel(facts);
  const key = JSON.stringify([ref.t ? `${t.type}:${t.id}` : ref.fileId || ref.showId, model.state, model.primary, model.secondary, model.more,
    libFiles.map((f) => [f.id, f.converting, f.mediaKey]), s.transfers.map((d) => [d.hash, d.done, d.season,
      (d.episodes || []).map((ep) => [ep.season, ep.episode, ep.available, ep.started, ep.libraryId])]), facts.onServer]);
  return { ref, t, tv, entry, film, entryNow, stateOf, file, up, showId, facts, model, key };
}
// A title page follows along from any tab (renderLibrary and patchUnifiedLibrary call this).
function updateOpenTitle() {
  if (!titleView.ref || !$('#sheet').classList.contains('open')) return;
  const { key } = titleContext(titleView.ref);
  if (key !== titleView.key && !sheetBusy()) { const top = $('#sheet').scrollTop; renderTitle(); $('#sheet').scrollTop = top; }
}
// The film left (deleted here, elsewhere or by the clean-up): a calm card instead of a bare heading,
// without the old backdrop's colour wash.
function titleGone(ref) {
  washPage(null);
  const gone = emptyState(T('This isn’t here any more'), T('Find it again in Discover and press Play.'),
    { label: T('Back'), icon: 'back', run: () => closeTopOverlay() });
  gone.querySelector('h3').id = 'sheet-title';
  $('#sheet-body').replaceChildren(h('div', { class: 'sheet-content sheet-gone' }, gone));
  gone.querySelector('button')?.focus({ preventScroll: true });
}

// Every button the model can name. Bar buttons get lead (they're the gold one) and return a node; menu ones
// return a ⋯ item ([icon, text, run, class]). Films keep their own Play (filmActions: it plays, adds or gets ready).
const titleChip = (act, lead, ic, text, run, cls = '') => h('button', { type: 'button', class: `${lead ? 'play-btn action-btn' : 'chip'} ${cls}`.trim(), 'data-act': act, onclick: run },
  ic && icon(ic), h('span', {}, text));
// The file behind Play on TV and To phone: yours, else (a film) someone else's copy here.
const filmCopy = (c) => c.file() || (!c.tv && targetServerCopy({ t: c.t })) || null;
const TITLE_ACTIONS = {
  play: (c, lead) => (c.fa ? c.fa.play : showPlayButton(c, lead)),
  resume: (c, lead) => TITLE_ACTIONS.play(c, lead),
  save: (c) => c.watch?.save,
  playOnTv: (c) => filmCopy(c) && titleChip('playOnTv', false, 'tv', T('Play on TV'), (e) => openPicker(filmCopy(c), e.currentTarget)),
  toPhone: (c) => filmCopy(c) && [icon('phone'), T('To phone'), (o) => openTravel(filmCopy(c), o)],
  toPhoneWait: (c) => c.t.id != null && [icon('phone'), T('To phone'), (o) => openTravelWait({ film: true, tmdbId: c.t.id,
    fetch: c.model.state === 'notOnLilin' ? c.fa?.body() || { type: 'movie', tmdbId: c.t.id } : null,
    title: c.t.year ? `${c.t.title} (${c.t.year})` : c.t.title }, o)],
  // The owner's tools (title-model.js: admin).
  download: (c) => c.fa && [icon('download'), T('Download without playing'), () => c.fa.download()],
  getVersion: (c) => [icon('plus'), T('Get another version'), () => c.fa?.revealAdvanced()],
  advanced: (c) => [icon('search'), T('Advanced options'), () => c.fa?.revealAdvanced()],
  identify: (c) => c.file() && [icon('pencil'), T('Identify film'), (o) => openFilmIdentity(c.file(), o)],
  delete: (c) => {
    if (!c.tv) return c.file() && [icon('trash'), T('Delete'), (o) => openDelete(c.file(), o), 'is-danger'];
    const files = c.stateOf().ready.filter((f) => f.kind === 'lib');
    // Downloads you're on, finished or not: with nothing ready yet the show is still in your library.
    const leaving = c.stateOf().transfers.filter((d) => d.mine !== false && !d.done && d.others !== undefined);
    if (!files.length && !leaving.length) return null;
    return [icon('trash'), files.length ? T('Delete show') : T('Stop downloading'),
      (o) => openDeleteMany({ files, transfers: leaving, what: T('this show'), label: c.t.title, onDone: closeTopOverlay }, o), 'is-danger'];
  },
  profileHide: (c) => profileHideItem(c.t),
  // queue (play-queue.js): a film into the play queue; a show's episodes at random
  queueNext: (c) => (c.queueMenu ||= playQueue.menuItems(filmQueueItem(c)))[0],
  queueAdd: (c) => (c.queueMenu ||= playQueue.menuItems(filmQueueItem(c)))[1],
  shuffle: (c) => titleChip('shuffle', false, 'shuffle', T('Shuffle'), (e) => playQueue.shuffle(shuffleRef(c), e.currentTarget)),
  shuffleMore: (c) => [icon('shuffle'), T('Shuffle episodes'), (o) => playQueue.shuffle(shuffleRef(c), o)],
  details: (c) => [icon('download'), T('Download details'), (o) => openTransferDetails(c.entryNow() || { key: `title:${c.t.title}`, name: c.t.title, transfers: c.stateOf().transfers }, o)],
};
// queue: a film as a queue item (one Lilin couldn't match goes by its file), and a show for Shuffle: its episodes that
// play at once (yours and other people's copies here), specials left out.
const filmQueueItem = (c) => (c.t.id != null ? { type: 'movie', id: c.t.id, title: c.t.title, year: c.t.year, poster: c.t.poster, backdrop: c.t.backdrop }
  : c.file()?.mediaKey ? { type: 'file', mediaKey: c.file().mediaKey, title: c.t.title, year: c.t.year } : null);
function shuffleRef(c) {
  return { t: c.t, showId: c.showId, pool: () => {
    const s = c.stateOf(), eps = new Map();
    for (const f of [...s.ready.filter((x) => x.kind === 'lib' && !x.converting), ...(s.onServer || [])]) {
      if (!(f.season > 0) || f.episode == null || eps.has(`${f.season}:${f.episode}`)) continue;
      eps.set(`${f.season}:${f.episode}`, { season: f.season, episode: f.episode, episodeEnd: f.episodeEnd ?? null, name: f.episodeName || null, still: f.still || null, mediaKey: f.mediaKey || null });
    }
    return [...eps.values()];
  } };
}
// Hide from my profile (src/profile-hidden.js): the ⋯ item says which way it switches once the server answers.
const profileHidden = new Map(); // title key → hidden (true/false), fetched once per title
function profileHideItem(t) {
  const key = titleKeyOf(t);
  if (!key) return null;
  const lead = h('span', { class: 'profile-hide-icon' });
  const label = h('span', {});
  const paint = () => {
    const hidden = profileHidden.get(key) === true;
    lead.replaceChildren(icon(hidden ? 'eye' : 'eye-off'));
    label.textContent = hidden ? T('Show on my profile') : T('Hide from my profile');
  };
  paint();
  if (!profileHidden.has(key)) api(`/api/profiles/me/hidden?key=${encodeURIComponent(key)}`).then((r) => { profileHidden.set(key, Boolean(r.hidden)); paint(); }).catch(() => {});
  return [lead, label, async () => {
    const want = profileHidden.get(key) !== true;
    try {
      const r = await api('/api/profiles/me/hidden', jsonPost({ key, hidden: want }));
      profileHidden.set(key, Boolean(r.hidden));
      paint();
      profiles.refreshMine(); // your own profile's marks and Hidden shelf catch up
      toast(r.hidden ? T('Hidden from your profile. Friends won’t see it there.') : T('Back on your profile'));
    } catch (e) { toast(e.message || T('That didn’t work. Try again.')); }
  }];
}
// The show's Play: carry on where you left off, else the next episode (or the first), here or fetched.
function showPlayButton(c, lead) {
  const x = c.t.id != null ? showNextTarget(c.t, c.up) : c.up && !c.up.f.converting ? { t: c.t, season: c.up.f.season, episode: c.up.f.episode, kind: c.up.kind, f: c.up.f, progress: c.up.progress } : null;
  if (!x) return null;
  const ep = episodeLabel(x);
  const label = x.kind === 'resume' ? T('Resume {0} · {1} min left', ep, Math.max(1, Math.ceil((x.progress.duration - x.progress.time) / 60)))
    : x.kind === 'next' ? T('Play next: {0}', ep) : T('Play {0}', ep);
  return titleChip('play', lead, 'play', label, (e) => (x.f ? openPlayer(libraryFile(x.f)) : playTitle(x, e.currentTarget)));
}
// One line under the facts. Members: whether it plays at once (the lightning mark), is getting ready, or starts in
// about a minute; the owner also sees the copy (format, size).
function titleStateLine(c) {
  const { model, tv, t } = c, s = c.stateOf();
  const tools = Boolean(state.status.admin);
  const f = c.file();
  const instant = h('span', { class: 'instant-mark has-words' }, icon('bolt'), h('span', {}, T('Plays instantly')));
  let parts = [];
  if (model.state === 'preparing') parts = [T('Preparing playback. It plays here as soon as the MP4 copy is ready.')];
  else if (model.state === 'ready') {
    parts = tv ? [instant, !c.up && !model.primary && T('You’re all caught up.')]
      : [instant, tools && !(f?.versions?.length > 1) && f?.format?.toUpperCase(), tools && !(f?.versions?.length > 1) && f && fmtBytes(f.size)];
  } else if (model.state === 'onServer') {
    parts = tv ? [instant, T('{0} here', plural(c.facts.onServer, 'episode'))] : [instant];
  } else if (model.state === 'onItsWay') parts = [T('Getting it ready')];
  else if (model.state === 'notOnLilin' && t.id != null && model.primary === 'play') parts = [tv ? T('Episodes start in about a minute') : T('Starts in about a minute')];
  else if (model.state === 'notOnLilin' && state.status.library && t.id != null) parts = [T('Not on Lilin yet')];
  else if (model.state === 'unreleased' && tv) parts = [airsLabel(t.date) || T('Not out yet · no release date')];
  parts = parts.filter(Boolean);
  return parts.length ? h('p', { class: `title-state is-${model.state}` }, parts.map((p) => (p instanceof Node ? p : h('span', {}, p)))) : null;
}

function renderTitle() {
  const ref = titleView.ref;
  if (!ref) return;
  const c = titleContext(ref);
  titleView.key = c.key;
  if (c.gone) { titleView.showId = null; titleGone(ref); return; }
  const { t, tv, model } = c;
  const lead = (id) => model.primary === id;
  const focused = $('#sheet-body').contains(document.activeElement) ? document.activeElement.dataset?.act : null;
  titleView.showId = c.showId;
  // The parts with buttons of their own: films' Play / Add pair, shows' download panel, My list.
  if (!tv) c.fa = filmActions(t, { stateOf: c.stateOf });
  if (state.status.search && t.id != null) c.watch = watchBox(t, { lead: lead('save') ? 'save' : null });
  const bar = h('div', { class: 'title-bar' });
  if (c.fa) bar.append(c.fa.play);
  const seen = new Set(c.fa ? [c.fa.play] : []);
  for (const id of [model.primary, ...model.secondary]) {
    const node = id && TITLE_ACTIONS[id](c, lead(id));
    if (node && !seen.has(node)) { seen.add(node); bar.append(node); }
  }
  const items = model.more.map((id) => TITLE_ACTIONS[id](c)).filter(Boolean);
  items.push(titleDoctor.menuItem(c)); // title doctor: owners, on every title
  { const withFriend = tv && pactsUI.menuItem(t); if (withFriend) items.unshift(withFriend); } // together: Watch with a friend…
  if (items.length) bar.append(rowMenu(T('More for {0}', t.title), items));
  // The hero stays while the same title is redrawn, so a playing trailer (and the picture's fade) carries on.
  const heroKey = `${t.type}:${t.id}:${t.backdrop}`;
  if (!titleView.hero || titleView.heroKey !== heroKey) {
    titleView.hero = t.id != null && state.status.search ? detailsHero(t) : pageHero(t.backdrop);
    if (tv && c.showId) themeMusic.hero(titleView.hero); // theme
    titleView.heroKey = heroKey;
  }
  const rateKey = titleKeyOf(t) || titleKeyOf(c.film) || (c.showId && titleKeyOf({ show: c.showId }));
  const versions = !tv && (c.film && !ref.t ? c.film.versions?.length > 1 && versionSelect({
    id: `ver-${c.film.versionKey}`, options: c.film.versions.map((v) => ({ value: v.mediaKey, label: v.versionLabel })), value: c.film.mediaKey,
    onPick: (key) => {
      const v = c.film.versions.find((x) => x.mediaKey === key);
      setVersionPick(c.film, v);
      ref.fileId = v.id; ref.mediaKey = v.mediaKey;
      patchUnifiedLibrary(); renderTitle();
    },
  }) : filmVersionPick(t, () => renderTitle()));
  const reactions = rateKey && h('div', { class: 'title-reactions' }, social.rateRow(rateKey, t.title));
  $('#sheet-body').replaceChildren(titleView.hero,
    h('div', { class: 'sheet-content' },
      pageTitle(t.title, t.type, t.id),
      pageFacts([t.year, tv ? T('Series') : T('Film'), t.rating && h('li', { class: 'fact-rating' }, `★ ${fmtRating(t.rating)}`)], t.type, t.id),
      titleStateLine(c),
      bar,
      tv && dozeUI.banner(t), // doze: "You may have fallen asleep in…"
      c.watch,
      lastTimeOnPage(c), // previously: "Last time", back after 10 days or more
      tv && pactsUI.section(t, () => pactNext(t, c.up)), // together: the pact with a friend, asks, "also on this episode"
      tv && reactions, // shows: up top, not below a long episode list
      c.fa, versions || null,
      tv && state.status.admin && transferSummary(() => c.stateOf().transfers, t.title, { lead: () => false }),
      model.inline.includes('identityNote') && h('p', { class: 'identity-note' }, state.me?.isOwner
        ? T('Several films match this filename. Choose “Identify film” to select the right one.')
        : T('Several films match this filename. The server’s owner can identify this file.')),
      pageOverview(t),
      !tv && stayCredits.pageNote(t.id), // stinger: "Scene after the credits"
      tv && episodeList(c),
      !tv && reactions,
      reviews.section(rateKey, t.title), // reviews
      castRail(t.type, t.id) || castLine(t.type, t.id),
      moreLike(t.type, t.id),
      tv && episodeRatings.section(t.id, { // ratings: watched and on-server marks; a cell shows its episode in the list
        seen: (n, k) => seenEpisode(`tv:${t.id}`, n, k),
        hidden: (n, k) => Boolean(spoilers.view(`tv:${t.id}`).hides(n, k)?.title), // spoilers: names of later episodes, when names are hidden too
        here: () => { const s = c.stateOf(); return new Set([...s.ready, ...s.onServer].filter((f) => f.episode != null).map((f) => `${f.season}:${f.episode}`)); },
        open: (n) => $('#sheet-body .page-section.episodes')?.showEpisode?.(n) }),
      titleDetails.section(t.type, t.id))); // details
  if (tv && c.showId) themeMusic.enter(c.showId, themeUrl(c.stateOf().ready)); // theme: keeps going between seasons
  // A redraw keeps the keyboard where it was.
  if (focused) ($(`#sheet-body [data-act="${focused}"]:not([hidden])`) || $('#sheet-body .title-bar button:not([hidden])'))?.focus({ preventScroll: true });
}

// Episodes: season chips (a picker above 8 seasons), then only that season's episodes. The still plays one you have
// and shows how far you got; ⋯ holds Play on TV, To phone, Keep and Delete. A missing one has a quiet Add, one on
// its way says how far it got. The season's own ⋯ adds or downloads it, upgrades it, keeps it, takes it to your
// phone or deletes it. TMDB fills in names, stills, running times and stories when it answers.
const SEASON_CHIPS_MAX = 8; // seasons before the chips become a picker
// Past 8 seasons: a button with the season's number and name, opening a numbered list (the ⋯ menus' language) that
// scrolls to the open season, sizes itself to the room on screen and walks with the arrow keys.
function seasonMenu(list, n, pick, metaOf) {
  const num = (x) => String(x.number).padStart(2, '0');
  // Names like "S2 • Long-Awaited Reunion" repeat the number the list already shows.
  const nameOf = (x) => localSeasonName(x.name, x.number).replace(new RegExp(`^S0*${x.number}\\s*[•·:\\-–]\\s*`), '') || seasonName(x.number);
  const cur = list.find((x) => x.number === n) || list[0];
  const summary = h('summary', { class: 'season-menu-btn', 'aria-label': `${T('Season')}: ${seasonName(cur.number)}, ${nameOf(cur)}` },
    h('span', { class: 'season-menu-no', 'aria-hidden': 'true' }, cur.number === 0 ? 'SP' : num(cur)),
    h('span', { class: 'season-menu-text' },
      h('span', { class: 'season-menu-kicker' }, cur.number === 0 ? T('Specials') : `${T('Season')} ${cur.number} / ${list.filter((x) => x.number > 0).length}`),
      h('span', { class: 'season-menu-name' }, nameOf(cur))),
    h('span', { class: 'season-menu-chev', 'aria-hidden': 'true' }, icon('chevron')));
  const items = list.map((x) => {
    const meta = metaOf(x);
    return h('button', { type: 'button', class: 'season-menu-item', 'aria-current': x.number === n ? 'true' : null, onclick: (e) => {
      e.stopPropagation();
      menu.open = false;
      if (x.number !== n) pick(x.number); else summary.focus();
    } },
      h('span', { class: 'season-menu-item-no', 'aria-hidden': 'true' }, x.number === 0 ? 'SP' : num(x)),
      h('span', { class: 'season-menu-item-name' }, nameOf(x)),
      meta && h('span', { class: `season-menu-item-meta${meta.have ? ' is-have' : ''}` }, meta.text),
      x.number === n && h('span', { class: 'season-menu-item-check', 'aria-hidden': 'true' }, icon('check')));
  });
  const panel = h('div', { class: 'season-menu-list', role: 'group', 'aria-label': T('Seasons') }, items);
  const menu = h('details', { class: 'season-menu' }, summary, panel);
  menu.addEventListener('toggle', () => {
    if (!menu.open) return;
    // Room below the button (inside a sheet, its bottom edge); flip up only when below is cramped and above isn't.
    panel.classList.remove('is-up');
    panel.style.maxHeight = '';
    const btn = summary.getBoundingClientRect();
    const sheet = menu.closest('.sheet')?.getBoundingClientRect();
    const floor = Math.min(innerHeight, sheet?.bottom ?? innerHeight), ceil = Math.max(0, sheet?.top ?? 0);
    const below = floor - btn.bottom - 14, above = btn.top - ceil - 14;
    const up = below < 260 && above > below;
    panel.classList.toggle('is-up', up);
    panel.style.maxHeight = `${Math.max(180, Math.min(460, up ? above : below))}px`;
    const on = panel.querySelector('[aria-current="true"]') || items[0];
    panel.scrollTop = Math.max(0, on.offsetTop - (panel.clientHeight - on.offsetHeight) / 2);
    on.focus({ preventScroll: true });
  });
  menu.addEventListener('keydown', (e) => {
    if (!menu.open) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); menu.open = false; summary.focus(); return; }
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1, PageDown: at + 8, PageUp: at - 8 }[e.key];
    if (to == null) return;
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, to))].focus({ preventScroll: false });
  });
  return menu;
}
function episodeList(c) {
  const { t } = c;
  const skey = `tv:${t.id ?? c.showId}`;
  const section = h('section', { class: 'page-section episodes' });
  const tvT = { id: t.id ?? null, title: t.title, type: 'tv' }; // episodeRow decides what pressing an episode does
  const asks = new Map(); // season -> TMDB episodes (or [] when TMDB had none)
  let tmdbSeasons = null;
  const draw = () => {
    if (section._drawn && !section.isConnected) return;
    section._drawn = true;
    const s = c.stateOf(), show = c.entryNow()?.show;
    const files = s.ready.filter((f) => f.kind === 'lib' && f.season != null);
    const seasons = new Map();
    const add = (n, o = {}) => {
      if (n == null) return;
      const se = seasons.get(n) || { number: n };
      for (const [k, v] of Object.entries(o)) if (v != null && se[k] == null) se[k] = v;
      seasons.set(n, se);
    };
    for (const se of show?.seasons || []) add(se.number, { name: se.name, total: se.total, first: se.first, lib: se.episodes });
    for (const se of tmdbSeasons || []) add(se.number, { name: se.name, total: se.episodes, first: se.first, upcoming: se.upcoming });
    for (const f of files) add(f.season);
    for (const d of s.transfers) { add(d.season); for (const ep of d.episodes || []) add(ep.season); }
    const list = [...seasons.values()].sort((a, b) => a.number - b.number);
    if (!list.length) { section.replaceChildren(); section.hidden = true; return; }
    section.hidden = false;
    const owned = files.map((f) => f.season);
    let n = titleView.season.get(skey);
    if (!seasons.has(n)) {
      n = c.up?.f.season ?? (owned.some((x) => x > 0) ? Math.min(...owned.filter((x) => x > 0)) : owned.length ? Math.min(...owned) : null)
        ?? list.find((se) => se.number > 0 && !se.upcoming)?.number ?? list[0].number;
    }
    const se = seasons.get(n);
    const pick = (x) => {
      titleView.season.set(skey, x);
      draw();
    };
    const label = (x) => localSeasonName(x.name, x.number);
    let picker = null;
    if (list.length > 1 && list.length <= SEASON_CHIPS_MAX) {
      picker = h('div', { class: 'season-chips', role: 'group', 'aria-label': T('Seasons') }, list.map((x) => h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(x.number === n), onclick: () => pick(x.number) }, label(x))));
    } else if (list.length > SEASON_CHIPS_MAX) {
      const have = new Map();
      for (const f of files) if (f.episode != null) (have.get(f.season) || have.set(f.season, new Set()).get(f.season)).add(f.episode);
      picker = seasonMenu(list, n, pick, (x) => {
        const got = have.get(x.number)?.size || 0;
        if (got) return { text: Number.isInteger(x.total) && x.total >= got ? T('{0} of {1}', got, x.total) : T('Downloaded'), have: true };
        if (x.upcoming) return { text: T('Coming soon') };
        return Number.isInteger(x.total) && x.total > 0 ? { text: T('{0} episodes', x.total) } : null;
      });
    }
    // TMDB's episodes for the season, once (cachedFor keeps them for an hour across redraws).
    if (t.id != null && state.status.search && !asks.has(n)) {
      asks.set(n, null);
      cachedFor(`/api/tv/${t.id}/season/${n}`, 60 * 60 * 1000).then((d) => { asks.set(n, d.episodes || []); }, () => { asks.set(n, []); })
        .then(() => { if (titleView.season.get(skey) === n || !titleView.season.has(skey)) draw(); });
    }
    const info = new Map((asks.get(n) || []).map((ep) => [ep.number, ep]));
    const guide = fillerGuide.guideFor(t, show, () => draw()); // filler
    const seasonFiles = files.filter((f) => f.season === n);
    const mine = new Map();
    for (const f of [...seasonFiles].sort((a, b) => a.episode - b.episode || String(a.id).localeCompare(String(b.id)))) if (!mine.has(f.episode)) mine.set(f.episode, f);
    const forSeason = s.transfers.filter((d) => d.season === n || (d.episodes || []).some((ep) => ep.season === n));
    const pending = new Map();
    for (const d of forSeason) for (const ep of d.episodes || []) if (ep.season === n && !mine.has(ep.episode) && !pending.has(ep.episode)) pending.set(ep.episode, { d, ep });
    const serverOnly = serverOnlyEpisodes(s, n);
    const numbers = new Set([...info.keys(), ...mine.keys(), ...pending.keys(), ...serverOnly.map((f) => f.episode)].filter((x) => x != null));
    if (!info.size && Number.isInteger(se.total) && se.total > 0 && se.total <= 1000) for (let k = se.first || 1; k < (se.first || 1) + se.total; k++) numbers.add(k);
    // spoilers: episodes past your next one keep their picture and description behind a tap (spoilers.js)
    const shield = spoilers.view(t.id != null ? `tv:${t.id}` : null, { seasons: list.map((x) => ({ number: x.number, first: x.first, count: x.total })),
      skip: c.showId ? (sn, k) => fillerGuide.skips({ show: c.showId, season: sn, episode: k }) : null });
    const rows = [...numbers].sort((a, b) => a - b).map((k) => episodeRow(c, { k, ep: info.get(k) || se.lib?.[k] || {}, f: mine.get(k), p: pending.get(k), season: n, tvT, guide, shield }));
    for (const f of seasonFiles.filter((x) => x.episode == null)) rows.push(episodeRow(c, { k: null, ep: { name: f.episodeName || f.file }, f, season: n, tvT }));
    const loading = !rows.length && asks.get(n) === null;
    // The season's own line and ⋯ menu.
    const ready = [...mine.values()];
    const readyCount = episodeCount(ready);
    const leaving = s.transfers.filter((d) => d.mine !== false && !d.done && d.others !== undefined
      && forSeason.includes(d) && (d.episodes || []).every((ep) => ep.season == null || ep.season === n));
    const upgrade = t.id != null ? upgradeState(tvT, n) : null;
    // Upgrade quality running: say how far it is, here where it was started (and after a reload, on any device).
    const upgrading = s.transfers.find((d) => d.upgrade?.season === n);
    const upgradeLine = upgrading && h('p', { class: 'muted season-upgrade', role: 'status' },
      h('strong', {}, upgrading.upgrade.quality ? T('Upgrading to {0}', upgrading.upgrade.quality) : T('Upgrading quality')),
      ' · ', T('{0} of {1} episodes swapped in', upgrading.upgrade.swapped, upgrading.upgrade.total),
      !upgrading.done && Number.isFinite(upgrading.progress) && ` · ${T('{0}% downloaded', Math.floor(upgrading.progress * 100))}`,
      !upgrading.done && upgrading.eta != null && ` · ${fmtEta(upgrading.eta)}`,
      h('br'), T('Each episode switches to the sharper copy once it has downloaded and nobody is watching it. You get a notification.'));
    const packs = forSeason.filter((d) => !(d.episodes || []).some((ep) => ep.season === n));
    const complete = se.total && readyCount >= se.total;
    const tools = Boolean(state.status.admin); // the season's download tools are the owner's
    // Mark the whole season (the episodes that have aired) watched, or not watched once they all are.
    const showKey = tvT.id != null ? `tv:${tvT.id}` : null;
    const aired = [...numbers].filter((k) => !airsLabel(info.get(k)?.airDate)).sort((a, b) => a - b);
    const allSeen = aired.length > 0 && aired.every((k) => seenEpisode(showKey, n, k));
    const seasonItems = [
      showKey && aired.length > 0 && [icon(allSeen ? 'eyeOff' : 'check'), allSeen ? T('Mark season as not watched') : T('Mark season as watched'),
        () => markSeasonSeen(showKey, n, aired, !allSeen, t.title, [...mine.values()], () => draw())],
      tools && serverOnly.length > 0 && [icon('plus'), T('Add season'), async () => { try { await addFromServer(serverOnly); } catch (err) { toast(err.message); } }],
      tools && upgrade?.offered && !upgrade.started && [icon('upgrade'), upgradeLabel(upgrade), async () => {
        toast(T('Looking for better quality…'));
        await upgradeState(tvT, n).run();
        const u = upgradeState(tvT, n);
        if (u.text) toast(u.text);
      }],
      ready.length > 0 && [icon('phone'), T('Season to phone'), (o) => openTravelSeason(ready, `${t.title} · ${label(se)}`, o)],
      ...(tools ? packs : []).map((d) => [icon('download'), T('Season pack details'), (o) => openTransferDetails({ ...(c.entryNow() || { key: `title:${t.title}`, name: t.title }), transfers: [d] }, o)]),
      tools && list.length > 1 && (seasonFiles.length > 0 || leaving.length > 0) && [icon('trash'), T('Delete season'),
        (o) => openDeleteMany({ files: seasonFiles, transfers: leaving, what: T('this season'), label: `${t.title} · ${label(se)}`, onDone: () => updateOpenTitle() }, o), 'is-danger'],
    ].filter(Boolean);
    const menu = seasonItems.length > 0 && rowActions(T('More for {0}', `${t.title} · ${label(se)}`), seasonItems);
    const summary = se.total ? plural(se.total, 'episode') : '';
    section.replaceChildren(
      h('h3', {}, T('Episodes')),
      timePlanUi.finishLine(t.id), // timeplan: "6 episodes left · 4 h 12 min", and when you'd finish at your pace
      picker,
      h('div', { class: 'season-head' }, h('p', { class: 'muted' }, summary), menu),
      fillerGuide.seasonLine(guide, n, () => draw()), // filler
      seasonVersionPick(ready, () => draw()),
      upgradeLine,
      tools && packs.some((d) => !d.upgrade) && h('p', { class: 'muted season-pack' }, T('{0} pack', label(se)), ' · ', T('Episode availability is shown when individual files are verified.')),
      h('ul', { class: 'episode-list', 'aria-live': 'polite' }, loading
        ? Array.from({ length: 3 }, () => h('li', { class: 'ep skeleton', 'aria-hidden': 'true' }, h('div', { class: 'wide-art' }), h('div', { class: 'ep-body' }, h('div', { class: 'bar' }), h('div', { class: 'bar' }))))
        : rows.length ? rows : [h('li', { class: 'muted' }, T('No episode details for this season yet.'))]));
  };
  if (t.id != null && state.status.search) {
    tvSeasons(t.id).then((list) => { tmdbSeasons = list || []; }, () => { tmdbSeasons = []; }).then(() => draw());
  }
  section.showEpisode = (x) => { titleView.season.set(skey, x); draw(); return section; }; // ratings: a grid cell picks its season
  section.redraw = () => draw(); // ratings: the row scores arrived
  draw();
  return section;
}
// One episode, and pressing it plays it (play first): yours plays, someone else's copy plays at once, one that's
// coming or not here yet gets ready in the player (the server brings the next ones along). The lightning mark says
// it plays at once; one not aired yet shows its date. ⋯: Play on TV and To phone; the owner also Keep, Delete and the
// download's details.
// One function for every row, so the ratings' waiting Set holds it once: a fresh arrow per row meant one full
// redraw per row when the scores landed (Detective Conan's 1225-episode season froze the page).
const redrawEpisodeList = () => $('#sheet-body .page-section.episodes')?.redraw?.();
function episodeRow(c, row) {
  // spoilers: past your next episode, the picture and description (and the name, if you chose so) wait behind a tap:
  // the first press on the picture or the note shows that one episode, the next one plays it.
  const hide = row.k != null && row.shield ? row.shield.hides(row.season, row.k) : false;
  const li = episodeRowOf(c, row, hide);
  return hide ? spoilers.guard(li, '.ep-art, .sp-note', () => {
    row.shield.reveal(row.season, row.k);
    const shown = episodeRow(c, row);
    li.replaceWith(shown);
    shown.querySelector('button.ep-art')?.focus({ preventScroll: true }); // the keyboard stays on the episode
  }, T('Episode {0}: hidden until you get there. Show it anyway', row.k)) : li;
}
function episodeRowOf(c, row, hide) {
  const { k, ep, f, p, season, tvT } = row;
  const fillerTag = k != null && fillerGuide.tag(row.guide, season, k); // filler: Filler / Mixed
  const name = k == null ? ep.name : `${k}. ${(!hide?.title && (ep.name || f?.episodeName)) || T('Episode {0}', k)}`;
  const art = wideArt([ep.still || f?.still, c.t.backdrop]);
  if (hide) spoilers.veil(art);
  const date = ep.airDate && new Date(`${ep.airDate}T12:00:00`);
  const airs = airsLabel(ep.airDate);
  const day = date && !airs && date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const tools = Boolean(state.status.admin);
  // ratings: TMDB's score after the date (episode-ratings.js); the list redraws when a show's scores first arrive
  const rowScore = () => tvT.id != null && episodeRatings.score(tvT.id, season, k, redrawEpisodeList);
  const body = (meta) => h('div', { class: 'ep-body' },
    h('p', { class: 'ep-title', title: (!hide?.title && f?.file) || null }, name),
    h('p', { class: 'ep-meta' }, meta.filter(Boolean).map((x) => (x instanceof Node ? x : h('span', {}, x)))),
    hide ? spoilers.note() : ep.overview && h('p', { class: 'ep-overview' }, ep.overview),
    !hide && titleDetails.episodeCredits(ep)); // details: the episode's director, writers and guests, folded
  const seen = seenEpisode(tvT.id != null ? `tv:${tvT.id}` : titleKeyOf(f), season, k);
  const bolt = () => h('span', { class: 'instant-mark' }, icon('bolt'), h('span', { class: 'sr-only' }, T('Plays instantly')));
  // Watched / not watched by hand, for any episode that has aired (copy or not).
  const showKey = tvT.id != null ? `tv:${tvT.id}` : null;
  const mark = (file) => showKey && k != null && season != null && !airs && [icon(seen ? 'eyeOff' : 'check'),
    seen ? T('Mark as not watched') : T('Mark as watched'), (o) => markEpisodeSeen(showKey, season, [k], !seen, c.t.title, file ? [file] : [],
      () => (spoilers.on() ? redrawEpisodeList() : o.closest('li.ep')?.replaceWith(episodeRow(c, row))))]; // spoilers: the line moves with the tick
  // queue: Play next / Add to queue for an episode that can be played
  const queueItems = () => (k == null || airs ? [] : playQueue.menuItems(tvT.id != null
    ? { type: 'tv', id: tvT.id, title: c.t.title, season, episode: k, episodeName: ep.name || f?.episodeName, still: ep.still || f?.still, backdrop: c.t.backdrop, poster: c.t.poster }
    : f?.mediaKey ? { type: 'file', mediaKey: f.mediaKey, title: c.t.title, season, episode: k, episodeName: ep.name || f.episodeName } : null));
  if (f) {
    const file = libraryFile(f), saved = savedProgress(file);
    const pct = saved?.duration ? Math.min(100, saved.time / saved.duration * 100) : 0;
    if (pct > 1) art.append(h('span', { class: 'poster-progress', 'aria-hidden': 'true' }, h('i', { style: `width:${pct}%` })));
    const done = seen && pct <= 1; // partway through a rewatch: the progress says more than the tick
    if (done) art.append(watchedBadge());
    art.append(h('span', { class: 'play-glyph', 'aria-hidden': 'true' }, icon('play')));
    return h('li', { class: `ep is-mine${done ? ' is-watched' : ''}`, 'data-episode': k ?? '' },
      h('button', { type: 'button', class: 'ep-art title-card', 'aria-label': f.converting ? T('{0}: getting ready to play', name) : T('Play {0}', name),
        'aria-disabled': f.converting ? 'true' : null, onclick: () => (f.converting ? toast(T('Almost ready. It can be played in a moment.')) : openPlayer(file)) }, art),
      body([freshEpisode(ep.airDate) && !done && newMark(), done && watchedMark(), !f.converting && pct <= 1 && !done && bolt(), fillerTag, ep.runtime && fmtRuntime(ep.runtime), day, rowScore(), f.converting ? T('Getting ready to play') : pct > 1 && T('{0}% watched', Math.round(pct)),
        tools && f.versions?.length > 1 && f.versionLabel]),
      rowMenu(T('More for {0}', name), [
        mark(file),
        ...queueItems(), // queue
        [icon('tv'), T('Play on TV'), (o) => openPicker(file, o)],
        [icon('phone'), T('Download to phone'), (o) => openTravel(file, o)],
        tools && [icon('trash'), T('Delete'), (o) => openDelete(file, o), 'is-danger'],
      ]));
  }
  const x = { t: tvT.id != null ? { ...c.t, id: tvT.id } : c.t, season, episode: k };
  const here = k != null && Boolean(targetServerCopy(x));
  const startable = k != null && !airs && (here || Boolean(p) || (canGet() && tvT.id != null));
  if (seen) art.append(watchedBadge());
  if (startable) art.append(h('span', { class: 'play-glyph', 'aria-hidden': 'true' }, icon('play')));
  const press = startable && h('button', { type: 'button', class: 'ep-art title-card', 'aria-label': T('Play {0}', name), onclick: (e) => playTitle(x, e.currentTarget) }, art);
  if (p) {
    const { d, ep: part } = p;
    // Download progress as a slim bar on the picture; the state gets its own line so every row lines up on a phone,
    // and the owner's download details sit in the same ⋯ as every other row (ebi 2026-12-08: a Details chip under the
    // picture made the list choppy).
    // An episode that's fully downloaded plays like any other (ebi: no "Almost ready" on something you can watch):
    // full colour, the lightning mark, no status.
    const got = episodeGot(part);
    if (!got && Number.isFinite(part.progress) && part.progress > 0) art.append(h('span', { class: 'poster-progress', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.min(100, part.progress * 100)}%` })));
    const line = h('span', { class: 'episode-transfer-state', hidden: got || null }, episodeTransferText(d, part, tools));
    return h('li', { class: `ep ${got ? 'is-here' : 'is-missing'} pending-episode`, 'data-episode': k, 'data-transfer-hash': d.hash, 'data-episode-number': part.episode, 'data-episode-season': part.season },
      press || h('div', { class: 'ep-art' }, art),
      body([got && !seen && bolt(), fillerTag, ep.runtime && fmtRuntime(ep.runtime), line]),
      (tools || startable || (k != null && season != null)) && rowMenu(T('More for {0}', name), [
        mark(null),
        ...(startable ? queueItems() : []), // queue
        k != null && season != null && [icon('phone'), T('Download to phone'), (o) => openTravelWait({ show: c.t.title, tmdbId: tvT.id ?? null, season, episode: k,
          title: travelTitle({ title: c.t.title, season, episode: k }) }, o)],
        tools && [icon('download'), T('Download details'), (o) => openTransferDetails({ ...(c.entryNow() || { key: `title:${c.t.title}`, name: c.t.title }), transfers: [d] }, o)],
      ]));
  }
  // Someone else's copy on the server gets the same ⋯ as one of yours: TV, phone and (owner) delete work on any copy.
  const copy = here && targetServerCopy(x);
  return h('li', { class: `ep ${here ? 'is-here' : 'is-missing'}${seen ? ' is-watched' : ''}`, 'data-episode': k },
    press || h('div', { class: 'ep-art' }, art),
    body([freshEpisode(ep.airDate) && !seen && newMark(), seen && watchedMark(), here && !seen && bolt(), fillerTag, ep.runtime && fmtRuntime(ep.runtime), airs || day, !airs && rowScore()]),
    (copy || mark() || startable) && rowMenu(T('More for {0}', name), [
      mark(),
      ...(startable ? queueItems() : []), // queue
      !copy && startable && season != null && [icon('phone'), T('Download to phone'), (o) => openTravelWait({ show: c.t.title, tmdbId: tvT.id, season, episode: k,
        title: travelTitle({ title: c.t.title, season, episode: k }), fetch: { type: 'tv', tmdbId: tvT.id, season, episodes: [k] } }, o)],
      copy && [icon('tv'), T('Play on TV'), (o) => openPicker(copy, o)],
      copy && [icon('phone'), T('Download to phone'), (o) => openTravel(copy, o)],
      copy && tools && [icon('trash'), T('Delete'), (o) => openDelete(copy, o), 'is-danger'],
    ]));
}
// The ⋯ Mark as watched on an episode or a whole season: ticks them at once, the server keeps it (src/social.js
// markEpisode). Marking one you're partway through also drops its resume point, so it reads as watched, not 40% in.
// files: the copies of those episodes here (for the resume points). redraw: repaints what shows the ticks.
async function markEpisodeSeen(key, season, episodes, seen, title, files, redraw) {
  const tags = episodes.map((e) => `${season}:${e}`), before = state.seen?.[key] || [];
  const paint = () => { invalidateLibraryProgress(); libraryRenderPending = true; redraw?.(); };
  state.seen = { ...state.seen, [key]: seen ? [...new Set([...before, ...tags])] : before.filter((x) => !tags.includes(x)) };
  if (seen) for (const file of files) {
    const ref = progressRef(file);
    if (state.progress[ref]) {
      delete state.progress[ref];
      api('/api/me/progress', jsonPost({ ref, time: null, duration: 0, watched: 0 })).catch(() => {});
    }
    try { localStorage.removeItem(resumeKey(file)); } catch { /* blocked */ }
  }
  paint();
  try {
    const r = await api('/api/me/seen', jsonPost({ key, season, episodes, seen, title }));
    if (r.seen) state.seen = r.seen;
    if (r.finished) state.finished = r.finished;
  } catch {
    state.seen = { ...state.seen, [key]: before };
    toast(T('Couldn’t save that. Try again.'));
    paint();
    return false;
  }
  paint();
  return true;
}
// The season's ⋯: every aired episode at once, with Undo (it only puts back the ones this changed).
async function markSeasonSeen(key, season, episodes, seen, title, files, redraw) {
  const changed = episodes.filter((e) => seenEpisode(key, season, e) !== seen);
  if (!changed.length || !(await markEpisodeSeen(key, season, changed, seen, title, files, redraw))) return;
  actionToast(seen ? T('Season marked as watched') : T('Season marked as not watched'), T('Undo'),
    () => markEpisodeSeen(key, season, changed, !seen, title, [], redraw));
}
// "Airs 3 Dec 2026" for an episode whose air date (TMDB's YYYY-MM-DD) is still ahead, else null.
function airsLabel(airDate) {
  const date = airDate && new Date(`${airDate}T12:00:00`);
  if (!date || !(date > new Date())) return null;
  return T('Airs {0}', date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }));
}

function openFilmIdentity(f, opener) {
  let closed = false;
  let request = 0;
  const list = h('ul', { class: 'rows identity-results' });
  const status = h('p', { class: 'muted', role: 'status' });
  const input = h('input', { type: 'search', 'aria-label': T('Film title'), value: f.title });
  const form = h('form', { class: 'identity-search', onsubmit: (e) => { e.preventDefault(); search(); } }, input,
    h('button', { class: 'chip', type: 'submit' }, T('Search')));
  const draw = (results) => {
    list.replaceChildren(...results.map((t) => h('li', {}, h('button', { class: 'row identity-result', type: 'button', onclick: async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await api('/api/library/identify', jsonPost({ id: f.id, tmdbId: t.id }));
        if (!closed) closeTopOverlay();
        await loadLibrary();
        if (state.view === 'library') renderLibrary();
      } catch (err) { status.textContent = err.message; btn.disabled = false; }
    } },
    t.poster && h('img', { src: t.poster, alt: '', loading: 'lazy' }),
    h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, t.title),
      h('span', { class: 'row-meta' }, t.releaseDate || t.year || T('Release date unknown')),
      h('span', { class: 'identity-overview' }, t.overview || T('No description available.')))))));
    status.textContent = results.length ? T('Choose the poster and description that match your film.') : T('No films found. Try a different title.');
  };
  async function search() {
    const currentRequest = ++request;
    status.textContent = T('Searching…');
    try {
      const data = await api(`/api/library/identify?id=${encodeURIComponent(f.id)}&q=${encodeURIComponent(input.value.trim())}`);
      if (!closed && currentRequest === request) draw(data.results);
    } catch (err) { if (!closed && currentRequest === request) status.textContent = err.message; }
  }
  $('#picker-body').replaceChildren(h('h2', { id: 'picker-title' }, T('Identify film')),
    h('p', { class: 'muted' }, T('File: {0}', f.file)), form, status, list);
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { closed = true; opener?.focus({ preventScroll: true }); }));
  if (f.filmCandidates?.length) draw(f.filmCandidates); else search();
}

// ---------- end of the title page ----------

// ---------- Downloads ----------
// Cards are updated in place so progress animates and focus is preserved.
const dlCards = new Map();
const transferNodes = new Set();

let downloadsRequest = null;
let downloadsGeneration = 0;
// Mutations make every older in-flight snapshot stale, even within the same scope.
function invalidateDownloadsRead() { downloadsGeneration++; downloadsRequest = null; }
function downloadsChangedLibrary(before, after) {
  const own = (items) => items.filter((d) => d.mine !== false);
  const previous = new Map(own(before).map((d) => [d.hash, d]));
  const latest = new Map(own(after).map((d) => [d.hash, d]));
  const availability = d => JSON.stringify([(d?.libraryIds || []).slice().sort(), (d?.episodes || []).map(ep => [ep.season, ep.episode, ep.available, ep.libraryId])]);
  return [...latest.values()].some((d) => d.done && !previous.get(d.hash)?.done || availability(d) !== availability(previous.get(d.hash)))
    || [...previous.keys()].some((hash) => !latest.has(hash));
}
function loadDownloads() {
  if (!state.status.downloads) return Promise.resolve();
  // Owners (Oliver and ebi) see every download on the server, with who started it; everyone else sees their own.
  const scope = state.me?.isOwner ? 'all' : 'mine';
  if (downloadsRequest?.scope === scope) return downloadsRequest.promise;
  const generation = ++downloadsGeneration;
  const promise = (async () => {
    try {
      const data = await api(`/api/downloads${scope === 'all' ? '?all=1' : ''}`, { signal: AbortSignal.timeout(15000) });
      if (generation !== downloadsGeneration) return;
      libraryRefreshNeeded ||= downloadsChangedLibrary(state.downloads, data.items);
      state.downloads = data.items;
      state.downloadsError = null;
    } catch (err) { if (generation === downloadsGeneration) state.downloadsError = err.message; }
    finally { if (generation === downloadsGeneration) downloadsRequest = null; }
  })();
  downloadsRequest = { scope, promise };
  return promise;
}

// The download details sheet (ebi 2026-12-16 "revamp this to be kewl", then "SO ugly": no boxes in boxes). One calm
// column: lamp + state kicker, the title as the headline, a big percent over a segmented meter, the numbers as one
// hairline-split row, subtitles as a quiet line, release name + files folded away, every button in one footer row.
function makeDlCard(d) {
  const refs = {};
  const cell = (key, label) => (refs[key] = h('div', { class: `tdl-cell tdl-${key}` }, h('b'), h('small', {}, label)));
  const el = h('li', { class: 'dl tdl' },
    h('div', { class: 'tdl-head' },
      h('div', { class: 'hx-kick tdl-kick' }, h('i', { class: 'hx-lamp', 'aria-hidden': 'true' }), refs.state = h('span', { class: 'dl-state' })),
      refs.title = h('div', { class: 'row-title tdl-title' })),
    refs.gauge = h('div', { class: 'tdl-gauge' },
      h('div', { class: 'tdl-gauge-top' }, refs.pct = h('b', { class: 'tdl-pct' }), refs.amount = h('span', { class: 'tdl-amount' })),
      refs.bar = h('div', { class: 'tdl-meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i'))),
    h('div', { class: 'tdl-cells' }, cell('speed', T('Speed')), cell('eta', T('Time left')), cell('seeds', T('Seeders')), cell('size', T('Size'))),
    refs.stats = h('div', { class: 'tdl-notes' }),
    refs.files = h('details', { class: 'tdl-files' },
      refs.filesSum = h('summary', {}, h('span', {}, T('Release and files')), h('b'), icon('chevron')),
      h('p', { class: 'transfer-release' }, refs.release = h('span')),
      h('ul')),
    refs.error = h('p', { class: 'transfer-action-error', role: 'status' }),
    h('div', { class: 'tdl-foot' },
      refs.actions = h('div', { class: 'tdl-play' },
        refs.play = h('button', { class: 'play-btn', onclick: () => {
          const part = playNowFile(refs.data);
          if (part) { openPlayer(playNowItem(refs.data, part)); return; }
          if (refs.data.converting) { toast(T('Almost ready. It can be played in a moment.')); return; }
          openPlayer({ ...refs.data, kind: 'dl', key: refs.data.hash });
        } }, icon('play'), T('Play')),
        refs.cast = h('button', { class: 'cast-btn', title: T('Play on TV'), onclick: () => openPicker({ ...refs.data, kind: 'dl', key: refs.data.hash }, refs.cast) }, icon('tv'))),
      refs.pause = h('button', { type: 'button', class: 'chip dl-ctl', onclick: () => togglePause(refs.data, refs.pause) }),
      refs.retry = h('button', { type: 'button', class: 'chip dl-ctl', onclick: () => { if (transferOperations.get(refs.data.hash)?.label) return; transferOperations.delete(refs.data.hash); runTransferAction(refs.data, 'retry'); } }, T('Retry')),
      refs.del = h('button', { type: 'button', class: 'dl-ctl dl-del', onclick: (e) => openDeleteDownload(refs.data, e.currentTarget) }, T('Delete'))));
  el._refs = refs;
  return el;
}

const isPaused = (d) => /^(paused|stopped)/.test(d.state || '');

const transferOperations = new Map();
async function runTransferAction(d, action) {
  if (d.canManage === false || transferOperations.has(d.hash)) return;
  const opener = document.activeElement, actionCard = opener?.closest?.('.dl');
  const operation = { label: action === 'pause' ? T('Pausing…') : action === 'resume' ? T('Resuming…') : T('Checking files…') };
  transferOperations.set(d.hash, operation); patchTransferNodes();
  try {
    await api(`/api/downloads/${encodeURIComponent(d.hash)}/${action}`, jsonPost({}));
    invalidateDownloadsRead();
    const latest = state.downloads.find(item => item.hash === d.hash);
    if (latest) latest.state = action === 'pause' ? 'pausedDL' : action === 'resume' ? 'downloading' : 'checkingDL';
    operation.error = null;
  } catch (err) { operation.error = err.message; }
  finally {
    if (operation.error) { operation.label = ''; } else transferOperations.delete(d.hash); patchUnifiedLibrary();
    if (document.activeElement === document.body) {
      const target = opener?.isConnected && !opener.hidden && !opener.disabled ? opener : [...(actionCard?.querySelectorAll('button') || [])].find(button => !button.hidden && !button.disabled && button.getClientRects().length > 0);
      target?.focus({ preventScroll: true });
    }
  }
}
async function togglePause(d) { const prior = transferOperations.get(d.hash); if (prior?.error) transferOperations.delete(d.hash); await runTransferAction(d, isPaused(d) ? 'resume' : 'pause'); }

function openDeleteDownload(d, opener) {
  if (transferOperations.get(d.hash)?.label || d.canManage === false) return;
  const restoreManager = pickerManagerSubview(opener);
  const body = $('#picker-body');
  const status = h('p', { class: 'device-status', role: 'status' });
  const label = [d.title, episodeLabel(d), d.year && !d.season ? `(${d.year})` : null].filter(Boolean).join(' ');
  const run = async (files, btn) => {
    body.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    btn.textContent = T('Deleting…');
    try {
      await api(`/api/downloads/${d.hash}/delete`, jsonPost({ files }));
      invalidateDownloadsRead();
      if (!restoreManager) closeTopOverlay();
      state.downloads = state.downloads.filter((x) => x.hash !== d.hash);
      restoreManager?.();
      if (state.view === 'library') renderLibrary();
      if (state.view === 'downloads') renderDownloads();
      setTimeout(async () => { await Promise.all([loadLibrary(), loadDownloads()]); renderView(); }, 4000);
    } catch (err) {
      body.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      btn.textContent = btn.dataset.label;
      status.className = 'device-status is-error';
      status.textContent = err.message;
      if (document.activeElement === document.body) btn.focus({ preventScroll: true });
    }
  };
  const button = (text, cls, files) => {
    const b = h('button', { class: cls, 'data-label': text }, text);
    b.addEventListener('click', () => run(files, b));
    return b;
  };
  const cancel = h('button', { class: 'del-cancel', onclick: () => restoreManager ? restoreManager() : closeTopOverlay() }, T('Keep it'));
  body.replaceChildren(...[
    h('h2', { id: 'picker-title' }, d.done ? T('Delete this download?') : T('Cancel this download?')),
    h('p', { class: 'del-name' }, label),
    h('p', { class: 'muted' }, d.name),
    d.season != null && d.episode == null && h('p', { class: 'muted' }, T('This action affects every file in this season pack.')),
    d.libraryIds?.length && h('p', { class: 'muted' }, T('Files still used by another person’s library are protected. The server will refuse file deletion while they are shared.')),
    h('p', { class: 'muted' }, d.done
      ? T('Removes it from qBittorrent, so it stops seeding, and deletes its files ({0}). This can’t be undone.', fmtBytes(d.size))
      : T('Stops the download and deletes what has been downloaded so far ({0}% of {1}).', Math.floor(d.progress * 100), fmtBytes(d.size))),
    h('div', { class: 'del-actions' },
      button(d.done ? T('Remove transfer and delete files') : T('Cancel and delete downloaded files'), 'del-confirm', true),
      button(T('Remove from list, keep files'), 'del-confirm del-secondary', false),
      cancel),
    status].filter(Boolean));
  if (!restoreManager) pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus({ preventScroll: true })));
  cancel.focus();
}

// Play now: one video still downloading, sample files aside. A season pack offers it per episode instead.
function playNowCandidate(d) {
  if (!d?.canPlayNow || d.ready || d.done || !d.files?.length) return null;
  const [main, next] = d.files.toSorted((a, b) => b.size - a.size);
  return main.available || (next && main.size < next.size * 3) ? null : main;
}
// Play now shows once the start of the video is on the server; until then a line says it's coming.
function playNowFile(d) { const main = playNowCandidate(d); return main?.started ? main : null; }
function playNowSoon(d) {
  const main = playNowCandidate(d);
  if (!main || main.started || isPaused(d)) return '';
  return main.startState === 'downloading' ? T('Play now in a moment: getting the start of the video') : T('Play now once the start of the video arrives');
}
const playNowItem = (d, file, ep = null) => ({ kind: 'part', key: `${d.hash}-${file.index ?? file.fileIndex}`, hash: d.hash, mediaKey: file.mediaKey || undefined,
  title: d.canonicalTitle || d.title, filmTitle: d.canonicalTitle || d.title, show: d.showId || undefined, tmdbId: d.tmdbId ?? undefined,
  season: ep?.season ?? d.season ?? null, episode: ep?.episode ?? d.episode ?? null,
  episodeName: ep?.episodeName || (ep == null || ep.episode === d.episode ? d.episodeName : null) || null });

function updateDlCard(el, d) {
  if (!el) return;
  const r = el._refs;
  r.data = d;
  const pct = Math.floor(Math.max(0, Math.min(1, Number(d.progress) || 0)) * 100);
  const operation = transferOperations.get(d.hash);
  const label = operation?.label || (d.ready ? (d.converting ? T('Preparing playback') : T('Ready to watch')) : transferState(d));
  r.release.textContent = d.name;
  const scope = packScope(d);
  r.error.textContent = operation?.error || (d.ready && d.mediaType === 'tv' && d.episode == null && !(d.libraryIds || []).length ? T('Verified files are outside the media library. Add the download folder to the media library to play individual episodes.') : '') || (d.canManage === false ? T('Shared download. Only the person who started it can change the transfer.') : '');
  const fileKey = JSON.stringify(d.files || []);
  if (r.fileKey !== fileKey) {
    r.fileKey = fileKey;
    const files = d.files || [];
    r.filesSum.querySelector('b').textContent = files.length ? String(files.length) : '';
    r.files.querySelector('ul').replaceChildren(...files.map((f) => {
      const fp = f.available ? 100 : Math.floor(Math.max(0, Math.min(1, f.progress || 0)) * 100);
      return h('li', { class: `tdl-file${f.available ? ' is-ready' : ''}` },
        h('span', { class: 'tdl-file-name' }, f.name),
        h('span', { class: 'tdl-file-meta' }, `${fmtBytes(f.size)} · ${f.available ? T('File ready') : `${fp}%`}`),
        h('i', { class: 'tdl-file-bar', style: `--p:${fp}%`, 'aria-hidden': 'true' }));
    }));
  }
  r.title.textContent = [d.canonicalTitle || d.title, scope ? `${seasonName(d.season)} · ${scope}` : d.season != null && d.episode == null ? T('{0} pack', seasonName(d.season)) : episodeLabel(d), d.year && !d.season ? `(${d.year})` : null].filter(Boolean).join(' ');
  r.title.title = d.name;
  const soon = playNowSoon(d);
  r.state.textContent = [d.owner ? T('{0} · for {1}', label, d.owner) : label, soon].filter(Boolean).join(' · ');
  r.state.classList.toggle('is-error', d.state === 'error' || d.state === 'missingFiles');
  const playNow = playNowFile(d);
  r.actions.hidden = !playNow && (!d.ready || d.mediaType === 'tv' && d.episode == null);
  r.cast.hidden = Boolean(playNow);
  r.play.lastChild.textContent = playNow ? T('Play now') : T('Play');
  r.play.setAttribute('aria-label', T('Play {0} here', d.title));
  r.cast.setAttribute('aria-label', T('Play {0} on a TV', d.title));
  const paused = isPaused(d), alert = transferAttention(d), checking = /checking/.test(d.state || '');
  const measured = Number.isFinite(d.progress) && d.size > 0, moving = !paused && !alert && !checking;
  r.el ||= r.title.closest('.tdl');
  r.el?.classList.toggle('is-done', Boolean(d.done));
  r.el?.classList.toggle('is-paused', paused && !d.done);
  r.el?.classList.toggle('is-alert', Boolean(alert || operation?.error));
  r.el?.classList.toggle('is-live', moving && !d.done && d.speed > 0);
  r.gauge.hidden = d.done;
  r.pct.textContent = measured ? `${pct}%` : '…';
  r.amount.textContent = d.size > 0 ? T('{0} of {1}', fmtBytes(Math.round(d.size * (Number(d.progress) || 0))), fmtBytes(d.size)) : '';
  r.bar.style.setProperty('--p', `${pct}%`);
  if (measured) r.bar.setAttribute('aria-valuenow', String(Math.floor(pct))); else r.bar.removeAttribute('aria-valuenow');
  r.bar.setAttribute('aria-valuetext', `${label}${measured ? `, ${pct} percent` : ''}`);
  r.bar.setAttribute('aria-label', T('{0} download progress', d.title));
  const eta = moving && Number.isFinite(d.eta) && d.eta >= 0 && d.eta < 8640000 ? (d.eta < 60 ? T('<1 min') : fmtEtaShort(d.eta)) : null;
  const swarm = Number.isFinite(d.swarmSeeds) && d.swarmSeeds > d.seeds ? d.swarmSeeds : null;
  const setCell = (c, text, extra = '') => { c.hidden = text == null; c.querySelector('b').textContent = text ?? ''; c.className = `tdl-cell ${c.className.match(/tdl-(speed|eta|seeds|size)/)[0]}${extra}`; };
  setCell(r.speed, d.done ? null : moving && d.speed > 0 ? `${fmtBytes(d.speed)}/s` : paused ? T('Paused') : '—', moving && d.speed > 0 ? ' is-hot' : '');
  setCell(r.eta, d.done ? null : eta ?? '—');
  setCell(r.seeds, d.done || paused || checking || !Number.isFinite(d.seeds) ? null : swarm != null ? `${d.seeds.toLocaleString(locale)}/${swarm.toLocaleString(locale)}` : d.seeds.toLocaleString(locale),
    !Number.isFinite(d.seeds) ? '' : d.seeds >= 10 ? ' seeds-good' : d.seeds >= 1 ? ' seeds-ok' : ' seeds-poor');
  r.seeds.title = Number.isFinite(d.seeds) ? (swarm != null ? T('Connected to {0} of the {1} seeders the trackers report', d.seeds.toLocaleString(locale), swarm.toLocaleString(locale)) : T('Seeders connected right now')) : '';
  setCell(r.size, d.size > 0 ? fmtBytes(d.size) : null);
  const SUB_STATE = { waiting: T('subtitles when done'), ready: T('subtitles ready'), missing: T('subtitles not found'), error: T('subtitles failed') };
  const notes = (d.subs || []).map((x) => h('span', { class: `sub-state sub-${x.state}` }, `${x.name} ${SUB_STATE[x.state] || ''}`));
  if (scope) notes.push(h('span', {}, T('Skipping {0} of {1} episodes', d.skippedFiles, d.packFiles)));
  r.stats.replaceChildren(...notes);
  r.stats.hidden = !notes.length;
  r.pause.hidden = d.done;
  r.del.hidden = d.canManage === false;
  r.del.textContent = d.done ? T('Remove transfer') : !scope && d.season != null && d.episode == null ? T('Cancel season pack') : T('Cancel download');
  r.pause.disabled = d.canManage === false; r.del.disabled = false;
  r.pause.setAttribute('aria-disabled', String(d.canManage === false || Boolean(operation?.label))); r.del.setAttribute('aria-disabled', String(Boolean(operation?.label)));
  r.retry.hidden = !transferAttention(d) && !operation?.error; r.retry.disabled = d.canManage === false; r.retry.setAttribute('aria-disabled', String(d.canManage === false || Boolean(operation?.label)));
  r.play.classList.toggle('is-disabled', Boolean(d.converting));
  r.play.setAttribute('aria-disabled', String(Boolean(d.converting)));
  r.play.title = d.converting ? T('Getting ready to play') : '';
  r.pause.textContent = operation?.label || (isPaused(d) ? T('Resume') : T('Pause'));
  r.pause.setAttribute('aria-label', `${isPaused(d) ? T('Resume') : T('Pause')} ${d.title}`);
}

let managerView = null;
function pickerManagerSubview(opener) {
  if (!managerView || !$('#picker-body').contains(opener)) return null;
  const manager = managerView, content = [...$('#picker-body').childNodes];
  manager.suspended = true;
  return () => {
    if (managerView !== manager) return;
    $('#picker-body').replaceChildren(...content); manager.suspended = false; drawTransferDetails();
    (opener?.isConnected ? opener : $('#picker-body').querySelector('button') || $('#picker').querySelector('.sheet-close'))?.focus({ preventScroll: true });
  };
}
function renderDownloads() { patchTransferNodes(); }
function openTransferDetails(entry, opener) {
  const list = h('ul', { class: 'rows transfer-detail-list' });
  $('#picker-body').replaceChildren(h('h2', { id: 'picker-title', class: entry?.transfers?.length === 1 ? 'sr-only' : null }, entry ? T('{0} downloads', entry.name) : T('Manage server downloads')), list);
  managerView = { list, entryKey: entry?.key || null, hashes: entry?.transfers.map(d => d.hash) || null };
  drawTransferDetails();
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { managerView = null; opener?.focus({ preventScroll: true }); }));
}
function drawTransferDetails() {
  if (!managerView || managerView.suspended) return;
  const { list, hashes } = managerView;
  const items = state.downloads.filter(d => hashes ? hashes.includes(d.hash) : true);
  if (items.length) for (const child of [...list.children]) if (!child._refs) child.remove();
  const seen = new Set();
  for (const [index,d] of items.entries()) {
    let card = dlCards.get(d.hash); if (!card || !list.contains(card)) { card = makeDlCard(d); dlCards.set(d.hash, card); transferNodes.add(card); }
    transferNodes.add(card); updateDlCard(card,d); seen.add(d.hash); if (list.children[index] !== card) list.insertBefore(card,list.children[index] || null);
  }
  for (const child of [...list.children]) if (child._refs && !seen.has(child._refs.data.hash)) child.remove();
  if (!items.length && !list.children.length) list.append(h('li', { class: 'muted' }, state.downloadsError || T('No downloads in this view.')));
}
// One episode of a download, on its row in the episode list. Its own progress, not the whole download's state: a
// finished episode in a pack that's still downloading said "On its way · 100%" (ebi 2026-12-08).
// A downloaded episode can be watched straight away (pressing the row plays it), so it gets no status at all; only the
// owner sees the download's state while it's coming, everyone else "Getting it ready".
const episodeGot = (part) => Boolean(part.available) || Number(part.progress) >= 1;
function episodeTransferText(d, part, tools = Boolean(state.status.admin)) {
  if (episodeGot(part)) return '';
  if (!tools) return T('Getting it ready');
  return `${transferState(d)}${Number.isFinite(part.progress) ? ` · ${Math.floor(part.progress * 100)}%` : ''}`;
}
function patchTransferNodes() {
  for (const node of transferNodes) {
    if (!node.isConnected) { transferNodes.delete(node); continue; }
    const d = state.downloads.find(d => d.hash === node._refs.data.hash); if (d) updateDlCard(node, d);
  }
  for (const row of document.querySelectorAll('.pending-episode')) {
    const d = state.downloads.find(d => d.hash === row.dataset.transferHash), ep = d?.episodes?.find(ep => String(ep.season) === row.dataset.episodeSeason && String(ep.episode) === row.dataset.episodeNumber);
    const line = $('.episode-transfer-state', row), bar = $('.poster-progress', row);
    if (!ep) continue;
    const got = episodeGot(ep);
    if (bar) { if (got) bar.remove(); else if (Number.isFinite(ep.progress)) bar.firstChild.style.width = `${Math.min(100, ep.progress * 100)}%`; }
    if (line) { line.textContent = episodeTransferText(d, ep); line.hidden = got; }
    row.classList.toggle('is-here', got);
    row.classList.toggle('is-missing', !got);
  }
  drawTransferDetails();
  refreshCommandViews();
}
// An open title page follows along from any tab (renderLibrary does it too while House › Downloads is shown).
function patchUnifiedLibrary() {
  if (state.view === 'library') renderLibrary();
  else { updateOpenTitle(); rightNow.update(); }
  updateHouseDot();
  patchTransferNodes();
}

// Downloads claims completed files before replying, so read it before refreshing the library.
let mediaRefreshRequest = null;
function refreshMediaLibrary() {
  if (mediaRefreshRequest) return mediaRefreshRequest;
  mediaRefreshRequest = (async () => {
    await loadDownloads();
    if (state.view === 'downloads') renderDownloads();
    if (libraryRefreshNeeded || (state.view === 'library' || current) && Date.now() - libraryLastChecked >= 30000) {
      libraryRefreshNeeded = false;
      await loadLibrary();
      libraryRefreshNeeded ||= Boolean(state.libraryError);
      renderUpdatedLibrary();
    }
    if (typeof patchUnifiedLibrary === 'function') patchUnifiedLibrary();
  })().finally(() => { mediaRefreshRequest = null; });
  return mediaRefreshRequest;
}
let pollTimer;
function schedulePoll() {
  clearTimeout(pollTimer);
  const clipsBusy = state.view === 'clips' && state.clips?.clips?.some((c) => (c.share && !c.share.ready && !c.share.error) || c.editing);
  const powerBusy = state.view === 'house' && state.house?.power?.some((pw) => pw.pending);
  const downloading = state.downloads.some((d) => d.mine !== false && !d.done);
  const delay = state.view === 'library' && state.sub === 'downloads' ? 2000 : state.view === 'notes' ? 5000 : state.view === 'library' || downloading || current || clipsBusy || powerBusy ? 3000 : ['activity', 'house'].includes(state.view) ? 10000 : 15000;
  pollTimer = setTimeout(async () => {
    try {
      if (!document.hidden) {
        await Promise.all([refreshMediaLibrary(), loadSessions(), state.view === 'library' ? loadConvert() : null]);
        if (state.view === 'activity' && !$('#activity-body .person-name .clip-rename-form')) { await loadActivity(); if (state.view === 'activity') renderActivityIfChanged(); }
        if (houseLive()) { await loadHouse(); if (houseLive()) renderHouse(); }
        if (state.view === 'notes') await notesView.poll();
        if (state.view === 'clips' && clipsBusy && !$('#clips-body .clip-rename-form')) { await loadClips(); if (state.view === 'clips') renderClips(); }
        if (state.view === 'library') renderConvertBanner();
      }
    } finally { schedulePoll(); }
  }, delay);
}
function refreshOnReturn() {
  if (document.hidden) return;
  refreshMediaLibrary().catch(() => {}).finally(schedulePoll);
  updateUpNext();
}
document.addEventListener('visibilitychange', refreshOnReturn);
window.addEventListener('pageshow', refreshOnReturn);
document.addEventListener('focusout', () => { if (libraryRenderPending) setTimeout(renderUpdatedLibrary, 0); });

// ---------- live updates ----------
// The server announces what changed (live.js on the server: a delete, a finished download, progress
// saved on another device, a new note...), and this page refetches just that part right away instead
// of waiting for the next poll or a reload. Polling above stays as the fallback.
const live = { source: null, topics: new Set(), timer: null, resync: false, retry: null };
function connectLive(resync = false) {
  if (live.source || document.hidden || typeof EventSource !== 'function') return;
  clearTimeout(live.retry);
  live.resync ||= resync;
  const source = live.source = new EventSource(`/api/events?tab=${TAB_ID}`);
  source.onopen = () => { if (live.resync) { live.resync = false; queueLive('all'); } };
  source.onmessage = (e) => { try { queueLive(JSON.parse(e.data).topic); } catch { /* not ours */ } };
  source.onerror = () => {
    live.resync = true; // events may have been missed while the stream was down
    if (source.readyState !== EventSource.CLOSED) return; // the browser reconnects by itself
    if (live.source === source) live.source = null; // e.g. the sign-in ran out; try again later
    live.retry = setTimeout(() => connectLive(true), 30000);
  };
}
function disconnectLive() { clearTimeout(live.retry); live.source?.close(); live.source = null; }
// Hidden pages drop the stream (phones, and the browser's limit on open connections) and catch up on return.
document.addEventListener('visibilitychange', () => { if (document.hidden) disconnectLive(); else connectLive(true); });
function queueLive(topic) {
  live.topics.add(topic);
  clearTimeout(live.timer);
  live.timer = setTimeout(applyLive, 150);
}
// A refresh that is already running may have started before the change, so run one more after it.
async function refreshLibraryNow() {
  libraryRefreshNeeded = true;
  if (mediaRefreshRequest) await mediaRefreshRequest.catch(() => {});
  if (libraryRefreshNeeded) await refreshMediaLibrary();
}
const editingIn = (sel) => { const el = document.activeElement; return Boolean(el && $(sel)?.contains(el) && el.matches('input, textarea, select, [contenteditable="true"]')); };
async function applyLive() {
  const topics = live.topics;
  live.topics = new Set();
  const has = (t) => topics.has('all') || topics.has(t);
  const view = state.view;
  const jobs = [];
  if (has('library') || has('people')) {
    jobs.push(refreshLibraryNow().then(() => { followContinueShelf(); return view === 'library' ? loadConvert().then(renderConvertBanner) : null; }));
  }
  if (has('progress')) {
    jobs.push(loadProgress().then(() => { invalidateLibraryProgress(); if (state.view === 'library') renderLibrary(); else followContinueShelf(); updateUpNext(); }));
  }
  if (has('sessions')) jobs.push(loadSessions());
  if (has('watchlist')) jobs.push(loadWatchlist());
  if (has('travel')) jobs.push(loadTravel());
  if (has('push')) { pushView.loaded = false; if (settingsOpen() && !editingSettings()) jobs.push(loadPush().then(renderSettings)); }
  if (has('match')) pickUi.onLive(); // pick: Pick together
  if (has('pacts')) pactsUI.onLive(); // together: a pact partner answered, finished an episode or left a note
  if (has('invites')) { invite.forget(); invite.refresh('lilin'); if (state.view === 'you' && location.hash.includes('invite')) renderSettingsWhenStill(); } // asking to invite someone
  // friends, Moments and answers to your ideas: You's For you and its tab dot (+ the friend request popup elsewhere)
  if (has('moments')) { momentsUI.invalidate(); jobs.push(momentsUI.load().then(() => { updateYouDot(); if (settingsOpen()) renderSettingsWhenStill(); })); }
  if (has('friends') || has('people')) { friendsUI.invalidate(); jobs.push(friendsUI.load().then(() => { updateYouDot(); if (settingsOpen()) renderSettingsWhenStill(); else maybeAskFriends(); })); }
  if (has('ideas')) { ideasView.loaded = false; if (settingsOpen() || !state.me?.isOwner) jobs.push(loadIdeas().then(() => { updateYouDot(); if (settingsOpen() && !editingSettings()) renderSettingsWhenStill(); })); }
  if (has('social') || has('avatars')) social.refreshRates();
  if (has('reviews') || has('social') || has('avatars') || has('people')) reviews.refresh(); // reviews
  if ((has('parties') || has('avatars') || has('match')) && (view === 'live' || state.sub === 'together')) jobs.push(loadParties().then(() => { if (state.view === 'live') renderLive(); }));
  if (has('me') || has('people') || has('avatars')) {
    jobs.push((async () => {
      try {
        state.status = await api('/api/status');
        state.me = state.status.me; state.rules = state.status.rules;
        applyTheme(prefs().theme);
        syncSkin();
        renderTabs(); // e.g. the owner just let them see Activity
      } catch { return; }
      maybeShowWhatsNew(); // e.g. the server came back from an update
      if (state.view === 'house' && state.sub === 'people') await loadPeople();
      if (settingsOpen()) renderSettingsWhenStill();
    })());
  }
  if (has('notes') && view === 'notes') jobs.push(notesView.poll());
  if (has('clips') && view === 'clips' && !$('#clips-body .clip-rename-form')) jobs.push(loadClips().then(() => { if (state.view === 'clips') renderClips(); }));
  if (has('house') && houseLive()) jobs.push(loadHouse().then(() => { if (state.view === 'house') renderHouse(); }));
  // Every change shows up in the Activity log.
  if (topics.size && view === 'activity') jobs.push(loadActivity().then(() => { if (state.view === 'activity') renderActivityIfChanged(); }));
  await Promise.allSettled(jobs);
}

// Back closes the top overlay (below) or, with none open, moves between pages (the shell, near the end). This runs
// first, so the shell can tell which.
let popHadOverlay = false;
window.addEventListener('popstate', () => { popHadOverlay = overlayStack.length > 0; });

// ---------- overlays ----------
// Each overlay pushes a history entry so the browser/phone back gesture closes it.
const overlayStack = [];
// history.back() is asynchronous: a second tap on X before its popstate must not go back again, or
// it steps out of Lilin (on iPad Safari that closes a tab opened from another one).
let pendingBacks = 0;
function pushOverlay(close) {
  overlayStack.push(close);
  history.pushState({ overlay: overlayStack.length }, '');
}
function closeTopOverlay() {
  if (overlayStack.length <= pendingBacks) return;
  pendingBacks++;
  history.back();
  setTimeout(() => { pendingBacks = Math.max(0, pendingBacks - 1); }, 1500); // a lost popstate never locks the X
}
// Browser-back is asynchronous. Transitions must wait before pushing a replacement player.
function dismissTopOverlay() {
  if (!overlayStack.length) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { window.removeEventListener('popstate', done); reject(new Error(T('Couldn’t close the previous screen. Please try joining again.'))); }, 3000);
    window.addEventListener('popstate', done, { once: true });
    closeTopOverlay();
  });
}
// Replaces the top overlay without adding a history entry.
function swapTopOverlay(close) {
  overlayStack.pop()?.();
  overlayStack.push(close);
  history.replaceState({ overlay: overlayStack.length }, '');
}
window.addEventListener('popstate', () => { if (pendingBacks) pendingBacks--; overlayStack.pop()?.(); renderUpdatedLibrary(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!playerEl.hidden && playerMenuOpen()) {
    const back = [settingsMenu, ccMenu, audioMenu, nightMenu, qualityMenu].some((m) => !m.hidden) ? settingsBtn
      : !fsGuide.hidden ? fsBtn : null;
    closePlayerMenus();
    back?.focus();
    return;
  }
  if (watchPanelOpen) { setWatchPanel(false); $('#watch-btn').focus(); return; }
  if (fsElement()) { toggleFullscreen(); return; }
  if (Date.now() - fsExitedAt < 500) return; // that Escape just took the player out of fullscreen
  closeTopOverlay();
});

// ---------- sheets ----------
const sheetHideTimers = new Map();
function showSheet(sheet, backdrop, onClosed, { instant = false } = {}) {
  clearTimeout(sheetHideTimers.get(sheet));
  sheet.hidden = backdrop.hidden = false;
  sheet.scrollTop = 0;
  const open = () => { sheet.classList.add('open'); backdrop.classList.add('open'); };
  if (instant) open(); else requestAnimationFrame(open); // instant: inside a view transition, which animates it
  sheet.querySelector('.sheet-close').focus({ preventScroll: true });
  return () => {
    sheet.classList.remove('open');
    backdrop.classList.remove('open');
    sheetHideTimers.set(sheet, setTimeout(() => { sheet.hidden = backdrop.hidden = true; }, 300));
    onClosed?.();
  };
}

for (const [sheetSel, backdropSel] of [['#sheet', '#sheet-backdrop'], ['#picker', '#picker-backdrop']]) {
  const sheet = $(sheetSel);
  sheet.querySelector('.sheet-close').addEventListener('click', closeTopOverlay);
  $(backdropSel).addEventListener('click', closeTopOverlay);
  // Swipe down to close
  let startY = null;
  sheet.addEventListener('touchstart', (e) => { startY = sheet.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
  sheet.addEventListener('touchend', (e) => {
    if (startY != null && e.changedTouches[0].clientY - startY > 90) closeTopOverlay();
    startY = null;
  });
}

// The backdrop at the top of a title sheet. When TMDB has a trailer, a Trailer button sits on it and
// the trailer plays right there, in the backdrop's place (YouTube's no-cookie player, loaded on click).
function detailsHero(t) {
  const hero = pageHero(t.backdrop);
  if (!t.id || !['movie', 'tv'].includes(t.type)) return hero;
  cachedFor(`/api/title/${t.type}/${t.id}/trailer`, 60 * 60 * 1000).then(({ trailer }) => {
    if (!trailer || !hero.isConnected) return;
    const label = trailer.type === 'Teaser' ? T('Teaser') : T('Trailer');
    const play = h('button', { type: 'button', class: 'trailer-btn', 'aria-label': T('Play {0}: {1}', label.toLowerCase(), t.title) },
      icon('play'), h('span', {}, label));
    play.addEventListener('click', () => {
      // YouTube's controls would be shrunk with the scaled player, so Lilin draws its own (trailer-controls.js)
      const src = trailerSrc(trailer.key, HD_HINT);
      // the backdrop stays behind the player (blurred and dimmed on wide screens, see .is-playing in style.css)
      hero.classList.add('is-playing');
      document.body.classList.add('trailer-live');
      play.remove();
      // .trailer-frame is the box; the iframe inside is laid out at full-HD size and scaled to fit it (trailer-size.js)
      const box = h('div', { class: 'trailer-frame' });
      const frame = h('iframe', {
        src, title: `${t.title}: ${trailer.name}`,
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true,
        referrerpolicy: 'strict-origin-when-cross-origin',
      });
      box.append(frame);
      hero.append(box);
      fitTrailer(frame, box);
      trailerControls(box, frame, icon);
    });
    hero.append(play);
  }).catch(() => {});
  return hero;
}

// ---------- title pages: the hero, a colour of their own, logo art, facts, cast, more like this ----------
// The backdrop at the top of a title page (an <img>, so it can fade in), and the page's colour wash.
const loadedArt = new Set(); // pictures already shown once: no fade the second time
function pageHero(backdrop) {
  const hero = h('div', { class: `sheet-hero${backdrop ? '' : ' no-image'}` });
  washPage(backdrop);
  if (!backdrop) return hero;
  const src = bigArt(backdrop);
  const img = h('img', { class: `hero-img${loadedArt.has(src) ? ' is-loaded' : ''}`, src, alt: '', decoding: 'async', fetchpriority: 'high' });
  img.addEventListener('load', () => { loadedArt.add(src); img.classList.add('is-loaded'); }, { once: true });
  img.addEventListener('error', () => { hero.style.backgroundImage = `url("${backdrop}")`; img.remove(); }, { once: true });
  hero.append(img);
  return hero;
}
// A colour sampled from the backdrop (a 24×14 read of TMDB's small copy, fetched through /api/art), kept in the
// lightness the theme needs, so every title page has its own room tone. Falls back to the theme's own.
const washes = new Map();
// Worked out once per title and remembered on this device, so a title page has its colour from the first frame.
const WASH_KEY = 'lilin.washes';
let washStore = null;
const washSaved = () => (washStore ||= (() => { try { return JSON.parse(localStorage.getItem(WASH_KEY)) || {}; } catch { return {}; } })());
function saveWash(key, rgb) {
  const store = washSaved();
  store[key] = rgb && rgb.map(Math.round);
  const keys = Object.keys(store);
  for (const k of keys.slice(0, Math.max(0, keys.length - 600))) delete store[k];
  try { localStorage.setItem(WASH_KEY, JSON.stringify(store)); } catch { /* full */ }
}
function washColour(url) {
  const small = String(url).replace(/\/t\/p\/(w\d+|original)\//, '/t/p/w300/');
  const key = new URL(small).pathname;
  if (!washes.has(small) && key in washSaved()) washes.set(small, Promise.resolve(washSaved()[key]));
  if (!washes.has(small)) washes.set(small, new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = 24; c.height = 14;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 24, 14);
        const d = g.getImageData(0, 0, 24, 14).data;
        let r = 0, gr = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
          if (max < 24 || min > 236) continue; // skip black bars and blown-out sky
          const weight = 0.2 + ((max - min) / 255) ** 2 * 4; // colourful pixels count more
          r += d[i] * weight; gr += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
        }
        const rgb = w ? [r / w, gr / w, b / w] : null;
        saveWash(key, rgb);
        resolve(rgb);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = `/api/art?path=${encodeURIComponent(new URL(small).pathname)}`; // through the server: same origin, so its pixels can be read
  }));
  return washes.get(small);
}
function washPage(backdrop) {
  const sheet = $('#sheet');
  sheet.style.removeProperty('--wash');
  sheet.style.removeProperty('--wash-glow');
  if (!backdrop || !/^https:\/\/image\.tmdb\.org\//.test(backdrop)) return; // only TMDB lets a page read its pixels
  washColour(backdrop).then((rgb) => {
    if (!rgb || !sheet.querySelector('.sheet-hero')) return;
    // to HSL, then a lightness that suits the theme and a saturation that stays tasteful
    const [r, g, b] = rgb.map((v) => v / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    const dlt = max - min, sat = dlt ? dlt / (1 - Math.abs(2 * l - 1)) : 0;
    const hue = !dlt ? 0 : max === r ? 60 * (((g - b) / dlt) % 6) : max === g ? 60 * ((b - r) / dlt + 2) : 60 * ((r - g) / dlt + 4);
    const light = document.documentElement.dataset.scheme === 'light';
    const h360 = Math.round((hue + 360) % 360);
    sheet.style.setProperty('--wash', `hsl(${h360} ${Math.round(Math.min(sat, light ? 0.45 : 0.6) * 100)}% ${light ? 82 : 30}%)`);
    // The same colour, lit, for the Play button's glow (a grey picture keeps the theme's own glow).
    if (sat > 0.12) sheet.style.setProperty('--wash-glow', `hsl(${h360} ${Math.round(Math.min(Math.max(sat, 0.5), 0.85) * 100)}% ${light ? 45 : 58}%)`);
  });
}
// The title as logo art when TMDB has some (the heading keeps the name as the picture's alt text).
// While we don't yet know whether a title has a logo, the written name stays invisible (its space kept), so the big
// name doesn't flash up and then turn into the logo; after 1.2 s without an answer the name shows after all.
const loadedLogos = new Set();
const pageLogos = new Map(); // 'type:id' → logo (or null: none), so a page seen before has its title from the first frame
function pageTitle(title, type, id) {
  const heading = h('h2', { id: 'sheet-title' }, title);
  if (!id || !['movie', 'tv'].includes(type) || !state.status.search) return heading;
  const key = `${type}:${id}`;
  const logoFor = (logo) => {
    const img = h('img', { class: `page-logo${logo.aspect > 3.2 ? ' is-wide' : ''}`, src: logo.url, alt: title, decoding: 'async' });
    // Light themes: a white logo would vanish on the page, so light logos are drawn dark there.
    if (document.documentElement.dataset.scheme === 'light') logoIsLight(logo.url).then((light) => img.classList.toggle('on-light', light));
    return img;
  };
  const known = pageLogos.get(key);
  if (known && loadedLogos.has(known.url)) { heading.replaceChildren(logoFor(known)); return heading; }
  if (pageLogos.has(key) && !known) return heading; // no logo: the name at once
  heading.classList.add('is-pending');
  const reveal = () => heading.classList.remove('is-pending');
  const giveUp = setTimeout(reveal, 1200);
  const done = () => { clearTimeout(giveUp); reveal(); };
  pageInfo(type, id).then((page) => {
    pageLogos.set(key, page?.logo || null);
    if (!page?.logo || !heading.isConnected) return done();
    const logo = logoFor(page.logo);
    if (loadedLogos.has(page.logo.url)) { heading.replaceChildren(logo); return done(); }
    logo.addEventListener('load', () => { loadedLogos.add(page.logo.url); if (heading.isConnected) heading.replaceChildren(logo); done(); }, { once: true });
    logo.addEventListener('error', () => { pageLogos.set(key, null); done(); }, { once: true });
  }).catch(done);
  return heading;
}
// Whether a logo is mostly light (white lettering): the average brightness of its visible pixels (logoTone: 0-1,
// null when it can't be read, e.g. an SVG logo).
// logoIsDark: dark lettering that vanishes on a dark picture, so it is drawn white. Coloured logos (Superbad's red
// letters with a black edge) read as dark by brightness alone but are readable: they keep their colours.
const logoTones = new Map();
const logoIsLight = (url) => logoTone(url).then((tone) => tone !== null && tone > 0.62);
function logoIsDark(url) { return logoLook(url).then((l) => l.tone !== null && l.tone < 0.3 && l.colour < 0.15, () => false); }
function logoTone(url) { return logoLook(url).then((l) => l.tone); }
function logoLook(url) {
  if (!logoTones.has(url)) logoTones.set(url, new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = 48; c.height = 24;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 48, 24);
        const d = g.getImageData(0, 0, 48, 24).data;
        let sum = 0, n = 0, coloured = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] <= 128) continue;
          sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; n++;
          const hi = Math.max(d[i], d[i + 1], d[i + 2]), lo = Math.min(d[i], d[i + 1], d[i + 2]);
          if (hi > 90 && hi - lo > 80) coloured++; // a clear colour, not black, grey or a dim tint
        }
        resolve(n > 0 ? { tone: sum / n, colour: coloured / n } : { tone: null, colour: 0 });
      } catch { resolve({ tone: null, colour: 0 }); }
    };
    img.onerror = () => resolve({ tone: null, colour: 0 });
    const small = new URL(String(url).replace(/\/t\/p\/(w\d+|original)\//, '/t/p/w185/')).pathname;
    if (!/\.png$/.test(small)) return resolve({ tone: null, colour: 0 }); // an SVG logo: leave it as it is
    img.src = `/api/art?path=${encodeURIComponent(small)}`;
  }));
  return logoTones.get(url);
}
const fmtRuntime = (min) => (min >= 60 ? T('{0} h {1} min', Math.floor(min / 60), min % 60) : T('{0} min', min));
// The synopsis. Cards from someone's profile or a list carry none: TMDB's (page extras) fills it in.
function pageOverview(t) {
  if (t.overview) return h('p', { class: 'overview' }, t.overview);
  if (t.id == null || !['movie', 'tv'].includes(t.type) || !state.status.search) return null;
  const p = h('p', { class: 'overview', hidden: true });
  pageInfo(t.type, t.id).then((page) => {
    if (!page?.overview || !p.isConnected) return;
    p.textContent = page.overview; p.hidden = false;
  }).catch(() => {});
  return p;
}
// One quiet line of facts: year · age rating · running time or seasons · genres · ★. TMDB's extras fill in when they arrive.
function pageFacts(base, type, id) {
  const list = h('ul', { class: 'facts' }, base.filter(Boolean).map((x) => (x instanceof Node ? x : h('li', {}, x))));
  if (!id || !['movie', 'tv'].includes(type) || !state.status.search) return list;
  pageInfo(type, id).then((page) => {
    if (!page || !list.isConnected) return;
    const before = list.querySelector('.fact-rating, .fact-owned');
    const extra = [
      page.certification && h('li', {}, h('span', { class: 'fact-cert', title: T('Age rating') }, page.certification)),
      type === 'movie' && page.runtime && h('li', {}, fmtRuntime(page.runtime)),
      type === 'tv' && page.seasons && h('li', {}, plural(page.seasons, 'season')),
      page.genres?.length && h('li', {}, page.genres.slice(0, 3).join(', ')),
    ].filter(Boolean);
    if (before) before.before(...extra); else list.append(...extra);
    // Cards from Continue watching, New episodes or someone's list carry no rating: TMDB's fills it in.
    if (!list.querySelector('.fact-rating') && page.rating) list.append(h('li', { class: 'fact-rating' }, `★ ${fmtRating(page.rating)}`));
    if (page.tagline && !list.parentNode.querySelector('.page-tagline')) list.before(h('p', { class: 'page-tagline' }, page.tagline));
  }).catch(() => {});
  return list;
}
// The cast with faces; each opens the person on TMDB.
function castRail(type, id) {
  if (!id || !['movie', 'tv'].includes(type) || !state.status.search) return null;
  const section = h('section', { class: 'page-section cast-section', hidden: true });
  pageInfo(type, id).then((page) => {
    const people = page?.cast || [];
    if (!people.length || !section.isConnected) return;
    // Same arrows as the other rows (hidden on touch screens and while every face fits).
    section.replaceChildren(carousel(T('Cast'), h('ul', { class: 'cast-rail', tabindex: '0', 'aria-label': T('Cast') }, people.map((p) => h('li', {},
        h('a', { class: 'cast-person', href: `https://www.themoviedb.org/person/${encodeURIComponent(p.id)}`, target: '_blank', rel: 'noopener noreferrer' },
          p.photo ? h('span', { class: 'cast-face' }, h('img', { src: p.photo, alt: '', loading: 'lazy', decoding: 'async' }))
            : h('span', { class: 'cast-face no-photo', 'aria-hidden': 'true' }, p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')),
          h('span', { class: 'cast-name' }, p.name),
          p.character && h('span', { class: 'cast-role' }, p.character))))), null, 'page-shelf'));
    section.hidden = false;
  }).catch(() => {});
  return section;
}
// More like this: TMDB's recommendations. A card opens that title right here; Back comes back.
function moreLike(type, id) {
  if (!id || !['movie', 'tv'].includes(type) || !state.status.search) return null;
  const section = h('section', { class: 'page-section more-like', hidden: true });
  pageInfo(type, id).then((page) => {
    const items = (page?.similar || []).slice(0, 18);
    if (items.length < 3 || !section.isConnected) return;
    section.replaceChildren(carousel(T('More like this'), h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': T('More like this') }, items.map(titleCard)), null, 'page-shelf'));
    section.hidden = false;
  }).catch(() => {});
  return section;
}
// "Cast: …" under a title's description. Sheets re-render while they're open, so names already fetched
// go straight in instead of blinking; nothing shows when TMDB has no cast.
const knownCasts = new Map();
function castLine(type, id) {
  if (!id || !['movie', 'tv'].includes(type)) return null;
  const key = `${type}/${id}`;
  const line = h('p', { class: 'cast-line' });
  const fill = (people) => {
    line.hidden = !people?.length;
    if (!people?.length) return;
    line.replaceChildren(h('span', { class: 'cast-label' }, T('Cast:')), ' ', ...people.flatMap((p, i) => [i ? ', ' : '',
      h('a', { href: `https://www.themoviedb.org/person/${encodeURIComponent(p.id)}`, target: '_blank', rel: 'noopener noreferrer' }, p.name)]));
  };
  fill(knownCasts.get(key));
  if (!knownCasts.has(key)) {
    cachedFor(`/api/title/${key}/cast`, 60 * 60 * 1000).then(({ people }) => {
      knownCasts.set(key, people);
      fill(people);
    }).catch(() => {});
  }
  return line;
}

// Requests worth repeating within a few minutes (re-rendering a sheet shouldn't search again).
const shortCache = new Map(); // url -> { at, promise }
function cachedFor(url, ms = 5 * 60 * 1000) {
  const hit = shortCache.get(url);
  if (hit && Date.now() - hit.at < ms) return hit.promise;
  const promise = api(url);
  promise.catch(() => shortCache.delete(url));
  shortCache.set(url, { at: Date.now(), promise });
  return promise;
}
const tvSeasons = (id) => cachedFor(`/api/tv/${id}/seasons`, 30 * 60 * 1000).then((d) => d.seasons);

// ---------- Download: you choose what, the server chooses how (smart-download.js) ----------
// One command for films, seasons and single episodes. Films: Download picks a release straight away.
// Shows: Download opens a small panel (season, quality, Download Season). Manual releases and an
// exact resolution live under Advanced options. Progress shows where the title is, never as a list.
const EXACT_OPTIONS = [['', T('Automatic')], ['2160p', T('4K only')], ['1440p', T('1440p only')], ['1080p', T('1080p only')], ['720p', T('720p only')]];
// No Quality setting (Oliver 2026-11-18): the viewer decides (2026-12-15: the best picture straight away, no quick
// 1080p first). "uhd" = more pixels than 1080p (1440p/4K monitors): 4K too. "hd" = a 1080p screen or a phone: 1080p at
// most, no 4K fetched that it couldn't show. Sent with every download, with the line speed (connection.js) and whether
// this browser plays HEVC (server.js downloadWant).
const screenPixels = () => {
  const d = devicePixelRatio || 1;
  return [Math.max(screen.width, screen.height) * d, Math.min(screen.width, screen.height) * d];
};
// Phones count as 1080p (Oliver 2026-11-18): at phone size 4K looks no sharper, and a 4K file plays on a phone through
// the live 1080p stream anyway (HDR tone-mapped, phone-stream.js), so fetching it would only cost disk and time.
const phoneSized = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 600;
// A connection too slow for 4K (connection.js, measured before playback) counts the same: 4K would only stall.
const sharpScreen = () => { const [long, short] = screenPixels(); return !phoneSized() && (long > 2400 || short > 1300) && !slowForUhd(); };
const screenClass = () => (sharpScreen() ? 'uhd' : 'hd');
const canGet = () => Boolean(state.status.torrents && canDownload());

// Commands by target, so a sheet that re-renders (or is reopened) shows the same state.
const downloadCommands = new Map(); // key -> { body, busy, job, error }
const commandKey = (b) => [b.type, b.tmdbId, b.season ?? '', (b.episodes || []).join(','), b.upgrade ? 'upgrade' : '', b.dub ? 'dub' : ''].join(':');
const commandViews = new Set();     // nodes with _update(), refreshed on command and transfer changes
function refreshCommandViews() {
  for (const node of commandViews) { if (!node.isConnected) commandViews.delete(node); else node._update(); }
}
const commandStep = (cmd) => (/^(Starting|Startar)/.test(cmd?.job?.step || '') ? T('Adding…') : T('Finding the best copy…'));

async function runDownloadCommand(body) {
  const key = commandKey(body);
  if (downloadCommands.get(key)?.busy) return downloadCommands.get(key);
  const cmd = { body, busy: true, job: null, error: null };
  downloadCommands.set(key, cmd);
  refreshCommandViews();
  try {
    // A real measurement only (speedWithin's slow guess would leave a soft copy on the server for good); none: the
    // server goes by this person's recent sittings.
    const mbps = await Promise.race([measureSpeed(), new Promise((r) => setTimeout(() => r(null), 3000))]).catch(() => null);
    const { id } = await api('/api/downloads/smart', jsonPost({ ...body, screen: screenClass(), hevc: playsHevc(), ...(mbps > 0 ? { mbps } : {}) }));
    for (let i = 0; i < 500; i++) { // a few minutes at most; the job keeps going on the server regardless
      cmd.job = await api(`/api/downloads/smart/${id}`);
      refreshCommandViews();
      if (cmd.job.state !== 'running') break;
      await new Promise((r) => setTimeout(r, i < 8 ? 800 : 1500));
    }
  } catch (err) { cmd.error = err.message; }
  cmd.busy = false;
  if (cmd.job?.outcome === 'have') await loadLibrary();
  await loadDownloads();
  patchUnifiedLibrary();
  refreshCommandViews();
  if (['started', 'partial'].includes(cmd.job?.outcome) && body.asServer && cmd.job.type !== 'tv') toast(T('The server is downloading {0}.', cmd.job.title));
  else if (['started', 'partial'].includes(cmd.job?.outcome)) toast(body.upgrade && body.type === 'movie' ? `${cmd.job.title}: ${cmd.job.message}`
    : body.upgrade ? T('{0}: upgrading season {1}', cmd.job.title, cmd.job.season) : cmd.job.type === 'tv' ? `${cmd.job.title}: ${cmd.job.message}` : T('{0} is on its way. It’ll be ready to watch soon.', cmd.job.title));
  return cmd;
}
// A command's result in plain words, or null while there's nothing to say.
function commandResult(cmd) {
  if (!cmd || cmd.busy) return null;
  if (cmd.error) return { text: cmd.error, retry: true };
  const j = cmd.job;
  if (!j) return null;
  if (j.state === 'failed') return { text: j.message || j.error, retry: true };
  if (j.outcome === 'none') return { text: j.message, retry: true, episodes: j.unavailable?.map((u) => u.episode) };
  if (j.outcome === 'partial') return { text: j.message, retry: true, episodes: j.unavailable.map((u) => u.episode), partial: true };
  if (j.outcome === 'have' || j.outcome === 'queued') return { text: j.message };
  return null;
}

// Adds videos someone else already has here to your library (no copy is made) and refreshes the views.
const ADD_BATCH = 400; // /api/library/add takes at most 500 ids a request; a long show can have more episodes
async function addIds(files) {
  for (let i = 0; i < files.length; i += ADD_BATCH) {
    await api('/api/library/add', jsonPost({ ids: files.slice(i, i + ADD_BATCH).map((f) => f.id) }));
  }
}
async function addFromServer(files) {
  try { await addIds(files); } finally {
    await libraryRequest; // a read that started before the add wouldn't show it
    await loadLibrary();
  }
  const eps = episodeCount(files.filter((f) => f.episode != null));
  toast(eps > 1 ? T('Added {0} to your library', plural(eps, 'episode')) : T('Added to your library'));
  patchUnifiedLibrary();
  refreshCommandViews();
}
// Someone else's copies of episodes you don't have yet (one per episode).
function serverOnlyEpisodes(s, season = null) {
  const mine = new Set(s.ready.map((f) => `${f.season}:${f.episode}`));
  const out = new Map();
  for (const f of s.onServer) {
    const k = `${f.season}:${f.episode}`;
    if (f.episode == null || (season != null && f.season !== season) || mine.has(k) || out.has(k)) continue;
    out.set(k, f);
  }
  return [...out.values()];
}

// A title's files and transfers: the person's library (it stays, behind Play) and their downloads.
function titleState(t) {
  const match = sameTitle(t);
  const files = matchesFor(t), onServer = serverMatchesFor(t);
  const transfers = state.downloads.filter((d) => d.mine !== false && match({ ...d, title: d.canonicalTitle || d.title, show: d.showId || d.show }));
  const active = transfers.filter((d) => !d.done || d.converting || transferAttention(d));
  return { files, onServer, ready: files.filter((f) => f.kind === 'lib' || f.ready), transfers, active };
}

// State, percentage and a slim bar for one title's downloads, with Pause/Resume, Retry and Details.
// lead(): Play now is the page's gold button (nothing else to play yet); otherwise it's a quiet chip.
function transferSummary(getTransfers, name, { lead = () => true } = {}) {
  const stateEl = h('span', { class: 'transfer-state' }), pct = h('span', { class: 'transfer-percent' });
  const track = h('div', { class: 'transfer-track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': T('{0} download progress', name) }, h('i'));
  const pause = h('button', { type: 'button', class: 'chip transfer-ctl' });
  const retry = h('button', { type: 'button', class: 'chip transfer-ctl' }, T('Retry'));
  const details = h('button', { type: 'button', class: 'link-btn transfer-details' }, T('Details'));
  const list = () => getTransfers().filter((d) => !d.done || d.converting || transferAttention(d));
  const playable = () => { const active = list(); return active.length === 1 && playNowFile(active[0]) ? active[0] : null; };
  const play = h('button', { type: 'button', class: 'play-btn transfer-play', onclick: () => {
    const d = playable();
    if (d) openPlayer(playNowItem(d, playNowFile(d)));
  } }, icon('play'), T('Play now'));
  const el = h('div', { class: 'transfer-summary' }, h('div', { class: 'transfer-line' }, stateEl, pct), track, h('div', { class: 'transfer-controls' }, play, pause, retry, details));
  pause.addEventListener('click', () => {
    const mine = list().filter((d) => d.canManage !== false && !transferAttention(d));
    const resume = mine.length && mine.every((d) => isPaused(d));
    for (const d of mine.filter((x) => resume ? isPaused(x) : !isPaused(x))) runTransferAction(d, resume ? 'resume' : 'pause');
  });
  retry.addEventListener('click', () => { for (const d of list().filter(transferAttention)) runTransferAction(d, 'retry'); });
  details.addEventListener('click', (e) => openTransferDetails({ key: `title:${name}`, name, transfers: getTransfers() }, e.currentTarget));
  el._update = () => {
    const active = list();
    el.hidden = !active.length;
    if (!active.length) return;
    const attention = active.some(transferAttention);
    const known = active.every((d) => Number.isFinite(d.size) && d.size > 0 && Number.isFinite(d.progress));
    const progress = known ? active.reduce((n, d) => n + d.size * Math.max(0, Math.min(1, d.progress)), 0) / active.reduce((n, d) => n + d.size, 0) : null;
    const label = attention ? T('Needs attention') : active.length === 1 ? transferState(active[0])
      : active.every((d) => isPaused(d)) ? T('Paused') : T('Downloading · {0}', plural(active.length, 'download'));
    const soon = active.length === 1 && !attention ? playNowSoon(active[0]) : '';
    stateEl.textContent = soon ? `${label} · ${soon}` : label;
    pct.replaceChildren(...(progress == null ? [] : [String(Math.floor(progress * 100)), h('small', {}, '%')]));
    track.firstChild.style.width = progress == null ? '0%' : `${progress * 100}%`;
    if (progress == null) track.removeAttribute('aria-valuenow'); else track.setAttribute('aria-valuenow', String(Math.floor(progress * 100)));
    track.setAttribute('aria-valuetext', `${label}${progress == null ? '' : `, ${Math.floor(progress * 100)} percent`}`);
    el.classList.toggle('is-error', attention);
    el.classList.toggle('is-paused', !attention && active.every((d) => isPaused(d)));
    const mine = active.filter((d) => d.canManage !== false && !transferAttention(d));
    const resume = mine.length > 0 && mine.every((d) => isPaused(d));
    pause.hidden = !mine.length;
    pause.textContent = resume ? T('Resume') : T('Pause');
    pause.setAttribute('aria-label', `${resume ? T('Resume') : T('Pause')} ${name}`);
    retry.hidden = !attention;
    play.hidden = !playable();
    const lit = Boolean(lead());
    play.classList.toggle('play-btn', lit); play.classList.toggle('chip', !lit);
  };
  commandViews.add(el);
  el._update();
  return el;
}

// "Advanced options": an exact resolution for this command, and the release list for choosing one.
const advancedOpen = new Map(); // title key -> open
function advancedOptions(key, { exact, onExact, browse }) {
  const exactSel = h('select', { class: 'sub-select', id: `adv-exact-${key}` }, EXACT_OPTIONS.map(([v, text]) => h('option', { value: v }, text)));
  exactSel.value = exact;
  exactSel.addEventListener('change', () => onExact(exactSel.value));
  const browser = h('div', { class: 'adv-browser' });
  const browseBtn = h('button', { type: 'button', class: 'chip stroke-icon' }, icon('search'), T('Choose a release yourself'));
  browseBtn.addEventListener('click', () => {
    browseBtn.hidden = true;
    const b = torrentBrowser(browse());
    browser.replaceChildren(b.el);
    b.start();
  });
  const box = h('details', { class: 'advanced' },
    h('summary', {}, T('Advanced options')),
    h('div', { class: 'adv-body' },
      h('div', { class: 'adv-field' }, h('label', { for: `adv-exact-${key}` }, T('Exact quality')), exactSel,
        h('p', { class: 'adv-hint' }, T('Only this resolution is looked for. If there’s none, nothing else is picked instead.'))),
      browseBtn, browser));
  box.open = Boolean(advancedOpen.get(key));
  box.addEventListener('toggle', () => advancedOpen.set(key, box.open));
  return box;
}

// Films: Play when it's here (or on the server), else one Download press. Then state and progress.
// The title page puts root.play and root.get in its button bar; one gold button at a time: Play when there's
// something to play (not while it's being prepared), else Add, else Play now in the download card.
// stateOf: where the page reads the film's files and downloads (titleState, or the Library entry for a video
// without a TMDB id).
// A copy with an English dub: a dual-audio release, or one the dub was added to (src/dub-graft.js).
const isDubbedCopy = (f) => Boolean(f.hasDub || f.versionDubbed || f.dubGrafted || f.versions?.some((v) => v.hasDub || v.versionDubbed || v.dubGrafted));
const filmExact = new Map(); // tmdb id -> exact resolution for this session
function filmActions(t, { stateOf = () => titleState(t) } = {}) {
  const body = () => ({ type: 'movie', tmdbId: t.id, ...(filmExact.get(t.id) ? { quality: filmExact.get(t.id) } : {}) });
  const play = h('button', { type: 'button', class: 'play-btn action-btn', 'data-act': 'play' });
  const get = h('button', { type: 'button', class: 'play-btn action-btn stroke-icon', 'data-act': 'download' }, icon('plus'), h('span', {}, T('Add to library')));
  const status = h('p', { class: 'action-status', role: 'status' });
  const retry = h('button', { type: 'button', class: 'chip action-retry' }, T('Try again'));
  // Transfers are the owner's to see (play first): members only ever meet Play.
  const tools = Boolean(state.status.admin);
  const progress = tools ? transferSummary(() => stateOf().transfers, t.title, { lead: () => false }) : null;
  const root = h('div', { class: 'title-film' }, progress, h('div', { class: 'action-result' }, status, retry));
  root.play = play; root.get = get; root.buttons = [play]; root.body = body;
  const advanced = canGet() && t.id ? advancedOptions(`movie-${t.id}`, {
    exact: filmExact.get(t.id) || '', onExact: (v) => filmExact.set(t.id, v),
    browse: () => ({ query: [t.title, t.year].filter(Boolean).join(' '), type: 'movie', movieId: t.id, canonicalTitle: t.title, strict: true }),
  }) : null;
  if (advanced) root.append(advanced);
  // Advanced options wait behind the page's ⋯ until asked for (or opened before).
  let showAdvanced = false;
  root.revealAdvanced = () => { if (!advanced) return; showAdvanced = true; advanced.open = true; advancedOpen.set(`movie-${t.id}`, true); root._update(); advanced.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
  // Not out to stream or buy yet: no Add (only cinema recordings exist); Save is the page's button then.
  // The card's date guesses first; the page's release info (digital/disc dates) settles it.
  const day = String(t.date || t.releaseDate || '').slice(0, 10) || null;
  let soon = titleView.release.get(t.id) ?? cardUnreleased(t) ? { kind: 'cinema', date: day, cinema: day, expect: null, out: false } : null;
  if (t.id && state.status.search) pageInfo('movie', t.id).then((page) => {
    if (!page || !('release' in page)) return;
    soon = page.release && !page.release.out ? page.release : null;
    const was = titleView.release.get(t.id);
    titleView.release.set(t.id, Boolean(soon));
    root._update();
    if (was !== Boolean(soon)) updateOpenTitle(); // the page's gold button may change (Save instead of Add)
  }).catch(() => {});
  // Play, whatever it takes: yours plays, someone else's copy plays at once, anything else gets ready in the player.
  let playing = false;
  play.addEventListener('click', async (e) => {
    if (play.getAttribute('aria-disabled') === 'true' || playing) return;
    const s = stateOf();
    const mine = s.ready.find((f) => !f.converting);
    if (mine) return openPlayer(mine);
    playing = true; play.setAttribute('aria-disabled', 'true');
    try {
      const theirs = s.onServer[0];
      if (theirs) await addAndPlay(theirs);
      else await playTitle({ t }, e.currentTarget, { body: canGet() && t.id ? body() : null });
    } catch (err) { status.textContent = err.message; } finally { playing = false; root._update(); }
  });
  let adding = false;
  // The owner's Download without playing is the server's download (asServer: nobody's library, "Started by the server").
  const start = () => { if (get.getAttribute('aria-disabled') !== 'true') runDownloadCommand({ ...body(), ...(ownerDownloads() ? { asServer: true } : {}) }); };
  root.download = () => get.click(); // the owner's ⋯ Download without playing
  get.addEventListener('click', async () => {
    if (get.getAttribute('aria-disabled') === 'true') return;
    const s = stateOf();
    const theirs = s.onServer[0];
    if (s.ready.length || !theirs) return start();
    // Someone else already has it here: add their copy instead of downloading another.
    adding = true; status.textContent = ''; root._update();
    try { await addFromServer([theirs]); } catch (err) { status.textContent = err.message; } finally { adding = false; root._update(); }
  });
  retry.addEventListener('click', start);
  root._update = () => {
    const s = stateOf(), cmd = downloadCommands.get(commandKey(body()));
    const file = s.ready.find((f) => !f.converting) || s.ready[0];
    const converting = Boolean(file && !s.ready.some((f) => !f.converting));
    // Play shows whenever it can do something: play it, play their copy, open the one coming, or fetch it.
    const playable = Boolean(file || s.onServer.length || s.active.length || (canGet() && t.id && !soon));
    play.hidden = !playable;
    if (playable) {
      const saved = file && savedProgress(file);
      play.replaceChildren(icon('play'), h('span', {}, converting ? T('Preparing playback…')
        : file && partlyWatched(saved) ? T('Resume at {0}', fmtTime(saved.time)) : T('Play')));
      play.setAttribute('aria-disabled', String(Boolean(converting || playing)));
    }
    // "Add to library" either way: someone else's copy here is added at once, otherwise Lilin fetches one.
    // Shown only when there's nothing to play and nothing on its way; while it runs it says what it's doing.
    const addable = !file && s.onServer.length > 0;
    get.hidden = true; // the owner reaches it from ⋯ (Download without playing); Play does the rest
    get.lastChild.textContent = adding ? T('Adding…') : cmd?.busy ? commandStep(cmd) : T('Add to library');
    const waiting = Boolean(soon && !addable && !playable && !s.active.length && !cmd?.busy && !adding && t.id);
    // The one gold button: Play (not while it's being prepared).
    const lit = !play.hidden && !converting;
    play.classList.toggle('play-btn', lit); play.classList.toggle('chip', !lit);
    if (advanced) advanced.hidden = waiting || !(showAdvanced || advanced.open);
    get.setAttribute('aria-disabled', String(Boolean(cmd?.busy || adding || waiting)));
    root.setAttribute('aria-busy', String(Boolean(cmd?.busy)));
    const result = !playable && commandResult(cmd);
    const line = waiting ? comingSoonText(soon) : result?.text || '';
    if (!addable && status.textContent !== line) status.textContent = line;
    status.classList.toggle('is-error', Boolean(result?.retry));
    retry.hidden = !result?.retry || s.active.length > 0;
    progress?._update();
  };
  commandViews.add(root);
  root._update();
  return root;
}

// Upgrade quality: the season is here but looks soft. A clearly better pack replaces it episode by episode.
// It sits where someone unhappy with the picture looks: on the season's page and in the player's Quality menu.
// Both run the same command, so each shows what the other started.
function upgradeState(t, season) {
  const { ready, active } = titleState(t);
  const have = ready.filter((f) => f.season === season && f.episode != null);
  const got = new Set(have.map((f) => f.episode));
  const downloading = active.some((d) => (d.season === season && !d.episodes?.length)
    || (d.episodes || []).some((ep) => ep.season === season && !ep.available && !got.has(ep.episode)));
  const body = { type: 'tv', tmdbId: t.id, season, upgrade: true };
  const cmd = downloadCommands.get(commandKey(body));
  const job = cmd && !cmd.busy ? cmd.job : null;
  return {
    // Not on dubbed copies: the search doesn't look for dual audio, so it could swap a dub for a subtitled pack.
    offered: Boolean(t.id && canGet() && have.length && !have.some(isDubbedCopy) && (!downloading || cmd)),
    disabled: Boolean(cmd?.busy || downloading), busy: Boolean(cmd?.busy), used: Boolean(cmd),
    started: ['started', 'queued'].includes(job?.outcome),
    text: cmd?.error || job?.message || '', failed: Boolean(cmd?.error || job?.state === 'failed'),
    run: () => runDownloadCommand(body),
  };
}
const upgradeLabel = (u) => (u.busy ? T('Looking for better quality…') : u.film ? T('Get a sharper copy') : T('Upgrade quality'));

// A film here only below 4K, played on a screen sharper than 1080p (someone on a 1080p screen fetched it): its best
// picture can follow as another version (server.js filmQualityHere, smart-download.js lift). Playback moves to it once
// it's downloaded (upgradeVersion).
function filmUpgrade(session) {
  const body = { type: 'movie', tmdbId: session.tmdbId, upgrade: true };
  const cmd = downloadCommands.get(commandKey(body));
  const job = cmd && !cmd.busy ? cmd.job : null;
  const key = session.versionKey || `film:${session.tmdbId}`;
  const item = state.library.find((x) => x.versionKey === key);
  const rank = (v) => (v.sourceHeight >= 2000 ? 4 : UPGRADE_RANK[v.versionQuality] ?? 2);
  const best = Math.max(rank(session), ...(item?.versions || []).map(rank));
  // A 1080p screen too, when every copy here is thin (a YTS-sized 1080p): a much bigger 1080p follows (server.js thinFilm).
  const secs = Number(video.duration) || 0;
  const thin = !sharpScreen() && !phoneSized() && best <= 2 && secs > 600
    && (item?.versions || (item ? [item] : [])).every((v) => v.size > 0 && rank(v) <= 2 && v.size * 8 / secs < 5e6);
  if (!cmd && (!canGet() || !(sharpScreen() || thin) || best >= 4 || session.versionDubbed)) return null;
  return {
    film: true, thin: !sharpScreen(), offered: true, disabled: Boolean(cmd?.busy), busy: Boolean(cmd?.busy), used: Boolean(cmd),
    started: ['started', 'queued'].includes(job?.outcome),
    text: cmd?.error || job?.message || '', failed: Boolean(cmd?.error || job?.state === 'failed'),
    run: () => runDownloadCommand(body),
  };
}

// ---------- casting: device picker ----------
const jsonPost = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const viewAsUi = createViewAs({ h, icon: (name) => icon(name), api, jsonPost: (body) => jsonPost(body), toast: (t) => toast(t), me: () => state.me }); // view as
// title doctor: its sheet is the picker (like Download details); updateSheet swaps what it shows while it's still open
let doctorOpen = false;
const titleDoctor = createTitleDoctor({ h, icon: (name) => icon(name), api, jsonPost: (body) => jsonPost(body), toast: (t) => toast(t), fmtBytes, ago: (ms) => ago(ms),
  isOwner: () => Boolean(state.me?.isOwner) && !viewAsUi.viewing(),
  openSheet: (nodes, opener) => {
    $('#picker-body').replaceChildren(h('div', { class: 'title-doctor' }, nodes));
    doctorOpen = true;
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { doctorOpen = false; opener?.focus({ preventScroll: true }); }));
  },
  updateSheet: (nodes) => { if (doctorOpen) $('#picker-body').replaceChildren(h('div', { class: 'title-doctor' }, nodes)); },
  closeSheet: () => { if (doctorOpen) closeTopOverlay(); },
  openDelete: (f, opener) => openDelete(f, opener), upgrade: (body) => runDownloadCommand(body), transferState,
  openTransfers: (c, opener) => openTransferDetails(c.entryNow() || { key: `title:${c.t.title}`, name: c.t.title, transfers: c.stateOf().transfers }, opener) });
const notices = createNotices({ h, api, jsonPost, toast: (t) => toast(t), ago: (ms) => ago(ms), rerender: () => { if (settingsOpen()) renderSettingsWhenStill(); } });
const people = createPeople({ h, api, toast, me: () => state.me, openProfile: (p, opener) => profiles.open(p, opener) }); // faces and profile pictures (people.js); a face with an id opens its profile
const social = createSocial({ h, api, jsonPost, toast, icon, people }); // likes, Popular, watch parties, Wrapped (social.js)
// friends: You → Friends (friends.js); requests are also For you cards and light the You tab's dot
const friendsUI = createFriends({ h, api, jsonPost, toast, icon, people, me: () => state.me, openProfile: (p, opener) => profiles.open(p, opener), invite: friendsInvite,
  addFriend: (opener) => invite.open({ kind: 'friend' }, opener),
  rerender: () => { updateYouDot(); if (settingsOpen()) renderSettingsWhenStill(); invite.refresh('friend'); } });
// One Invite sheet (invite.js): Lilin and Friend open in the picker; Room, Pick and Moment draw where they're used.
// House hub extras (house-hub.js): On now, Since you looked, quick actions, tools in the owner's own order.
const houseHub = createHouseHub({ h, api, toast: (t) => toast(t), people: { face: (...a) => people.face(...a) }, icon: (n) => icon(n), me: () => state.me,
  saveMe: async (patch) => { state.me = (await api('/api/me', jsonPost(patch))).me; },
  rerender: () => { if (state.view === 'house' && !state.sub) renderHouse(); },
  openPerson: (user) => { state.activityPerson = user; setView('house/activity'); },
  go: (route) => setView(route),
  invite: (el) => invite.open({ kind: 'lilin', onChange: (data) => { state.access = data; } }, el),
  compose: async (to) => {
    notices.compose(to);
    await setView('house/rules');
    requestAnimationFrame(() => { const p = $('#house-body .notice-panel'); p?.scrollIntoView({ block: 'center', behavior: 'smooth' }); p?.querySelector('textarea, input')?.focus({ preventScroll: true }); });
  },
  ago: (ms) => ago(ms), span: (ms) => fmtFor(ms) });
const invite = createInvite({ h, api, jsonPost, toast, icon, people, me: () => state.me, admin: () => Boolean(state.status?.admin), copyWithToast, friendsUI,
  sheet: { open: (nodes, opener, onClosed) => {
    $('#picker-body').replaceChildren(...nodes);
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { onClosed?.(); opener?.isConnected && opener.focus({ preventScroll: true }); }));
  } } });
// together: watch-along pacts with a friend (together.js; src/pacts.js on the server). The show page's strip and ⋯
// item, the gate before Play, Discover's Watching with friends row and its cards under Waiting for you.
const pactsUI = createTogether({ h, icon, api, jsonPost, toast: (t) => toast(t), people, me: () => state.me,
  friends: () => friendsUI.friendList(), loadFriends: () => friendsUI.load(),
  sheet: { open: (nodes, opener) => {
    $('#picker-body').replaceChildren(...nodes);
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.isConnected && opener.focus({ preventScroll: true })));
  }, close: () => closeTopOverlay() },
  addFriend: async (opener) => { await dismissTopOverlay().catch(() => {}); invite.open({ kind: 'friend' }, opener); },
  openDetails: (t, opener) => openDetails(t, opener), titleCard: (t) => titleCard(t), carousel: (...args) => carousel(...args),
  joinRoom: (token) => offerWatchRoom(token), watchTogether: (file, friendIds, key) => pactRoom(file, friendIds, key),
  gateHost: () => ($('#player').hidden ? document.body : $('#player')), // the player may be full screen: the question goes inside it
  changed: () => { updateYouDot(); if (state.view === 'you') renderForYou(); } });
// A library episode as pacts know it ({ tmdbId, season, episode }); null for films, clips and shows TMDB doesn't know.
function pactTarget(f) {
  const key = f && f.season != null && f.episode != null && (!f.kind || f.kind === 'lib') ? titleKeyOf({ show: f.show }) : null;
  return key ? { tmdbId: Number(key.slice(3)), season: f.season, episode: f.episode } : null;
}
// A show page's next episode when it's in this person's library: what the strip's Watch together starts.
function pactNext(t, up) {
  const x = showNextTarget(t, up);
  const f = x && (x.f || targetFile(x));
  return f ? { file: libraryFile(f), season: x.season, episode: x.episode } : null;
}
// "Watch together": play it, host a Watch Together room on it and ask the friend in (the room's own invite).
async function pactRoom(f, friendIds, key) {
  if (!$('#player').hidden && current) await loadPlayerMedia(f); else await openPlayer(f, { pactOk: true });
  await pactHost(friendIds, key);
}
async function pactHost(friendIds, key) {
  if (!current || party) return;
  await hostWatchRoom();
  if (party?.state.token) pactsUI.invite(party.state.token, watchClient, friendIds, key);
}
// friends: unanswered friend requests pop up (friends.js askSheet) when Lilin opens and when one arrives
// while it's open. It waits while a video plays or another sheet is open (What's new goes first), and
// stays away from the You tab, where the requests are already on screen.
const friendAsks = { open: false, retry: null };
function maybeAskFriends() {
  clearTimeout(friendAsks.retry);
  if (friendAsks.open || state.view === 'you' || !friendsUI.waitingAsks().length) return;
  if (overlayStack.length || !$('#player').hidden || document.hidden) { friendAsks.retry = setTimeout(maybeAskFriends, 4000); return; }
  const opener = document.activeElement;
  const sheet = friendsUI.askSheet({ close: () => closeTopOverlay() });
  friendAsks.open = true;
  $('#picker-body').replaceChildren(sheet.node);
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => {
    friendAsks.open = false;
    friendsUI.askLater(sheet.unanswered());
    opener?.focus?.({ preventScroll: true });
  }));
}
// comingsoon: Discover's Coming soon row and page (coming-soon.js), with one-tap Save / Follow from watchlist.js
const comingSoon = createComingSoonView({ h, icon, toast, savedToast: (text) => watchlistToast(text), listToast, watchItem, setWatch, autoDownload: () => watch.autoDownload, openDetails, ownershipBadge, peek,
  carousel, segmented, skeletonGrid, cachedApi, notice, rerender: () => renderDiscover(),
  openList: (list) => { leaveDiscoverHome(); disc.list = list; window.scrollTo({ top: 0 }); renderDiscover(); }, back: () => { disc.list = null; renderDiscover(); } });
// reviews: stars + written reviews (reviews.js); its sheets open in the picker
const reviews = createReviews({ h, api, jsonPost, toast, people, me: () => state.me, openProfile: (p, opener) => profiles.open(p, opener), sheet: {
  open: (nodes, opener, onClosed) => {
    $('#picker-body').replaceChildren(...nodes.filter(Boolean));
    if ($('#picker').hidden || !$('#picker').classList.contains('open')) {
      pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { onClosed?.(); opener?.focus({ preventScroll: true }); }));
    }
  },
  draw: (nodes) => $('#picker-body').replaceChildren(...nodes.filter(Boolean)),
  close: () => closeTopOverlay(),
} });
rateHooks.extra = (key, title, hooks) => [reviews.rateButton(key, title, hooks), listsUI.listButton(key, title)]; // reviews + lists
// profiles: everyone's own page (profiles.js). Its editor opens in the picker; over a profile that sits above a
// title page (nested), the picker is lifted above it too (.over-pf).
const profilePicker = {
    open: (nodes, opener, onClosed, over) => {
      $('#picker-body').replaceChildren(...nodes.filter(Boolean));
      for (const el of [$('#picker'), $('#picker-backdrop')]) el.classList.toggle('over-pf', Boolean(over));
      pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => {
        onClosed?.();
        setTimeout(() => { for (const el of [$('#picker'), $('#picker-backdrop')]) el.classList.remove('over-pf'); }, 320);
        opener?.isConnected && opener.focus({ preventScroll: true });
      }));
    },
    close: () => closeTopOverlay(),
};
// medialog (medialog.js): the player's Medialog button, the rating popup when Lilin completes something there, and
// Connect / Disconnect in the profile editor. Connecting or disconnecting reloads `me` (it says whether it's linked).
const medialogUI = createMedialog({ h, api, jsonPost, toast, me: () => state.me,
  onLinked: async () => { try { state.me = (await api('/api/me')).me; } catch { /* next load */ } syncMedialogBtn(); } });
// finish (finish-card.js): the card for a show you just finished (after the player closes, and after Medialog's rating
// popup when one is up) and the Finished section on profiles.
const finishCard = createFinishCard({ h, api, jsonPost, icon, people, me: () => state.me, playerEl: $('#player'),
  overlay: { push: pushOverlay, close: closeTopOverlay, dismiss: dismissTopOverlay },
  openTitle: (t) => openDetails(t, null), openProfile: (p) => profiles.open(p, null),
  washColour: (url) => washColour(url), logoIsDark: (url) => logoIsDark(url), logoIsLight: (url) => logoIsLight(url),
  medialogOpen: () => medialogUI.isOpen(), busy: () => overlayStack.length > 0 });
const profiles = createProfiles({ h, api, jsonPost, toast, icon, people, me: () => state.me, copyText, medialog: medialogUI, finish: () => finishCard,
  openTitle: openTitleFromProfile,
  openComic: (id) => mangaUI.openSeries(id), // Liked: a comic opens its series sheet over the profile
  overlay: { push: pushOverlay, close: closeTopOverlay },
  picker: profilePicker,
  friendsChanged: () => { friendsUI.invalidate(); if (settingsOpen()) renderSettingsWhenStill(); },
  // your name and picture live on your profile (Settings no longer edits them)
  changePicture: ({ opener, over, done }) => editPicture({ person: state.me, opener, over, done }),
  removePicture: () => removePicture({ person: state.me }),
  saveName: async (name) => { state.me = (await api('/api/me', jsonPost({ name }))).me; renderMeButton(); },
  lists: () => listsUI, toneOf: toneFor, // lists section + ticket stubs
  mineChanged: () => { if (settingsOpen()) renderSettingsWhenStill(); } }); // You's card and lines show the saved profile
// lists (lists.js): the List pill beside the thumbs, list pages (/#list/<id>) and the Lists section on profiles.
const listsUI = createLists({ h, api, jsonPost, toast, icon, people, me: () => state.me, copyText, openTitle: openTitleFromProfile,
  overlay: { push: pushOverlay, close: closeTopOverlay }, picker: profilePicker, openProfile: (p, opener) => profiles.open(p, opener),
  titleSearch: (o) => profiles.titleSearch(o), changed: () => profiles.forgetMine?.() });
// A poster on a profile. Profiles opened over a title page close first, and the title opens in that page (Back
// returns to the title it was on).
async function openTitleFromProfile(card, opener, nested) {
  if (!nested) { openDetails(card, opener); return; }
  try {
    for (let n = document.querySelectorAll('.pf.pf-nested.open').length; n > 0; n--) await dismissTopOverlay();
    if ($('#picker').classList.contains('open')) await dismissTopOverlay();
  } catch { return; }
  openDetails(card, $('#sheet').classList.contains('open') ? $('#sheet-body') : null);
}
// Your face on the You tab, and on wide screens at the far right of the header (both open You). The home network's
// shared account has no face of its own: it keeps the person glyph.
function renderMeButton() {
  const m = state.me;
  const glyph = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="4"/><path d="M4 20.5c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>';
  const tabFace = $('.tab[data-view="you"] .tab-face');
  if (m?.email) tabFace.replaceChildren(people.face(m, { size: 24 })); else tabFace.innerHTML = glyph;
  const btn = $('#me-btn');
  const dot = btn.querySelector('.tab-dot');
  if (m?.email) btn.replaceChildren(people.face(m, { size: 32 }), dot); else { btn.innerHTML = glyph; btn.append(dot); }
  btn.title = T('You');
}
// details: crew, music, facts and links, folded away at the bottom of title pages (details.js)
const titleDetails = createTitleDetails({ h, api, me: () => state.me, searchOn: () => Boolean(state.status.search), fmtRuntime });
// ratings: every episode's TMDB score as a grid, folded away just above More details (episode-ratings.js)
const episodeRatings = createEpisodeRatings({ h, cachedFor, me: () => state.me, searchOn: () => Boolean(state.status.search), seasons: tvSeasons });
// theme: a show's theme song, softly, while its page is open (theme-music.js)
const themeMusic = createThemeMusic({ h, icon, page: () => titleView.showId,
  quiet: () => Boolean(party) || state.sessions.length > 0 || ['in-player', 'trailer-live'].some((c) => document.body.classList.contains(c)),
  watch: [[$('#sheet'), { attributes: true, attributeFilter: ['class', 'hidden'] }], [$('#sheet-body'), { childList: true }], [document.body, { attributes: true, attributeFilter: ['class'] }]] });
const documentaries = createDocumentaries({ h, leaveHome: () => leaveDiscoverHome(), api, jsonPost, toast, icon, notice, carousel, titleCard, heroSlide, billboard: (items, o) => docsBillboard(items, o), segmented, pagedGrid, skeletonGrid, cachedApi, pageHero,
  rerender: () => renderDiscover(),
  canAdd: () => Boolean(state.status.library && state.me?.canDownload !== false), // no qBittorrent needed
  sheet: () => $('#sheet'), sheetBody: () => $('#sheet-body'),
  openSheet: (onClosed) => pushOverlay(showSheet($('#sheet'), $('#sheet-backdrop'), onClosed)),
  refreshLibrary: () => Promise.all([loadLibrary(), loadDownloads()]).catch(() => {}),
  fileById: (id) => localFiles().find((f) => f.id === id) || null,
  play: (f) => openPlayer(libraryFile(f)),
  waitAndPlay, // play first: Play on one that isn't here yet waits in the player (Getting it ready)
}); // Discover -> Documentaries and SVT Play titles (documentaries.js)
// vibes: Discover -> Moods (vibes.js)
const vibesUi = createVibes({ h, leaveHome: () => leaveDiscoverHome(), cachedApi, carousel, titleCard, segmented, notice, skeletonGrid, rerender: () => renderDiscover(), owned: (t) => isInstant(t), // what plays at once comes first
  // A genre mood's tile opens that genre's page, sorted the mood's way.
  openGenre: (m) => {
    const genre = genreForMood(m, disc.genres || []);
    if (!genre) return;
    leaveDiscoverHome();
    Object.assign(disc, { genre, sort: m.sort || 'popular', list: null });
    window.scrollTo({ top: 0 });
    renderDiscover();
  },
  // Anime / Asian drama Moods: a category tile opens its See all page.
  openList: (list) => { leaveDiscoverHome(); disc.list = list; window.scrollTo({ top: 0 }); renderDiscover(); } });
// Discover → Anime (anime-home.js): the Genres block and the ranked Top rated list
// Upcoming next season: Coming soon's poster card, its premiere date on the art (titles already out keep the plain card).
const upcomingCard = (t) => (/^\d{4}-\d{2}-\d{2}$/.test(t.date || '') && t.date > isoToday() ? comingSoon.card({ ...t, soon: { date: t.date, kind: 'premiere' } }) : titleCard(t));
const seeAllFor = (r) => h('button', { class: 'see-all', onclick: () => { leaveDiscoverHome(); disc.list = { key: r.key, title: r.title }; window.scrollTo({ top: 0 }); renderDiscover(); } }, T('See all'));
const animeHome = createAnimeHome({ h, fmtRating, seeAll: seeAllFor,
  open: (t, e) => openDetails(t, e.currentTarget),
  genreNames: (t) => (disc.genres || []).filter((g) => g.movie !== 16 && t.genres?.includes(t.type === 'tv' ? g.tv : g.movie)).map((g) => g.name).slice(0, 3),
  openList: (list) => { leaveDiscoverHome(); disc.list = list; window.scrollTo({ top: 0 }); renderDiscover(); } });
// Customize home: hide and move Discover's rows, per tab, saved on the account (home-layout.js, accounts.js cleanHome).
const homeLayout = createHomeLayout({ h, icon, me: () => state.me, rerender: () => renderDiscover(), close: () => closeTopOverlay(),
  saveHome: async (home) => { state.me = (await api('/api/me', jsonPost({ home }))).me; },
  sheet: (nodes, opener) => {
    $('#picker-body').replaceChildren(...nodes);
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.isConnected && opener.focus({ preventScroll: true })));
  } });
function openCustomizeHome(opener) {
  if (disc.home?.tab !== disc.type || !disc.home.list.length) return toast(T('Wait a moment: Discover is still loading.'));
  homeLayout.open({ tab: disc.type, tabName: TYPE_LABELS.find(([t]) => t === disc.type)?.[1] || T('Discover'), list: disc.home.list, opener });
}
// timeplan (time-plan-ui.js): Discover's "Got 45 minutes?" row, a show page's time to finish, Up next's "ends at".
// Owners: You → Clean up history. A removal changes the profile's numbers, so You's tiles are asked again.
const historyCleanup = createHistoryCleanup({ h, icon, api, toast, ago: (ms) => ago(ms), onChange: () => { youView.asked = 0; profiles.mine({ fresh: true }).catch(() => {}); } });
const timePlanUi = createTimePlanUi({ h, icon, api, carousel, wideArt, episodeLabel, locale, clock: (ms) => clock(ms),
  open: (x, opener) => openDetails({ type: x.type, id: x.id, title: x.title, year: x.year, poster: x.poster, backdrop: x.backdrop, rating: x.rating }, opener),
  play: (x, opener) => playTitle({ t: { type: x.type, id: x.id, title: x.title, year: x.year, poster: x.poster, backdrop: x.backdrop },
    ...(x.type === 'tv' ? { season: x.season, episode: x.episode } : {}) }, opener),
  fileFor: (x) => { const show = state.libraryShows.find((s) => Number(s.tmdbId) === Number(x.id)); return show ? [...state.library, ...state.server].find((f) => f.show === show.id && f.season === x.season && f.episode === x.episode) || null : null; },
  seenCount: (id) => state.seen?.[`tv:${id}`]?.length || 0 });
// Time-of-day Discover: a warm morning row and look, a dark late-night one (daypart.js).
// taste: You → Your taste (taste.js). Saved quietly; For you reads it from state.me on its next draw.
const tasteUi = createTaste({ h, icon, toast, api, cachedApi, getTaste: () => tasteOf(state.me),
  saveTaste: async (taste) => { try { state.me = (await api('/api/me', jsonPost({ taste }))).me; if (state.view === 'you') renderYouRows(); } catch (err) { toast(err.message); } } });
const holidayUi = createHoliday({ h, cachedApi, carousel, titleCard, owned: (t) => isInstant(t), openVibe: (v, type) => vibesUi.open(v, type) });
const daypartUi = createDaypart({ h, cachedApi, carousel, titleCard, owned: (t) => isInstant(t), openVibe: (v, type) => vibesUi.open(v, type) });
// The look follows the clock on its own, not only when Discover draws the daypart row: a holiday week's row takes
// that slot, so the glow used to show up only after a redraw (a theme pick) and vanish on reload (2026-12-10).
daypartUi.apply();
setInterval(() => daypartUi.apply(), 5 * 60 * 1000);

// The subtitles the phone player would turn on by itself (see its subtitle setup), so a TV starts with
// them too: the last used language when it's already saved for this video, else the one from Settings.
// A saved empty choice means the viewer switched subtitles off.
async function castSubFor(file) {
  let pref = null;
  try { pref = localStorage.getItem('subs:lang'); } catch { /* blocked */ }
  const want = prefs().subLang;
  if (pref === '') return null;
  let data;
  try { data = await api(`/api/subs/langs?kind=${file.kind}&id=${encodeURIComponent(file.key)}`); } catch { return null; }
  const langs = data.languages || [];
  if (!pref && !want) return (data.anime && langs.find((l) => l.code === 'en' && l.saved)) || null; // anime: its English subtitles
  return langs.find((l) => l.code === pref && l.saved) || (want && langs.find((l) => l.code === want)) || null;
}

function openPicker(file, opener) {
  const restoreManager = pickerManagerSubview(opener);
  const name = [file.title, episodeLabel(file)].filter(Boolean).join(' ');
  const list = h('ul', { class: 'rows device-list' });
  const notes = h('div', { class: 'picker-notes' });
  const again = h('button', { class: 'retry', onclick: () => load(true) }, T('Search again'));
  // The phone's own AirPlay / Chromecast list: works on whatever network the phone is on.
  const nearby = canCastFromBrowser && h('button', {
    class: 'device device-nearby',
    onclick: () => openPlayer(file, { replace: true, castHint: true }),
  },
  h('span', { class: 'device-icon' }, icon('airplay')),
  h('span', { class: 'row-text' },
    h('span', { class: 'row-title' }, hasAirPlay ? T('AirPlay to a TV near you') : T('Cast to a TV near you')),
    h('span', { class: 'row-meta' }, h('span', {}, T('Pick a TV from this phone’s own list. The TV streams straight from the server.')))));
  const nearbyWrap = h('div', { class: 'nearby', hidden: true }, h('p', { class: 'muted nearby-label' }, T('Or from this phone')), nearby);
  $('#picker-body').replaceChildren(
    h('h2', { id: 'picker-title' }, T('Play on TV')),
    h('p', { class: 'muted picker-sub' }, name),
    ...[list, notes, again, nearby && nearbyWrap].filter(Boolean));
  if (restoreManager) $('#picker-body').prepend(h('button', { class: 'chip', onclick: restoreManager }, icon('back'), T('Back to downloads')));
  else pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus({ preventScroll: true })));

  async function load(refresh) {
    again.disabled = true;
    notes.replaceChildren();
    if (refresh) list.replaceChildren(h('li', { class: 'searching', role: 'status' }, T('Looking for TVs on your network…')));
    try {
      const data = await api(`/api/cast/devices${refresh ? '?refresh=1' : ''}`);
      if (data.away) {
        again.hidden = true;
        if (nearby) {
          nearbyWrap.hidden = true;
          list.replaceChildren(h('li', {}, nearby));
          notes.replaceChildren(h('p', { class: 'muted' }, T('You’re away from home, so the TVs there aren’t listed.')));
        } else {
          list.replaceChildren(h('li', {}, notice(T('You’re away from home'),
            T('The TVs at home aren’t available from here, and this browser can’t cast to TVs near you. Open Lilin in Safari (AirPlay) or Chrome (Chromecast) to use one, or press Play to watch here.'))));
        }
        return;
      }
      if (nearby) nearbyWrap.hidden = false;
      if (!refresh && !data.devices.length) return load(true); // empty cache: scan now
      list.replaceChildren(...data.devices.map(deviceRow));
      if (!data.devices.length) {
        list.replaceChildren(h('li', {}, notice(T('No TVs found'),
          T('Check the TV is switched on and on the same network as the server. On Samsung and LG TVs, screen sharing / DLNA may need turning on in the settings.'))));
      }
      notes.replaceChildren(...data.notes.map((n) => h('p', { class: 'muted' }, n)));
    } catch (err) {
      list.replaceChildren(h('li', {}, notice(T('Couldn’t search for TVs'), err.message)));
    } finally {
      again.disabled = false;
    }
  }

  function deviceRow(d) {
    const status = h('span', { class: 'device-status' });
    // A TV that's already playing also gets a button for its remote (yours, or to stop someone else's).
    const remote = d.session && h('button', { type: 'button', class: 'chip device-remote', onclick: () => openRemote(d.session, { replace: true }) },
      d.session.mine ? T('Open remote') : T('Open its remote'));
    const btn = h('button', { class: 'device', onclick: () => start(d, btn, status) },
      h('span', { class: 'device-icon' }, icon('tv')),
      h('span', { class: 'row-text' },
        h('span', { class: 'row-title' }, d.name),
        h('span', { class: 'row-meta' }, h('span', {}, d.kind === 'airplay' ? T('Apple TV') : (d.model || T('Smart TV'))),
          d.session ? h('span', {}, d.session.mine ? T('Playing {0}', d.session.title) : T('Someone else is watching'))
            : d.playing && h('span', {}, T('Playing something now'))),
        status));
    return h('li', {}, btn, remote);
  }

  async function start(d, btn, status) {
    // Someone else's TV: ask for a second tap before taking it over.
    if (d.session && !d.session.mine && !btn.dataset.confirm) {
      btn.dataset.confirm = '1';
      status.className = 'device-status is-error';
      status.textContent = T('Someone is watching {0} on this TV. Tap again to play here instead.', d.session.title);
      return;
    }
    btn.disabled = true;
    status.className = 'device-status';
    status.textContent = T('Starting on the TV…');
    try {
      // TVs start with the player's default subtitles (an Apple TV gets them burned into the picture).
      const sub = await castSubFor(file);
      if (sub) status.textContent = T('Starting on the TV with {0} subtitles…', sub.name);
      const play = (code) => api('/api/cast/play', jsonPost({ deviceId: d.id, kind: file.kind, id: file.key, ...(code ? { sub: code } : {}) }));
      let result;
      // Subtitles that can't be fetched shouldn't stop the video: start without them.
      try { result = await play(sub?.code); } catch (err) { if (!sub) throw err; result = await play(null); }
      const { session } = result;
      state.sessions = [session, ...state.sessions.filter((s) => s.deviceId !== session.deviceId)];
      renderNowbar();
      openRemote(session, { replace: true });
    } catch (err) {
      btn.disabled = false;
      status.className = 'device-status is-error';
      status.textContent = err.message;
    }
  }

  load(false);
}

// ---------- library deletion ----------
async function openDelete(f, opener) {
  const id = f.id || f.key;
  const body = $('#picker-body');
  body.replaceChildren(h('h2', { id: 'picker-title' }, T('Delete')), h('p', { class: 'muted' }, T('Checking…')));
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus({ preventScroll: true })));

  let info;
  try {
    info = await api(`/api/library/delete-info?id=${encodeURIComponent(id)}`);
  } catch (err) {
    body.replaceChildren(h('h2', { id: 'picker-title' }, T('Can’t delete this')), h('p', { class: 'muted' }, err.message));
    return;
  }
  const label = [info.title || info.name, episodeLabel(info) || (info.year && `(${info.year})`)].filter(Boolean).join(' ');
  const status = h('p', { class: 'device-status', role: 'status' });
  const t = info.torrent;
  const pack = t && t.videos > 1;

  const run = (scope, btn, everyone = false) => {
    const kept = !everyone && info.others > 0; // someone else has it: it only leaves your library
    closeTopOverlay();
    undoableDelete({
      ids: [id],
      message: kept ? T('Removed from your library') : scope === 'torrent' && pack ? T('Deleted all {0} videos', t.videos) : T('Deleted'),
      commit: (keepalive) => api('/api/library/delete', { ...jsonPost({ id, scope, everyone }), keepalive }),
    });
  };
  const button = (text, cls, scope, everyone) => {
    const b = h('button', { class: cls, 'data-label': text }, text);
    b.addEventListener('click', () => run(scope, b, everyone));
    return b;
  };
  const cancel = h('button', { class: 'del-cancel', onclick: () => closeTopOverlay() }, T('Keep it'));
  // Someone else has it too: it only leaves your library (the owner can still delete the file).
  if (info.others) {
    body.replaceChildren(h('h2', { id: 'picker-title' }, T('Remove from your library?')),
      h('p', { class: 'del-name' }, label),
      h('p', { class: 'muted' }, T('{0} this in their library, so the file stays on the server. You can add it back from Discover.', plural(info.others, T('other person has'), T('other people have')))),
      info.sharedWith > 0 && h('p', { class: 'muted' }, T('It also leaves the library you share with {0}.', nameList(libraryMates()))),
      h('div', { class: 'del-actions' },
        button(T('Remove from my library'), 'del-confirm', 'file'),
        info.canDeleteForEveryone && button(T('Delete the file for everyone ({0})', fmtBytes(info.size)), 'del-confirm del-secondary', 'file', true),
        cancel),
      status);
    cancel.focus();
    return;
  }

  const lines = [
    h('p', { class: 'del-name' }, label),
    h('p', { class: 'muted' }, pack
      ? T('This is one of {0} videos in the torrent “{1}”. Deleting all of them also removes the torrent from qBittorrent.', t.videos, t.name)
      : t ? T('This also removes the torrent from qBittorrent, so it stops seeding. {0} will be freed.', fmtBytes(t.size))
        : T('{0} will be freed. This can’t be undone.', fmtBytes(info.size))),
    info.sharedWith > 0 && h('p', { class: 'muted' }, T('You share this library with {0}, so it goes for them too.', nameList(libraryMates()))),
  ];
  const actions = pack
    ? [button(T('Delete this video only'), 'del-confirm', 'file'), button(T('Delete all {0} videos ({1})', t.videos, fmtBytes(t.size)), 'del-confirm del-secondary', 'torrent')]
    : [button(T('Delete'), 'del-confirm', t ? 'torrent' : 'file')];
  // A title with versions: this deletes the one shown; the others stay (or all of them go at once).
  const otherVersions = (f.versions || []).filter((v) => v.id !== id);
  if (otherVersions.length) {
    lines.splice(1, 0, h('p', { class: 'muted' }, T('This is the {0} version. {1}', f.versionLabel || T('chosen'), otherVersions.length === 1
      ? T('The other one ({0}) stays.', otherVersions[0].versionLabel) : T('The other {0} versions stay.', otherVersions.length))));
    actions.push(h('button', { class: 'del-confirm del-secondary', onclick: () => { dismissTopOverlay().catch(() => {}).then(() => openDeleteMany({ files: f.versions, what: T('every version'), label }, opener)); } },
      T('Delete all {0} versions', f.versions.length)));
  }
  body.replaceChildren(h('h2', { id: 'picker-title' }, T('Delete this?')), ...lines.filter(Boolean), h('div', { class: 'del-actions' }, ...actions, cancel), status);
  cancel.focus();
}

// A whole season or show: every version of every episode in it, in one go (see deleteMany on the server).
async function openDeleteMany({ files, transfers = [], what, label, onDone }, opener) {
  const ids = [...new Set(allVersions(files).map((f) => f.id).filter(Boolean))];
  const body = $('#picker-body');
  body.replaceChildren(h('h2', { id: 'picker-title' }, T('Delete {0}', what)), h('p', { class: 'muted' }, T('Checking…')));
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus({ preventScroll: true })));

  let info = { videos: 0, shared: 0, size: 0, downloads: 0, canDeleteForEveryone: false };
  try {
    if (ids.length) info = await api('/api/library/delete-many-info', jsonPost({ ids }));
  } catch (err) {
    body.replaceChildren(h('h2', { id: 'picker-title' }, T('Can’t delete {0}', what)), h('p', { class: 'muted' }, err.message));
    return;
  }
  const episodes = files.every((f) => f.season == null) ? plural(ids.length, 'video') : plural(episodeCount(files), 'episode');
  const status = h('p', { class: 'device-status', role: 'status' });
  const allShared = info.shared === info.videos;
  const sole = transfers.filter((d) => !d.others), carryOn = transfers.length - sole.length;
  const soleBytes = sole.reduce((n, d) => n + (Number(d.size) || 0) * (Number(d.progress) || 0), 0);
  const transferLines = [carryOn > 0 && T('Downloads someone else asked for carry on for them, but stop coming to your library.'),
    sole.length > 0 && T('{0} only you asked for will be cancelled, and the {1} downloaded so far deleted.', plural(sole.length, 'download'), fmtBytes(soleBytes))].filter(Boolean).join(' ');

  const run = async (btn, everyone = false) => {
    // Library videos only: wait behind Undo. (Leaving downloads still happens at once, below.)
    if (!transfers.length && ids.length) {
      await dismissTopOverlay().catch(() => {});
      undoableDelete({
        ids,
        message: !everyone && allShared ? T('Removed {0} from your library', label) : T('Deleted {0}', label),
        commit: (keepalive) => api('/api/library/delete-many', { ...jsonPost({ ids, everyone }), keepalive }),
        after: (r) => { if (r?.failed) toast(T('{0} deleted, {1} kept: {2}', r.deleted + r.removed, r.failed, r.error)); },
      });
      onDone?.();
      return;
    }
    body.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    btn.textContent = !everyone && allShared ? T('Removing…') : T('Deleting…');
    status.className = 'device-status';
    status.textContent = '';
    try {
      const r = ids.length ? await api('/api/library/delete-many', jsonPost({ ids, everyone })) : { deleted: 0, removed: 0, failed: 0 };
      // A download the delete above already cancelled as a whole is gone by now (404): that's fine.
      for (const d of transfers) await api(`/api/downloads/${encodeURIComponent(d.hash)}/leave`, jsonPost({})).catch((e) => { if (e.status !== 404) throw e; });
      const gone = new Set(ids);
      dropFromLibrary(gone);
      if (transfers.length) { const left = new Set(transfers.map((d) => d.hash)); state.downloads = state.downloads.filter((d) => !left.has(d.hash)); invalidateDownloadsRead(); }
      await dismissTopOverlay().catch(() => {});
      toast(r.failed ? T('{0} deleted, {1} kept: {2}', r.deleted + r.removed, r.failed, r.error)
        : r.deleted ? T('Deleted {0}', label) : T('Removed {0} from your library', label));
      onDone?.();
      // Refresh after the server finishes cleaning up.
      setTimeout(async () => { await Promise.all([loadLibrary(), loadDownloads()]); if (state.view === 'library') renderLibrary(); if (state.view === 'downloads') renderDownloads(); }, 5000);
      if (state.view === 'library') renderLibrary();
    } catch (err) {
      body.querySelectorAll('button').forEach((b) => { b.disabled = false; b.textContent = b.dataset.label; });
      status.className = 'device-status is-error';
      status.textContent = err.message;
    }
  };
  const button = (text, cls, everyone) => {
    const b = h('button', { class: cls, 'data-label': text }, text);
    b.addEventListener('click', () => run(b, everyone));
    return b;
  };
  const cancel = h('button', { class: 'del-cancel', 'data-label': T('Keep it'), onclick: () => closeTopOverlay() }, T('Keep it'));
  const forEveryone = info.canDeleteForEveryone && button(T('Delete the files for everyone ({0})', fmtBytes(info.sizeForEveryone)), 'del-confirm del-secondary', true);

  if (!ids.length) {
    body.replaceChildren(h('h2', { id: 'picker-title' }, T('Remove {0} from your library?', what)),
      h('p', { class: 'del-name' }, label), h('p', { class: 'muted' }, transferLines),
      h('div', { class: 'del-actions' }, button(T('Remove {0} from my library', what), 'del-confirm'), cancel), status);
  } else if (allShared) {
    body.replaceChildren(h('h2', { id: 'picker-title' }, T('Remove {0} from your library?', what)),
      h('p', { class: 'del-name' }, label), h('p', { class: 'muted' }, T('{0}. Other people have {1} in their library too, so the files stay on the server. You can add them back from Discover.', episodes, info.videos === 1 ? T('it') : T('these'))),
      h('div', { class: 'del-actions' }, button(T('Remove {0} from my library', what), 'del-confirm'), forEveryone, cancel), status);
  } else {
    const lines = [T('{0} · {1} will be freed.', episodes, fmtBytes(info.size)),
      info.downloads && T('This also removes {0} from qBittorrent, so {1} seeding.', info.downloads === 1 ? T('its download') : T('{0} downloads', info.downloads), info.downloads === 1 ? T('it stops') : T('they stop')),
      info.shared && T('{0} that other people also have only {1} your library.', plural(info.shared, 'video'), info.shared === 1 ? T('leaves') : T('leave')),
      transferLines,
      T('This can’t be undone.')].filter(Boolean);
    body.replaceChildren(h('h2', { id: 'picker-title' }, T('Delete {0}?', what)),
      h('p', { class: 'del-name' }, label), h('p', { class: 'muted' }, lines.join(' ')),
      h('div', { class: 'del-actions' }, button(T('Delete {0}', what), 'del-confirm'), forEveryone, cancel), status);
  }
  cancel.focus();
}

// ---------- torrent search ----------
const SOURCE_NAMES = { tpb: 'The Pirate Bay', '1337x': '1337x', nyaa: 'Nyaa' };
const QUALITY_FILTERS = [['all', T('All')], ['2160p', '4K'], ['1440p', '1440p'], ['1080p', '1080p'], ['720p', '720p']];

// navigator.clipboard requires HTTPS; fall back to execCommand on plain HTTP.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const ta = h('textarea', { readonly: true, style: 'position:fixed;top:0;left:0;opacity:0' });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  ta.setSelectionRange(0, text.length); // iOS
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
  ta.remove();
  return ok;
}

async function magnetOf(t) {
  if (t.magnet) return t.magnet;
  t.magnet = (await api(`/api/torrents/magnet?ref=${encodeURIComponent(t.ref)}`)).magnet;
  return t.magnet;
}

async function sendToQbit(link, extra = {}) {
  await api('/api/downloads/add', jsonPost({ link, ...extra }));
  loadDownloads().then(patchUnifiedLibrary);
}

// The release list: search 1337x, The Pirate Bay and Nyaa and pick one yourself. It sits inside a title's
// Advanced options, and in the Find torrents sheet for anything that isn't a known film or show.
function torrentBrowser({ query = '', type = 'all', movieId = null, tvId = null, canonicalTitle = null, strict = false } = {}) {
  let results = [];
  let filter = 'all';
  let ctrl;
  const added = new Set();

  const input = h('input', { type: 'search', enterkeyhint: 'search', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false',
    'aria-label': T('Torrent search'), placeholder: T('Title, or paste a magnet link') });
  input.value = query;
  const form = h('form', { class: 'search tor-search', role: 'search' },
    h('span', { class: 'search-icon', 'aria-hidden': 'true' }, icon('search')), input,
    h('button', { type: 'submit', class: 'tor-go' }, T('Search')));
  const chips = h('div', { class: 'tor-filters quality-rail', role: 'group', 'aria-label': T('Quality') },
    QUALITY_FILTERS.map(([key, text]) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(key === filter),
      onclick: (e) => {
        filter = key;
        chips.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === e.currentTarget)));
        renderList();
      },
    }, text)));
  const info = h('p', { class: 'muted tor-info', role: 'status' });
  const list = h('ul', { class: 'rows tor-list' });
  // The sites searched, as Pulse-style cells (ebi 12-16 revamp): a lamp each (dim before a search, lit with how many
  // releases it found, out when it didn't answer).
  const SOURCES = [['1337x', '1337x'], ['tpb', 'The Pirate Bay'], ['nyaa', 'Nyaa']];
  const sources = h('div', { class: 'tor-sources', 'aria-hidden': 'true' }, SOURCES.map(([key, name]) =>
    h('span', { class: 'tor-source', 'data-src': key }, h('i'), h('span', { class: 'tor-source-name' }, name), h('b', {}))));
  const paintSources = (mode, problems = []) => {
    for (const cell of sources.children) {
      const key = cell.dataset.src, name = SOURCE_NAMES[key] || key;
      const n = results.filter((t) => t.source === key).length;
      const off = problems.some((p) => String(p).toLowerCase().startsWith(name.toLowerCase()));
      cell.className = `tor-source${mode === 'busy' ? ' is-busy' : mode === 'done' ? (off ? ' is-off' : n ? ' is-lit' : '') : ''}`;
      cell.querySelector('b').textContent = mode === 'done' ? (off ? T('No answer') : String(n)) : '';
    }
  };
  // Subtitle language fetched automatically when the download completes.
  const subId = `tor-sub-${Math.random().toString(36).slice(2, 8)}`;
  const subSelect = h('select', { class: 'sub-select', id: subId });
  const subRow = h('div', { class: 'tor-subs', hidden: true },
    h('label', { for: subId }, T('Subtitles')), subSelect,
    h('span', { class: 'muted tor-subs-note' }));
  subSelect.addEventListener('change', () => { try { localStorage.setItem('subs:dlLang', subSelect.value); } catch { /* blocked */ } });
  const el = h('div', { class: 'tor-browser' }, form, h('div', { class: 'tor-bar' }, chips, sources), subRow, info, list);

  async function loadSubLangs(q) {
    if (!state.status.subtitles) return;
    const note = subRow.querySelector('.tor-subs-note');
    subRow.hidden = false;
    subSelect.replaceChildren(h('option', { value: '' }, T('None')));
    subSelect.disabled = true;
    note.textContent = T('Checking OpenSubtitles…');
    try {
      const data = await api(`/api/subs/langs?q=${encodeURIComponent(q)}&type=${type}`);
      subSelect.append(...data.languages.map((l) => h('option', { value: l.code }, l.name)));
      let pref = '';
      try { pref = localStorage.getItem('subs:dlLang') || ''; } catch { /* blocked */ }
      pref ||= prefs().subLang || ''; // Settings → subtitles
      if (data.languages.some((l) => l.code === pref)) subSelect.value = pref;
      note.textContent = data.languages.length ? '' : T('None found for this title');
    } catch (err) {
      note.textContent = err.message;
    } finally {
      subSelect.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); input.blur(); run(); });

  async function run() {
    const q = input.value.trim();
    ctrl?.abort();
    if (/^magnet:\?/i.test(q)) return addPastedMagnet(q);
    if (q.length < 2) { results = []; paintSources('idle'); list.replaceChildren(); info.textContent = T('Type a title to search 1337x, The Pirate Bay and Nyaa (anime).'); return; }
    ctrl = new AbortController();
    const { signal } = ctrl;
    info.textContent = T('Searching 1337x, The Pirate Bay and Nyaa…');
    paintSources('busy');
    list.replaceChildren(...Array.from({ length: 5 }, () => h('li', { class: 'row tor skeleton-row', 'aria-hidden': 'true' })));
    try {
      // The title's TMDB id lets the server search anime by its romanised name too (Nyaa).
      const title = tvId ? `&tv=${tvId}` : movieId ? `&movie=${movieId}` : '';
      const data = await api(`/api/torrents/search?q=${encodeURIComponent(q)}&type=${type}${strict && q === query ? '&strict=1' : ''}${title}`, { signal });
      results = data.results;
      paintSources('done', data.problems || []);
      renderList(data.problems);
      loadSubLangs(q);
    } catch (err) {
      if (err.name === 'AbortError') return;
      results = [];
      info.textContent = '';
      list.replaceChildren(h('li', {}, notice(T('Search didn’t work'), err.message, run)));
    }
  }

  async function addPastedMagnet(link) {
    list.replaceChildren();
    if (!state.status.downloads) { info.textContent = T('Downloads aren’t connected, so there’s nowhere to send it. Set up qBittorrent in .env.'); return; }
    info.textContent = T('Sending to qBittorrent…');
    try {
      await sendToQbit(link);
      info.textContent = T('Added. It appears in your Library.');
      input.value = '';
    } catch (err) {
      info.textContent = err.message;
    }
  }

  function renderList(problems = []) {
    const shown = results.filter((t) => filter === 'all' || t.quality === filter);
    const bits = [];
    if (results.length) {
      bits.push(shown.length === results.length
        ? (results.length === 1 ? T('{0} result, most seeded first.', results.length) : T('{0} results, most seeded first.', results.length))
        : T('{0} of {1} results.', shown.length, results.length));
    }
    if (problems.length) bits.push(T('Skipped {0}', problems.join(' ')));
    info.textContent = bits.join(' ');
    if (!shown.length) {
      list.replaceChildren(h('li', {}, results.length
        ? notice(T('Nothing in that quality'), T('Try another filter.'))
        : notice(T('No torrents found'), T('Try fewer words, or the original title. For series, add the season, like “S02”.'))));
      return;
    }
    list.replaceChildren(...shown.map(torrentRow));
  }

  // A film you already have: releases in a resolution you have are marked (the server refuses them).
  const ownedQualities = () => new Set(movieId ? allVersions(state.library.filter((f) => Number(f.tmdbId) === Number(movieId)))
    .map((f) => f.versionQuality).filter(Boolean) : []);
  function torrentRow(t) {
    const health = t.seeders >= 50 ? 'good' : t.seeders >= 5 ? 'ok' : 'poor';
    const owned = t.quality && ownedQualities().has(t.quality);
    const status = h('span', { class: 'device-status' });
    const meta = [
      t.size && fmtBytes(t.size),
      t.quality && t.quality !== 'SD' && (t.quality === '2160p' ? '4K' : t.quality),
      ...t.tags,
      t.cam && h('span', { class: 'tor-warn' }, T('Cinema recording')),
      owned && h('span', { class: 'tor-have' }, T('You have this quality')),
      SOURCE_NAMES[t.source],
      fmtAgo(t.added) || t.addedText,
    ].filter(Boolean).map((m) => (m instanceof Node ? m : h('span', {}, m)));

    const copyBtn = h('button', { class: 'cast-btn', title: T('Copy magnet link'), 'aria-label': T('Copy magnet link for {0}', t.name), onclick: copy }, icon('copy'));
    const getBtn = canDownload() && h('button', { class: 'play-btn', 'aria-label': T('Download {0}', t.name), onclick: get }, icon('download'), T('Get'));
    if (getBtn && added.has(t.id)) markAdded();

    async function copy() {
      copyBtn.disabled = true;
      try {
        const ok = await copyText(await magnetOf(t));
        toast(ok ? T('Magnet link copied') : T('Couldn’t copy on this device'));
      } catch (err) {
        toast(err.message);
      } finally {
        copyBtn.disabled = false;
      }
    }
    async function get() {
      getBtn.disabled = true;
      getBtn.replaceChildren(T('Adding…'));
      status.className = 'device-status';
      status.textContent = '';
      try {
        const sub = subRow.hidden ? '' : subSelect.value;
        // Only carry the title's identity while searching its own name; free searches can be anything.
        const own = input.value.trim() === query.trim();
        await sendToQbit(await magnetOf(t), { name: t.name, ...(sub ? { subs: [sub] } : {}),
          ...(own && type !== 'all' ? { mediaType: type } : {}),
          ...(movieId && own ? { movieId } : {}),
          ...(tvId && own ? { tvId, canonicalTitle } : {}) });
        added.add(t.id);
        markAdded();
        const subName = sub && subSelect.selectedOptions[0]?.textContent;
        toast(subName ? T('Added. {0} subtitles come when it finishes.', subName) : T('Added to Library'));
      } catch (err) {
        getBtn.disabled = false;
        getBtn.replaceChildren(icon('download'), T('Get'));
        status.className = 'device-status is-error';
        status.textContent = err.message;
      }
    }
    function markAdded() {
      getBtn.disabled = true;
      getBtn.classList.add('is-added');
      getBtn.replaceChildren(icon('check'), T('Added'));
    }

    // the seeders as a readout on the right (Pulse's language), the row's edge lit by how healthy the swarm is
    const seedsShort = t.seeders >= 10000 ? `${Math.round(t.seeders / 1000)}k` : t.seeders.toLocaleString(locale);
    return h('li', { class: `row tor tor-${health}` },
      h('div', { class: 'row-text' },
        h('div', { class: 'tor-name', title: t.name }, t.name),
        h('div', { class: 'row-meta' }, meta),
        status),
      h('div', { class: `tor-seeds seeds-${health}`, title: T('{0} seeding', t.seeders.toLocaleString(locale)) },
        h('b', {}, seedsShort), h('small', {}, T('Seeds'))),
      h('div', { class: 'row-actions' }, copyBtn, getBtn));
  }

  return {
    el,
    abort: () => ctrl?.abort(),
    start: () => { if (query) run(); else { info.textContent = T('Type a title to search 1337x, The Pirate Bay and Nyaa (anime).'); input.focus(); } },
  };
}

// Find torrents (Discover search): the release list on its own, for anything you search by name.
function openTorrents({ query = '', opener } = {}) {
  const browser = torrentBrowser({ query });
  $('#picker-body').replaceChildren(h('h2', { id: 'picker-title' }, T('Find torrents')), browser.el);
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { browser.abort(); opener?.focus({ preventScroll: true }); }));
  browser.start();
}

// ---------- casting: remote control ----------
async function loadSessions() {
  try { state.sessions = (await api('/api/cast/sessions')).sessions.filter((s) => s.mine !== false); } catch { /* keep last known */ }
  renderNowbar();
}

function renderNowbar() {
  const bar = $('#nowbar');
  const s = state.sessions[0];
  bar.hidden = !s || !$('#remote').hidden;
  document.body.classList.toggle('has-nowbar', !bar.hidden);
  if (!s) return;
  const more = state.sessions.length > 1 ? T(' (+{0} more)', state.sessions.length - 1) : '';
  bar.replaceChildren(
    h('span', { class: 'nowbar-icon' }, icon('tv')),
    h('span', { class: 'nowbar-text' }, h('strong', {}, s.title), h('span', {}, T('on {0}{1}', s.deviceName, more))),
    h('span', { class: 'nowbar-open' }, T('Remote')));
  bar.onclick = () => openRemote(s);
}

const STATE_TEXT = { playing: T('Playing'), paused: T('Paused'), loading: T('Loading on the TV…'), stopped: T('Stopped'), unknown: '' };
let activeRemote = null; // the open remote; a replaced one must not hide its successor when it closes

function openRemote(session, { replace = false } = {}) {
  const id = session.deviceId;
  const r = {};
  const token = activeRemote = {};
  let st = { state: 'loading', position: null, duration: null, volume: null };
  let dragging = false;
  let lastAction = 0;
  // Skip intro / Up next on the phone, from the TV's reported position (the TV can't show Lilin's buttons).
  const cue = { intro: null, recap: null, creditsAt: null, duration: null, lastPosition: null, introDone: false,
    dismissed: false, busy: false, error: '', autoLeft: null, autoTimer: null, announced: null };

  $('#remote-body').replaceChildren(
    h('div', { class: 'remote-top' },
      h('button', { class: 'icon-btn', id: 'remote-close', 'aria-label': T('Close remote'), onclick: closeTopOverlay }, icon('back')),
      h('p', { class: 'remote-where' }, icon('tv'), h('span', {}, session.deviceName))),
    h('div', { class: 'remote-main' },
      h('h2', { id: 'remote-title' }, session.title),
      session.subtitle && h('p', { class: 'remote-sub' }, session.subtitle),
      r.state = h('p', { class: 'remote-state', role: 'status' }, T('Connecting…')),
      h('div', { class: 'scrub' },
        r.seek = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': T('Position'), disabled: true }),
        h('div', { class: 'scrub-times' }, r.pos = h('span', {}, '0:00'), r.dur = h('span', {}, '–:––'))),
      h('div', { class: 'transport' },
        h('button', { class: 'skip-btn', 'aria-label': T('Back 10 seconds'), onclick: () => jump(-10) }, '−10s'),
        r.toggle = h('button', { class: 'toggle-btn', onclick: toggle }),
        h('button', { class: 'skip-btn', 'aria-label': T('Forward 30 seconds'), onclick: () => jump(30) }, '+30s')),
      r.skipIntro = h('button', { class: 'remote-skip-intro', type: 'button', hidden: true, onclick: () => skipIntroOnTv() },
        T('Skip intro'), icon('skip')),
      r.upNext = h('section', { class: 'remote-up-next', hidden: true, 'aria-label': T('Up next') },
        h('div', { class: 'up-next-copy' },
          r.upNextArt = h('div', { class: 'up-next-art', 'aria-hidden': 'true' }),
          h('div', {}, h('p', { class: 'up-next-label' }, T('Up next')), r.upNextTitle = h('h3', {}))),
        h('div', { class: 'up-next-actions' },
          r.upNextPlay = h('button', { class: 'up-next-play', type: 'button', onclick: () => playNextOnTv() }, T('Next episode')),
          r.upNextDismiss = h('button', { class: 'up-next-dismiss', type: 'button', onclick: () => { cue.dismissed = true; renderCues(); } }, T('Keep watching'))),
        r.upNextError = h('p', { class: 'up-next-error', hidden: true })),
      r.cueStatus = h('p', { class: 'sr-only', role: 'status' }),
      r.volWrap = h('label', { class: 'volume', hidden: true }, icon('volume'),
        r.vol = h('input', { type: 'range', min: '0', max: '100', step: '1', 'aria-label': T('TV volume') })),
      r.subs = h('div', { class: 'remote-subs', hidden: true }),
      h('button', { class: 'stop-btn', onclick: stop }, T('Stop playing on the TV'))));

  r.sync = h('div', { class: 'remote-sync' });
  r.seek.addEventListener('pointerdown', () => { dragging = true; });
  r.seek.addEventListener('input', () => { dragging = true; r.pos.textContent = fmtTime(Number(r.seek.value)); });
  r.seek.addEventListener('change', () => {
    dragging = false;
    st.position = Number(r.seek.value);
    send('seek', st.position);
  });
  r.vol.addEventListener('change', () => send('volume', Number(r.vol.value)));

  function render() {
    r.state.textContent = STATE_TEXT[st.state] ?? '';
    const playing = st.state === 'playing' || st.state === 'loading';
    r.toggle.replaceChildren(icon(playing ? 'pause' : 'play'));
    r.toggle.setAttribute('aria-label', playing ? T('Pause') : T('Play'));
    if (st.duration) {
      r.seek.disabled = false;
      r.seek.max = String(Math.floor(st.duration));
      r.dur.textContent = fmtTime(st.duration);
    }
    if (!dragging && st.position != null) {
      r.seek.value = String(Math.floor(st.position));
      r.pos.textContent = fmtTime(st.position);
    }
    r.volWrap.hidden = st.volume == null;
    if (st.volume != null && document.activeElement !== r.vol) r.vol.value = String(st.volume);
    renderCues();
  }

  // ---- Skip intro and Up next for the TV ----
  async function loadCues() {
    const ref = session.media;
    if (!ref?.kind || !ref.id) return;
    const base = `/api/media/${ref.kind}/${encodeURIComponent(ref.id)}`;
    api(`${base}/intro`).then((data) => {
      const start = Number(data.intro?.start), end = Number(data.intro?.end);
      cue.intro = Number.isFinite(start) && Number.isFinite(end) && end - start >= 5 ? { start, end } : null;
      if (activeRemote === token) renderCues();
    }).catch(() => { /* no known intro: no button */ });
    if (ref.kind === 'lib') api(`${base}/recap`).then((data) => {
      const start = Number(data.recap?.start), end = Number(data.recap?.end);
      cue.recap = Number.isFinite(start) && Number.isFinite(end) && end - start >= 5 ? { start, end } : null;
      if (activeRemote === token) renderCues();
    }).catch(() => { /* no known recap: no button */ });
    // The first lookup of a long episode can take half a minute; Up next waits for the end until then.
    api(`${base}/credits`).then((data) => {
      cue.creditsAt = Number.isFinite(data.creditsAt) && data.creditsAt > 0 ? data.creditsAt : null;
      if (activeRemote === token) renderCues();
    }).catch(() => {});
  }
  const nextUp = () => nextLibraryEpisode({ kind: session.media?.kind, id: session.media?.id }, state.library, state.libraryShows, [],
    fillerGuide.nextOptions({ id: session.media?.id })); // filler

  function renderCues() {
    if (activeRemote !== token) return;
    if (Number.isFinite(st.duration) && st.duration > 0) cue.duration = st.duration;
    if (st.state === 'playing' && Number.isFinite(st.position)) cue.lastPosition = st.position;
    const reading = { state: st.state, position: st.position, duration: cue.duration, creditsAt: cue.creditsAt, lastPosition: cue.lastPosition };

    const recapOn = !dragging && tvIntroShowing({ ...reading, intro: cue.recap });
    const introOn = !recapOn && !dragging && tvIntroShowing({ ...reading, intro: cue.intro });
    if (introOn && prefs().skipIntro === 'auto' && !cue.introDone && st.state === 'playing') { skipIntroOnTv(true); return; }
    r.skipIntro.hidden = !introOn && !recapOn;
    if (recapOn || introOn) r.skipIntro.firstChild.nodeValue = recapOn ? T('Skip recap') : T('Skip intro');

    const next = nextUp();
    const show = Boolean(next && !cue.dismissed && !dragging && tvNextShowing(reading));
    r.upNext.hidden = !show;
    // Counts only when the episode really plays out: at the credits, or after the TV finished it
    // (not after someone stopped it with the TV's own remote halfway through the credits).
    const ended = tvFinished(reading);
    const counting = show && !cue.busy && !cue.error && autoChain < dozeUI.limit() && autoplayNextOn() && (st.state === 'playing' || ended);
    if (counting && cue.autoLeft == null && !cue.autoTimer) startTvAutoplay();
    else if (!counting && !(show && st.state === 'paused')) stopTvAutoplay();
    if (!show) return;
    if (r.upNextArt.dataset.for !== next.id) r.upNextArt.dataset.hide = upNextHidden(state.library.find((f) => f.id === session.media?.id), next); // spoilers
    const title = [episodeLabel(next), r.upNextArt.dataset.hide !== 'all' && (next.episodeName || next.title)].filter(Boolean).join(' · ');
    if (r.upNextTitle.textContent !== title) r.upNextTitle.textContent = title;
    if (r.upNextArt.dataset.for !== next.id) {
      r.upNextArt.dataset.for = next.id;
      const art = episodeArt(next.still, state.libraryShows.find((s) => s.id === next.show));
      r.upNextArt.replaceChildren(r.upNextArt.dataset.hide ? spoilers.veil(art, { mark: false }) : art);
    }
    const left = cue.autoLeft == null ? null : Math.max(1, Math.ceil(cue.autoLeft));
    r.upNextPlay.disabled = cue.busy;
    r.upNextPlay.textContent = cue.busy ? T('Starting on the TV…') : left ? T('Next episode in {0}', left) : T('Next episode');
    r.upNextPlay.classList.toggle('counting', left != null);
    r.upNextPlay.style.setProperty('--auto-progress', left == null ? '0' : String(1 - cue.autoLeft / AUTOPLAY_SECONDS));
    r.upNextDismiss.textContent = ended ? T('Dismiss') : T('Keep watching');
    r.upNextError.textContent = cue.error;
    r.upNextError.hidden = !cue.error;
    if (cue.announced !== next.id) {
      cue.announced = next.id;
      r.cueStatus.textContent = T('Up next: {0}.', title);
    }
  }

  function skipIntroOnTv(auto = false) {
    if (!auto && cue.recap && tvIntroShowing({ state: st.state, position: st.position, intro: cue.recap })) {
      st.position = cue.recap.end;
      send('seek', cue.recap.end);
      return;
    }
    if (!cue.intro || (auto && cue.introDone)) return;
    cue.introDone = true; // once per cast: seeking back to watch it is left alone
    st.position = cue.intro.end;
    send('seek', cue.intro.end);
  }

  // Real seconds while the credits play on the TV (or after it finished); paused on the TV = paused here.
  // A locked phone runs no timers, so the TV only moves on while someone has the remote open.
  function startTvAutoplay() {
    cue.autoLeft = AUTOPLAY_SECONDS;
    let last = Date.now();
    const tick = () => {
      if (activeRemote !== token || cue.autoLeft == null) { cue.autoTimer = null; return; }
      const now = Date.now();
      if (!document.hidden && st.state !== 'paused') cue.autoLeft -= (now - last) / 1000;
      last = now;
      if (cue.autoLeft <= 0) {
        cue.autoLeft = null; cue.autoTimer = null;
        autoChain++;
        playNextOnTv();
        return;
      }
      cue.autoTimer = setTimeout(tick, 250);
      renderCues();
    };
    cue.autoTimer = setTimeout(tick, 250);
  }
  function stopTvAutoplay() {
    if (cue.autoTimer) clearTimeout(cue.autoTimer);
    cue.autoTimer = null; cue.autoLeft = null;
  }

  async function playNextOnTv() {
    const next = nextUp();
    if (!next || cue.busy) return;
    cue.busy = true; cue.error = '';
    stopTvAutoplay();
    renderCues();
    const start = (sub) => api('/api/cast/play', jsonPost({ deviceId: id, kind: 'lib', id: next.id, ...(sub ? { sub } : {}) }));
    try {
      let result;
      // Keep the subtitles on; if the next episode has none in that language, play it without.
      try { result = await start(session.sub); } catch (err) { if (!session.sub) throw err; result = await start(null); }
      const s = result.session;
      state.sessions = [s, ...state.sessions.filter((x) => x.deviceId !== s.deviceId)];
      if (activeRemote === token) openRemote(s, { replace: true });
    } catch (err) {
      cue.busy = false;
      cue.error = T('{0} Try Next episode again.', err.message);
      r.cueStatus.textContent = cue.error;
      renderCues();
    }
  }

  async function poll() {
    if (document.hidden || Date.now() - lastAction < 1200) return; // give the TV time to apply a command
    try {
      const s = await api(`/api/cast/${id}/status`);
      st = { ...st, ...s };
      render();
    } catch (err) {
      r.state.textContent = err.message;
    }
  }

  async function send(action, value) {
    lastAction = Date.now();
    render();
    try {
      await api(`/api/cast/${id}/control`, jsonPost({ action, value }));
    } catch (err) {
      toast(err.message);
    }
  }

  function toggle() {
    const pause = st.state === 'playing' || st.state === 'loading';
    st.state = pause ? 'paused' : 'playing';
    send(pause ? 'pause' : 'play');
  }

  function jump(delta) {
    if (st.position == null) return;
    st.position = Math.max(0, Math.min(st.duration || Infinity, st.position + delta));
    send('seek', st.position);
  }

  async function stop() {
    await send('stop');
    state.sessions = state.sessions.filter((s) => s.deviceId !== id);
    closeTopOverlay();
  }

  // Changing subtitles restarts playback on the TV at the current position.
  async function loadSubs() {
    const ref = session.media;
    if (!ref) return;
    let data;
    try { data = await api(`/api/subs/langs?kind=${ref.kind}&id=${encodeURIComponent(ref.id)}`); } catch { return; }
    if (!data.languages.length && !data.configured) return;
    r.subs.hidden = false;
    const note = h('p', { class: 'muted remote-subs-note', role: 'status' }, data.languages.length ? '' : data.problem || T('No subtitles found for this.'));
    const options = [{ code: null, name: T('Off') }, ...data.languages];
    const chips = h('div', { class: 'tor-filters' }, options.map((l) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String((session.sub || null) === l.code),
      onclick: () => pickSub(l, chips, note, options),
    }, l.name)));
    r.subs.replaceChildren(...[h('h3', {}, T('Subtitles')), data.languages.length ? chips : null, note, r.sync].filter(Boolean));
    subUi = { chips, note, options };
    renderOffset();
  }

  async function pickSub(l, chips, note, options, { reload = false } = {}) {
    if (!reload && (session.sub || null) === l.code) return;
    chips.querySelectorAll('.chip').forEach((c) => { c.disabled = true; });
    note.textContent = reload ? T('Sending the new subtitle timing to the TV…')
      : l.code ? T('Getting {0} subtitles and restarting on the TV…', l.name) : T('Restarting on the TV without subtitles…');
    lastAction = Date.now() + 8000; // pause status polling while the TV reloads
    try {
      const { session: next } = await api(`/api/cast/${id}/subtitles`, jsonPost({ lang: l.code }));
      session.sub = next.sub;
      state.sessions = [next, ...state.sessions.filter((s) => s.deviceId !== next.deviceId)];
      chips.querySelectorAll('.chip').forEach((c, i) => c.setAttribute('aria-pressed', String((options[i].code || null) === (session.sub || null))));
      note.textContent = reload ? T('The TV has the new subtitle timing.')
        : l.code ? T('{0} subtitles on. If they don’t appear, this TV may not support subtitle files over the network.', l.name) : '';
    } catch (err) {
      note.textContent = err.message;
    } finally {
      chips.querySelectorAll('.chip').forEach((c) => { c.disabled = false; });
      if (!reload) renderOffset();
    }
  }

  // Subtitle offset. The TV keeps the subtitle file it was given, so after the last tap the new
  // timing is sent over by restarting at the same spot (the same way switching language works).
  let subUi = null;
  let offsetChain = Promise.resolve();
  let applyTimer = null;
  async function renderOffset() {
    const lang = session.sub;
    if (!lang) { r.sync.replaceChildren(); return; }
    let s;
    try { s = await api(`/api/subs/sync?kind=${session.media.kind}&id=${encodeURIComponent(session.media.id)}&lang=${lang}`); } catch { r.sync.replaceChildren(); return; }
    if (session.sub !== lang) return;
    drawOffset(s, lang);
  }
  function drawOffset(s, lang, pending = false) {
    r.sync.replaceChildren(...[
      subSyncBusy(s) ? h('p', { class: 'muted remote-subs-note' }, T('Checking the timing…'))
        : nudgeRow(s.manual || 0, (n) => nudgeOnTv(lang, n)),
      pending && h('p', { class: 'muted remote-subs-note' }, T('Updating the TV in a moment…')),
    ].filter(Boolean));
  }
  function nudgeOnTv(lang, seconds) {
    clearTimeout(applyTimer);
    offsetChain = offsetChain.then(async () => {
      try {
        const s = await api('/api/subs/sync', jsonPost({ kind: session.media.kind, id: session.media.id, lang, action: 'shift', seconds }));
        if (session.sub !== lang) return;
        drawOffset(s, lang, true);
        clearTimeout(applyTimer);
        applyTimer = setTimeout(() => {
          const l = subUi?.options.find((o) => o.code === lang);
          if (l && session.sub === lang) pickSub(l, subUi.chips, subUi.note, subUi.options, { reload: true }).then(() => drawOffset(s, lang));
        }, 1500);
      } catch (err) { toast(err.message); }
    });
  }
  render();
  loadSubs();
  loadCues();
  $('#remote').hidden = false;
  document.body.style.overflow = 'hidden';
  renderNowbar();
  $('#remote-close').focus({ preventScroll: true });
  poll();
  const timer = setInterval(poll, 1500);

  const close = () => {
    clearInterval(timer);
    stopTvAutoplay();
    if (activeRemote !== token) return; // replaced by the next episode's remote
    activeRemote = null;
    $('#remote').hidden = true;
    document.body.style.overflow = '';
    renderNowbar();
    loadSessions();
  };
  if (replace) swapTopOverlay(close); else pushOverlay(close);
}

// ---------- player ----------
const video = $('#video');
let current = null;
let lastSave = 0;
let party = null;
let watchPanelOpen = false;
let partyUnread = 0; // chat messages since the Room panel was last open
const watchClient = globalThis.crypto?.randomUUID?.() || `${CLIENT_ID}-${Math.random().toString(36).slice(2, 10)}`;

// Wide or landscape screens dock the room on the right and the picture moves over; phones and upright tablets
// get a sheet under the picture, which moves up (the live chat's model). Either way nothing covers the picture.
const roomDocks = matchMedia('(min-width: 1100px), (orientation: landscape) and (min-width: 560px)');
const roomDocked = () => Boolean(party && watchPanelOpen && roomDocks.matches);
const roomSheet = () => Boolean(party && watchPanelOpen && !roomDocks.matches);
roomDocks.addEventListener?.('change', () => { if (party) renderParty(); });

// One line about the room, with a tone for its colour: live, count, wait or alert.
function roomStatus(room, host) {
  const counting = party.startsIn != null && party.startsIn > 0;
  if (!party.connected || !party.online) return ['alert', T('Reconnecting… playback is paused')];
  if (counting) return ['count', T('Starts {0}', startLabel(room.startsAt))];
  if (party.blocked) return ['alert', T('Press Play to join playback')];
  if (room.waitingForDownload) {
    const eta = room.download?.wait > 0 ? fmtWait(room.download.wait) : null;
    return ['wait', eta ? T('Waiting for the download · starts in about {0}', eta) : T('Waiting for the download')];
  }
  if (room.waitingFor.length) return ['wait', T('Waiting for {0}', namesText(room.waitingFor))];
  // Only people whose player is connected count: someone still "Connecting…" isn't watching yet.
  const watching = room.members.filter((m) => m.connected).length || 1;
  if (room.playing) return ['live', T('Playing for {0}', watching === 1 ? T('you') : T('all {0}', watching))];
  return ['wait', party.isHost ? T('Paused · press Play to start it for everyone') : T('Paused · {0} has the remote', host)];
}
// Where one viewer is: ready, getting ready, needs a tap, or still connecting.
function memberState(m) {
  if (!m.connected) return ['away', T('Connecting…')];
  if (m.blocked) return ['wait', T('Needs to press Play')];
  if (m.buffering) return ['wait', T('Loading…')];
  if (!m.ready) return ['wait', T('Getting ready')];
  return ['ready', T('Ready')];
}
let roomDrawn = '';
function renderRoster(room) {
  const list = $('#watch-members');
  const rows = room.members.map((m) => {
    const [tone, text] = memberState(m);
    return { m, tone, text, me: m.id === watchClient, host: m.id === room.host };
  });
  const key = JSON.stringify(rows.map((r) => [r.m.id, r.m.name, r.m.avatar, r.tone, r.text, r.host]));
  if (key === roomDrawn) return;
  roomDrawn = key;
  list.replaceChildren(...rows.map(({ m, tone, text, me, host }) => h('li', { class: `room-member is-${tone}${host ? ' is-host' : ''}${me ? ' is-me' : ''}` },
    h('span', { class: 'room-member-face' }, people.face(m, { size: 46 }),
      host && h('span', { class: 'room-crown', title: T('Host'), 'aria-hidden': 'true' }, icon('crown'))),
    h('span', { class: 'room-member-name' }, me ? T('You') : personName(m)),
    h('span', { class: 'room-member-state' }, host ? (tone === 'ready' ? T('Host') : T('Host · {0}', text.toLowerCase())) : text))));
  $('#watch-count').textContent = room.members.length > 1 ? `· ${room.members.length}` : '';
}
// The Room button in the control row: faces of who's in, plus unread messages.
let roomButtonDrawn = '';
function renderRoomButton(room) {
  const btn = $('#watch-btn');
  const seen = new Set();
  const faces = (room?.members || []).filter((m) => { const k = `${m.name}|${m.avatar}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const key = JSON.stringify([Boolean(party), faces.map((m) => [m.name, m.avatar])]);
  if (key !== roomButtonDrawn) {
    roomButtonDrawn = key;
    $('#watch-btn-faces').replaceChildren(...(party ? [people.faces(faces, { size: 22, max: 3 })] : [icon('party')]).filter(Boolean));
  }
  $('#watch-btn-label').textContent = party ? T('Room') : T('Watch together');
  const badge = $('#watch-btn-badge');
  badge.hidden = !(party && partyUnread && !watchPanelOpen);
  badge.textContent = partyUnread > 9 ? '9+' : String(partyUnread);
  btn.setAttribute('aria-label', party ? T('Watch Together room{0}', partyUnread && !watchPanelOpen ? T(', {0} new {1}', partyUnread, partyUnread === 1 ? T('message') : T('messages')) : '') : T('Start Watch Together'));
}

function renderParty() {
  const bar = $('#watch-bar');
  bar.hidden = !party || !watchPanelOpen;
  const roomButton = $('#watch-btn');
  roomButton.hidden = !party && !(current?.kind === 'part' || (current?.kind === 'lib' && state.library.some((f) => f.id === mediaId(current))));
  roomButton.setAttribute('aria-expanded', String(Boolean(party && watchPanelOpen)));
  roomButton.classList.toggle('is-on', Boolean(party));
  renderRoomButton(party?.state);
  const onAir = Boolean(party?.state.live);
  if (onAir) { roomButton.hidden = true; bar.hidden = true; }
  playerEl.classList.toggle('is-live', onAir);
  renderLiveStrip();
  playerEl.classList.toggle('in-party', Boolean(party));
  if (playerEl.classList.contains('room-docked') !== roomDocked() || playerEl.classList.contains('room-sheet') !== roomSheet()) {
    playerEl.classList.toggle('room-docked', roomDocked());
    playerEl.classList.toggle('room-sheet', roomSheet());
    requestAnimationFrame(layoutSubs);
  }
  updateUpNext();
  renderAudioControls();
  // A language the host picked before opening the room counts too.
  if (party?.isHost && current?.audio?.userChoice) shareRoomAudio(current.audio);
  followRoomAudio();
  updatePartyCountdown();
  if (!party) { roomDrawn = ''; return; }
  updatePlayState();
  const room = party.state;
  const hostMember = room.members.find((m) => m.id === room.host);
  const host = hostMember ? personName(hostMember) : T('The host');
  const [tone, status] = roomStatus(room, host);
  const statusEl = $('#watch-status');
  if (statusEl.textContent !== status) statusEl.textContent = status;
  statusEl.dataset.tone = tone;
  const title = current ? [current.filmTitle || current.title, episodeLabel(current)].filter(Boolean).join(' · ') : '';
  if ($('#watch-title').textContent !== title) $('#watch-title').textContent = title;
  stayCredits.room(); // stinger: "Stay: there's a scene after the credits" under the status
  renderRoster(room);
  $('#watch-hint').textContent = party.isHost ? T('You have the remote: everyone follows your play, pause and seeking.')
    : T('{0} has the remote: play, pause and seeking follow them.', host);
  // Who can find this room on Live (friends of the host): the host's switch; link only when it's off.
  $('#watch-listed-row').hidden = !party.isHost || Boolean(room.live) || !sharesSocial(); // friends: Restrict: link only
  { const sw = $('#watch-listed'); if (!sw.dataset.busy) sw.checked = room.listed !== false; }
  playerEl.classList.toggle('party-guest', !party.isHost);
  airplayBtn.hidden = true;
  seekEl.setAttribute('aria-disabled', String(!party.isHost));
  seekEl.tabIndex = party.isHost ? 0 : -1;
  for (const b of playBtns) {
    b.disabled = !party.isHost && !party.blocked;
    b.title = party.blocked ? T('Join playback') : party.isHost ? '' : T('The host controls playback');
  }
  for (const b of playerEl.querySelectorAll('.pc-skip')) { b.disabled = !party.isHost; b.title = party.isHost ? '' : T('The host controls seeking'); }
}

function leaveWatchRoom(notify = true) {
  const old = party;
  if (!old) return;
  party = null;
  watchPanelOpen = false;
  partyUnread = 0;
  $('#chat-log').replaceChildren();
  $('#chat-layer').replaceChildren();
  inviteList.replaceChildren(); delete inviteList.dataset.token;
  old.close({ notify });
  for (const t of video.querySelectorAll('track')) offsetCues(t.track, 0);
  video.disableRemotePlayback = false;
  video.preload = 'metadata';
  playerEl.classList.remove('party-guest');
  seekEl.removeAttribute('aria-disabled');
  seekEl.tabIndex = 0;
  for (const b of [...playBtns, ...playerEl.querySelectorAll('.pc-skip')]) { b.disabled = false; b.title = ''; }
  const url = new URL(location.href); url.searchParams.delete('watch'); history.replaceState(null, '', url.pathname + url.search + url.hash);
  renderParty();
  if (current) { watchCastTargets(); renderCcMenu(current, current); }
}

// joined = this viewer already joined playback in this room (the video changed under them): no new tap.
function attachWatchRoom(room, joined = false) {
  if (party) leaveWatchRoom();
  const alreadyPlaying = joined || (!video.paused && video.readyState >= 3);
  video.pause();
  video.preload = 'auto';
  video.disableRemotePlayback = true;
  resetCasting();
  party = new WatchSession({ video, room, clientId: watchClient, request: api, onState: followRoom,
    onEnd: (message) => { leaveWatchRoom(false); video.pause(); toast(message); }, onError: toast,
    onChat: partyChat, onReaction: (r) => { if (r.from !== watchClient) social.burst($('#reaction-layer'), r.emoji, r.name, r.avatar); } });
  partyUnread = 0;
  renderChatLog();
  // The tap on Watch together or Join and watch already counts as permission to play in most browsers, so there's
  // no separate "ready" step: if a browser still refuses when the host presses Play, the Play button asks for a tap.
  if (alreadyPlaying || navigator.userActivation?.hasBeenActive) party.blocked = false;
  watchPanelOpen = false;
  renderParty();
  return party;
}

// Room state arrived. A Play now room whose download finished moves to the full-quality file: everyone's
// player reloads it in place and keeps their seat (the room waits until they're all ready again).
function followRoom(session) {
  if (session === party && session.state.live) { followLive(session); return; }
  const media = session.state.media;
  if (session === party && current?.kind === 'part' && media?.kind === 'lib') {
    const room = session.state, joined = !session.blocked;
    leaveWatchRoom(false);
    loadPlayerMedia({ ...media, key: media.id, done: true }, { watchRoom: room, roomJoined: joined });
    return;
  }
  renderParty();
}

// ---------- Live TV ----------
// Each channel plays in a Watch Together room that nobody hosts (src/live-tv.js): tuning in joins it at the
// live moment, the room's clock keeps everyone on the same frame, and a new programme reaches every player at once.
const liveView = createLiveView({ h, icon, api, jsonPost, toast, people, episodeLabel, me: () => state.me, tune: (id) => tuneIn(id),
  overlay: { push: pushOverlay }, sheet: (onClosed) => showSheet($('#picker'), $('#picker-backdrop'), onClosed), emptyState, together: liveTogether });
liveView.onChanged(() => { if (state.view === 'live') liveView.load(true).then(renderLive); });
// livechat: the chat panel on a channel (live-chat.js)
const liveChat = createLiveChat({ h, api, jsonPost, toast, people, social, reactions: REACTIONS, me: () => state.me, client: watchClient,
  player: $('#player'), floats: $('#chat-layer'), bursts: $('#reaction-layer'), channelName: (ch) => channelName(ch, state.me),
  say: (text) => party.say(text), react: (emoji) => party?.react(emoji), layout: () => requestAnimationFrame(layoutSubs) });
// Parked (LIVE_TV=off on the server): no tab or channels; Watch with someone is You's page (docs/live-tv.md).
const liveOn = () => state.status?.liveTv !== false;
function renderLive() { const body = $('#live-body'); if (body && liveOn()) liveView.render(body); }

const liveMediaOf = (room) => ({ ...room.media, key: room.media.id, done: true, live: room.live,
  filmTitle: room.live?.now?.title || room.media.title, episodeName: room.live?.now?.name || null });
let tuning = null, lastChannel = null, liveDigits = '', liveDigitsTimer = null;
const liveChannelId = () => (current?.live ? party?.state.live?.channel?.id || current.live.channel?.id : null);

// Switching channels: a moment of static with the channel number in the top right corner, then the channel's
// number, name and what's on now slide in like a TV's on-screen info (also when a channel is first tuned in).
const channelUi = { cut: null, static: null, corner: null, info: null, timer: 0, cornerTimer: 0, since: 0 };
function channelEls() {
  if (!channelUi.cut) {
    channelUi.cut = h('div', { class: 'channel-cut', 'aria-hidden': 'true' });
    channelUi.static = createChannelStatic({ h }); // the grain while it switches (channel-static.js)
    channelUi.corner = h('div', { class: 'channel-corner', 'aria-hidden': 'true' });
    channelUi.info = h('div', { class: 'channel-info', 'aria-hidden': 'true' });
    $('#player-stage').append(channelUi.cut, channelUi.static.el, channelUi.corner, channelUi.info);
  }
  return channelUi;
}
function startChannelCut(number) {
  const { cut } = channelEls();
  channelUi.since = Date.now();
  cut.classList.add('is-on');
  channelUi.static.start();
  if (number != null) showChannelCorner(number);
}
// The channel number in the top right corner, big and plain like a TV's own on-screen display.
function showChannelCorner(number) {
  const { corner } = channelEls();
  corner.textContent = String(number);
  corner.classList.add('is-in');
  clearTimeout(channelUi.cornerTimer);
  channelUi.cornerTimer = setTimeout(() => corner.classList.remove('is-in'), 2600);
}
function endChannelCut(waitForPicture) {
  const { cut } = channelEls();
  if (!cut.classList.contains('is-on')) return;
  const off = () => setTimeout(() => { cut.classList.remove('is-on'); channelUi.static.stop(); }, Math.max(0, STATIC_MIN_MS - (Date.now() - channelUi.since)));
  if (!waitForPicture || !video.paused && video.readyState >= 3) { off(); return; }
  let done = false;
  const once = () => { if (done) return; done = true; video.removeEventListener('playing', once); off(); };
  video.addEventListener('playing', once);
  setTimeout(once, 3000);
}
function showChannelInfo(live) {
  const ch = live?.channel;
  if (!ch) return;
  const { info } = channelEls();
  if (ch.number != null) showChannelCorner(ch.number);
  const now = live.now;
  const line = now && programmeLine(now, episodeLabel);
  const done = now ? Math.min(1, Math.max(0, (Date.now() - now.s) / (now.e - now.s))) : 0;
  info.replaceChildren(
    h('span', { class: 'ci-number' }, String(ch.number ?? '')),
    h('div', { class: 'ci-text' },
      h('b', { class: 'ci-name' }, channelName(ch, state.me)),
      h('p', { class: 'ci-now' }, now ? [now.title, line ? h('span', {}, ` · ${line}`) : null] : T('Off air')),
      now && h('div', { class: 'ci-row' },
        h('span', { class: 'ci-bar', style: `--done:${done}` }, h('i', {})),
        h('small', {}, `${liveClock(now.s)}–${liveClock(now.e)}`))));
  info.classList.remove('is-in');
  void info.offsetWidth; // restart the slide
  info.classList.add('is-in');
  clearTimeout(channelUi.timer);
  channelUi.timer = setTimeout(() => info.classList.remove('is-in'), 4500);
}

async function tuneIn(id, again = false) {
  if (!id || tuning) return;
  const was = liveChannelId();
  if (was === id && !playerEl.hidden && !again) { showPlayerUi(); return; }
  tuning = id;
  const switching = !playerEl.hidden && Boolean(current);
  if (switching) startChannelCut(liveView.byId(id)?.number);
  let tuned = false;
  try {
    const room = await api(`/api/live/${encodeURIComponent(id)}/tune`, jsonPost({ clientId: watchClient }));
    if (!room.media) {
      api(`/api/watch/${room.token}/leave`, jsonPost({ clientId: watchClient })).catch(() => {});
      const next = room.live?.next;
      toast(next ? T('Nothing is on right now. {0} starts at {1}.', next.title, liveClock(next.s)) : T('Nothing is on this channel right now.'));
      return;
    }
    if (was && was !== id) lastChannel = was;
    if (!playerEl.hidden && current) await loadPlayerMedia(liveMediaOf(room), { watchRoom: room, roomJoined: !party?.blocked });
    else await openPlayer(liveMediaOf(room), { watchRoom: room });
    tuned = true;
    showChannelInfo(room.live);
  } catch (e) { toast(e.message); }
  finally { tuning = null; if (switching) endChannelCut(tuned); }
}

// A new state for the channel: the next programme loads in place (no new tap), and an empty slot says when it's back.
function followLive(session) {
  const room = session.state;
  if (current && room.live) current.live = room.live;
  if (room.media && current && room.media.id !== current.id) {
    const joined = !session.blocked;
    leaveWatchRoom(false);
    loadPlayerMedia(liveMediaOf(room), { watchRoom: room, roomJoined: joined });
    return;
  }
  const note = $('#player-note');
  if (!room.media) {
    const next = room.live?.next;
    note.textContent = next ? T('Off air. {0} starts at {1}.', next.title, liveClock(next.s)) : T('Off air for a moment.');
    note.hidden = false; note.dataset.live = '1';
  } else if (note.dataset.live) { note.hidden = true; delete note.dataset.live; }
  renderParty();
}

function surf(step) {
  const next = liveView.neighbour(liveChannelId(), step);
  if (next) tuneIn(next.id);
}
// Keys on a channel: PageUp/PageDown (or [ ]) surf, digits pick a channel number, Backspace goes back to the last one,
// G opens the guide. Play, pause and seeking keys do nothing: it's live.
function liveKey(key) {
  if (key === 'PageUp' || key === ']') { surf(-1); return true; }
  if (key === 'PageDown' || key === '[') { surf(1); return true; }
  if (key === 'Backspace') { if (lastChannel) tuneIn(lastChannel); return true; }
  if (key === 'g') { openGuide(); return true; }
  if (/^[0-9]$/.test(key)) {
    liveDigits = (liveDigits + key).slice(-3);
    osd(liveDigits);
    clearTimeout(liveDigitsTimer);
    liveDigitsTimer = setTimeout(() => {
      const c = liveView.byNumber(Number(liveDigits));
      liveDigits = '';
      if (c) tuneIn(c.id); else toast(T('There’s no channel with that number.'));
    }, 1100);
    return true;
  }
  return [' ', 'k', 'j', 'l', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key);
}
async function openGuide() {
  closeTopOverlay();
  await setView('live');
}
// "Watch on demand" and "Watch from start": the same video in the normal player, which saves a resume point.
async function leaveLive(fromStart) {
  if (!current?.live) return;
  const media = { ...current, live: undefined };
  delete media.live;
  const at = fromStart ? 0.01 : video.currentTime;
  if (!state.library.some((f) => f.mediaKey && f.mediaKey === media.mediaKey)) {
    try { await api('/api/library/add', jsonPost({ ids: [media.id] })); loadLibrary().catch(() => {}); } catch { /* still plays */ }
  }
  await loadPlayerMedia({ kind: 'lib', id: media.id, key: media.id, mediaKey: media.mediaKey, title: media.title, filmTitle: media.filmTitle,
    season: media.season, episode: media.episode, episodeName: media.episodeName, done: true }, { startAt: at });
  if (!fromStart) toast(T('It’s in Continue watching now.'));
}

function renderLiveStrip() {
  liveChat.update(party); // livechat: the channel's chat panel follows the strip
  const strip = $('#live-strip');
  const info = party?.state.live;
  if (strip.hidden !== !info) requestAnimationFrame(layoutSubs);
  strip.hidden = !info;
  if (!info) return;
  const ch = info.channel || {};
  // friends: Restrict. Restricted viewers see how many are watching, not who; restricted people's faces stay out.
  const { shown, count } = liveWatchers(party.state, state.me, watchClient);
  const now = info.now, next = info.next;
  const done = now ? Math.min(1, Math.max(0, (Date.now() - now.s) / (now.e - now.s))) : 0;
  const sig = JSON.stringify([ch.id, now?.s, next?.s, count, shown.map((m) => [m.name, m.avatar]), Math.round(done * 200)]);
  if (strip.dataset.sig === sig) return;
  strip.dataset.sig = sig;
  const button = (label, onclick, cls = 'chip') => h('button', { type: 'button', class: cls, onclick: (e) => { e.stopPropagation(); onclick(); } }, label);
  strip.replaceChildren(
    h('div', { class: 'live-strip-top' },
      h('span', { class: 'live-pill' }, h('i', { 'aria-hidden': 'true' }), T('Live')),
      h('b', { class: 'live-strip-channel' }, `${ch.number ?? ''} ${channelName(ch, state.me)}`.trim()),
      count > 1 ? h('span', { class: 'live-strip-faces', title: shown.length ? namesText(shown.map((m) => m.name)) : null }, shown.length ? people.faces(shown, { size: 24, max: 4 }) : null,
        h('small', {}, T('{0} watching', count))) : null,
      h('span', { class: 'live-surf' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': T('Previous channel'), onclick: (e) => { e.stopPropagation(); surf(-1); } }, '▲'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': T('Next channel'), onclick: (e) => { e.stopPropagation(); surf(1); } }, '▼'))),
    now ? h('div', { class: 'live-strip-now' },
      h('p', { class: 'live-strip-title' }, now.title, programmeLine(now, episodeLabel) ? h('span', {}, ` · ${programmeLine(now, episodeLabel)}`) : null),
      h('div', { class: 'live-strip-bar', style: `--done:${done}` }, h('i', {})),
      h('p', { class: 'live-strip-times muted' }, `${liveClock(now.s)}–${liveClock(now.e)}`,
        next ? h('span', {}, T('Next: {0} at {1}', [next.title, programmeLine(next, episodeLabel)].filter(Boolean).join(' · '), liveClock(next.s))) : null)) : null,
    h('div', { class: 'live-strip-actions' },
      button(T('Guide'), openGuide),
      liveChat.toggle, // livechat
      current?.id ? button(T('Watch from start'), () => leaveLive(true)) : null,
      current?.id ? h('button', { type: 'button', class: 'chip', title: T('Leaves the channel and keeps your spot'),
        onclick: (e) => { e.stopPropagation(); leaveLive(false); } }, T('Watch on demand')) : null));
}
setInterval(() => { if (party?.state.live && !playerEl.hidden) renderLiveStrip(); }, 15000);

async function hostWatchRoom() {
  if (!current || !['lib', 'part'].includes(current.kind) || party) return;
  if (onTvVersion || video.remote?.state === 'connected') { toast(T('Watch Together uses the browser player. Stop casting first.')); return; }
  const btn = $('#watch-btn'); btn.disabled = true;
  const media = current;
  try {
    const room = await api('/api/watch', jsonPost({ id: mediaId(current), clientId: watchClient, position: video.currentTime || 0 }));
    if (current !== media) { api(`/api/watch/${room.token}/leave`, jsonPost({ clientId: watchClient })).catch(() => {}); return; }
    const session = attachWatchRoom(room);
    await session.start();
    showPlayerUi();
    setWatchPanel(true); // straight to inviting people
  } catch (err) { leaveWatchRoom(); toast(err.message); }
  finally { btn.disabled = false; }
}

async function offerWatchRoom(token) {
  if (party?.state.token === token) { toast(T('You’re already in this room')); return; }
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) { toast(T('Invalid watch-room link')); return; }
  try {
    const preview = await api(`/api/watch/${token}/preview`, { signal: AbortSignal.timeout(10000) });
    let closed = false;
    const status = h('p', { class: 'muted', role: 'status' });
    const join = h('button', { class: 'play-btn room-join', onclick: async () => {
      if (join.disabled) return;
      join.disabled = true;
      join.textContent = T('Joining…');
      join.setAttribute('aria-busy', 'true');
      let joined = false;
      try {
        const room = await api(`/api/watch/${token}/join`, { ...jsonPost({ clientId: watchClient }), signal: AbortSignal.timeout(10000) });
        joined = true;
        if (closed) { api(`/api/watch/${token}/leave`, jsonPost({ clientId: watchClient })).catch(() => {}); return; }
        if (current) {
          await dismissTopOverlay(); // Invite first, then the existing player.
          if (current) await dismissTopOverlay();
          await openPlayer({ ...room.media, key: room.media.id, done: true }, { watchRoom: room });
        } else {
          // Replace the invite in-place: no pending history.back() can close the new player.
          await openPlayer({ ...room.media, key: room.media.id, done: true }, { watchRoom: room, replace: true });
        }
      } catch (err) {
        status.textContent = err.name === 'TimeoutError' ? T('Joining took too long. Please try again.') : err.message;
        if (joined && party?.state.token !== token) api(`/api/watch/${token}/leave`, jsonPost({ clientId: watchClient })).catch(() => {});
      } finally { join.disabled = false; join.textContent = T('Join and watch'); join.removeAttribute('aria-busy'); }
    } }, T('Join and watch'));
    const here = (preview.faces || []).filter((f) => f.name !== preview.host);
    const ticket = h('div', { class: 'room-ticket' },
      h('div', { class: 'room-sign', 'aria-hidden': 'true' }, h('span', { class: 'room-bulbs' }), h('span', { class: 'room-kicker' }, T('You’re invited')), h('span', { class: 'room-bulbs' })),
      h('div', { class: 'room-ticket-host' },
        h('span', { class: 'room-member-face' }, people.face({ name: preview.host, avatar: preview.hostAvatar }, { size: 64 }),
          h('span', { class: 'room-crown', 'aria-hidden': 'true' }, icon('crown'))),
        h('div', {},
          h('p', { class: 'room-ticket-title' }, [preview.media.title, episodeLabel(preview.media)].filter(Boolean).join(' · ')),
          h('p', { class: 'room-ticket-by' }, T('{0} is hosting', preview.host)))),
      signalPanel(T('You'), preview.host, h('span', {}, T('Out of phase'))),
      preview.startsAt && h('p', { class: 'room-ticket-when' }, T('Starts {0}', startLabel(preview.startsAt)), h('small', {}, countdownText(preview.startsAt - Date.now()))),
      here.length > 0 && h('p', { class: 'room-ticket-here' }, people.faces(here, { size: 26, max: 5 }),
        h('span', {}, T('{0} {1} already here', namesText(here.map((f) => f.name)), here.length === 1 ? T('is') : T('are')))));
    $('#picker-body').replaceChildren(h('h2', { id: 'picker-title', class: 'sr-only' }, T('Watch together')), ticket,
      h('p', { class: 'muted room-ticket-note' }, preview.startsAt
        ? T('Join any time before it starts. There’s a countdown, and playback starts by itself for everyone in the room.')
        : T('Playback stays in step with everyone. Subtitles, volume and your own audio pick are just for you.')), join, status);
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => { closed = true; }));
  } catch (err) { toast(err.message); }
}

// Scan to sign in (src/signin-link.js): the QR on a computer's sign-in page or a TV opens Lilin as
// ?signin=<code>&on=web|tv. Nothing happens until you say yes here, after seeing what's asking and roughly where.
async function offerDeviceSignIn(rawCode, on, { rethrow = false } = {}) {
  const code = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  if (code.length < 6) return;
  let info;
  try { info = await api(`/api/tv/pair/info?code=${encodeURIComponent(code)}&on=${on === 'tv' || on === 'web' ? on : ''}`, { signal: AbortSignal.timeout(10000) }); }
  catch (err) { if (rethrow) throw err; toast(err.message); return; }
  const tv = info.on === 'tv';
  const { browser, os } = info.label || {};
  const what = tv ? T('The Lilin app on a TV') : browser && os ? T('{0} on {1}', browser, os) : browser || os || T('A web browser');
  const where = info.where?.home ? T('On your home network')
    : [info.where?.city, info.where?.country].filter(Boolean).join(', ') || T('Outside your home network');
  const status = h('p', { class: 'muted signin-ask-status', role: 'status' });
  const card = h('div', { class: 'signin-ask-device' },
    h('span', { class: 'signin-ask-icon' }, icon(tv ? 'tv' : 'laptop')),
    h('div', {}, h('p', { class: 'signin-ask-what' }, what), h('p', { class: 'signin-ask-where' }, where)));
  let left = info.expiresIn;
  const timer = h('span', { class: 'signin-ask-timer' });
  const tick = () => {
    timer.textContent = left > 0 ? T('Code expires in {0}', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`) : T('The code expired.');
    if (left <= 0) { clearInterval(clock); yes.disabled = true; }
    left--;
  };
  const yes = h('button', { class: 'play-btn signin-ask-yes', onclick: async () => {
    if (yes.disabled) return;
    yes.disabled = true; yes.setAttribute('aria-busy', 'true'); status.textContent = T('Signing in…');
    try {
      await api('/api/tv/pair/approve', { ...jsonPost({ code, on: info.on }), signal: AbortSignal.timeout(10000) });
      clearInterval(clock);
      sheet.classList.add('is-done'); yes.hidden = true; timer.hidden = true; no.textContent = T('Done');
      status.textContent = tv ? T('The TV is signed in as you.') : T('The computer is signed in as you. It opens Lilin by itself.');
    } catch (err) { status.textContent = err.message; yes.disabled = left <= 0; }
    finally { yes.removeAttribute('aria-busy'); }
  } }, tv ? T('Sign in the TV') : T('Sign in the computer'));
  const no = h('button', { class: 'chip signin-ask-no', onclick: () => dismissTopOverlay() }, T('Cancel'));
  const sheet = h('div', { class: 'signin-ask' },
    h('h2', { id: 'picker-title' }, tv ? T('Sign in a TV as you?') : T('Sign in a computer as you?')),
    card,
    h('p', { class: 'muted signin-ask-note' }, T('Only say yes if it’s in front of you. Whoever shows this code gets into Lilin as you.')),
    timer, h('div', { class: 'signin-ask-actions' }, yes, no), status);
  const clock = setInterval(tick, 1000); tick();
  $('#picker-body').replaceChildren(sheet);
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => clearInterval(clock)));
}

function setWatchPanel(open) {
  watchPanelOpen = Boolean(open && party);
  if (watchPanelOpen) mountRoomInvite();
  if (watchPanelOpen) { partyUnread = 0; requestAnimationFrame(() => { const log = $('#chat-log'); log.scrollTop = log.scrollHeight; }); }
  renderParty(); showPlayerUi();
}

// ---- Watch Together: chat, reactions and the countdown to a planned start ----
function renderChatLog() {
  const log = $('#chat-log');
  const chat = party?.chat || [];
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.replaceChildren(...chat.map((m, i) => social.chatLine(m, m.from === watchClient, chat[i - 1])));
  log.hidden = !log.childElementCount;
  $('#chat-empty').hidden = Boolean(log.childElementCount);
  if (nearBottom || chat.at(-1)?.from === watchClient) log.scrollTop = log.scrollHeight;
}
function partyChat(message, session) {
  if (session?.state.live) { liveChat.message(message, session); return; } // livechat
  renderChatLog();
  if (!message || message.from === watchClient) return;
  if (!watchPanelOpen) {
    social.floatMessage($('#chat-layer'), message);
    partyUnread++; renderParty();
  }
}
$('#reaction-bar').append(...REACTIONS.map((emoji) => h('button', { type: 'button', class: 'reaction-btn', 'aria-label': T('React {0}', emoji),
  onclick: (e) => {
    if (!party) return;
    const b = e.currentTarget; b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    social.burst($('#reaction-layer'), emoji, ''); party.react(emoji);
  } }, emoji)));
$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#chat-input');
  const text = input.value.trim();
  if (!text || !party) return;
  input.value = '';
  try { await party.say(text); } catch (err) { input.value = text; toast(err.message); }
});
let countdownTimer = null;
function updatePartyCountdown() {
  const el = $('#party-countdown');
  const left = party?.startsIn;
  playerEl.classList.toggle('party-waiting', left != null && left > 0);
  if (left == null || left <= 0) {
    el.hidden = true; clearInterval(countdownTimer); countdownTimer = null;
    return;
  }
  const text = countdownText(left).replace(/^in /, '');
  const here = party.state.members.filter((m) => m.id !== watchClient);
  const hereKey = here.map((m) => `${m.name}|${m.avatar}`).join(',');
  if (el.dataset.blocked !== String(party.blocked) || el.dataset.here !== hereKey || !el.firstChild) {
    const seen = new Set();
    const faces = here.filter((m) => !seen.has(m.name) && seen.add(m.name));
    el.replaceChildren(
      h('div', { class: 'room-sign', 'aria-hidden': 'true' }, h('span', { class: 'room-bulbs' }), h('span', { class: 'room-kicker' }, T('Watch party starts in')), h('span', { class: 'room-bulbs' })),
      h('strong', { class: 'party-countdown-time' }, text),
      h('span', { class: 'party-countdown-title' }, [current?.filmTitle || current?.title, current && episodeLabel(current)].filter(Boolean).join(' · ')),
      faces.length ? h('span', { class: 'party-countdown-here' }, people.faces(faces, { size: 28, max: 5 }),
        h('span', {}, T('{0} {1} here', namesText(faces.map((m) => personName(m))), faces.length === 1 ? T('is') : T('are'))))
        : h('span', { class: 'party-countdown-here muted' }, T('Nobody else is here yet')),
      party.blocked ? h('button', { type: 'button', class: 'play-btn', onclick: () => party?.unlock() }, icon('play'), T('Join playback'))
        : h('span', { class: 'muted' }, party.isHost ? T('Playback starts by itself. You can start early from the room.') : T('You’re ready. Playback starts by itself.')));
    el.dataset.blocked = String(party.blocked); el.dataset.here = hereKey;
  }
  const time = el.querySelector('.party-countdown-time');
  if (time && time.textContent !== text) time.textContent = text;
  el.hidden = false;
  countdownTimer ||= setInterval(() => { if (!party?.startsIn || party.startsIn <= 0) { party?.pulse(); } updatePartyCountdown(); }, 1000);
}

// ---- Lilin Wrapped: a story of slides over everything; tap or arrow keys to move ----
async function openWrapped(year, opener) {
  let data;
  try { data = await api(`/api/me/wrapped?year=${year}`); } catch (err) { toast(err.message); return; }
  const slides = social.wrappedSlides(data, { name: state.me?.name });
  let at = 0;
  // The last slide's actions sit above the tap areas: share the year as a picture.
  const share = h('button', { type: 'button', class: 'play-btn wr-share', onclick: async () => {
    share.disabled = true;
    try {
      const how = await social.shareWrapped(data, { name: state.me?.name });
      if (how === 'saved') toast(T('Saved your Wrapped picture'));
    } catch (err) { toast(err.message); }
    finally { share.disabled = false; }
  } }, icon('share'), T('Share your year'));
  const actions = !data.empty && h('div', { class: 'wr-actions' }, share);
  const bars = h('div', { class: 'wr-bars', 'aria-hidden': 'true' }, slides.map(() => h('i')));
  const stage = h('div', { class: 'wr-stage', 'aria-live': 'polite' });
  const years = data.years?.filter((y) => y !== year) || [];
  const close = h('button', { type: 'button', class: 'icon-btn wr-close', 'aria-label': T('Close Wrapped'), onclick: closeTopOverlay }, icon('back'));
  const prev = h('button', { type: 'button', class: 'wr-tap wr-prev', 'aria-label': T('Previous') });
  const next = h('button', { type: 'button', class: 'wr-tap wr-next', 'aria-label': T('Next') });
  const el = h('div', { class: 'wrapped', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('Lilin Wrapped {0}', year), tabindex: '-1' },
    bars, close, stage, prev, next, actions,
    years.length > 0 && h('div', { class: 'wr-years' }, years.map((y) => h('button', { type: 'button', class: 'chip', onclick: async () => {
      await dismissTopOverlay(); openWrapped(y, opener);
    } }, String(y)))));
  const show = (i) => {
    at = Math.max(0, Math.min(slides.length - 1, i));
    stage.replaceChildren(slides[at]);
    [...bars.children].forEach((b, n) => b.classList.toggle('done', n <= at));
    el.dataset.slide = slides[at].className.split(' ').find((c) => /^wr-[a-z]$/.test(c)) || '';
    // A backdrop behind slides that have one (show of the year, the binge, Lilin's favourite).
    const img = slides[at].dataset.img;
    if (img) el.style.setProperty('--wr-img', `url("${img}")`);
    el.classList.toggle('has-img', Boolean(img));
    const end = Boolean(slides[at].dataset.end);
    el.classList.toggle('at-end', end);
    if (end && !data.empty) { try { localStorage.setItem('lilin:wrappedSeen', String(year)); } catch { /* private mode */ } }
  };
  prev.onclick = () => show(at - 1);
  next.onclick = () => (at === slides.length - 1 ? closeTopOverlay() : show(at + 1));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); next.onclick(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(at - 1); }
  });
  let startX = null;
  el.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (startX == null) return;
    const dx = e.changedTouches[0].clientX - startX; startX = null;
    if (Math.abs(dx) > 50) { if (dx < 0) next.onclick(); else show(at - 1); }
  });
  document.body.append(el);
  document.documentElement.classList.add('wrapped-on');
  show(0);
  requestAnimationFrame(() => { el.classList.add('open'); el.focus(); });
  pushOverlay(() => {
    el.classList.remove('open'); document.documentElement.classList.remove('wrapped-on');
    setTimeout(() => el.remove(), 250); opener?.focus({ preventScroll: true });
  });
}

// ---- planned watch parties ----
const partyLink = (token) => `${location.origin}/c/w/${token}`;
const partyTitle = (m) => [m.filmTitle || m.title, episodeLabel(m)].filter(Boolean).join(' · ');
// Live's top block, Watch with someone: Pick together (start one, or get back to one going on) and the parties you
// planned or joined, with a countdown. Parties are planned from a Pick together match (match.js) or started on the
// spot in the player; this block lists them: Join, Copy link, Cancel.
const together = { el: null, timer: 0 };
function liveTogether() { together.el ||= h('section', { class: 'together', 'aria-labelledby': 'together-head' }); return together.el; }
// The Pick together tile: the same three states as Discover's card.
function pickTile(p) {
  let title = T('Can’t agree on what to watch?'), sub = T('Pick together: everyone swipes, the first shared yes wins.'), who = null;
  if (p?.invited) {
    title = p.type === 'tv' ? T('{0} wants to pick a show with you', p.host?.name || '') : T('{0} wants to pick a film with you', p.host?.name || '');
    sub = T('Join and start swiping'); who = people.faces([p.host], { size: 40 });
  } else if (p) {
    title = p.mine ? T('Your pick is still going') : T('{0}’s pick is still going', p.host?.name || '');
    sub = p.matches ? (p.matches === 1 ? T('1 match so far') : T('{0} matches so far', p.matches)) : T('Carry on swiping');
    who = people.faces(p.members, { size: 40, max: 3 });
  }
  return h('button', { type: 'button', class: `party-card together-pick${p ? ' is-going' : ''}`, onclick: () => (p ? pickUi.openPick(p.id) : pickUi.open()) },
    who || h('span', { class: 'together-art', 'aria-hidden': 'true' }, icon('party')),
    h('span', { class: 'party-text' }, h('strong', {}, title), h('span', { class: 'muted' }, sub)),
    h('span', { class: 'together-go', 'aria-hidden': 'true' }, '›'));
}
let partiesRequest = null;
async function loadParties() {
  const el = liveTogether();
  partiesRequest ||= Promise.all([api('/api/watch/parties'), api('/api/match').catch(() => ({ picks: [] })),
    api('/api/watch/open').catch(() => ({ rooms: [] }))]).finally(() => { partiesRequest = null; });
  let parties, picks, open;
  try { const [a, b, c] = await partiesRequest; parties = a.parties || []; picks = b.picks || []; open = (c.rooms || []).filter((r) => r.token !== party?.state.token); }
  catch { if (!el.childElementCount) el.replaceChildren(); return; }
  const rooms = social.openRoomCards(open, { label: partyTitle, join: (r) => offerWatchRoom(r.token) });
  const cards = social.partyCards(parties, {
    label: partyTitle,
    join: (p) => offerWatchRoom(p.token),
    copy: (p) => copyWithToast(partyLink(p.token), T('Invite copied. Everyone uses their usual Lilin sign-in.')),
    cancel: async (p, btn) => {
      if (!confirm(T('Cancel the watch party for {0}? The invite stops working.', partyTitle(p.media)))) return;
      btn.disabled = true;
      try { await api(`/api/watch/${p.token}/cancel`, jsonPost({})); loadParties(); }
      catch (err) { btn.disabled = false; toast(err.message); }
    },
  });
  el.replaceChildren(h('h3', { class: 'live-sub', id: 'together-head' }, T('Watch with someone')),
    h('ul', { class: 'party-list' }, ...rooms, h('li', {}, pickTile(picks[0])), ...cards.items));
  clearInterval(together.timer);
  if (parties.length) together.timer = setInterval(() => { if (el.isConnected && !el.closest('[hidden]')) cards.tick(); }, 1000);
}
$('#watch-btn').addEventListener('click', () => { if (party) setWatchPanel(!watchPanelOpen); else hostWatchRoom(); });
$('#watch-listed').addEventListener('change', async (e) => {
  const input = e.currentTarget, want = input.checked, token = party?.state.token;
  if (!token) return;
  input.dataset.busy = '1';
  try { await api(`/api/watch/${token}/listed`, jsonPost({ clientId: watchClient, listed: want }));
    toast(want ? T('Your friends can join') : T('Only people with the link can join')); }
  catch (err) { input.checked = !want; toast(err.message); }
  finally { delete input.dataset.busy; }
});
$('#watch-hide').addEventListener('click', () => { setWatchPanel(false); $('#watch-btn').focus(); });
$('#watch-leave').addEventListener('click', () => { leaveWatchRoom(); video.pause(); });
// Ask people (invite.js, Room): people with Watch Together invites on get a notification that opens the room; the
// link (/c/w/ shows a preview in Discord and other chats, then forwards to /?watch=) works for anyone signed in.
// Drawn once per room, when its panel first opens.
const inviteList = $('#watch-invite-list');
function mountRoomInvite() {
  const token = party?.state.token;
  if (!token || inviteList.dataset.token === token) return;
  inviteList.dataset.token = token;
  invite.mount(inviteList, { kind: 'room', title: false, token, clientId: watchClient, live: Boolean(party.state.live) });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && party) { party.clock().then(() => party?.pulse()).catch(() => {}); } });

function saveProgress(force = false) {
  if (dozeUI.ghost()) return; // doze: the page said goodbye and nobody has touched it since: nothing it plays counts
  countPlayed();
  // Live TV counts as watching (Wrapped) but leaves Continue watching alone, until "Keep watching".
  if (current?.live) {
    if (!current.ready || !video.duration || !isFinite(video.duration)) return;
    const now = Date.now();
    if (!force && now - lastPush < 15000) return;
    lastPush = now;
    const watched = Math.round(playedSince * 10) / 10;
    playedSince = 0;
    if (watched > 0) api('/api/me/progress', { ...jsonPost({ ref: progressRef(current), time: video.currentTime, duration: video.duration,
      watched, about: watchAbout(current), room: party?.state.token || undefined, live: true, ...nowFacts() }), keepalive: true }).catch(() => {});
    return;
  }
  if (plainMedia(current) && current.kind !== 'part') return; // clips and note videos have no resume point
  if (!current?.ready || !sourceIsCurrent(current) || !video.duration || !isFinite(video.duration)) return;
  const now = Date.now();
  if (!force && now - lastSave < 5000) return;
  lastSave = now;
  // Treat as finished near the end, once Next episode was pressed, or once the credits card / Up next shows
  // (closing the player or the app at the credits counts as watched, even with long credits left).
  const why = finishedWhy(current);
  const done = Boolean(why);
  try {
    if (done) localStorage.removeItem(resumeKey(current));
    else localStorage.setItem(resumeKey(current), JSON.stringify({ time: video.currentTime, duration: video.duration }));
  } catch { /* storage full or blocked */ }
  // The server copy (other devices) is updated less often, and always on pause and close.
  if (!force && now - lastPush < 15000) return;
  lastPush = now;
  const ref = progressRef(current);
  // Started by the Next episode countdown and nobody has pressed or tapped anything since: maybe asleep, so the
  // server doesn't count it as finished (Up next stays on it).
  // (doze.js: an episode whose own countdown has fired isn't auto for that; the sleep timer's pause is.)
  const auto = autoFlag(autoChain, current.countdownDone) || dozeUI.isResting();
  if (done) delete state.progress[ref];
  if (done && !auto) {
    noteFinished(current, now); rightNow.played(current); // Right now: no longer "ready"
    // medialog: finished here → progress / Completed there, and the rating popup when that completed it (once per video)
    if (!current.medialogSettled) { current.medialogSettled = true; medialogUI.settle(watchAbout(current), { finished: true }); }
  } else state.progress[ref] = { time: video.currentTime, duration: video.duration, at: now, ...(current.shuffled ? { loose: true } : {}) }; // queue: loose = shuffled
  invalidateLibraryProgress();
  const watched = Math.round(playedSince * 10) / 10;
  playedSince = 0;
  // finish: once this finished save has landed, ask whether that was the show's finale (once per video)
  const finishAsk = done && !auto && !current.finishAsked ? watchAbout(current) : null;
  if (finishAsk) current.finishAsked = true;
  api('/api/me/progress', { ...jsonPost({ ref, time: done ? null : video.currentTime, duration: video.duration,
    watched, about: watchAbout(current), room: party?.state.token || undefined, auto: auto || undefined, ...dozeUI.facts(auto), // doze: where the last input was
    shuffle: current.shuffled || undefined, // queue: watched as usual, but the show's place never moves back
    kind: current.kind, id: mediaId(current), ...(done ? { why, skipped: skippedOf(current) || undefined } : nowFacts()) }), keepalive: true }) // why: Activity
    .then(() => { if (finishAsk) finishCard.episodeFinished(finishAsk); }).catch(() => {});
}
let lastPush = 0;
// For Activity's "Watching now" (owners): paused or not, and the speed, so the page can count the time on by itself.
// closing: the last save as the player closes (after the exit), which mustn't put them back on "Watching now".
const nowFacts = () => (current?.exitReported ? { closing: true }
  : { paused: video.paused || undefined, rate: video.playbackRate !== 1 ? video.playbackRate : undefined });
// Why a video counts as finished, or null: Next episode was pressed, the credits card / Up next shows (closing the
// player or the app at the credits counts as watched, even with long credits left), under 90 s are left, or 90 % is played.
function finishedWhy(s) {
  if (s.nextPressed) return 'next';
  if (!video.duration || !isFinite(video.duration)) return null;
  if (upNextShowing({ ended: video.ended, time: video.currentTime, duration: video.duration, creditsAt: s.creditsAt, creditsGuess: s.creditsGuess })) return 'credits';
  if (video.duration - video.currentTime < 90) return 'end';
  return video.currentTime / video.duration >= FINISHED_SHARE ? 'most' : null;
}
// Activity (the owner's page): how a sitting ended when it didn't finish: where they left it, or that it never got going
// (closed while it was still loading, or before pressing play). Finished ones are logged with the progress save.
function reportPlayerExit(s) {
  if (!s || s.exitReported || (plainMedia(s) && s.kind !== 'part') || !s.openedAt) return;
  s.exitReported = true;
  const ref = progressRef(s);
  const loaded = Boolean(s.loadedAt);
  // Live TV and finished videos get no exit line; this only ends their "Watching now". Nor does the same video carrying on
  // from another file (the finished download after Play now, another version, a step down): nobody stopped watching.
  if (s.live || s.carriesOn || (loaded && s.ready && finishedWhy(s))) {
    api('/api/activity/exit', { ...jsonPost({ ref, only: 'stop' }), keepalive: true }).catch(() => {});
    return;
  }
  const duration = isFinite(video.duration) && video.duration > 0 ? video.duration : null;
  api('/api/activity/exit', { ...jsonPost({ ref, kind: s.kind, id: mediaId(s), about: watchAbout(s), loaded,
    ...(loaded ? { time: video.currentTime || 0, duration, skipped: skippedOf(s) || undefined }
      : { waited: Math.round((Date.now() - s.openedAt) / 1000), why: s.ready ? 'ready' : 'loading' }) }), keepalive: true }).catch(() => {});
  // medialog: a film closed in its last 30 minutes counts as watched there (the server decides), with the rating popup
  if (loaded && s.ready && duration && s.season == null && !s.medialogSettled) {
    s.medialogSettled = true;
    medialogUI.settle(watchAbout(s), { time: video.currentTime || 0, duration, closing: true });
  }
}
// pulse: how each sitting went (time to the first frame, stalls, errors), reported for House → Pulse (pulse-beacon.js).
const playbackPulse = createPlaybackPulse({ video, facts: (s) => ({
  kind: s.kind, id: mediaId(s), about: watchAbout(s), quality: s.videoBridge?.quality || s.quality, served: s.browserName, fit: Boolean(s.speedNote), live: Boolean(s.live), room: Boolean(party),
  cast: Boolean(onTvVersion || video.webkitCurrentPlaybackTargetIsWireless || video.remote?.state === 'connected'),
  pressedAt: readyRun?.handed ? readyRun.since : null }) });
// "Loaded" for Activity: the picture actually started moving once (metadata alone can still hang on buffering).
video.addEventListener('playing', () => {
  if (current && !current.loadedAt) current.loadedAt = Date.now();
  if (current && current.startPos == null) current.startPos = video.currentTime; // where this sitting began (resume point)
});

// Watch time for Wrapped and Popular on Lilin: seconds the video really played (not seeking,
// not paused, not a tab asleep in the background), sent with each progress save.
let playedSince = 0, playTick = null;
function countPlayed() {
  const now = Date.now();
  if (playTick != null && !video.paused && !video.seeking) {
    const dt = (now - playTick) / 1000;
    if (dt > 0 && dt < 3) {
      playedSince += dt;
      if (current) current.playedMedia = (current.playedMedia || 0) + dt * (video.playbackRate || 1);
    }
  }
  playTick = video.paused ? null : now;
}
// Activity: how much of the video they jumped past this sitting. The position moved further than the video played
// (media seconds, so 2x speed isn't a skip); rewinds count against it. Whole seconds, 0 when nothing was skipped.
// Getting back to the resume point (by hand, when the start there didn't take) isn't a skip: the count starts at the
// furthest of where the video began and where they had already got to.
function skippedOf(s) {
  if (!s || s.startPos == null || party || !isFinite(video.currentTime)) return 0; // a watch party follows the host
  countPlayed();
  return Math.max(0, Math.round(video.currentTime - Math.max(s.startPos, s.resumeTarget || 0) - (s.playedMedia || 0)));
}
// The resume point / a version switch's spot. Some sources ignore a seek this early (Chrome on a big MKV that
// just arrived, a stream still starting): if the video starts playing near the beginning anyway, it's sent
// there again, twice at most, unless they moved the playhead themselves meanwhile.
function resumeAt(session, target) {
  if (!(target > 0) || current !== session) return;
  session.resumeTarget = target;
  session.resumeTries = 0;
  try { video.currentTime = target; } catch { /* not seekable yet: the checks below try again */ }
}
function checkResume() {
  const s = current;
  if (!s?.resumeTarget || party || s.resumeTries >= 2 || s.resumeSettled) return;
  if (Math.abs(video.currentTime - s.resumeTarget) < 15) { s.resumeSettled = true; return; }
  if (video.currentTime > 60) { s.resumeSettled = true; return; } // somewhere else on purpose
  s.resumeTries++;
  try { video.currentTime = s.resumeTarget; } catch { /* next event */ }
}
for (const ev of ['playing', 'canplay']) video.addEventListener(ev, checkResume);
const watchAbout = (f) => ({ titleKey: titleKeyOf(f.season == null && f.tmdbId ? { tmdbId: f.tmdbId } : f) || undefined,
  title: f.filmTitle || f.canonicalTitle || f.title || f.name || '', season: f.season ?? null, episode: f.episode ?? null });

const mediaId = (f) => (f.kind === 'lib' || f.kind === 'part' ? f.id || f.key : f.hash || f.key);
// Clips and note videos play in the player's plain mode: no subtitles, audio choices, casting,
// Watch Together, Up next or resume points.
// A video still downloading (Play now) plays the same way until the finished file is there, but keeps its resume point.
function plainMedia(f) { return f?.kind === 'clip' || f?.kind === 'note' || f?.kind === 'part' || f?.kind === 'moment'; } // moment: friends
const sourceIsCurrent = (f) => Boolean(f) && (f.hlsPlayer ? true : video.currentSrc === f.sourceUrl);

// ---- subtitles ----
// ---------- AirPlay / Chromecast from the browser ----------
// Safari hands the video URL to the Apple TV, which then streams straight from the server
// (full quality; the phone just acts as a remote). Signed /play/ links make that possible
// through Cloudflare Access. Chrome on Android does the same with Chromecast.
const airplayBtn = $('#airplay-btn');
const hasAirPlay = 'WebKitPlaybackTargetAvailabilityEvent' in window;
const hasRemotePlayback = !hasAirPlay && 'remote' in HTMLMediaElement.prototype;
const canCastFromBrowser = hasAirPlay || hasRemotePlayback;
let remoteWatchId = null;
let onTvVersion = false;   // AirPlay is playing the TV version (original audio)
// Subtitles on the TV: AirPlay plays only what's in the stream and Chromecast gets just the video URL, so with
// subtitles on the TV plays a live stream with them burned in. { lang, restore }: restore = what played before
// (Chromecast; AirPlay goes back through onWireless like the TV version does).
let burnedOnTv = null;
let castWatch = null;
let castGeneration = 0;

airplayBtn.setAttribute('aria-label', hasAirPlay ? 'AirPlay' : T('Cast to a TV'));
airplayBtn.addEventListener('click', () => {
  airplayBtn.classList.remove('is-hint');
  if (hasAirPlay) video.webkitShowPlaybackTargetPicker();
  else if (hasRemotePlayback) castFromChrome();
});
if (hasAirPlay) {
  video.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => {
    airplayBtn.hidden = Boolean(party) || e.availability !== 'available';
  });
  video.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => onWireless(video.webkitCurrentPlaybackTargetIsWireless));
}
if (hasRemotePlayback) {
  video.remote.addEventListener('connect', () => onWireless(true));
  video.remote.addEventListener('disconnect', () => onWireless(false));
}

function watchCastTargets() {
  if (!hasRemotePlayback || !current) return; // Safari reports availability through its own event
  const session = current;
  const token = castWatch = {};
  video.remote.watchAvailability((available) => {
    if (current === session && castWatch === token) airplayBtn.hidden = Boolean(party) || !available;
  }).then((id) => {
    if (current !== session || castWatch !== token) video.remote.cancelWatchAvailability(id).catch(() => {});
    else remoteWatchId = id;
  }).catch(() => { if (current === session && castWatch === token) airplayBtn.hidden = true; });
}

function resetCasting() {
  castGeneration++;
  burnedOnTv = null;
  castWatch = null;
  airplayBtn.hidden = true;
  airplayBtn.classList.remove('is-hint');
  if (hasRemotePlayback && remoteWatchId != null) video.remote.cancelWatchAvailability(remoteWatchId).catch(() => {});
  remoteWatchId = null;
  onTvVersion = false;
}

// Only the current source may restore its position. Replacing a source removes the previous
// metadata continuation, including AirPlay and audio-fix swaps still waiting for metadata.
let sourceMetadataHandler = null;
function setPlayerSource(url, session, onMetadata) {
  if (current !== session) return;
  if (sourceMetadataHandler) video.removeEventListener('loadedmetadata', sourceMetadataHandler);
  session.ready = false;
  session.hlsSourceUrl = null;
  const expected = session.sourceUrl = new URL(url, location.href).href;
  const handler = () => {
    if (sourceMetadataHandler !== handler || current !== session || video.currentSrc !== expected || video.readyState < 1) return;
    video.removeEventListener('loadedmetadata', handler);
    sourceMetadataHandler = null;
    session.ready = true;
    onMetadata?.();
    followCarriedAudio();
    updateUpNext();
  };
  sourceMetadataHandler = handler;
  video.addEventListener('loadedmetadata', handler);
  dropBridge(session);
  video.src = url;
}

// A stream played through hls.js has no plain URL on the video element, so the check above doesn't apply.
function setHlsSource(hls, url, session, onMetadata) {
  if (current !== session) return;
  if (sourceMetadataHandler) video.removeEventListener('loadedmetadata', sourceMetadataHandler);
  session.ready = false;
  session.sourceUrl = null;
  session.hlsSourceUrl = url; // currentSrc is a blob, keep the signed playlist for renewal
  const handler = () => {
    if (sourceMetadataHandler !== handler || current !== session || video.readyState < 1) return;
    video.removeEventListener('loadedmetadata', handler);
    sourceMetadataHandler = null;
    session.ready = true;
    onMetadata?.();
    followCarriedAudio();
    updateUpNext();
  };
  sourceMetadataHandler = handler;
  video.addEventListener('loadedmetadata', handler);
  hls.loadSource(url);
  hls.attachMedia(video);
}

// startLoad resumes segment downloads. It cannot recover an initial manifest that never loaded.
// Once hls.js has exhausted its own playlist retries, let the player reconnect or roll back the swap.
function watchStreamErrors(Hls, hls, session) {
  let recoveries = 0;
  hls.on(Hls.Events.ERROR, (_, data) => {
    if (!data.fatal || current !== session || session.hlsPlayer !== hls || session.abort.signal.aborted) return;
    const details = Hls.ErrorDetails;
    const manifestFailed = data.details && [details.MANIFEST_LOAD_ERROR, details.MANIFEST_LOAD_TIMEOUT,
      details.MANIFEST_PARSING_ERROR, details.MANIFEST_INCOMPATIBLE_CODECS_ERROR].includes(data.details);
    if (!manifestFailed && recoveries++ < 3) {
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) return hls.startLoad();
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
    }
    video.dispatchEvent(new CustomEvent('error', { detail: { hls } }));
  });
}

function capturePlayback(session = current) {
  if (!session?.ready && session?.sourceSnapshot) return { ...session.sourceSnapshot };
  return { url: video.currentSrc || video.src, time: video.currentTime || 0, playing: !video.paused && !video.ended,
    hlsSourceUrl: session?.hlsSourceUrl, quality: session?.quality,
    muted: video.muted, volume: video.volume, rate: video.playbackRate || 1 };
}
function restorePlayback(snapshot) {
  if (Number.isFinite(snapshot.time)) video.currentTime = Math.max(0, Math.min(snapshot.time, Number.isFinite(video.duration) ? Math.max(0, video.duration - .05) : snapshot.time));
  video.muted = snapshot.muted;
  if (canSetVolume) video.volume = snapshot.volume;
  video.playbackRate = snapshot.rate;
  applySubModes();
  if (party) { party.endSwap(); party.pulse(); party.sync(); }
  else if (snapshot.playing) video.play().catch(() => {});
  else video.pause();
}
function swapSource(url, onReady) {
  const session = current;
  if (!session) return;
  const snapshot = session.sourceSnapshot = capturePlayback(session);
  party?.beginSwap();
  setPlayerSource(url, session, () => {
    session.sourceSnapshot = null;
    restorePlayback(snapshot);
    onReady?.();
  });
}

// ---- live audio bridge ----
// A language the browser can't switch to by itself needs a one-language copy of the video, which takes minutes
// for a film. Meanwhile the live phone stream (phone-stream.js) plays that language from the same spot, starting
// in a second or two; the player moves to the full-quality copy once it's there. Safari plays HLS itself, other
// browsers through hls.js. session.bridge = { url, hls, track } while it plays.
const appleHls = () => playsHls() && 'webkitShowPlaybackTargetPicker' in video;
function bridgeAvailable() { return appleHls() || 'MediaSource' in window || 'ManagedMediaSource' in window || playsHls(); }
function dropBridge(session) {
  const bridge = session?.bridge;
  if (!bridge) return;
  session.bridge = null;
  if (!bridge.hls) return;
  if (session.hlsPlayer === bridge.hls) session.hlsPlayer = null;
  try { bridge.hls.destroy(); } catch { /* already gone */ }
}
async function attachBridge(session, url, onMetadata, valid = () => true) {
  const Hls = appleHls() ? null : await loadHls().catch(() => null);
  if (current !== session || !valid()) return false;
  if (!session.bridgeCleanup) {
    session.bridgeCleanup = true;
    session.abort.signal.addEventListener('abort', () => dropBridge(session), { once: true });
  }
  if (Hls?.isSupported()) {
    dropLiveAudio(session);
    dropBridge(session);
    const hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 60 });
    session.bridge = { url, hls, track: null };
    session.hlsPlayer = hls;
    watchStreamErrors(Hls, hls, session);
    setHlsSource(hls, url, session, onMetadata);
    return true;
  }
  if (!playsHls()) return false;
  setPlayerSource(url, session, onMetadata);
  session.bridge = { url, hls: null, track: null };
  return true;
}
// The live stream picked for a slow connection (fitToConnection) on a browser without its own HLS: through hls.js.
// No hls.js: the file as it is, as before.
async function attachStream(session, url, onMetadata, f) {
  const Hls = await loadHls().catch(() => null);
  if (current !== session) return;
  if (!Hls?.isSupported()) {
    try {
      const link = await api(`/api/play-link?kind=${f.kind}&id=${encodeURIComponent(mediaId(f))}&variant=${baseVariant()}&quality=original`, { signal: session.abort.signal });
      session.quality = 'original';
      setPlayerSource(link.url, session, onMetadata);
    } catch (error) { if (current === session && error.name !== 'AbortError') showPlayerError(error.message, { title: T('Couldn’t start this video') }); }
    return;
  }
  const hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 60 });
  session.hlsPlayer = hls;
  session.abort.signal.addEventListener('abort', () => { try { hls.destroy(); } catch { /* gone */ } }, { once: true });
  watchStreamErrors(Hls, hls, session);
  setHlsSource(hls, url, session, onMetadata);
}
// A quality switch (the Quality menu, a room step-down) at the same spot. A live stream goes through hls.js where the
// browser has no HLS of its own; the file, or a stream on Safari, straight onto the video element. hls.js from an
// earlier switch goes first, after the spot is taken (detaching it rewinds the video).
async function swapQualitySource(session, link, onReady) {
  const viaHlsJs = link.ext === 'm3u8' && !playsHls();
  const Hls = viaHlsJs ? await loadHls().catch(() => null) : null;
  if (current !== session) return;
  if (viaHlsJs && !Hls?.isSupported()) throw new Error(T('This browser can’t play the lighter stream.'));
  const snapshot = session.sourceSnapshot = capturePlayback(session);
  party?.beginSwap();
  const old = session.hlsPlayer && session.hlsPlayer !== session.bridge?.hls ? session.hlsPlayer : null;
  if (old) { session.hlsPlayer = null; try { old.destroy(); } catch { /* gone */ } }
  const done = () => { session.sourceSnapshot = null; restorePlayback(snapshot); onReady?.(); };
  if (!viaHlsJs) { setPlayerSource(link.url, session, done); return; }
  dropBridge(session);
  const hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 60 });
  session.hlsPlayer = hls;
  session.abort.signal.addEventListener('abort', () => { try { hls.destroy(); } catch { /* gone */ } }, { once: true });
  watchStreamErrors(Hls, hls, session);
  setHlsSource(hls, link.url, session, done);
}
// A destroyed hls.js player revokes its blob. Reopen its playlist to recover the previous audio.
function restoreAudioSource(session, snapshot, bridge) {
  session.sourceSnapshot = snapshot;
  session.quality = snapshot.quality;
  party?.beginSwap();
  const valid = () => current === session && session.sourceSnapshot === snapshot;
  const back = () => { session.sourceSnapshot = null; restorePlayback(snapshot); $('#player-error').hidden = true; };
  if (bridge) {
    attachBridge(session, bridge.url, back, valid).then((ok) => { if (ok && session.bridge) session.bridge.track = bridge.track; });
  } else if (snapshot.hlsSourceUrl) {
    attachLiveAudio(session, snapshot.hlsSourceUrl, back, valid).catch(() => false).then(ok => {
      if (!ok && valid()) showPlayerError(T('This browser can’t play the lighter stream.'));
    });
  } else {
    dropLiveAudio(session);
    setPlayerSource(snapshot.url, session, back);
  }
}

// AirPlay/Chromecast ended and the video carries on here. The connection is only checked when Play is pressed, so
// what the TV streamed kept playing on the device even when its connection can't carry it (floreo 12-10: the 4K copy
// on an iPad at 13 Mbps froze 32 times in five minutes). Test again (the TV no longer shares the line) and, like
// Play would, move to the version or live stream that fits, at the same second. True when it reloaded.
async function refitAfterCast(session, generation) {
  if (session.kind !== 'lib' || party || session.live || session.speedStream || phoneQuality(session) || session.manual) return false;
  const stale = () => current !== session || generation !== castGeneration;
  const mbps = await measureSpeed({ force: true }).catch(() => null);
  if (!mbps || stale()) return false;
  const fitted = await fitToConnection(session.origin || session).catch(() => null);
  if (!fitted || stale() || (fitted.id === session.id && !fitted.speedStream)) return false;
  const at = video.currentTime || 0;
  saveProgress(true);
  await loadPlayerMedia({ ...fitted, wanted: session.wanted || session.origin || session }, { fitted: true, startAt: at });
  return true;
}
const castBurnLang = () => (ccActive && ccActive !== 'und' ? ccActive : null);
const canBurnForTv = (s) => Boolean(s) && ['lib', 'dl'].includes(s.kind) && !s.live && !party;
const burnedTvLink = (session, lang) => api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=tv&sub=${encodeURIComponent(lang)}`);
const TV_FILES = ['mp4', 'm4v', 'mov'];

function playBurned(session, link, lang, restore = null) {
  swapSource(link.url, () => refreshAudioMetadata(session, true));
  burnedOnTv = { lang, restore };
  renderCues();
}
function leaveBurned(session) {
  const restore = burnedOnTv?.restore;
  burnedOnTv = null;
  onTvVersion = false;
  renderCues();
  if (restore && current === session) swapSource(restore, () => refreshAudioMetadata(session, true));
  renderAudioControls();
}

// Chrome's cast button: the source can't change once casting (that ends the cast), so with subtitles on, the burned
// stream goes in first and the cast picker opens on it. Only for a plain file playing (not through hls.js).
async function castFromChrome() {
  const session = current;
  const lang = castBurnLang();
  const burnable = lang && canBurnForTv(session) && !session.hlsPlayer && session.sourceUrl && playsHls();
  if (!burnable) {
    if (lang && canBurnForTv(session)) toast(T('This browser can’t send the subtitles along. Use Play on TV or Safari for subtitles on the TV.'));
    video.remote.prompt().catch(() => { /* dismissed */ });
    return;
  }
  let link;
  try { link = await burnedTvLink(session, lang); }
  catch (err) { toast(err.message); video.remote.prompt().catch(() => {}); return; }
  if (current !== session) return;
  playBurned(session, link, lang, session.sourceUrl);
  // The cast picker wants the new source loaded (the tap still counts for a few seconds).
  await new Promise((resolve) => { video.addEventListener('loadedmetadata', resolve, { once: true }); setTimeout(resolve, 2500); });
  try { await video.remote.prompt(); }
  catch (err) {
    if (current !== session || !burnedOnTv || video.remote.state === 'connected') return;
    leaveBurned(session);
    if (err?.name === 'NotSupportedError') toast(T('The TV couldn’t take the stream with subtitles. Tap cast again to send it without them.'));
  }
}

// Subtitles picked or turned off while casting: AirPlay switches streams at the same spot; Chromecast can't.
async function followSubsOnTv(session) {
  if (!castingNow() || !canBurnForTv(session)) return;
  const lang = castBurnLang();
  if (lang === (burnedOnTv?.lang || null)) return;
  if (!hasAirPlay) { toast(T('Cast again to change the subtitles on the TV.')); return; }
  const generation = castGeneration;
  try {
    if (lang) {
      const link = await burnedTvLink(session, lang);
      if (current !== session || generation !== castGeneration) return;
      playBurned(session, link, lang);
      onTvVersion = true;
    } else {
      let link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=tv`);
      const tv = TV_FILES.includes(link.ext);
      if (!tv) link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${browserVariant()}`);
      if (current !== session || generation !== castGeneration) return;
      swapSource(link.url, () => refreshAudioMetadata(session, true));
      burnedOnTv = null;
      onTvVersion = tv;
      renderCues();
    }
    renderAudioControls();
  } catch (err) { if (current === session) toast(err.message); }
}

async function onWireless(on) {
  const generation = ++castGeneration;
  if (on && party) { leaveWatchRoom(); toast(T('Left Watch Together: casting is not synchronized.')); }
  const session = current;
  if (!session) return;
  if (on) cancelAudioIntent(session);
  renderAudioControls();
  renderQualityMenu();
  const note = $('#player-note');
  if (on) {
    note.textContent = T('Playing on your TV. The controls here work as a remote.');
    note.hidden = false;
  } else if (note.textContent.startsWith(T('Playing on your TV'))) {
    note.hidden = true;
  }
  // Chromecast with subtitles burned in: back to what played before.
  if (!on && burnedOnTv?.restore) { leaveBurned(session); return; }
  // Back on this device: the version the TV played may be too heavy here (refitAfterCast reloads the lighter one).
  if (!on && await refitAfterCast(session, generation)) { onTvVersion = false; burnedOnTv = null; renderCues(); return; }
  if (current !== session || generation !== castGeneration) return;
  // AirPlay with subtitles on: the TV gets them burned in (it can't show the page's own track).
  if (hasAirPlay && on && castBurnLang() && canBurnForTv(session)) {
    try {
      const link = await burnedTvLink(session, castBurnLang());
      if (current !== session || generation !== castGeneration) return;
      playBurned(session, link, castBurnLang());
      onTvVersion = true;
      renderAudioControls();
      return;
    } catch (err) { toast(err.message); /* the TV version without subtitles, below */ }
  }
  // With AirPlay, switch to the TV version so the TV gets the original surround audio.
  // (Chromecast keeps the current version: changing the source would end the cast.)
  if (!hasAirPlay || on === onTvVersion) return;
  try {
    const link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${on ? 'tv' : browserVariant()}`);
    if (current !== session || generation !== castGeneration) return;
    const tvCanPlay = TV_FILES.includes(link.ext);
    if (on && (!tvCanPlay || link.name === session.browserName)) return; // nothing better to send
    swapSource(link.url, () => refreshAudioMetadata(session, true));
    onTvVersion = on;
    if (!on && burnedOnTv) { burnedOnTv = null; renderCues(); }
    renderAudioControls();
  } catch { /* keep playing the current version */ }
}

const ccBtn = $('#cc-btn');
const ccMenu = $('#cc-menu');
let ccLangs = [];
let ccActive = null;
// The forced track ("en-x-forced": only the lines spoken in another language, and signs), shown while
// subtitles are off, so a scene in Spanish still gets its English lines.
let ccForced = null;
const isForcedTrack = (t) => /-x-forced$/.test(t.language || '');
let subtitleGeneration = 0;
try { localStorage.removeItem('subs:second'); } catch { /* blocked */ } // the second language is gone: one language at a time

// Subtitles are drawn by the page (#player-subs) rather than the browser, so they stay inside the
// picture and move up out of the way while the controls are showing. The track runs in 'hidden'
// mode for that: its cues load and change, but the browser draws nothing. Where the page can't
// draw (iOS's own fullscreen player, picture-in-picture) the browser draws them instead.
const subsEl = $('#player-subs');
let nativeSubs = false;
let subTrack = null;

// One subtitle track is ever on: the chosen language, or with subtitles off the forced track.
// Lilin's subtitles all come from its own <track> elements. A file can also carry subtitle tracks
// inside it (mp4 mov_text); iOS's fullscreen player lists those with the same language, so turning on
// "en" there drew every line twice. Tracks from inside the file stay off.
const ownTracks = () => new Set([...video.querySelectorAll('track')].map((el) => el.track));
const isInFileSubs = (t, own) => (t.kind === 'subtitles' || t.kind === 'captions') && !own.has(t);
function applySubModes() {
  subTrack = null;
  const own = ownTracks();
  const want = ccActive || ccForced || null;
  // Exactly one track draws. Should two of ours ever carry the wanted language (a copy left behind by a reload
  // or a quick re-pick), the newest wins and the other stays off, so no line can show twice.
  let chosen = null;
  for (const t of video.textTracks) if (want && t.kind === 'subtitles' && !isInFileSubs(t, own) && t.language === want) chosen = t;
  for (const t of video.textTracks) {
    if (isInFileSubs(t, own)) { if (own.size && t.mode !== 'disabled') t.mode = 'disabled'; continue; }
    if (t.kind !== 'subtitles') continue;
    const on = t === chosen;
    if (party && on) offsetCues(t, party.offsets[t.language] || 0);
    const mode = on ? (nativeSubs ? 'showing' : 'hidden') : 'disabled';
    if (t.mode !== mode) t.mode = mode;
    if (on && !nativeSubs) subTrack = t;
  }
  if (subTrack) subTrack.oncuechange = renderCues;
  renderCues();
}

// Signs (on-screen text the server marked: cue id "sign", srtToVtt) show at the top, dialogue at the bottom, always.
// Nothing else can move a line up: a file's own `line:0`, an old cached copy (2026-12-08: misread fonts sent dialogue
// to the top). Oliver 2026-12-16: signs and dialogue stacked at the bottom were hard to read.
const cueAtTop = (c) => c?.id === 'sign';

// A cue broken into three or more short lines stacks up tall and narrow. Its line breaks become
// spaces (a dialogue line starting with "-" keeps its own line) and the text wraps across the width.
function widenCue(node) {
  const texts = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode);
  const all = texts.map((t) => t.data).join('');
  if (all.trim().split('\n').length < 3) return;
  let at = 0;
  for (const t of texts) {
    const start = at;
    at += t.data.length;
    t.data = t.data.replace(/\n/g, (m, i) => (/^\s*[-\u2010-\u2014]/.test(all.slice(start + i + 1)) ? m : ' '));
  }
}

function renderCues() {
  const [top, bottom] = subsEl.children;
  const cues = !burnedOnTv && subTrack?.activeCues ? [...subTrack.activeCues] : []; // burned into the stream already
  const draw = (list) => list.map((c) => {
    const text = h('span');
    if (typeof c.getCueAsHTML === 'function') text.append(c.getCueAsHTML()); // <i>, <b> and friends; never parsed as page HTML
    else text.textContent = c.text;
    widenCue(text);
    return h('div', { class: 'sub-cue' }, text);
  });
  top.replaceChildren(...draw(cues.filter(cueAtTop)));
  bottom.replaceChildren(...draw(cues.filter((c) => !cueAtTop(c))));
}

// iOS's own fullscreen player picks captions itself and often lands on "Auto", which hides
// subtitles in your own language. Re-select ours when it opens, and mirror any change the
// viewer makes there back to the CC button when it closes.
video.addEventListener('webkitbeginfullscreen', () => {
  nativeSubs = true;
  applySubModes();
  setTimeout(applySubModes, 500); // again, after the native player has applied its own choice
});
video.addEventListener('webkitendfullscreen', () => {
  const showing = [...video.textTracks].find((t) => t.kind === 'subtitles' && t.mode === 'showing' && !isForcedTrack(t));
  ccActive = showing ? showing.language : null;
  nativeSubs = inPip(); // iOS's player can hand straight over to picture in picture
  applySubModes();
  ccBtn.classList.toggle('is-on', Boolean(ccActive));
  ccMenu.querySelectorAll('.cc-item[role="menuitemradio"]').forEach((b, i) => {
    b.setAttribute('aria-checked', String(i === 0 ? !ccActive : ccLangs[i - 1]?.code === ccActive));
  });
});
// Safari can switch a track to 'showing' by itself after the page set it to 'hidden' (the default
// flag, or the iPad's own caption setting), so the browser draws the line inside the picture while the
// page draws it below: every line twice. While the page draws, put it back.
video.textTracks.addEventListener?.('change', () => {
  const own = ownTracks(), list = [...video.textTracks];
  // iOS's player can switch a track from inside the file back on next to ours: same line twice. Off
  // again, unless the viewer picked it there instead of ours (then none of ours is showing).
  if (list.some((t) => own.has(t) && t.mode === 'showing')) {
    for (const t of list) if (isInFileSubs(t, own) && t.mode === 'showing') t.mode = 'disabled';
  }
  if (nativeSubs || video.webkitDisplayingFullscreen) return; // the browser's own player draws, and the viewer may pick there
  if ([...video.textTracks].some((t) => t.kind === 'subtitles' && t.mode === 'showing')) applySubModes();
});
// Picture in picture shows the browser's own captions. iPhones report it as a presentation mode change.
for (const event of ['enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged']) {
  video.addEventListener(event, () => {
    if (video.webkitDisplayingFullscreen) return; // iOS's fullscreen player, handled above
    nativeSubs = inPip();
    applySubModes();
  });
}

function clearSubTracks() {
  subtitleGeneration++;
  video.querySelectorAll('track').forEach((t) => t.remove());
  ccActive = ccForced = null;
  ccSync = null;
  clearTimeout(ccSyncTimer);
  applySubModes();
}
// Drops the language that's on: every track of ours but the forced one (shown again while subtitles are off).
function dropFirstSub() {
  subtitleGeneration++;
  for (const t of video.querySelectorAll('track')) if (!/-x-forced$/.test(t.getAttribute('srclang') || '')) t.remove();
  ccActive = null;
  ccSync = null;
  clearTimeout(ccSyncTimer);
  applySubModes();
}
function closeCcMenu() { ccMenu.hidden = true; ccBtn.setAttribute('aria-expanded', 'false'); }
ccBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = ccMenu.hidden;
  closePlayerMenus('cc');
  ccMenu.hidden = !open;
  ccBtn.setAttribute('aria-expanded', String(open));
  if (open) (ccMenu.querySelector('[aria-checked="true"]') || ccMenu.querySelector('button'))?.focus();
});
document.addEventListener('click', (e) => { if (!ccMenu.hidden && !ccMenu.contains(e.target)) closeCcMenu(); });

function renderCcMenu(f, session, message) {
  const items = [{ code: null, name: T('Off') }, ...ccLangs];
  // Two halves: the languages scroll on the left, the look and timing of the chosen one sit on the right.
  const langs = h('div', { class: 'cc-langs' },
    h('p', { class: 'cc-col-title' }, T('Language')),
    ...items.map((l) => h('button', {
      role: 'menuitemradio', class: 'cc-item', 'aria-checked': String(ccActive === l.code),
      onclick: () => pickPlayerSub(f, session, l),
    }, l.name)),
    ...(message ? [h('p', { class: 'cc-message' }, message)] : []));
  const settings = h('div', { class: 'cc-settings' },
    h('p', { class: 'cc-col-title' }, T('Subtitle settings')),
    ...(ccActive
      ? [...subLookRows(), ...subSyncItems(f, session)]
      : [h('p', { class: 'cc-message' }, T('Pick a language to change the size, style and timing.'))]),
    ...subReportItems(f));
  ccMenu.classList.add('cc-split');
  ccMenu.replaceChildren(h('div', { class: 'cc-cols' }, langs, settings));
  ccBtn.classList.toggle('is-on', Boolean(ccActive));
}

// ---- subtitle timing ----
// The server lines downloaded subtitles up with the film in the background. While that runs the
// menu says so, and when the file changes the track is reloaded in place.
let ccSync = null;
let ccSyncTimer = null;
// A track read from a video that's still downloading has holes where the download hadn't got to yet. Jumping there
// (number keys, the seek bar) asks the server for a fresh read once the new spot has had a moment to arrive.
let ccGrowing = null;
let ccSeekTimer = null;
video.addEventListener('seeked', () => {
  const g = ccGrowing;
  if (!g || current !== g.session || g.generation !== subtitleGeneration || ccActive !== g.l.code) return;
  clearTimeout(ccSeekTimer);
  ccSeekTimer = setTimeout(() => {
    if (ccGrowing === g && !subSyncBusy(ccSync)) watchSubSync(g.f, g.session, g.l, false, g.stamp, true);
  }, 4000);
});
const SUB_SYNC_TEXT = {
  queued: T('Checking the timing…'),
  syncing: T('Checking the timing…'),
  ok: T('Timing checked: already in sync.'),
  unsure: T('Couldn’t check the timing automatically.'),
  exact: T('Made for this exact file.'),
  undone: T('Using the original timing.'),
  waiting: T('The timing is checked once the download has finished.'),
};
const subSyncBusy = (s) => s?.state === 'queued' || s?.state === 'syncing';
const fmtSubShift = (s) => `${Math.round(Math.abs(s) * 100) / 100} s ${s < 0 ? T('earlier') : T('later')}`;

function subSyncText(s) {
  if (s.state === 'failed') return T('Timing check failed: {0}', s.error || T('unknown error'));
  if (s.state === 'trusted') return s.growing ? T('From the video itself. More lines are added as it downloads.') : null;
  if (s.state !== 'synced') return SUB_SYNC_TEXT[s.state];
  if (s.replaced) return T('The first subtitles didn’t fit this video, so Lilin found ones that do.');
  return s.offset != null
    ? T('Timing fixed: lines moved {0}{1}{2}.', fmtSubShift(s.offset), s.ratio && s.ratio !== 1 ? T(', adjusted for frame rate') : '', s.parts > 1 ? T(', in {0} parts (the subtitles were made for a differently cut version)', s.parts) : '')
    : null;
}

// Manual offset: − shows lines earlier (they come after the speech), + later (they come too soon).
const NUDGES = [-1, -0.25, 0.25, 1];
function nudgeRow(manual, onNudge) {
  return h('div', { class: 'cc-nudge' },
    h('span', { class: 'cc-nudge-label' }, T('Subtitle offset'),
      h('b', {}, manual ? ` ${manual > 0 ? '+' : '−'}${Math.round(Math.abs(manual) * 100) / 100} s` : ' 0 s')),
    h('div', { class: 'cc-nudge-buttons' }, NUDGES.map((n) => h('button', {
      type: 'button', 'aria-label': T('Show subtitles {0} seconds {1}', Math.abs(n), n < 0 ? T('earlier') : T('later')), onclick: () => onNudge(n),
    }, `${n < 0 ? '−' : '+'}${Math.abs(n) === 0.25 ? '¼' : Math.abs(n)} s`))),
    h('span', { class: 'cc-nudge-hint' }, T('− earlier · + later')),
    manual ? h('button', { type: 'button', class: 'cc-nudge-reset', onclick: () => onNudge(-manual) }, T('Reset offset')) : null);
}

function subSyncItems(f, session) {
  if (party && ccActive) return [
    h('div', { class: 'cc-divider', role: 'separator' }),
    h('p', { class: 'cc-message' }, T('Only your subtitles change. Other viewers keep their own settings.')),
    nudgeRow(party.offsets[ccActive] || 0, (seconds) => {
      party.offsets[ccActive] = Math.round(((party.offsets[ccActive] || 0) + seconds) * 1000) / 1000;
      applySubModes(); renderCcMenu(f, session);
    }),
  ];
  const s = ccSync;
  if (!ccActive || !s) return [];
  const text = subSyncText(s);
  const lang = ccLangs.find((l) => l.code === ccActive);
  const action = (label, act) => h('button', { class: 'cc-item cc-action', onclick: () => subSyncAction(f, session, lang, act) }, label);
  return [
    h('div', { class: 'cc-divider', role: 'separator' }),
    text && h('p', { class: 'cc-message' }, text),
    !subSyncBusy(s) && nudgeRow(s.manual || 0, (n) => subSyncNudge(f, session, lang, n)),
    s.canUndo && s.offset != null && action(T('Undo timing fix'), 'undo'),
    s.canSync && action(['synced', 'ok', 'unsure'].includes(s.state) ? T('Check timing again') : T('Fix timing'), 'sync'),
  ].filter(Boolean);
}

// ---- subtitle reports (/api/ideas with kind 'subs', src/ideas.js) ----
// Anyone can tell the owner the subtitles are off: pick what's wrong, add a few words if they like.
// It lands under Bugs in House → Ideas with the title, language, timing state and the moment it was sent.
const SUB_ISSUES = () => [['sync', T('Out of sync')], ['wrong', T('Wrong or bad lines')], ['missing', T('Lines missing')], ['language', T('Wrong language')], ['other', T('Other')]];
const subReport = { open: false, issue: null, text: '', sending: false, key: '' };
function subReportItems(f) {
  const key = `${f.kind}:${mediaId(f)}`;
  if (subReport.key !== key) Object.assign(subReport, { open: false, issue: null, text: '', sending: false, key });
  if (!subReport.open) {
    return [h('div', { class: 'cc-divider', role: 'separator' }),
      h('button', { type: 'button', class: 'cc-item cc-action cc-report-open', onclick: (e) => { e.stopPropagation(); subReport.open = true; renderCcMenu(f, current); ccMenu.querySelector('.sub-report-issue')?.focus(); } },
        icon('flag'), T('Report a subtitle problem'))];
  }
  const text = h('textarea', { class: 'sub-report-text', rows: '2', maxlength: '1000', placeholder: T('Anything else? (optional)'), 'aria-label': T('Describe the problem (optional)') });
  text.value = subReport.text;
  const send = h('button', { type: 'submit', class: 'sub-report-send', disabled: subReport.sending || !subReport.issue }, T('Send report'));
  text.addEventListener('input', () => { subReport.text = text.value; });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
  const issues = h('div', { class: 'sub-report-issues', role: 'radiogroup', 'aria-label': T('What’s wrong?') },
    SUB_ISSUES().map(([k, label]) => {
      const b = h('button', { type: 'button', role: 'radio', class: 'sub-report-issue', 'aria-checked': String(subReport.issue === k) }, label);
      b.addEventListener('click', () => {
        subReport.issue = k;
        issues.querySelectorAll('.sub-report-issue').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        send.disabled = subReport.sending;
      });
      return b;
    }));
  const form = h('form', { class: 'sub-report' },
    h('p', { class: 'sub-report-title' }, T('What’s wrong?')), issues, text,
    h('div', { class: 'sub-report-actions' },
      h('button', { type: 'button', class: 'cc-nudge-reset', onclick: () => { subReport.open = false; renderCcMenu(f, current); } }, T('Cancel')), send));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (subReport.sending || !subReport.issue) return;
    subReport.sending = true; send.disabled = true;
    const s = party ? null : ccSync;
    const lang = ccLangs.find((l) => l.code === ccActive);
    const sync = [s?.state, s?.offset != null ? `auto ${s.offset} s` : '', s?.manual ? `manual ${s.manual} s` : '', s?.replaced ? 'replaced' : '',
      party && ccActive && party.offsets[ccActive] ? `party offset ${party.offsets[ccActive]} s` : ''].filter(Boolean).join(', ');
    try {
      const r = await api('/api/ideas', jsonPost({ kind: 'subs', issue: subReport.issue, text: subReport.text,
        about: { title: $('#player-title').textContent, kind: f.kind, id: mediaId(f), lang: ccActive || '', langName: lang?.name || (ccActive ? ccActive : T('Off')), at: video.currentTime || 0, sync } }));
      ideasView.mine = r.mine || ideasView.mine;
      Object.assign(subReport, { open: false, issue: null, text: '' });
      toast(T('Thanks! The owner will take a look.'));
    } catch (err) { toast(err.message); }
    finally { subReport.sending = false; if (current) renderCcMenu(f, current); }
  });
  return [h('div', { class: 'cc-divider', role: 'separator' }), form];
}

// Taps are applied one after another, so quick repeated taps all count.
let nudgeChain = Promise.resolve();
function subSyncNudge(f, session, l, seconds) {
  const generation = subtitleGeneration;
  nudgeChain = nudgeChain.then(async () => {
    if (current !== session || generation !== subtitleGeneration || ccActive !== l.code) return;
    try {
      const result = await api('/api/subs/sync', jsonPost({ kind: f.kind, id: mediaId(f), lang: l.code, action: 'shift', seconds }));
      if (current !== session || generation !== subtitleGeneration || ccActive !== l.code) return;
      ccSync = result;
      reloadSubTrack(l);
      renderCcMenu(f, session);
    } catch (err) { if (current === session && generation === subtitleGeneration && ccActive === l.code) toast(err.message); }
  });
}

async function subSyncAction(f, session, l, act) {
  const generation = subtitleGeneration;
  try {
    const result = await api('/api/subs/sync', jsonPost({ kind: f.kind, id: mediaId(f), lang: l.code, action: act }));
    if (current !== session || generation !== subtitleGeneration || ccActive !== l.code) return;
    ccSync = result;
    if (act === 'undo') { reloadSubTrack(l); }
    renderCcMenu(f, session);
    if (subSyncBusy(ccSync)) watchSubSync(f, session, l, true);
  } catch (err) { if (current === session && generation === subtitleGeneration && ccActive === l.code) toast(err.message); }
}

async function watchSubSync(f, session, l, wasBusy = false, lastStamp = null, seek = false) {
  const generation = subtitleGeneration;
  clearTimeout(ccSyncTimer);
  let s;
  try { s = await api(`/api/subs/sync?kind=${f.kind}&id=${encodeURIComponent(mediaId(f))}&lang=${l.code}${seek ? '&seek=1' : ''}`); } catch { return; }
  if (current !== session || generation !== subtitleGeneration || ccActive !== l.code) return;
  ccSync = s;
  ccGrowing = s.growing ? { f, session, l, generation, stamp: s.stamp } : null;
  // Read from a video that's still downloading: the server reads it again now and then; the track follows.
  const grew = lastStamp && s.stamp && s.stamp !== lastStamp;
  if (!subSyncBusy(s) && s.growing) ccSyncTimer = setTimeout(() => watchSubSync(f, session, l, false, s.stamp), 90000);
  if (subSyncBusy(s)) {
    ccSyncTimer = setTimeout(() => watchSubSync(f, session, l, true), 3000);
  } else if (grew || (wasBusy && ['synced', 'ok'].includes(s.state))) {
    reloadSubTrack(l);
  } else if (wasBusy && s.state === 'failed') {
    toast(T('Couldn’t check the subtitle timing'));
  }
  renderCcMenu(f, session);
}

// Swaps the track for a fresh copy of the same file.
function reloadSubTrack(l) {
  const olds = [...video.querySelectorAll('track')].filter((t) => t.getAttribute('srclang') === l.code);
  if (!olds.length) return;
  const src = `${olds[0].getAttribute('src').split('?')[0]}?v=${Date.now()}`;
  const track = h('track', { kind: 'subtitles', srclang: l.code, label: l.name, src, default: true });
  for (const old of olds) old.remove();
  video.append(track);
  applySubModes();
  track.addEventListener('load', applySubModes);
}

async function setupPlayerSubs(f, session) {
  clearSubTracks();
  closeCcMenu();
  ccBtn.hidden = true;
  let data;
  try { data = await api(`/api/subs/langs?kind=${f.kind}&id=${encodeURIComponent(mediaId(f))}`); } catch { return; }
  if (current !== session) return;
  ccLangs = data.languages;
  // Foreign-language lines show by themselves while subtitles are off (and step aside when they're on).
  if (data.forced?.url && !f.live) {
    const code = `${data.forced.lang}-x-forced`;
    const track = h('track', { kind: 'subtitles', srclang: code, label: T('Foreign parts'), src: data.forced.url });
    video.append(track);
    ccForced = code;
    applySubModes();
    track.addEventListener('load', applySubModes);
  }
  if (!ccLangs.length && !data.configured) return; // nothing local and no API key
  ccBtn.hidden = false;
  renderCcMenu(f, session, ccLangs.length ? null : (data.problem || T('No subtitles found for this.')));
  // The account's language comes first: the one from Settings, which picking subtitles in any player (here or on
  // a TV) also changes, so the next episode starts with them; fetched when it isn't saved yet. Then this browser's
  // last used language when it's already saved locally (no download quota used).
  let pref = null;
  try { pref = localStorage.getItem('subs:lang'); } catch { /* blocked */ }
  const want = prefs().subLang;
  // Live TV: the language you turned on stays on when the channel moves to the next programme (fetched if need be).
  const saved = (want && ccLangs.find((l) => l.code === want)) || ccLangs.find((l) => l.code === pref && (l.saved || f.live))
    // Anime (Japanese audio) for someone who never picked subtitles: the English ones it came with.
    || (data.anime && pref == null && !want && ccLangs.find((l) => l.code === 'en' && l.saved));
  if (!saved) return;
  await pickPlayerSub(f, session, saved, { quiet: true });
}

// remember: a choice made by the viewer (not the automatic one at the start) becomes the account's subtitle
// language, so every later video, on any device, starts with it, or without subtitles after Off.
async function pickPlayerSub(f, session, l, { quiet = false, remember = !quiet, store = true } = {}) {
  if (current !== session) return;
  if (!quiet) closeCcMenu();
  // store: false: shown for a moment, never kept as this browser's language
  if (store) try { localStorage.setItem('subs:lang', l.code || ''); } catch { /* blocked */ }
  if (remember && state.me?.settings && (prefs().subLang || '') !== (l.code || '')) {
    state.me.settings.subLang = l.code || '';
    if (!l.code) api('/api/me', jsonPost({ subLang: '' })).catch(() => {}); // a language is kept by /api/subs/fetch
  }
  dropFirstSub();
  const generation = subtitleGeneration;
  if (!l.code) { renderCcMenu(f, session); followSubsOnTv(session); return; } // Off means no text at all (but the forced track's foreign lines)
  try {
    const dub = hearsDub(session);
    session.subDub = { f, dub };
    const { url, stamp, dub: dubbed } = await api('/api/subs/fetch', jsonPost({ kind: f.kind, id: mediaId(f), lang: l.code, remember, dub }));
    if (current !== session || generation !== subtitleGeneration) return;
    const track = h('track', { kind: 'subtitles', srclang: l.code, label: l.name, src: url, default: true });
    video.append(track);
    ccActive = l.code;
    applySubModes();
    followSubsOnTv(session);
    track.addEventListener('load', applySubModes);
    l.saved = true;
    renderCcMenu(f, session);
    // Read from a video that has finished downloading since: the full track replaces the partial read in a moment.
    watchSubSync(f, session, l, false, (!dubbed && stamp) || null); // dub captions: the timing check is the plain track's
  } catch (err) {
    if (current !== session || generation !== subtitleGeneration) return;
    renderCcMenu(f, session, err.message);
    if (!quiet) toast(err.message);
  }
}

// The English dub of a video whose own audio is another language (anime): its English subtitles follow the dub's
// script when the server has captions for it, not the translation of the Japanese (ebi 2026-12-14).
function hearsDub(session = current) {
  const a = session?.audio;
  const playing = a?.tracks?.find((t) => t.index === a.actual);
  const main = a?.tracks?.find((t) => t.index === a.default) || a?.tracks?.[0];
  return Boolean(playing && main && audioLanguage(playing.language) === 'en' && audioLanguage(main.language) !== 'en');
}
// Audio switched between the dub and the original while English subtitles are on: the other English track.
function followDubSubs(session = current) {
  const was = session?.subDub;
  if (!was || ccActive !== 'en' || was.dub === hearsDub(session)) return;
  const l = ccLangs.find((x) => x.code === 'en');
  if (l) pickPlayerSub(was.f, session, l, { quiet: true, remember: false, store: false });
}

// ---- audio compatibility ----
const CODEC_NAMES = { ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD', mlp: 'Dolby TrueHD' };
const CODEC_MIME = { ac3: 'ac-3', eac3: 'ec-3', opus: 'opus', flac: 'flac', vorbis: 'vorbis', alac: 'alac' };
const browserPlays = (codec) => Boolean(CODEC_MIME[codec] && video.canPlayType(`audio/mp4; codecs="${CODEC_MIME[codec]}"`));

// Extra codecs this browser can decode, reported to the server.
// Firefox (and Zen) on Windows answers yes for HEVC through the system decoder, then can't decode 10-bit
// HEVC (Main 10, most anime BD and x265 packs): it errors a few seconds in or never loads at all
// (FMA:B S01E28/29, 2026-12-13). It gets the H.264 copy like any browser without HEVC.
const playsHevc = () => !/\bFirefox\//.test(navigator.userAgent) && Boolean(video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"'));
// Browsers that play HEVC get the original HEVC video; the rest get the H.264 browser copy when there is one.
const baseVariant = () => (playsHevc() ? 'browser-hevc' : 'browser');
// While the phone-quality stream plays, follow-up links (audio choice, back from AirPlay) stay on it.
const phoneQuality = (session = current) => (['1080', '720', '480'].includes(session?.quality) ? session.quality : null);
// A computer's live stream of a file this browser can't play as it is (the server's LIVE_BROWSER_STREAMS, in place of a
// browser copy): "copy" = the picture as it is with the sound made live, "hd" = H.264 made live, up to 1080p. Like a
// phone stream, follow-up links (an audio choice, back from AirPlay) stay on it, and the audio check knows it plays.
const liveStream = (session = current) => (['copy', 'hd'].includes(session?.quality) ? session.quality : null);
function browserVariant() { const q = phoneQuality() || liveStream(); return q ? `phone${q}` : baseVariant(); }
// AV1 and VP9 play as they are where this computer decodes them smoothly at 4K, 10-bit (the browser's own answer,
// MediaCapabilities: a GPU decoder, or a fast enough CPU); elsewhere they come as a live H.264 stream. Asked once at start.
const smoothVideo = new Set();
for (const [codec, contentType] of [['av1', 'video/mp4; codecs="av01.0.12M.10"'], ['vp9', 'video/mp4; codecs="vp09.02.51.10"']]) {
  if (!navigator.mediaCapabilities?.decodingInfo || !video.canPlayType(contentType)) continue;
  navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType, width: 3840, height: 2160, bitrate: 25_000_000, framerate: 24 } })
    .then((r) => { if (r.supported && r.smooth) smoothVideo.add(codec); }, () => {});
}
const extraPlayable = () => [...Object.keys(CODEC_MIME).filter(browserPlays), playsHevc() && 'hevc', ...smoothVideo, (phoneQuality() || liveStream()) && 'phone'].filter(Boolean).join(',');

// ---- audio selection ----
const audioBtn = $('#sync-btn');
const audioMenu = $('#sync-menu');
const audioStatus = $('#audio-status');
let audioWatch = null;
let audioMenuSignature = '';
let audioRows = new Map();
let audioMessage = null;
let audioRetry = null;
const audioCasting = () => Boolean(onTvVersion || video.webkitCurrentPlaybackTargetIsWireless || video.remote?.state === 'connected');
// Casting only: in Watch Together everyone picks their own language (the host's is the room's default).
const audioSuppressed = () => audioCasting();
function closeAudioMenu() { audioMenu.hidden = true; audioBtn.setAttribute('aria-expanded', 'false'); }
function announceAudio(message) { if (audioStatus.textContent !== message) audioStatus.textContent = message; }
function audioLabel(a, index) { return audioChoices(a.tracks).find(t => t.index === index)?.label || T('Audio'); }
function renderAudioControls() {
  const a = current?.audio;
  followDubSubs(current);
  audioBtn.hidden = !a || a.tracks.length < 2 || audioSuppressed() || nativeSubs;
  if (audioBtn.hidden) closeAudioMenu();
  audioBtn.setAttribute('aria-label', a?.activeLabel ? T('Audio: {0}', a.activeLabel) : T('Audio'));
  if (!a) return;
  const choices = audioChoices(a.tracks);
  const signature = JSON.stringify([a.source, choices]);
  if (signature !== audioMenuSignature) {
    const focused = audioMenu.contains(document.activeElement) ? document.activeElement?.dataset?.audioIndex : null;
    audioMenuSignature = signature;
    audioRows = new Map();
    const rows = choices.map(track => {
      const status = h('span', { class: 'audio-row-status' });
      const button = h('button', { type: 'button', role: 'menuitemradio', class: 'cc-item', tabindex: '-1',
        'data-audio-index': track.index, onclick: () => { if (current?.audio) current.audio.ownPick = true; rememberAudioLanguage(current, track); selectAudioTrack(track.index); } }, h('span', {}, track.label), status);
      audioRows.set(track.index, { button, status });
      return button;
    });
    audioMessage = h('p', { class: 'cc-message audio-message', hidden: true });
    audioRetry = h('button', { type: 'button', role: 'menuitem', class: 'cc-item audio-retry', tabindex: '-1', hidden: true,
      onclick: () => { if (current?.audio?.failed != null) selectAudioTrack(current.audio.failed); } }, T('Retry'));
    audioMenu.replaceChildren(h('p', { class: 'audio-title' }, T('Audio')), ...rows, audioMessage, audioRetry);
    if (focused != null && !audioMenu.hidden) audioRows.get(Number(focused))?.button.focus({ preventScroll: true });
  }
  for (const [index, row] of audioRows) {
    row.button.setAttribute('aria-checked', String(index === a.actual));
    const text = index === a.pending ? a.swap ? T('Switching…') : T('Preparing…') : index === a.upgrading ? T('Up to 1080p') : '';
    if (row.status.textContent !== text) row.status.textContent = text;
  }
  const message = a.error || (a.pending != null ? a.swap ? T('Switching to {0} audio…', audioLabel(a, a.pending)) : T('Preparing {0} audio. Playback continues.', audioLabel(a, a.pending))
    : a.upgrading != null ? T('{0} audio plays at up to 1080p for now. Full quality comes back by itself in a few minutes.', audioLabel(a, a.upgrading)) : '');
  if (audioMessage.textContent !== message) audioMessage.textContent = message;
  audioMessage.hidden = !message;
  audioRetry.hidden = !a.error || a.failed == null;
}
audioBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = audioMenu.hidden;
  closePlayerMenus('audio');
  renderAudioControls();
  if (audioBtn.hidden) return;
  audioMenu.hidden = !open;
  audioBtn.setAttribute('aria-expanded', String(open));
  if (open) (audioMenu.querySelector('[aria-checked="true"]') || audioMenu.querySelector('button'))?.focus();
});
audioMenu.addEventListener('keydown', e => {
  const items = [...audioMenu.querySelectorAll('button')].filter(b => !b.hidden && !b.disabled);
  const index = items.indexOf(document.activeElement);
  const target = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
    : e.key === 'ArrowDown' ? (index + 1) % items.length : e.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : null;
  if (target != null && items.length) { e.preventDefault(); items[target].focus(); }
});
audioMenu.addEventListener('focusout', () => setTimeout(() => { if (!audioMenu.contains(document.activeElement)) closeAudioMenu(); }, 0));
document.addEventListener('click', e => { if (!audioMenu.hidden && !audioMenu.contains(e.target)) closeAudioMenu(); });

function cancelAudioIntent(session, restore = true) {
  const a = session?.audio;
  if (!a) return;
  a.generation++;
  a.abort?.abort();
  a.abort = null;
  a.pending = null;
  a.upgrading = null;
  if (a.intentUserChoice != null) a.userChoice = a.intentUserChoice;
  a.intentUserChoice = null;
  const swap = a.swap;
  a.swap = null;
  swap?.cancel(restore);
}
function recoverAudioOwnership(session, a) {
  if (a.intentUserChoice != null) a.userChoice = a.intentUserChoice;
  a.intentUserChoice = null;
  if (current === session && !a.userChoice && !audioSuppressed()) watchAudio(session, session);
}
function resetAudioSelection(session) {
  cancelAudioIntent(session, false);
  audioMenuSignature = '';
  audioRows.clear();
  closeAudioMenu();
  audioBtn.hidden = true;
  announceAudio('');
}
function installAudioMetadata(session, data, reset = false) {
  if (current !== session || !data.audioSource || !Array.isArray(data.tracks)) return;
  const tracks = data.tracks.filter(t => Number.isSafeInteger(t.index) && Number.isSafeInteger(t.audioIndex));
  let a = session.audio;
  if (!a) a = session.audio = { generation: 0, source: data.audioSource, actual: data.defaultAudio,
    tracks, default: data.defaultAudio, pending: null, failed: null, error: '', usingFallback: false, sourceMatches: true, userChoice: false };
  else if (a.source !== data.audioSource || reset) {
    const changedChoice = a.userChoice && !reset;
    cancelAudioIntent(session);
    a.source = data.audioSource;
    a.actual = changedChoice ? null : data.defaultAudio;
    a.usingFallback = changedChoice && a.usingFallback;
    a.sourceMatches = !changedChoice;
    a.error = changedChoice ? T('Audio tracks changed. Choose a track again.') : '';
    a.failed = null;
    if (!changedChoice) { a.userChoice = false; a.activeLabel = null; }
  }
  a.tracks = tracks;
  a.default = data.defaultAudio;
  if (a.actual != null) a.activeLabel = audioLabel(a, a.actual);
  renderAudioControls();
  reflectNativeAudio();
  followRoomAudio();
  followCarriedAudio();
}
// Watch Together: the host's language becomes the room's (party.state.audioLang). Everyone who hasn't picked
// their own in the menu switches to it, including people who join later; their own pick stays private.
function shareRoomAudio(a) {
  if (!party?.isHost || a.actual == null) return;
  const language = audioLanguage(a.tracks.find(t => t.index === a.actual)?.language);
  if (!language || language === (party.state.audioLang || '') || party.sharingAudio === language) return;
  const room = party;
  room.sharingAudio = language;
  room.setAudio(language).catch(() => {}).finally(() => { if (room.sharingAudio === language) room.sharingAudio = null; });
}
// A language picked on the Play now stream after its download had finished (player-partial.js): the finished file
// starts on it, once its tracks are known and it plays.
function followCarriedAudio() {
  const session = current, a = session?.audio, want = session?.carryAudio;
  if (!a || !want || !session.ready || party || a.pending != null || a.swap || audioSuppressed()) return;
  session.carryAudio = null;
  const track = a.tracks.find(t => audioLanguage(t.language) === want);
  if (track && track.index !== a.actual) { a.ownPick = true; selectAudioTrack(track.index); }
}
function followRoomAudio() {
  const session = current, a = session?.audio, want = party?.state?.audioLang;
  if (!a || !want || !session.ready || party.isHost || a.ownPick || a.pending != null || a.swap || audioSuppressed()) return;
  const track = a.tracks.find(t => audioLanguage(t.language) === want);
  if (!track || track.index === a.actual || track.index === a.followed) return;
  a.followed = track.index;
  selectAudioTrack(track.index);
}
async function refreshAudioMetadata(session, reset = false) {
  const audio = session.audio;
  const generation = audio?.generation;
  try {
    const data = await api(`/api/media/${session.kind}/${encodeURIComponent(mediaId(session))}/audio?plays=${extraPlayable()}`, { signal: session.abort.signal });
    if (current === session && session.audio === audio && audio?.generation === generation) { installAudioMetadata(session, data, reset); return true; }
  } catch { /* playback remains available */ }
  return false;
}
function reflectNativeAudio() {
  const a = current?.audio;
  if (!a || a.usingFallback || !a.sourceMatches || a.pending != null || audioSuppressed()) return;
  const mapping = nativeAudioMapping(a.tracks, video.audioTracks);
  // Safari picks the audio of a multi-language MP4 by the Mac's own language (the English dub of a Korean show)
  // instead of the file's default track, and can do it again after loading. Nobody chose that: until this source
  // has played a few seconds, keep it on the default (a few times at most); the Audio menu, a room's language and
  // an anime's dub choice still switch it afterwards.
  if (!a.userChoice && !a.ownPick && a.nativeSettled !== a.source && (a.nativeFixes || 0) < 6) {
    if (mapping) {
      const enabled = [...mapping].filter(([, track]) => track.enabled);
      if (enabled.length === 1 && enabled[0][0] !== a.default && mapping.has(a.default)) {
        a.nativeFixes = (a.nativeFixes || 0) + 1;
        const before = [...mapping].map(([, track]) => [track, track.enabled]);
        try { for (const [id, track] of mapping) track.enabled = id === a.default; } catch { /* read-only implementation */ }
        if (mapping.get(a.default).enabled) { a.actual = a.default; a.activeLabel = audioLabel(a, a.actual); renderAudioControls(); return; }
        // The browser refused: put its own pick back and show that one.
        a.nativeFixes = Infinity;
        for (const [track, enabled] of before) try { track.enabled = enabled; } catch { /* read-only implementation */ }
      }
    } else {
      const target = nativeDefaultTrack(a.tracks, a.default, video.audioTracks);
      if (target) {
        a.nativeFixes = (a.nativeFixes || 0) + 1;
        const before = [...video.audioTracks].map((track) => [track, track.enabled]);
        try { for (const track of video.audioTracks) track.enabled = track === target; } catch { /* read-only implementation */ }
        if (target.enabled) return;
        a.nativeFixes = Infinity;
        for (const [track, enabled] of before) try { track.enabled = enabled; } catch { /* read-only implementation */ }
      }
    }
  }
  if (!mapping) return;
  const enabled = [...mapping].filter(([, track]) => track.enabled);
  if (enabled.length === 1) {
    a.actual = enabled[0][0];
    a.activeLabel = audioLabel(a, a.actual);
    a.userChoice = a.actual !== a.default;
    renderAudioControls();
  }
}
video.audioTracks?.addEventListener?.('change', reflectNativeAudio);
video.addEventListener('loadedmetadata', reflectNativeAudio);
// The default-audio guard above ends once this source has really played for a few seconds.
video.addEventListener('playing', () => {
  const a = current?.audio, source = a?.source;
  if (a && a.nativeSettled !== source) setTimeout(() => { if (current?.audio === a && a.source === source && !video.paused) { reflectNativeAudio(); a.nativeSettled = source; } }, 4000);
});
for (const event of ['webkitbeginfullscreen', 'webkitendfullscreen', 'enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged']) video.addEventListener(event, () => { reflectNativeAudio(); renderAudioControls(); });
if (hasRemotePlayback) for (const event of ['connect', 'disconnect']) video.remote.addEventListener(event, () => {
  if (audioSuppressed()) cancelAudioIntent(current);
  renderAudioControls();
});
function audioPrepareDelay(signal) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, 1000);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}
function switchAudioSource(session, a, generation, link, valid) {
  return new Promise(resolve => {
    const snapshot = capturePlayback(session);
    const previous = { actual: a.actual, activeLabel: a.activeLabel, usingFallback: a.usingFallback };
    const bridge = session.bridge && { ...session.bridge };
    session.sourceSnapshot = snapshot;
    let timer, metadataReady = false;
    const cleanup = () => { clearTimeout(timer); video.removeEventListener('error', failed); video.removeEventListener('canplay', commit); };
    const restore = () => { Object.assign(a, previous); restoreAudioSource(session, snapshot, bridge); };
    const failed = () => {
      if (!valid() || a.swap !== swap) return;
      cleanup(); a.swap = null; a.upgrading = null;
      a.error = bridge?.track === link.track ? T('The full-quality version couldn’t play here, so this audio stays at up to 1080p.')
        : T('This audio couldn’t play. Restoring your previous audio.');
      a.failed = link.track; a.pending = null;
      $('#player-error').hidden = true;
      restore(); renderAudioControls(); announceAudio(a.error); resolve(false);
      recoverAudioOwnership(session, a);
    };
    const commit = () => {
      if (!metadataReady || !valid() || a.swap !== swap) return;
      cleanup(); a.swap = null; session.sourceSnapshot = null;
      a.actual = link.track; a.pending = null; a.upgrading = null; a.failed = null; a.error = ''; a.usingFallback = !link.original;
      a.intentUserChoice = null;
      a.activeLabel = audioLabel(a, a.actual);
      renderAudioControls(); announceAudio(T('{0} audio selected.', a.activeLabel)); shareRoomAudio(a); resolve(true);
    };
    const swap = { cancel: restoreSource => { cleanup(); if (restoreSource && current === session) restore(); resolve(false); } };
    a.swap = swap;
    video.addEventListener('error', failed);
    video.addEventListener('canplay', commit);
    timer = setTimeout(failed, 15000);
    party?.beginSwap();
    const ready = () => {
      if (!valid() || a.swap !== swap) return;
      metadataReady = true;
      restorePlayback(snapshot);
      if (video.readyState >= 3) commit();
    };
    // A live stream (a phone stream, or the live stream this browser gets for a file it can't play as it is) carries
    // the chosen track: through hls.js where the browser has no HLS of its own, and the session stays on that stream.
    if (link.ext === 'm3u8') {
      if (link.quality && link.quality !== session.quality && ['copy', 'hd', '1080', '720', '480'].includes(link.quality)) session.quality = link.quality;
      if (!playsHls()) {
        attachLiveAudio(session, link.url, ready, () => valid() && a.swap === swap).then((ok) => { if (!ok) failed(); }, failed);
        renderAudioControls(); return;
      }
    }
    dropLiveAudio(session);
    setPlayerSource(link.url, session, ready);
    renderAudioControls();
  });
}
function dropLiveAudio(session) {
  const old = session.hlsPlayer && session.hlsPlayer !== session.bridge?.hls ? session.hlsPlayer : null;
  if (old) { session.hlsPlayer = null; try { old.destroy(); } catch { /* gone */ } }
}
// Only the latest choice can replace the current stream, even if hls.js was still loading when it changed.
async function attachLiveAudio(session, url, onMetadata, valid) {
  const Hls = await loadHls().catch(() => null);
  if (current !== session || !valid() || !Hls?.isSupported()) return false;
  dropLiveAudio(session);
  dropBridge(session);
  const hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 60 });
  session.hlsPlayer = hls;
  session.abort.signal.addEventListener('abort', () => { try { hls.destroy(); } catch { /* gone */ } }, { once: true });
  watchStreamErrors(Hls, hls, session);
  setHlsSource(hls, url, session, onMetadata);
  return true;
}

// Plays the chosen language from the live stream (see attachBridge) while its full-quality copy is made.
// Resolves true once it plays from the same spot; on failure the previous source comes back and the wait goes on.
async function bridgeAudio(session, a, index, valid) {
  let link;
  try { link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${browserVariant()}&plays=${extraPlayable()}&audio=${index}&audioSource=${encodeURIComponent(a.source)}&bridge=1`, { signal: a.abort?.signal }); }
  catch { return false; }
  if (!valid() || !link?.url || link.track !== index) return false;
  return new Promise(resolve => {
    const snapshot = capturePlayback(session);
    const previousBridge = session.bridge && { ...session.bridge };
    session.sourceSnapshot = snapshot;
    let timer, metadataReady = false, done = false;
    const cleanup = () => { clearTimeout(timer); video.removeEventListener('error', failed); video.removeEventListener('canplay', commit); };
    const failed = () => {
      if (done) return;
      done = true; cleanup(); if (a.swap === swap) a.swap = null;
      if (valid()) restoreAudioSource(session, snapshot, previousBridge);
      resolve(false);
    };
    const commit = () => {
      if (!metadataReady || done || !valid() || a.swap !== swap || !session.bridge) return;
      done = true; cleanup(); a.swap = null; session.sourceSnapshot = null;
      session.bridge.track = index;
      a.actual = index; a.pending = null; a.upgrading = index; a.usingFallback = true; a.intentUserChoice = null;
      a.activeLabel = audioLabel(a, index);
      renderAudioControls(); announceAudio(T('{0} audio selected.', a.activeLabel)); shareRoomAudio(a);
      resolve(true);
    };
    const swap = { cancel: restoreSource => {
      if (done) return;
      done = true; cleanup();
      if (restoreSource && current === session) restoreAudioSource(session, snapshot, previousBridge);
      resolve(false);
    } };
    a.swap = swap;
    video.addEventListener('error', failed);
    video.addEventListener('canplay', commit);
    timer = setTimeout(failed, 20000);
    party?.beginSwap();
    attachBridge(session, link.url, () => {
      if (!valid() || a.swap !== swap) return;
      metadataReady = true;
      restorePlayback(snapshot);
      if (video.readyState >= 3) commit();
    }, () => valid() && a.swap === swap).then(ok => { if (!ok) failed(); }, failed);
    renderAudioControls();
  });
}
// The file changed under a bridged choice (its MP4 copy finished, say): the same language in the new file.
async function remapBridgedAudio(session, a, index) {
  const old = a.tracks.find(t => t.index === index);
  let data;
  try { data = await api(`/api/media/${session.kind}/${encodeURIComponent(mediaId(session))}/audio?plays=${extraPlayable()}`, { signal: a.abort?.signal }); } catch { return null; }
  if (!old || !data?.audioSource || data.audioSource === a.source || !Array.isArray(data.tracks)) return null;
  const tracks = data.tracks.filter(t => Number.isSafeInteger(t.index) && Number.isSafeInteger(t.audioIndex));
  const match = sameAudio(old, tracks);
  if (!match) return null;
  Object.assign(a, { source: data.audioSource, tracks, default: data.defaultAudio, actual: match.index, pending: match.index, sourceMatches: true });
  if (a.upgrading != null) a.upgrading = match.index;
  if (session.bridge) session.bridge.track = match.index;
  a.activeLabel = audioLabel(a, match.index);
  renderAudioControls();
  return match.index;
}

// Picked in the Audio menu: an anime's next episode starts on the same language (English dub or Japanese).
function rememberAudioLanguage(f, track) {
  const language = audioLanguage(track?.language);
  if (!f?.kind || !['en', 'ja'].includes(language)) return;
  api(`/api/media/${f.kind}/${encodeURIComponent(mediaId(f))}/audio-language`, jsonPost({ language })).catch(() => {});
}
async function selectAudioTrack(index) {
  const session = current, a = session?.audio;
  if (!a || audioSuppressed() || !a.tracks.some(t => t.index === index)) return;
  // Play now (still downloading): the live stream is made again with this track.
  if (a.partPick) {
    if (index === a.actual || a.pending != null) return;
    a.error = ''; a.failed = null; a.pending = index; a.swap = true;
    renderAudioControls(); announceAudio(T('Switching to {0} audio…', audioLabel(a, index)));
    const ok = await a.partPick(index);
    if (current !== session || session.audio !== a) return;
    a.pending = null; a.swap = null;
    if (ok) { a.actual = index; a.activeLabel = audioLabel(a, index); a.userChoice = index !== a.default; announceAudio(T('{0} audio selected.', a.activeLabel)); }
    else { a.error = T('This audio couldn’t play. Restoring your previous audio.'); a.failed = index; }
    renderAudioControls();
    return;
  }
  cancelAudioIntent(session);
  a.error = ''; a.failed = null;
  if (index === a.actual && session.bridge?.track !== index) {
    a.userChoice = a.usingFallback || a.actual !== a.default;
    renderAudioControls(); announceAudio(T('Audio preparation cancelled.'));
    if (!a.userChoice) watchAudio(session, session);
    return;
  }
  a.intentUserChoice = a.userChoice;
  a.userChoice = true;
  const mapping = !a.usingFallback && a.sourceMatches ? nativeAudioMapping(a.tracks, video.audioTracks) : null;
  if (mapping?.has(index)) {
    const before = [...mapping].map(([, track]) => [track, track.enabled]);
    try {
      for (const [id, track] of mapping) track.enabled = id === index;
      if (mapping.get(index).enabled && [...mapping].every(([id, track]) => track.enabled === (id === index))) {
        a.actual = index; a.activeLabel = audioLabel(a, index);
        a.intentUserChoice = null;
        renderAudioControls(); announceAudio(T('{0} audio selected.', a.activeLabel)); shareRoomAudio(a); return;
      }
    } catch { /* use the server-prepared rendition */ }
    for (const [track, enabled] of before) try { track.enabled = enabled; } catch { /* read-only implementation */ }
  }
  const generation = a.generation;
  const controller = a.abort = new AbortController();
  const valid = () => current === session && session.audio === a && a.generation === generation && !controller.signal.aborted && !audioSuppressed();
  const onBridge = session.bridge?.track === index;
  // Back to the file's own default track: that's the file itself, nothing to prepare.
  const original = index === a.default && a.sourceMatches && a.usingFallback;
  a.pending = onBridge ? null : index;
  if (onBridge) a.upgrading = index;
  renderAudioControls(); if (!onBridge) announceAudio(T('Preparing {0} audio. Playback continues.', audioLabel(a, index)));
  let retry = true, bridged = onBridge, remaps = 0;
  try {
    while (valid()) {
      let link;
      try {
        link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${browserVariant()}&plays=${extraPlayable()}${original ? '&quality=original' : `&audio=${index}&audioSource=${encodeURIComponent(a.source)}${retry ? '&audioRetry=1' : ''}`}`, { signal: controller.signal });
        if (original && link) Object.assign(link, { ready: true, original: true, track: index, audioSource: a.source });
      } catch (error) {
        if (error.status === 409 && session.bridge?.track === index && remaps++ < 2 && valid()) {
          const moved = await remapBridgedAudio(session, a, index);
          if (!valid()) return;
          if (moved != null) { index = moved; retry = true; if (a.upgrading != null) a.pending = null; continue; }
        }
        throw error;
      }
      if (!valid()) return;
      retry = false;
      if (!link.ready) {
        if (!bridged && bridgeAvailable()) { bridged = true; await bridgeAudio(session, a, index, valid); if (!valid()) return; }
        await audioPrepareDelay(controller.signal); continue;
      }
      if (link.track !== index || link.audioSource !== a.source) throw new Error(T('Audio tracks changed. Choose a track again.'));
      await switchAudioSource(session, a, generation, link, valid);
      return;
    }
  } catch (error) {
    if (!valid()) return;
    if (session.bridge?.track === index) {
      // The chosen language already plays from the live stream; only full quality didn't work out.
      a.upgrading = null; a.pending = null;
      a.error = T('The full-quality version couldn’t be made, so this audio stays at up to 1080p.'); a.failed = index;
      renderAudioControls(); announceAudio(a.error);
      return;
    }
    if (error.status === 409) {
      const refreshed = await refreshAudioMetadata(session);
      if (current !== session || session.audio !== a || (!refreshed && !valid())) return;
      a.error = T('Audio tracks changed. Choose a track again.'); a.failed = null;
    } else { a.error = error.message || T('Couldn’t prepare this audio.'); a.failed = index; }
    a.pending = null;
    renderAudioControls(); announceAudio(a.error);
    recoverAudioOwnership(session, a);
  }
}

// Polls the server while a corrected copy is made, then switches to it at the current position.
// Covers unplayable audio and automatic timing fixes. Explicit audio choices own the source.
// A copy being made: the player note becomes a small card with a title, a line of detail,
// a progress bar and a time-left estimate. percent null = still waiting in line.
function showNoteProgress(note, pace, { title, detail, percent }) {
  let card = note.querySelector('.pn-card');
  if (!card) {
    note.textContent = '';
    card = document.createElement('span');
    card.className = 'pn-card';
    card.innerHTML = '<span class="bulb-loader" aria-hidden="true"><i></i><i></i><i></i></span>'
      + '<span class="pn-title"></span><span class="pn-pct"></span><button type="button" class="pn-close">×</button><span class="pn-detail"></span>'
      + '<span class="pn-bar" aria-hidden="true"><span class="pn-fill"></span></span><span class="pn-meta"></span>';
    const close = card.querySelector('.pn-close');
    close.setAttribute('aria-label', T('Hide'));
    // Hidden for the rest of this play; the copy still gets made and switches over by itself.
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      note.hidden = true;
      if (current) current.noteClosed = true;
    });
    note.append(card);
  }
  const waiting = percent == null;
  card.classList.toggle('waiting', waiting);
  card.querySelector('.pn-title').textContent = title;
  card.querySelector('.pn-detail').textContent = detail;
  card.querySelector('.pn-pct').textContent = waiting ? '' : `${percent}%`;
  card.querySelector('.pn-fill').style.width = waiting ? '' : `${percent}%`;
  card.querySelector('.pn-meta').textContent = waiting ? T('Waiting to start…') : copyTimeLeft(pace, percent);
}

// Time left from the average pace since the first sample; blank until there is enough to go on.
function copyTimeLeft(pace, percent) {
  const now = Date.now();
  if (pace.t0 == null || percent < pace.p0) { pace.t0 = now; pace.p0 = percent; return ''; }
  const elapsed = now - pace.t0, gained = percent - pace.p0;
  if (elapsed < 8000 || gained < 1) return '';
  const mins = Math.round((100 - percent) / gained * elapsed / 60000);
  if (mins < 1) return T('Under a minute left');
  if (mins < 90) return T('About {0} min left', mins);
  return T('About {0} h {1} min left', Math.floor(mins / 60), mins % 60);
}

async function watchAudio(f, session) {
  const token = audioWatch = {};
  const pace = {};
  let videoFixing = false;
  const note = $('#player-note');
  note.hidden = true;
  let changed = Boolean(session.compatibilityPending);
  while (current === session && audioWatch === token && !session.audio?.userChoice) {
    let a;
    try { a = await api(`/api/media/${f.kind}/${encodeURIComponent(mediaId(f))}/audio?plays=${extraPlayable()}`); } catch { return; }
    if (current !== session || audioWatch !== token || session.audio?.userChoice || !a.known) return;
    installAudioMetadata(session, a);
    const videoOk = a.videoSafe !== false;
    // The server streams files this browser can't play live instead of converting them (LIVE_BROWSER_STREAMS): this one
    // started on the file itself (a version switch, an older link), so it moves to its live stream at the same spot.
    if (a.live && !(a.browserSafe && a.aligned && videoOk)) {
      if (!liveStream(session) && !phoneQuality(session) && !session.liveTried && !party) { session.liveTried = true; switchToLive(session); }
      return;
    }
    if (a.browserSafe && a.aligned && videoOk) {
      if (changed) switchToFixedAudio(session, videoFixing ? T('Ready to play') : T('Audio fixed'));
      else {
        note.hidden = true;
        // Asked for this anime dubbed: its English track, once per play (the Audio menu still changes it).
        const track = a.preferAudio && !session.audioPreferred && session.audio?.tracks.find((x) => audioLanguage(x.language) === a.preferAudio);
        if (a.preferAudio) session.audioPreferred = true;
        if (track && track.index !== session.audio.actual) selectAudioTrack(track.index);
      }
      return;
    }
    const percent = a.job === 'converting' ? Math.floor(a.percent ?? 0) : null;
    if (!videoOk) {
      // Video this browser can't decode (e.g. HEVC labelled hev1 in Safari): a compatible copy is being made.
      videoFixing = true;
      $('#player-error').hidden = true;
      if (a.fixable && session.videoBridge?.playing) {
        // Watching already: no card over the picture, one toast.
        if (!session.videoBridge.told) {
          session.videoBridge.told = true;
        }
        note.hidden = true;
        changed = session.compatibilityPending = true;
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      if (a.fixable) {
        bridgeVideo(session);
        showNoteProgress(note, pace, { title: T('Making a version that plays here'),
          detail: T('{0} doesn’t play in this browser. It starts by itself when ready.', a.videoCodec), percent });
      } else {
        note.textContent = T('This video is {0}, which this browser can’t play. {1}', a.videoCodec, a.error ? T('Lilin couldn’t convert it: {0}', a.error) : T('It should still play on a TV.'));
      }
      note.hidden = Boolean(a.fixable && session.noteClosed);
      if (!a.fixable) return;
      changed = session.compatibilityPending = true;
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    if (!a.browserSafe && !a.fixable) {
      const name = CODEC_NAMES[a.codec] || String(a.codec).toUpperCase();
      note.textContent = T('No sound? This file’s audio is {0}, which this browser can’t play. ', name)
        + (a.error ? T('Lilin couldn’t fix it: {0}', a.error) : T('It should play with sound on a TV.'));
      note.hidden = false;
      return;
    }
    if (!a.fixable) return; // nothing Lilin can do
    if (!a.browserSafe) {
      showNoteProgress(note, pace, { title: T('Adding normal stereo sound'),
        detail: T('This file’s sound ({0}) doesn’t play in this browser. It switches over by itself.', CODEC_NAMES[a.codec] || a.codec), percent });
    } else {
      showNoteProgress(note, pace, { title: T('Correcting the audio timing'), detail: T('It switches over by itself.'), percent });
    }
    note.hidden = Boolean(session.noteClosed);
    changed = session.compatibilityPending = true;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// A file the server streams live for this browser (watchAudio, a.live): the play link with this browser's codecs is
// that live stream; it takes over at the same spot, like a quality switch. Not in Watch Together, whose members get
// theirs when they join (the room's own play link).
async function switchToLive(session) {
  try {
    const link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${baseVariant()}&quality=original&plays=${extraPlayable()}`, { signal: session.abort.signal });
    if (current !== session || party || !link?.live) return;
    resetAudioSelection(session);
    session.audio = null;
    session.quality = link.quality;
    session.browserName = link.name;
    await swapQualitySource(session, link, () => watchAudio(session, session));
    renderQualityMenu();
  } catch (error) {
    if (current === session && error.name !== 'AbortError') console.warn('[player] live stream failed', error);
  }
}

// Video this browser can't decode (HEVC in Firefox): a full copy takes a while for a 4K film (~25 min).
// Meanwhile the live 1080p stream (phone-stream.js, starts in a second or two) plays it from the resume
// point; switchToFixedAudio moves to the full-quality copy once it's there. Not in Watch Together (the
// room syncs on the plain file). Falls back to the wait card if the stream doesn't play within 20 s.
async function bridgeVideo(session) {
  if (session.videoBridge || session.videoBridgeTried || party || !bridgeAvailable()) return;
  session.videoBridgeTried = true;
  const original = session.sourceUrl;
  if (!original) return;
  // The stream that fits the line, not always 1080p (arvid 12-15: a 4K HEVC film in Chrome on a 3.9 Mbps line got the
  // ~7 Mbps 1080p stream and froze 7 times in 40 min).
  const mbps = await speedWithin(1500).catch(() => null);
  const quality = !(mbps > 0) ? '1080' : ['1080', '720'].find((q) => fits(STREAM_KBPS[q], mbps)) || '480';
  let link;
  try { link = await api(`/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${baseVariant()}&quality=${quality}`, { signal: session.abort.signal }); }
  catch { return; }
  if (current !== session || party || !link?.url || !/\.m3u8$/.test(link.url.split('?')[0])) return;
  const saved = savedProgress(session);
  const start = video.currentTime > 1 ? video.currentTime : saved?.time > 30 ? saved.time : 0;
  const bridge = session.videoBridge = { original, playing: false, quality };
  const giveUp = setTimeout(() => {
    if (current !== session || session.videoBridge !== bridge || bridge.playing) return;
    session.videoBridge = null;
    setPlayerSource(original, session); // back to the wait card
  }, 20000);
  video.addEventListener('playing', () => { if (session.videoBridge === bridge) { bridge.playing = true; clearTimeout(giveUp); } }, { once: true });
  const ok = await attachBridge(session, link.url, () => {
    if (session.videoBridge !== bridge) return;
    if (start > 0 && start < video.duration - 90) { video.currentTime = start; }
    video.play().catch(() => {});
  });
  if (!ok && session.videoBridge === bridge) { clearTimeout(giveUp); session.videoBridge = null; }
}

function switchToFixedAudio(session, message) {
  if (current !== session || session.audio?.userChoice || audioSuppressed()) return;
  const bridged = session.videoBridge;
  session.videoBridge = null;
  const base = (bridged?.original || video.src).replace(/[?&]v=\d+$/, '');
  swapSource(`${base}${base.includes('?') ? '&' : '?'}v=${Date.now()}`, () => {
    if (!session.audio?.userChoice) { session.compatibilityPending = false; refreshAudioMetadata(session, true); }
  });
  $('#player-note').hidden = true;
  $('#player-error').hidden = true;
  toast(message);
}

// Safari tints its toolbars with theme-color; black while the player is open so it blends in.
const themeMeta = document.querySelector('meta[name="theme-color"]');
let pageThemeColor = themeMeta?.content; // the theme's background (applyTheme)
const setTheme = (color) => { if (themeMeta) themeMeta.content = color; };

// Safari's toolbars can't be hidden by a web page; the Home Screen version has none.
// Mention that once, the first time the phone is turned sideways in Safari.
const isStandalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const landscapeQuery = matchMedia('(orientation: landscape) and (max-height: 600px) and (pointer: coarse)');
landscapeQuery.addEventListener('change', (e) => {
  if (!e.matches || isStandalone || !current || !/iPhone|iPod/.test(navigator.userAgent)) return;
  try {
    if (localStorage.getItem('tip:homescreen')) return;
    localStorage.setItem('tip:homescreen', '1');
  } catch { return; }
  toast(T('Tip: add Lilin to your Home Screen to watch without Safari’s bar. The fullscreen button shows how.'));
});

// ---- night mode and sleep timer ----
// One "Bedtime" menu: night mode evens out the sound (player-comfort.js), and the sleep timer
// pauses after a while or at the end of what's playing, fading the sound out first.
const nightBtn = $('#night-btn');
const nightMenu = $('#night-menu');
const night = createNightAudio(video);
// Night mode is remembered per title: switched on during a show, it comes back for that show's next
// episodes (any season); a film remembers it for itself. Everything else starts with it off.
const NIGHT_TITLES = 'player:night-titles';
const nightKey = (f) => (f ? f.show || (f.season != null && f.title ? `show:${String(f.title).toLowerCase()}` : f.mediaKey ? `film:${f.mediaKey}` : f.tmdbId ? `film:${f.tmdbId}` : null) : null);
function nightTitles() { try { return JSON.parse(localStorage.getItem(NIGHT_TITLES)) || []; } catch { return []; } }
function rememberNight(f, on) {
  const key = nightKey(f);
  if (!key) return;
  const list = nightTitles().filter((k) => k !== key);
  if (on) list.unshift(key);
  try { localStorage.setItem(NIGHT_TITLES, JSON.stringify(list.slice(0, 300))); } catch { /* blocked */ }
}
const nightRemembered = (f) => { const key = nightKey(f); return Boolean(key) && nightTitles().includes(key); };
let nightWanted = false;
let sleep = null; // { kind: 'minutes', minutes, ends } or { kind: 'episode' }
let sleepTick = null;
let sleepVolume = null; // the volume before the fade, put back once paused

// The TV plays the sound itself while casting, so night mode has nothing to work on there.
const nightAvailable = () => night.supported && !audioCasting();
const sleepAvailable = () => !party; // pausing one viewer of a Watch Together room would pause the room
const sleepEndLabel = () => (current?.episode ? T('the end of this episode') : plainMedia(current) ? T('the end of this video') : T('the end of this film'));
const sleepChoiceLabel = (m) => (m < 60 ? T('{0} minutes', m) : m % 60 ? T('{0} h {1} min', Math.floor(m / 60), m % 60) : m === 60 ? T('1 hour') : T('{0} hours', m / 60));
function closeNightMenu() { nightMenu.hidden = true; nightBtn.setAttribute('aria-expanded', 'false'); }

function renderNightMenu() {
  const chosen = !sleep ? 'off' : sleep.kind === 'episode' ? 'episode' : String(sleep.minutes);
  const choices = [['off', T('Off')], ...SLEEP_MINUTES.map((m) => [String(m), sleepChoiceLabel(m)]),
    ['episode', current?.episode ? T('End of episode') : T('When this ends')]];
  const focused = nightMenu.contains(document.activeElement) ? document.activeElement?.dataset?.choice : null;
  nightMenu.replaceChildren(...[
    h('p', { class: 'audio-title' }, T('Bedtime')),
    nightAvailable() && h('button', { type: 'button', role: 'menuitemcheckbox', class: 'cc-item night-item', tabindex: '-1',
      'data-choice': 'night', 'aria-checked': String(night.on), onclick: () => setNight(!night.on) },
    h('span', {}, T('Night mode'), h('small', {}, T('Softer loud scenes, clearer voices')))),
    sleepAvailable() && nightAvailable() && h('div', { class: 'cc-divider', role: 'separator' }),
    sleepAvailable() && h('p', { class: 'cc-nudge-label night-label' }, T('Sleep timer')),
    ...(sleepAvailable() ? choices.map(([v, label]) => h('button', { type: 'button', role: 'menuitemradio', class: 'cc-item', tabindex: '-1',
      'data-choice': v, 'aria-checked': String(chosen === v), onclick: () => setSleep(v) }, label)) : []),
    sleep && h('p', { class: 'cc-message sleep-left', role: 'status' }, sleepLabel(sleep, Date.now(), sleepEndLabel())),
  ].filter(Boolean));
  if (focused && !nightMenu.hidden) nightMenu.querySelector(`[data-choice="${focused}"]`)?.focus({ preventScroll: true });
  nightBtn.hidden = !nightAvailable() && !sleepAvailable();
  if (nightBtn.hidden) closeNightMenu();
  nightBtn.classList.toggle('is-on', night.on || Boolean(sleep));
  nightBtn.setAttribute('aria-label', [night.on && T('Night mode on'), sleep && sleepLabel(sleep, Date.now(), sleepEndLabel())].filter(Boolean).join(', ') || T('Bedtime: night mode and sleep timer (N)'));
}

// Must run from a click or key press the first time (browsers start Web Audio only from one).
function setNight(on, feedback = false) {
  if (on && !nightAvailable()) { if (feedback) osd(T('Night mode isn’t available here')); return; }
  const now = night.set(on);
  if (on && !now) toast(T('Night mode isn’t available in this browser.'));
  nightWanted = now;
  rememberNight(current, now);
  if (feedback) osd(now ? T('Night mode on') : T('Night mode off'));
  renderNightMenu();
}
video.addEventListener('play', () => night.resume()); // iOS suspends the audio when the phone locks

function restoreSleepVolume() {
  if (sleepVolume != null) { video.volume = sleepVolume; sleepVolume = null; }
}
function clearSleep() {
  restoreSleepVolume();
  sleep = null;
  clearInterval(sleepTick);
  sleepTick = null;
}
function setSleep(choice) {
  clearSleep();
  if (choice !== 'off' && sleepAvailable()) sleep = sleepTimer(choice);
  if (sleep?.kind === 'minutes') sleepTick = setInterval(sleepStep, 500);
  osd(sleep ? sleepLabel(sleep, Date.now(), sleepEndLabel()) : T('Sleep timer off'));
  renderNightMenu();
  updateUpNext();
}
function sleepStep() {
  if (!sleep || sleep.kind !== 'minutes') return;
  if (!sleepAvailable()) { clearSleep(); renderNightMenu(); return; }
  const now = Date.now();
  const fade = sleepFade(sleep, now);
  if (fade < 1 && canSetVolume && !video.paused) {
    if (sleepVolume == null) sleepVolume = video.volume;
    video.volume = Math.round(sleepVolume * fade * 100) / 100;
  }
  if (sleepSecondsLeft(sleep, now) <= 0) { sleepPause(); return; }
  const left = nightMenu.querySelector('.sleep-left');
  if (left && !nightMenu.hidden) left.textContent = sleepLabel(sleep, now, sleepEndLabel());
}
function sleepPause() {
  clearSleep();
  video.pause();
  dozeUI.rest(); // no Next episode countdown while they sleep; a key press or tap brings it back
  osd(T('Paused by the sleep timer'));
  toast(T('Paused by the sleep timer. Press play to keep watching.'));
  renderNightMenu();
}

nightBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = nightMenu.hidden;
  closePlayerMenus('night');
  renderNightMenu();
  if (nightBtn.hidden) return;
  nightMenu.hidden = !open;
  nightBtn.setAttribute('aria-expanded', String(open));
  if (open) (nightMenu.querySelector('[aria-checked="true"]') || nightMenu.querySelector('button'))?.focus();
});
nightMenu.addEventListener('keydown', (e) => {
  const items = [...nightMenu.querySelectorAll('button')];
  const index = items.indexOf(document.activeElement);
  const target = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
    : e.key === 'ArrowDown' ? (index + 1) % items.length : e.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : null;
  if (target != null && items.length) { e.preventDefault(); items[target].focus(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeNightMenu(); nightBtn.focus(); }
});
document.addEventListener('click', (e) => { if (!nightMenu.hidden && !nightMenu.contains(e.target)) closeNightMenu(); });

// ---- quality (phones) ----
// Big files (4K, very high bitrates) stutter on phones and eat mobile data. The server can stream a
// lighter 1080p or 720p version made live from the file (HLS, phone-stream.js); the file itself stays as
// it is. Auto picks it on phones for files too heavy for one. Needs a browser that plays HLS itself
// (Safari, Chrome on Android); elsewhere the menu isn't shown and the file plays as before.
const qualityBtn = $('#quality-btn');
const qualityMenu = $('#quality-menu');
const QUALITY_PREFS = ['auto', 'original', '1080', '720', '480'];
let qualityPref = 'auto';
try { const saved = localStorage.getItem('player:quality'); if (QUALITY_PREFS.includes(saved)) qualityPref = saved; } catch { /* blocked */ }
const playsHls = () => Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
// Plays a live stream at all: by itself (Safari) or through hls.js (Chrome, Firefox, Edge on a computer).
const streamCapable = () => playsHls() || 'MediaSource' in window || 'ManagedMediaSource' in window;
// Apple's WebKit (Safari, every iPhone/iPad browser) can't open MKV: the server streams one live until its MP4 copy exists.
const noMkv = () => !video.canPlayType('video/x-matroska') && /AppleWebKit/.test(navigator.userAgent)
  && !/(Chrome|Chromium|Edg|Firefox|OPR)\//.test(navigator.userAgent);
const touchScreen = () => matchMedia('(pointer: coarse)').matches;
const phoneScreen = () => touchScreen() && Math.min(screen.width, screen.height) <= 600;
// What to ask the server for when playback starts: "auto" only means something on a phone.
function wantedQuality(f = current) {
  // A connection too slow for this file (connection.js): the live stream that fits, on any browser that plays HLS
  // itself or through hls.js. Only a quality picked in this sitting wins over it (a saved "Original" doesn't).
  if (f?.speedStream && !f.manual && streamCapable()) return f.speedStream;
  if (!streamCapable()) return 'original';
  if (qualityPref === 'auto') return phoneScreen() ? 'auto' : 'original';
  return qualityPref;
}
// Every screen gets the lighter streams (ebi 12-16: a room that froze on a computer or an iPad with a trackpad had no
// way down), as long as the browser plays them one way or the other.
const qualityAvailable = (session = current) => Boolean(session && !plainMedia(session) && streamCapable() && !audioCasting());
const heightName = (h) => (!h ? '' : h >= 2000 ? '4K' : h >= 1400 ? '1440p' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : 'SD');
function closeQualityMenu() { qualityMenu.hidden = true; qualityBtn.setAttribute('aria-expanded', 'false'); }
const liveLabel = (live) => (live === 'hd' ? T('Up to 1080p, made live for this browser') : T('Original picture, sound made live for this browser'));
// The episode playing looks soft: its season can be upgraded right here. Not in Watch Together, whose file is shared.
function playerUpgrade(session) {
  if (!party && session?.kind === 'lib' && session.season == null && session.tmdbId) return filmUpgrade(session);
  if (party || session?.kind !== 'lib' || session.season == null || session.episode == null || !session.tmdbId) return null;
  const u = upgradeState({ id: session.tmdbId, title: session.title, type: 'tv' }, session.season);
  return u.offered ? u : null;
}

function renderQualityMenu() {
  const session = current;
  // Versions of this film or episode (src/versions.js): shown on every screen, above the phone streams.
  const vers = session && !plainMedia(session) && session.versions?.length > 1 ? session.versions : null;
  const stream = qualityAvailable(session);
  const upgrade = playerUpgrade(session);
  qualityBtn.hidden = !stream && !vers && !upgrade;
  if (qualityBtn.hidden) { closeQualityMenu(); return; }
  const phone = stream ? phoneQuality(session) : null;
  const live = liveStream(session);
  const source = heightName(session.sourceHeight);
  const playing = phone ? T('{0}p, made live from the {1} file', phone, source || T('original'))
    : live ? liveLabel(live) : T('Original{0}', source ? ` (${source})` : '');
  const choices = [
    ['auto', T('Auto'), phoneScreen() ? T('Lighter stream when a file is too big for a phone') : T('The original file on this screen')],
    ['original', T('Original'), T('Full quality, the file as it is')],
    ['1080', '1080p', T('Smooth on phones and mobile data')],
    ['720', '720p', T('Data saver')],
    ['480', '480p', T('For very slow connections')],
  ];
  const focused = qualityMenu.contains(document.activeElement) ? document.activeElement?.dataset?.choice : null;
  const versionItems = vers ? [
    h('p', { class: 'audio-title' }, T('Version')),
    ...vers.map((v) => {
      const [main, ...rest] = v.versionLabel.split(' · ');
      const size = /\d (GB|MB)$/.test(rest.at(-1) || '') ? rest.pop() : '';
      return h('button', { type: 'button', role: 'menuitemradio', class: 'cc-item night-item', tabindex: '-1',
        'data-choice': `v:${v.mediaKey}`, 'aria-checked': String(v.mediaKey === session.mediaKey), onclick: () => switchVersion(v) },
      h('span', {}, [main, ...rest].join(' · '), size && h('small', {}, size)));
    }),
  ] : [];
  qualityMenu.replaceChildren(
    !vers && !stream ? h('p', { class: 'audio-title' }, T('Quality')) : '',
    ...versionItems,
    ...(stream ? [
      h('p', { class: 'audio-title' }, vers ? T('Stream') : T('Quality')),
      ...choices.map(([v, label, note]) => h('button', { type: 'button', role: 'menuitemradio', class: 'cc-item night-item', tabindex: '-1',
        'data-choice': v, 'aria-checked': String(qualityPref === v), onclick: () => setQuality(v) },
      h('span', {}, label, h('small', {}, note)))),
    ] : []),
    h('p', { class: 'cc-message', role: 'status' }, session.qualityBusy ? T('Switching…') : vers && !stream ? T('Playing: {0}', session.versionLabel) : T('Playing: {0}', playing)),
    !upgrade ? '' : upgrade.started ? h('p', { class: 'cc-message', role: 'status' }, upgrade.text)
      : h('button', { type: 'button', role: 'menuitem', class: 'cc-item night-item quality-upgrade stroke-icon', tabindex: '-1', 'data-choice': 'upgrade', 'aria-disabled': String(upgrade.disabled),
        onclick: (e) => { e.stopPropagation(); if (!upgrade.disabled) upgrade.run(); } }, // stays open, to show how the search went
      icon('upgrade'), h('span', {}, upgradeLabel(upgrade), h('small', {}, upgrade.text || (upgrade.film && upgrade.thin ? T('This copy is small for a big screen. Downloads a much bigger 1080p one in the background.')
        : upgrade.film ? T('Downloads the 4K version in the background. Playback moves to it once it’s ready.')
        : T('Looks soft? Swaps this season for a clearly better copy.'))))),
  );
  if (focused && !qualityMenu.hidden) qualityMenu.querySelector(`[data-choice="${focused}"]`)?.focus({ preventScroll: true });
  const badge = $('#quality-badge');
  const height = session.sourceHeight || ({ '2160p': 2160, '1440p': 1440, '1080p': 1080, '720p': 720, SD: 480 }[session.versionQuality] || 0);
  badge.textContent = phone || (live === 'hd' ? T('HD') : height >= 2000 ? '4K' : height && height < 700 ? T('SD') : T('HD'));
  badge.style.fontSize = badge.textContent.length > 3 ? '6px' : '';
  qualityBtn.classList.toggle('is-on', Boolean(phone));
  qualityBtn.setAttribute('aria-label', T('Quality: {0}', vers && !stream ? session.versionLabel : playing));
}

// Another version of what's playing: remembered for this title, and playback carries on at the same spot.
async function switchVersion(v) {
  const session = current;
  closeQualityMenu();
  if (!session || v.mediaKey === session.mediaKey) return;
  if (party) { toast(T('Pick the version before starting Watch Together.')); return; }
  if (audioCasting()) { toast(T('Stop casting to switch versions.')); return; }
  if (v.converting) { toast(T('That version is being converted. Try again when it finishes.')); return; }
  const at = video.currentTime || 0;
  setVersionPick(session, v);
  saveProgress(true);
  await loadPlayerMedia(libraryFile({ ...v, versions: session.versions }), { startAt: at, manual: true });
  osd(v.versionLabel.replace(/ · [\d.]+ [GM]B$/, ''));
}

// A first watch starts on a quick 1080p copy and the bigger picture downloads in the background as another version
// (smart-download.js betterCopy). Once that one is ready, playback moves over to it at the same spot: once per title,
// never after a version was picked by hand, only on a screen sharper than 1080p and only when this browser plays it
// as it is (an HEVC file in a browser without HEVC would mean waiting for a converted copy).
const autoUpgraded = new Set();
let upgradeLooks = 0;
const UPGRADE_RANK = { '2160p': 4, '1440p': 3, '1080p': 2, '720p': 1, SD: 0 };
function upgradeVersion(session = current) {
  if (!session || !['lib', 'part'].includes(session.kind) || session.season != null || party || audioCasting() || video.paused || !session.ready) return null;
  const key = session.versionKey || (session.tmdbId ? `film:${session.tmdbId}` : null);
  const asked = downloadCommands.has(commandKey({ type: 'movie', tmdbId: session.tmdbId, upgrade: true })); // "Get a sharper copy"
  if (!key || (versionPicks[key] && !asked) || autoUpgraded.has(key) || !sharpScreen()) return null;
  const item = state.library.find((x) => x.versionKey === key);
  if (!item && ++upgradeLooks % 3 === 0) loadLibrary().catch(() => {}); // nothing else reloads the library during playback
  const here = UPGRADE_RANK[session.versionQuality] ?? 2;
  const name = (v) => `${v.file || ''} ${v.name || ''} ${v.versionLabel || ''}`;
  return (item?.versions || (item ? [item] : [])).find((v) => v.mediaKey !== session.mediaKey && !v.converting && (UPGRADE_RANK[v.versionQuality] ?? -1) > here
    && (playsHevc() || !/\b(x265|hevc|h\.?265)\b/i.test(name(v)))
    && !(/\b(dv|dovi|dolby ?vision)\b/i.test(name(v)) && !/\bhdr(10)?\b/i.test(name(v)))) || null;
}
setInterval(() => {
  const v = upgradeVersion();
  if (!v) return;
  autoUpgraded.add(current.versionKey || `film:${current.tmdbId}`);
  switchVersion(v).catch(() => {});
}, 20_000);

// Saves the choice for next time and switches the playing video over at the same spot.
async function setQuality(pref) {
  if (!QUALITY_PREFS.includes(pref)) return;
  qualityPref = pref;
  try { localStorage.setItem('player:quality', pref); } catch { /* blocked */ }
  const session = current;
  if (session) session.manual = true; // picked while watching: no automatic step-down overrides it
  if (!session || !qualityAvailable(session)) { renderQualityMenu(); return; }
  session.qualityBusy = true;
  renderQualityMenu();
  try {
    const link = await api(party ? `${party.base}/play-link?clientId=${encodeURIComponent(watchClient)}&variant=${baseVariant()}&quality=${wantedQuality()}&plays=${extraPlayable()}`
      : `/api/play-link?kind=${session.kind}&id=${encodeURIComponent(mediaId(session))}&variant=${baseVariant()}&quality=${wantedQuality()}&plays=${extraPlayable()}`, { signal: session.abort.signal });
    if (current !== session) return;
    session.sourceHeight = link.sourceHeight || session.sourceHeight;
    if ((link.quality || 'original') === (session.quality || 'original')) return;
    // The audio choices belong to the file being streamed: start over with its default track.
    resetAudioSelection(session);
    session.audio = null;
    session.quality = link.quality || 'original';
    session.browserName = link.name;
    await swapQualitySource(session, link, () => watchAudio(session, session));
    osd(phoneQuality(session) ? `${session.quality}p` : liveStream(session) ? liveLabel(liveStream(session)) : T('Original quality'));
  } catch (error) {
    if (current === session && error.name !== 'AbortError') toast(error.message || T('Couldn’t change the quality.'));
  } finally {
    if (current === session) { session.qualityBusy = false; renderQualityMenu(); }
  }
}

qualityBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = qualityMenu.hidden;
  closePlayerMenus('quality');
  renderQualityMenu();
  if (qualityBtn.hidden) return;
  qualityMenu.hidden = !open;
  qualityBtn.setAttribute('aria-expanded', String(open));
  if (open) (qualityMenu.querySelector('[aria-checked="true"]') || qualityMenu.querySelector('button'))?.focus();
});
qualityMenu.addEventListener('keydown', (e) => {
  const items = [...qualityMenu.querySelectorAll('button')];
  const index = items.indexOf(document.activeElement);
  const target = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
    : e.key === 'ArrowDown' ? (index + 1) % items.length : e.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : null;
  if (target != null && items.length) { e.preventDefault(); items[target].focus(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeQualityMenu(); qualityBtn.focus(); }
});
document.addEventListener('click', (e) => { if (!qualityMenu.hidden && !qualityMenu.contains(e.target)) closeQualityMenu(); });
qualityMenu._update = renderQualityMenu;
commandViews.add(qualityMenu);

// ---- controls ----
// Lilin's own controls instead of the browser's, so they look the same everywhere, work from
// the keyboard, and the subtitles know where they are. They show on mouse movement or a tap and
// fade out 3 s into playback; they stay up while paused, while a menu is open or under the mouse.
const playerEl = $('#player');
// iOS Safari pans the page under a fixed overlay when a drag finds nothing to scroll: drags on the
// player only go through inside a panel that can actually scroll (room chat, menus, lists).
playerEl.addEventListener('touchmove', (e) => {
  if (!e.cancelable || e.touches.length > 1) return;
  for (let el = e.target; el && el !== playerEl; el = el.parentElement) {
    if (el.matches?.('input[type="range"]')) return;
    const cs = getComputedStyle(el);
    if ((/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1)
      || (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1)) return;
  }
  e.preventDefault();
}, { passive: false });
// Getting it ready (play first): the first frame ends that screen; an error card replaces it (showPlayerError).
video.addEventListener('playing', () => { if (gettingReady.active() && readyRun?.handed) { readyRun = null; gettingReady.hide(); } });
const stage = $('#player-stage');
const controlsEl = $('#player-controls');
const seekRow = $('.seek-row');
const seekEl = $('#seek');
const seekTip = $('#seek-tip');
// The frame at the hovered time sits in the tip (seek-preview.js); a sheet arriving late re-places it.
let seekTipX = null;
const seekPreview = createSeekPreview(seekTip, () => { if (!seekTip.hidden && seekTipX != null) showSeekTip(seekTipX); });
// pick: Pick together (match.js): everyone swipes the same posters; the first shared yes is a match.
const pickUi = createMatch({ h, api, jsonPost, toast, icon, people, me: () => state.me, copyWithToast, pushOverlay, closeTopOverlay,
  openTitle: (t) => openDetails(t, null), offerRoom: (token) => offerWatchRoom(token), watchClient, canDownload: () => canDownload(), invite,
  enterRoom: async (room) => { await openPlayer({ ...room.media, key: room.media.id, done: true }, { watchRoom: room }); setWatchPanel(true); } });
// friends: Moments (moments.js): player scissors button (next to the cog) → Clip a moment, and Settings → Moments.
// read: manga, manhwa and manhua (manga.js). The series sheet and the reader are overlays, so Back closes them.
const mangaUI = createManga({ h, api, jsonPost, toast, actionToast, root: $('#read-body'), pushOverlay: (close) => pushOverlay(close), closeTopOverlay: () => closeTopOverlay(),
  carousel: (title, list, seeAll) => carousel(title, list, seeAll, 'mg-carousel'), rateRow: (key, title, opts) => social.rateRow(key, title, opts), people, // thumbs on a series, as on a title; faces of who else reads it
  headerSearch: true, searchEverything: (q) => searchAllOfLilin(q) }); // the top search box searches comics on this tab
// books: the Books tab (books.js). The book sheet and the reader are overlays, so Back closes them.
const booksUI = createBooks({ h, api, jsonPost, toast, root: $('#books-body'), pushOverlay: (close) => pushOverlay(close), closeTopOverlay: () => closeTopOverlay(),
  openProfile: (p, opener) => profiles.open(p, opener),
  carousel: (title, list, seeAll) => carousel(title, list, seeAll, 'mg-carousel') });
// The Friends tab (friends-feed.js): titles open their page, faces the profile, books and comics their sheets.
const friendsFeed = createFriendsFeed({ h, api, jsonPost, toast, icon, people, root: $('#friends-body'),
  openTitle: (card, opener) => openDetails(card, opener), openProfile: (p, opener) => profiles.open(p, opener),
  openBook: (id) => booksUI.openBookById(id).catch((e) => toast(e.message || T('That book isn’t on Lilin any more.'))),
  openComic: (id) => mangaUI.openSeries(id), findFriends: () => setView('you/friends'),
  joinRoom: (token) => offerWatchRoom(token),
  isSaved: (card) => Boolean(watchItem(card.type, card.id)?.saved),
  savePick: async (card, saved) => toast(listToast(await setWatch(card, { saved }), card)) });
// medialog: the Medialog button at the right end of the control bar opens Medialog's entry editor for what's playing
// (a film, or the season of an episode). It pauses the video while it's open, unless in a Watch Together room.
const medialogBtn = $('#medialog-btn');
medialogBtn.append(medialogLogo());
const medialogTargetOf = (f) => (f && !f.live && (!plainMedia(f) || f.kind === 'part') ? medialogTarget(watchAbout(f)) : null);
function syncMedialogBtn() { medialogBtn.hidden = !(medialogUI.linked() && medialogTargetOf(current)); }
medialogBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const target = medialogTargetOf(current);
  if (!target) return;
  const resume = !party && !video.paused;
  if (resume) video.pause();
  const session = current;
  medialogUI.openEditor(target, { title: watchAbout(current).title, onClose: () => { if (resume && current === session && !playerEl.hidden) video.play().catch(() => {}); } });
});
const momentsUI = createMoments({ h, api, jsonPost, toast, icon, people, me: () => state.me, friendsUI, invite, copyWithToast, fmtAgo, video, playerEl: $('#player'),
  current: () => current, subCues: () => (subTrack?.cues ? [...subTrack.cues] : []), inRoom: () => Boolean(party),
  describe: (f) => {
    const show = f.show != null ? state.libraryShows.find((s) => s.id === f.show) : null;
    const pad = (n) => String(n).padStart(2, '0');
    return { title: show?.title || f.filmTitle || f.title || '',
      label: f.season != null ? (f.episode != null ? `S${pad(f.season)} E${pad(f.episode)}` : `S${pad(f.season)}`) : f.year ? String(f.year) : '' };
  },
  closeOthers: () => closePlayerMenus('more'),
  openMoment: (m) => openPlayer({ kind: 'moment', id: m.id, url: m.url, title: [m.title, m.label].filter(Boolean).join(' · '), subtitles: m.subtitles }),
  rerender: () => { updateYouDot(); if (settingsOpen()) renderSettingsWhenStill(); } });
// ghost reactions (ghosts.js): the smiley beside the scissors, friends' pop-ups over the picture, marks on the seek bar.
const ghostsUI = createGhosts({ h, api, jsonPost, toast, icon, people, me: () => state.me, video, playerEl: $('#player'), seekEl: $('#seek'),
  current: () => current, about: (f) => watchAbout(f), fmtTime, closeOthers: () => closePlayerMenus('ghosts'), showUi: () => showPlayerUi() });
// queue: a library video as a queue item (title: the show's or film's name).
function queueItemOf(f, title) {
  const key = titleKeyOf(f.season == null && f.tmdbId ? { tmdbId: f.tmdbId } : f), id = key ? Number(key.split(':')[1]) : null;
  const show = f.show != null ? state.libraryShows.find((x) => x.id === f.show) : null;
  if (key?.startsWith('tv:') && f.season != null && f.episode != null) {
    return { type: 'tv', id, title, season: f.season, episode: f.episode, episodeName: f.episodeName, still: f.still, backdrop: show?.backdrop, poster: show?.poster };
  }
  if (key?.startsWith('movie:')) return { type: 'movie', id, title, year: f.year, poster: f.poster, backdrop: f.backdrop };
  return f.mediaKey ? { type: 'file', mediaKey: f.mediaKey, title, season: f.season, episode: f.episode, episodeName: f.episodeName } : null;
}
// queue (play-queue.js): Tonight's queue and Shuffle. An item or a shuffle pick as something to play: your copy, someone
// else's copy here, or a Play target that gets ready like any Play (fetch: the request that brings it; coming: on its way).
function queueResolve(item) {
  if (item.type === 'file') {
    const f = state.library.find((x) => x.mediaKey === item.mediaKey && !x.converting);
    return f ? { file: libraryFile(f) } : { gone: true };
  }
  const tv = item.type === 'tv';
  const x = { t: { type: item.type, id: item.id, title: item.title, year: item.year, poster: item.poster, backdrop: item.backdrop }, ...(tv ? { season: item.season, episode: item.episode } : {}) };
  const mine = targetFile(x);
  if (mine) return { x, file: libraryFile(mine) };
  const copy = targetServerCopy(x);
  if (copy) return { x, copy };
  const fetch = canGet() ? (tv ? { type: 'tv', tmdbId: item.id, season: item.season, episodes: [item.episode] } : { type: 'movie', tmdbId: item.id }) : null;
  return { x, fetch, coming: targetTransfers(x).length > 0 };
}
// Play it: in the open player it takes over in place, from a page the player opens (the queue's sheet closes first).
async function playQueued(item, opener) {
  const r = queueResolve(item);
  if (r.gone || (!r.file && !r.copy && !r.fetch && !r.coming)) { toast(T('This isn’t on Lilin right now.')); return false; }
  const inPlayer = !playerEl.hidden;
  if (inPlayer) stopReady({ quiet: true });
  else if ($('#picker').classList.contains('open')) await dismissTopOverlay().catch(() => {});
  try {
    if (r.file) await (inPlayer ? loadPlayerMedia(r.file) : openPlayer(r.file, { opener }));
    else if (r.copy) await addAndPlay(r.copy, { inShell: inPlayer });
    else getReady(r.x, r.fetch, opener, { inShell: inPlayer });
    return true;
  } catch (err) { toast(err.message); return false; }
}
// player-episodes: the player's Episodes panel, like Netflix's (Oliver 12-15). Your copy plays in place; anything
// else goes the queue's way (playQueued): someone else's copy joins your library, a missing episode gets fetched.
const episodeItem = (show, season, ep) => (show.tmdbId ? { type: 'tv', id: Number(show.tmdbId), title: show.title, season, episode: ep.number,
  still: ep.still || null, episodeName: ep.name || null, backdrop: show.backdrop || null, poster: show.poster || null }
  : ep.file?.mediaKey ? { type: 'file', mediaKey: ep.file.mediaKey, title: show.title, season, episode: ep.number } : null);
const playerEpisodes = createPlayerEpisodes({ h, playerEl: $('#player'), icon, wideArt, spoilers,
  current: () => current, inRoom: () => Boolean(party), shows: () => state.libraryShows, library: () => state.library,
  tvSeasons: (id) => tvSeasons(id), seasonEpisodes: (id, n) => cachedFor(`/api/tv/${id}/season/${n}`, 60 * 60 * 1000).then((d) => d.episodes || []),
  titleKey: (show) => titleKeyOf({ show: show.id }),
  seen: (show, season, n) => seenEpisode(titleKeyOf({ show: show.id }), season, n),
  progressOf: (f) => savedProgress(libraryFile(f)),
  // 'file' | 'copy' | 'fetch' | 'coming' | null (not playable from here)
  resolve: (show, season, ep) => {
    if (ep.file) return 'file';
    const item = episodeItem(show, season, ep);
    if (!item) return null;
    const r = queueResolve(item);
    return r.file ? 'file' : r.copy ? 'copy' : r.coming ? 'coming' : r.fetch ? 'fetch' : null;
  },
  // The swap itself (resetPlayerMedia) reports the old episode's exit to Activity, then saves its place for Continue
  // watching; the new one saves like any Play.
  play: async (show, season, ep) => {
    video.pause();
    if (ep.file) { stopReady({ quiet: true }); try { await loadPlayerMedia(libraryFile(ep.file)); } catch (err) { toast(err.message); } return; }
    const item = episodeItem(show, season, ep);
    if (item) await playQueued(item);
  },
  closeOthers: () => closePlayerMenus('episodes'), showUi: () => showPlayerUi() });
const playQueue = createPlayQueue({ h, icon, api, jsonPost, toast, playerEl: $('#player'),
  current: () => current, inRoom: () => Boolean(party), resolve: queueResolve, play: playQueued, episodeLabel: (f) => episodeLabel(f), carousel: (...a) => carousel(...a),
  about: (f) => { const a = watchAbout(f); return a.titleKey || f.tmdbId == null || f.season == null ? a : { ...a, titleKey: `tv:${f.tmdbId}` }; },
  // a picture for one item: its own (TMDB), else the copy's here
  art: (item, big = false) => { const f = item.type === 'file' ? state.library.find((x) => x.mediaKey === item.mediaKey) : null;
    return wideArt([item.still, f?.still, item.backdrop, f?.backdrop, { src: item.poster || f?.poster, contain: true }], '', big ? CONTINUE_SIZES : null); },
  stamp: () => [state.library, state.server, state.downloads], seenOf: (key) => state.seen?.[key] || [], canGet: () => canGet(),
  pageInfo: (type, id) => pageInfo(type, id), showSeasons: (id) => tvSeasons(id),
  seasonEpisodes: (id, n) => cachedFor(`/api/tv/${id}/season/${n}`, 60 * 60 * 1000).then((d) => d.episodes || []),
  sheet: (nodes, opener) => { $('#picker-body').replaceChildren(...nodes); pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.isConnected && opener.focus({ preventScroll: true }))); },
  homeChanged: () => refreshQueueRow(), onChange: () => updateUpNext(),
  // The Shuffle verdict can arrive (from the cache) before the title page's sheet has finished opening: look again once it has.
  titleChanged: () => { updateOpenTitle(); requestAnimationFrame(() => requestAnimationFrame(() => updateOpenTitle())); },
  closeOthers: () => closePlayerMenus('queue'), showUi: () => showPlayerUi() });
// doze: Still watching? after a few autoplayed episodes nobody touched, and the "You dozed off" offers (doze.js)
const dozeUI = createDoze({ h, api, jsonPost, toast, video, playerEl: $('#player'), prefs, fmtTime, episodeLabel,
  saveMe: (patch) => saveMe(patch, ''), current: () => current, inParty: () => Boolean(party), keyOf: (f) => titleKeyOf(f),
  fileFor: (key, season, episode) => state.library.find((f) => f.season === season && f.episode === episode && titleKeyOf(f) === key) || null,
  play: (f) => ($('#player').hidden ? openPlayer : loadPlayerMedia)(libraryFile(f)),
  save: () => saveProgress(true), changed: () => updateUpNext(),
  applied: (r, undone) => {
    state.progress = r.progress || {}; state.finished = r.finished || {}; state.seen = r.seen || {}; dozeUndone = new Set(undone);
    invalidateLibraryProgress(); libraryRenderPending = true; renderUpdatedLibrary();
    redrawPlaceViews();
  },
  leaveFullscreen: () => { if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); },
  autoplayOn: () => autoplayNextOn(), setAutoplay: (on) => { try { localStorage.setItem(AUTOPLAY_KEY, on ? '1' : '0'); } catch { /* private mode */ } updateUpNext(); } });
const playBtns = [$('#pc-play'), $('.pc-big-play')];
const muteBtn = $('#pc-mute');
const volInput = $('#pc-vol');
const fsBtn = $('#pc-fs');
const pipBtn = $('#pc-pip');
const timeEl = $('#pc-time');
const durEl = $('#pc-duration');
const osdEl = $('#player-osd');
const spinner = $('#player-spinner');
const helpEl = $('#player-help');
// player-qol (player-qol.js): hold the picture or Space for 2×,
// the recap/intro/credits map on the seek bar, and the Ambient glow switch in the cog. They follow the video's own
// events (a new video, the time moving), so the code that loads a video doesn't have to tell them anything.
// Not in a room (everyone plays in step there), on live TV, or on a Play now stream (2× would outrun the download).
const holdSpeed = createHoldSpeed({ h, video, stage, host: playerEl, onTap: () => { togglePlay(true); showPlayerUi(); },
  can: () => Boolean(current?.ready) && !current.live && current.kind !== 'part' && !party && !video.paused && !video.ended && video.playbackRate > 0
    && seeking == null && !menuOpen() && !inPip() && !audioCasting() && !gettingReady.active() && !playerEl.classList.contains('is-credits') });
const seekMap = createSeekMap({ h, video, seekEl, fmtTime,
  data: () => (current && !current.live ? { intro: current.intro, recap: current.recap, creditsAt: current.creditsAt, creditsEnd: current.creditsEnd, stinger: current.stinger } : null) });
const ambient = createAmbient({ h, video, stage, host: playerEl, wanted: () => Boolean(prefs().ambient), blocked: () => playerEl.classList.contains('is-credits') });
function setAmbient(on) {
  ambient.set(on);
  if (state.me?.settings) state.me.settings.ambient = on;
  api('/api/me', jsonPost({ ambient: on })).catch(() => {});
}
// player-zoom: the picture bigger, past a film's black bars (remembered per show / film).
const pictureZoom = createPictureZoom({ h, video, stage, host: playerEl, blocked: () => playerEl.classList.contains('is-credits'),
  onChange: () => { layoutSubs(); ambient.measure(); } });
function cycleZoom() { pictureZoom.cycle(); osd(T('Picture size: {0}', zoomLabel(pictureZoom.mode))); }

// One player menu or panel at a time: opening one closes the others (they stop their clicks from bubbling,
// so the "click outside" listeners never see the other buttons). Returns whether anything was open.
// ---- settings cog ----
// One cog holds Subtitles, Audio, Night mode and Quality. Their own buttons stay in the DOM (tucked away
// with .pc-tucked), so availability, labels and menus work as before: a row here presses the hidden
// button, and each of those menus gets a Settings back row on top.
const settingsBtn = $('#settings-btn');
const settingsMenu = $('#settings-menu');
const tuckedMenus = () => [
  { btn: ccBtn, menu: ccMenu, label: T('Subtitles'), value: () => ccLangs.find((l) => l.code === ccActive)?.name || T('Off') },
  { btn: audioBtn, menu: audioMenu, label: T('Audio'), value: () => afterColon(audioBtn) },
  { btn: nightBtn, menu: nightMenu, label: T('Night mode'), value: () => (nightBtn.classList.contains('is-on') ? nightBtn.getAttribute('aria-label') : T('Off')) },
  { btn: qualityBtn, menu: qualityMenu, label: T('Quality'), value: () => afterColon(qualityBtn) },
];
function afterColon(btn) {
  const label = btn.getAttribute('aria-label') || '';
  const at = label.indexOf(': ');
  return at >= 0 ? label.slice(at + 2) : '';
}
// Autoplay next episode: a switch right in the cog (per device). Off = the Up next card still shows, without the countdown.
const AUTOPLAY_KEY = 'lilin:autoplayNext';
function autoplayNextOn() { try { return localStorage.getItem(AUTOPLAY_KEY) !== '0'; } catch { return true; } }
const playingEpisode = () => current?.kind === 'lib' && current.season != null && current.episode != null;
function autoplayRow() {
  const on = autoplayNextOn();
  const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  art.setAttribute('viewBox', '0 0 24 24'); art.setAttribute('aria-hidden', 'true');
  art.innerHTML = '<path d="M5 6v12l7-6zM13 6v12l7-6z"/>';
  return h('button', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(on), class: 'cc-item settings-item settings-toggle',
    onclick: (e) => {
      e.stopPropagation();
      try { localStorage.setItem(AUTOPLAY_KEY, on ? '0' : '1'); } catch { /* private mode */ }
      updateUpNext();
      renderSettingsMenu();
      settingsMenu.querySelector('.settings-toggle')?.focus();
    } },
  art, h('span', { class: 'settings-label' }, T('Autoplay next episode')), h('span', { class: 'settings-switch', 'aria-hidden': 'true' }));
}
function closeSettingsMenu() { settingsMenu.hidden = true; settingsBtn.setAttribute('aria-expanded', 'false'); }
function renderSettingsMenu() {
  const rows = tuckedMenus().filter((t) => !t.btn.hidden);
  const extra = playingEpisode() ? [autoplayRow(), dozeUI.cogRow(() => { renderSettingsMenu(); settingsMenu.querySelector('.doze-cog')?.focus(); })] : []; // doze
  extra.push(pictureZoom.row((m) => { pictureZoom.set(m); renderSettingsMenu(); settingsMenu.querySelector('.zoom-row')?.focus(); })); // player-zoom
  extra.push(ambient.row(T('Ambient glow'), (on) => { setAmbient(on); renderSettingsMenu(); settingsMenu.querySelector('.ambient-toggle')?.focus(); })); // player-qol
  settingsMenu.replaceChildren(h('p', { class: 'audio-title' }, T('Settings')), ...rows.map((t) => {
    const art = t.btn.querySelector('svg')?.cloneNode(true);
    art?.querySelector('[id]')?.removeAttribute('id'); // the quality badge's id stays unique
    return h('button', { type: 'button', role: 'menuitem', class: 'cc-item settings-item', onclick: (e) => { e.stopPropagation(); t.btn.click(); } },
      ...(art ? [art] : []), h('span', { class: 'settings-label' }, t.label), h('span', { class: 'settings-value' }, t.value() || ''),
      h('span', { class: 'settings-chev', 'aria-hidden': 'true' }, '›'));
  }), ...extra);
}
function syncSettingsBtn() {
  settingsBtn.hidden = tuckedMenus().every((t) => t.btn.hidden) && !playingEpisode();
  if (settingsBtn.hidden) closeSettingsMenu();
  else if (!settingsMenu.hidden) renderSettingsMenu();
}
function openSettingsMenu() {
  closePlayerMenus('settings');
  renderSettingsMenu();
  settingsMenu.hidden = false;
  settingsBtn.setAttribute('aria-expanded', 'true');
  settingsMenu.querySelector('button')?.focus();
}
settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (settingsMenu.hidden) openSettingsMenu(); else closeSettingsMenu();
});
settingsMenu.addEventListener('keydown', (e) => {
  const items = [...settingsMenu.querySelectorAll('button')];
  const index = items.indexOf(document.activeElement);
  const target = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
    : e.key === 'ArrowDown' ? (index + 1) % items.length : e.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : null;
  if (target != null && items.length) { e.preventDefault(); items[target].focus(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSettingsMenu(); settingsBtn.focus(); }
});
document.addEventListener('click', (e) => { if (!settingsMenu.hidden && !settingsMenu.contains(e.target)) closeSettingsMenu(); });
{
  const watch = new MutationObserver(syncSettingsBtn);
  for (const t of tuckedMenus()) {
    watch.observe(t.btn, { attributes: true, attributeFilter: ['hidden', 'aria-label', 'class'] });
    // Each sub-menu re-renders itself with replaceChildren, so the back row is put back whenever it goes missing.
    const addBack = () => {
      if (t.menu.firstElementChild?.classList.contains('settings-back')) return;
      t.menu.prepend(h('button', { type: 'button', role: 'menuitem', class: 'cc-item settings-back',
        onclick: (e) => { e.stopPropagation(); openSettingsMenu(); } }, h('span', { 'aria-hidden': 'true' }, '‹'), T('Settings')));
    };
    new MutationObserver(addBack).observe(t.menu, { childList: true });
    addBack();
  }
  syncSettingsBtn();
}

function closePlayerMenus(except) {
  const was = playerMenuOpen();
  if (except !== 'cc') closeCcMenu();
  if (except !== 'audio') closeAudioMenu();
  if (except !== 'night') closeNightMenu();
  if (except !== 'quality') closeQualityMenu();
  if (except !== 'more') momentsUI.closeMenu();
  if (except !== 'ghosts') ghostsUI.closeTray(); // ghost reactions
  if (except !== 'queue') playQueue.closeTray(); // queue
  if (except !== 'episodes') playerEpisodes.close(); // player-episodes
  if (except !== 'settings') closeSettingsMenu();
  if (except !== 'fs') closeFsGuide();
  if (except !== 'help') helpEl.hidden = true;
  if (except !== 'stats') streamStats.close();
  return was;
}
const playerMenuOpen = () => !settingsMenu.hidden || !ccMenu.hidden || !audioMenu.hidden || !nightMenu.hidden || !qualityMenu.hidden || !fsGuide.hidden
  || !helpEl.hidden || streamStats.isOpen();
const menuOpen = () => fsBtn.getAttribute('aria-expanded') === 'true' || !settingsMenu.hidden || !ccMenu.hidden || !audioMenu.hidden || !nightMenu.hidden || !qualityMenu.hidden || !helpEl.hidden || momentsUI.menuOpen() || ghostsUI.trayOpen() || playQueue.trayOpen() || playerEpisodes.isOpen(); // friends: Moments, ghost reactions, queue; player-episodes
let lastPointer = 'mouse';
let overControls = false;
let uiTimer = null;

function setUi(on) {
  if (playerEl.classList.contains('ui-visible') === on) return;
  playerEl.classList.toggle('ui-visible', on);
  layoutSubs();
}
function showPlayerUi() {
  setUi(true);
  clearTimeout(uiTimer);
  if (!video.paused) uiTimer = setTimeout(hidePlayerUi, 3000);
}
function hidePlayerUi() {
  if (video.paused) return;
  if (menuOpen() || overControls || seeking != null) { showPlayerUi(); return; }
  setUi(false);
}
playerEl.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
playerEl.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && !(watchPanelOpen && e.target.closest?.('#watch-bar'))) showPlayerUi(); });
controlsEl.addEventListener('pointerenter', (e) => { overControls = e.pointerType === 'mouse'; });
controlsEl.addEventListener('pointerleave', () => { overControls = false; });
video.addEventListener('play', showPlayerUi);
video.addEventListener('pause', showPlayerUi);
// Paused for a few seconds: the picture dims and the title's logo, episode and synopsis show (pause-screen.js).
// stinger: films with a scene during or after the credits (stinger.js); Watch Together's line and banner too.
const stayCredits = createStay({ h, video, stage, pageInfo, current: () => current, inParty: () => Boolean(party && !party.state.live),
  searchOn: () => Boolean(state.status?.search) });
const nightfall = createNightfall({ h, host: playerEl, video, // nightfall (src/nightfall.js)
  armed: () => Boolean(state.me?.fx?.nightfall) && !viewAsUi.viewing(), who: () => state.me?.id ?? null,
  can: () => Boolean(current?.ready) && !current.live && !party && !menuOpen() && seeking == null && !gettingReady.active()
    && !playerEl.hidden && !playerEl.classList.contains('has-up-next') && !playerEl.classList.contains('is-credits') && !inPip(),
  played: () => { if (state.me) state.me.fx = null; api('/api/me/fx', jsonPost({ played: 'nightfall' })).catch(() => {}); } });
const pauseScreen = createPauseScreen({ h, playerEl, stage, video,
  canRest: () => Boolean(current?.ready) && !nightfall.active() && !menuOpen() && seeking == null && !gettingReady.active() && !playerEl.classList.contains('has-up-next') && !playerEl.classList.contains('is-credits') && !inPip(),
  info: pauseInfo,
  onRest: (on) => { if (on) { clearTimeout(uiTimer); setUi(false); } else showPlayerUi(); } });
async function pauseInfo(s) {
  // An episode still downloading (Play now) belongs to a show the library doesn't list yet. It's still a show and its
  // tmdbId is the show's TV id: read as a film id, Gumball (TV 37606) became Valmont (film 37606).
  const episodic = s.show != null || s.season != null;
  const show = !episodic ? null : (s.show != null && state.libraryShows.find((x) => x.id === s.show))
    || (s.tmdbId != null && state.libraryShows.find((x) => Number(x.tmdbId) === Number(s.tmdbId))) || null;
  const type = episodic ? 'tv' : 'movie', id = show?.tmdbId ?? s.tmdbId;
  let synopsis = episodic ? '' : s.overview || '', logo = null, stayNote = null;
  if (id && state.status.search) {
    const page = await pageInfo(type, id).catch(() => null);
    if (!episodic) stayNote = stayCredits.pauseLine(page?.stinger); // stinger
    if (page?.logo?.url) {
      const big = innerWidth * (devicePixelRatio || 1) > 900;
      const dark = await logoIsDark(page.logo.url);
      logo = { url: big ? page.logo.url.replace('/t/p/w500/', '/t/p/original/') : page.logo.url, dark };
    }
    if (episodic && s.season != null && s.episode != null) {
      const d = await cachedFor(`/api/tv/${id}/season/${s.season}`, 60 * 60 * 1000).catch(() => null);
      synopsis = d?.episodes?.find((e) => e.number === s.episode)?.overview || '';
    } else if (!episodic && !synopsis) synopsis = state.library.find((f) => f.id === s.id)?.overview || '';
  }
  return { kicker: T('You’re watching'), name: show?.title || s.filmTitle || s.title || '', episode: episodic ? playerEpisodeText(s) : '',
    synopsis: synopsis || show?.overview || '', logo, stay: stayNote };
}

// Mouse: click to play or pause, double-click for fullscreen. Touch: a tap shows or hides the
// controls, and a double tap on the left or right third skips 10 s (more taps keep skipping).
let lastTap = { at: 0, side: 0, uiWas: false, skipped: false };
stage.addEventListener('click', (e) => {
  if (holdSpeed.swallowClick()) return; // player-qol: the release of a hold for 2× isn't a tap
  if (menuOpen()) return; // this click only closes the menu
  if (lastPointer === 'mouse') { togglePlay(true); showPlayerUi(); return; }
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const side = x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0;
  const now = Date.now();
  if (side && side === lastTap.side && now - lastTap.at < 350) {
    if (!lastTap.skipped) setUi(lastTap.uiWas); // undo what the first tap did to the controls
    lastTap = { ...lastTap, at: now, skipped: true };
    skip(10 * side);
    return;
  }
  lastTap = { at: now, side, uiWas: playerEl.classList.contains('ui-visible'), skipped: false };
  if (lastTap.uiWas) { clearTimeout(uiTimer); setUi(false); } else showPlayerUi();
});
stage.addEventListener('dblclick', () => { if (lastPointer === 'mouse') toggleFullscreen(); });

// Feedback in the middle of the picture: "+10 s", "Volume 40%", a play or pause symbol.
let osdTimer = null;
function osd(content) {
  osdEl.replaceChildren(h('span', {}, content));
  osdEl.classList.toggle('is-icon', typeof content !== 'string');
  osdEl.classList.remove('show');
  void osdEl.offsetWidth; // restart the animation
  osdEl.classList.add('show');
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => osdEl.classList.remove('show'), 700);
}

function togglePlay(feedback = false) {
  // A browser that hasn't let this page play with sound yet: this tap unlocks it (and the host's also starts the room).
  if (party?.blocked) { party.unlock(); if (party.isHost && !party.state.intentPlaying) party.control('play'); return; }
  if (party?.state.live) { toast(T('This is live TV, so it keeps playing. Watch from the start to pause it.')); return; }
  if (party) { party.control(party.state.intentPlaying ? 'pause' : 'play'); return; }
  const play = video.paused || video.ended;
  if (play) video.play().catch(() => {}); else video.pause();
  if (feedback) osd(icon(play ? 'play' : 'pause'));
}
function updatePlayState() {
  const playing = party ? !party.blocked && party.state.intentPlaying : !video.paused && !video.ended;
  for (const b of playBtns) {
    b.replaceChildren(icon(playing ? 'pause' : 'play'));
    b.setAttribute('aria-label', party?.blocked ? T('Join playback (Space)') : playing ? T('Pause (Space)') : T('Play (Space)'));
  }
  playerEl.classList.toggle('is-paused', !playing);
}
for (const ev of ['play', 'pause', 'ended', 'emptied']) video.addEventListener(ev, updatePlayState);
for (const b of playBtns) b.addEventListener('click', () => togglePlay());

// Repeated skips in the same direction add up in the feedback: "+30 s".
let skipTotal = 0;
let skipAt = 0;
function skip(seconds) {
  if (!isFinite(video.duration) || !video.duration) return;
  if (party) { party.control('seek', Math.min(Math.max(video.currentTime + seconds, 0), video.duration - 0.5)); return; }
  const now = Date.now();
  skipTotal = now - skipAt < 1000 && Math.sign(skipTotal) === Math.sign(seconds) ? skipTotal + seconds : seconds;
  skipAt = now;
  video.currentTime = Math.min(Math.max(video.currentTime + seconds, 0), video.duration - 0.5);
  osd(`${skipTotal < 0 ? '−' : '+'}${Math.abs(skipTotal)} s`);
  updateTime();
}
playerEl.querySelectorAll('.pc-skip').forEach((b) => b.replaceChildren(icon(Number(b.dataset.skip) < 0 ? 'back10' : 'fwd10')));
playerEl.querySelectorAll('.pc-skip').forEach((b) => b.addEventListener('click', () => { skip(Number(b.dataset.skip)); showPlayerUi(); }));

// ---- time and seek bar ----
let seeking = null; // where the seek bar is being dragged to, in seconds
let showRemaining = false;
try { showRemaining = localStorage.getItem('player:remaining') === '1'; } catch { /* blocked */ }

function updateTime() {
  const d = isFinite(video.duration) ? video.duration : 0;
  const t = seeking ?? video.currentTime;
  seekEl.style.setProperty('--pos', `${d ? (t / d) * 100 : 0}%`);
  timeEl.textContent = fmtTime(t);
  durEl.textContent = !d ? '–:––' : showRemaining ? `−${fmtTime(d - t)}` : fmtTime(d);
  seekEl.setAttribute('aria-valuemax', String(Math.floor(d)));
  seekEl.setAttribute('aria-valuenow', String(Math.floor(t)));
  seekEl.setAttribute('aria-valuetext', d ? `${fmtTime(t)} of ${fmtTime(d)}` : fmtTime(t));
  updateUpNext();
}
function updateBuffer() {
  const d = video.duration;
  let end = 0;
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= video.currentTime + 1) end = Math.max(end, video.buffered.end(i));
  }
  seekEl.style.setProperty('--buf', d && isFinite(d) ? `${(end / d) * 100}%` : '0%');
}
for (const ev of ['timeupdate', 'durationchange', 'loadedmetadata', 'emptied', 'seeking']) video.addEventListener(ev, updateTime);
for (const ev of ['progress', 'timeupdate', 'emptied']) video.addEventListener(ev, updateBuffer);
durEl.addEventListener('click', () => {
  showRemaining = !showRemaining;
  try { localStorage.setItem('player:remaining', showRemaining ? '1' : ''); } catch { /* blocked */ }
  durEl.title = showRemaining ? T('Show duration') : T('Show time remaining');
  updateTime();
});

const seekTimeAt = (x) => {
  const r = seekEl.getBoundingClientRect();
  return Math.min(Math.max((x - r.left) / r.width, 0), 1) * (video.duration || 0);
};
function showSeekTip(x) {
  seekTipX = x;
  const r = seekEl.getBoundingClientRect();
  const t = seekTimeAt(x);
  seekPreview.show(t, seekMap.label(t, fmtTime(t))); // player-qol: "12:40 · Intro"
  seekTip.hidden = false;
  seekPreview.place(x - r.left, r.width);
}
seekEl.addEventListener('pointerdown', (e) => {
  if (party && !party.isHost) { toast(T('The host controls seeking')); return; }
  if (!isFinite(video.duration) || !video.duration) return;
  seekEl.setPointerCapture(e.pointerId);
  seeking = seekTimeAt(e.clientX);
  seekEl.classList.add('is-dragging');
  showSeekTip(e.clientX);
  updateTime();
});
seekEl.addEventListener('pointermove', (e) => {
  if (seeking != null) { seeking = seekTimeAt(e.clientX); updateTime(); }
  if (seeking != null || e.pointerType === 'mouse') showSeekTip(e.clientX);
});
function endSeek(apply) {
  if (seeking == null) return;
  if (apply) {
    if (party) party.control('seek', seeking);
    else video.currentTime = seeking;
  }
  seeking = null;
  seekEl.classList.remove('is-dragging');
  seekTip.hidden = true;
  updateTime();
  showPlayerUi();
}
seekEl.addEventListener('pointerup', () => endSeek(true));
seekEl.addEventListener('pointercancel', () => endSeek(false));
seekEl.addEventListener('pointerleave', () => { if (seeking == null) seekTip.hidden = true; });

// ---- volume ----
// iOS ignores volume set by a page (the side buttons are the volume), so it only gets mute.
const canSetVolume = (() => { const v = document.createElement('video'); v.volume = 0.5; return v.volume === 0.5; })();
volInput.hidden = !canSetVolume;
try {
  const v = Number(localStorage.getItem('player:volume'));
  if (canSetVolume && localStorage.getItem('player:volume') !== null && v >= 0 && v <= 1) video.volume = v;
  video.muted = localStorage.getItem('player:muted') === '1';
} catch { /* blocked */ }

function updateVolume() {
  const level = video.muted ? 0 : video.volume;
  muteBtn.replaceChildren(icon(level === 0 ? 'muted' : level < 0.5 ? 'volume' : 'volumeHigh'));
  muteBtn.setAttribute('aria-label', video.muted ? T('Unmute (M)') : T('Mute (M)'));
  if (document.activeElement !== volInput) volInput.value = String(level);
  volInput.style.setProperty('--val', `${level * 100}%`);
  try {
    localStorage.setItem('player:volume', String(video.volume));
    localStorage.setItem('player:muted', video.muted ? '1' : '');
  } catch { /* blocked */ }
}
video.addEventListener('volumechange', updateVolume);
updateVolume();
function setVolume(v) {
  video.volume = Math.round(Math.min(Math.max(v, 0), 1) * 100) / 100;
  video.muted = video.volume === 0;
}
function toggleMute() {
  if (video.muted && video.volume === 0) video.volume = 0.5; // unmuting at zero would stay silent
  video.muted = !video.muted;
  osd(video.muted ? T('Muted') : T('Volume {0}%', Math.round(video.volume * 100)));
}
muteBtn.addEventListener('click', toggleMute);
volInput.addEventListener('input', () => setVolume(Number(volInput.value)));

// ---- fullscreen and picture-in-picture ----
// The whole player goes fullscreen, so the controls and subtitles come along. iPhones can only
// make the video itself fullscreen, which swaps Lilin's player for iOS's own (no Skip intro,
// Up next, Watch Together, subtitle styles). So on iPhone there's no fullscreen button: the Home
// Screen app has no Safari bar to hide (turn sideways and the player fills the screen), and in
// Safari the button explains how to add Lilin to the Home Screen instead.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
let fsExitedAt = 0;
const elementFullscreen = Boolean((playerEl.requestFullscreen || playerEl.webkitRequestFullscreen)
  && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true));
// iPad: the Home Screen app keeps the clock and battery bar over the video, and there the page often
// can't go fullscreen itself. iPad's own player is the only thing that hides the bar, so the button
// opens that (people asked for it; Lilin's own controls are back as soon as it closes).
const isIPad = /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const iPadNativeFullscreen = isIPad && !elementFullscreen && typeof video.webkitEnterFullscreen === 'function';
const videoOnlyFullscreen = !elementFullscreen && !isIPad && typeof video.webkitEnterFullscreen === 'function';
fsBtn.hidden = !elementFullscreen && !iPadNativeFullscreen && (!videoOnlyFullscreen || isStandalone);
const fsGuide = h('div', { class: 'cc-menu fs-guide', id: 'fs-guide', role: 'dialog', 'aria-label': T('Watch fullscreen'), hidden: true });
fsBtn.after(fsGuide);
if (videoOnlyFullscreen) { fsBtn.setAttribute('aria-haspopup', 'dialog'); fsBtn.setAttribute('aria-controls', 'fs-guide'); fsBtn.setAttribute('aria-expanded', 'false'); }
function guideIcon(paths) {
  const el = h('span', { class: 'fs-guide-icon', 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 24 24">${paths}</svg>`;
  return el;
}
function iosHomeSteps() {
  return h('ol', { class: 'fs-guide-steps' },
    h('li', {}, guideIcon('<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2"/>'),
      h('span', {}, T('Tap Share in Safari (behind ••• if you don’t see it).'))),
    h('li', {}, guideIcon('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>'),
      h('span', {}, T('Choose Add to Home Screen, keep Open as Web App on, then tap Add.'))),
    h('li', {}, guideIcon('<rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><path d="M18 10v4"/>'),
      h('span', {}, T('Open Lilin from the new icon and turn your phone sideways.'))));
}
function renderFsGuide() {
  fsGuide.replaceChildren(
    h('p', { class: 'audio-title' }, T('Watch fullscreen')),
    h('p', { class: 'fs-guide-lead' }, T('Safari’s bar can’t be hidden, but Lilin from your Home Screen fills the whole screen, with Skip intro, Up next and subtitles still working.')),
    iosHomeSteps(),
    h('p', { class: 'cc-message' }, T('Where you stopped is saved, so this picks up in Continue watching.')),
    h('div', { class: 'cc-divider', role: 'separator' }),
    h('button', { type: 'button', class: 'cc-item fs-guide-native', onclick: () => { closeFsGuide(); try { video.webkitEnterFullscreen(); } catch { /* not ready yet */ } } },
      T('Use iPhone’s player instead')),
  );
}
function closeFsGuide() { if (fsGuide.hidden) return; fsGuide.hidden = true; fsBtn.setAttribute('aria-expanded', 'false'); }
function openFsGuide() {
  closePlayerMenus('fs');
  renderFsGuide();
  fsGuide.hidden = false;
  fsBtn.setAttribute('aria-expanded', 'true');
  fsGuide.querySelector('button')?.focus({ preventScroll: true });
  showPlayerUi();
}
// Capture phase: the other menu buttons stop their clicks from bubbling.
document.addEventListener('click', (e) => { if (!fsGuide.hidden && !fsGuide.contains(e.target) && !fsBtn.contains(e.target)) closeFsGuide(); }, true);
fsGuide.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFsGuide(); fsBtn.focus(); } });
// Phones watching in a browser tab: the first time something plays, suggest the Home Screen app (no
// browser bars, real fullscreen). "Not now" asks again after a week, "Don't show again" never does.
// Android Chrome hands over its own install prompt, so there the popup has a one-tap Add button.
const isPhone = !isIPad && matchMedia('(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 600px)').matches;
const isIPhone = /iPhone|iPod/.test(navigator.userAgent);
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { if (!isPhone) return; e.preventDefault(); installPrompt = e; });
window.addEventListener('appinstalled', () => { installPrompt = null; closeHsNudge(true); });
const HS_NUDGE = 'tip:homescreen-nudge';
const hsNudge = h('div', { class: 'hs-nudge', role: 'dialog', 'aria-labelledby': 'hs-nudge-title', hidden: true });
playerEl.append(hsNudge);
let hsNudgeShown = false; // once per page load at most
function hsNudgeDue() {
  if (!isPhone || isStandalone || hsNudgeShown) return false;
  try {
    const v = localStorage.getItem(HS_NUDGE);
    return v !== 'never' && (!v || Date.now() - Number(v) > 7 * 864e5);
  } catch { return false; }
}
function closeHsNudge(never) {
  if (hsNudge.hidden) return;
  hsNudge.hidden = true;
  try { localStorage.setItem(HS_NUDGE, never ? 'never' : String(Date.now())); } catch { /* private mode */ }
}
function androidHomeSteps() {
  return h('ol', { class: 'fs-guide-steps' },
    h('li', {}, guideIcon('<circle cx="12" cy="5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="19" r="1.3"/>'),
      h('span', {}, T('Tap ⋮ in the corner of your browser.'))),
    h('li', {}, guideIcon('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>'),
      h('span', {}, T('Choose Add to Home screen (or Install app), then Add.'))),
    h('li', {}, guideIcon('<rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><path d="M18 10v4"/>'),
      h('span', {}, T('Open Lilin from the new icon and turn your phone sideways.'))));
}
function openHsNudge() {
  const add = installPrompt && h('button', { type: 'button', class: 'hs-nudge-add', onclick: async () => {
    const p = installPrompt; installPrompt = null;
    try { await p.prompt(); const { outcome } = await p.userChoice; closeHsNudge(outcome === 'accepted'); } catch { closeHsNudge(false); }
  } }, T('Add to Home Screen'));
  hsNudge.replaceChildren(
    h('p', { class: 'hs-nudge-title', id: 'hs-nudge-title' }, T('Better from your Home Screen')),
    h('p', { class: 'fs-guide-lead' }, T('Add Lilin to your Home Screen and it opens like an app: no browser bars, the video fills the whole screen, and Skip intro, Up next and subtitles keep working.')),
    add || (isIPhone ? iosHomeSteps() : androidHomeSteps()),
    h('p', { class: 'cc-message' }, T('Where you stopped is saved, so this picks up in Continue watching.')),
    h('div', { class: 'hs-nudge-actions' },
      h('button', { type: 'button', class: 'hs-nudge-never', onclick: () => closeHsNudge(true) }, T('Don’t show again')),
      h('button', { type: 'button', class: 'hs-nudge-ok', onclick: () => closeHsNudge(false) }, T('Not now'))),
  );
  hsNudge.hidden = false;
}
video.addEventListener('playing', () => {
  if (!hsNudgeDue()) return;
  hsNudgeShown = true;
  setTimeout(() => { if (current && !video.paused) openHsNudge(); else hsNudgeShown = false; }, 1500);
});
document.addEventListener('click', (e) => { if (!hsNudge.hidden && !hsNudge.contains(e.target)) closeHsNudge(false); }, true);
hsNudge.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeHsNudge(false); } });
function toggleFullscreen() {
  if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  if (iPadNativeFullscreen) { try { video.webkitEnterFullscreen(); } catch { /* video not ready yet */ } return; }
  if (videoOnlyFullscreen) { if (fsGuide.hidden) openFsGuide(); else closeFsGuide(); return; }
  if (playerEl.requestFullscreen) {
    playerEl.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      // Phones: turn to landscape for widescreen films (works where the browser allows it).
      if (lastPointer !== 'mouse' && video.videoWidth > video.videoHeight) screen.orientation?.lock?.('landscape').catch(() => {});
    }, () => {});
  } else if (playerEl.webkitRequestFullscreen) playerEl.webkitRequestFullscreen();
}
function updateFullscreen() {
  const on = Boolean(fsElement());
  if (!on) fsExitedAt = Date.now();
  fsBtn.replaceChildren(icon(on ? 'fullscreenExit' : 'fullscreen'));
  fsBtn.setAttribute('aria-label', on ? T('Exit fullscreen (F)') : T('Fullscreen (F)'));
  layoutSubs();
}
document.addEventListener('fullscreenchange', updateFullscreen);
document.addEventListener('webkitfullscreenchange', updateFullscreen);
updateFullscreen();
fsBtn.addEventListener('click', toggleFullscreen);
// The iPad Home Screen app always shows the clock and battery bar over the video, and web apps can't hide
// it: only fullscreen does. So there the player goes fullscreen as it opens (that tap counts as the click
// the browser asks for); the button or iPad's own swipe still leaves it.
const iPadHomeScreen = isStandalone && isIPad;
function immersiveOnOpen() {
  if (!iPadHomeScreen || !elementFullscreen || fsElement()) return;
  try {
    const req = playerEl.requestFullscreen ? playerEl.requestFullscreen() : playerEl.webkitRequestFullscreen();
    req?.catch?.(() => {}); // no tap behind it (Up next, a link): the button is still there
  } catch { /* not allowed right now */ }
}

// iPhones and iPads offer "Undo Typing" when shaken, and anything typed earlier (search, chat, a name)
// stays undoable until the page reloads, so moving the iPad mid-episode popped that box over the video.
// Pages can't switch shake-to-undo off, but WebKit wipes the page's undo history whenever a frame
// unloads, so a blank frame added and removed straight away clears it. Done when a text field loses
// focus and when the player opens; on other devices nothing happens.
const appleTouch = isIPad || /iPhone|iPod/.test(navigator.userAgent);
function forgetTyping() {
  if (!appleTouch || !document.body) return;
  try {
    const f = document.createElement('iframe');
    f.hidden = true;
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    document.body.appendChild(f);
    f.remove();
  } catch { /* nothing to clear */ }
}
if (appleTouch) {
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) setTimeout(forgetTyping, 0);
  }, true);
}

// iPhones don't offer the standard picture-in-picture API to web pages, so the button used to be hidden
// there. Safari's own presentation mode does the same job: use it wherever it's offered.
function webkitPip() {
  return typeof video.webkitSetPresentationMode === 'function' && video.webkitSupportsPresentationMode?.('picture-in-picture') === true;
}
function standardPip() { return Boolean(document.pictureInPictureEnabled && !video.disablePictureInPicture); }
function inPip() { return document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture'; }
function exitPip() {
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  else if (video.webkitPresentationMode === 'picture-in-picture') try { video.webkitSetPresentationMode('inline'); } catch { /* already inline */ }
}
// Safari's presentation mode never says no: it just does nothing. Check a moment later.
function webkitEnterPip(path) {
  try { video.webkitSetPresentationMode('picture-in-picture'); } catch (err) { pipFailed(path, err); return; }
  setTimeout(() => { if (!inPip() && !video.webkitDisplayingFullscreen) pipFailed(`${path} ignored`); }, 2000);
}
// Apps added to the Home Screen on iPhone and iPad can't do picture in picture (WebKit bug 280627), though
// they claim to. Safari can: the button saves the spot and reopens the same video there, at the same second.
// If Apple fixes it, webkitPip() turns true and the button pops out as usual.
const iosHomeScreen = () => isStandalone && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)));
function openInSafari() {
  const session = current;
  saveProgress(true);
  video.pause();
  const url = new URL('/', location.origin);
  if (session?.kind === 'lib' && session.key) {
    url.searchParams.set('play', session.key);
    if (video.currentTime > 1) url.searchParams.set('t', String(Math.floor(video.currentTime)));
  }
  location.assign(`x-safari-${url.href}`);
  // Nothing opened (older iOS): say how to do it by hand.
  setTimeout(() => { if (!document.hidden) toast(T('iPhone only pops videos out in Safari: open Lilin in Safari to use it')); }, 1500);
}
function enterPip() {
  if (!video.currentSrc || inPip()) return;
  if (iosHomeScreen() && !webkitPip()) openInSafari();
  else if (webkitPip()) webkitEnterPip('webkit');
  else if (standardPip()) {
    video.requestPictureInPicture().catch((err) => {
      // Still inside the tap (the refusal comes straight back), so Safari's own mode can have a go.
      if (typeof video.webkitSetPresentationMode === 'function') { reportPip('standard', err); webkitEnterPip('webkit fallback'); }
      else pipFailed('standard', err);
    });
  } else pipFailed('none');
}
function pipFailed(path, err) {
  toast(T(video.readyState < 1 ? 'Picture in picture works once the video has started' : 'Picture in picture isn’t available right now'));
  reportPip(path, err);
}
// The browser's own reason goes to the server log, so failures on phones can be fixed without the phone.
function reportPip(path, err) {
  const v = video;
  const facts = {
    path, error: err ? `${err.name}: ${err.message}` : null,
    standard: Boolean(document.pictureInPictureEnabled), webkit: typeof v.webkitSetPresentationMode === 'function',
    webkitPip: v.webkitSupportsPresentationMode?.('picture-in-picture') ?? null, webkitFullscreen: v.webkitSupportsPresentationMode?.('fullscreen') ?? null,
    mode: v.webkitPresentationMode ?? null, readyState: v.readyState, paused: v.paused, size: `${v.videoWidth}x${v.videoHeight}`,
    src: String(v.currentSrc || '').split(/[?#]/)[0].split('/').slice(-2).join('/'), standalone: isStandalone, night: night.captured,
    tracks: v.textTracks?.length ?? null,
  };
  api('/api/client/report', jsonPost({ kind: 'pip', detail: JSON.stringify(facts) })).catch(() => {});
}
function togglePip() { if (inPip()) exitPip(); else enterPip(); }
const syncPipBtn = () => { pipBtn.hidden = !standardPip() && !webkitPip() && !iosHomeScreen(); };
syncPipBtn();
video.addEventListener('loadedmetadata', syncPipBtn);
pipBtn.replaceChildren(icon('pip'));
pipBtn.addEventListener('click', togglePip);
// Phones: leaving the browser mid-film pops the video out (Chrome asks the page through Media Session).
if (touchScreen()) {
  try { navigator.mediaSession?.setActionHandler('enterpictureinpicture', () => { if (!video.paused && standardPip()) enterPip(); }); } catch { /* older browser */ }
}

// Buffering: a spinner, after a short wait so quick seeks don't flash it.
let spinTimer = null;
function setSpinner(on) {
  clearTimeout(spinTimer);
  if (on) spinTimer = setTimeout(() => { spinner.hidden = false; }, 300);
  else spinner.hidden = true;
}
video.addEventListener('waiting', () => setSpinner(true));
for (const ev of ['playing', 'canplay', 'pause', 'emptied', 'error']) video.addEventListener(ev, () => setSpinner(false));

// ---- subtitle layout ----
// The subtitle layer covers the picture itself, not the black bars around it, and its text is
// sized to the picture. While the controls or the title bar are showing, the lines move just far
// enough to clear them, and slide back when they fade.
// Size, background and position are kept on this device (player-comfort.js): a phone and a TV
// usually want different ones.
let look = subLook();
try {
  // Shadow became the default look on 2026-11-26 (Oliver); every device was switched to it once then, and once
  // more on 2026-12-05 for the ones that had picked another look since. Picking another look afterwards sticks.
  if (!localStorage.getItem('subs:look-shadow-20261205')) { localStorage.setItem('subs:look', 'shadow'); localStorage.setItem('subs:look-shadow-20261205', '1'); }
  look = subLook({ size: localStorage.getItem('subs:size'), background: localStorage.getItem('subs:look'), position: localStorage.getItem('subs:position') });
} catch { /* blocked */ }
function applySubLook() {
  for (const [v] of SUB_BACKGROUNDS) subsEl.classList.toggle(`look-${v}`, look.background === v);
}
applySubLook();

function layoutSubs() {
  if (playerEl.hidden) return;
  const box = stage.getBoundingClientRect();
  // Live TV hides the seek bar (display: none reads as top 0, which lifted every line off the screen):
  // clear the channel strip instead.
  const liveStrip = $('#live-strip');
  const seekTop = seekRow.getClientRects().length ? seekRow.getBoundingClientRect().top
    : !liveStrip.hidden ? liveStrip.getBoundingClientRect().top : controlsEl.getBoundingClientRect().bottom - 60;
  if (!upNextEl.hidden || !skipIntroEl.hidden) {
    playerEl.style.setProperty('--up-next-bottom', `${Math.max(16, playerEl.getBoundingClientRect().bottom - seekTop + 12)}px`);
  }
  const overlay = !upNextEl.hidden ? upNextEl : !skipIntroEl.hidden ? skipIntroEl : null;
  const subtitleBottom = overlay ? Math.min(seekTop - 10, overlay.getBoundingClientRect().top - 10) : seekTop - 10;
  const vr = video.getBoundingClientRect();
  let { left, top, width, height } = vr;
  if (video.videoWidth && video.videoHeight) {
    const scale = Math.min(vr.width / video.videoWidth, vr.height / video.videoHeight);
    width = video.videoWidth * scale;
    height = video.videoHeight * scale;
    left += (vr.width - width) / 2;
    top += (vr.height - height) / 2;
  }
  if (playerEl.classList.contains('is-zoomed')) { // player-zoom: the picture runs past the stage; subtitles stay on the part you see
    const r = Math.min(left + width, box.right), b = Math.min(top + height, box.bottom);
    left = Math.max(left, box.left); top = Math.max(top, box.top); width = r - left; height = b - top;
  }
  // A phone held upright shows a short strip of picture with empty black above and below: when
  // three lines fit between the picture and the controls, the dialogue goes there instead of over
  // the picture. (The controls take up their space even while faded, so this doesn't jump around.)
  const below = subtitleBottom - (top + height);
  const sizeOver = Math.min(Math.max(height * 0.05, 15), 52) * look.size; // ~1/20 of the picture's height
  const sizeUnder = Math.min(Math.max(width * 0.045, 15), 26) * look.size;
  const outside = below >= sizeUnder * 1.45 * 3 + sizeUnder; // three lines and a gap
  subsEl.classList.toggle('subs-below', outside);
  Object.assign(subsEl.style, {
    left: `${left - box.left}px`, top: `${top - box.top}px`, width: `${width}px`, height: `${height}px`,
    fontSize: `${outside ? sizeUnder : sizeOver}px`,
  });
  // Under the picture there's nothing to clear, so the position choice applies over it only.
  const raise = outside ? 0 : height * subRaise(look.position);
  subsEl.style.setProperty('--raise', `${raise}px`);
  let lift = 0;
  let drop = 0;
  if (playerEl.classList.contains('ui-visible') || !upNextEl.hidden) {
    const gap = height * 0.05;
    lift = Math.max(0, top + height - gap - raise - subtitleBottom);
    if (playerEl.classList.contains('ui-visible')) drop = Math.max(0, $('#player-close').getBoundingClientRect().bottom + 10 - (top + gap));
  }
  subsEl.style.setProperty('--lift', `${lift}px`);
  subsEl.style.setProperty('--drop', `${drop}px`);
}
const playerResize = new ResizeObserver(layoutSubs);
playerResize.observe(stage);
playerResize.observe(controlsEl);
video.addEventListener('loadedmetadata', layoutSubs);

const LOOK_KEYS = { size: 'subs:size', background: 'subs:look', position: 'subs:position' };
function setSubLook(key, v) {
  look = subLook({ ...look, [key]: v });
  try { localStorage.setItem(LOOK_KEYS[key], String(v)); } catch { /* blocked */ }
  ccMenu.querySelectorAll(`[data-look="${key}"] button`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === String(look[key]))));
  applySubLook();
  layoutSubs();
}
// One line each: a label, then the choices side by side.
function subLookRows() {
  const row = (key, label, options) => h('div', { class: 'cc-row', role: 'group', 'aria-label': T('Subtitle {0}', label.toLowerCase()), 'data-look': key },
    h('span', { class: 'cc-nudge-label' }, label),
    h('div', { class: 'cc-choices' }, options.map(([text, v, name]) => h('button', {
      type: 'button', 'data-value': String(v), 'aria-label': name || text, 'aria-pressed': String(String(look[key]) === String(v)),
      onclick: () => setSubLook(key, v),
    }, text))));
  return [
    row('size', T('Size'), SUB_SIZES.map(([text, v, name]) => [text, v, T('{0} subtitles', name)])),
    row('background', T('Style'), SUB_BACKGROUNDS.map(([v, text]) => [text, v, T('{0} behind subtitles', text)])),
    row('position', T('Height'), SUB_POSITIONS.map(([v, text]) => [text, v, T('Subtitles {0} on the picture', text.toLowerCase())])),
  ];
}

// C turns subtitles off, or back on in the language used last.
let lastSubLang = null;
async function toggleSubs() {
  if (!current || ccBtn.hidden) return;
  if (ccActive) {
    lastSubLang = ccActive;
    pickPlayerSub(current, current, { code: null, name: T('Off') }, { quiet: true, remember: true });
    osd(T('Subtitles off'));
    return;
  }
  let pref = lastSubLang;
  try { pref ||= localStorage.getItem('subs:lang'); } catch { /* blocked */ }
  const l = ccLangs.find((x) => x.code === pref) || ccLangs.find((x) => x.saved) || ccLangs[0];
  if (!l) return;
  const session = current;
  await pickPlayerSub(session, session, l);
}

// ---- keyboard ----
const SHORTCUTS = [
  [T('Space or K'), T('Play or pause')],
  ['← →', T('Back or forward 5 s')],
  ['J L', T('Back or forward 10 s')],
  [T('Hold Space'), T('Play at 2× while held')],
  ['↑ ↓', T('Volume')],
  ['M', T('Mute')],
  ['F', T('Fullscreen')],
  ['C', T('Subtitles on or off')],
  ['N', T('Night mode')],
  ['S', T('Skip intro or recap (while it shows)')],
  ['P', T('Picture in picture')],
  ['Z', T('Picture size: fit, zoom or fill')],
  ['E', T('Episodes (shows)')],
  [T('I or right-click'), T('Stats for nerds')],
  ['0 – 9', T('Jump to 0% – 90%')],
  ['?', T('These shortcuts')],
];
function toggleHelp() {
  if (helpEl.hidden) {
    closePlayerMenus('help');
    helpEl.replaceChildren(
      h('p', { class: 'help-title' }, T('Keyboard shortcuts')),
      h('dl', {}, SHORTCUTS.filter(([keys]) => keys !== 'C' || !plainMedia(current)).map(([keys, what]) => h('div', {}, h('dt', {}, keys), h('dd', {}, what)))));
  }
  helpEl.hidden = !helpEl.hidden;
}
document.addEventListener('click', (e) => { if (!helpEl.hidden && !helpEl.contains(e.target)) helpEl.hidden = true; });

// Stats for nerds (I, or right-click / long-press on the picture): see player-stats.js.
const signed = (n) => `${n > 0 ? '+' : ''}${Number(n.toFixed(3))} s`;
const streamStats = createStreamStats({
  video, host: playerEl, api,
  context: () => {
    const session = current;
    const lang = ccLangs.find((l) => l.code === ccActive);
    const timing = ccSync && [ccSync.state, ccSync.offset ? T('fixed {0}', signed(ccSync.offset)) : '', ccSync.manual ? T('nudged {0}', signed(ccSync.manual)) : '',
      party?.offsets?.[ccActive] ? T('room {0}', signed(party.offsets[ccActive])) : ''].filter(Boolean).join(', ');
    return {
      title: $('#player-title').textContent,
      delivery: session?.kind === 'clip' ? T('Clip · direct play') : session?.kind === 'note' ? T('Note video · direct play')
        : session?.kind === 'part' ? T('Live 1080p stream, made while the video downloads') : '',
      audio: session?.audio?.activeLabel || '',
      subtitles: lang ? `${lang.name || lang.code}${lang.saved ? T(' · saved on the server') : ''}${nativeSubs ? T(' · drawn by the browser') : ''}${timing ? T(' · timing {0}', timing) : ''}` : '',
      party: party ? [party.isHost ? T('host') : T('guest'), party.connected ? T('connected') : T('reconnecting'), T('clock {0} ms off', Math.round(party.clockOffset)),
        T('rtt {0} ms', Math.round(party.rtt)), $('#watch-members').textContent].filter(Boolean).join(' · ') : '',
      casting: onTvVersion ? T('AirPlay · TV version') : video.webkitCurrentPlaybackTargetIsWireless ? 'AirPlay'
        : video.remote?.state === 'connected' ? T('Remote playback') : inPip() ? T('Picture in picture') : '',
    };
  },
});
function toggleStats() {
  if (!streamStats.isOpen()) closePlayerMenus('stats');
  streamStats.toggle();
}
stage.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!holdSpeed.busy()) toggleStats(); }); // player-qol: a long-press while it plays is hold for 2×

const seekToFraction = (f) => {
  if (!isFinite(video.duration)) return;
  if (party) party.control('seek', video.duration * f);
  else { video.currentTime = video.duration * f; updateTime(); }
};
const nudgeVolume = (d) => {
  if (!canSetVolume) return;
  setVolume((video.muted ? 0 : video.volume) + d);
  osd(T('Volume {0}%', Math.round(video.volume * 100)));
};
const PLAYER_KEYS = {
  ' ': () => togglePlay(true), k: () => togglePlay(true),
  ArrowLeft: () => skip(-5), ArrowRight: () => skip(5), j: () => skip(-10), l: () => skip(10),
  ArrowUp: () => nudgeVolume(0.05), ArrowDown: () => nudgeVolume(-0.05),
  m: toggleMute, f: toggleFullscreen, c: toggleSubs, p: togglePip, '?': toggleHelp, i: toggleStats,
  n: () => setNight(!night.on, true), z: cycleZoom, e: () => { if (playerEpisodes.usable()) playerEpisodes.toggle(); }, s: () => { if (!skipIntroEl.hidden) skipIntro(); },
  Home: () => seekToFraction(0), End: () => seekToFraction(0.999),
};
// Keys typed into a menu or a text field are left alone.
const playerKeyTarget = (e) => !playerEl.hidden && !e.ctrlKey && !e.metaKey && !e.altKey
  && !e.target.closest?.('.cc-menu, .eps-panel, #up-next, #part-popup, #watch-bar, #live-chat, .ml-layer') && !e.target.matches?.('input:not([type="range"]), textarea, select');
document.addEventListener('keydown', (e) => {
  if (!playerKeyTarget(e)) return;
  if (e.key === 'Tab') { showPlayerUi(); return; } // hidden controls can't take focus
  const key = e.key === '/' && e.shiftKey ? '?' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (current?.live && liveKey(key)) { e.preventDefault(); showPlayerUi(); return; }
  if (key === ' ' && holdSpeed.spaceDown(e.repeat)) { e.preventDefault(); return; } // player-qol: held = 2×, a tap toggles on release
  const run = PLAYER_KEYS[key] ?? (/^[0-9]$/.test(key) ? () => seekToFraction(Number(key) / 10) : null);
  if (!run) return;
  e.preventDefault(); // also keeps Space from pressing whichever button has focus
  run();
  if (key !== '?') showPlayerUi();
});
document.addEventListener('keyup', (e) => { if (e.key === ' ' && playerKeyTarget(e)) e.preventDefault(); });

// Save and pause the old file before installing a new identity. This runs for both ordinary
// closes and Next episode, which keeps the same overlay, fullscreen element and history entry.
function resetPlayerMedia() {
  reportPlayerExit(current); // Activity: before the save, which may mark it finished
  playbackPulse.leave(current); // pulse: this sitting's health record closes
  saveProgress(true);
  momentsUI.stop(); // friends: leave Clip a moment
  ghostsUI.stop(); // ghost reactions
  playedSince = 0; playTick = null;
  seekPreview.load(null);
  const old = current;
  resetAudioSelection(old);
  creditsCard?.leave();
  dozeUI.closed(); // doze: the Still watching? card and the player's offer go with the video
  current = null;
  old?.abort?.abort();
  old?.nextAbort?.abort();
  leaveWatchRoom();
  video.pause();
  if (sourceMetadataHandler) video.removeEventListener('loadedmetadata', sourceMetadataHandler);
  sourceMetadataHandler = null;
  resetCasting();
  clearSubTracks();
  ccLangs = [];
  closeCcMenu();
  ccBtn.hidden = true;
  closeAudioMenu();
  audioBtn.hidden = true;
  closeNightMenu();
  closeQualityMenu();
  closeFsGuide();
  qualityBtn.hidden = true;
  helpEl.hidden = true;
  endSeek(false);
  audioWatch = null;
  lastSave = lastPush = 0;
  lastTap = { at: 0, side: 0, uiWas: false, skipped: false };
  skipTotal = skipAt = 0;
  clearTimeout(osdTimer);
  osdEl.classList.remove('show');
  $('#player-note').hidden = true;
  $('#player-error').hidden = true;
  setSpinner(false);
  video.removeAttribute('src');
  video.load();
  updateUpNext();
}

async function preparePlayerSource(f, watchSession, signal) {
  // plays: what this browser decodes, so the server can hand it a live stream of a file it can't play as it is.
  const ask = `variant=${baseVariant()}&quality=${wantedQuality(f)}${noMkv() ? '&nomkv=1' : ''}&plays=${extraPlayable()}`;
  const link = await api(watchSession ? `${watchSession.base}/play-link?clientId=${encodeURIComponent(watchClient)}&${ask}`
    : `/api/play-link?kind=${f.kind}&id=${encodeURIComponent(mediaId(f))}&${ask}`, { signal });
  const response = await fetch(link.url, { headers: { Range: 'bytes=0-0' }, signal });
  if (!response.ok) {
    let message = T('The server responded with {0}.', response.status);
    try { message = (await response.json()).error || message; } catch { /* keep default */ }
    throw new Error(message);
  }
  response.body?.cancel()?.catch(() => {});
  return link;
}

// Player heading: the TMDB show name, then the episode spelled out with its TMDB title,
// e.g. "House · Season 3, Episode 2: Cane & Able". Films and clips keep their own title.
function playerEpisodeText(f) {
  if (f.season == null) return '';
  if (f.episode == null) return T('Season {0}', f.season);
  const eps = f.episodeEnd != null && f.episodeEnd > f.episode ? T('Episodes {0}–{1}', f.episode, f.episodeEnd) : T('Episode {0}', f.episode);
  return T('Season {0}, {1}{2}', f.season, eps, f.episodeName ? `: ${f.episodeName}` : '');
}
function setPlayerTitle(f) {
  const show = f.show != null ? state.libraryShows.find((s) => s.id === f.show) : null;
  const name = show?.title || f.filmTitle || f.title || '';
  const episode = playerEpisodeText(f);
  $('#player-title').replaceChildren(name, ...(episode ? [h('span', { class: 'player-episode' }, `${name ? ' \u00b7 ' : ''}${episode}`)] : []));
  $('#player-title').title = $('#player-title').textContent;
}

// Before a library video starts: a quick connection test (connection.js) and the bitrates of its versions. The best
// version that fits the connection plays (a version picked by hand stays), and when even the lightest is too heavy,
// the live 1080p/720p stream of it. Waits at most ~3 s; unknown speed or bitrates = as before.
let fitToken = 0;
async function fitToConnection(f, { mbps: given = null } = {}) {
  const vers = f.versions?.length > 1 ? f.versions : [f];
  const [mbps, rates] = await Promise.all([
    given > 0 ? given : speedWithin(3000), // given: what the line really carried (stepDownAfterStalls)
    api(`/api/bitrates?ids=${vers.map((v) => encodeURIComponent(v.id)).join(',')}`).then((r) => r.bitrates || {}).catch(() => ({})),
  ]);
  if (!mbps) return f;
  const rated = vers.map((v) => ({ ...v, kbps: rates[v.id]?.kbps || 0, height: rates[v.id]?.height || 0 }));
  // Smooth beats sharp (Oliver 12-10): a version picked by hand earlier stays only while the line carries it.
  // A pick made in this sitting (session.manual) never reaches here: those reloads skip the fit.
  const own = rated.find((v) => v.id === f.id) || rated[0];
  const handPicked = f.versionKey && versionPicks[f.versionKey] && fits(own.kbps, mbps);
  const pick = (vers.length > 1 && !handPicked && versionForSpeed(rated, mbps)) || own;
  const chosen = pick.id === f.id ? f : libraryFile({ ...vers.find((v) => v.id === pick.id), versions: f.versions });
  const stream = streamFor(pick.kbps, mbps, pick.height);
  if (pick.id !== f.id || stream) console.info(`[connection] ${mbps} Mbps: ${pick.versionLabel || pick.name || pick.id} (${pick.kbps} kbps)${stream ? `, live ${stream}p stream` : ''}`);
  const note = stream ? T('Your connection is slow for this video: playing a lighter {0}p stream.', stream)
    : pick.id !== f.id ? T('Playing the {0} version: it suits your connection.', (pick.versionLabel || '').split(' · ')[0] || T('lighter')) : '';
  return { ...chosen, speedStream: stream, speedNote: note };
}

async function loadPlayerMedia(f, opts = {}) {
  if (viewAsUi.noPlay()) return; // view as: read-only, nothing plays (rooms and channels included)
  pictureZoom.forTitle(nightKey(f)); // player-zoom: per show / film, not carried over from the last thing watched
  if (!opts.fitted) playbackPulse.opening(); // pulse: Play was pressed (the connection check below counts as waiting)
  if (f.kind === 'lib' && !opts.fitted && !(opts.startAt > 0) && !opts.watchRoom && !party && !opts.prepared) {
    const token = ++fitToken;
    setSpinner(true);
    const fitted = await fitToConnection(f).catch(() => f);
    if (token !== fitToken) return;
    // wanted: what plays on a fast line, the ceiling for stepping back up (stepUpCheck)
    return loadPlayerMedia({ ...fitted, wanted: f.wanted || f }, { ...opts, fitted: true });
  }
  fitToken++;
  if (current && opts.startAt > 0) {
    const [was, now] = [watchAbout(current), watchAbout(f)];
    if (was.titleKey && was.titleKey === now.titleKey && was.season === now.season && was.episode === now.episode) current.carriesOn = true; // Activity: not an exit
  }
  resetPlayerMedia();
  const session = current = { ...f, origin: f.origin || f, ready: false, renewing: false, sourceUrl: null, hlsSourceUrl: null, hlsPlayer: null, openedAt: Date.now(), loadedAt: null, exitReported: false, abort: new AbortController(), creditsAt: null, creditsGuess: null, intro: null, recap: null, introDone: false,
    upNextDismissed: false, upNextBusy: false, upNextError: '', upNextAnnounced: null, autoLeft: null, autoTimer: null };
  if (opts.manual) session.manual = true; // a version picked while watching: step-downs leave it alone
  playbackPulse.begin(session, opts); // pulse: a sitting begins (or carries on after Try again / a reconnect)
  if (opts.audioLanguage) session.carryAudio = audioLanguage(opts.audioLanguage); // picked on the Play now stream
  rememberOpenPlayer(f, opts); // a reload comes back to this video
  dozeUI.opened(session, autoChain > 0, Boolean(opts.watchRoom || party)); // doze: started by a person, or by the countdown with nobody touching anything
  syncSettingsBtn();
  setPlayerTitle(f);
  pauseScreen.load(f.live || !['lib', 'part'].includes(f.kind) ? null : session); // the pause screen's title
  stayCredits.load(session, () => updateUpNext()); // stinger: session.stinger for the credits card and Watch Together
  momentsUI.sync(); // friends: the Clip a moment button for library videos
  ghostsUI.sync(); // ghost reactions on this film or episode
  playQueue.playing(session, { room: Boolean(opts.watchRoom) }); // queue: it leaves the queue; a shuffle goes on or ends
  playerEpisodes.close(); playerEpisodes.sync(); // player-episodes: the button for episodes only
  syncMedialogBtn(); // medialog
  playerEl.classList.toggle('is-clip', plainMedia(f));
  updatePlayState();
  updateTime();
  showPlayerUi();
  setSpinner(true);
  renderNightMenu();
  // Clips use the same player without what only library media has: subtitles, audio choices,
  // casting, Watch Together, Up next and resume points. They play straight from the clips folder.
  if (f.kind === 'clip') {
    renderParty();
    const clipBase = `/api/clips/${encodeURIComponent(f.id)}/preview`;
    seekPreview.load({ indexUrl: clipBase, sheetUrl: (n, key) => `${clipBase}/${n}.jpg?k=${key}` });
    setPlayerSource(`/api/clips/${encodeURIComponent(f.id)}/video`, session);
    video.play().catch(() => { /* autoplay blocked: the controls are there */ });
    return;
  }
  // friends: a shared moment (moments.js), from its own small file; its subtitles drawn like any others.
  if (f.kind === 'moment') {
    renderParty();
    seekPreview.load(null);
    setPlayerSource(`${f.url}/video.mp4`, session);
    if (f.subtitles) {
      // No `default`: Safari would show its own copy of the cues under Lilin's. Modes are set again once
      // the file loads, like the other subtitle tracks.
      const track = h('track', { kind: 'subtitles', srclang: 'und', label: T('Subtitles'), src: `${f.url}/subs.vtt` });
      video.append(track);
      ccActive = 'und'; applySubModes();
      track.addEventListener('load', applySubModes);
    }
    video.play().catch(() => { /* autoplay blocked: the controls are there */ });
    return;
  }
  // A video attached to a note: streamed from the notes store (byte ranges), no timeline previews.
  if (f.kind === 'note') {
    renderParty();
    seekPreview.load(null);
    setPlayerSource(`/api/admin/notes/files/${encodeURIComponent(f.id)}?view=1`, session);
    video.play().catch(() => { /* autoplay blocked: the controls are there */ });
    return;
  }
  // Still downloading: a live stream of what's there so far. The finished file takes over when it's ready.
  if (f.kind === 'part') {
    const watchSession = opts.watchRoom ? attachWatchRoom(opts.watchRoom, opts.roomJoined) : null;
    renderParty();
    seekPreview.load(null);
    playPartial(session, {
      video, playerEl, seekEl, api, $,
      isCurrent: (s) => current === s,
      setSource: setPlayerSource,
      setHlsSource,
      room: () => party,
      onMetadata: (s) => {
        // Subtitles once the stream is open (before that the download may not even have its file list). They come
        // from OpenSubtitles and are saved where the finished file goes, so they stay on after switching to it.
        if (!s.subsAsked) { s.subsAsked = true; setupPlayerSubs(f, s); }
        if (party) { party.sync(); return; }
        // Resume, but not further than the download has reached.
        const saved = savedProgress(s);
        const reach = (s.part?.inOrder || 0) * video.duration - 20;
        const at = saved && saved.time < video.duration - 90 ? Math.min(saved.time, reach) : 0;
        if (at > 30) { video.currentTime = at; }
      },
      setSpinner,
      showNote: (text) => { if (gettingReady.active()) return; const note = $('#player-note'); note.textContent = text; note.hidden = false; },
      hideNote: () => { $('#player-note').hidden = true; },
      milestone: (key) => playbackPulse.milestone(session, key),
      starting: (status, ready) => {
        if (!gettingReady.active()) return;
        gettingReady.update(ready ? { phase: 'opening' } : { phase: 'starting', startProgress: status?.startProgress, startEta: status?.startEta });
        // A browser that won't start the sound by itself this long after the tap (iPhone): the player's own Play shows.
        if (ready) setTimeout(() => { if (current === session && gettingReady.active() && video.paused) { readyRun = null; gettingReady.hide(); showPlayerUi(); } }, 6000);
      },
      // The download was removed (by its owner, or swapped for a better copy): another copy of the same title plays
      // instead of a dead end (12-20: "That download no longer exists" after a broken copy was cleared).
      showError: (text, { gone = false } = {}) => {
        const fail = () => { if (current === session) showPlayerError(text, { title: T('Can’t play this yet') }); };
        if (!gone || session.goneTried) return fail();
        session.goneTried = true;
        replayGone(session).then((ok) => { if (!ok) fail(); }, fail);
      },
      fullItem: (id) => state.library.find((x) => x.id === id && !x.converting) || null,
      // The Audio menu for a video that's still downloading (player-partial.js remakes the stream on a pick).
      partAudio: (s, tracks, actual, pick) => {
        if (current !== s) return;
        const list = tracks.filter((t) => Number.isSafeInteger(t.index) && Number.isSafeInteger(t.audioIndex));
        const a = s.audio = { generation: 0, source: `part:${s.key}`, actual, default: actual, tracks: list, pending: null, failed: null, error: '',
          usingFallback: true, sourceMatches: false, userChoice: false, partPick: pick };
        a.activeLabel = audioLabel(a, actual);
        renderAudioControls();
      },
      // Asking also moves its sound/video copy to the front of the queue. Nothing Lilin can fix = offer it anyway.
      fullPlays: async (id) => {
        try {
          const a = await api(`/api/media/lib/${encodeURIComponent(id)}/audio?plays=${extraPlayable()}`, { signal: session.abort.signal });
          return !a.known || !a.fixable || Boolean(a.browserSafe && a.aligned && a.videoSafe !== false);
        } catch { return false; }
      },
      switchToFull: (item, { audioLanguage: language = null } = {}) => {
        const at = video.currentTime || 0;
        session.carriesOn = true; // Activity: the finished file takes over, nobody left
        saveProgress(true);
        loadPlayerMedia(libraryFile(item), { startAt: at, ...(language ? { audioLanguage: language } : {}) });
      },
      leave: closeTopOverlay,
      toast,
    });
    // The room connects now, not once the stream opens: the start of the video can take a minute to download,
    // and a viewer who isn't heard from for 20 s leaves the room. Until their video is ready the room waits.
    if (watchSession) {
      watchSession.start().catch((error) => {
        if (current === session && party === watchSession) { leaveWatchRoom(); video.pause(); roomFailed(error); }
      });
    }
    return;
  }
  const watchSession = opts.watchRoom ? attachWatchRoom(opts.watchRoom, opts.roomJoined) : null;
  renderParty();
  // Intro and credits lookups are optional and never delay playback. The intro is needed first, and
  // both share the server's one-at-a-time audio decoding, so the credits are asked for after it.
  loadPlayerIntro(session).finally(() => { loadPlayerCredits(session); loadPlayerRecap(session); });
  // Asking for the timeline previews early lets the server make them while the video plays.
  const previewBase = `/api/media/${session.kind}/${encodeURIComponent(mediaId(session))}/preview`;
  seekPreview.load({ indexUrl: previewBase, sheetUrl: (n, key) => `${previewBase}/${n}.jpg?k=${key}` });
  let link;
  try { link = opts.prepared || await preparePlayerSource(f, watchSession, session.abort.signal); }
  catch (error) {
    if (current !== session) return;
    if (party === watchSession && watchSession) leaveWatchRoom();
    setSpinner(false);
    if (watchSession) roomFailed(error);
    else showPlayerError(error.message, { title: T('Couldn’t start this video') });
    return;
  }
  if (current !== session) return;
  session.browserName = link.name;
  session.quality = link.quality || 'original';
  session.sourceHeight = link.sourceHeight || null;
  renderQualityMenu();
  const onMeta = () => {
    if (party) { party.sync(); return; }
    const end = Number.isFinite(video.duration) ? Math.max(0, video.duration - 1) : Infinity;
    if (opts.startAt > 0) { resumeAt(session, Math.min(opts.startAt, end)); return; } // a version switch
    const saved = savedProgress(session);
    if (saved && saved.time > 30 && (!Number.isFinite(video.duration) || saved.time < video.duration - 90)) resumeAt(session, saved.time);
  };
  if (link.ext === 'm3u8' && !playsHls()) attachStream(session, link.url, onMeta, f);
  else setPlayerSource(link.url, session, onMeta);
  if (f.speedNote) osd(f.speedNote);
  if (!party) watchCastTargets();
  if (opts.castHint && canCastFromBrowser) {
    const note = $('#player-note');
    note.textContent = hasAirPlay
      ? T('Tap the AirPlay button in the controls below to pick a TV. No button means there’s no AirPlay TV on this network.')
      : T('Tap the cast button in the controls below to pick a TV. No button means there’s no Chromecast on this network.');
    note.hidden = false;
    airplayBtn.classList.add('is-hint');
  }
  setupPlayerSubs(f, session);
  watchAudio(f, session);
  if (watchSession) {
    try { await watchSession.start(); }
    catch (error) { if (current === session && party === watchSession) { leaveWatchRoom(); video.pause(); roomFailed(error); } }
  } else video.play().catch(() => { /* autoplay blocked: the controls are there */ });
}

let lastTimePassed = false; // previously: the card's own Continue is starting the video
// A Play now video whose download has finished and moved into the library plays the library copy: a reload of the
// player, or a download card still on screen, would otherwise ask for a download that's gone ("That download no
// longer exists" on an iPhone that reloaded the tab mid-film).
function finishedCopyOf(f) {
  if (f?.kind !== 'part' || !f.mediaKey) return null;
  for (const x of state.libraryItems || state.library || []) {
    if (x.converting) continue;
    if (x.mediaKey === f.mediaKey) return x;
    const v = x.versions?.find((c) => c.mediaKey === f.mediaKey && !c.converting);
    if (v) return v;
  }
  return null;
}
async function openPlayer(f, opts = {}) {
  if (viewAsUi.noPlay()) return; // view as: read-only, nothing plays
  const finished = opts.watchRoom ? null : finishedCopyOf(f);
  if (finished) f = libraryFile(finished);
  // together: a watch-along pact asks first before Play takes you past your partner (together.js gate)
  const pact = !opts.watchRoom && !opts.pactOk && pactsUI.gated(pactTarget(f)) ? await pactsUI.gate(pactTarget(f), { room: true }) : null;
  if (pact === false) return;
  // previously: back after 10 days or more, "Last time" shows first; its Continue comes back here
  if (!pact?.room && !lastTimePassed && lastTime.intercept(f, opts, (o) => { lastTimePassed = true; try { return openPlayer(f, { ...o, pactOk: true }); } finally { lastTimePassed = false; } })) return; // (a room with a friend skips it)
  openPlayerShell(opts);
  nightWanted = nightRemembered(f);
  if (nightWanted !== night.on && nightAvailable()) night.set(nightWanted); // opening the player is a click
  if (pact?.room) return loadPlayerMedia(f, opts).then(() => pactHost(pact.room, pact.key)); // together: Watch together now
  return loadPlayerMedia(f, opts);
}
// Discover's Continue watching row and an open title page (Resume · X min left) follow a new watch position
// at once: after closing the player (ebi 12-13: it took a reload) and after a doze undo.
function redrawPlaceViews() {
  const old = state.view === 'discover' && $('#discover-body .discover-content > .continue-shelf');
  if (old) {
    const fresh = continueRow(), x = old.querySelector('.shelf-items')?.scrollLeft || 0;
    if (fresh) { old.replaceWith(fresh); const list = fresh.querySelector('.shelf-items'); if (list) list.scrollLeft = x; } else old.remove();
  }
  if (titleView.ref && $('#sheet').classList.contains('open') && !sheetBusy()) { const top = $('#sheet').scrollTop; renderTitle(); $('#sheet').scrollTop = top; }
}
// The player over everything, with nothing loaded yet: openPlayer loads a video into it, Getting it ready waits in it.
function openPlayerShell(opts = {}) {
  const opener = opts.opener || document.activeElement;
  themeMusic.stop(); // theme: pressing play ends the show page's song
  (opts.replace ? swapTopOverlay : pushOverlay)(() => {
    stopReady();
    resetPlayerMedia();
    playQueue.playerClosed(); // queue: a shuffle lasts one sitting
    playerEpisodes.close(); // player-episodes
    forgetOpenPlayer(); // closed on purpose: a reload stays out of the player
    clearSleep();
    setTheme(pageThemeColor);
    if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    exitPip();
    playerEl.hidden = true;
    streamStats.close();
    document.body.style.overflow = '';
    document.body.classList.remove('in-player');
    opener?.focus?.({ preventScroll: true });
    if (state.view === 'library') { libraryRenderPending = true; renderUpdatedLibrary(); }
    redrawEpisodeList(); // spoilers: an episode finished meanwhile moves the line on the page underneath
    redrawPlaceViews(); // Continue watching + the title page's Resume show where you stopped, no reload
  });
  playerEl.hidden = false;
  document.body.style.overflow = 'hidden';
  document.body.classList.add('in-player');
  setTheme('#000000');
  $('#player-close').focus({ preventScroll: true });
  immersiveOnOpen();
  forgetTyping();
}

// ---- Up next ----
const upNextEl = $('#up-next');
const upNextTitle = $('#up-next-title');
const upNextArt = $('#up-next-art');
const upNextPlay = $('#up-next-play');
const upNextDismiss = $('#up-next-dismiss');
const upNextError = $('#up-next-error');
const upNextStatus = $('#up-next-status');
let upNextLayoutSignature = '';
// The credits card (credits-card.js): at the credits the picture moves into a corner and Up next joins the song.
const creditsCard = createCreditsCard({ h, api, playerEl, stage, video, upNextEl,
  gapBelow: () => (seekRow.getClientRects().length ? Math.max(16, stage.getBoundingClientRect().bottom - seekRow.getBoundingClientRect().top) : 96),
  onChange: () => { requestAnimationFrame(layoutSubs); },
  look: (ref) => creditsLook(ref), episode: (next) => creditsEpisode(next), fmtRuntime: (min) => fmtRuntime(min),
  fmtDay: (date) => date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) });
// The card's backdrop (the server's textless 1440p+ pick, at the size this screen needs) and the title's logo.
async function creditsLook(ref) {
  const page = await pageInfo(ref.type, ref.id).catch(() => null);
  const show = ref.type === 'tv' ? state.libraryShows.find((x) => x.tmdbId === ref.id) : null;
  const film = ref.type === 'movie' ? state.library.find((f) => f.tmdbId === ref.id && f.backdrop) : null;
  const backdrop = bigArt(page?.backdrop || show?.backdrop || film?.backdrop || null, Infinity);
  let logo = null;
  if (page?.logo?.url) {
    const dark = await logoIsDark(page.logo.url);
    logo = { url: innerWidth * (devicePixelRatio || 1) > 900 ? page.logo.url.replace('/t/p/w500/', '/t/p/original/') : page.logo.url, dark };
  }
  return { backdrop, logo };
}
// The next episode's synopsis, runtime and air date, from TMDB's season data (kept an hour).
async function creditsEpisode(next) {
  const show = state.libraryShows.find((x) => x.id === next.show);
  if (!show?.tmdbId || next.season == null || next.episode == null || !state.status?.search) return next.overview ? { overview: next.overview } : null;
  const d = await cachedFor(`/api/tv/${show.tmdbId}/season/${next.season}`, 60 * 60 * 1000).catch(() => null);
  const ep = d?.episodes?.find((e) => e.number === next.episode);
  // spoilers: past a gap, the next one's description stays hidden like its picture
  return ep ? { overview: upNextHidden(current, next) ? '' : ep.overview, runtime: ep.runtime, airDate: ep.airDate } : null;
}
let autoChain = 0; // episodes started by the countdown since the last key press, click or tap

// ---- skip intro ----
// The opening titles come from the server (credits.js): a chapter, or the theme song shared with the
// season's other episodes. The button shows while they play; Settings → Intros can skip them on its own,
// once per playback, so seeking back to watch the intro is left alone. In Watch Together only the
// host can seek, so only the host gets the button, and nothing skips on its own.
// The same button says Skip recap during a "Previously on…" recap (also from credits.js: the opening minutes
// matching scenes of the episodes before). Recaps are never skipped on their own: some people want them.
const skipIntroEl = $('#skip-intro');
async function loadPlayerIntro(session) {
  try {
    const data = await api(`/api/media/${session.kind}/${encodeURIComponent(mediaId(session))}/intro`, { signal: session.abort.signal });
    if (current !== session) return;
    const start = Number(data.intro?.start), end = Number(data.intro?.end);
    session.intro = Number.isFinite(start) && Number.isFinite(end) && end - start >= 5 ? { start, end } : null;
    updateSkipIntro();
  } catch { /* No known intro: no button. */ }
}
async function loadPlayerRecap(session) {
  if (session.kind !== 'lib') return;
  try {
    const data = await api(`/api/media/${session.kind}/${encodeURIComponent(mediaId(session))}/recap`, { signal: session.abort.signal });
    if (current !== session) return;
    const start = Number(data.recap?.start), end = Number(data.recap?.end);
    session.recap = Number.isFinite(start) && Number.isFinite(end) && end - start >= 5 ? { start, end } : null;
    updateSkipIntro();
  } catch { /* No known recap: no button. */ }
}
// 'recap', 'intro' or null: what the button would skip right now.
function skipShowing(session = current) {
  if (!session?.ready || (party && !party.isHost) || seeking != null || video.ended) return null;
  const t = video.currentTime;
  if (session.recap && t >= session.recap.start - 0.25 && t < session.recap.end - 1) return 'recap';
  if (session.intro && t >= session.intro.start - 0.25 && t < session.intro.end - 1) return 'intro';
  return null;
}
const introShowing = (session = current) => skipShowing(session) != null;
function updateSkipIntro() {
  const session = current;
  const kind = skipShowing(session), show = kind != null;
  if (kind === 'intro' && prefs().skipIntro === 'auto' && !party && !session.introDone && !video.paused && !video.seeking) {
    skipIntro();
    return;
  }
  if (show) {
    const label = kind === 'recap' ? T('Skip recap') : T('Skip intro');
    const text = skipIntroEl.firstChild; // the text before the icon
    if (text?.nodeType === 3 && text.nodeValue.trim() !== label) text.nodeValue = `\n      ${label}\n      `;
  }
  if (skipIntroEl.hidden === !show) return;
  skipIntroEl.hidden = !show;
  playerEl.classList.toggle('has-skip-intro', show);
  layoutSubs();
}
function skipIntro() {
  const session = current;
  const kind = skipShowing(session);
  if (!kind) return;
  if (kind === 'intro') session.introDone = true;
  const to = session[kind].end;
  if (party) party.control('seek', to);
  else { video.currentTime = to; updateTime(); }
  updateSkipIntro();
}
skipIntroEl.addEventListener('click', (e) => { e.stopPropagation(); skipIntro(); });
for (const event of ['timeupdate', 'seeking', 'seeked', 'play', 'ended', 'emptied']) video.addEventListener(event, updateSkipIntro);

// Asked again while neither answer is known: the guess needs the episode's subtitles, and those are often
// still being downloaded when playback starts (Rings of Power E05 got no Next episode that way).
const CREDITS_RETRY_MS = 60_000;
const CREDITS_RETRIES = 20;
async function loadPlayerCredits(session, tries = 0) {
  try {
    const data = await api(`/api/media/${session.kind}/${encodeURIComponent(mediaId(session))}/credits`, { signal: session.abort.signal });
    if (current !== session) return;
    session.creditsAt = Number.isFinite(data.creditsAt) && data.creditsAt > 0 ? data.creditsAt : null;
    session.creditsGuess = Number.isFinite(data.creditsGuess) && data.creditsGuess > 0 ? data.creditsGuess : null;
    session.creditsEnd = Number.isFinite(data.creditsEnd) && data.creditsEnd > 0 ? data.creditsEnd : null; // player-qol: where the ending stops (the seek bar's map)
    updateUpNext();
  } catch { /* Unknown credits start: Up next waits for the end of the file. */ }
  if (current !== session || session.abort.signal.aborted) return;
  if (session.creditsAt == null && session.creditsGuess == null && tries < CREDITS_RETRIES) {
    setTimeout(() => { if (current === session) loadPlayerCredits(session, tries + 1); }, CREDITS_RETRY_MS);
  }
}

// queue: the play queue's first item, then a shuffle's pick, go before the show's own next episode (play-queue.js)
function upNextFor(session) {
  return playQueue.upNext(session, () => nextLibraryEpisode(session, state.library, state.libraryShows, state.server, fillerGuide.nextOptions(session))); // filler
}
function updateUpNext() {
  const session = current;
  playerEpisodes.sync(); // player-episodes: a Watch Together room hides the button
  // "End of episode" on the sleep timer: pause where Up next would start (the credits, or the end).
  if (sleep?.kind === 'episode' && session?.ready && !party && seeking == null && !video.seeking
    && isNextEpisodeTime({ ended: video.ended, time: video.currentTime, duration: video.duration, creditsAt: session.creditsAt })) sleepPause();
  const next = session && upNextFor(session);
  const externalPlayer = nativeSubs || video.webkitDisplayingFullscreen || inPip()
    || video.webkitCurrentPlaybackTargetIsWireless || video.remote?.state === 'connected' || onTvVersion;
  const show = Boolean(session?.ready && next && !party && !session.upNextDismissed && !externalPlayer && seeking == null && !video.seeking
    && upNextShowing({ ended: video.ended, time: video.currentTime, duration: video.duration, creditsAt: session.creditsAt, creditsGuess: session.creditsGuess }));
  upNextEl.hidden = !show;
  playerEl.classList.toggle('has-up-next', show);
  creditsCard.sync(session, creditsState(session, show, externalPlayer, next));
  // The countdown starts the moment the card does: at the credits, or at the end of the file.
  const counting = show && isNextEpisodeTime({ ended: video.ended, time: video.currentTime, duration: video.duration, creditsAt: session.creditsAt })
    && !session.upNextBusy && !session.upNextError && autoplayNextOn() && !dozeUI.holds(session, autoChain) // doze: Still watching?
    && !pactsUI.gated(pactTarget(next)); // together: an episode your pact partner hasn't seen never starts by itself
  if (counting && session.autoLeft == null) startAutoplay(session);
  else if (!counting && session) stopAutoplay(session);
  if (show) {
    if (upNextArt.dataset.for !== next.id) upNextArt.dataset.hide = upNextHidden(session, next); // spoilers
    const title = playQueue.upNextTitle(next) || [episodeLabel(next), upNextArt.dataset.hide !== 'all' && (next.episodeName || next.title)].filter(Boolean).join(' · ');
    if (upNextTitle.textContent !== title) upNextTitle.textContent = title;
    playQueue.upNextLabel($('#up-next-label'), next); // queue: "From your queue" / "Shuffle · next: S03 E07"
    const skippedLine = fillerGuide.upNextNote(upNextTitle.parentNode, next); // filler: "Skipping 3 filler episodes"
    timePlanUi.upNextNote(upNextTitle.parentNode, next, { rate: video.playbackRate, redraw: () => { updateUpNext(); layoutSubs(); }, // timeplan: after 23:00, "Next one ends at 00:47"
      runtime: (ep) => creditsEpisode(ep).then((e) => e?.runtime || null) });
    const nextKind = fillerGuide.upNextTag($('#up-next-label'), next); // filler: Filler / Mixed beside "Up next"
    if (upNextArt.dataset.for !== next.id) {
      upNextArt.dataset.for = next.id;
      const art = episodeArt(next.still, state.libraryShows.find((s) => s.id === next.show));
      upNextArt.replaceChildren(upNextArt.dataset.hide ? spoilers.veil(art, { mark: false }) : art);
    }
    upNextPlay.disabled = session.upNextBusy;
    const left = session.autoLeft == null ? null : Math.max(1, Math.ceil(session.autoLeft));
    const label = session.upNextBusy ? T('Starting…') : playQueue.nextButton(next, left) || (left ? T('Next episode in {0}', left) : T('Next episode'));
    if (upNextPlay.textContent !== label) upNextPlay.textContent = label;
    upNextPlay.classList.toggle('counting', left != null);
    upNextPlay.style.setProperty('--auto-progress', left == null ? '0' : String(1 - session.autoLeft / AUTOPLAY_SECONDS));
    // The still fills in with colour during the countdown, like the logo on Getting it ready.
    upNextArt.style?.setProperty('--auto-progress', left == null ? '1' : String(1 - session.autoLeft / AUTOPLAY_SECONDS));
    upNextArt.classList?.toggle('is-filling', left != null);
    upNextPlay.setAttribute('aria-busy', String(session.upNextBusy));
    upNextDismiss.textContent = video.ended ? T('Dismiss') : T('Keep watching');
    upNextError.textContent = session.upNextError;
    upNextError.hidden = !session.upNextError;
    if (session.upNextAnnounced !== next.id) {
      session.upNextAnnounced = next.id;
      upNextStatus.textContent = [skippedLine, nextKind === 'filler' ? T('Next episode is filler') : nextKind === 'mixed' ? T('Mixed canon and filler') : '', session.autoLeft == null ? T('Up next: {0}. Next episode is available.', title)
        : T('Up next: {0}. Plays in {1} seconds unless you choose Keep watching.', title, AUTOPLAY_SECONDS)].filter(Boolean).join('. ');
    }
  } else if (!session) upNextStatus.textContent = '';
  const signature = show ? `${next.id}|${video.ended}|${session.upNextBusy}|${session.upNextError}` : '';
  if (signature !== upNextLayoutSignature) { upNextLayoutSignature = signature; layoutSubs(); }
}

// What the credits card needs: whether the credits are rolling (their start is known and the picture is past it),
// whether Up next shows, and which title's soundtrack to look in.
function creditsState(session, next, externalPlayer, nextEp = null) {
  if (!session) return { rolling: false };
  const rolling = Boolean(session.ready && !party && !session.live && !externalPlayer && !session.upNextDismissed && seeking == null
    && ['lib', 'part'].includes(session.kind) && nextEpisodePromptAt(video.duration, session.creditsAt) != null && video.currentTime >= session.creditsAt);
  if (!rolling) return { rolling };
  const show = session.show != null ? state.libraryShows.find((x) => x.id === session.show) : null;
  const ref = !state.status?.search ? null : show?.tmdbId ? { type: 'tv', id: show.tmdbId }
    : !show && session.season == null && session.tmdbId ? { type: 'movie', id: session.tmdbId } : null;
  return { rolling, next, nextEp: next ? nextEp : null, ref, title: show?.title || session.filmTitle || session.title || '', stinger: session.stinger || null };
}

// Counts real seconds while the credits play (or after the end); a pause during the credits pauses it.
function startAutoplay(session) {
  session.autoLeft = AUTOPLAY_SECONDS;
  let last = Date.now();
  const tick = () => {
    if (current !== session || session.autoLeft == null) return;
    const now = Date.now();
    if (!video.paused || video.ended) session.autoLeft -= (now - last) / 1000;
    last = now;
    if (session.autoLeft <= 0) {
      session.autoLeft = null; session.autoTimer = null;
      session.countdownDone = true; // doze: this episode's own last saves aren't the autoplayed one's
      autoChain++;
      playNextEpisode();
      return;
    }
    session.autoTimer = setTimeout(tick, 250);
    updateUpNext();
  };
  session.autoTimer = setTimeout(tick, 250);
}
function stopAutoplay(session) {
  if (session.autoTimer) clearTimeout(session.autoTimer);
  session.autoTimer = null; session.autoLeft = null;
}

async function playNextEpisode() {
  const session = current;
  if (!session || session.upNextBusy || party || session.upNextDismissed) return;
  const next = upNextFor(session);
  if (!next) { updateUpNext(); return; }
  // together: the next episode would take you past your pact partner: ask first (never while it counts down)
  const pact = pactsUI.gated(pactTarget(next)) ? await pactsUI.gate(pactTarget(next), { room: !next.fromServer }) : null;
  if (pact === false || current !== session || party || session.upNextBusy) return;
  session.upNextBusy = true; // synchronous, including a second click before the first await
  session.upNextError = '';
  updateUpNext();
  session.nextPressed = true; // this one is watched now, not resumed at the credits (sticks through the pause save)
  video.pause();
  saveProgress(true);
  session.nextAbort = new AbortController();
  const timeout = setTimeout(() => session.nextAbort?.abort(), 15000);
  try {
    // queue: not here yet. It gets ready in this player like any Play (Getting it ready), and plays by itself.
    if (next.needsFetch) { getReady(next.target, next.fetch, null, { inShell: true }); return; }
    // Someone else's download: into your library first, like playing it from its title page.
    if (next.fromServer) {
      await api('/api/library/add', jsonPost({ ids: [next.id] }));
      loadLibrary().catch(() => {});
    }
    // Keep the paused current file available if signing or checking the next stream fails.
    const file = libraryFile(next);
    const prepared = await preparePlayerSource(file, null, session.nextAbort.signal);
    if (current !== session || party || session.upNextDismissed) return;
    const stillNext = upNextFor(session);
    if (stillNext?.id !== next.id) throw new Error(T('This episode is no longer available. Try again in a moment.'));
    await loadPlayerMedia(file, { prepared });
    if (pact?.room) await pactHost(pact.room, pact.key); // together: Watch together now
  } catch (error) {
    if (current !== session || session.upNextDismissed) return;
    session.upNextError = error.name === 'AbortError' ? T('Starting took too long. Try Next episode again.') : T('{0} Try Next episode again.', error.message);
    upNextStatus.textContent = session.upNextError;
  } finally {
    clearTimeout(timeout);
    if (current === session) { session.upNextBusy = false; session.nextAbort = null; updateUpNext(); }
  }
}
upNextPlay.addEventListener('click', playNextEpisode);
upNextDismiss.addEventListener('click', () => {
  if (!current) return;
  current.upNextDismissed = true;
  current.nextAbort?.abort();
  updateUpNext();
});
for (const event of ['timeupdate', 'ended', 'seeking', 'seeked', 'durationchange', 'loadedmetadata',
  'webkitbeginfullscreen', 'webkitendfullscreen', 'enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged',
  'webkitcurrentplaybacktargetiswirelesschanged']) video.addEventListener(event, updateUpNext);
if (hasRemotePlayback) for (const event of ['connect', 'disconnect']) video.remote.addEventListener(event, updateUpNext);

video.addEventListener('timeupdate', () => saveProgress());
for (const event of ['seeking', 'waiting']) video.addEventListener(event, () => { countPlayed(); playTick = null; });
// Freezes that keep coming mid-film (an unstable line far away, floreo in the Philippines 12-10: 32 freezes in five
// minutes on a 4K copy): the speed test at Play can't see a line that sags later. After STALL_STEP_N freezes within a
// minute of real playback (not seeks, not the start), move to the lighter version or the live stream at the same
// second; still freezing there, a step further (1080p stream → 720p). Smooth beats sharp (Oliver 12-10): saved picks
// and a saved "Original" don't stop it, only a version or quality picked in this sitting does.
const STALL_STEP_N = 4;
const STALL_STEP_MS = 60_000;
let lastSeekAt = 0;
video.addEventListener('seeking', () => { lastSeekAt = Date.now(); });
video.addEventListener('waiting', () => {
  const s = current;
  const now = Date.now();
  if (!s || s.stepping || !s.loadedAt || now - s.loadedAt < 10_000 || video.seeking || now - lastSeekAt < 4000) return;
  s.waits = (s.waits || []).filter((t) => now - t < STALL_STEP_MS);
  s.waits.push(now);
  // In a room the others keep playing and this viewer keeps getting pulled back: one freeze fewer is enough there.
  if (s.waits.length >= (party ? STALL_STEP_N - 1 : STALL_STEP_N)) { stepDownAfterStalls(s); return; }
  // A line just under what the file needs (ebi 12-13: a 29 Mbps 4K copy on a 25 Mbps line) doesn't freeze often,
  // it freezes long: 3 freezes in ten minutes, one of 15 s. One freeze that lasts LONG_STALL_MS counts as enough.
  clearTimeout(longStallTimer);
  const at = video.currentTime;
  longStallTimer = setTimeout(() => {
    if (current !== s || s.stepping || video.paused || video.seeking || video.ended) return;
    if (Math.abs(video.currentTime - at) > 0.5 || video.readyState >= 3) return; // it got going again
    stepDownAfterStalls(s);
  }, LONG_STALL_MS);
});
const LONG_STALL_MS = 6000;
let longStallTimer = null;
for (const event of ['playing', 'seeking', 'pause', 'emptied']) video.addEventListener(event, () => clearTimeout(longStallTimer));
const castingNow = () => Boolean(video.webkitCurrentPlaybackTargetIsWireless) || (hasRemotePlayback && video.remote?.state === 'connected');
async function stepDownAfterStalls(session) {
  if (party && !party.state.live) { roomStepDown(session); return; }
  if (session.kind !== 'lib' || party || session.live || session.manual || castingNow()) return;
  if (phoneQuality(session) === '480' || (phoneQuality(session) && !session.speedStream)) return; // lightest, or a phone pick
  // A video bridge (bridgeVideo) plays a live stream too: it weighs what that stream carries, not the 4K file.
  const onStream = session.speedStream || session.videoBridge?.quality || null;
  if (onStream === '480') return;
  session.stepping = true; // once per load; the reload below starts a new one, which may step again
  const stale = () => current !== session;
  const [measured, rates] = await Promise.all([
    measureSpeed({ force: true }).catch(() => null),
    api(`/api/bitrates?ids=${encodeURIComponent(session.id)}`).then((r) => r.bitrates || {}).catch(() => ({})),
  ]);
  if (stale()) return;
  // The line didn't carry this file, whatever a test between dips says: count it as a bit under what the file needs.
  // On a live stream that is what it carries (STREAM_KBPS), not the file's bitrate.
  const kbps = onStream ? STREAM_KBPS[onStream] : rates[session.id]?.kbps || 0;
  const mbps = Math.min(...[measured, kbps ? (kbps / 1000 / HEADROOM) * 0.6 : 0].filter((x) => x > 0));
  if (!Number.isFinite(mbps)) return;
  noteSlowLine(mbps);
  const fitted = await fitToConnection(session.origin || session, { mbps }).catch(() => null);
  if (!fitted || stale() || (fitted.id === session.id && (fitted.speedStream || null) === onStream)) return;
  console.info(`[connection] ${session.waits.length} freezes in a minute: stepping down (${Math.round(mbps * 10) / 10} Mbps)`);
  // No stepping back up for a while, and never again for this title after an upgrade that froze.
  stepUpQuiet.set(stepUpKey(session), session.steppedUp ? Infinity : Date.now() + STEP_UP_QUIET_MS);
  const at = video.currentTime || 0;
  saveProgress(true);
  loadPlayerMedia({ ...fitted, wanted: session.wanted || session.origin || session }, { fitted: true, startAt: at });
}

// In Watch Together the room's file is shared, so no other version can come in, but one viewer can still take the
// live stream of that same file, which keeps the room's timeline (ebi 12-15: iPad Safari from abroad froze over and
// over on a 34 Mbps Blu-ray remux while the room played on). Only this viewer changes; one step per freeze run
// (original → 1080p or 720p → 480p). Not when a quality was picked in this sitting, and only where the browser plays
// the stream itself (Safari): the room swap puts the URL straight on the video element.
const ROOM_STEPS = { '1080': '720', '720': '480' };
async function roomStepDown(session) {
  if (session.kind !== 'lib' || session.live || session.manual || session.qualityBusy || castingNow() || !streamCapable()) return;
  const now = phoneQuality(session);
  if (now === '480') return;
  session.stepping = true;
  const stale = () => current !== session || !party;
  let next = now ? ROOM_STEPS[now] : null;
  if (!next) {
    // No fresh speed test first (ebi 12-16: the switch took ages or never came): a test on a line that is already
    // freezing takes long and says little. The last result this browser saw, capped by what the file needs.
    const rates = await api(`/api/bitrates?ids=${encodeURIComponent(session.id)}`).then((r) => r.bitrates || {}).catch(() => ({}));
    if (stale()) return;
    const kbps = rates[session.id]?.kbps || 0;
    const mbps = Math.min(...[knownMbps(), kbps ? (kbps / 1000 / HEADROOM) * 0.6 : 0].filter((x) => x > 0));
    if (Number.isFinite(mbps)) noteSlowLine(mbps);
    next = (Number.isFinite(mbps) && streamFor(kbps, mbps, session.sourceHeight || 0)) || '720';
  }
  session.speedStream = next;
  session.qualityBusy = true;
  let swapped = false;
  try {
    const link = await api(`${party.base}/play-link?clientId=${encodeURIComponent(watchClient)}&variant=${baseVariant()}&quality=${next}`, { signal: session.abort.signal });
    if (stale() || (link.quality || 'original') === (session.quality || 'original')) return;
    console.info(`[connection] ${session.waits?.length || 0} freezes in Watch Together: this viewer moves to the ${next}p stream`);
    resetAudioSelection(session);
    session.audio = null;
    session.quality = link.quality || 'original';
    session.browserName = link.name;
    session.waits = [];
    swapped = true;
    await swapQualitySource(session, link, () => { session.stepping = false; watchAudio(session, session); });
    osd(T('Slow connection: {0}', `${session.quality}p`));
  } catch (error) {
    if (error.name !== 'AbortError') console.warn('[connection] room step-down failed', error);
  } finally {
    if (current === session) { session.qualityBusy = false; if (!swapped) session.stepping = false; renderQualityMenu(); }
  }
}

// Stepping back up (Oliver 12-10): something lighter picked for a slow line (a lighter version or a live stream) keeps
// testing the line while it plays. When two tests in a row show it clearly carries something better (with a margin on
// top of the usual headroom), playback moves up at the same second, never above what Play would pick on a fast line.
// Tests only run with a healthy buffer (or paused), so they can't cause the freeze they look for. Not in the last
// minutes, not in Watch Together, while casting or on a version or quality picked in this sitting.
const STEP_UP_FIRST_MS = 60_000;      // after a load, the first test
const STEP_UP_EVERY_MS = 120_000;     // then one every two minutes
const STEP_UP_QUIET_MS = 10 * 60_000; // after a step-down
const STEP_UP_MARGIN = 1.3;           // the better pick must fit 1/1.3 of the measured speed
const stepUpQuiet = new Map();        // title → no step-up before (ms)
const stepUpKey = (s) => s.versionKey || s.mediaKey || s.id;
function bufferedAhead() {
  const b = video.buffered, t = video.currentTime;
  for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i) - t;
  return 0;
}
// The wanted file with only the versions no better than it: the step-up never goes above what Play would pick.
function stepUpCeiling(w) {
  const vers = w.versions?.length > 1 ? w.versions : [w];
  const at = vers.findIndex((v) => v.id === w.id);
  return at > 0 ? { ...w, versions: vers.slice(at) } : w;
}
async function stepUpCheck() {
  const s = current;
  if (!s || s.stepUpBusy || s.kind !== 'lib' || !s.wanted || !s.speedNote || s.manual || party || s.live || !s.loadedAt) return;
  if (s.id === s.wanted.id && !s.speedStream) return; // already at the top
  if (castingNow() || video.seeking || (!video.paused && bufferedAhead() < 15)) return;
  const now = Date.now();
  if (now - s.loadedAt < STEP_UP_FIRST_MS || now - (s.stepUpAt || 0) < STEP_UP_EVERY_MS) return;
  if ((stepUpQuiet.get(stepUpKey(s)) || 0) > now) return;
  if (video.duration > 0 && video.duration - video.currentTime < 300) return;
  s.stepUpBusy = true;
  s.stepUpAt = now;
  try {
    const measured = await measureSpeed({ force: true, save: false }).catch(() => null);
    if (current !== s || !(measured > 0)) { s.stepUpPasses = 0; return; }
    const ceiling = stepUpCeiling(s.wanted);
    const target = await fitToConnection(ceiling, { mbps: measured / STEP_UP_MARGIN }).catch(() => null);
    if (current !== s || !target) return;
    const ids = [...new Set([s.id, target.id])];
    const rates = await api(`/api/bitrates?ids=${ids.map(encodeURIComponent).join(',')}`).then((r) => r.bitrates || {}).catch(() => ({}));
    const weight = (f) => (f.speedStream ? STREAM_KBPS[f.speedStream] : rates[f.id]?.kbps || 0);
    const now0 = weight({ id: s.id, speedStream: s.speedStream }), next = weight(target);
    if (current !== s || !(next > now0 * 1.2)) { s.stepUpPasses = 0; return; }
    s.stepUpPasses = (s.stepUpPasses || 0) + 1;
    if (s.stepUpPasses < 2) { s.stepUpAt = now - STEP_UP_EVERY_MS + 30_000; return; } // confirm in 30 s
    rememberSpeed(measured);
    console.info(`[connection] ${measured} Mbps twice: stepping up to ${target.versionLabel || target.id}${target.speedStream ? ` (live ${target.speedStream}p)` : ''}`);
    const at = video.currentTime || 0;
    saveProgress(true);
    const versions = s.wanted.versions || target.versions;
    loadPlayerMedia({ ...target, versions, wanted: s.wanted, steppedUp: true,
      speedNote: T('Your connection got faster: switching to better quality.') }, { fitted: true, startAt: at });
  } finally { s.stepUpBusy = false; }
}
setInterval(() => { stepUpCheck().catch(() => {}); }, 10_000);
// Someone is still there: the countdown may chain on again (until Still watching? asks, doze.js).
for (const event of ['keydown', 'pointerdown']) document.addEventListener(event, () => { autoChain = 0; dozeUI.touched(); }, true);
playerEl.addEventListener('pointermove', (e) => { if (dozeUI.moved(e)) autoChain = 0; }, { passive: true }); // doze: so is the mouse moving over the player
video.addEventListener('pause', () => saveProgress(true));
// Playing again or jumped: tell the server now, so Activity's "Watching now" doesn't run on a stale spot.
for (const event of ['play', 'seeked']) video.addEventListener(event, () => saveProgress(true));
// A video that already played and then errors lost its connection (Lilin restarted, Wi-Fi blip); it didn't
// turn unplayable. Fetch a fresh link and carry on where it stopped. At most 3 reconnects per spot.
let reconnect = null;
let silentRetry = null; // { key, at }: the one quiet retry before "Can’t play here" (video error handler)
// The error card over the picture: what went wrong, a way on (Try again) and a way out (Back). While it shows,
// the play button and spinner under it are hidden (style.css), so nothing pokes out around it.
function showPlayerError(text, { title = T('Something went wrong'), retry = retryPlayer, retryLabel = T('Try again'), busy = false } = {}) {
  if (gettingReady.active()) { readyRun = null; gettingReady.hide(true); } // the error card says what happened
  playbackPulse.failed(busy); // pulse: the sitting hit an error (busy: reconnecting, not over yet)
  const err = $('#player-error');
  const action = (label, cls, onclick) => h('button', { type: 'button', class: cls, onclick: (e) => { e.stopPropagation(); onclick(); } }, label);
  err.replaceChildren(
    h('p', { class: 'player-error-title' }, title),
    h('p', { class: 'player-error-text' }, text),
    busy ? h('span', { class: 'bulb-loader', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i')) : null,
    h('div', { class: 'player-error-actions' },
      !busy && retry ? action(retryLabel, 'play-btn', retry) : null,
      action(T('Back'), 'btn-glass', closeTopOverlay)));
  err.setAttribute('role', 'alert');
  err.hidden = false;
  setSpinner(false);
  if (!busy) err.querySelector('button')?.focus({ preventScroll: true });
}
// Start the same video again from where it stopped (or tune the channel in again).
// A Play now stream whose download is gone: the same film or episode from the library, the server, another transfer,
// or a new download (Getting it ready, in this player). False when there's nothing to go on (the error card stays).
async function replayGone(s) {
  const id = Number(s.tmdbId);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  await Promise.all([loadDownloads(), loadLibrary()]).catch(() => {});
  if (current !== s) return true;
  if (s.hash && (state.downloads || []).some((d) => d.hash === s.hash)) return false; // still there: not gone
  const tv = s.season != null && s.episode != null;
  const x = { t: { type: tv ? 'tv' : 'movie', id, title: s.filmTitle || s.title, poster: s.poster || null, backdrop: s.backdrop || null },
    ...(tv ? { season: s.season, episode: s.episode } : {}) };
  const mine = targetFile(x);
  if (mine) { loadPlayerMedia(sharperPart(x, mine) || libraryFile(mine)); return true; }
  const part = targetPart(x);
  if (part) { loadPlayerMedia(part); return true; }
  if (!canGet()) return false;
  getReady(x, tv ? { type: 'tv', tmdbId: id, season: x.season, episodes: [x.episode] } : { type: 'movie', tmdbId: id }, null, { inShell: true });
  return true;
}
function retryPlayer() {
  const session = current;
  if (!session) return;
  $('#player-error').hidden = true;
  const channel = session.live?.channel?.id;
  if (channel) { tuneIn(channel, true); return; }
  const at = session.ready ? video.currentTime || 0 : 0;
  loadPlayerMedia(session.origin || { ...session }, at > 0 ? { startAt: at } : {});
}
// Joining or keeping the room failed. On a channel the server's room wording ("ask someone to start a new
// one") makes no sense, so it says the channel dropped out; elsewhere the video can carry on without the room.
function roomFailed(error) {
  if (current?.live) {
    showPlayerError(T('Tune in again to catch up with the channel.'), { title: T('This channel dropped out'), retryLabel: T('Tune in again') });
    return;
  }
  showPlayerError(error.message, { title: T('Couldn’t join the room'), retryLabel: T('Watch on your own'),
    retry: () => { const session = current; if (!session) return; $('#player-error').hidden = true; loadPlayerMedia(session.origin || { ...session }); } });
}
function startReconnect(session) {
  const at = video.currentTime || 0;
  const key = mediaId(session);
  if (reconnect?.key !== key || Math.abs(reconnect.at - at) > 30 || Date.now() - reconnect.since > 180000) reconnect = { key, at, since: Date.now(), tries: 0 };
  if (reconnect.tries++ >= 3) return false;
  showPlayerError(T('Lost the connection to Lilin. Reconnecting…'), { title: T('Reconnecting'), busy: true });
  const f = { ...session };
  (async () => {
    for (const wait of [1500, 3000, 5000, 8000, 12000, 15000, 15000]) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (current !== session || party) return;
      try {
        const prepared = await preparePlayerSource(f, null, session.abort.signal);
        if (current !== session || party) return;
        await loadPlayerMedia(f, { prepared, startAt: at });
        return;
      } catch (error) { if (error.name === 'AbortError') return; /* still restarting: wait and try again */ }
    }
    if (current !== session) return;
    setSpinner(false);
    showPlayerError(T('Lilin can’t be reached right now. Check your connection and try again in a minute.'), { title: T('Can’t reach Lilin') });
  })();
  return true;
}
// A signed video link lasts 12 hours (server PLAY_LINK_HOURS). Pressing play in a tab left paused longer than that
// gets a fresh link at the same spot first: Safari didn't report the refused link as an error and kept asking
// with it (thousands of requests for one film), so the player just sat there.
const playLinkExpiresAt = (url) => {
  const m = /\/play\/(?:lib|dl)\/[A-Za-z0-9_-]+\/[^/]+\/(\d+)\//.exec(String(url || ''));
  return m ? Number(m[1]) * 1000 : null;
};
video.addEventListener('play', () => {
  const session = current;
  if (!session?.ready || party || session.renewing || session.audio?.swap) return;
  if (session.sourceUrl ? video.currentSrc !== session.sourceUrl : !session.hlsPlayer || !session.hlsSourceUrl) return;
  const expires = session.sourceUrl ? playLinkExpiresAt(session.sourceUrl) : playLinkExpiresAt(session.hlsSourceUrl);
  if (expires != null && expires - Date.now() < 60_000 && startReconnect(session)) session.renewing = true;
});
video.addEventListener('error', (event) => {
  if (!current || current.kind === 'part' || current.audio?.swap) return;
  // hls.js owns network/media retries. Only its final error for the active
  // playlist should enter the normal recovery path. Ignore blob load events.
  const hls = event.detail?.hls;
  if (hls ? hls !== current.hlsPlayer || !current.hlsSourceUrl : !current.sourceUrl || video.currentSrc !== current.sourceUrl) return;
  if (current.renewing) return; // the old link failing while the new one loads (above)
  if (!party && !plainMedia(current) && current.ready && (hls || video.error?.code === 2 || video.currentTime > 0) && startReconnect(current)) {
    if (hls) current.renewing = true;
    return;
  }
  // Safari sometimes refuses the first load of an episode that plays fine when tried again: try once by itself
  // before asking (per video, once a minute, so a file that really can't play still gets the message).
  const key = mediaId(current);
  if (!party && !plainMedia(current) && (silentRetry?.key !== key || Date.now() - silentRetry.at > 60000)) {
    silentRetry = { key, at: Date.now() };
    retryPlayer();
    return;
  }
  const err = $('#player-error');
  showPlayerError(current.kind === 'note'
    ? T('This video can’t play in this browser. Its format isn’t supported here; open the file link under the video to download it, or try another browser.')
    : current.kind === 'clip'
    ? T('This clip can’t play in this browser. Its video format (often AV1) isn’t supported here; try another browser, or share it to get a copy that plays everywhere.')
    : T('This video can’t play in this browser yet. Lilin makes a version that plays here by itself: try again in a few minutes.'),
  { title: T('Can’t play here') });
  // When the note below the video says a version is being made, that note is the explanation.
  err.hidden = !$('#player-note').hidden;
});
$('#player-close').addEventListener('click', closeTopOverlay);
window.addEventListener('pagehide', () => { rememberPlayerSpot(); reportPlayerExit(current); saveProgress(true); dozeUI.leftPage(); party?.close(); }); // doze: a page that lives on untouched is a ghost
// A reload in the player lands back in the same video at the same second: the open film or episode is kept for
// this tab (sessionStorage) while the player is up, and init() opens it again. Watch Together rooms, live streams,
// clips and moments are left out: those have their own ways back in.
const OPEN_PLAYER_KEY = 'lilin-open-player';
function rememberOpenPlayer(f, opts = {}) {
  if (opts.watchRoom || party || f.live || !['lib', 'part', 'dl'].includes(f.kind)) { forgetOpenPlayer(); return; }
  const { origin, abort, nextAbort, speedNote, ...media } = f; // eslint-disable-line no-unused-vars
  try { sessionStorage.setItem(OPEN_PLAYER_KEY, JSON.stringify({ f: media, at: 0, savedAt: Date.now() })); } catch { /* storage full or off */ }
}
function forgetOpenPlayer() { try { sessionStorage.removeItem(OPEN_PLAYER_KEY); } catch { /* storage off */ } }
function rememberPlayerSpot() {
  if (!current || party) return;
  try {
    const kept = JSON.parse(sessionStorage.getItem(OPEN_PLAYER_KEY) || 'null');
    if (!kept) return;
    kept.at = Number.isFinite(video.currentTime) ? video.currentTime : 0; kept.savedAt = Date.now();
    sessionStorage.setItem(OPEN_PLAYER_KEY, JSON.stringify(kept));
  } catch { /* storage off */ }
}
async function reopenPlayerAfterReload() {
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(OPEN_PLAYER_KEY) || 'null'); } catch { /* storage off */ }
  if (!kept?.f) return;
  if (Date.now() - (kept.savedAt || 0) > 12 * 60 * 60 * 1000) { forgetOpenPlayer(); return; } // a tab left for days starts fresh
  if (kept.f.kind === 'lib' && !state.library.some((x) => x.id === kept.f.id || x.versions?.some((v) => v.id === kept.f.id))) {
    forgetOpenPlayer(); toast(T('That video isn’t here any more')); return;
  }
  const at = kept.at > 5 ? kept.at - 2 : 0; // a couple of seconds back, to pick the scene up again
  // The reload sits on the player's own history entry: reuse it, so Back/X still lands on the page underneath.
  const replace = !!history.state?.overlay && !overlayStack.length;
  await openPlayer(kept.f, { replace, ...(at > 0 ? { startAt: at } : {}) });
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted && party?.closed) { const token = party.state.token; leaveWatchRoom(false); video.pause(); offerWatchRoom(token); }
});

// ---------- search box + tabs ----------
const input = $('#q');
const notesView = createNotesView({ h, icon, api, jsonPost, toast, copyText, query: () => pageFilters.notes,
  playVideo: (a) => openPlayer({ kind: 'note', id: a.fileId, key: `note:${a.fileId}`, title: a.name }),
  overlay: { push: pushOverlay, close: closeTopOverlay },
  clearQuery: () => clearFilter('notes') });

// editor: House › Editor (the people who see Clips), and the uploader Clips › Uploads shares with it
const clipUploads = createUploads({ h, api, toast, onDone: async () => { editorUI.uploaded(); await loadClips(); if (state.view === 'clips') renderClips(); } });
const editorUI = createEditor({ h, icon, api, jsonPost, toast, pushOverlay, closeTopOverlay, uploads: clipUploads, openClips: (game) => openClipsAt(game) });
async function openClipsAt(game) {
  await setView('house/clips');
  if (game && state.clips?.clips?.some((c) => c.game === game)) openClipShelf(game);
}

function renderView() {
  if (state.view === 'discover') renderDiscover();
  if (state.view === 'live') renderLive();
  if (state.view === 'library') renderLibrary();
  if (state.view === 'activity') renderActivity();
  if (state.view === 'house') renderHouse();
  if (state.view === 'clips') renderClips();
  if (state.view === 'editor') editorUI.render($('#editor-body'));
  if (state.view === 'you') renderSettings();
  if (state.view === 'notes') { filterField('notes', T('Search notes by keyword'), () => notesView.load()); notesView.render(); }
  renderBackLink();
}

// ---------- settings ----------
// Everyone: name, colours (a preset or their own four), and how Lilin behaves for them. The owner
// also gets the server's rules and the people who use it. Changes save straight away.
let saveMeTimer = null;
// Profile pictures: yours (person = state.me) or, for the owner, anyone's in People (person.id).
function editPicture({ person, opener, over = false, done = null }) {
  const mine = person.id === state.me?.id;
  people.choosePhoto(async (file) => {
    let body;
    try {
      body = await people.editor({ file, title: mine ? T('Your picture') : T('{0}’s picture', person.name),
        upload: async (blob) => {
          if (mine) state.me = (await people.saveMine(blob)).me;
          else await people.saveFor(person.id, blob);
        },
        done: () => closeTopOverlay(),
      });
    } catch (err) { toast(err.message); return; }
    $('#picker-body').replaceChildren(...body);
    for (const el of [$('#picker'), $('#picker-backdrop')]) el.classList.toggle('over-pf', Boolean(over));
    pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), async () => {
      if (!mine && state.me?.isOwner) await loadPeople();
      if (settingsOpen()) renderSettings();
      done?.();
      if (over) setTimeout(() => { for (const el of [$('#picker'), $('#picker-backdrop')]) el.classList.remove('over-pf'); }, 320);
      opener?.isConnected && opener.focus({ preventScroll: true });
    }));
  });
}
async function removePicture({ person }) {
  const mine = person.id === state.me?.id;
  try {
    if (mine) state.me = (await people.saveMine(null)).me;
    else { await people.saveFor(person.id, null); await loadPeople(); }
    if (mine) renderMeButton();
    if (settingsOpen()) renderSettings();
  } catch (err) { toast(err.message); }
}

async function saveMe(patch, msg = T('Saved')) {
  try {
    state.me = (await api('/api/me', jsonPost(patch))).me;
    if (msg) toast(msg);
  } catch (err) { toast(err.message); }
}
async function saveRules(patch) {
  try {
    state.rules = (await api('/api/admin/settings', jsonPost(patch))).settings;
    toast(T('Saved for everyone'));
    await loadLibrary(); // countdowns follow the new rules
  } catch (err) { toast(err.message); }
  renderSettings();
}
async function loadPeople() {
  const [u, a] = await Promise.allSettled([api('/api/admin/users'), api('/api/access')]);
  if (u.status === 'fulfilled') { state.people = u.value.users; state.peopleError = null; } else state.peopleError = u.reason.message;
  state.access = a.status === 'fulfilled' ? a.value : { configured: true, error: a.reason.message, invites: [] };
}

// ---------- the desktop app ----------
// The header's download button (DESKTOP_APP_URL on the server, Tjabooo/lilin-desktop): Lilin in a window of its own on
// Windows and Linux computers. Its Chromium plays more files as they are (HEVC, AV1, VP9 where the computer decodes
// them), so fewer need a live stream. Not on Macs (no build), phones, tablets, TVs, or inside the app itself
// (its user agent says LilinDesktop/x.y). The popover hands the app this server's address (lilin://connect).
const inDesktopApp = /\bLilinDesktop\//.test(navigator.userAgent);
function desktopSystem() {
  const ua = navigator.userAgent;
  if (inDesktopApp || /^(Lilin|Marquee) TV app/.test(ua)) return null;
  if (/Android|iPhone|iPad|iPod|CrOS|Tizen|Web0S|webOS|NetCast|SMART-TV|SmartTV|HbbTV|GoogleTV|CrKey|BRAVIA|\bAFT[A-Z]|Xbox|PlayStation|Nintendo|Quest|OculusBrowser/.test(ua)) return null;
  if (/Macintosh/.test(ua) || navigator.maxTouchPoints > 1 && !/Windows/.test(ua)) return null; // Macs, and iPads that say Mac
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  if (/Windows NT/.test(ua) || /^Win/.test(platform)) return 'windows';
  if (/Linux|X11/.test(ua) && !/aarch64|arm/i.test(`${ua} ${platform}`)) return 'linux'; // the AppImage is x86-64
  return null;
}
const SYSTEM_LOGOS = {
  windows: '<svg class="get-app-logo" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.6 10.4 4.6v6.9H3zM11.6 4.4 21 3v8.5h-9.4zM3 12.6h7.4v6.9L3 18.4zM11.6 12.6H21V21l-9.4-1.4z"/></svg>',
  linux: '<svg class="get-app-logo" viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 1.8c-2.5 0-4 2-4 4.8 0 1.5-.5 2.6-1.4 3.8C5.4 12 4.4 13.9 4.4 16c0 .8.2 1.6.5 2.2l-1.1.7c-.6.4-.5 1.3.2 1.5l2.8.9c.7.2 1.4-.1 1.7-.7.9.4 2.1.6 3.5.6s2.6-.2 3.5-.6c.3.6 1 .9 1.7.7l2.8-.9c.7-.2.8-1.1.2-1.5l-1.1-.7c.3-.6.5-1.4.5-2.2 0-2.1-1-4-2.2-5.6-.9-1.2-1.4-2.3-1.4-3.8 0-2.8-1.5-4.8-4-4.8ZM12 11c-2.1 0-3.6 2.1-3.6 4.8 0 2.3 1.5 3.7 3.6 3.7s3.6-1.4 3.6-3.7c0-2.7-1.5-4.8-3.6-4.8ZM10.5 5.4a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7ZM13.5 5.4a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7ZM10.7 8.1h2.6L12 9.6Z"/></svg>',
};
const desktopApp = { system: null, pop: null };
function renderGetApp() {
  const btn = $('#get-app-btn');
  const base = state.status?.desktopApp;
  desktopApp.system = base ? desktopSystem() : null;
  btn.hidden = !desktopApp.system;
  if (!desktopApp.system) return;
  const name = desktopApp.system === 'windows' ? 'Windows' : 'Linux';
  btn.innerHTML = `${SYSTEM_LOGOS[desktopApp.system]}<span class="get-app-label"></span>`;
  btn.querySelector('.get-app-label').textContent = T('Get the app');
  btn.setAttribute('aria-label', T('Lilin for {0}: download the app', name));
  btn.title = T('Lilin for {0}', name);
}
function closeGetApp({ focus = false } = {}) {
  if (!desktopApp.pop) return;
  desktopApp.pop.remove(); desktopApp.pop = null;
  $('#get-app-btn').setAttribute('aria-expanded', 'false');
  if (focus) $('#get-app-btn').focus();
}
function openGetApp() {
  const system = desktopApp.system, base = state.status?.desktopApp;
  if (!system || !base) return;
  const windows = system === 'windows', name = windows ? 'Windows' : 'Linux';
  const file = windows ? 'Lilin-Setup.exe' : 'Lilin.AppImage';
  const server = location.origin;
  const copyBtn = h('button', { type: 'button', class: 'get-app-copy', onclick: async () => {
    if (await copyText(server)) { copyBtn.textContent = T('Copied'); setTimeout(() => { copyBtn.textContent = T('Copy'); }, 1600); } else toast(server);
  } }, T('Copy'));
  const pop = h('div', { class: 'get-app-pop', id: 'get-app-pop', role: 'dialog', 'aria-label': T('Lilin for {0}', name) },
    h('div', { class: 'get-app-head' }, h('span', { class: 'get-app-mark' }), h('div', {},
      h('p', { class: 'get-app-kick' }, T('Desktop app')), h('h2', { class: 'get-app-title' }, T('Lilin for {0}', name)))),
    h('p', { class: 'get-app-lede' }, T('Lilin in a window of its own. It plays more films and episodes straight from the file, so they start sooner and keep their full picture.')),
    h('a', { class: 'get-app-download', href: `${base}/${file}`, download: file, onclick: () => setTimeout(() => closeGetApp(), 0) },
      h('span', { class: 'get-app-dl-icon', 'aria-hidden': 'true' }), windows ? T('Download for Windows') : T('Download for Linux'), h('small', {}, windows ? '.exe' : '.AppImage')),
    windows ? null : h('p', { class: 'get-app-note' }, T('Allow it to run as a program (Properties → Permissions), then open it.')),
    h('div', { class: 'get-app-server' },
      h('span', { class: 'get-app-server-label' }, T('When the app asks for the server')),
      h('div', { class: 'get-app-server-row' }, h('code', {}, server), copyBtn)),
    h('a', { class: 'get-app-open', href: `lilin://connect?server=${encodeURIComponent(server)}`, onclick: () => setTimeout(() => closeGetApp(), 0) }, T('Already installed? Open Lilin in the app')));
  pop.querySelector('.get-app-mark').innerHTML = SYSTEM_LOGOS[system];
  $('#get-app-btn').after(pop);
  $('#get-app-btn').setAttribute('aria-expanded', 'true');
  desktopApp.pop = pop;
  pop.querySelector('.get-app-download').focus();
}
$('#get-app-btn').addEventListener('click', (e) => { e.stopPropagation(); if (desktopApp.pop) closeGetApp(); else openGetApp(); });
document.addEventListener('click', (e) => { if (desktopApp.pop && !desktopApp.pop.contains(e.target)) closeGetApp(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && desktopApp.pop) { e.stopPropagation(); closeGetApp({ focus: true }); } }, true);

// ---------- what's new ----------
// After an update, everyone sees its notes once (whats-new.json on the server, via /api/status). The
// popup waits while a video plays or another sheet is open, and closing it marks the update as seen.
// A page left open across an update offers a reload, since it still runs the old app (also not mid-video).
const whatsNewView = { open: false, retry: null, build: null, staleNoted: false, opener: null, kind: 'all' };
const updateDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: new Date().getFullYear() === Number(d.slice(0, 4)) ? undefined : 'numeric' });
// The header's What's new button opens the whole history at any time, and lights up while an update
// hasn't been seen yet.
function renderWhatsNewButton() {
  const btn = $('#whats-new-btn');
  const wn = state.status?.whatsNew;
  btn.hidden = !wn;
  const unseen = wn?.unseen?.length || 0;
  btn.classList.toggle('has-new', unseen > 0);
  btn.querySelector('.news-count').hidden = !unseen;
  btn.querySelector('.news-count').textContent = unseen;
  btn.setAttribute('aria-label', unseen ? T('What’s new: {0} new {1}', unseen, unseen === 1 ? T('update') : T('updates')) : T('What’s new: every update to Lilin'));
}
$('#whats-new-btn').addEventListener('click', () => {
  // unseen updates first, as the popup would show them; otherwise the full history
  const wn = state.status?.whatsNew;
  if (wn?.unseen?.length && !whatsNewView.open) { clearTimeout(whatsNewView.retry); openWhatsNew(wn.unseen, { latest: wn.latest }); }
  else showUpdateHistory();
});
function maybeShowWhatsNew() {
  const wn = state.status?.whatsNew;
  renderWhatsNewButton();
  if (!wn || viewAsUi.viewing()) return; // view as: their unseen count shows on the button, the popup stays shut
  whatsNewView.build ??= wn.build;
  const stale = Boolean(wn.build && whatsNewView.build !== wn.build);
  if (!wn.unseen?.length) {
    if (stale && !whatsNewView.staleNoted) {
      // Like the popup, the reload hint waits until nothing is playing (it's annoying mid-film).
      clearTimeout(whatsNewView.retry);
      if (!$('#player').hidden || document.hidden) { whatsNewView.retry = setTimeout(maybeShowWhatsNew, 15000); return; }
      whatsNewView.staleNoted = true;
      toast(T('Lilin was updated. Reload the page to get the new version.'));
    }
    return;
  }
  if (whatsNewView.open) return;
  clearTimeout(whatsNewView.retry);
  if (overlayStack.length || !$('#player').hidden || document.hidden) {
    whatsNewView.retry = setTimeout(maybeShowWhatsNew, 15000);
    return;
  }
  openWhatsNew(wn.unseen, { latest: wn.latest, stale });
}
function markUpdatesSeen(latest) {
  if (!latest || state.me?.settings?.seenUpdate === latest || viewAsUi.viewing()) return; // view as: reading their notes doesn't mark them read
  if (state.status?.whatsNew) state.status.whatsNew.unseen = [];
  renderWhatsNewButton();
  saveMe({ seenUpdate: latest }, null);
}
// Each note is a new feature, an improvement or a bug fix (its "kind"); the sheet's tabs show one kind at a time.
const UPDATE_KINDS = [['all', 'All'], ['new', 'New'], ['improved', 'Improved'], ['fix', 'Fixes']];
const updateKind = (i) => (i.kind === 'new' || i.kind === 'fix' ? i.kind : 'improved');
function updateEntry(e, heading = true, kind = 'all') {
  const items = kind === 'all' ? e.items : e.items.filter((i) => updateKind(i) === kind);
  if (!items.length) return null;
  return h('section', { class: 'update' },
    heading && h('div', { class: 'update-head' },
      h('h3', {}, e.title || T('Update')),
      h('time', { datetime: e.date }, updateDate(e.date))),
    h('ul', { class: 'update-items' }, items.map((i) => h('li', { class: `is-${updateKind(i)}` },
      h('span', { class: 'update-bulb', title: T(UPDATE_KINDS.find(([k]) => k === updateKind(i))[1]) }),
      h('div', {}, i.title && h('strong', {}, i.title), i.text && h('p', {}, i.text))))));
}
// updates: newest first. latest: the id to mark seen when the sheet closes (none for the history view).
// replace: the sheet is already open (popup → All updates), so swap its content in place.
function openWhatsNew(updates, { latest = null, stale = false, history = false, replace = false } = {}) {
  const opener = replace ? whatsNewView.opener : document.activeElement;
  whatsNewView.opener = opener;
  whatsNewView.open = true;
  const single = updates.length === 1 && !history;
  const done = h('button', { class: 'play-btn whats-new-done', type: 'button' }, stale ? T('Reload to update') : history ? T('Close') : T('Got it'));
  done.addEventListener('click', () => {
    if (stale) { markUpdatesSeen(latest); setTimeout(() => location.reload(), 150); return; }
    closeTopOverlay();
  });
  // From the popup, the full history is one tap away (closing it marks these updates seen first).
  const allBtn = h('button', { class: 'chip whats-new-all', type: 'button' }, T('All updates'));
  allBtn.addEventListener('click', () => { markUpdatesSeen(latest); showUpdateHistory({ replace: true }); });
  // Tabs (All / New / Improved / Fixes) once there's more than one kind to choose from.
  const counts = { all: 0, new: 0, improved: 0, fix: 0 };
  for (const e of updates) for (const i of e.items) { counts.all++; counts[updateKind(i)]++; }
  const kinds = UPDATE_KINDS.filter(([k]) => counts[k]);
  if (!counts[whatsNewView.kind]) whatsNewView.kind = 'all';
  const list = h('div', { class: 'whats-new-list' });
  const tabs = kinds.length > 2 && h('div', { class: 'segmented whats-new-tabs', role: 'group', 'aria-label': T('Show') });
  const draw = () => {
    const kind = whatsNewView.kind;
    tabs?.replaceChildren(...kinds.map(([k, label]) => h('button', {
      type: 'button', class: `is-${k}`, 'aria-pressed': String(k === kind),
      onclick: () => { if (whatsNewView.kind === k) return; whatsNewView.kind = k; draw(); list.closest('.sheet')?.scrollTo({ top: 0 }); },
    }, k !== 'all' && h('span', { class: 'update-bulb', 'aria-hidden': 'true' }), T(label), h('span', { class: 'whats-new-count' }, counts[k]))));
    const shown = updates.map((e) => updateEntry(e, !single, kind)).filter(Boolean);
    list.replaceChildren(...(shown.length ? shown : [h('p', { class: 'muted' }, T('No updates yet.'))]));
  };
  draw();
  $('#picker-body').replaceChildren(h('div', { class: 'whats-new' },
    h('p', { class: 'whats-new-eyebrow' }, history ? T('Updates') : T('New in Lilin')),
    h('h2', { id: 'picker-title' }, history ? T('What’s new') : single ? updates[0].title || T('What’s new') : T('What’s new')),
    single && h('p', { class: 'picker-sub muted' }, updateDate(updates[0].date)),
    tabs && h('div', { class: 'whats-new-tabbar' }, tabs),
    list,
    stale && h('p', { class: 'set-hint whats-new-stale' }, T('This page is from before the update. Reload it to use what’s new.')),
    h('div', { class: 'whats-new-actions' }, !history && allBtn, done)));
  const close = showSheet($('#picker'), $('#picker-backdrop'), () => {
    whatsNewView.open = false;
    markUpdatesSeen(latest);
    opener?.focus?.({ preventScroll: true });
  });
  if (replace && overlayStack.length) overlayStack[overlayStack.length - 1] = close;
  else pushOverlay(close);
  if (!history) done.focus({ preventScroll: true });
}
// A tapped update notification (?update=<id>): the unseen notes if it's among them, else just that update.
async function openUpdateNote(id) {
  try {
    const fresh = await api('/api/status');
    if (fresh?.whatsNew && state.status) state.status.whatsNew = fresh.whatsNew;
  } catch { /* use what the page has */ }
  const wn = state.status?.whatsNew;
  whatsNewView.build ??= wn?.build;
  const stale = Boolean(wn?.build && whatsNewView.build !== wn.build);
  clearTimeout(whatsNewView.retry);
  if (whatsNewView.open) return;
  if (wn?.unseen?.some((e) => e.id === id)) { openWhatsNew(wn.unseen, { latest: wn.latest, stale }); return; }
  try {
    const { updates } = await api('/api/whats-new');
    const entry = updates.find((e) => e.id === id);
    if (whatsNewView.open) return;
    if (entry) openWhatsNew([entry], { stale });
    else openWhatsNew(updates, { history: true, latest: wn?.latest || null });
  } catch (err) { toast(err.message); }
}
async function showUpdateHistory({ replace = false } = {}) {
  try {
    const { updates } = await api('/api/whats-new');
    if (replace && !whatsNewView.open) return; // closed while loading
    openWhatsNew(updates, { history: true, latest: state.status?.whatsNew?.latest || null, replace });
  } catch (err) { toast(err.message); }
}

// Settings → Language: the whole page is drawn in one language, so changing it reloads the page.
async function pickLanguage(code) {
  if (code === lang) return;
  saveLanguage(code);
  try { await api('/api/me', jsonPost({ language: code })); } catch { /* it still applies on this device */ }
  location.reload();
}
// The account's language wins on a new device; an account without one takes this device's.
function syncLanguage() {
  if (state.me?.via === 'home') return; // the shared home account: each device keeps its own language
  const wanted = prefs().language;
  if (!wanted) { api('/api/me', jsonPost({ language: lang })).catch(() => {}); return; }
  if (wanted === lang) return;
  try {
    if (sessionStorage.getItem('lilin:lang-synced') === wanted) return;
    sessionStorage.setItem('lilin:lang-synced', wanted);
  } catch { return; }
  saveLanguage(wanted);
  location.reload();
}

const settingsRow = (label, hint, control) => h('div', { class: 'set-row' },
  h('div', { class: 'set-text' }, h('div', { class: 'set-label' }, label), hint && h('div', { class: 'set-hint' }, hint)),
  h('div', { class: 'set-control' }, control));
function toggle(checked, onChange, label) {
  const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': label });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked, input));
  return h('label', { class: 'switch' }, input, h('span', { 'aria-hidden': 'true' }));
}
function select(options, value, onChange, label) {
  const el = h('select', { class: 'sub-select', 'aria-label': label },
    options.map(([v, text]) => h('option', { value: String(v) }, text)));
  el.value = String(value);
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

function themeSwatch(key, t, selected, onPick) {
  return h('button', {
    type: 'button', class: 'swatch', 'aria-pressed': String(selected), 'aria-label': T('{0} colours', t.name),
    style: `--sw-bg:${t.bg};--sw-surface:${t.surface};--sw-text:${t.text};--sw-accent:${t.accent};--sw-muted:${t.muted}`,
    onclick: () => onPick(key),
  },
  h('span', { class: 'swatch-preview', 'aria-hidden': 'true' },
    h('i', { class: 'sw-title' }), h('i', { class: 'sw-line' }), h('i', { class: 'sw-card' }), h('i', { class: 'sw-dot' })),
  h('span', { class: 'swatch-name' }, t.name));
}

function appearanceSection() {
  const theme = prefs().theme;
  const active = theme?.preset || state.rules?.defaultTheme || 'lilin';
  const pick = (key) => {
    const next = key === 'custom' ? { preset: 'custom', colors: customColors() } : { preset: key };
    applyTheme(next);
    saveMe({ theme: next }, null).then(renderSettings);
  };
  // The custom editor starts from whatever is showing now.
  const customColors = () => {
    if (theme?.preset === 'custom') return { ...theme.colors };
    const c = themeColors(theme);
    return { bg: c.bg.toLowerCase(), surface: c.surface.toLowerCase(), text: c.text.toLowerCase(), accent: c.accent.toLowerCase() };
  };
  const grid = h('div', { class: 'swatches', role: 'group', 'aria-label': T('Colour themes') },
    Object.entries(THEMES).map(([key, t]) => themeSwatch(key, t, active === key, pick)),
    themeSwatch('custom', { ...themeColors(theme?.preset === 'custom' ? theme : { preset: 'custom', colors: customColors() }), name: T('Your own') }, active === 'custom', pick));

  let editor = null;
  if (active === 'custom') {
    const colors = customColors();
    const contrast = h('p', { class: 'set-hint custom-warn', role: 'status' });
    const check = () => {
      const low = contrastRatio(colors.text, colors.bg) < 4.5 || contrastRatio(colors.text, colors.surface) < 4.5;
      contrast.textContent = low ? T('The text may be hard to read on these backgrounds. Try a lighter or darker text colour.') : '';
    };
    const commit = () => {
      clearTimeout(saveMeTimer);
      saveMeTimer = setTimeout(() => saveMe({ theme: { preset: 'custom', colors: { ...colors } } }, T('Colours saved')), 700);
    };
    editor = h('div', { class: 'custom-colors' },
      THEME_FIELDS.map(([k, label]) => {
        const id = `color-${k}`;
        const picker = h('input', { type: 'color', id, value: colors[k] });
        const hex = h('input', { type: 'text', class: 'hex-input', value: colors[k], maxlength: '7', spellcheck: 'false', 'aria-label': T('{0} colour code', label) });
        const set = (v) => {
          colors[k] = v.toLowerCase();
          picker.value = hex.value = colors[k];
          applyTheme({ preset: 'custom', colors });
          check();
          commit();
        };
        picker.addEventListener('input', () => set(picker.value));
        hex.addEventListener('change', () => {
          const v = hex.value.trim().replace(/^#?/, '#');
          if (/^#[0-9a-f]{6}$/i.test(v)) set(v); else { hex.value = colors[k]; toast(T('Use a colour code like #1f1019')); }
        });
        return h('div', { class: 'color-field' }, h('label', { for: id }, label), h('div', { class: 'color-inputs' }, picker, hex));
      }),
      contrast);
    check();
  }
  return [
    h('h3', { class: 'set-head' }, T('Language')),
    settingsRow(T('Show Lilin in'), T('Used on every device you sign in on. TMDB descriptions follow it too; titles stay as they are.'),
      segmented(LANGUAGES.map((l) => [l.code, l.name]), lang, pickLanguage, T('Language'))),
    h('h3', { class: 'set-head' }, T('Appearance')),
    h('p', { class: 'set-hint' }, T('Only changes how Lilin looks for you, on every device you use.')),
    grid,
    editor,
    ...experienceSection(),
  ];
}

// Lilin experiences (skins): the same app in another look. Saved on the account (settings.skin) and copied to this device
// (localStorage lilin:skin, read by index.html's boot script before paint); a change reloads, a skin's motion can't unload.
const SKINS = [
  ['phase', 'PHASE LOCK', 'Signals, readouts and hard cuts'],
  ['classic', 'Classic', 'Calm and minimal, like it used to be'],
  ['cinema', 'Cinema', 'A dark theatre with big posters'],
  ['videostore', 'Video store', 'Tape spines, staff picks and scanlines'],
  ['magazine', 'Magazine', 'Big type and editorial pages'],
  ['compact', 'Compact', 'Dense lists with all the facts'],
];
function experienceSection() {
  const now = document.documentElement.dataset.skin || 'phase';
  const pick = async (key) => {
    if (viewAsUi.viewing()) return; // view as: their look is theirs
    await saveMe({ skin: key, skinTip: true }, null);
    renderSkinTip();
    if (key === now) { renderSettings(); return; }
    try { localStorage.setItem('lilin:skin', key); sessionStorage.setItem('lilin:skin-synced', key); } catch { /* blocked */ }
    location.reload();
  };
  return [
    h('h3', { class: 'set-head' }, T('Experience')),
    h('p', { class: 'set-hint' }, T('The same Lilin in another design. Your colours come along; the page reloads.')),
    h('div', { class: 'skin-picks', role: 'radiogroup', 'aria-label': T('Experience') },
      SKINS.map(([key, name, line]) => h('button', {
        type: 'button', class: 'skin-pick', role: 'radio', 'aria-checked': String(key === now), 'data-skin-pick': key,
        onclick: () => pick(key),
      }, h('strong', {}, key === 'phase' ? name : T(name)), h('span', {}, T(line))))),
  ];
}
// The look saved on the account wins over this device's copy: a new device reloads once into it.
function syncSkin() {
  if (viewAsUi.viewing()) return;
  const want = prefs().skin;
  if (want && want !== (document.documentElement.dataset.skin || 'phase') && SKINS.some(([k]) => k === want)) {
    try {
      localStorage.setItem('lilin:skin', want);
      if (sessionStorage.getItem('lilin:skin-synced') !== want) { sessionStorage.setItem('lilin:skin-synced', want); location.reload(); return; }
    } catch { /* storage blocked: this device keeps the default */ }
  }
  renderSkinTip();
}
// The banner under the top bar about the designs: stays until they pick one (any, PHASE LOCK too) or close it.
function renderSkinTip() {
  const old = document.getElementById('skin-tip');
  if (!state.me || viewAsUi.viewing() || prefs().skin || prefs().skinTip) { old?.remove(); return; }
  if (old || !$('#top')) return;
  const tip = h('div', { class: 'skin-tip', id: 'skin-tip', role: 'region', 'aria-label': T('Lilin designs') },
    h('p', { class: 'skin-tip-text' }, h('strong', {}, T('New:')), ' ', T('Lilin comes in six designs now. Pick yours in You → Language and look.')),
    h('button', { type: 'button', class: 'skin-tip-go', onclick: () => setView('you/look') }, T('Choose a design')),
    h('button', { type: 'button', class: 'skin-tip-x', 'aria-label': T('Close'), title: T('Close'), onclick: () => { tip.remove(); saveMe({ skinTip: true }, null); } }, '×'));
  $('#top').append(tip);
}

const MAX_SIZE_OPTIONS = [[0, T('No limit')], [1, T('1 GB')], [2, T('2 GB')], [4, T('4 GB')], [8, T('8 GB')], [15, T('15 GB')], [30, T('30 GB')], [60, T('60 GB')]];
const AUDIO_LANGUAGES = [['', T('Original language')], ['en', T('English')], ['sv', T('Swedish')], ['da', T('Danish')], ['no', T('Norwegian')], ['fi', T('Finnish')],
  ['de', T('German')], ['fr', T('French')], ['es', T('Spanish')], ['it', T('Italian')], ['pt', T('Portuguese')], ['nl', T('Dutch')], ['pl', T('Polish')],
  ['ru', T('Russian')], ['tr', T('Turkish')], ['hi', T('Hindi')], ['ja', T('Japanese')], ['ko', T('Korean')], ['zh', T('Chinese')]];
// ---------- you (was Settings) ----------
// The You tab: your own pages. The root list is the phone's index: each row opens one page (#you/<page>) and says on
// a quiet line what's in it, so most questions are answered without opening anything. Wide screens show the list
// beside the open page; there the root's page is Overview (who you are, For you, your numbers, what you watched
// last). Pages are routes in routes.js ('you/…'); YOU_PAGES draws each one. Above the list: #you-id (who you are)
// and #you-foryou (what's waiting for you: friend requests, moments sent to you, answers to your ideas), which
// also lights the tab's dot (updateYouDot). renderSettings() redraws whichever settings page is open: a You page,
// or an owner page in House (People, Ideas, Server rules).
function renderSettings() {
  if (state.view === 'house') { renderHouse(); return; }
  if (!state.me) { $('#you-rows').replaceChildren(notice(T('Couldn’t load your settings'), T('Reload the page to try again.'))); return; }
  renderMeButton();
  ensureYouSearch();
  loadYouData();
  renderYouIdentity();
  renderForYou();
  renderYouRows();
  renderYouPage();
  updateYouDot();
}
function settingsOpen() { return state.view === 'you' || (state.view === 'house' && ['people', 'ideas', 'rules'].includes(state.sub)); }
function editingSettings() { return (state.route === 'you/privacy' && privacy.saving()) || editingIn(state.view === 'house' ? '#house-body' : '#you-body'); }

const YOU_PAGES = {
  history: () => profiles.privateList('history', redrawYouPage),
  ratings: () => profiles.privateList('ratings', redrawYouPage),
  liked: () => profiles.privateList('liked', redrawYouPage),
  friends: () => friendsUI.page(), // friends
  together: () => { loadParties(); return [liveTogether()]; }, // Watch with someone while Live is parked
  moments: () => momentsUI.page(), // friends: Moments
  invite: () => invitePage(),
  account: () => accountPage(),
  privacy: () => privacy.page(),
  look: () => appearanceSection(),
  watching: () => watchingPage(),
  taste: () => tasteUi.page(), // taste: genres and favourites for For you
  pulse: () => pulseUI.page(), // pulse: playback health, for members who may see Activity
  devices: () => devicesPage(),
  'history-cleanup': () => historyCleanup.page(), // owners: test clicks out of history
  'download-settings': () => downloadPrefsPage(),
  ideas: () => { markIdeaAnswersSeen(); return [ideaBox()]; },
};
const YOU_GROUPS = () => [['watching', T('Your watching')], ['people', T('People')], ['settings', T('Settings')], ['ideas', null]];
const sharesSocial = (me = state.me) => Boolean(me?.email && !me.restricted); // friends, a public page
// Friends → Invite someone to Lilin, for people who may invite (the You → Invite page's rule): the Invite sheet's
// Lilin part (invite.js). null: no button.
function friendsInvite() {
  return allowedRoute('you/invite', state.me, state.status) ? (opener) => invite.open({ kind: 'lilin' }, opener) : null;
}

// What the list's lines and For you need: your profile's numbers, friends, moments, your ideas. Fetched when You
// opens (again after half a minute); live updates refresh them on their own.
const youView = { asked: 0 };
function loadYouData() {
  if (Date.now() - youView.asked < 30000) return;
  youView.asked = Date.now();
  const jobs = [profiles.mine().catch(() => null)];
  if (sharesSocial() && !friendsUI.summary().loaded) jobs.push(friendsUI.load());
  if (!momentsUI.summary().loaded) jobs.push(momentsUI.load());
  if (!state.me.isOwner && !ideasView.loaded) jobs.push(loadIdeas());
  Promise.allSettled(jobs).then(() => { updateYouDot(); if (state.view === 'you') renderSettingsWhenStill(); });
}
// The tab's dot, from anywhere: Lilin opening, a live update, an answer in the friend popup.
async function loadForYou() {
  if (!state.me) return;
  await Promise.allSettled([sharesSocial() && friendsUI.load(), momentsUI.load(), !state.me.isOwner && loadIdeas()].filter(Boolean));
  updateYouDot();
}

// Answers to your ideas you haven't looked at: answered after you last opened Ideas and bugs on this device (two
// weeks back at most, so a new device doesn't dig up old ones).
const ideaSeenKey = () => `lilin:idea-answers-seen:${state.me?.id}`;
function newIdeaAnswers() {
  if (!state.me || state.me.isOwner) return [];
  let seen = 0;
  try { seen = Number(localStorage.getItem(ideaSeenKey())) || 0; } catch { /* storage blocked: two weeks back */ }
  const since = Math.max(seen, Date.now() - 14 * 86400000);
  return ideasView.mine.filter((i) => i.answered && i.answered > since);
}
function markIdeaAnswersSeen() {
  const last = Math.max(0, ...ideasView.mine.map((i) => i.answered || 0));
  if (!last || !newIdeaAnswers().length) return;
  try { localStorage.setItem(ideaSeenKey(), String(last)); } catch { /* storage blocked */ }
  requestAnimationFrame(() => { updateYouDot(); if (state.view === 'you') { renderForYou(); renderYouRows(); } });
}
const IDEA_ANSWER_TITLE = () => ({ planned: T('Your idea is planned'), added: T('Your idea is in Lilin now') });
const forYouCount = () => (sharesSocial() ? friendsUI.incomingCount() : 0) + momentsUI.unseenCount() + newIdeaAnswers().length + pactsUI.count(); // together
function updateYouDot() { if (state.me) setYouDot(forYouCount()); }

// Who you are: picture, name, @username and who sees your page; Edit profile and your public page (Overview: your
// numbers too). The home network's shared account has no page: it's everyone at home.
function youIdentity({ numbers = false } = {}) {
  const me = state.me;
  const d = profiles.mineNow();
  const stats = numbers && d?.stats && h('div', { class: 'you-id-actions you-own' }, profiles.numbers(d));
  if (!me.email) {
    return h('div', { class: 'you-id' }, people.face(me, { size: 56 }),
      h('div', { class: 'you-id-text' }, h('strong', { class: 'you-id-name' }, T('Home network')),
        h('span', { class: 'set-hint' }, T('Shared by everyone at home who opens the server’s local address.'))), stats);
  }
  const vis = { public: T('Everyone'), friends: T('Friends'), private: T('Only me') }[d?.visibility];
  return h('div', { class: 'you-id' },
    people.face(me, { size: 56 }),
    h('div', { class: 'you-id-text' },
      h('strong', { class: 'you-id-name' }, me.name),
      h('span', { class: 'you-id-text set-hint' }, d?.person?.handle && h('span', {}, `@${d.person.handle}`),
        sharesSocial() && vis && h('span', { class: 'pf-vis' }, icon(d.visibility === 'public' ? 'globe' : 'lock'), T('Visible to: {0}', vis)),
        state.me.restricted && h('span', { class: 'pf-vis' }, icon('lock'), T('Private: only you can see it')), // friends: Restrict
        me.isOwner && h('span', { class: 'tag' }, T('Owner')), !me.canDownload && h('span', { class: 'tag' }, T('Can’t download')))),
    // friends: Restrict. Their page is only for them: nothing "public" about it.
    h('div', { class: 'you-id-text you-id-actions' },
      h('button', { type: 'button', class: 'chip', onclick: (e) => profiles.openMine(e.currentTarget, { edit: true }) }, icon('pencil'), T('Edit profile')),
      h('button', { type: 'button', class: 'chip', onclick: (e) => profiles.openMine(e.currentTarget) }, sharesSocial() ? T('View public page') : T('View your profile'), icon('chevron'))),
    stats);
}
function renderYouIdentity() { $('#you-id').replaceChildren(h('div', { class: 'set-stack you-hero' }, youIdentity({ numbers: true }))); }

// Waiting for you (For you in the code): 0-3 cards for what's waiting (requests first: they need an answer), each handled right there. Empty: gone.
function forYouCards() {
  const answers = newIdeaAnswers().map((i) => h('li', { class: 'friend' },
    h('button', { type: 'button', class: 'friend-open', onclick: () => setView('you/ideas') },
      h('span', { class: 'idea-bulb', 'aria-hidden': 'true' }, icon('bulb')),
      h('span', { class: 'lrow-text' },
        h('span', { class: 'set-label' }, IDEA_ANSWER_TITLE()[i.status] || T('An answer to your idea')),
        h('span', { class: 'set-hint' }, i.reply || i.text || i.about?.title || '')),
      ideaStatusPill(i.status, isBugReport(i)))));
  const cards = [...friendsUI.forYou(3), ...pactsUI.forYou(3), ...momentsUI.forYou(3), ...answers].slice(0, 3); // together: asks and notes from pact partners
  return cards.length ? h('section', { class: 'set-group' },
    h('h3', { class: 'set-head' }, T('Waiting for you')), h('ul', { class: 'set-stack friend-list foryou-list' }, cards)) : null;
}
function renderForYou() {
  const box = $('#you-foryou');
  const cards = forYouCards();
  box.replaceChildren(...[cards].filter(Boolean));
  box.hidden = !cards;
}
function setYouDot(n) {
  for (const dot of document.querySelectorAll('.tab[data-view="you"] .tab-dot, #me-btn .tab-dot')) { dot.hidden = !n; dot.textContent = n > 9 ? '9+' : n ? String(n) : ''; }
  const label = n ? T('You: {0} new for you', n) : T('You');
  $('.tab[data-view="you"]').setAttribute('aria-label', label); $('#me-btn').setAttribute('aria-label', label);
}

// One row of a list that opens something: a label, a quiet line under it, an optional count, and a chevron.
function navRow({ label, meta, count, current, run, route, lead, trail, cls }) {
  return h('button', { type: 'button', class: cls ? `lrow ${cls}` : 'lrow', 'aria-current': current ? 'page' : null, 'data-route': route, onclick: run },
    lead || null,
    h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, label), meta && h('span', { class: 'set-hint' }, meta)),
    trail || null,
    count ? h('b', { class: 'tag' }, String(count)) : null,
    h('i', { class: 'lrow-chev', 'aria-hidden': 'true' }));
}
// The line under each row: what's in the page, or its current setting. null while it's still loading.
function youRowMeta(sub) {
  const me = state.me;
  const p = prefs();
  const d = profiles.mineNow();
  const st = d?.stats;
  const n1 = (n, one, many) => (n === 1 ? one : many);
  switch (sub) {
    case 'history': return st && ([st.films && plural(st.films, 'film'), st.episodes && plural(st.episodes, 'episode')].filter(Boolean).join(' · ') || T('Nothing yet'));
    case 'ratings': {
      if (!st) return null;
      const rated = d.ratings?.total || 0;
      return rated || st.reviews ? `${n1(rated, T('1 rating'), T('{0} ratings', rated))} · ${n1(st.reviews, T('1 review'), T('{0} reviews', st.reviews))}` : T('Nothing yet');
    }
    case 'taste': return tasteUi.summary();
    case 'liked': return st && (st.likes ? n1(st.likes, T('1 title'), T('{0} titles', st.likes)) : T('Nothing yet'));
    case 'friends': {
      const f = friendsUI.summary();
      if (!f.loaded) return null;
      return [n1(f.friends, T('1 friend'), T('{0} friends', f.friends)), f.requests && n1(f.requests, T('1 request'), T('{0} requests', f.requests))].filter(Boolean).join(' · ');
    }
    case 'moments': {
      const m = momentsUI.summary();
      if (!m.loaded) return null;
      if (m.unseen) return n1(m.unseen, T('1 new from a friend'), T('{0} new from friends', m.unseen));
      const all = m.mine + m.shared;
      return all ? n1(all, T('1 moment'), T('{0} moments', all)) : T('Clip one from the player’s ⋯ menu');
    }
    case 'together': return sharesSocial() ? T('Friends’ rooms, watch parties and Pick together') : T('Watch parties and Pick together'); // friends: Restrict
    case 'activity': return T('Who watched what, and when');
    case 'pulse': return T('How playback went for everyone'); // pulse
    case 'invite': return T('A one-time link for someone new');
    case 'privacy': return T('Profile, activity and sharing');
    case 'account': return me.signIn || me.email || T('Home network');
    case 'look': {
      const key = p.theme?.preset || state.rules?.defaultTheme || 'lilin';
      return [LANGUAGES.find((l) => l.code === lang)?.name, key === 'custom' ? T('Your own') : THEMES[key]?.name].filter(Boolean).join(' · ');
    }
    case 'watching': {
      const subs = (state.status.subLangs || []).find((l) => l.code === p.subLang);
      return [subs ? T('Subtitles: {0}', subs.name) : T('No subtitles'), p.skipIntro === 'auto' ? T('Skip intros automatically') : T('Skip intro button')].join(' · ');
    }
    case 'history-cleanup': return T('Remove what you only opened to test');
    case 'devices': return pushView.loaded ? (pushView.deviceId ? T('Notifications on here') : T('Notifications off here')) : T('Notifications, TVs, Jellyfin');
    case 'download-settings': return [T('Quality follows your screen'), p.maxSize ? T('Up to {0} GB', p.maxSize) : null].filter(Boolean).join(' · ');
    case 'ideas': {
      const fresh = newIdeaAnswers().length, sent = ideasView.mine.length;
      return fresh ? n1(fresh, T('1 new answer'), T('{0} new answers', fresh)) : sent ? n1(sent, T('1 idea sent'), T('{0} ideas sent', sent)) : T('Tell the owner what you wish Lilin did');
    }
    default: return null;
  }
}
function renderYouRows() {
  const pages = pagesOf('you', state.me, state.status);
  const restricted = state.me.restricted;
  const label = (id) => (id === 'you/ratings' && restricted ? T('Ratings') : T(ROUTES[id].label));
  const season = state.status?.wrapped?.year;
  const year = season || new Date().getFullYear();
  const wrapped = navRow({ label: T('Lilin Wrapped {0}', year), meta: season ? T('Your year on Lilin is here') : T('Your year in watching so far'),
    cls: 'you-wrapped', lead: youIcon('sparkle'), run: (e) => openWrapped(year, e.currentTarget) });
  // Wide screens: the list starts with you, which opens Overview (phones have the full card above the list).
  const me = navRow({ label: state.me.email ? state.me.name : T('Home network'), meta: T('Overview'), current: state.route === 'you', run: () => setView('you'),
    lead: people.face(state.me, { size: 36 }) });
  // Your watching: big tiles with their number (History, Ratings, Liked), Wrapped as a banner under them. The rest
  // (People, Settings, Ideas): rows with an icon each, so a page is found by its picture before its name.
  const groups = YOU_GROUPS().map(([key, title]) => {
    const ids = pages.filter((id) => ROUTES[id].group === key);
    let body;
    if (key === 'watching') {
      const tiles = ids.map((id) => youTile(id, id === 'you/ratings' ? T('Ratings') : label(id))); // short names: three fit side by side
      body = [tiles.length && h('div', { class: 'you-tiles', style: `--n:${tiles.length}` }, tiles), wrapped];
    } else {
      body = [h('div', { class: 'set-stack' }, ids.map((id) => {
        const sub = ROUTES[id].sub;
        const friends = sub === 'friends' && sharesSocial() ? friendsUI.friendList() : [];
        return navRow({ label: label(id), meta: youRowMeta(sub), route: id, current: state.route === id, run: () => setView(id),
          lead: youIcon(YOU_ICONS[sub] || 'chevron'),
          trail: friends.length ? people.faces(friends, { size: 24, max: 3, cls: 'you-faces' }) : null,
          count: sub === 'friends' && sharesSocial() ? friendsUI.incomingCount() : sub === 'moments' ? momentsUI.unseenCount() : sub === 'ideas' ? newIdeaAnswers().length : 0 });
      }))];
      // Last tile, beside Ideas: Lilin's Ko-fi page, for people who'd like to chip in (not on restricted profiles).
      if (key === 'ideas' && !restricted) body[0].append(navRow({ label: T('Support Lilin'), meta: T('Buy Oliver a coffee on Ko-fi'), cls: 'you-support',
        lead: youIcon('cup'), run: () => window.open(KOFI_URL, '_blank', 'noopener') }));
    }
    return (ids.length || (key === 'ideas' && !restricted)) && h('section', { class: `set-group you-group you-group-${key}` }, title && h('h3', { class: 'set-head' }, title), ...body.filter(Boolean));
  });
  $('#you-rows').replaceChildren(h('div', { class: 'set-stack you-me' }, me), ...groups.filter(Boolean));
}
const KOFI_URL = 'https://ko-fi.com/tjabo';
const YOU_ICONS = { history: 'clock', ratings: 'star', liked: 'heart', friends: 'friends', together: 'party', moments: 'camera', activity: 'bell', pulse: 'bolt', invite: 'send',
  account: 'lock', privacy: 'eye-off', look: 'palette', 'history-cleanup': 'trash', watching: 'play', taste: 'magic', devices: 'tv', 'download-settings': 'volume', ideas: 'bulb' };
const youIcon = (name) => h('span', { class: 'you-icon', 'aria-hidden': 'true' }, icon(name));
// One of Your watching's tiles: its icon, how many there are, its name. The number waits for your profile ('·').
function youTile(id, label) {
  const sub = ROUTES[id].sub;
  // The number counts linked Letterboxd/anime-list watching too, so the tile says Watched (ebi 12-16); the page it opens
  // is still History, what you watched on Lilin.
  if (sub === 'history') label = T('Watched');
  const d = profiles.mineNow();
  const st = d?.stats;
  const n = !st ? null : sub === 'history' ? (st.films || 0) + (st.episodes || 0) : sub === 'ratings' ? Math.max(d.ratings?.total || 0, st.reviews || 0) : sub === 'liked' ? st.likes || 0 : null;
  return h('button', { type: 'button', class: `you-tile you-tile-${sub}`, 'data-route': id, 'aria-current': state.route === id ? 'page' : null,
    'aria-label': `${label}: ${youRowMeta(sub) || ''}`, onclick: () => setView(id) },
  youIcon(YOU_ICONS[sub]),
  h('b', { class: 'you-tile-num', 'aria-hidden': 'true' }, n == null ? '·' : n > 9999 ? `${Math.round(n / 1000)}k` : String(n)),
  h('span', { class: 'set-label', 'aria-hidden': 'true' }, label));
}
// Search in You, like iOS Settings: finds a page ("Watching") or a setting inside one ("Subtitles"), each hit with
// where it lives; opening one shows the page, scrolls to the setting and lights it up. Settings are read from the
// pages themselves (built off-screen once per search), so every settingsRow is searchable with no list to keep.
const youSearch = { index: null, input: null, results: null };
const SEARCHED_PAGES = ['account', 'privacy', 'look', 'watching', 'devices', 'download-settings'];
const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
function youSearchIndex() {
  if (youSearch.index) return youSearch.index;
  const out = [], seen = new Set();
  const add = (hit) => { const k = `${hit.route}|${hit.label}`; if (!seen.has(k)) { seen.add(k); out.push(hit); } };
  const groups = Object.fromEntries(YOU_GROUPS().map(([k, t]) => [k, t]));
  for (const id of pagesOf('you', state.me, state.status)) {
    const r = ROUTES[id];
    const page = id === 'you/ratings' && state.me.restricted ? T('Ratings') : T(r.label);
    add({ route: id, label: page, where: groups[r.group] || T('You'), hint: youRowMeta(r.sub) || '', page: true });
    if (!SEARCHED_PAGES.includes(r.sub) || !YOU_PAGES[r.sub]) continue;
    let nodes;
    try { nodes = YOU_PAGES[r.sub]().filter(Boolean); } catch { continue; }
    let head = '';
    for (const el of h('div', {}, nodes).querySelectorAll('h3.set-head, .set-row')) {
      if (el.matches('h3.set-head')) {
        head = ownText(el);
        if (head && head !== page) add({ route: id, label: head, where: page, hint: '', head: true });
        continue;
      }
      const label = el.querySelector('.set-label')?.textContent.trim();
      if (label) add({ route: id, label, where: head && head !== page ? `${page} › ${head}` : page, hint: el.querySelector('.set-hint')?.textContent.trim() || '' });
    }
  }
  youSearch.index = out;
  return out;
}
// Every word has to be somewhere; a hit in the name beats one in the line under it or the page it's on.
function youSearchScore(hit, words) {
  const name = hit.label.toLowerCase(), hint = hit.hint.toLowerCase(), where = hit.where.toLowerCase();
  const starts = (s, w) => s.startsWith(w) || s.includes(` ${w}`) || s.includes(`(${w}`);
  let score = hit.page ? 5 : 0, own = false; // own: a word hit the setting itself, not only the page it's on
  for (const w of words) {
    if (name.startsWith(w)) score += 40;
    else if (starts(name, w)) score += 30;
    else if (name.includes(w)) score += 20;
    else if (starts(hint, w)) score += 8;
    else if (hint.includes(w)) score += 4;
    else if (where.includes(w)) { score += 1; continue; }
    else return 0;
    own = true;
  }
  return own ? score : 0;
}
// The text with the searched words in the theme's colour.
function marked(text, words) {
  const low = text.toLowerCase();
  if (low.length !== text.length) return [text];
  const on = new Array(text.length).fill(false);
  for (const w of words) for (let i = low.indexOf(w); i >= 0 && w; i = low.indexOf(w, i + 1)) on.fill(true, i, i + w.length);
  const out = [];
  let i = 0;
  while (i < text.length) {
    let j = i;
    while (j < text.length && on[j] === on[i]) j++;
    out.push(on[i] ? h('mark', {}, text.slice(i, j)) : text.slice(i, j));
    i = j;
  }
  return out;
}
function renderYouSearch() {
  const q = youSearch.input.value.trim().toLowerCase();
  const list = $('#you-list');
  list.classList.toggle('is-searching', Boolean(q));
  youSearch.form.querySelector('.search-clear').hidden = !youSearch.input.value;
  if (!q) { youSearch.index = null; youSearch.results.replaceChildren(); return; }
  const words = q.split(/\s+/);
  const hits = youSearchIndex().map((hit) => ({ hit, score: youSearchScore(hit, words) })).filter((x) => x.score)
    .sort((a, b) => b.score - a.score).slice(0, 40).map((x) => x.hit);
  youSearch.first = hits[0] || null;
  if (!hits.length) {
    youSearch.results.replaceChildren(h('p', { class: 'muted you-search-none' }, T('No settings match “{0}”.', youSearch.input.value.trim())));
    return;
  }
  youSearch.results.replaceChildren(h('div', { class: 'set-stack' }, hits.map((hit) =>
    h('button', { type: 'button', class: 'lrow you-hit', onclick: () => openYouHit(hit) },
      h('span', { class: 'lrow-text' },
        h('span', { class: 'you-hit-where' }, hit.page ? hit.where || T('You') : hit.where),
        h('span', { class: 'set-label' }, marked(hit.label, words)),
        hit.hint && h('span', { class: 'set-hint you-hit-hint' }, marked(hit.hint, words))),
      h('i', { class: 'lrow-chev', 'aria-hidden': 'true' })))));
}
// Opens the hit's page; once it's drawn, scrolls the setting to the middle of the screen and lights it up.
async function openYouHit(hit) {
  if (state.route !== hit.route) await setView(hit.route);
  const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
  if (hit.page) return;
  for (let tries = 0; tries < 20; tries++) {
    await new Promise((r) => requestAnimationFrame(r));
    const page = $('#you-page');
    const el = hit.head
      ? [...page.querySelectorAll('h3.set-head')].find((x) => ownText(x) === hit.label)?.closest('.set-group')
      : [...page.querySelectorAll('.set-row')].find((x) => x.querySelector('.set-label')?.textContent.trim() === hit.label);
    if (!el) continue;
    el.scrollIntoView({ block: 'center', behavior: smooth });
    el.classList.remove('set-flash');
    void el.offsetWidth; // restart the glow when the same hit is opened twice
    el.classList.add('set-flash');
    setTimeout(() => el.classList.remove('set-flash'), 2200);
    return;
  }
}
// The box at the top of the list, made once; live updates redraw the rows under it, never the box.
function ensureYouSearch() {
  if (youSearch.form) return;
  youSearch.input = h('input', { type: 'search', enterkeyhint: 'search', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false',
    placeholder: T('Search settings'), 'aria-label': T('Search settings'), 'aria-controls': 'you-search-results' });
  const clear = h('button', { type: 'button', class: 'search-clear', 'aria-label': T('Clear search'), hidden: true,
    onclick: () => { youSearch.input.value = ''; renderYouSearch(); youSearch.input.focus(); } });
  clear.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const glass = h('span');
  glass.innerHTML = '<svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>';
  youSearch.form = h('form', { class: 'search you-search', role: 'search',
    onsubmit: (e) => { e.preventDefault(); if (youSearch.first) { youSearch.input.blur(); openYouHit(youSearch.first); } } },
  glass.firstChild, youSearch.input, clear);
  youSearch.input.addEventListener('input', renderYouSearch);
  youSearch.input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && youSearch.input.value) { e.preventDefault(); e.stopPropagation(); clear.click(); youSearch.input.blur(); } });
  youSearch.results = h('div', { id: 'you-search-results', 'aria-live': 'polite' });
  $('#you-list').prepend(youSearch.form, youSearch.results);
}
// The open page: its rows in cards, one per group, as Settings had them. The root's page is Overview (wide screens).
function renderYouPage() {
  const page = $('#you-page');
  const sub = state.view === 'you' ? state.sub : null;
  $('#view-you').classList.toggle('on-page', Boolean(sub));
  if (!sub || !YOU_PAGES[sub]) { page.replaceChildren(...youOverview()); return; }
  const title = sub === 'ratings' && state.me.restricted ? T('Ratings') : T(ROUTES[`you/${sub}`].label);
  const nodes = YOU_PAGES[sub]().filter(Boolean);
  page.replaceChildren(h('div', { class: 'you-page-head' },
    h('button', { type: 'button', class: 'back-link you-back', onclick: goUp }, T('You')),
    h('h3', { class: 'you-page-title' }, title)),
    ...(nodes.length ? settingsGroups(nodes, title) : [h('p', { class: 'muted' }, T('Nothing here yet.'))]));
  if (ideasView.jump) { ideasView.jump = false; requestAnimationFrame(() => $('#idea-box')?.scrollIntoView({ block: 'start' })); }
}
// Only the open page (its own lists loading more): the list beside it stays as it is.
function redrawYouPage() { if (state.view === 'you' && YOU_PAGES[state.sub] && !editingSettings()) renderYouPage(); }
// Overview: the private view of you (wide screens; on phones its card and For you sit on top of the list).
function youOverview() {
  const d = profiles.mineNow();
  const recent = profiles.recentLines(d, 5);
  return [
    h('h3', { class: 'you-page-title' }, T('Overview')),
    h('div', { class: 'set-stack' }, youIdentity({ numbers: true })),
    forYouCards(),
    recent && h('div', { class: 'set-stack' }, h('div', { class: 'you-own' }, recent), navRow({ label: T('See all'), route: 'you/history', run: () => setView('you/history') })),
  ].filter(Boolean);
}

function accountPage() {
  const me = state.me;
  // The shared home account has no sign-in of its own: the page offers your own instead.
  if (!me.email) return [
    settingsRow(T('Home network'), T('Everyone at home who opens the server’s local address shares this account: one history, one My list.'), null),
    settingsRow(T('Sign in as yourself'), T('Your own history, friends and settings on this device.'),
      h('a', { class: 'chip', href: '/signin?own=1&next=%2Fyou' }, T('Sign in'))),
  ];
  const signedIn = me.via === 'session' || me.hasPassword;
  return [
    me.usernameSignIn
      ? settingsRow(T('Username'), T('You sign in with {0}.', me.signIn), null)
      : settingsRow(T('Email'), me.via === 'session' ? T('You sign in with {0}.', me.email) : T('You sign in with {0} through Cloudflare.', me.email), null),
    ...(me.canSwitchToUsername ? [usernameSwitchRow()] : []),
    ...(signedIn ? [passwordRow()] : []),
    ...(signedIn ? devicesSection() : []),
    h('h3', { class: 'set-head' }, T('This device')),
    signOutRow(),
  ];
}
const privacy = createPrivacy({ h, api, jsonPost, toast, row: settingsRow, toggle, segmented, notice, profiles,
  me: () => state.me, root: () => $('#you-page'), readOnly: () => viewAsUi.viewing(),
  openPage: (route) => setView(route),
  saveMe: async (patch) => { state.me = (await api('/api/me', jsonPost(patch))).me; },
  redraw: () => {
    if (state.route !== 'you/privacy') return false;
    renderYouIdentity();
    renderYouPage();
    return true;
  },
});
// Account → Signed in on: your browsers and TVs, loaded when the page opens.
const signInsView = { list: null, loading: null, more: false };
function loadSignIns() {
  signInsView.loading ??= api('/api/auth/devices')
    .then((d) => { signInsView.list = d.devices; })
    .catch(() => { signInsView.list ??= []; })
    .finally(() => { signInsView.loading = null; redrawYouPage(); });
  return signInsView.loading;
}
function deviceName(d) {
  if (d.kind === 'tv') return /Mozilla|AppleWebKit/.test(d.agent) ? T('TV') : (d.agent === 'Lilin TV app' ? T('Lilin TV app') : d.agent || T('TV'));
  return pushDevice.deviceLabel(d.agent);
}
const SIGN_INS_SHOWN = 4;
function devicesSection() {
  if (!signInsView.list && !signInsView.loading) loadSignIns();
  const list = signInsView.list;
  // Newest first, this device on top; past SIGN_INS_SHOWN the rest fold behind "Show N more".
  const all = list || [];
  const shown = signInsView.more ? all : all.slice(0, SIGN_INS_SHOWN);
  const rows = shown.map((d) => h('div', { class: 'set-row sign-in-row' },
    h('div', { class: 'set-text' }, h('div', { class: 'set-label' }, deviceName(d)),
      h('div', { class: 'set-hint' }, d.current ? T('This device') : T('Last used {0}', fmtAgo(d.lastSeen) || T('today')))),
    // Any other browser or TV signs out on its own; a browser behind Cloudflare is held at Lilin's sign-in.
    h('div', { class: 'set-control' }, !d.current && h('button', { type: 'button', class: 'chip', 'aria-label': T('Sign out {0}', deviceName(d)), onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { signInsView.list = (await api('/api/auth/devices/sign-out', jsonPost({ id: d.id }))).devices; toast(T('{0} is signed out', deviceName(d))); }
      catch (err) { toast(err.message); }
      redrawYouPage();
    } }, T('Sign out')))));
  if (all.length > SIGN_INS_SHOWN) rows.push(h('button', { type: 'button', class: 'st-more sign-ins-more', onclick: () => { signInsView.more = !signInsView.more; redrawYouPage(); } },
    signInsView.more ? T('Show less') : T('Show {0} more', all.length - SIGN_INS_SHOWN)));
  const everywhere = h('button', { type: 'button', class: 'chip', onclick: async (e) => {
    if (!confirm(T('Sign out every other browser and TV? They’ll need your password to get back in.'))) return;
    e.currentTarget.disabled = true;
    try {
      const r = await api('/api/auth/devices/sign-out', jsonPost({ others: true }));
      // Through Cloudflare this browser's own Access sign-in ended too: a reload signs it straight back in.
      if (r.reload) { location.reload(); return; }
      signInsView.list = r.devices; toast(T('Your other devices are signed out'));
    } catch (err) { toast(err.message); }
    redrawYouPage();
  } }, T('Sign out everywhere else'));
  return [
    h('h3', { class: 'set-head' }, T('Signed in on')),
    ...(list ? rows : [h('p', { class: 'set-hint' }, T('Loading…'))]),
    settingsRow(T('Lost a phone or shared a password?'), T('Every other browser and TV has to sign in again with your password.'), everywhere),
  ];
}
function watchingPage() {
  const p = prefs();
  const out = [];
  out.push(settingsRow(T('Subtitles'), T('Turned on automatically when a video has them in this language. Picking subtitles in the player changes it too.'),
    select([['', T('Off')], ...(state.status.subLangs || []).map((l) => [l.code, l.name])], p.subLang || '', (v) => saveMe({ subLang: v }), T('Default subtitles'))));
  out.push(settingsRow(T('Intros'), p.skipIntro === 'auto' ? T('Opening titles are skipped as they start (not in Watch Together).') : T('A Skip intro button shows during opening titles.'),
    segmented([['button', T('Show a button')], ['auto', T('Skip automatically')]], p.skipIntro || 'button', (v) => saveMe({ skipIntro: v }).then(renderSettings), T('Intros'))));
  out.push(...dozeUI.settings(settingsRow, toggle, select, renderSettings)); // doze: Autoplay next episode, Ask if I'm still watching
  out.push(fillerGuide.settings(settingsRow, renderSettings)); // filler: Skip filler
  out.push(settingsRow(T('Ambient glow'), T('A soft glow of the picture’s colours fills the empty space around the video. Also a switch in the player’s settings.'),
    toggle(Boolean(p.ambient), (v) => { ambient.set(v); saveMe({ ambient: v }); }, T('Ambient glow')))); // player-qol
  out.push(spoilers.settings(settingsRow, renderSettings)); // spoilers: hide later episodes
  out.push(lastTime.settings(settingsRow, renderSettings)); // previously: the "Last time" card
  out.push(themeMusic.settings(settingsRow, segmented, renderSettings)); // theme
  const start = [liveOn() && 'live', 'you'].includes(p.startView) ? p.startView : 'discover'; // a Library start opens Discover now
  out.push(settingsRow(T('Open Lilin on'), null,
    segmented([['discover', T('Discover')], liveOn() && ['live', T('Live')], ['you', T('You')]].filter(Boolean), start, (v) => saveMe({ startView: v }).then(renderSettings), T('Open Lilin on'))));
  return out;
}
function devicesPage() {
  return [
    ...notificationSettings(),
    h('h3', { class: 'set-head' }, T('TVs and apps')),
    tvSignInRow(),
    // The Android TV app's install steps (/android, android-tv.js on the server): opened on a phone at home.
    settingsRow(T('Android TV'), T('Put Lilin on an Android TV or Google TV. It takes a few minutes.'),
      h('a', { class: 'chip', href: '/android', target: '_blank', rel: 'noopener' }, T('Show the steps'))),
    jellyfinRow(),
  ];
}
// Picture and sound: how Play picks a copy it fetches (set once, used by every Play and every download).
function downloadPrefsPage() {
  if (!canDownload()) return [];
  const p = prefs();
  return [
    settingsRow(T('Quality'), sharpScreen() ? T('Automatic. This screen is sharper than 1080p: films start in 1080p and switch to 4K once it’s downloaded.')
      : phoneSized() ? T('Automatic. On a phone, films come in 1080p: at this size 4K looks no sharper. Someone on a bigger screen can still get 4K.')
        : T('Automatic. This is a 1080p screen, so films come in 1080p. Someone on a sharper screen can still get 4K.'), ''),
    settingsRow(T('Largest copy'), T('Per film or episode. Bigger copies are skipped.'),
      select(MAX_SIZE_OPTIONS, p.maxSize || 0, (v) => saveMe({ maxSize: Number(v) }), T('Largest copy'))),
    settingsRow(T('Audio language'), T('Copies in this language come first. Copies dubbed into another language are skipped when there’s a choice.'),
      select(AUDIO_LANGUAGES, p.audioLang || '', (v) => saveMe({ audioLang: v }), T('Audio language'))),
  ];
}
// Live updates redraw Settings; not in the middle of a scroll (on a phone that stops the scroll dead), but once it settles.
let lastPageScroll = 0, settingsRedraw = null;
window.addEventListener('scroll', () => { lastPageScroll = Date.now(); }, { passive: true });
window.addEventListener('touchmove', () => { lastPageScroll = Date.now(); }, { passive: true });
function renderSettingsWhenStill() {
  clearTimeout(settingsRedraw);
  const wait = 900 - (Date.now() - lastPageScroll);
  if (wait > 0) { settingsRedraw = setTimeout(renderSettingsWhenStill, wait); return; }
  if (settingsOpen() && !editingSettings()) renderSettings();
}

// A page's rows in cards: each heading starts a card of rows. A heading that repeats the page's title is dropped
// (its anchor moves to the page).
function settingsGroups(nodes, title) {
  const groups = [];
  let current = { items: [] };
  for (const node of nodes) {
    if (node.matches?.('h3.set-head')) {
      if (current.items.length || current.head) groups.push(current);
      // the heading's own words only: not a tag inside it ("Server" + "Owner" read "ServerOwner")
      const own = [...node.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      current = { head: own === title && !groups.length && !current.items.length ? null : node, anchor: node.dataset.anchor, items: [] };
    } else current.items.push(node);
  }
  if (current.items.length || current.head) groups.push(current);
  return groups.map((g) => h('section', { class: 'set-group', 'data-anchor': g.head ? null : g.anchor }, g.head, h('div', { class: 'set-stack' }, g.items)));
}

// The Lilin app on a TV (tv/tizen) or a computer's sign-in page shows a code; entering it here signs that device in
// as you (the server works out which). Scanning their QR code does the same through offerDeviceSignIn.
function tvSignInRow() {
  const input = h('input', { type: 'text', class: 'invite-note tv-code', maxlength: '7', placeholder: T('Code'), 'aria-label': T('Code shown on the TV or computer'),
    autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'done' });
  const go = h('button', { type: 'submit', class: 'chip' }, T('Sign in'));
  const note = h('p', { class: 'set-hint tv-code-note', role: 'status' });
  const form = h('form', { class: 'tv-code-form', onsubmit: async (e) => {
    e.preventDefault();
    const code = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 6) { note.textContent = T('The code has 6 letters and numbers.'); input.focus(); return; }
    go.disabled = true;
    try {
      // Ask first, like a scanned code: the sheet shows what's asking and where.
      note.textContent = '';
      await offerDeviceSignIn(code, '', { rethrow: true });
      input.value = '';
    } catch (err) { note.textContent = err.message; } finally { go.disabled = false; }
  } }, input, go);
  return settingsRow(T('Sign in another device'), T('Scan the QR code a TV or computer shows with your phone’s camera, or enter the code it shows here.'),
    h('div', { class: 'tv-code-wrap' }, form, note));
}

// Your library in your own Jellyfin (the Lilin plugin; jellyfin.js on the server). The plugin's
// settings page shows a code; entering it here connects that Jellyfin server to your library.
const jellyfinView = { links: null, loading: null };
function loadJellyfin() {
  jellyfinView.loading ??= api('/api/jellyfin')
    .then((d) => { jellyfinView.links = d.links; })
    .catch(() => { jellyfinView.links = jellyfinView.links || []; })
    .finally(() => { jellyfinView.loading = null; if (settingsOpen()) renderSettingsWhenStill(); });
  return jellyfinView.loading;
}
function jellyfinRow() {
  if (!jellyfinView.links && !jellyfinView.loading) loadJellyfin();
  const input = h('input', { type: 'text', class: 'invite-note tv-code', maxlength: '7', placeholder: T('Code'), 'aria-label': T('Code shown in Jellyfin'),
    autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'done' });
  const go = h('button', { type: 'submit', class: 'chip' }, T('Connect'));
  const note = h('p', { class: 'set-hint tv-code-note', role: 'status' });
  const form = h('form', { class: 'tv-code-form', onsubmit: async (e) => {
    e.preventDefault();
    const code = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 6) { note.textContent = T('The code in Jellyfin has 6 letters and numbers.'); input.focus(); return; }
    go.disabled = true; note.textContent = T('Connecting…');
    try {
      const r = await api('/api/jellyfin/approve', jsonPost({ code }));
      jellyfinView.links = r.links;
      toast(T('Jellyfin is connected. Your library shows up there after its first sync.'));
      renderSettings();
    } catch (err) { note.textContent = err.message; go.disabled = false; }
  } }, input, go);
  const list = (jellyfinView.links || []).map((l) => h('li', { class: 'jf-link' },
    h('span', { class: 'jf-link-name' }, l.name),
    h('span', { class: 'set-hint jf-link-seen' }, T('Last synced {0}', fmtAgo(l.lastSeen) || T('just now'))),
    h('button', { type: 'button', class: 'chip', 'aria-label': T('Disconnect {0}', l.name), onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { jellyfinView.links = (await api(`/api/jellyfin/${l.id}/remove`, jsonPost({}))).links; }
      catch (err) { toast(err.message); }
      renderSettings();
    } }, T('Disconnect'))));
  return settingsRow(T('Jellyfin'), T('Watch your library in your own Jellyfin: install the Lilin plugin there, open its settings and enter the code it shows.'),
    h('div', { class: 'tv-code-wrap' }, form, note, list.length > 0 && h('ul', { class: 'jf-links' }, ...list)));
}

// ---------- notifications (notifications.js, sw.js; push.js on the server) ----------
const pushView = { loaded: false, loading: null, publicKey: null, devices: [], deviceId: null, busy: false };
async function loadPush() {
  pushView.loading ??= (async () => {
    try {
      const data = await api('/api/push');
      pushView.publicKey = data.publicKey; pushView.devices = data.devices;
      // A device that already has a subscription re-registers it, so it's in the list (and the
      // server gets it back if its copy was lost). Unchanged ones aren't rewritten.
      const sub = globalThis.Notification?.permission === 'granted' ? await pushDevice.currentSubscription() : null;
      if (sub && pushDevice.sameKey(sub, data.publicKey)) {
        const r = await api('/api/push/subscribe', jsonPost({ subscription: sub.toJSON() }));
        pushView.deviceId = r.id; pushView.devices = r.devices;
      } else pushView.deviceId = null;
    } catch { /* offline: try again next time Settings opens */ }
    pushView.loaded = true; pushView.loading = null;
  })();
  return pushView.loading;
}
// ---- the idea box (/api/ideas, src/ideas.js) ----
// Everyone gets a little box in Settings to send the owner ideas, with their own ideas and the
// owner's answers under it. The owner gets the inbox instead, in the Server part of Settings.
const ideasView = { loaded: false, loading: null, mine: [], all: null, kind: 'feature', draft: '', sending: false, filter: 'new', jump: false, answering: null };
const IDEA_KINDS = () => [['feature', T('Idea')], ['fix', T('Something’s off')], ['other', T('Other')]];
const IDEA_STATUS = () => ({ new: T('Sent'), planned: T('Planned'), added: T('Added'), notnow: T('Not now') });
function loadIdeas() {
  ideasView.loading ||= api('/api/ideas').then((r) => {
    ideasView.mine = r.mine || []; ideasView.all = r.all || null; ideasView.loaded = true;
    ideasView.scout = r.scout || []; // scout
  }).catch(() => { ideasView.loaded = true; }).finally(() => { ideasView.loading = null; });
  return ideasView.loading;
}
function ideasNeeded() {
  if (ideasView.loaded) return false;
  loadIdeas().then(() => { if (settingsOpen()) renderSettingsWhenStill(); });
  return true;
}
// scout: the idea scout's ideas sit at the top of the owner's inbox (public/scout.js)
const scoutView = createScout({ h, api, toast, jsonPost, fmtAgo, rerender: () => renderSettings() });
// A status with a little light: Sent (dim), Planned (ring), Added (lit), Not now (out).
const ideaStatusPill = (status, bug = false) => h('span', { class: `idea-status idea-${status}` }, h('i', { 'aria-hidden': 'true' }), bug && status === 'added' ? T('Fixed') : IDEA_STATUS()[status] || status);
const IDEA_PLACEHOLDER = () => ({ feature: T('I wish Lilin could…'), fix: T('What’s off, and where?'), other: T('Anything you’d like to tell the owner…') });
// The owner's answer under an idea, as a reply in a thread.
const ideaReply = (text) => h('div', { class: 'idea-reply' }, h('span', { class: 'idea-reply-who' }, T('Owner')), h('p', {}, text));

function ideaBox() {
  ideasNeeded();
  const text = h('textarea', { class: 'idea-text', rows: '3', maxlength: '1000', placeholder: IDEA_PLACEHOLDER()[ideasView.kind], 'aria-label': T('Your idea') });
  text.value = ideasView.draft;
  const count = h('span', { class: 'idea-count', 'aria-hidden': 'true' });
  const send = h('button', { class: 'idea-send', type: 'submit', disabled: ideasView.sending || ideasView.draft.trim().length < 3 },
    h('span', {}, T('Send')), icon('send'));
  const showCount = () => { const n = text.value.length; count.textContent = n > 800 ? `${n}/1000` : ''; };
  showCount();
  text.addEventListener('input', () => { ideasView.draft = text.value; send.disabled = ideasView.sending || text.value.trim().length < 3; showCount(); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
  const kinds = h('div', { class: 'idea-kinds', role: 'radiogroup', 'aria-label': T('What kind of idea') },
    IDEA_KINDS().map(([key, label]) => {
      const b = h('button', { type: 'button', role: 'radio', class: 'idea-kind', 'aria-checked': String(ideasView.kind === key) }, label);
      b.addEventListener('click', () => {
        ideasView.kind = key;
        kinds.querySelectorAll('.idea-kind').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        text.placeholder = IDEA_PLACEHOLDER()[key];
        text.focus();
      });
      return b;
    }));
  const form = h('form', { class: 'idea-form' }, kinds, text, h('div', { class: 'idea-actions' }, count, send));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (ideasView.sending || text.value.trim().length < 3) return;
    ideasView.sending = true; send.disabled = true;
    try {
      const r = await api('/api/ideas', jsonPost({ text: text.value, kind: ideasView.kind }));
      ideasView.mine = r.mine || ideasView.mine; ideasView.draft = ''; ideasView.kind = 'feature';
      text.blur();
      toast(T('Idea sent. Thanks!'));
    } catch (err) { toast(err.message); }
    finally { ideasView.sending = false; renderSettings(); }
  });
  const mine = ideasView.mine;
  const kindNames = { ...Object.fromEntries(IDEA_KINDS()), subs: T('Subtitles'), play: T('Couldn’t play') };
  return h('section', { class: 'idea-box', id: 'idea-box', 'aria-labelledby': 'idea-box-title' },
    h('div', { class: 'idea-head' },
      h('span', { class: 'idea-bulb' }, icon('bulb')),
      h('div', {},
        h('h4', { class: 'idea-title', id: 'idea-box-title' }, T('Idea box')),
        h('p', { class: 'idea-sub' }, T('Something you wish Lilin did? It goes straight to the owner.')))),
    form,
    mine.length > 0 && h('details', { class: 'idea-mine', open: mine.some((i) => i.answered && Date.now() - i.answered < 7 * 86400000) || mine.length <= 3 },
      h('summary', {}, h('span', {}, mine.length === 1 ? T('Your idea') : T('Your ideas')), h('span', { class: 'idea-n' }, String(mine.length))),
      h('ul', { class: 'idea-list' }, mine.map((i) => h('li', { class: `idea-item idea-is-${i.status}` },
        h('div', { class: 'idea-meta' }, ideaStatusPill(i.status, isBugReport(i)),
          i.kind !== 'feature' && h('span', {}, kindNames[i.kind] || i.kind), h('span', {}, fmtAgo(i.created)),
          i.status === 'new' && !i.reply && h('button', { type: 'button', class: 'idea-link', onclick: () => takeBackIdea(i) }, T('Take back'))),
        i.kind === 'subs' && subReportCard(i),
      i.kind === 'play' && playReportCard(i),
        i.text && h('p', { class: 'idea-body' }, i.text),
        i.reply && ideaReply(i.reply))))));
}
async function takeBackIdea(idea) {
  try {
    const r = await api(`/api/ideas/${idea.id}/delete`, jsonPost({}));
    ideasView.mine = r.mine || ideasView.mine.filter((i) => i.id !== idea.id);
  } catch (err) { toast(err.message); }
  renderSettings();
}

// House → Feedback (was Ideas; ebi 12-15: it holds bugs too). Three tabs on top, each a count you can read at a glance
// (open bugs, new ideas, the scout's waiting picks); under the chosen one its status filters and the cards.
function ideaInbox() {
  const out = [h('h3', { class: 'set-head', 'data-anchor': 'idea-inbox' }, T('Feedback'))];
  if (!ideasView.loaded) { ideasNeeded(); out.push(h('p', { class: 'muted' }, T('Loading…'))); return out; }
  const everything = ideasView.all || [];
  const bugs = everything.filter(isBugReport);
  const ideas = everything.filter((i) => !isBugReport(i));
  const scout = ideasView.scout || [];
  const openBugs = bugs.filter((i) => i.status === 'new').length;
  const newIdeas = ideas.filter((i) => i.status === 'new').length;
  const scoutNew = scoutWaiting(scout);
  const tabs = [
    ['bugs', 'flag', T('Bugs'), openBugs, openBugs ? T('{0} open', openBugs) : bugs.length ? T('All handled') : T('None reported')],
    ['ideas', 'bulb', T('Ideas'), newIdeas, newIdeas ? T('{0} new', newIdeas) : ideas.length ? T('All answered') : T('None yet')],
    scout.length > 0 && ['scout', 'search', T('Scout'), scoutNew, scoutNew ? T('{0} waiting', scoutNew) : T('Nothing waiting')],
  ].filter(Boolean);
  if (!tabs.some(([key]) => key === ideasView.section)) ideasView.section = openBugs ? 'bugs' : newIdeas ? 'ideas' : scoutNew ? 'scout' : 'bugs';
  const on = ideasView.section;
  out.push(h('div', { class: 'fb-tabs', role: 'tablist', 'aria-label': T('Feedback') }, tabs.map(([key, glyph, label, n, line]) =>
    h('button', { type: 'button', role: 'tab', class: `fb-tab${n ? ' has-new' : ''}`, 'aria-selected': String(on === key),
      onclick: () => { if (ideasView.section === key) return; ideasView.section = key; ideasView.filter = 'new'; ideasView.answering = null; renderSettings(); } },
    h('span', { class: 'fb-tab-top' }, icon(glyph), h('span', {}, label)),
    h('strong', { class: 'fb-tab-n' }, String(n)),
    h('span', { class: 'fb-tab-line' }, line)))));
  if (on === 'scout') { out.push(...scoutView.section(scout, (list) => { ideasView.scout = list; })); return out; } // scout
  const bug = on === 'bugs';
  const all = bug ? bugs : ideas;
  const counts = { new: 0, planned: 0, added: 0, notnow: 0, all: all.length };
  for (const i of all) counts[i.status] = (counts[i.status] || 0) + 1;
  const labels = IDEA_STATUS();
  const filters = [['new', bug ? T('Open') : T('New')], ['planned', labels.planned], ['added', bug ? T('Fixed') : labels.added], ['notnow', labels.notnow], ['all', T('All')]];
  if (!filters.some(([key]) => key === ideasView.filter)) ideasView.filter = 'new';
  out.push(h('div', { class: 'idea-filters', role: 'group', 'aria-label': bug ? T('Show bugs') : T('Show ideas') }, filters.map(([key, label]) =>
    h('button', { type: 'button', class: 'idea-filter', 'aria-pressed': String(ideasView.filter === key),
      onclick: () => { ideasView.filter = key; ideasView.answering = null; renderSettings(); } },
    label, h('span', { class: 'idea-n' }, String(counts[key] || 0))))));
  const shown = ideasView.filter === 'all' ? all : all.filter((i) => i.status === ideasView.filter);
  if (!shown.length) {
    const words = !all.length ? (bug ? T('No bugs reported. Reports from the player and “Something’s off” land here.')
      : T('No ideas yet. They show up here when someone uses the idea box in their Settings.'))
      : ideasView.filter === 'new' ? (bug ? T('No open bugs. Everything reported has been looked at.') : T('No new ideas. Everything sent has an answer.'))
        : T('Nothing here.');
    out.push(h('div', { class: 'idea-empty' }, h('span', { class: 'idea-empty-glyph', 'aria-hidden': 'true' }, icon(!all.length || ideasView.filter === 'new' ? 'check' : bug ? 'flag' : 'bulb')),
      h('p', {}, words)));
    return out;
  }
  out.push(ideaInboxList(shown));
  return out;
}
const isBugReport = (i) => i.kind === 'subs' || i.kind === 'fix' || i.kind === 'play';
// A failed Play's report: what was asked for and the reason Lilin gave.
function playReportCard(i) {
  const a = i.about || {};
  return h('div', { class: 'idea-subs' },
    h('strong', { class: 'idea-subs-issue' }, T('Couldn’t play')),
    a.title && h('span', { class: 'idea-subs-title' }, a.title),
    a.why && h('span', { class: 'idea-subs-meta' }, a.why));
}
const fmtClock = (sec) => { const t = Math.max(0, Math.round(sec)); const hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60, ss = t % 60;
  return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(ss).padStart(2, '0')}`; };
// A subtitle report's what-was-playing card: title, language, the moment and the timing state.
function subReportCard(i) {
  const a = i.about || {};
  const issue = Object.fromEntries(SUB_ISSUES())[i.issue] || T('Other');
  return h('div', { class: 'idea-subs' },
    h('strong', { class: 'idea-subs-issue' }, issue),
    a.title && h('span', { class: 'idea-subs-title' }, a.title),
    h('span', { class: 'idea-subs-meta' }, [a.langName || a.lang, a.at != null ? T('at {0}', fmtClock(a.at)) : null, a.sync].filter(Boolean).join(' · ')));
}
function ideaInboxList(shown) {
  const labels = IDEA_STATUS();
  const kinds = { ...Object.fromEntries(IDEA_KINDS()), subs: T('Subtitles'), play: T('Couldn’t play') };
  return h('ul', { class: 'idea-list idea-inbox' }, shown.map((i) => {
    const who = i.name || T('Someone');
    const answering = ideasView.answering === i.id;
    let answer = null;
    if (answering) {
      const field = h('textarea', { class: 'idea-text', rows: '2', maxlength: '500', placeholder: T('Answer {0}', who), 'aria-label': T('Answer {0}', who) });
      field.value = i.reply || '';
      const save = () => answerIdea(i, { reply: field.value });
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
        if (e.key === 'Escape') { ideasView.answering = null; renderSettings(); }
      });
      answer = h('div', { class: 'idea-form idea-answer' }, field,
        h('div', { class: 'idea-actions' },
          h('button', { type: 'button', class: 'idea-link', onclick: () => { ideasView.answering = null; renderSettings(); } }, T('Cancel')),
          h('button', { type: 'button', class: 'idea-send', onclick: save }, h('span', {}, T('Send')), icon('send'))));
      requestAnimationFrame(() => { field.focus(); field.setSelectionRange(field.value.length, field.value.length); });
    }
    return h('li', { class: `idea-item idea-is-${i.status}${isBugReport(i) ? ' idea-is-bug' : ''}` },
      h('div', { class: 'idea-from' },
        people.face({ name: who, avatar: i.avatar }, { size: 32 }),
        h('div', { class: 'idea-from-text' },
          h('strong', {}, who),
          h('span', {}, [i.kind !== 'feature' ? kinds[i.kind] || i.kind : null, fmtAgo(i.created)].filter(Boolean).join(' · '))),
        ideaStatusPill(i.status, isBugReport(i)),
        h('button', { type: 'button', class: 'idea-delete', 'aria-label': T('Delete'), title: T('Delete'), onclick: () => deleteIdea(i) }, icon('trash'))),
      i.kind === 'subs' && subReportCard(i),
      i.kind === 'play' && playReportCard(i),
      i.text && h('p', { class: 'idea-body' }, i.text),
      !answering && i.reply && ideaReply(i.reply),
      answer,
      !answering && h('div', { class: 'idea-owner' },
        h('div', { class: 'idea-marks', role: 'group', 'aria-label': T('Mark idea') },
          ['planned', 'added', 'notnow'].map((key) => h('button', { type: 'button', class: `idea-mark idea-mark-${key}`, 'aria-pressed': String(i.status === key),
            onclick: () => answerIdea(i, { status: i.status === key ? 'new' : key }) }, key === 'added' && isBugReport(i) ? T('Fixed') : labels[key]))),
        h('button', { type: 'button', class: 'idea-answer-open', onclick: () => { ideasView.answering = i.id; renderSettings(); } },
          i.reply ? T('Edit answer') : T('Answer'))));
  }));
}
async function answerIdea(idea, change) {
  try {
    const r = await api(`/api/ideas/${idea.id}`, jsonPost(change));
    ideasView.all = (ideasView.all || []).map((i) => (i.id === idea.id ? { ...r.idea, avatar: i.avatar } : i));
    ideasView.mine = ideasView.mine.map((i) => (i.id === idea.id ? r.idea : i));
    if ('reply' in change) { ideasView.answering = null; toast(r.idea.reply ? T('Answer sent') : T('Answer removed')); }
    return true;
  } catch (err) { toast(err.message); return false; }
  finally { renderSettings(); }
}
async function deleteIdea(idea) {
  if (!confirm(T('Delete this idea?'))) return;
  try {
    await api(`/api/ideas/${idea.id}/delete`, jsonPost({}));
    ideasView.all = (ideasView.all || []).filter((i) => i.id !== idea.id);
  } catch (err) { toast(err.message); }
  renderSettings();
}

function notificationSettings() {
  const support = pushDevice.pushSupport();
  const p = prefs();
  const out = [h('h3', { class: 'set-head' }, T('Notifications'))];
  if (!pushView.loaded) {
    if (support === 'ok') { loadPush().then(() => { if (settingsOpen()) renderSettingsWhenStill(); }); out.push(h('p', { class: 'muted' }, T('Loading…'))); return out; }
    pushView.loaded = true;
  }
  const on = Boolean(pushView.deviceId);
  const why = {
    insecure: T('Notifications need Lilin opened through its https address, not the local one.'),
    'ios-install': T('On iPhone and iPad, notifications work once Lilin is on your Home Screen: tap Share, then Add to Home Screen, and open Lilin from there.'),
    unsupported: T('This browser can’t show notifications from websites.'),
    denied: T('Notifications are blocked for Lilin in this browser. Allow them in the site settings (the icon next to the address), then reload.'),
  }[support];
  if (why) out.push(settingsRow(T('This device'), why, null));
  else {
    const sw = toggle(on, async (want, input) => {
      if (pushView.busy) { input.checked = on; return; }
      pushView.busy = true; input.disabled = true;
      try {
        if (want) {
          const sub = await pushDevice.subscribe(pushView.publicKey);
          const r = await api('/api/push/subscribe', jsonPost({ subscription: sub.toJSON(), label: pushDevice.deviceLabel(navigator.userAgent) }));
          pushView.deviceId = r.id; pushView.devices = r.devices;
        } else {
          const sub = await pushDevice.currentSubscription();
          const r = await api('/api/push/unsubscribe', jsonPost({ endpoint: sub?.endpoint || '', id: pushView.deviceId || '' }));
          await sub?.unsubscribe().catch(() => {});
          pushView.deviceId = null; pushView.devices = r.devices;
        }
      } catch (err) { toast(err.message); }
      pushView.busy = false;
      renderSettings();
    }, T('Notifications on this device'));
    out.push(settingsRow(T('This device'), on ? T('Lilin can tell you about these even when it’s closed.') : T('Get a notification when something’s ready, even with Lilin closed.'), sw));
  }
  if (pushView.devices.length) {
    out.push(settingsRow(T('Downloads ready'), T('When something you downloaded can be watched.'),
      toggle(p.pushDownload !== false, (v) => saveMe({ pushDownload: v }), T('Notify when downloads are ready'))));
    out.push(settingsRow(T('My list'), T('When something on your list is out in good quality and ready to watch.'),
      toggle(p.pushMyList !== false, (v) => saveMe({ pushMyList: v }), T('Notify about My list'))));
    out.push(settingsRow(T('New episodes'), T('When a new episode of a show you watch or have on your list arrives on Lilin.'),
      toggle(p.pushEpisode !== false, (v) => saveMe({ pushEpisode: v }), T('Notify about new episodes'))));
    if (state.status?.manga) out.push(settingsRow(T('New chapters'), T('When a comic you follow gets a new chapter.'), // reading: chapter alerts (reading.js)
      toggle(p.pushChapter !== false, (v) => saveMe({ pushChapter: v }), T('Notify about new chapters'))));
    if (!state.me?.restricted) out.push(settingsRow(T('Watch Together invites'), // friends: Restrict: nobody can invite them T('When someone asks you to join their room. Off: nobody can invite you this way.'),
      toggle(p.pushWatch !== false, (v) => saveMe({ pushWatch: v }), T('Notify about Watch Together invites'))));
    out.push(settingsRow(T('Lilin updates'), T('When Lilin gets something new.'),
      toggle(p.pushUpdate !== false, (v) => saveMe({ pushUpdate: v }), T('Notify about Lilin updates'))));
    if (!state.me?.isOwner) out.push(settingsRow(T('Answers to your ideas'), T('When the owner answers an idea or bug you sent.'),
      toggle(p.pushIdea !== false, (v) => saveMe({ pushIdea: v }), T('Notify about answers to your ideas'))));
    if (!state.me?.restricted) out.push(settingsRow(T('Friends'), T('When someone asks to be your friend, or says yes.'), // friends
      toggle(p.pushFriend !== false, (v) => saveMe({ pushFriend: v }), T('Notify about friend requests'))));
    if (!state.me?.restricted) out.push(settingsRow(T('Watching with a friend'), T('When a friend asks to watch a show with you, or is waiting for you to catch up.'), // together
      toggle(p.pushPact !== false, (v) => saveMe({ pushPact: v }), T('Notify about watching with a friend'))));
    if (!state.me?.restricted) out.push(settingsRow(T('Moments'), T('When a friend sends you a moment from a film or episode.'), // friends
      toggle(p.pushShare !== false, (v) => saveMe({ pushShare: v }), T('Notify about moments friends send'))));
    if (!state.me?.restricted) out.push(settingsRow(T('Profile comments'), T('When someone comments on your profile.'), // profile comments
      toggle(p.pushComment !== false, (v) => saveMe({ pushComment: v }), T('Notify about comments on your profile'))));
    if (state.me?.isOwner) out.push(settingsRow(T('New ideas'), T('When someone sends an idea through the idea box.'),
      toggle(p.pushIdea !== false, (v) => saveMe({ pushIdea: v }), T('Notify about new ideas'))));
    if (state.me?.isOwner) out.push(settingsRow(T('Agents'), T('When a script or AI agent on your home machines asks for your attention.'),
      toggle(p.pushAgent !== false, (v) => saveMe({ pushAgent: v }), T('Notify when an agent needs you'))));
    const test = h('button', { class: 'chip', type: 'button' }, T('Send a test'));
    test.addEventListener('click', async () => {
      test.disabled = true;
      try {
        const r = await api('/api/push/test', jsonPost({}));
        pushView.devices = r.devices;
        toast(r.sent ? T('Sent to {0}', plural(r.sent, 'device')) : T('No device accepted it. Turn notifications off and on again on that device.'));
      } catch (err) { toast(err.message); }
      setTimeout(() => { test.disabled = false; }, 10000);
    });
    out.push(h('ul', { class: 'rows push-devices', 'aria-label': T('Devices with notifications') }, pushView.devices.map((d) => {
      const remove = h('button', { class: 'chip', type: 'button', 'aria-label': T('Stop notifications on {0}', d.label) }, T('Remove'));
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try {
          if (d.id === pushView.deviceId) { const sub = await pushDevice.currentSubscription(); await sub?.unsubscribe().catch(() => {}); pushView.deviceId = null; }
          pushView.devices = (await api('/api/push/unsubscribe', jsonPost({ id: d.id }))).devices;
        } catch (err) { toast(err.message); }
        renderSettings();
      });
      return h('li', { class: 'row' },
        h('div', { class: 'row-text' },
          h('div', { class: 'row-title' }, d.label, d.id === pushView.deviceId && h('span', { class: 'tag' }, T('This device'))),
          h('div', { class: 'row-meta' }, h('span', {}, T('Added {0}', fmtAgo(d.createdAt))))),
        remove);
    })), h('div', { class: 'set-row push-test' }, test));
  }
  return out;
}

// Signed in through Cloudflare's email codes but no Lilin password yet: a full-screen step with no
// way past it (the API refuses everything else too) until they pick one. Then the page reloads.
function showPasswordGate() {
  if ($('#password-gate')) return;
  const email = state.me?.email || '';
  const user = h('input', { type: 'email', name: 'username', value: email, autocomplete: 'username', readonly: '', hidden: '' });
  const pass = h('input', { type: 'password', id: 'gate-password', minlength: '10', required: '', autocomplete: 'new-password', 'aria-describedby': 'gate-msg' });
  const again = h('input', { type: 'password', id: 'gate-again', minlength: '10', required: '', autocomplete: 'new-password' });
  const save = h('button', { type: 'submit', class: 'play-btn password-gate-save' }, T('Save password'));
  const msg = h('p', { class: 'password-gate-msg', id: 'gate-msg', role: 'alert' });
  // Typing a new password blind on a phone is how typos happen: one button shows both fields.
  const show = h('button', { type: 'button', class: 'password-gate-show', 'aria-pressed': 'false', 'aria-controls': 'gate-password gate-again' }, T('Show password'));
  show.addEventListener('click', () => {
    const on = show.getAttribute('aria-pressed') !== 'true';
    pass.type = again.type = on ? 'text' : 'password';
    show.setAttribute('aria-pressed', String(on));
    show.textContent = on ? T('Hide password') : T('Show password');
  });
  const form = h('form', { class: 'password-gate-card' },
    h('div', { class: 'password-gate-bulbs', 'aria-hidden': 'true' }),
    signalPanel(T('You'), 'Lilin', [h('span', { class: 'sigp-off' }, T('Out of phase')), h('span', { class: 'sigp-on' }, T('Phase locked'))]),
    h('h2', { id: 'gate-title' }, T('Pick a password for Lilin')),
    h('p', {}, T('Lilin now signs you in with your own password instead of codes sent by email. Pick one to carry on.')),
    email && h('p', { class: 'password-gate-email' }, email),
    user,
    h('div', { class: 'password-gate-field' }, h('label', { for: 'gate-password' }, T('New password (10+ characters)')), pass),
    h('div', { class: 'password-gate-field' }, h('label', { for: 'gate-again' }, T('Same password again')), again),
    h('p', { class: 'safe-note' }, T('Only you know this password. Lilin scrambles it before saving it, so nobody can see it, not even the people who run Lilin.')),
    show, msg, save);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (pass.value !== again.value) { msg.textContent = T('The two passwords aren’t the same.'); return; }
    save.disabled = true;
    msg.textContent = '';
    try {
      await api('/api/auth/first-password', jsonPost({ password: pass.value }));
      location.reload();
    } catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  const gate = h('div', { id: 'password-gate', class: 'password-gate', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'gate-title' },
    h('p', { class: 'password-gate-brand', 'aria-hidden': 'true' }, 'Lilin'), form);
  // Nothing behind it can be reached: no Escape, no clicks, no tabbing out.
  gate.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });
  document.body.append(gate);
  for (const el of document.body.children) if (el !== gate) el.inert = true;
  pass.focus();
}

// Still signing in with an email: a full-screen step until they pick a username (Lilin is dropping emails).
// Only if the switch itself fails for a reason that isn't theirs (Cloudflare down) does a way past appear.
function showUsernameGate() {
  if ($('#username-gate')) return;
  const clean = (v) => v.trim().replace(/^@+/, '').toLowerCase();
  const name = h('input', { type: 'text', id: 'ug-name', class: 'ug-input', value: state.me?.handle || '', minlength: '3', maxlength: '21', required: '',
    autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', 'aria-describedby': 'ug-rule ug-msg' });
  const label = h('span', {});
  const save = h('button', { type: 'submit', class: 'play-btn ug-go' }, label);
  const msg = h('p', { class: 'ug-msg', id: 'ug-msg', role: 'alert' });
  const later = h('button', { type: 'button', class: 'chip ug-later', hidden: '' }, T('Try again later'));
  const sync = () => { const v = clean(name.value); label.textContent = v ? T('Use @{0}', v) : T('Use this username'); };
  name.addEventListener('input', () => { sync(); msg.textContent = ''; });
  sync();
  const email = state.me?.email || '';
  const form = h('form', { class: 'ug-panel', novalidate: '' },
    h('p', { class: 'ug-kick' }, T('Sign-in change')),
    h('h2', { id: 'ug-title', class: 'ug-title' }, T('Pick your username')),
    h('p', { class: 'ug-lede' }, T('Lilin doesn’t need your email any more. Pick a username: from now on you sign in with it and the password you already have.')),
    h('ol', { class: 'ug-rows' },
      email && h('li', { class: 'ug-row' },
        h('span', { class: 'ug-label' }, T('Now')),
        h('span', { class: 'ug-email', title: email }, email)),
      h('li', { class: 'ug-row ug-row-next' },
        h('label', { class: 'ug-label', for: 'ug-name' }, T('Username')),
        h('span', { class: 'ug-field' }, h('span', { class: 'ug-at', 'aria-hidden': 'true' }, '@'), name))),
    h('p', { class: 'ug-rule', id: 'ug-rule' }, T('3–20 characters · letters, numbers, dots and underscores')),
    h('p', { class: 'ug-gone' }, (sharesSocial() ? T('When you switch, every record of your email is deleted from Lilin: your account, sign-ins, activity and logs. Your history, friends and settings stay.') : T('When you switch, every record of your email is deleted from Lilin: your account, sign-ins, activity and logs. Your history and settings stay.'))),
    msg, save, later);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    save.disabled = true;
    msg.textContent = '';
    try {
      const r = await api('/api/me/username', jsonPost({ username: name.value }));
      label.textContent = T('Done. You sign in with {0} now.', r.signIn);
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      msg.textContent = err.message;
      save.disabled = false;
      if (!(err.status >= 400 && err.status < 500)) later.hidden = false; // Lilin's fault, not theirs: let them in
    }
  });
  later.addEventListener('click', () => { try { sessionStorage.setItem('lilin-username-later', '1'); } catch { /* private mode */ } location.reload(); });
  const gate = h('div', { id: 'username-gate', class: 'ug', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ug-title' },
    h('div', { class: 'ug-mark', role: 'img', 'aria-label': 'Lilin' }), form);
  gate.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });
  document.body.append(gate);
  for (const el of document.body.children) if (el !== gate) el.inert = true;
  name.focus();
  name.setSelectionRange(name.value.length, name.value.length);
}

// Account → Password: change it here (signs every other device out, Cloudflare's sign-ins too).
function passwordRow() {
  const current = h('input', { type: 'password', class: 'invite-note', autocomplete: 'current-password', placeholder: T('Current password'), 'aria-label': T('Current password') });
  const next = h('input', { type: 'password', class: 'invite-note', autocomplete: 'new-password', minlength: '10', placeholder: T('New password (10+ characters)'), 'aria-label': T('New password') });
  const save = h('button', { class: 'chip', type: 'submit' }, T('Change password'));
  const msg = h('div', { class: 'set-hint', role: 'status' });
  const form = h('form', { class: 'set-card account-password' }, current, next, save, msg);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    save.disabled = true;
    try {
      const r = await api('/api/auth/password', jsonPost({ current: current.value, next: next.value }));
      current.value = next.value = '';
      if (r.reload) { toast(T('Password changed. Other devices were signed out.')); setTimeout(() => location.reload(), 1200); return; }
      msg.textContent = T('Password changed. Other devices were signed out.');
      signInsView.list = null; loadSignIns();
    } catch (err) { msg.textContent = err.message; } finally { save.disabled = false; }
  });
  return h('details', { class: 'set-details' },
    h('summary', {},
      h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, T('Change password')),
        h('span', { class: 'set-hint' }, T('Your other devices are signed out when you change it.'))),
      h('span', { class: 'set-details-chev', 'aria-hidden': 'true' })),
    form);
}
// Account → Switch to a username: sign in with @username from now on; Lilin deletes the email.
function usernameSwitchRow() {
  const name = h('input', { type: 'text', class: 'invite-note', value: state.me?.handle || '', minlength: '3', maxlength: '21', required: '',
    autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', 'aria-label': T('Username') });
  const save = h('button', { class: 'chip', type: 'submit' }, T('Switch to this username'));
  const msg = h('div', { class: 'set-hint', role: 'status' });
  const form = h('form', { class: 'set-card account-password' },
    h('p', { class: 'set-hint' }, (sharesSocial() ? T('From now on you sign in with this username and your password. Your email is deleted from Lilin for good; your history, friends and settings stay.') : T('From now on you sign in with this username and your password. Your email is deleted from Lilin for good; your history and settings stay.'))),
    h('div', { class: 'username-field' }, h('span', { 'aria-hidden': 'true' }, '@'), name),
    h('p', { class: 'set-hint' }, T('3 to 20 letters, numbers, dots or underscores.')), save, msg);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirm(T('Switch to @{0}? Your email can’t be used to sign in after this.', name.value.trim().replace(/^@+/, '')))) return;
    save.disabled = true;
    msg.textContent = '';
    try {
      const r = await api('/api/me/username', jsonPost({ username: name.value }));
      toast(T('Done. You sign in with {0} now.', r.signIn));
      setTimeout(() => location.reload(), 1500);
    } catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  return h('details', { class: 'set-details' },
    h('summary', {},
      h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, T('Switch to a username')),
        h('span', { class: 'set-hint' }, T('Sign in with your username instead of your email, and Lilin forgets the email.'))),
      h('span', { class: 'set-details-chev', 'aria-hidden': 'true' })),
    form);
}
function signOutRow() {
  const out = h('button', { class: 'chip', type: 'button' }, T('Sign out'));
  out.addEventListener('click', async () => {
    out.disabled = true;
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* signed out either way */ }
    // Through Cloudflare Access its own sign-in has to end too, or the next visit walks straight back in.
    location.assign(state.me?.via === 'proxy' ? '/cdn-cgi/access/logout' : '/signin');
  });
  return settingsRow(T('Sign out'), T('Signs this browser out of Lilin.'), out);
}

// House → Server rules (ebi 12-15 "very clunky"): three sections instead of one wall. Announcements first (the one
// thing here you act on), then what new people start with, then how Lilin keeps itself tidy (fixed rules, folded so
// the explanations don't fill the page). The clean-up rule itself is fixed, see src/cleanup.js.
function ownerSettings() {
  const r = state.rules || {};
  const out = [h('h3', { class: 'set-head' }, T('Server rules'))];
  out.push(h('h3', { class: 'set-head' }, T('Announcements')));
  out.push(notices.ownerCard()); // owner popups
  out.push(h('h3', { class: 'set-head' }, T('New people')));
  out.push(h('p', { class: 'set-hint rules-lede' }, T('What someone starts with the first time they sign in. You can change it for each person in People.')));
  out.push(settingsRow(T('Can download'), T('Otherwise they can only add what’s already on the server, until you allow them in People.'),
    toggle(r.membersCanDownload !== false, (on) => saveRules({ membersCanDownload: on }), T('New people can download'))));
  const theme = THEMES[r.defaultTheme] || THEMES.lilin;
  const swatch = h('span', { class: 'rules-swatch', 'aria-hidden': 'true', style: `--sw-bg:${theme.bg};--sw-raised:${theme.raised};--sw-text:${theme.text};--sw-accent:${theme.accent}` },
    h('i'), h('i'), h('i'));
  out.push(settingsRow(T('Colours'), T('Until they pick their own.'),
    h('span', { class: 'rules-theme' }, swatch,
      select(Object.entries(THEMES).map(([k, t]) => [k, t.name]), r.defaultTheme || 'lilin', (v) => saveRules({ defaultTheme: v }), T('Colours for new people')))));
  out.push(h('h3', { class: 'set-head' }, T('Housekeeping')));
  const fold = (cls, glyph, label, hint, ...body) => h('details', { class: `set-card set-details rules-fold ${cls}` },
    h('summary', {},
      h('span', { class: 'rules-glyph', 'aria-hidden': 'true' }, icon(glyph)),
      h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, label), h('span', { class: 'set-hint' }, hint)),
      h('span', { class: 'set-details-chev', 'aria-hidden': 'true' })),
    h('div', { class: 'rules-fold-body' }, ...body));
  out.push(fold('rules-cleanup', 'trash', T('Clean-up'), T('Unwatched downloads go after a month'),
    h('p', {}, T('Downloads older than a month that nobody has watched in 30 days are deleted. A show stays while anyone watches any of it.')),
    h('p', { class: 'set-hint' }, T('This rule is built in, so nothing needs setting here.'))));
  out.push(fold('set-signin', 'lock', T('Staying signed in'), T('How long a sign-in lasts before Lilin asks again.'),
    h('p', {}, T('With Lilin’s own sign-in, people stay signed in for SESSION_DAYS days (30 unless you change it in .env, then restart Lilin).')),
    h('p', {}, T('Behind Cloudflare Access, Access has its own session too, and the shorter one wins. To make that last a month:')),
    h('ol', {},
      h('li', {}, T('Cloudflare dashboard → Zero Trust → Access → Applications → Lilin → Edit.')),
      h('li', {}, T('Set Session Duration to 1 month and save.')),
      h('li', {}, T('If you’ve set a Global session timeout (Settings → Authentication), raise that too: it caps every app.'))),
    h('p', { class: 'set-hint' }, T('If someone’s sign-in runs out while Lilin is open, Lilin tells them and signs them back in with one tap.'))));
  return out;
}
// House → People: everyone who uses Lilin, their picture and what they may do; inviting someone new, and who may
// sign in (password links, removing access, people on the list who haven't signed in yet).
function peopleSettings() {
  const out = [h('h3', { class: 'set-head' }, T('People'))];
  const a = state.access;
  const waiting = (a?.invites || []).filter((i) => i.state === 'open').length;
  const asks = (a?.requests || []).length;
  out.push(settingsRow(T('Invite someone to Lilin'), waiting || asks ? null : T('Makes a one-time link for someone new.'),
    h('button', { type: 'button', class: 'chip', onclick: (e) => invite.open({ kind: 'lilin', onChange: (data) => { state.access = data; if (settingsOpen()) renderSettingsWhenStill(); } }, e.currentTarget) },
      icon('plus'), T('Invite someone'))));
  if (waiting || asks) out.push(peopleInvitesFold());
  if (state.peopleError) out.push(h('p', { class: 'muted' }, state.peopleError));
  else if (!state.people) out.push(h('p', { class: 'muted' }, T('Loading…')));
  else {
    if (state.people.length > 1) out.push(peopleFind());
    out.push(h('ul', { class: 'rows people people-grid' }, state.people.map((u) => h('li', { class: 'row person' + (peopleIsOpen('u' + u.id) ? ' is-open' : '') + presenceClass(u.lastSeen),
      'data-key': 'u' + u.id, 'data-find': peopleFindText(u.name, u.email, u.login, accessName(u.email, u.name)),
      hidden: !peopleFindHit(peopleFindText(u.name, u.email, u.login, accessName(u.email, u.name))) },
      peopleTileButtons(onAccessList(u.email) ? accessName(u.email, u.name) : u.name),
      h('button', { type: 'button', class: 'profile-face small', 'aria-label': T('{0} {1}’s picture', u.avatar ? T('Change') : T('Add'), u.name),
        title: u.avatar ? T('Change picture (right-click to remove)') : T('Add a picture'),
        onclick: (e) => editPicture({ person: u, opener: e.currentTarget }),
        oncontextmenu: (e) => { if (!u.avatar) return; e.preventDefault(); if (confirm(T('Remove {0}’s picture?', u.name))) removePicture({ person: u }); } },
        people.face(u, { size: 40 }), h('span', { class: 'profile-face-edit', 'aria-hidden': 'true' }, icon('camera'))),
      h('div', { class: 'row-text' },
        h('div', { class: 'row-title' }, onAccessList(u.email) ? accessName(u.email, u.name) : u.name, u.isOwner && h('span', { class: 'tag' }, T('Owner'))),
        h('div', { class: 'row-meta' },
          u.email && h('span', {}, u.login || u.email),
          h('span', {}, `${plural(u.items, 'video')}, ${fmtBytes(u.size)}`),
          u.lastSeen && h('span', { class: 'person-seen' }, lastSeenText(u.lastSeen)),
          onAccessList(u.email) && a.passwords && !a.passwords.includes(String(u.email).toLowerCase()) && h('span', {}, T('No password yet')))),
      h('div', { class: 'person-actions' },
        u.email && accessActions(u.email, u.name).length > 0 && h('div', { class: 'person-access' }, accessActions(u.email, u.name)),
        viewAsUi.personButton(u)), // view as: see Lilin the way they do, read-only
      h('div', { class: 'person-controls' },
        h('label', { class: 'person-toggle' }, personSwitchText(T('Can download'), T('Save films and episodes to their own devices.')),
          toggle(u.canDownload, async (on, input) => {
            if (u.isOwner) { input.checked = true; toast(T('The owner can always download')); return; }
            await personUpdate(u, { canDownload: on });
          }, T('{0} can download', u.name))),
        state.access?.configured !== false && h('label', { class: 'person-toggle' }, personSwitchText(T('Can invite people'), T('Send their own invites to Lilin.')),
          toggle(u.canInvite, async (on, input) => {
            if (u.isOwner) { input.checked = true; toast(T('The owner can always invite people')); return; }
            await personUpdate(u, { canInvite: on });
          }, T('{0} can invite people', u.name))),
        // friends: Restrict = no social features apart from Watch Together; sharing by links only
        !u.isOwner && h('label', { class: 'person-toggle' }, personSwitchText(T('Restrict'), T('No friends, reviews or invites. Links and Watch Together still work.')),
          toggle(u.restricted, (on) => personUpdate(u, { restricted: on }), T('Restrict {0}', u.name))),
        h('label', { class: 'person-toggle' }, personSwitchText(T('Can see activity'), T('See what everyone on Lilin is watching.')),
          toggle(u.canSeeActivity, async (on, input) => {
            if (u.isOwner) { input.checked = true; toast(T('The owner can always see activity')); return; }
            await personUpdate(u, { canSeeActivity: on });
          }, T('{0} can see activity', u.name))),
        h('label', { class: 'person-toggle person-library' }, personSwitchText(T('Library'), T('Their own films, or a shared library.')), libraryShareSelect(u)))))));
    // On the access list, but no account yet: they haven't signed in.
    const known = new Set(state.people.map((u) => String(u.email || '').toLowerCase()));
    const pending = (a?.members || []).filter((m) => !known.has(String(m).toLowerCase()));
    if (pending.length) {
      out.push(h('h3', { class: 'set-head people-pending-head' }, T('Hasn’t signed in yet')));
      out.push(h('ul', { class: 'rows people people-grid' }, pending.map((email) => {
        const name = a.names?.[email] || personName(email);
        const find = peopleFindText(name, email, a.logins?.[email], accessName(email, name));
        const key = 'e' + String(email).toLowerCase();
        return h('li', { class: 'row person is-new' + (peopleIsOpen(key) ? ' is-open' : ''), 'data-key': key, 'data-find': find, hidden: !peopleFindHit(find) },
          peopleTileButtons(accessName(email, name)), people.face({ name }, { size: 40 }),
          h('div', { class: 'row-text' }, h('div', { class: 'row-title' }, accessName(email, name)), h('div', { class: 'row-meta' }, h('span', {}, a.logins?.[email] || email))),
          h('div', { class: 'person-actions' }, h('div', { class: 'person-access' }, accessActions(email, name))));
      })));
    }
  }
  if (a?.error) out.push(h('p', { class: 'muted' }, T('Couldn’t read the access list: {0}', a.error)));
  queueMicrotask(peopleFindApply); // the "Hasn't signed in yet" head and "Nobody matches." follow the kept search
  return out;
}
// House → People's readout, in Pulse's language (ebi 12-15 "feel like the pulse tab"): a lamp, who's here right now in
// one big line, and cells for everyone, today, this week and invites waiting (that one opens the invites fold).
const PRESENCE_NOW = 3 * 60000;
function presenceClass(ms) {
  const ago = Date.now() - (ms || 0);
  return !ms ? ' is-never' : ago < PRESENCE_NOW ? ' is-here' : ago < 86400000 ? ' is-today' : ago < 7 * 86400000 ? ' is-week' : ' is-away';
}
function peopleReadout() {
  const list = state.people;
  if (!list) return null;
  const now = Date.now();
  const within = (ms) => list.filter((u) => u.lastSeen && now - u.lastSeen < ms).length;
  const here = within(PRESENCE_NOW), today = within(86400000), week = within(7 * 86400000);
  const a = state.access;
  const waiting = (a?.invites || []).filter((i) => i.state === 'open').length + (a?.requests || []).length;
  const pending = (a?.members || []).filter((m) => !list.some((u) => String(u.email || '').toLowerCase() === String(m).toLowerCase())).length;
  const cell = (n, label, hot, run) => h(run ? 'button' : 'div', { class: `hx-cell${hot ? ' is-hot' : ''}`, type: run ? 'button' : null, onclick: run || null },
    h('b', {}, String(n)), h('small', {}, label));
  const openInvites = () => {
    state.peopleInvitesOpen = true;
    const fold = $('.people-invites');
    if (fold) { fold.open = true; fold.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  };
  return h('div', { class: `hx-read people-read${here ? '' : ' is-wait'}` },
    h('div', { class: 'hx-state' },
      h('span', { class: 'hx-kick' }, h('i', { class: 'hx-lamp', 'aria-hidden': 'true' }), T('People')),
      h('strong', { class: 'hx-word' }, here ? (here === 1 ? T('1 person here right now') : T('{0} people here right now', here)) : T('Nobody’s on right now')),
      h('span', { class: 'hx-sub' }, [T('{0} today', today), T('{0} this week', week), pending && T('{0} not signed in yet', pending)].filter(Boolean).join(' · '))),
    h('div', { class: 'hx-cells' },
      cell(list.length, T('On Lilin')),
      cell(today, T('Today')),
      cell(week, T('This week')),
      cell(waiting, T('Invites'), waiting > 0, waiting ? openInvites : null)));
}
// House → People: the invites still waiting (and members asking to invite someone) fold out under the Invite row, so
// "3 waiting" can be looked at, copied or cancelled in place instead of in You → Invite (ebi, 12-15). The body is the
// same invite panel as the sheet (invite.js), mounted the first time it opens; the open state survives redraws.
function peopleInvitesFold() {
  const label = h('span', { class: 'set-label' });
  const hint = h('span', { class: 'set-hint' });
  const count = (data) => {
    const waiting = (data?.invites || []).filter((i) => !i.state || i.state === 'open').length;
    const asks = (data?.requests || []).length;
    label.textContent = T('Invites waiting');
    hint.textContent = [waiting && T('{0} waiting', waiting), asks && T('{0} asking to invite someone', asks)].filter(Boolean).join(' · ') || T('None right now');
  };
  count(state.access);
  const body = h('div', { class: 'people-invites-body' });
  const mount = () => invite.mount(body, { kind: 'lilin', title: false, onChange: (data) => { state.access = data; count(data); } });
  const fold = h('details', { class: 'set-details people-invites', open: Boolean(state.peopleInvitesOpen),
    ontoggle: () => { state.peopleInvitesOpen = fold.open; if (fold.open && !body.childNodes.length) mount(); } },
    h('summary', {}, h('span', { class: 'set-text' }, label, hint), h('span', { class: 'set-details-chev', 'aria-hidden': 'true' })), body);
  if (state.peopleInvitesOpen) mount();
  return fold;
}
// House → People as a grid (ebi, 12-15: the long list of switches was a pain to scroll): each person is a small tile
// (face, name, last seen); tapping one opens it full width in place with every switch, one person at a time. The
// open person survives redraws (state.peopleOpen), so flipping a switch doesn't fold the card shut.
const peopleIsOpen = (key) => state.peopleOpen === key;
function peopleTileButtons(name) {
  const open = h('button', { type: 'button', class: 'person-open', 'aria-label': T('Open {0}', name), 'aria-expanded': 'false',
    onclick: (e) => peopleOpenTile(e.currentTarget.closest('li.person')) });
  const close = h('button', { type: 'button', class: 'icon-btn person-close', 'aria-label': T('Close'), title: T('Close'),
    onclick: (e) => peopleOpenTile(null, e.currentTarget.closest('li.person')) }, icon('close'));
  return [open, close];
}
function peopleOpenTile(li, closing = null) {
  for (const el of document.querySelectorAll('ul.people-grid > li.person.is-open')) {
    el.classList.remove('is-open');
    el.querySelector('.person-open')?.setAttribute('aria-expanded', 'false');
  }
  state.peopleOpen = li?.dataset.key || null;
  if (closing) { closing.querySelector('.person-open')?.focus({ preventScroll: true }); return; }
  if (!li) return;
  li.classList.add('is-open');
  li.querySelector('.person-open')?.setAttribute('aria-expanded', 'true');
  li.querySelector('.person-close')?.focus({ preventScroll: true });
  li.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
// House → People search: filters the rows in place as you type (no redraw, so the field keeps focus); the text
// survives redraws in state.peopleQuery.
const peopleFindText = (...parts) => parts.filter((p) => typeof p === 'string' && p).join(' ').toLowerCase();
const peopleFindHit = (text) => { const q = String(state.peopleQuery || '').trim().toLowerCase(); return !q || q.split(/\s+/).every((w) => text.includes(w)); };
function peopleFind() {
  const input = h('input', { type: 'search', class: 'people-find-input', placeholder: T('Find someone by name'), 'aria-label': T('Find someone by name'),
    value: state.peopleQuery || '', autocomplete: 'off', enterkeyhint: 'search', spellcheck: 'false',
    oninput: () => { state.peopleQuery = input.value; peopleFindApply(); },
    onkeydown: (e) => { if (e.key === 'Escape' && input.value) { e.preventDefault(); e.stopPropagation(); clear(); } } });
  const clear = () => { input.value = ''; state.peopleQuery = ''; peopleFindApply(); input.focus(); };
  return h('div', { class: 'people-find' },
    h('label', { class: 'people-find-field' }, icon('search'), input,
      h('span', { class: 'people-find-count', 'aria-live': 'polite' }),
      h('button', { type: 'button', class: 'people-find-clear', 'aria-label': T('Clear search'), title: T('Clear search'), hidden: true,
        onclick: (e) => { e.preventDefault(); clear(); } }, icon('close'))),
    h('p', { class: 'muted people-find-none', hidden: true }, T('Nobody matches.')));
}
// A switch cell's words in House › People: the setting, and one quiet line on what it does.
const personSwitchText = (label, hint) => h('span', { class: 'person-toggle-text' },
  h('span', { class: 'person-toggle-label' }, label), h('span', { class: 'person-toggle-hint' }, hint));
function peopleFindApply() {
  let shown = 0, total = 0;
  for (const li of document.querySelectorAll('ul.rows.people > li.person[data-find]')) {
    li.hidden = !peopleFindHit(li.dataset.find);
    total++;
    if (!li.hidden) shown++;
  }
  const typed = Boolean(String(state.peopleQuery || '').trim());
  const count = document.querySelector('.people-find-count');
  if (count) count.textContent = typed ? T('{0} of {1}', shown, total) : T('{0} people', total);
  const clearBtn = document.querySelector('.people-find-clear');
  if (clearBtn) clearBtn.hidden = !String(state.peopleQuery || '');
  for (const head of document.querySelectorAll('.people-pending-head')) {
    const list = head.nextElementSibling;
    head.hidden = Boolean(list) && ![...list.children].some((li) => !li.hidden);
  }
  const none = document.querySelector('.people-find-none');
  if (none) none.hidden = shown > 0 || !String(state.peopleQuery || '').trim();
}
const onAccessList =(email) => Boolean(email && (state.access?.members || []).some((m) => String(m).toLowerCase() === String(email).toLowerCase()));
// Own library, or one shared with someone else (joining them joins everyone they already share with).
function libraryShareSelect(u) {
  const mates = u.sharedWith || [];
  const options = [['', T('Own library')]];
  if (mates.length) options.push([String(mates[0].id), T('Shared with {0}', nameList(mates.map((m) => m.name)))]);
  for (const p of state.people) {
    if (p.id === u.id || mates.some((m) => m.id === p.id)) continue;
    const theirs = (p.sharedWith || []).filter((m) => m.id !== u.id).map((m) => m.name);
    options.push([String(p.id), theirs.length ? T('Join {0} (with {1})', p.name, nameList(theirs)) : T('Share with {0}', p.name)]);
  }
  return select(options, mates.length ? String(mates[0].id) : '', (v) => personUpdate(u, { libraryWith: v ? Number(v) : null }), T('{0}’s library', u.name));
}
async function personUpdate(u, patch) {
  try {
    await api(`/api/admin/users/${u.id}`, jsonPost(patch));
  } catch (err) { toast(err.message); }
  await loadPeople();
  if (u.id === state.me.id) { state.me = (await api('/api/me')).me; await loadLibrary(); }
  if (settingsOpen()) renderSettings();
}

// ---------- activity (server owner, plus people the owner lets see it) ----------
// Who has been using Lilin and what they did, from the server's activity log.
const ACTIVITY_TEXT = {
  // The log keeps these lines whole, in English.
  watch: (d) => {
    const room = String(d).match(/^started a room for (.*)$/);
    if (room) return T('started a room for {0}', room[1]);
    const party = String(d).match(/^planned a watch party for (.*)$/);
    if (party) return T('planned a watch party for {0}', party[1]);
    const invited = String(d).match(/^invited (.*) to (.*)$/);
    return invited ? T('invited {0} to {1}', invited[1], invited[2]) : d;
  },
  download: (d) => T('started downloading {0}', d),
  delete: (d) => T('deleted {0}', d),
  travel: (d) => T('saved {0}', d),
  offline: (d) => T('downloaded {0} to watch offline', d), // the file reached their device (phone copy or full quality)
  pause: (d) => T('paused the download of {0}', d),
  resume: (d) => T('resumed the download of {0}', d),
  play: (d) => T('started watching {0}', d),
  cast: (d) => { const [what, tv] = d.split(' → '); return tv ? T('put {0} on {1}', what, tv) : T('put {0} on a TV', d); },
  stop: (d) => T('stopped {0}', d),
  // exit / finished / search carry small facts in meta (src/activity.js cleanMeta), shown as tags by activityTags
  // lag (from House → Pulse, src/pulse.js watchesFor): the sitting this exit ended was rough, so it says it lagged
  // instead of looking like any other close; a long watch with a bad patch keeps "stopped watching" plus a tag.
  exit: (d, meta, lag) => (leftForLag(lag) ? LAG_TEXT[lag.kind](d)
    : meta?.loaded === false
      ? (meta.why === 'ready' ? T('closed {0} before pressing play', d) : T('closed {0} before it loaded', d))
      : T('stopped watching {0}', d)),
  finished: (d) => T('finished {0}', d),
  read: (d) => T('started reading {0}', d), // read: the Read tab (first page of a chapter)
  // the comic or book went quiet (src/activity.js putDown); with its "started reading" in the same card it's one sitting
  readstop: (d) => T('was reading {0}', d), // one reading sitting, start → end (see activitySessions)
  rewind: (d) => T('went back to {0} after dozing off', d), // doze: Go back (meta: where to, how many episodes it un-watched)
  list: (d, meta) => (meta?.list ? T('added {0} to the list {1}', d, meta.list) : T('added {0} to My list', d)),
  search: (d, meta) => (meta?.mode === 'magic' ? T('described {0} to MAGIc search', d)
    : meta?.mode === 'lines' ? T('searched for the line {0}', d)
    : meta?.mode === 'books' ? T('searched Books for {0}', d) // the Books tab's search (catalogue)
    : meta?.mode === 'comics' ? T('searched Comics for {0}', d) : T('searched for {0}', d)),
  subtitles: (d) => T('got {0}', d),
  share: (d) => T('shared the clip {0}', d),
  trim: (d) => T('trimmed the clip {0}', d),
  invite: (d) => {
    let m;
    if ((m = /^asked to invite (.+)$/.exec(d))) return bold(T('asked the owners if they can invite {0}', m[1]), m[1]);
    if ((m = /^said yes to (.+?) inviting (.+)$/.exec(d))) return bold(T('let {0} invite {1}', m[1], m[2]), m[1], m[2]);
    if ((m = /^said no to (.+?) inviting (.+)$/.exec(d))) return bold(T('turned down {0}’s request to invite {1}', m[1], m[2]), m[1], m[2]);
    if ((m = /^New password for (.+)$/.exec(d))) return bold(T('made a password reset link for {0}', m[1]), m[1]);
    if ((m = /^Password for (.+)$/.exec(d))) return bold(T('made a password link for {0}', m[1]), m[1]);
    return d === 'a new invite' ? T('made an invite link') : T('made an invite link for {0}', d);
  },
  joined: (d) => (d === 'with an invite' ? T('joined Lilin with an invite') : T('joined Lilin with the invite for {0}', d)),
  // Sign-ins are logged as whole sentences (server.js, invites.js); unknown ones show as they are.
  signin: (d) => {
    const line = SIGN_IN_TEXT[d];
    return line ? T(line) : d;
  },
  idea: (d) => {
    const m = /^comment report (@.+)$/.exec(d);
    return m ? bold(T('reported a comment by {0}', m[1]), m[1]) : T('sent feedback: {0}', d);
  },
  upgrade: (d) => T('started downloading a better copy of {0}', d),
  'notes-import': (d) => { const m = /^imported (\d+) notes$/.exec(d); return m ? T('imported {0} notes', m[1]) : d; },
  revoke: (d) => T('removed {0}’s access', d),
  unshare: (d) => T('stopped sharing {0}', d),
  wake: (d) => T('woke {0}', d),
  restart: (d) => T('restarted {0}', d),
  add: (d) => T('added {0} to their library', d),
  remove: (d) => T('removed {0} from their library', d),
  extend: (d) => T('kept {0} longer', d), // old log lines, from before Keep longer was removed
  expire: (d) => T('auto-deleted {0}', d),
  cleanup: (d) => T('cleaned up {0} (nobody watched it in 30 days)', d),
  upgrade: (d) => T('upgraded the quality of {0}', d),
  blocked: (d) => T('tried to download {0}, which was blocked', d),
  slow: (d, meta) => (meta?.title ? bold(T('got a faster download of {0}, the first one was too slow', meta.title), meta.title)
    : / \(no seeders\)$/.test(d) ? T('gave up on the download {0}, nobody was sharing it', d.replace(/ \(no seeders\)$/, ''))
      : T('swapped out {0}, which downloaded too slowly to watch while downloading', d)),
  settings: (d) => T('changed the server rules ({0})', d),
  permission: (d) => T('changed a permission: {0}', d),
  moment: (d) => T('made a moment of {0}', d), // friends
  // view as (src/view-as.js): an owner looked at Lilin as someone, read-only
  viewas: (d) => {
    let m;
    if ((m = /^viewed as (.+)$/.exec(d))) return bold(T('viewed Lilin as {0}, read-only', m[1]), m[1]); // folded start+stop (sessionLines)
    if ((m = /^started viewing as (.+)$/.exec(d))) return bold(T('started viewing Lilin as {0}, read-only', m[1]), m[1]);
    if ((m = /^viewing as (.+) ended by itself after (\d+) min$/.exec(d))) return bold(T('stopped viewing as {0} (it ended by itself after {1} min)', m[1], m[2]), m[1]);
    if ((m = /^(?:stopped viewing as (.+)|viewing as (.+) ended \(.*\))$/.exec(d))) return bold(T('stopped viewing as {0}', m[1] || m[2]), m[1] || m[2]);
    return d;
  },
};
const SIGN_IN_TEXT = {
  'Signed in to Lilin': 'signed in',
  'Signed in to Lilin by scanning a code': 'signed in by scanning a QR code',
  'Signed in a computer by scanning a code': 'signed in on a computer by scanning its QR code',
  'Signed in a TV': 'signed in on a TV',
  'Set a Lilin password': 'set a Lilin password',
  'Reset their Lilin password': 'reset their Lilin password',
  'Changed their Lilin password': 'changed their Lilin password',
  'Signed out their other devices': 'signed out their other devices',
  'Switched to a username': 'switched to signing in with a username',
};
// An activity sentence with some words picked out in bold (names, titles); activityLine() draws it.
const bold = (text, ...words) => ({ text, bold: words });
// Activity → one person: View as next to Profile. House → People knows which owners allowed it; until that list has
// loaded only non-owners get the button (the server checks again either way).
function activityViewAs(picked) {
  if (!state.me?.isOwner || viewAsUi.viewing()) return null;
  const u = (state.people || []).find((x) => x.id === picked.id) || { id: picked.id, name: personName(picked), isOwner: Boolean(picked.isOwner) };
  if (!canViewAs(state.me, u)) return null;
  return h('button', { type: 'button', class: 'chip act-profile-btn act-viewas-btn', title: T('See Lilin the way {0} sees it. Read-only, for 30 minutes.', personName(picked)),
    onclick: (ev) => viewAsUi.start(u, ev.currentTarget) }, icon('eye'), h('span', {}, T('View as')));
}
const personName = (person) => typeof person === 'string' ? person.split('@')[0]
  : person.name || String(person.user || T('Viewer')).split('@')[0];
const clock = (ms) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return T('Today');
  if (d.toDateString() === yesterday.toDateString()) return T('Yesterday');
  return d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
}
function lastSeenText(ms) {
  const min = (Date.now() - ms) / 60000;
  if (min < 3) return T('Active now');
  if (min < 60) return T('Seen {0} min ago', Math.round(min));
  if (min < 24 * 60) return T('Seen {0} h ago', Math.round(min / 60));
  return T('Seen {0}', fmtAgo(ms));
}

// The server keeps a year of activity; the page asks for a page at a time. One person, or a filter, is asked for
// separately (state.activityView), so what they did a week ago shows even when the newest page has moved on.
const ACTIVITY_PAGE = 300;
const activityKey = () => {
  const person = state.activityPerson || '', q = (pageFilters.activity || '').trim();
  return person || q ? `${person}\n${q}` : '';
};
function activityUrl(limit, key = activityKey()) {
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const [user, q] = key.split('\n');
  return `/api/activity?${new URLSearchParams({ limit: String(limit), since: String(midnight.getTime()), ...(user ? { user } : {}), ...(q ? { q } : {}) })}`;
}
async function loadActivity() {
  const key = activityKey();
  const view = key && state.activityView?.key === key ? state.activityView : null;
  const [main, picked] = await Promise.allSettled([api(activityUrl(state.activityLimit || ACTIVITY_PAGE, '')),
    key ? api(activityUrl(view?.limit || ACTIVITY_PAGE, key)) : null]);
  if (main.status === 'fulfilled') {
    state.activity = main.value; state.activityError = null;
    state.activityClock = Number.isFinite(main.value.serverNow) ? main.value.serverNow - Date.now() : 0; // "Watching now" ticks on the server's clock
  } else state.activityError = main.reason.message;
  if (key && picked.status === 'fulfilled' && activityKey() === key) state.activityView = { key, limit: view?.limit || ACTIVITY_PAGE, ...picked.value };
}
let activityAsking = null;
async function askActivityView(key, limit) {
  if (activityAsking === `${key}|${limit}`) return;
  activityAsking = `${key}|${limit}`;
  try {
    const r = await api(activityUrl(limit, key));
    if (activityKey() === key) { state.activityView = { key, limit, ...r }; if (state.view === 'activity') renderActivity(); }
  } catch (err) { toast(err.message); } finally { if (activityAsking === `${key}|${limit}`) activityAsking = null; }
}
async function showEarlierActivity(btn) {
  btn.disabled = true;
  const key = activityKey();
  if (key) { await askActivityView(key, (state.activityView?.limit || ACTIVITY_PAGE) + ACTIVITY_PAGE); return; }
  state.activityLimit = (state.activityLimit || ACTIVITY_PAGE) + ACTIVITY_PAGE;
  await loadActivity();
  if (state.view === 'activity') renderActivity();
}

// ---------- access: who may sign in (Zero Trust email list) + invite links ----------
// Owners manage who may sign in from House → People. Invite links are the Invite sheet's Lilin part (invite.js):
// People → Invite someone to Lilin, and You → Invite someone to Lilin (owners, and members the owner lets invite).
function invitePage() {
  const box = h('div', { class: 'set-card' });
  invite.mount(box, { kind: 'lilin', title: false });
  return [box];
}
// For someone already on the list who has no Lilin password yet (they used Cloudflare's email codes), or,
// with `reset`, someone who forgot theirs: the link lets them pick a new one.
async function makePasswordLink(email, btn, reset = false) {
  btn.disabled = true;
  try {
    const inv = await api('/api/access/password-link', jsonPost({ email, reset }));
    await copyWithToast(inv.url, reset ? T('Reset link copied: send it to them') : T('Password link copied: send it to them'));
  } catch (err) { toast(err.message); }
  await loadPeople();
  if (settingsOpen()) renderSettings();
}
// copyText() (above) has the iOS fallback; this adds the toast, or shows the link if copying failed
async function copyWithToast(text, msg) {
  if (await copyText(text)) toast(msg); else prompt(T('Copy this link'), text);
}
async function accessAction(path, body, msg) {
  try {
    await api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    toast(msg);
  } catch (err) { toast(err.message); }
  await loadPeople();
  if (settingsOpen()) renderSettings();
}

function accessName(email, name) {
  return inlineName({
    getName: () => name, label: T('Person'), maxLength: 40,
    errorId: `person-rename-error-${encodeURIComponent(email)}`, className: 'person-name',
    successMessage: T('Name saved'),
    save: async (next, previousName) => {
      const { user } = await api('/api/access/rename', jsonPost({ email, name: next, previousName }));
      name = user.name;
      if (state.access) { state.access.names ||= {}; state.access.names[email] = name; }
      if (state.me?.id === user.id) state.me = user;
      const person = state.people?.find((u) => u.id === user.id); if (person) person.name = name;
      for (const entry of [...(state.activity?.people || []), ...(state.activity?.events || [])]) {
        if (entry.user === email) entry.name = name;
        if (entry.detail === email && entry.subjectName) entry.subjectName = name;
      }
    },
  });
}

// House → People, sign-in: what can be done about someone on the access list. A password link for someone who has
// none yet, a reset link for someone who forgot theirs; Remove access (tap twice) for anyone but an owner.
function accessActions(email, name) {
  const a = state.access || {};
  const key = String(email).toLowerCase();
  const member = (a.members || []).some((m) => String(m).toLowerCase() === key);
  if (!member) return [];
  const owner = (a.owners || []).some((m) => String(m).toLowerCase() === key);
  const noPassword = a.passwords && !a.passwords.includes(key);
  return [
    noPassword && h('button', { type: 'button', class: 'chip', onclick: (e) => makePasswordLink(email, e.currentTarget) }, T('Password link')),
    a.passwords && !noPassword && h('button', { type: 'button', class: 'chip', title: T('A one-time link (48 hours) that lets them pick a new password'),
      onclick: (e) => makePasswordLink(email, e.currentTarget, true) }, T('Reset password')),
    !owner && h('button', { type: 'button', class: 'chip person-remove', onclick: (e) => {
      const b = e.currentTarget;
      if (b.dataset.sure) { accessAction('/api/access/remove', { email }, T('{0} can’t sign in any more', name)); return; }
      b.dataset.sure = '1'; b.textContent = T('Sure?');
      setTimeout(() => { b.textContent = T('Remove access'); delete b.dataset.sure; }, 4000);
    } }, T('Remove access')),
  ].filter(Boolean);
}

// Activity sections and days fold open/closed; the folded ones are remembered per browser.
const ACTIVITY_FOLD_KEY = 'lilin:activityFolded';
let activityFolded = null;
function activityFoldSet() {
  if (!activityFolded) {
    try { activityFolded = new Set(JSON.parse(localStorage.getItem(ACTIVITY_FOLD_KEY)) || []); } catch { activityFolded = new Set(); }
  }
  return activityFolded;
}

function foldGroup(key, tag, cls, title, count, kids, forceOpen = false, foldedByDefault = false) {
  const folded = !forceOpen && activityFoldSet().has(key) !== foldedByDefault;
  const content = h('div', { class: 'fold-body', hidden: folded }, kids);
  const btn = h('button', {
    type: 'button',
    class: 'fold-btn',
    'aria-expanded': String(!folded),
    title: folded ? T('Show') : T('Hide'),
    onclick: () => {
      const open = content.hidden;
      content.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      btn.title = open ? T('Hide') : T('Show');
      const set = activityFoldSet();
      set.delete(key);
      if (!open !== foldedByDefault) set.add(key);
      while (set.size > 60) set.delete(set.values().next().value);
      try { localStorage.setItem(ACTIVITY_FOLD_KEY, JSON.stringify([...set])); } catch { /* blocked */ }
    },
  }, h('span', { class: 'fold-chev', 'aria-hidden': 'true' }), h('span', {}, title), count != null && h('span', { class: 'fold-count' }, String(count)));
  return [h(tag, { class: `${cls} fold-head` }, btn), content];
}

// What each logged action is about: a filter group and an icon. Unknown actions land in Other.
const ACTIVITY_KIND = {
  play: ['watch', 'play'], cast: ['watch', 'tv'], stop: ['watch', 'pause'], watch: ['watch', 'party'], subtitles: ['watch', 'info'],
  exit: ['watch', 'pause'], finished: ['watch', 'check'], rewind: ['watch', 'undo'], search: ['search', 'search'], // rewind: doze, Go back
  download: ['download', 'download'], pause: ['download', 'pause'], resume: ['download', 'download'], upgrade: ['download', 'upgrade'],
  blocked: ['download', 'close'], slow: ['download', 'convert'], travel: ['download', 'phone'], offline: ['download', 'phone'],
  add: ['library', 'plus'], list: ['library', 'bookmark'], remove: ['library', 'trash'], delete: ['library', 'trash'], extend: ['library', 'clock'], expire: ['library', 'clock'], cleanup: ['library', 'trash'],
  invite: ['people', 'send'], joined: ['people', 'friends'], revoke: ['people', 'close'], signin: ['people', 'lock'], permission: ['people', 'rules'],
  viewas: ['people', 'eye'], // view as
  read: ['read', 'book'], readstop: ['read', 'pause'], // read: Comics and Books
};
const ACTIVITY_FILTERS = [['all', 'All'], ['watch', 'Watching'], ['read', 'Reading'], ['search', 'Searches'], ['download', 'Downloads'], ['library', 'Library'], ['people', 'People'], ['other', 'Other']];
const kindOf = (action) => ACTIVITY_KIND[action] || ['other', action === 'settings' ? 'rules' : action === 'wake' || action === 'restart' ? 'server' : action === 'share' || action === 'trim' ? 'share' : 'me'];
// Which filter an entry falls under: a book added or finished ("Title (book)") is reading too.
const activityGroup = (e) => (/\(book\)$/.test(e.detail || '') && ['add', 'finished', 'remove', 'delete'].includes(e.action) ? 'read' : kindOf(e.action)[0]);
const SESSION_GAP = 60 * 60000; // events further apart than this start a new card
const SITTING_MAX = 5 * 3600000; // how far back a card reaches for the start of a film or read it has the end of
const TRIES_MS = 10 * 60000;     // tries to open a video that never loaded, this close together, are one line
const EXIT_TWIN_MS = 2 * 60000; // the same video closed twice this close together reads as one leaving
const SYSTEM_USER = 'Lilin';    // clean-ups and other things the server does by itself

// "House S04 E08" (or a download's "House season 4, episode 8") → { show: 'House', season: 4, ep: 8 }
function episodeOf(title) {
  const m = /^(.*) S(\d+) E(\d+)$/.exec(title) || /^(.*) season (\d+), episode (\d+)$/.exec(title);
  return m ? { show: m[1], season: Number(m[2]), ep: Number(m[3]) } : null;
}
// [8, 9, 10, 12] → "E08–E10, E12"
// "Initial D S03" or, when TMDB names the season, "Initial D · Fourth Stage" (the server sends the names with the feed).
function activitySeason(show, season) {
  const named = state.activity?.seasonNames?.[show]?.[season];
  return named ? `${show} · ${named}` : `${show} S${pad2(season)}`;
}
// A "Show S03 E08" title (Watching now) with the season's name when it has one.
function activityTitle(title) {
  const ep = episodeOf(String(title || ''));
  return ep ? `${activitySeason(ep.show, ep.season)} E${pad2(ep.ep)}` : title;
}
function episodeRanges(eps) {
  const list = [...new Set(eps)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? `E${pad2(list[i])}–E${pad2(list[j])}` : `E${pad2(list[i])}`);
    i = j;
  }
  return out.join(', ');
}

// A view-as log line → { name, start, expired } (src/view-as.js writes these), or null.
function viewAsStep(d) {
  let m;
  if ((m = /^started viewing as (.+)$/.exec(d))) return { name: m[1], start: true };
  if ((m = /^viewing as (.+) ended by itself after \d+ min$/.exec(d))) return { name: m[1], start: false, expired: true };
  if ((m = /^(?:stopped viewing as (.+)|viewing as (.+) ended \(.*\))$/.exec(d))) return { name: m[1] || m[2], start: false };
  return null;
}

// The same video under any of its names: case, punctuation and a "(2007)" year don't count.
const videoKey = (title) => String(title || '').replace(/ \((?:19|20)\d\d\)(?=$| S\d+ E\d+)/, '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
// Which of two names for one video a line should show: the one with a year, then the one with capitals.
const betterName = (a, b) => {
  const year = (t) => / \((?:19|20)\d\d\)$/.test(t);
  if (year(a) !== year(b)) return year(a);
  return a !== a.toLowerCase() && b === b.toLowerCase();
};

// One card's lines: repeats folded, a run of episodes in one line, subtitles as a tag on what was watched.
function sessionLines(events) {
  const lines = new Map();
  const subs = [];
  // One video can carry more than one name in older lines (the file's "Big Stan" next to TMDB's "Big Stan (2007)",
  // "percy jackson…" in lower case): lines about it are matched by videoKey and all say its fullest name.
  const VIDEO_ACTIONS = new Set(['play', 'exit', 'finished', 'offline', 'add']);
  const fullest = new Map();
  for (const e of events) {
    const subject = e.action === 'subtitles' ? /^.+? subtitles for (.+)$/.exec(e.detail || '')?.[1] : VIDEO_ACTIONS.has(e.action) ? e.detail : null;
    if (!subject) continue;
    const k = videoKey(subject), had = fullest.get(k);
    if (!had || betterName(subject, had)) fullest.set(k, subject);
  }
  const named = (subject) => fullest.get(videoKey(subject)) || subject;
  const subjectOf = (e) => e.subjectName || (VIDEO_ACTIONS.has(e.action) ? named(e.detail) : e.detail);
  const ridden = new Set();
  // A start that ended in this card (left or finished) rides on that end line as its start time, so each episode reads as
  // one line "03:05–03:43"; starts with no end yet keep a line of their own, one per episode.
  const startedAt = new Map();
  const claimed = new Set();
  const ends = events.filter((e) => e.action === 'exit' || e.action === 'finished').sort((a, b) => a.at - b.at);
  for (const p of events.filter((e) => e.action === 'play').sort((a, b) => a.at - b.at)) {
    const end = ends.find((e) => !claimed.has(e) && e.at >= p.at && subjectOf(e) === subjectOf(p));
    if (!end) continue;
    claimed.add(end); startedAt.set(end, p.at); ridden.add(p);
  }
  // Reading the same way: "started reading" and the "stopped reading" that ended that sitting are one line, "read Punpun ·
  // Chapter 8 → Chapter 11", with when it began and how long it ran (ebi 2026-12-15).
  const readFrom = new Map();
  const seriesOf = (e) => String(e.detail || '').split(' · ')[0].toLowerCase();
  const stops = events.filter((e) => e.action === 'readstop').sort((a, b) => a.at - b.at);
  for (const r of events.filter((e) => e.action === 'read' && !/^EPUB: |^\d+ series from /.test(e.detail || '')).sort((a, b) => a.at - b.at)) {
    const stop = stops.find((e) => !claimed.has(e) && e.at >= r.at - 60000 && seriesOf(e) === seriesOf(r));
    if (!stop) continue;
    claimed.add(stop); startedAt.set(stop, r.at); readFrom.set(stop, r.detail); ridden.add(r);
  }
  // Searches are logged when someone stops typing, so a slow typist leaves "the", "the de", "the death": a search that
  // the same kind of search a little later went on from is folded into it.
  const searches = events.filter((e) => e.action === 'search');
  for (const e of searches) {
    const q = String(e.detail || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (searches.some((o) => o !== e && o.at >= e.at && o.at - e.at < 5 * 60000 && (o.meta?.mode || '') === (e.meta?.mode || '')
      && String(o.detail || '').toLowerCase().replace(/\s+/g, ' ').trim().startsWith(q) && String(o.detail || '').trim().length > q.length)) ridden.add(e);
  }
  // Saving an episode for a phone and its arrival there are one story: once it's on the phone, the "saved" line goes.
  const onPhone = new Set(events.filter((e) => e.action === 'offline').map((e) => videoKey(e.detail)));
  for (const e of events) {
    const m = e.action === 'travel' && /^(.+?) for a phone(?: when it’s downloaded)? \((.+)\)$/.exec(e.detail || '');
    if (m && onPhone.has(videoKey(m[1]))) ridden.add(e);
  }
  // View as: each start and its stop are one visit. One line per person looked at ("viewed Lilin as X ×3", time spent as
  // a tag) instead of a "started" line and a "stopped" line that each count on their own.
  // One owner views as one person at a time, so starting on someone else ends the view before it.
  const steps = [];
  for (const e of events) {
    const v = e.action === 'viewas' && viewAsStep(e.detail);
    if (v) { steps.push({ ...v, at: e.at }); ridden.add(e); }
  }
  const views = new Map();
  const viewOf = (name) => views.get(name) || views.set(name, { visits: 0, ms: 0, timed: 0, from: Infinity, at: 0, last: null, open: false, expired: false }).get(name);
  let open = null;
  for (const st of steps.sort((a, b) => a.at - b.at)) {
    const v = viewOf(st.name);
    v.from = Math.min(v.from, st.at); v.at = st.at; v.last = st;
    if (open && (st.start || open.name === st.name)) { // this step ends the open view
      const o = viewOf(open.name); o.ms += st.at - open.at; o.timed++; o.open = false;
      if (!st.start) { v.expired = v.expired || st.expired; open = null; continue; }
    } else if (!st.start) { v.visits++; v.expired = v.expired || st.expired; continue; } // its start is in an older card
    v.visits++; v.open = true; open = st;
  }
  for (const [name, v] of views) {
    lines.set(`viewas|${name}`, { action: 'viewas', subject: v.timed ? `viewed as ${name}` : v.last.start ? `started viewing as ${name}` : `stopped viewing as ${name}`,
      ep: null, titles: new Set(), langs: new Set(), at: v.at, from: v.from, n: v.visits,
      meta: { viewMs: v.timed ? v.ms : null, open: v.open, expired: v.expired }, lag: null, whys: new Set(), started: null });
  }
  for (const e of events) {
    if (ridden.has(e)) continue;
    let action = e.action, subject = subjectOf(e), lang = null;
    if (action === 'subtitles') {
      const m = /^(.+?) subtitles for (.+)$/.exec(subject);
      if (m) { lang = m[1]; subject = named(m[2]); subs.push({ e, lang, subject }); continue; }
    }
    if (action === 'readstop') { // one reading sitting: where it began → where it was put down
      // Newer lines carry their start (meta.from / meta.fromChapter); older ones lean on the "started reading" paired above.
      const [series, to] = String(e.detail || '').split(' · ');
      const m = e.meta || {};
      const from = m.from || (readFrom.has(e) ? String(readFrom.get(e)).split(' · ')[1] : null);
      if (m.pages != null || m.comic != null || to) subject = from && to && from !== to ? `${series} · ${from} → ${to}` : e.detail;
      else if (m.fromChapter != null && m.chapter != null && m.fromChapter !== m.chapter) subject = `${series} · ${T('Chapter {0} → {1}', m.fromChapter, m.chapter)}`;
    }
    // Each time someone left or finished a video is its own line (each has its own spot); starts are one line per episode;
    // searches stay apart per kind.
    const own = action === 'exit' || action === 'finished' || action === 'readstop';
    // The same video closed twice within two minutes (the player sent its exit twice, or a lost-player end landed
    // next to the real one) is one leaving: one line, the better facts.
    // Tries that never loaded, one after another, are one line too (×3).
    const tried = action === 'exit' && e.meta?.loaded === false;
    const twin = action === 'exit' && [...lines.values()].find((l) => l.action === 'exit' && l.subject === subject
      && Math.abs(l.from - e.at) <= (tried && l.meta?.loaded === false ? TRIES_MS : EXIT_TWIN_MS));
    if (twin) {
      const m = e.meta || {}, t = twin.meta || {};
      if (t.lost && !m.lost) twin.meta = e.meta;
      else if (t.loaded === false && m.loaded === false && (m.waited || 0) > (t.waited || 0)) twin.meta = e.meta;
      if (tried && t.loaded === false && Math.min(m.waited || 0, t.waited || 0) >= 3) twin.n++;
      twin.from = Math.min(twin.from, e.at);
      twin.lag = twin.lag || e.lag || null;
      twin.watch = twin.watch || e.watch || null;
      if (startedAt.has(e)) twin.started = Math.min(twin.started ?? Infinity, startedAt.get(e));
      continue;
    }
    const ep = own || action === 'play' ? null : episodeOf(subject);
    const clip = action === 'delete' && String(e.detail || '').startsWith('the clip ');
    const key = own ? `${action}|${e.at}|${subject}` : action === 'search' ? `search|${e.meta?.mode || ''}|${subject}`
      : clip ? 'delete|clips' // a clean-up of a dozen clips is one line, not a dozen
        : ep ? `${action}|${ep.show}|${ep.season}` : `${action}|${subject}`;
    const line = lines.get(key) || { action, subject, ep: ep && { show: ep.show, season: ep.season, eps: [] }, titles: new Set(), langs: new Set(), at: e.at, from: e.at, n: 0,
      meta: e.meta || null, lag: e.lag || null, watch: e.watch || null, device: e, whys: new Set(),
      started: action === 'readstop' ? null : (own && e.watch?.from) || startedAt.get(e) || null };
    if (ep) line.ep.eps.push(ep.ep);
    if (action === 'finished') line.whys.add(e.meta?.auto ? 'auto' : e.meta?.why || '');
    line.titles.add(subject);
    line.from = Math.min(line.from, e.at);
    line.n++;
    lines.set(key, line);
  }
  // Subtitles fetched for something played in the same card ride along with it; the rest get lines of their own.
  for (const s of subs) {
    const owner = [...lines.values()].find((l) => (l.action === 'play' || l.started != null) && [...l.titles].some((t) => videoKey(t) === videoKey(s.subject)));
    if (owner) { owner.langs.add(s.lang); continue; }
    const ep = episodeOf(s.subject);
    const key = `subtitles|${s.lang}|${ep ? `${ep.show}|${ep.season}` : s.subject}`;
    const line = lines.get(key) || { action: 'subtitles', lang: s.lang, subject: s.subject, ep: ep && { show: ep.show, season: ep.season, eps: [] }, titles: new Set(), langs: new Set(), at: s.e.at, from: s.e.at, n: 0,
      meta: null, whys: new Set() };
    if (ep) line.ep.eps.push(ep.ep);
    line.titles.add(s.subject);
    line.n++;
    lines.set(key, line);
  }
  for (const l of lines.values()) {
    if (l.action === 'delete' && l.titles.size > 1 && [...l.titles].every((t) => t.startsWith('the clip '))) { l.subject = T('{0} clips', l.titles.size); l.n = 1; }
  }
  return [...lines.values()].sort((a, b) => b.at - a.at).map((l) => {
    const label = l.ep ? `${activitySeason(l.ep.show, l.ep.season)} ${episodeRanges(l.ep.eps)}` : l.subject;
    return { ...l, label, detail: l.action === 'subtitles' && l.lang ? `${l.lang} subtitles for ${label}` : label };
  });
}

const LAG_TEXT = {
  failed: (d) => T('left {0} after it failed to play', d),
  never: (d) => T('gave up on {0} after it never started', d),
  slow: (d) => T('left {0} after it took ages to start', d),
  stalls: (d) => T('left {0} after it lagged', d),
};
const LAG_LONG_WATCH = 20 * 60; // seconds of picture after which a rough patch isn't called the reason they left
const leftForLag = (lag) => Boolean(lag && LAG_TEXT[lag.kind] && (lag.kind === 'failed' || lag.kind === 'never' || !(lag.played >= LAG_LONG_WATCH)));
const lagSpan = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);
function lagTag(lag, tag) {
  if (!lag) return null;
  const hint = T('From House → Pulse: how this sitting went');
  if (lag.kind === 'failed') return tag(T('playback error'), hint, ' is-warn');
  if (lag.kind === 'never') return tag(T('waited {0}', lagSpan(lag.ms || 0)), hint, ' is-warn');
  if (lag.kind === 'slow') return tag(T('took {0} to start', lagSpan(lag.ms || 0)), hint, ' is-warn');
  return tag(lag.n === 1 ? T('froze once, {0}', lagSpan(lag.ms || 0)) : T('froze {0} times, {1}', lag.n, lagSpan(lag.ms || 0)), hint, ' is-warn');
}

// Titles in Activity lines open their title page. The log keeps names, not ids ("Dune (2021)", "Severance S02 E03"),
// so a tap looks the name up in search and opens the result with that name (and year, when the line has one).
const ACTIVITY_TITLE_ACTIONS = new Set(['play', 'exit', 'finished', 'rewind', 'list', 'add', 'remove', 'expire', 'cleanup', 'extend', 'upgrade', 'subtitles', 'download', 'travel', 'offline']);
const RELEASE_NAME = /\b(?:\d{3,4}p|x26[45]|h\.?26[45]|hevc|web-?dl|webrip|bluray|remux)\b|\w\.\w+\.\w/i;
// Books and comics open in their own tabs: by the id the line carries (meta.book / meta.comic), else by name.
// "Title (book)" lines are books; reading lines are "Series · Chapter" for comics and a bare title for books.
const ACTIVITY_READ_ACTIONS = new Set(['read', 'readstop', 'add', 'finished']);
function activityReadRef(l) {
  if (!ACTIVITY_READ_ACTIONS.has(l.action)) return null;
  const label = String(l.label || '').trim();
  const book = /^(.*) \(book\)$/.exec(label);
  if (l.meta?.book || book) return { kind: 'book', title: book ? book[1] : label, id: l.meta?.book || null };
  if ((l.action !== 'read' && l.action !== 'readstop') || !label || /^EPUB: |^\d+ series from /.test(label)) return null;
  const comic = /^(.*?) · /.exec(label);
  if (l.meta?.comic || comic) return { kind: 'comic', title: comic ? comic[1] : label, id: l.meta?.comic || null };
  return { kind: 'book', title: label, id: null };
}
function activityTitleRef(l) {
  const read = activityReadRef(l);
  if (read || l.action === 'read' || l.action === 'readstop') return read;
  if (!ACTIVITY_TITLE_ACTIONS.has(l.action)) return null;
  const label = String(l.label || '').trim();
  if (!label || RELEASE_NAME.test(label) || /^\d+ (?:videos|episodes)$|^a (?:torrent|\.torrent|video)|\(SVT Play\)$|^TMDB /.test(label)) return null;
  const ep = l.ep || /^(.*?) S\d+ E\d+/.exec(label) || /^(.*?) season \d+(?:,|$)/.exec(label); // downloads: "Show season 3" / "…, episode 8"
  if (ep) return { title: l.ep ? l.ep.show : ep[1], year: null, type: 'tv' };
  const m = /^(.*) \((\d{4})\)$/.exec(label);
  return m ? { title: m[1], year: Number(m[2]), type: null } : { title: label, year: null, type: null };
}
const activityTitleFound = new Map();
async function openActivityRead(ref) {
  const key = `${ref.kind}|${ref.title}`;
  let id = ref.id || activityTitleFound.get(key);
  if (!id) {
    try {
      if (ref.kind === 'book') id = (await api(`/api/books/find?title=${encodeURIComponent(ref.title)}`)).id;
      else id = ((await api(`/api/manga/search?q=${encodeURIComponent(ref.title)}&from=activity`)).items || []).find((m) => norm(m.title) === norm(ref.title))?.id;
    } catch { id = null; }
    if (!id) { toast(T('Couldn’t find {0}', ref.title)); return; }
    activityTitleFound.set(key, id);
  }
  if (ref.kind === 'comic') { mangaUI.openSeries(id); return; }
  try { await booksUI.openBookById(id); } catch (e) { toast(e.message || T('Couldn’t find {0}', ref.title)); }
}
async function openActivityTitle(ref, opener) {
  if (ref.kind) return openActivityRead(ref);
  const key = `${ref.type}|${ref.title}|${ref.year}`;
  let t = activityTitleFound.get(key);
  if (!t) {
    try {
      const d = await api(`/api/search?q=${encodeURIComponent(ref.title)}&from=activity`); // from: not logged as their search
      const named = (d.results || []).filter((r) => (r.type === 'movie' || r.type === 'tv') && (!ref.type || r.type === ref.type)
        && norm(r.title) === norm(ref.title));
      t = named.find((r) => ref.year && Number(r.year) === ref.year) || (ref.year ? named.find((r) => Math.abs(Number(r.year) - ref.year) <= 1) : named[0]);
    } catch { t = null; }
    if (!t) { toast(T('Couldn’t find {0}', ref.title)); return; }
    activityTitleFound.set(key, t);
  }
  openDetails(t, opener);
}

// One line of a card: icon, the sentence with its title picked out, and a count or subtitle tag.
function activityLine(l, card = null) {
  const [kind, ico] = kindOf(l.action);
  const said = (ACTIVITY_TEXT[l.action] || ((d) => d))(l.detail, l.meta, l.lag);
  const sentence = typeof said === 'string' ? said : said.text;
  // Pick out the title (or the names the sentence says are the point) in bold, wherever they landed.
  const text = [];
  let rest = sentence;
  for (const word of typeof said === 'string' ? [l.label] : said.bold) {
    const at = word ? rest.indexOf(word) : -1;
    if (at < 0) continue;
    const link = word === l.label && activityTitleRef(l);
    text.push(rest.slice(0, at), link
      ? h('strong', {}, h('button', { type: 'button', class: 'act-title', title: T('Open {0}', link.title), onclick: (ev) => openActivityTitle(link, ev.currentTarget) }, word))
      : h('strong', { title: word }, word));
    rest = rest.slice(at + word.length);
  }
  text.push(rest);
  const repeats = l.ep ? 0 : l.n;
  const more = watchMore(l, card);
  return h('li', { class: `act-line is-${kind}${more.length ? ' has-more' : ''}` },
    h('span', { class: 'act-icon', 'aria-hidden': 'true' }, icon(ICONS[ico] ? ico : 'info')),
    // On a phone the facts are one plain line under the sentence; is-minor ones only show there when there's no arrow to find them behind.
    h('span', { class: 'act-text' }, h('span', { class: 'act-say' }, ...text), h('span', { class: 'act-tags' },
      repeats > 1 && h('span', { class: 'act-tag' }, `×${repeats}`),
      ...activityTags(l),
      ...[...l.langs].map((lang) => h('span', { class: 'act-tag is-minor', title: T('{0} subtitles', lang) }, T('{0} subs', lang))))),
    h('time', { class: 'act-time', datetime: new Date(l.at).toISOString() }, clock(l.at)),
    ...more);
}
// The arrow at the end of a line about a video, and what it opens: when Play was pressed, how long the picture took,
// how much was watched, pauses, freezes, what was sent (activity-watch.js). Stays open through the page's refreshes.
const actOpen = new Set();
const clockSec = (ms) => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function watchMore(l, card) {
  if (!l.watch || !['play', 'exit', 'finished'].includes(l.action)) return [];
  const device = l.device && activityDevice(l.device);
  const rows = watchRows(l.watch, { action: l.action, at: l.at, duration: l.meta?.duration, clock: clockSec,
    device: device && card && device !== activityDevice(card) ? device : null });
  const ended = l.action === 'finished' ? [...l.whys].filter((w) => FINISH_TAGS[w]).map((w) => T(FINISH_TAGS[w])) : l.meta?.lost ? [T('last known spot')] : [];
  if (ended.length) rows.push([T('Ended'), ended.join(', ')]);
  if (l.langs.size) rows.push([T('Subtitles'), [...l.langs].map((x) => T(x)).join(', ')]);
  const key = `${l.device?.user}|${l.action}|${l.watch.from}`;
  const body = h('dl', { class: 'act-facts' }, rows.map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))));
  body.hidden = !actOpen.has(key);
  const btn = h('button', { type: 'button', class: 'act-more', 'aria-expanded': String(!body.hidden), 'aria-label': T('Details'), title: T('Details'),
    onclick: () => {
      body.hidden = !body.hidden;
      if (body.hidden) actOpen.delete(key); else actOpen.add(key);
      btn.setAttribute('aria-expanded', String(!body.hidden));
    } }, h('span', { class: 'fold-chev', 'aria-hidden': 'true' }));
  return [btn, body];
}

// The small facts on exit / finished / search lines: where someone left a video (and how far in that is), how long they
// waited for one that never loaded, how a finish happened, how many results a search had.
const FINISH_TAGS = { credits: 'reached the credits', next: 'pressed Next episode', end: 'watched to the end', most: 'stopped near the end', auto: 'autoplay' };
// "skipped 64 min": they jumped ahead (the player compares how far the position moved with how long it played).
// Under 3 minutes is skip intro / recap and stays quiet.
function skippedTag(m, tag) {
  if (!(m.skipped >= 180)) return null;
  return tag(T('skipped {0}', m.skipped >= 3600 ? `${Math.floor(m.skipped / 3600)} h ${Math.round((m.skipped % 3600) / 60)} min` : `${Math.round(m.skipped / 60)} min`),
    T('Jumped ahead past this much of it'), ' is-warn');
}
const watchingItNow = (l) => (state.activity?.people || []).some((p) => p.now && p.user === l.device?.user && videoKey(p.now.title) === videoKey(l.subject));
function activityTags(l) {
  const m = l.meta || {};
  const tag = (text, title, cls = '') => h('span', { class: `act-tag${cls}`, ...(title ? { title } : {}) }, text);
  // When the episode this line ends was started (the start has no line of its own any more). One that never loaded didn't.
  const started = l.started != null && m.loaded !== false ? clock(l.started) : null;
  const facts = watchTags(l.watch, { action: l.action, time: l.action === 'exit' ? m.time ?? null : null, started })
    .map((t) => tag(t.text, t.hint, t.warn ? ' is-warn' : ''));
  return [...facts, ...endTags(l, m, tag)];
}
// Where they left it: "44:17 / 2:22:56 · 31 %". about: worked out from how long it played, its own end line got lost.
function spotTag(m, tag) {
  const at = m.duration > 0 ? `${fmtTime(m.time || 0)} / ${fmtTime(m.duration)} · ${Math.min(100, Math.round(((m.time || 0) / m.duration) * 100))} %` : fmtTime(m.time || 0);
  return m.about ? tag(T('about {0}', at), T('Its last save got lost, so this is worked out from how long it played')) : tag(at);
}
function endTags(l, m, tag) {
  if (l.action === 'play') return watchingItNow(l) ? [tag(T('still watching'))] : [];
  if (l.action === 'slow') { const speed = /\(([\d.]+) of ([\d.]+) MB\/s\)$/.exec(l.subject); return m.title && speed ? [tag(T('{0} of {1} MB/s', speed[1], speed[2]), l.subject)] : []; }
  if (l.action === 'viewas') {
    return [m.viewMs != null && tag(l.n > 1 ? T('{0} in all', lagSpan(m.viewMs)) : lagSpan(m.viewMs), T('How long they looked around as this person')),
      m.open && l.subject.startsWith('viewed') && tag(T('still on')), m.expired && tag(T('ended by itself'))].filter(Boolean);
  }
  if (l.action === 'exit') {
    if (l.lag) { // what went wrong says it, not the waiting or the spot (the spot still shows when they had watched some)
      const watched = m.loaded !== false && m.time > 0;
      return [!(l.lag.kind === 'slow' && l.watch && !l.watch.room) && lagTag(l.lag, tag), watched && spotTag(m, tag)].filter(Boolean); // slow: watchTags says it
    }
    if (m.loaded === false) {
      // a few seconds' look before closing is not trouble: only a long wait is marked
      return Number.isFinite(m.waited) ? [tag(T('waited {0}', m.waited >= 60 ? `${Math.round(m.waited / 60)} min` : `${Math.round(m.waited)} s`), null, m.waited >= 30 ? ' is-warn' : '')] : [];
    }
    return [spotTag(m, tag), skippedTag(m, tag), m.lost && tag(T('last known spot'), T('The player never said it closed (tab shut, laptop asleep, TV off), so this is where its last save was'), ' is-minor')]
      .filter(Boolean);
  }
  if (l.action === 'readstop') { // when the sitting ran, how long, and where they put it down
    const ms = Number.isFinite(m.readMs) ? m.readMs : null;
    const span = ms != null ? (ms >= 60000 && clock(l.at - ms) !== clock(l.at) ? `${clock(l.at - ms)}–${clock(l.at)}` : clock(l.at)) : null;
    const where = m.pages > 0 ? T('left on page {0} of {1}', m.page, m.pages)
      : [m.chapters > 1 && T('left in chapter {0} of {1}', m.chapter, m.chapters), m.percent != null && T('{0} % read', Math.round(m.percent))].filter(Boolean).join(' · ');
    return [span && tag(span), ms != null && tag(lagSpan(ms), T('How long this sitting ran, first page to last')), where && tag(where)].filter(Boolean);
  }
  if (l.action === 'finished') return [...[...l.whys].filter((w) => FINISH_TAGS[w]).map((w) => tag(T(FINISH_TAGS[w]), null, w === 'auto' ? '' : ' is-minor')), skippedTag(m, tag)].filter(Boolean);
  if (l.action === 'offline') return m.size ? [tag(T(m.size))] : []; // Small / Standard / Full quality
  if (l.action === 'rewind') return [tag(fmtTime(m.time || 0)), m.episodes > 0 && tag(m.episodes === 1 ? T('1 episode un-watched') : T('{0} episodes un-watched', m.episodes))].filter(Boolean); // doze
  if (l.action === 'search' && Number.isFinite(m.results)) {
    return [m.results ? tag(m.results === 1 ? T('1 result') : T('{0} results', m.results)) : tag(T('no results'), null, ' is-warn')];
  }
  return [];
}

// Feed cards: a timeline again (ebi 2026-12-16: per-person cards that swallowed everyone's lines in between "flooded"
// the feed). A card is one person's run of lines (same day, under an hour apart) and ends when someone else does
// something. Only a line about a video or book that person already has a newer card for (its start, its subtitles, an
// earlier stop; up to SITTING_MAX back) joins that card, so a start and its stop still become one line (ebi 2026-12-15).
function activitySessions(events) {
  const out = [];
  const byAbout = new Map(); // `${user}|${about}` -> the newest card with a line about it
  const aboutOf = (e) => {
    if (['play', 'exit', 'finished'].includes(e.action)) return `v|${videoKey(e.detail)}`;
    if (e.action === 'subtitles') { const m = /^.+? subtitles for (.+)$/.exec(e.detail || ''); return m ? `v|${videoKey(m[1])}` : null; }
    if (e.action === 'read' || e.action === 'readstop') return `r|${String(e.detail || '').split(' · ')[0].toLowerCase()}`;
    return null;
  };
  for (const e of events) {
    const about = aboutOf(e);
    const last = out.at(-1);
    const paired = about && byAbout.get(`${e.user}|${about}`);
    let card = null;
    if (paired && dayLabel(paired.from) === dayLabel(e.at) && paired.from - e.at < SITTING_MAX) card = paired;
    else if (last && last.user === e.user && last.from - e.at < SESSION_GAP && dayLabel(last.from) === dayLabel(e.at)) card = last;
    if (card) { card.events.push(e); card.from = Math.min(card.from, e.at); } else {
      card = { user: e.user, first: e, events: [e], at: e.at, from: e.at };
      out.push(card);
    }
    if (about) byAbout.set(`${e.user}|${about}`, card);
  }
  return out;
}

function activityCard(s) {
  const e = s.first;
  const system = e.user === SYSTEM_USER;
  const own = s.events.find((x) => !x.auto && x.device !== 'Unknown device') || e; // lines Lilin wrote by itself have no device
  const lines = sessionLines(s.events);
  const span = clock(s.from) === clock(s.at) ? clock(s.at) : `${clock(s.from)}–${clock(s.at)}`;
  return h('li', { class: `act-card${system ? ' is-system' : ''}`, 'data-key': `${s.user}|${s.from}` },
    h('div', { class: 'act-card-head' },
      system ? people.face(e, { size: 34 }) : people.faceButton(e, { size: 34 }),
      h('div', { class: 'act-who' },
        !system && e.id
          ? h('button', { type: 'button', class: 'act-name act-name-btn', title: T('Open {0}’s profile', personName(e)),
            onclick: (ev) => profiles.open({ id: e.id, name: personName(e), avatar: e.avatar }, ev.currentTarget) }, personName(e))
          : h('span', { class: 'act-name', title: e.user }, system ? T('Lilin itself') : personName(e)),
        !system && h('span', { class: 'act-where' }, activityDevice(own))),
      h('span', { class: 'act-span' }, span)),
    h('ul', { class: `act-lines${lines.length === 1 ? ' is-single' : ''}` }, lines.map((l) => activityLine(l, own))));
}

// The top of the page: a few numbers for today and everyone who's been around (tap a face to see just them).
function activitySummary(events) {
  const today = new Date().toDateString();
  const todays = events.filter((e) => new Date(e.at).toDateString() === today && e.user !== SYSTEM_USER);
  const peopleList = (state.activity.people || []).filter((p) => p.user !== SYSTEM_USER);
  const on = peopleList.filter((p) => Date.now() - p.at < 3 * 60000).length;
  const watched = new Set(todays.filter((e) => e.action === 'play').map((e) => videoKey(e.detail))).size;
  const downloads = todays.filter((e) => e.action === 'download').length;
  const who = new Set(todays.map((e) => e.user)).size;
  const tile = (n, label, cls = '') => h('div', { class: `act-stat${cls}` }, h('strong', {}, String(n)), h('span', {}, label));
  const pick = state.activityPerson;
  // Inviting people and who may sign in live in House → People now (the owner's); the strip only filters the feed.
  return [
    h('div', { class: 'act-stats' },
      tile(on, T('on right now'), on ? ' is-live' : ''),
      tile(who, who === 1 ? T('person today') : T('people today')),
      tile(watched, watched === 1 ? T('video watched today') : T('videos watched today')),
      tile(downloads, downloads === 1 ? T('download today') : T('downloads today'))),
    peopleList.length > 0 && h('div', { class: 'act-people', role: 'group', 'aria-label': T('Show one person') },
      peopleList.map((p) => h('button', {
        type: 'button', class: 'act-person', 'aria-pressed': String(pick === p.user), title: `${personName(p)} · ${lastSeenText(p.at)} · ${activityDevice(p)}`,
        onclick: () => { state.activityPerson = pick === p.user ? null : p.user; renderActivity(); },
      },
      h('span', { class: 'activity-face' }, people.face(p, { size: 44 }),
        h('span', { class: `activity-dot${Date.now() - p.at < 3 * 60000 ? ' is-on' : ''}`, 'aria-hidden': 'true' })),
      h('span', { class: 'act-person-name' }, personName(p)),
      p.now ? h('span', { class: `act-person-seen is-watching${nowState(p.now).kind === 'paused' ? ' is-paused' : ''}`, title: activityTitle(p.now.title) }, icon(nowState(p.now).kind === 'paused' ? 'pause' : 'play'), activityTitle(p.now.title))
        : p.reading ? h('span', { class: `act-person-seen is-watching is-reading${readState(p.reading) !== 'reading' ? ' is-idle' : ''}`, title: p.reading.title }, icon('book'), p.reading.title)
        : h('span', { class: 'act-person-seen' }, lastSeenText(p.at))))),
    watchingNow(peopleList),
    readingNow(peopleList),
  ].filter(Boolean);
}

// ---------- Activity → Watching now: who's in a video this minute, and where in it ----------
// The server keeps each person's newest progress save (every 15 s while playing, on pause, play and jumps); the page
// counts the time on by itself every second between its 10-second refreshes.
const NOW_QUIET_MS = 45000; // playing but no save for this long: the app went quiet (closed, phone locked, signal gone)
const serverTime = () => Date.now() + (state.activityClock || 0);
function nowState(n, at = serverTime()) {
  const quiet = !n.paused && at - n.at > NOW_QUIET_MS;
  const kind = n.paused ? 'paused' : quiet ? 'quiet' : 'playing';
  const moving = kind === 'playing' ? Math.max(0, (at - n.at) / 1000) * (n.rate || 1) : 0;
  const time = n.duration > 0 ? Math.min(n.duration, n.time + moving) : n.time + moving;
  return { kind, time };
}
const minsText = (ms) => {
  const m = Math.floor(ms / 60000);
  return m < 1 ? T('under a minute') : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
function watchingNow(peopleList) {
  const list = peopleList.filter((p) => p.now);
  if (!list.length) return null;
  const pick = state.activityPerson;
  return h('section', { class: 'act-now', 'aria-label': T('Watching now') },
    h('h3', { class: 'activity-head' }, T('Watching now'), h('span', { class: 'act-now-count' }, String(list.length))),
    h('ul', { class: 'act-now-list' }, list.map((p) => {
      const n = p.now;
      const card = h('li', {}, h('button', {
        type: 'button', class: 'act-now-card', 'aria-pressed': String(pick === p.user),
        onclick: () => { state.activityPerson = pick === p.user ? null : p.user; renderActivity(); },
      },
      h('span', { class: 'activity-face' }, people.face(p, { size: 40 })),
      h('span', { class: 'act-now-main' },
        h('span', { class: 'act-now-top' },
          h('span', { class: 'act-now-who' }, personName(p)),
          h('span', { class: 'act-now-state' }),
          n.live && h('span', { class: 'act-tag' }, T('Live')),
          n.rate && n.rate !== 1 && h('span', { class: 'act-tag' }, `×${n.rate}`)),
        h('span', { class: 'act-now-title' }, activityTitle(n.title)),
        !n.live && n.duration > 0 && h('span', { class: 'act-now-bar', 'aria-hidden': 'true' }, h('i', {})),
        h('span', { class: 'act-now-foot' },
          h('span', { class: 'act-now-time' }),
          h('span', { class: 'act-now-where' }, `${activityDevice(n)} · ${T('since {0}', clock(n.since))}`)))));
      card.firstChild._now = n;
      return card;
    })));
}
// ---------- Activity → Reading now: the comic or book someone has open (src/activity.js reading) ----------
// The readers save on every page turn and send reading time about once a minute while someone keeps going; a few
// quiet minutes is "idle" (a long page, reader left open), and the server lets it go after ten. Closing the reader ends
// it at once; switching app or tab is "away" and ends after two minutes unless they come back.
const READ_IDLE_MS = 3 * 60000;
const readState = (r, at = serverTime()) => (r.away ? 'away' : at - r.at > READ_IDLE_MS ? 'idle' : 'reading');
function readingNow(peopleList) {
  const list = peopleList.filter((p) => p.reading);
  if (!list.length) return null;
  const pick = state.activityPerson;
  return h('section', { class: 'act-now act-read', 'aria-label': T('Reading now') },
    h('h3', { class: 'activity-head' }, T('Reading now'), h('span', { class: 'act-now-count' }, String(list.length))),
    h('ul', { class: 'act-now-list' }, list.map((p) => {
      const r = p.reading;
      const comic = r.kind === 'comic';
      const share = comic ? (r.pages > 0 ? Math.min(1, r.page / r.pages) : null) : (r.percent != null ? r.percent / 100 : null);
      const where = comic
        ? [r.part, r.pages > 0 && T('page {0} of {1}', r.page, r.pages)].filter(Boolean).join(' · ')
        : [r.chapters > 1 && T('Chapter {0} of {1}', r.chapter, r.chapters), r.percent != null && T('{0} % read', Math.round(r.percent))].filter(Boolean).join(' · ');
      const card = h('li', {}, h('button', {
        type: 'button', class: 'act-now-card act-read-card', 'aria-pressed': String(pick === p.user),
        onclick: () => { state.activityPerson = pick === p.user ? null : p.user; renderActivity(); },
      },
      h('span', { class: 'activity-face' }, people.face(p, { size: 40 })),
      h('span', { class: 'act-now-main' },
        h('span', { class: 'act-now-top' },
          h('span', { class: 'act-now-who' }, personName(p)),
          h('span', { class: 'act-now-state' }),
          h('span', { class: 'act-tag' }, comic ? T('Comic') : T('Book'))),
        h('span', { class: 'act-now-title' }, r.title),
        share != null && h('span', { class: 'act-now-bar', 'aria-hidden': 'true' }, h('i', { style: `--p:${Math.round(share * 1000) / 10}%` })),
        h('span', { class: 'act-now-foot' },
          h('span', { class: 'act-now-time' }, where),
          h('span', { class: 'act-now-where' }, `${activityDevice(r)} · ${T('since {0}', clock(r.since))}`)))));
      card.firstChild._read = r;
      return card;
    })));
}
// Fills in (and every second updates) the parts of the cards that move: state, position, bar.
let nowTicker = null;
function tickWatchingNow() {
  const cards = [...document.querySelectorAll('#activity-body .act-now-card')];
  if (!cards.length) { clearInterval(nowTicker); nowTicker = null; return; }
  const at = serverTime();
  for (const el of cards) {
    if (el._read) {
      const st = readState(el._read, at);
      el.dataset.state = st;
      el.querySelector('.act-now-state').textContent = st === 'reading' ? T('Reading') : st === 'away' ? T('Switched away') : T('No page turned in {0}', minsText(at - el._read.at));
      continue;
    }
    const n = el._now;
    if (!n) continue;
    const st = nowState(n, at);
    el.dataset.state = st.kind;
    el.querySelector('.act-now-state').textContent = st.kind === 'playing' ? T('Playing')
      : st.kind === 'paused' ? T('Paused for {0}', minsText(at - (n.pausedAt || n.at))) : T('No signal for {0}', minsText(at - n.at));
    const time = el.querySelector('.act-now-time');
    if (n.live) time.textContent = T('watching for {0}', minsText(at - n.since));
    else if (n.duration > 0) {
      const pct = Math.min(100, Math.round((st.time / n.duration) * 100));
      time.textContent = `${fmtTime(st.time)} / ${fmtTime(n.duration)} · ${pct} % · ${T('{0} left', fmtTime(Math.max(0, n.duration - st.time)))}`;
      el.querySelector('.act-now-bar i')?.style.setProperty('--p', `${(st.time / n.duration) * 100}%`);
    } else time.textContent = fmtTime(st.time);
  }
}

// Background refreshes (the poll, live pushes) rebuild the page only when something in it changed, and keep the
// reader where they were: rebuilding every few seconds used to jump the page while someone was scrolled down.
let activityDrawn = '';
function activitySignature() {
  const { serverNow, ...a } = state.activity || {};
  return JSON.stringify([a, state.activityView, state.activityError, state.activityFilter, state.activityPerson, pageFilters.activity]);
}
// The same, minus what moves on its own while someone watches or reads (position, last seen, page): when only that
// changed, the cards up top are swapped in place (same size) and the feed below is left alone.
let activityShape = '';
function activityShapeOf() {
  const { serverNow, people, ...a } = state.activity || {};
  const who = (people || []).map((p) => [p.user, p.id, p.name, p.avatar, p.now?.title, p.now?.live, p.now?.rate, p.now?.duration > 0, p.now?.since,
    p.reading?.title, p.reading?.kind, p.reading?.since, p.reading && (p.reading.pages > 0 || p.reading.percent != null)]);
  return JSON.stringify([a, who, state.activityView, state.activityError, state.activityFilter, state.activityPerson, pageFilters.activity]);
}
// iPhones keep scrolling on their own after the finger lets go, and a page rebuilt (or nudged back) mid-scroll lands
// somewhere else: background redraws wait until the page has been still for a moment (ebi 12-17, "it jumps").
let actTouching = false, actScrolledAt = 0, actRedrawLater = null;
addEventListener('touchstart', () => { actTouching = true; }, { passive: true, capture: true });
for (const t of ['touchend', 'touchcancel']) addEventListener(t, () => { actTouching = false; actScrolledAt = Date.now(); }, { passive: true, capture: true });
addEventListener('scroll', () => { actScrolledAt = Date.now(); }, { passive: true, capture: true });
const activityStill = () => !actTouching && Date.now() - actScrolledAt > 800;
function renderActivityIfChanged() {
  const body = $('#activity-body');
  if (activitySignature() === activityDrawn && body.childElementCount) return;
  if (body.childElementCount && !activityStill()) {
    clearTimeout(actRedrawLater);
    actRedrawLater = setTimeout(() => { if (state.view === 'activity') renderActivityIfChanged(); }, 500);
    return;
  }
  if (activityShapeOf() === activityShape && body.childElementCount && !editingIn('#activity-body')) { refreshActivityTop(body); return; }
  renderActivity();
}
// Swaps the stats, the people strip and the Watching/Reading now cards for fresh ones; same cards, same heights.
function refreshActivityTop(body) {
  const fresh = activitySummary(state.activity.events);
  const old = [...body.children].filter((el) => el.matches('.act-stats, .act-people, .act-now'));
  if (fresh.length !== old.length || fresh.some((el, i) => el.className !== old[i].className)) { renderActivity(); return; }
  const stripX = body.querySelector('.act-people')?.scrollLeft || 0;
  const anchor = activityAnchor(body);
  old.forEach((el, i) => el.replaceWith(fresh[i]));
  restoreActivityAnchor(body, anchor);
  const strip = body.querySelector('.act-people');
  if (strip) strip.scrollLeft = stripX;
  activityDrawn = activitySignature();
  tickWatchingNow();
}
// The first card on screen and how far down the screen it sits, to put it back in the same spot after a rebuild.
function activityAnchor(body) {
  if (window.scrollY <= 0) return null; // at the top: stay at the top, so new cards show up
  const card = [...body.querySelectorAll('.act-card[data-key]')].find((c) => c.getBoundingClientRect().bottom > 0);
  return { key: card?.dataset.key, top: card?.getBoundingClientRect().top, x: window.scrollX, y: window.scrollY };
}
function restoreActivityAnchor(body, a) {
  if (!a) return;
  const card = a.key && [...body.querySelectorAll('.act-card[data-key]')].find((c) => c.dataset.key === a.key);
  if (card) window.scrollBy(0, card.getBoundingClientRect().top - a.top);
  else window.scrollTo(a.x, a.y);
}
function renderActivity() {
  // Rebuilding mid-typing would throw away the box being typed in (the filter).
  if (editingIn('#activity-body')) return;
  const body = $('#activity-body');
  if (state.activityError) { body.replaceChildren(notice(T('Couldn’t get activity'), state.activityError)); return; }
  if (!state.activity) return;
  filterField('activity', T('Filter by person or title'), renderActivity);
  const q = norm(pageFilters.activity);
  const filter = state.activityFilter || 'all';
  const all = state.activity.events;
  // One person or a filter: their own page from the server (older than the newest page); until it's here, what's loaded.
  const key = activityKey();
  const view = key && state.activityView?.key === key ? state.activityView : null;
  if (key && !view) askActivityView(key, ACTIVITY_PAGE);
  const asking = Boolean(key && !view);
  const more = view ? view.more : !key && state.activity.more;
  const events = (view ? view.events : all).filter((e) => (filter === 'all' || activityGroup(e) === filter)
    && (!state.activityPerson || e.user === state.activityPerson)
    && (!q || norm(`${e.user} ${personName(e)} ${e.subjectName || ''} ${e.detail} ${e.action} ${activityDevice(e)}`).includes(q)));
  const out = [...activitySummary(all)];
  const days = [];
  for (const s of activitySessions(events)) {
    const label = dayLabel(s.at);
    if (days.at(-1)?.label !== label) days.push({ label, key: `day:${new Date(s.at).toDateString()}`, list: h('ul', { class: 'act-cards' }), n: 0 });
    days.at(-1).n += s.events.length;
    days.at(-1).list.append(activityCard(s));
  }
  const picked = state.activityPerson && (state.activity.people || []).find((p) => p.user === state.activityPerson);
  out.push(h('div', { class: 'act-feed-head' },
    h('div', { class: 'act-feed-title' },
      h('h3', { class: 'activity-head' }, picked ? T('What {0} did', personName(picked)) : T('What happened')),
      picked?.id && h('button', { type: 'button', class: 'chip act-profile-btn',
        onclick: (ev) => profiles.open({ id: picked.id, name: personName(picked), avatar: picked.avatar }, ev.currentTarget) }, T('Profile')),
      picked?.id && activityViewAs(picked)),
    segmented(ACTIVITY_FILTERS.map(([k, t]) => [k, T(t)]), filter, (k) => { state.activityFilter = k; renderActivity(); }, T('Show'))));
  if (!events.length) out.push(h('p', { class: 'muted act-empty' }, asking ? T('Looking further back…') : q || filter !== 'all' || picked ? T('Nothing matches.') : T('Nothing has happened yet.')));
  for (const d of days) out.push(...foldGroup(d.key, 'p', 'activity-day', d.label, d.n, [d.list], Boolean(q)));
  if (more) out.push(h('button', { type: 'button', class: 'load-more act-earlier', onclick: (ev) => showEarlierActivity(ev.currentTarget) }, T('Show earlier')));
  // Keep the people strip where it was: tapping someone far along it used to snap it back to the start.
  const stripX = body.querySelector('.act-people')?.scrollLeft || 0;
  const anchor = activityAnchor(body);
  body.replaceChildren(...out);
  restoreActivityAnchor(body, anchor);
  activityDrawn = activitySignature();
  activityShape = activityShapeOf();
  const strip = body.querySelector('.act-people');
  if (strip) strip.scrollLeft = stripX;
  tickWatchingNow();
  if (body.querySelector('.act-now-card')) nowTicker ||= setInterval(tickWatchingNow, 1000);
}

function activityDevice(entry) {
  const loc = entry.location;
  let country = loc?.country || '';
  if (country) { try { country = new Intl.DisplayNames([lang], { type: 'region' }).of(country); } catch { /* use country code */ } }
  return [T(entry.device), [loc?.city, country].filter(Boolean).join(', ') || T('Location unavailable')].filter(Boolean).join(' · ');
}

// ---------- pulse: playback health (pulse.js) ----------
// House → Pulse for owners, You → Pulse for members who may see Activity; also the drives' fill forecast (diskRows).
const pulseUI = createPulse({ h, api, people, segmented, clock, fmtBytes,
  openTitle: (t, opener) => openDetails(t, opener),
  openPerson: (s) => { state.activityPerson = s.user; setView(state.status?.admin ? 'house/activity' : 'you/activity'); },
  // the page itself, or the House tiles (Pulse's tile says how the last 24 hours went)
  rerender: () => { if (state.view === 'house' && (state.sub === 'pulse' || !state.sub)) renderHouse(); else if (state.view === 'you' && state.sub === 'pulse') redrawYouPage(); } });

// ---------- house (server owner only) ----------
// The home server's own health plus the machines that report in (laptop, desktop): house.js.
async function loadHouse() {
  const sub = state.view === 'house' ? state.sub : null;
  if (sub === 'screen-time') { await loadScreenTime(); return; }
  if (sub === 'people') { await loadPeople(); return; }
  if (sub === 'storage') { await loadStorage(); return; }
  if (sub === 'pulse') { await pulseUI.load(); return; } // pulse
  if (sub === 'ideas') { await loadIdeas(); return; }
  if (sub === 'rules') return;
  const [r, l] = await Promise.allSettled([api('/api/house'), api(`/api/house/load?hours=${state.houseHours || 1}`)]);
  if (r.status === 'fulfilled') { state.house = unescapeUnits(r.value); state.houseError = null; } else state.houseError = r.reason.message;
  state.houseLoad = l.status === 'fulfilled' ? l.value : null;
}

// systemd writes "-" inside a unit name as \x2d (mnt-magi\x2dclips.mount): House shows the plain name.
function unescapeUnits(report) {
  const plain = (t) => String(t).replace(/\\x([0-9a-fA-F]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
  if (!report) return report;
  return { ...report, issues: (report.issues || []).map(plain),
    machines: (report.machines || []).map((m) => ({ ...m, issues: (m.issues || []).map(plain), failed: (m.failed || []).map(plain) })) };
}

// ---------- house → storage: what each person downloaded, and what the server got by itself ----------
// /api/admin/storage: a list per person (biggest first), then the server's own: Live TV picks, files copied in by
// hand and anything nobody downloaded. Delete takes the files off the server for everyone who has them.
const storageView = { data: null, error: null, open: new Set() };
async function loadStorage() {
  try { storageView.data = await api('/api/admin/storage'); storageView.error = null; } catch (err) { storageView.error = err.message; }
}
const storageName = (g) => (g.year ? `${g.title} (${g.year})` : g.title);
const storageCount = (seasons) => (seasons.some((x) => x.season != null)
  ? plural(seasons.reduce((n, x) => n + x.episodes, 0), 'episode') : plural(seasons.reduce((n, x) => n + x.ids.length, 0), 'video'));
function storagePage() {
  const d = storageView.data;
  if (storageView.error) return [h('p', { class: 'muted' }, storageView.error)];
  if (!d) return [h('p', { class: 'muted' }, T('Loading…'))];
  const out = [d.disk && h('div', { class: 'house-card storage-disk' }, diskRows([d.disk])), // pulse: the drive and when it fills
    h('p', { class: 'set-hint storage-intro' }, T('{0} on disk. Each person’s list is what they downloaded (something two people downloaded is under both). The server’s list is what nobody downloaded: Live TV picks, files copied in by hand and leftovers.', fmtBytes(d.total)))];
  for (const sec of d.sections) {
    const title = sec.server ? T('The server itself') : sec.name;
    out.push(...foldGroup(`storage:${sec.id}`, 'h3', 'set-head storage-head', `${title} · ${fmtBytes(sec.size)}`, sec.groups.length,
      [h('ul', { class: 'rows storage' }, sec.groups.map((g) => storageRow(sec, g)))], false, true));
  }
  if (!d.sections.length) out.push(h('p', { class: 'muted' }, T('Nothing on the server yet.')));
  return out.filter(Boolean);
}
function storageRow(sec, g) {
  const key = `${sec.id}|${g.title}|${g.year}`;
  const many = g.seasons.length > 1;
  const open = many && storageView.open.has(key);
  const seasonText = g.seasons.some((x) => x.season != null) && (many ? plural(g.seasons.length, 'season') : T('Season {0}', g.seasons[0].season));
  const where = g.others.length ? T('Also in {0}’s library', nameList(g.others)) : sec.server ? T('In nobody’s library') : null;
  const del = (seasons, label) => h('button', { type: 'button', class: 'chip is-danger', 'aria-label': T('Delete {0}', label),
    onclick: (e) => storageDelete(sec, g, seasons, label, e.currentTarget) }, icon('trash'), T('Delete'));
  return h('li', { class: 'row storage-item' },
    h('div', { class: 'row-text' },
      h('div', { class: 'row-title' }, storageName(g)),
      h('div', { class: 'row-meta' }, seasonText && h('span', {}, seasonText), h('span', {}, storageCount(g.seasons)), h('span', {}, fmtBytes(g.size)),
        g.added ? h('span', {}, T('Added {0}', fmtAgo(g.added))) : null),
      where && h('div', { class: 'row-meta storage-where' }, h('span', {}, where)),
      open && h('ul', { class: 'rows storage-seasons' }, g.seasons.map((x) => h('li', { class: 'row storage-season' },
        h('div', { class: 'row-text' }, h('div', { class: 'row-title' }, x.season != null ? T('Season {0}', x.season) : T('Other videos')),
          h('div', { class: 'row-meta' }, h('span', {}, storageCount([x])), h('span', {}, fmtBytes(x.size)))),
        del([x], `${storageName(g)} · ${x.season != null ? T('Season {0}', x.season) : T('Other videos')}`))))),
    h('div', { class: 'storage-actions' },
      many && h('button', { type: 'button', class: 'chip', 'aria-expanded': String(open),
        onclick: () => { if (open) storageView.open.delete(key); else storageView.open.add(key); renderHouse(); } }, open ? T('Hide seasons') : T('Seasons')),
      del(g.seasons, storageName(g))));
}
function storageDelete(sec, g, seasons, label, opener) {
  const ids = seasons.flatMap((x) => x.ids);
  const size = seasons.reduce((n, x) => n + x.size, 0);
  const body = $('#picker-body');
  const status = h('p', { class: 'device-status', role: 'status' });
  const cancel = h('button', { class: 'del-cancel', onclick: () => closeTopOverlay() }, T('Keep it'));
  const go = h('button', { class: 'del-confirm' }, T('Delete'));
  go.addEventListener('click', async () => {
    body.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    go.textContent = T('Deleting…');
    try {
      const r = await api('/api/library/delete-many', jsonPost({ ids, everyone: true }));
      await dismissTopOverlay().catch(() => {});
      toast(r.failed ? T('{0} deleted, {1} kept: {2}', r.deleted + r.removed, r.failed, r.error) : T('Deleted {0}', label));
      // The server finishes its clean-up (files, subtitles, qBittorrent) a moment later.
      setTimeout(async () => { await loadStorage(); if (state.view === 'house' && state.sub === 'storage') renderHouse(); loadLibrary().catch(() => {}); }, 3000);
    } catch (err) {
      body.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      go.textContent = T('Delete');
      status.className = 'device-status is-error';
      status.textContent = err.message;
    }
  });
  const lines = [T('{0} · {1} will be freed.', storageCount(seasons), fmtBytes(size)),
    g.others.length && T('It’s also in {0}’s library, so it goes for them too.', nameList(g.others)),
    T('This can’t be undone.')].filter(Boolean);
  body.replaceChildren(h('h2', { id: 'picker-title' }, T('Delete {0}?', label)),
    h('p', { class: 'del-name' }, sec.server ? T('Got by the server itself') : T('Downloaded by {0}', sec.name)),
    h('p', { class: 'muted' }, lines.join(' ')), h('div', { class: 'del-actions' }, go, cancel), status);
  pushOverlay(showSheet($('#picker'), $('#picker-backdrop'), () => opener?.focus({ preventScroll: true })));
  cancel.focus();
}

// ---------- house → sharing: what streams and encodes cost the server (load.js) ----------
const mbps = (bytesPerSec) => (bytesPerSec * 8) / 1e6;
function fmtMbit(bytesPerSec, unit = true) {
  const v = mbps(bytesPerSec || 0);
  const t = v >= 1000 ? `${(v / 1000).toFixed(1)} G` : v >= 10 ? `${Math.round(v)}` : v >= 0.05 ? v.toFixed(1) : '0';
  return unit ? `${t}${t.endsWith('G') ? 'bit/s' : T(' Mbit/s')}` : t;
}
const fmtFor = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return T('{0} min', Math.floor(s / 60));
  return T('{0} h {1} min', Math.floor(s / 3600), Math.floor((s % 3600) / 60));
};
// A meter row: name · bar · reading. `parts` are [value, class] segments of `max`.
function loadRow(name, parts, max, reading, title) {
  const total = parts.reduce((a, [v]) => a + (v || 0), 0);
  const full = max && total / max >= 0.85;
  return h('div', { class: 'house-disk load-row', title },
    h('span', { class: 'house-disk-name' }, name),
    h('span', { class: `meter${full ? ' is-full' : ''}`, role: 'img', 'aria-label': `${name}: ${reading}` },
      parts.map(([v, cls]) => h('i', { class: cls || null, style: `width:${max ? Math.min(100, (100 * (v || 0)) / max) : 0}%` }))),
    h('span', { class: 'house-disk-free' }, reading));
}
const WHERE = { internet: 'internet', lan: T('home network'), tv: T('TV') };

// A small history chart (one series), with a readout that follows the pointer.
function loadChart(title, points, { value, peak, max, fmt, empty }) {
  const W = 300, H = 64;
  const head = h('div', { class: 'load-chart-head' }, h('span', {}, title), h('span', { class: 'load-chart-read' }));
  const read = head.lastChild;
  const wrap = h('div', { class: 'load-chart' }, head);
  if (points.length < 2) { wrap.append(h('p', { class: 'muted load-chart-empty' }, empty)); return wrap; }
  const top = Math.max(max ?? 0, ...points.map((p) => peak(p) ?? value(p) ?? 0)) || 1;
  const x = (i) => (i / (points.length - 1)) * W;
  const y = (v) => H - 2 - ((v || 0) / top) * (H - 6);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(value(p)).toFixed(1)}`).join('');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'load-spark');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', T('{0}: latest {1}, highest {2}', title, fmt(value(points[points.length - 1])), fmt(top)));
  svg.innerHTML = `<path class="load-area" d="${line}L${W},${H}L0,${H}Z"/><path class="load-line" d="${line}"/>`
    + `<line class="load-cursor" x1="0" x2="0" y1="0" y2="${H}" visibility="hidden"/>`;
  const cursor = svg.lastChild;
  const stamp = (p) => `${clock(p.t)} · ${fmt(value(p))}${peak(p) != null && peak(p) > (value(p) || 0) ? T(' (peak {0})', fmt(peak(p))) : ''}`;
  const latest = () => { read.textContent = T('now {0} · top {1}', fmt(value(points[points.length - 1])), fmt(top)); cursor.setAttribute('visibility', 'hidden'); };
  const show = (ev) => {
    const r = svg.getBoundingClientRect();
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((ev.clientX - r.left) / r.width) * (points.length - 1))));
    cursor.setAttribute('x1', x(i)); cursor.setAttribute('x2', x(i)); cursor.setAttribute('visibility', 'visible');
    read.textContent = stamp(points[i]);
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', latest);
  latest();
  wrap.append(svg, h('div', { class: 'load-chart-axis muted' },
    h('span', {}, clock(points[0].t)), h('span', {}, clock(points[points.length - 1].t))));
  return wrap;
}

function sharingSection(L) {
  const out = [h('div', { class: 'load-head' }, h('h3', { class: 'activity-head' }, T('Sharing')),
    segmented([[1, T('Last hour')], [24, T('Last day')]], state.houseHours || 1, async (hours) => {
      state.houseHours = hours; await loadHouse(); if (state.view === 'house') renderHouse();
    }, T('History')))];
  if (!L) { out.push(h('p', { class: 'muted' }, T('Couldn’t read the server’s load.'))); return out; }
  const lim = L.limits || {};

  const rows = [];
  const inet = L.internet || {};
  const upNow = (inet.streams || 0) + (inet.torrents || 0);
  const upMax = lim.uploadMbps ? (lim.uploadMbps * 1e6) / 8 : null;
  rows.push(loadRow(T('Internet upload'), [[inet.streams, null], [inet.torrents, 'is-alt']], upMax,
    T('{0}{1} Mbit/s', fmtMbit(upNow, false), upMax ? T(' of {0}', lim.uploadMbps) : ''),
    T('Lilin streams going out through Cloudflare, plus qBittorrent seeding. Set UPLOAD_MBPS in .env to the connection’s upload speed.')));
  rows.push(h('div', { class: 'load-legend muted' },
    h('span', {}, h('i', { class: 'load-key' }), T('streams {0}', fmtMbit(inet.streams))),
    inet.torrents != null && h('span', {}, h('i', { class: 'load-key is-alt' }), T('torrents {0}{1}', fmtMbit(inet.torrents), inet.torrentLimit ? T(' (capped at {0})', fmtMbit(inet.torrentLimit)) : '')),
    h('span', {}, T('home network {0}', fmtMbit(L.lan?.streams)))));
  if (L.net) {
    const link = lim.linkMbps ? (lim.linkMbps * 1e6) / 8 : null;
    rows.push(loadRow(T('Network card'), [[L.net.up, null]], link,
      T('↑ {0} · ↓ {1}{2} Mbit/s', fmtMbit(L.net.up, false), fmtMbit(L.net.down, false), link ? T(' of {0}', Math.round(lim.linkMbps)) : ''),
      T('Everything the server sends and receives, from every program.')));
  }
  if (L.cpu != null) rows.push(loadRow(T('CPU'), [[L.cpu, null]], 100, T('{0} %{1}', L.cpu, L.lilinCpu != null ? T(' · Lilin {0} %', L.lilinCpu) : '')));
  const g = L.gpu;
  if (g) {
    rows.push(loadRow(T('GPU encoder'), [[g.enc, null]], 100,
      T('{0} % · {1} of {2} encodes{3}', g.enc ?? 0, g.sessions ?? 0, lim.nvencSessions, g.temp != null ? ` · ${g.temp} °C` : ''),
      T('{0}: NVENC is the hardware encoder conversions use. GPU {1} % busy, decoder {2} %.', g.name, g.busy ?? 0, g.dec ?? 0)));
  }
  for (const d of (L.disks || []).filter((x) => x.label).sort((a, b) => (a.label === 'Media' ? -1 : b.label === 'Media' ? 1 : 0))) {
    rows.push(loadRow(/^[A-Z]$/.test(d.drive) ? T('{0} drive {1}:', T(d.label), d.drive) : T('{0} drive {1}', T(d.label), d.drive), [[d.busy, null]], 100, T('{0} % busy · reads {1}/s', d.busy, fmtBytes(d.read)),
      T('Writes {0}/s. A drive near 100 % busy makes streams from it stutter.', fmtBytes(d.write))));
  }
  if (!L.sampled) rows.push(h('p', { class: 'muted load-note' }, T('Machine readings are starting (or only work on Windows and Linux servers); streams and jobs are still counted.')));

  const hist = L.history || [];
  const span = (state.houseHours || 1) === 24 ? T('last day') : T('last hour');
  out.push(h('div', { class: 'house-card' },
    (L.warnings || []).length > 0 && h('ul', { class: 'load-warnings' }, L.warnings.map((w) => h('li', {}, w))),
    rows,
    h('div', { class: 'load-charts' },
      loadChart(T('Internet upload'), hist, {
        value: (p) => (p.inet || 0) + (p.tor || 0), peak: (p) => (p.inetMax != null ? p.inetMax + (p.tor || 0) : null),
        fmt: (v) => fmtMbit(v), empty: T('History builds up a minute at a time ({0}).', span),
      }),
      loadChart('CPU', hist, { value: (p) => p.cpu, peak: (p) => p.cpuMax, max: 100, fmt: (v) => `${Math.round(v || 0)} %`, empty: T('History builds up a minute at a time ({0}).', span) }))));

  const streams = L.streams || [];
  out.push(h('div', { class: 'house-card', 'data-anchor': 'house-streams' },
    h('div', { class: 'house-card-head' }, h('span', { class: 'row-title' }, streams.length ? T('Streaming now · {0}', streams.length) : T('Streaming now')),
      h('span', { class: 'muted house-seen' }, T('checked {0}', clock(L.at)))),
    !streams.length ? h('p', { class: 'muted house-empty' }, T('Nothing is being watched.'))
      : h('ul', { class: 'load-list' }, streams.map((s) => {
        const slow = s.behind;
        return h('li', {},
          h('span', { class: `activity-dot${slow ? ' is-bad' : ' is-on'}`, 'aria-hidden': 'true' }),
          h('div', { class: 'load-item' },
            h('span', { class: 'row-title' }, s.label),
            h('span', { class: 'row-meta' },
              h('span', {}, [s.who, s.device].filter(Boolean).join(' · ')),
              h('span', {}, s.where === 'internet' && s.fromHome ? T('internet (from home, via Cloudflare)') : WHERE[s.where] || s.where),
              h('span', {}, s.waiting ? T('buffered ahead') : T('{0} now', fmtMbit(s.rate))),
              s.speed > 0 && h('span', { title: T('How fast it arrives while being sent: the line’s speed for this viewer') }, T('arrives at {0}', fmtMbit(s.speed))),
              h('span', {}, T('avg {0}', fmtMbit(s.avg))),
              s.needs && h('span', { class: slow ? 'load-bad' : null }, T('file needs {0}', fmtMbit(s.needs))),
              h('span', {}, T('{0} sent · {1}', fmtBytes(s.sent), fmtFor(Date.now() - s.since))))));
      }))));

  const jobs = L.jobs || [];
  out.push(h('div', { class: 'house-card' },
    h('div', { class: 'house-card-head' }, h('span', { class: 'row-title' }, jobs.length ? T('Encoding now · {0}', jobs.length) : T('Encoding now'))),
    !jobs.length ? h('p', { class: 'muted house-empty' }, T('No clip copies, conversions or previews are being made.'))
      : h('ul', { class: 'load-list' }, jobs.map((j) => h('li', {},
        h('span', { class: 'activity-dot is-on', 'aria-hidden': 'true' }),
        h('div', { class: 'load-item' },
          h('span', { class: 'row-title' }, `${j.kind} · ${j.label}`),
          h('span', { class: 'row-meta' },
            j.encoder && h('span', {}, j.encoder),
            h('span', {}, j.cpu != null ? T('CPU {0} %', j.cpu) : T('CPU …')),
            j.mem && h('span', {}, T('RAM {0}', fmtBytes(j.mem))),
            j.percent != null && h('span', {}, `${j.percent} %${j.speed ? ` · ${j.speed}` : ''}`),
            h('span', {}, T('running {0}', fmtFor(Date.now() - j.since))))))))));

  const top = L.top || [];
  if (top.length) {
    out.push(h('div', { class: 'house-card' },
      h('div', { class: 'house-card-head' }, h('span', { class: 'row-title' }, T('Busiest programs'))),
      h('ul', { class: 'load-top' }, top.map((p) => h('li', {},
        h('span', { class: 'house-svc-name' }, p.name), h('span', { class: 'muted' }, T('{0} % CPU{1}{2}', p.cpu, p.mem ? ` · ${fmtBytes(p.mem)}` : '', p.job ? T(' · Lilin job') : '')))))));
  }

  const recent = L.recent || [];
  if (recent.length) {
    out.push(h('details', { class: 'house-card load-recent', open: state.houseRecentOpen || null, ontoggle: (e) => { state.houseRecentOpen = e.currentTarget.open; } },
      h('summary', { class: 'row-title' }, T('Recently finished · {0}', recent.length)),
      h('ul', { class: 'load-list' }, recent.map((r) => h('li', {},
        h('span', { class: `activity-dot${r.type === 'job' && r.ok === false ? ' is-bad' : ''}`, 'aria-hidden': 'true' }),
        h('div', { class: 'load-item' },
          h('span', { class: 'row-title' }, r.type === 'job' ? `${r.kind} · ${r.label}` : r.label),
          h('span', { class: 'row-meta' },
            h('span', {}, `${clock(r.start)}–${clock(r.end)} (${fmtFor(r.end - r.start)})`),
            r.type === 'stream' && h('span', {}, `${r.who} · ${WHERE[r.where] || r.where}`),
            r.type === 'stream' && h('span', {}, T('avg {0} · peak {1}{2}', fmtMbit(r.avg), fmtMbit(r.peak), r.needs ? T(' · needs {0}', fmtMbit(r.needs)) : '')),
            r.type === 'stream' && h('span', {}, T('{0} sent', fmtBytes(r.sent))),
            r.type === 'job' && r.encoder && h('span', {}, r.encoder),
            r.type === 'job' && r.cpu != null && h('span', {}, T('CPU avg {0} %{1}', r.cpu, r.peak ? T(', peak {0} %', r.peak) : '')),
            r.type === 'job' && r.ok === false && h('span', { class: 'load-bad' }, T('failed')))))))));
  }
  return out;
}

function meter(used, size) {
  const pct = size ? Math.round((100 * used) / size) : 0;
  return h('span', { class: `meter${pct >= 90 ? ' is-full' : ''}`, title: T('{0} % used', pct) }, h('i', { style: `width:${pct}%` }));
}
const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return T('just now');
  if (s < 5400) return T('{0} min ago', Math.round(s / 60));
  if (s < 129600) return T('{0} h ago', Math.round(s / 3600));
  return T('{0} days ago', Math.round(s / 86400));
};
const upFor = (secs) => (secs >= 86400 ? T('up {0} d {1} h', Math.floor(secs / 86400), Math.floor((secs % 86400) / 3600)) : T('up {0} h {1} min', Math.floor(secs / 3600), Math.floor((secs % 3600) / 60)));
function diskRows(disks, label = (d) => (d.label ? T(d.label) : d.mount)) {
  return disks.map((d) => h('div', { class: 'house-disk' },
    h('span', { class: 'house-disk-name' }, label(d)),
    meter(d.used, d.size),
    h('span', { class: 'house-disk-free' }, T('{0} free', fmtBytes(d.size - d.used))),
    pulseUI.forecastNote(d.forecast))); // pulse: "Full in about 23 days at this week's rate"
}

// ---------- house (owners) ----------
// The House tab: the owner's tools as tiles, each opening its own page (#house/<tool>). Machines is what the House
// tab used to show (server, VPN, sharing, power, machines); Notes and Game clips keep their own views; People, Ideas
// and Server rules came out of Settings. setHouseDot(n) lights the tab.
function houseLive() { return state.view === 'house' && (!state.sub || state.sub === 'machines' || state.sub === 'screen-time') && !(!state.sub && houseHub.arranging()); }
function setHouseDot(n) { const dot = $('.tab[data-view="house"] .tab-dot'); dot.hidden = !n; dot.textContent = n > 9 ? '9+' : n ? String(n) : ''; }
function renderHouse() {
  const body = $('#house-body');
  const sub = state.view === 'house' ? state.sub : null;
  $('#house-heading').textContent = sub ? T(ROUTES[`house/${sub}`].label) : T('House');
  $('#house-heading').dataset.kick = sub ? `04 · ${T('House')} / ${T(ROUTES[`house/${sub}`].label)}` : `04 · ${T('House')}`;
  const filter = filterField('house', T('Filter machines'), renderHouse);
  filter.hidden = sub !== 'machines';
  if (!sub) { renderHouseHub(body); return; }
  if (sub === 'screen-time') { body.replaceChildren(...screenTimeView()); return; }
  if (sub === 'people') { body.replaceChildren(...[peopleReadout(), ...settingsGroups(peopleSettings(), T('People'))].filter(Boolean)); return; }
  if (sub === 'storage') { body.replaceChildren(...storagePage()); return; }
  if (sub === 'pulse') { body.replaceChildren(...pulseUI.page()); return; } // pulse: playback health
  if (sub === 'rules') { body.replaceChildren(...settingsGroups(ownerSettings(), T('Server rules'))); return; }
  if (sub === 'ideas') {
    body.replaceChildren(...settingsGroups(ideaInbox(), T('Feedback')));
    if (ideasView.jump) { ideasView.jump = false; requestAnimationFrame(() => $('[data-anchor="idea-inbox"]')?.scrollIntoView({ block: 'start' })); }
    return;
  }
  renderMachines(body);
}
// House → Needs you: what's waiting for the owner, at most three rows (the machines' alerts, new ideas, downloads
// that need a look). The House tab's dot lights while any is there; the rows hide when nothing waits.
function houseNeeds() {
  if (!state.status?.admin) return [];
  const out = [];
  for (const issue of (state.house?.issues || []).slice(0, 2)) out.push({ label: issue, meta: T('Machines'), run: () => setView('house/machines') });
  const ideas = (ideasView.all || []).filter((i) => i.status === 'new').length + scoutWaiting(ideasView.scout);
  if (ideas) out.push({ route: 'house/ideas', label: T('New feedback'), meta: T('Ideas and bugs people sent you'), count: ideas, run: () => setView('house/ideas') });
  const stuck = state.downloads.filter(transferAttention);
  if (stuck.length) out.push({ label: T('Downloads need attention'), meta: stuck.slice(0, 2).map((d) => d.canonicalTitle || d.title || d.name).join(', '),
    count: stuck.length, route: 'house/downloads', run: () => setView('house/downloads') });
  return out.slice(0, 3);
}
function updateHouseDot() { if (state.status?.admin) setHouseDot(houseNeeds().length); }
// The landing: Needs you, a tile per tool with one live line, then the machines themselves (status, server, VPN,
// sharing, power, every machine). A count on a tile means something there wants doing.
function renderHouseHub(body) {
  const needs = houseNeeds();
  setHouseDot(needs.length);
  const stuck = state.downloads.filter(transferAttention).length;
  const active = state.downloads.filter((d) => !d.done).length;
  const newIdeas = ideasView.loaded ? (ideasView.all || []).filter((i) => i.status === 'new').length + scoutWaiting(ideasView.scout) : 0;
  const tools = [
    ...['house/activity', 'house/pulse', 'house/notes', 'house/clips', 'house/editor', 'house/people', 'house/ideas'].filter((id) => allowedRoute(id, state.me, state.status)).map((id) => ({ route: id, run: () => setView(id) })),
    { route: 'house/downloads', line: stuck ? T('Needs attention') : active ? T('Downloading · {0}', plural(active, 'download')) : T('What’s downloading, and what needs a look'),
      count: stuck, run: () => setView('house/downloads') },
    ...['house/storage'].filter((id) => allowedRoute(id, state.me, state.status)).map((id) => ({ route: id, run: () => setView(id) })),
    ...(liveOn() ? [{ key: 'channels', label: T('Your channels'), line: T('What plays on Live'), run: (e) => PLACE_ACTIONS.channels(e.currentTarget) }] : []),
    ...['house/rules', 'house/screen-time'].filter((id) => allowedRoute(id, state.me, state.status)).map((id) => ({ route: id, run: () => setView(id) })),
  ].map((t) => ({ ...t, key: t.key || t.route, label: t.label || T(ROUTES[t.route].label) }));
  // The Media drive (else the first) on the Storage tile: what's free, and when it fills at this week's rate.
  const drive = (state.house?.server?.disks || []).find((d) => d.label === 'Media') || state.house?.server?.disks?.[0];
  const storageLine = drive && (drive.forecast?.state === 'filling' && drive.forecast.days < 60
    ? T('{0} free · full in about {1} days', fmtBytes(drive.size - drive.used), Math.max(1, Math.round(drive.forecast.days)))
    : T('{0} free', fmtBytes(drive.size - drive.used)));
  const lines = {
    'house/activity': houseHub.toolLine('house/activity') || T('Who watched what, and when'),
    'house/pulse': pulseUI.line() || T('How playback went for everyone'),
    'house/notes': T('Notes to yourself, with files and reminders'),
    'house/clips': state.clips?.clips ? plural(state.clips.clips.length, 'clip') : T('Clips from your desktop, ready to trim and share'),
    'house/editor': T('Cut clips together for any screen, with music'),
    'house/people': houseHub.toolLine('house/people') || T('Who uses Lilin and what they may do'),
    'house/storage': storageLine || T('Who downloaded what, and what to delete'),
    'house/ideas': newIdeas ? T('{0} new', newIdeas) : T('Ideas and bugs people sent you'),
    'house/rules': T('Announcements, new people, clean-up'),
    'house/screen-time': T('Time on your devices'),
  };
  const counts = { 'house/ideas': newIdeas };
  const tile = ({ label, line, run, route, key, count }, i, cls = '') => h('button', { type: 'button', class: `tool${cls ? ` ${cls}` : ''}`, 'data-route': route || null, 'data-key': key, onclick: run },
    h('span', { class: 'tool-top', 'aria-hidden': 'true' }, document.documentElement.dataset.skin === 'phase' && h('span', { class: 'tool-ix' }, String(i + 1).padStart(2, '0')), houseGlyph(key)),
    h('span', { class: 'set-label' }, label), h('span', { class: 'set-hint' }, line || lines[route]),
    (count ?? counts[route]) ? h('b', { class: 'tab-badge' }, String(count ?? counts[route])) : null);
  // Tools first (ebi 12-20: "put tools higher up"), then the house card and the machines card: one column on phones,
  // side by side at the same height on wide screens (house-hub.css).
  body.replaceChildren(...[
    houseReadout(),
    needs.length > 0 && h('section', { class: 'house-needs', 'aria-labelledby': 'house-needs-head' }, h('h3', { class: 'set-head', id: 'house-needs-head' }, T('Needs you')),
      h('div', { class: 'set-stack' }, needs.map((n) => navRow(n)))),
    h('div', { class: 'hub-grid' }, ...[
      houseHub.toolsSection(tools, tile, houseGlyph),
      houseHub.homeCard(),
      machinesGlance()].filter(Boolean))].filter(Boolean));
  // On now, Since you looked and the live tile lines read Activity (every 30 s at most while the hub is open).
  houseHub.load().then((fresh) => { if (fresh && state.view === 'house' && !state.sub && !houseHub.arranging()) renderHouse(); });
  // New ideas count here and in the dot: the inbox is read once the hub is open.
  if (!ideasView.loaded && !ideasView.loading) loadIdeas().then(() => { if (state.view === 'house' && !state.sub) renderHouse(); else updateHouseDot(); });
}
// Line glyphs for the House tiles (24 px grid, drawn with currentColor strokes like the ⋯ menu's).
const HOUSE_GLYPHS = {
  'house/activity': '<path d="M2 12h4l2.5-6 4 12 3-9 2 3H22"/>',
  'house/pulse': '<path d="M3 20V10M7.5 20v-6M12 20V4M16.5 20v-9M21 20v-5"/>',
  'house/notes': '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 11h7M9 15h7M9 19h4"/>',
  'house/clips': '<rect x="3" y="5" width="18" height="14"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  'house/editor': '<rect x="3" y="3.5" width="18" height="11" rx="1.5"/><path d="m10 6.5 4.5 2.5-4.5 2.5z"/><path d="M3 18.5h18M6 16.5v4M11 16.5v4M18 16.5v4"/>',
  'house/people': '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.6 3-5.6 6-5.6s5.4 2 6 5.6"/><path d="M15.5 4.9a3.2 3.2 0 0 1 0 6.2M17.5 14.7c1.9.7 3.1 2.5 3.5 5.3"/>',
  'house/ideas': '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.3 1 2.2h5.2c0-.9.4-1.7 1-2.2A6 6 0 0 0 12 3z"/>',
  'house/downloads': '<path d="M12 3v11M7.5 9.5 12 14l4.5-4.5"/><path d="M3 15v5h18v-5"/>',
  'house/storage': '<ellipse cx="12" cy="5.5" rx="8" ry="2.5"/><path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5"/>',
  channels: '<circle cx="12" cy="12" r="1.6"/><path d="M8.2 15.8a5.4 5.4 0 0 1 0-7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.4 18.6a9.3 9.3 0 0 1 0-13.2M18.6 5.4a9.3 9.3 0 0 1 0 13.2"/>',
  'house/rules': '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  'house/screen-time': '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9"/>',
  'house/machines': '<rect x="4" y="3" width="16" height="7"/><rect x="4" y="14" width="16" height="7"/><path d="M8 6.5h.01M8 17.5h.01M12 6.5h5M12 17.5h5"/>',
};
const houseGlyph = (key) => { const s = h('span', { class: 'tool-glyph' }); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${HOUSE_GLYPHS[key] || HOUSE_GLYPHS['house/machines']}</svg>`; return s; };
// The readout at the top of House and Machines: a lamp and the house's state, when it was checked, and four
// counters (machines answering, downloads running, streams going out, new ideas). Machines lists what's wrong.
function houseReadout() {
  const r = state.house;
  if (!r) return state.houseError ? null : h('div', { class: 'hx-read is-wait' }, h('div', { class: 'hx-state' }, h('span', { class: 'hx-kick' }, T('Checking…'))));
  const bad = r.issues.length;
  const up = r.machines.filter((m) => !m.away).length;
  const ideas = ideasView.loaded ? (ideasView.all || []).filter((i) => i.status === 'new').length + scoutWaiting(ideasView.scout) : null;
  // route: a page to open, or a function (Streams scrolls to "Streaming now" further down the same page).
  const cell = (n, label, hot, route) => h(route ? 'button' : 'div', { class: `hx-cell${hot ? ' is-hot' : ''}`, type: route ? 'button' : null, onclick: route ? (typeof route === 'function' ? route : () => setView(route)) : null },
    h('b', {}, n == null ? '·' : String(n)), h('small', {}, label));
  const streams = state.houseLoad ? (state.houseLoad.streams || []).length : null;
  const toStreams = async () => {
    if (state.sub !== 'machines') await setView('house/machines');
    requestAnimationFrame(() => $('[data-anchor="house-streams"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  return h('div', { class: `hx-read${bad ? ' has-issues' : ''}` },
    h('div', { class: 'hx-state' },
      h('span', { class: 'hx-kick' }, h('i', { class: 'hx-lamp', 'aria-hidden': 'true' }), T('Status')),
      h('strong', { class: 'hx-word' }, bad ? (bad === 1 ? T('1 thing needs a look') : T('{0} things need a look', bad)) : T('Everything’s fine')),
      h('span', { class: 'hx-sub' }, T('checked {0}', clock(r.checkedAt)))),
    h('div', { class: 'hx-cells' },
      cell(r.agents ? `${up}/${r.machines.length}` : '–', T('Machines'), r.agents && up < r.machines.length, state.sub ? null : 'house/machines'),
      cell(state.downloads.filter((d) => !d.done).length, T('Downloads'), state.downloads.some(transferAttention), 'house/downloads'),
      cell(streams, T('Streams'), false, streams ? toStreams : null),
      allowedRoute('house/ideas', state.me, state.status) && cell(ideas, T('Feedback'), ideas > 0, 'house/ideas')),
    state.sub === 'machines' && bad > 0 && h('ul', { class: 'hx-issues' }, r.issues.map((i) => h('li', {}, i))));
}

// House → Machines: the server, VPN, sharing, power and every machine.
function renderMachines(body) { body.replaceChildren(houseReadout(), ...machinesContent()); }
// Two columns on wide screens: the server, VPN, power and machines on the left, sharing (streams, encodes) on the right.
function machinesContent() {
  if (state.houseError) return [notice(T('Couldn’t check the house'), state.houseError, () => loadHouse().then(renderHouse))];
  const r = state.house;
  if (!r) return [h('p', { class: 'muted' }, T('Checking…'))];
  const q = state.sub === 'machines' ? norm(pageFilters.house) : '';
  const out = [];
  const share = [];

  const sv = r.server;
  if (!q || norm(`server ${sv.name}`).includes(q)) {
    out.push(h('h3', { class: 'activity-head' }, T('Server')));
    out.push(h('div', { class: 'house-card' },
      h('div', { class: 'house-card-head' },
        h('span', { class: 'row-title' }, sv.name),
        h('span', { class: 'row-meta' }, h('span', {}, upFor(sv.uptime)), sv.cpu != null && h('span', {}, T('CPU {0} %', sv.cpu)),
          h('span', {}, T('RAM {0} / {1}', fmtBytes(sv.mem.total - sv.mem.avail), fmtBytes(sv.mem.total))))),
      diskRows(sv.disks),
      h('ul', { class: 'house-services' }, sv.services.map((x) => h('li', {},
        h('span', { class: `activity-dot${x.ok ? ' is-on' : ' is-bad'}`, 'aria-hidden': 'true' }),
        h('span', { class: 'house-svc-name' }, x.name), h('span', { class: 'muted' }, x.detail))))));
  }

  if (!q || norm(`vpn mullvad tunnel torrent ${r.machines.map((m) => m.host).join(' ')}`).includes(q)) {
    const card = vpnCard(r);
    if (card) out.push(h('h3', { class: 'activity-head' }, T('VPN')), card);
  }

  if (!q || norm('sharing streams streaming encoding upload cpu gpu').includes(q)) share.push(...sharingSection(state.houseLoad));

  const powered = (r.power || []).filter((pw) => !q || norm(`power ${pw.host} ${pw.entries.map((e) => e.label).join(' ')}`).includes(q));
  if (powered.length) {
    out.push(h('h3', { class: 'activity-head' }, T('Power')));
    for (const pw of powered) out.push(powerCard(pw));
  }

  out.push(h('h3', { class: 'activity-head' }, T('Machines')));
  const machines = r.machines.filter((m) => !q || norm(`${m.host} ${m.kind} ${m.os}`).includes(q));
  if (!r.agents) out.push(h('p', { class: 'muted' }, T('Set HOUSE_TOKEN in .env and run agents/lilin-house on each machine to see them here.')));
  else if (!machines.length) out.push(h('p', { class: 'muted' }, q ? T('Nothing matches.') : T('No machine has reported yet.')));
  for (const m of machines) {
    const meta = [m.kind, m.os, m.kernel, m.uptime != null && upFor(m.uptime),
      m.battery && T('battery {0} %{1}', m.battery.pct, m.battery.status && m.battery.status !== 'Unknown' ? ` (${m.battery.status.toLowerCase()})` : ''),
      m.updates ? T('{0} updates', m.updates) : m.updates === 0 && T('up to date'),
      m.secureBoot != null && T('Secure Boot {0}', m.secureBoot ? 'on' : 'OFF'),
      m.lastBackup ? T('backup {0}', ago(m.lastBackup * 1000)) : T('no backups')].filter(Boolean);
    out.push(h('div', { class: `house-card${m.away ? ' is-away' : ''}` },
      h('div', { class: 'house-card-head' },
        h('span', { class: `activity-dot${m.away ? '' : m.issues.length ? ' is-bad' : ' is-on'}`, 'aria-hidden': 'true' }),
        h('span', { class: 'row-title' }, m.host),
        h('span', { class: 'muted house-seen' }, m.away ? T('away · last seen {0}', ago(m.at)) : T('reported {0}', ago(m.at)))),
      h('div', { class: 'row-meta' }, meta.map((t) => h('span', {}, t))),
      diskRows(m.disks, (d) => d.mount),
      m.failed.length > 0 && h('p', { class: 'house-failed' }, T('Failed: {0}', m.failed.join(', ')))));
  }
  if (!share.length) return out;
  return [h('div', { class: 'mx-cols' }, h('div', { class: 'mx-col' }, ...out), h('div', { class: 'mx-col mx-share' }, ...share))];
}

// The hub's machines at a glance, as a card: one line each for the server, the torrent VPN, sharing and every machine,
// with a lamp. Everything opens House → Machines, where the full readings, charts and power buttons are.
function machinesGlance() {
  const r = state.house;
  const L = state.houseLoad;
  const open = () => setView('house/machines');
  const bad = r?.issues?.length || 0;
  const card = (sub, ...kids) => h('section', { class: `hub-card hub-mach${bad ? ' has-issues' : ''}`, 'aria-labelledby': 'hub-mach-head' },
    h('div', { class: 'hub-card-head' },
      h('div', { class: 'hub-card-titles' }, h('h3', { class: 'hub-card-title', id: 'hub-mach-head' }, T('Machines')), h('span', { class: 'hub-card-sub' }, sub))),
    ...kids,
    h('div', { class: 'hub-card-foot' }, h('button', { type: 'button', class: 'hub-foot-btn', onclick: open }, h('span', {}, T('Open Machines')), h('i', { class: 'lrow-chev', 'aria-hidden': 'true' }))));
  if (state.houseError) return card(T('Couldn’t check the house'));
  if (!r) return card(T('Checking…'));
  const row = (lamp, name, line, extra = null) => h('button', { type: 'button', class: 'hub-mrow', onclick: open },
    h('span', { class: `activity-dot${lamp === 'on' ? ' is-on' : lamp === 'bad' ? ' is-bad' : ''}`, 'aria-hidden': 'true' }),
    h('span', { class: 'hub-mrow-name' }, name),
    h('span', { class: 'hub-mrow-line' }, line),
    extra);
  const rows = [];
  const sv = r.server;
  const drive = (sv.disks || []).find((d) => d.label === 'Media') || sv.disks?.[0];
  const svBad = sv.services.some((x) => !x.ok) || (sv.disks || []).some((d) => d.size && d.used / d.size >= 0.9);
  rows.push(row(svBad ? 'bad' : 'on', sv.name,
    [upFor(sv.uptime), sv.cpu != null && T('CPU {0} %', sv.cpu), drive && T('{0} free', fmtBytes(drive.size - drive.used))].filter(Boolean).join(' · '),
    drive && meter(drive.used, drive.size)));
  if (sv.vpn) rows.push(row(!sv.vpn.ok ? 'bad' : sv.vpn.tunnel === 'up' ? 'on' : '', T('Torrent VPN'),
    sv.vpn.tunnel === 'up' ? (sv.vpn.city || relayCity(sv.vpn.relay) ? T('Tunnel up · {0}', sv.vpn.city || relayCity(sv.vpn.relay)) : T('Tunnel up')) : T('Tunnel DOWN · torrents fenced in by the kill switch')));
  if (L) {
    const up = (L.internet?.streams || 0) + (L.internet?.torrents || 0);
    const streams = (L.streams || []).length, jobs = (L.jobs || []).length;
    rows.push(row(streams || jobs ? 'on' : '', T('Sharing'), [
      L.limits?.uploadMbps ? T('{0} of {1} Mbit/s up', fmtMbit(up, false), L.limits.uploadMbps) : T('{0} up', fmtMbit(up)),
      streams ? plural(streams, 'stream') : T('no streams'),
      jobs ? plural(jobs, 'encode') : null].filter(Boolean).join(' · ')));
  }
  for (const m of r.machines) {
    rows.push(row(m.away ? '' : m.issues.length ? 'bad' : 'on', m.host, m.away
      ? T('away · last seen {0}', ago(m.at))
      : [m.kind, stripHost(m.issues[0], m.host) || (m.updates ? T('{0} updates', m.updates) : m.updates === 0 && T('up to date')),
        m.battery && T('battery {0} %', m.battery.pct)].filter(Boolean).join(' · ')));
  }
  // Dual-boot machines that are off (or in Windows) don't report: they still get a line.
  for (const pw of r.power || []) {
    if (r.machines.some((m) => m.host === pw.host)) continue;
    rows.push(row(pw.on ? 'on' : '', pw.host, pw.on ? T('On · {0}', pw.os || 'Linux') : T('Off, or in Windows')));
  }
  const sub = bad ? (bad === 1 ? T('1 thing needs a look') : T('{0} things need a look', bad)) : T('Everything’s fine · checked {0}', clock(r.checkedAt));
  return card(sub, h('div', { class: 'hub-mrows' }, rows));
}
// "magi: failed services …" on magi's own line: the name is already there.
const stripHost = (line, host) => (line && line.startsWith(`${host}: `) ? line.slice(host.length + 2) : line);
// A VPN relay's city for one line: "AirVPN_SE-Stockholm_Formosa_UDP-1637-Entry3" → "Stockholm" (null when it can't tell).
const relayCity = (relay) => /(?:^|[_\s-])[A-Z]{2}-([A-Z][a-z]+(?:[A-Z][a-z]+)?)/.exec(String(relay || ''))?.[1] || null;

// VPN: the server's torrent tunnel (only qBittorrent uses it) and the Mullvad app on each machine.
// One row each: up/down dot, where it exits, then leaks, drops and watchdog problems underneath.
function vpnCard(r) {
  const when = (ms) => (Date.now() - ms < 86400000 ? clock(ms) : new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' }));
  const where = (v) => [v.city, v.relay, v.exitIp].filter(Boolean).join(' · ');
  const rows = [];
  const sv = r.server.vpn;
  if (sv) {
    rows.push({
      name: `${r.server.name} · torrents`, ok: sv.ok, on: sv.tunnel === 'up',
      text: sv.tunnel === 'up' ? T('Tunnel up · {0}', where(sv) || T('checking exit')) : T('Tunnel DOWN · torrents fenced in by the kill switch'),
      notes: [
        sv.torrentIp && T('qBittorrent public address {0}', sv.torrentIp),
        sv.mullvadExit === false && T('exit isn’t a Mullvad address'),
        sv.lastDropAt && T('last drop {0}', when(sv.lastDropAt)),
        sv.lastLeakAt && T('last leak alarm {0}', when(sv.lastLeakAt)),
      ].filter(Boolean),
      problems: sv.problems,
    });
  }
  for (const m of r.machines) {
    const v = m.vpn;
    if (!v) continue;
    const on = v.state === 'connected';
    rows.push({
      name: m.host, ok: v.state !== 'error' && v.mullvadExit !== false, on: on && !m.away, away: m.away,
      text: on ? T('Connected · {0}', where(v)) : v.state === 'error' ? T('Blocked (error state)') : v.state === 'connecting' ? T('Connecting…') : T('Disconnected'),
      notes: [
        v.lockdown != null && T('lockdown {0}', v.lockdown ? 'on' : 'off'),
        v.lastDrop && T('last drop {0}', when(v.lastDrop * 1000)),
        m.away && T('away · last seen {0}', ago(m.at)),
      ].filter(Boolean),
      problems: [v.error, v.mullvadExit === false && on && T('exit isn’t a Mullvad address')].filter(Boolean),
    });
  }
  if (!rows.length) return null;
  return h('div', { class: 'house-card vpn-card' },
    h('ul', { class: 'house-services' }, rows.map((x) => h('li', { class: 'vpn-row' },
      h('span', { class: `activity-dot${x.away ? '' : !x.ok ? ' is-bad' : x.on ? ' is-on' : ''}`, 'aria-hidden': 'true' }),
      h('div', { class: 'vpn-main' },
        h('div', {}, h('span', { class: 'house-svc-name' }, x.name), ' ', h('span', { class: 'muted' }, x.text)),
        x.notes.length > 0 && h('div', { class: 'row-meta' }, x.notes.map((t) => h('span', {}, t))),
        x.problems.map((p) => h('p', { class: 'house-failed' }, p)))))));
}

// Wake a dual-boot machine into the system you pick, or restart it into another one (house.js,
// "power"). Waking into Windows boots Linux first, which hands over to Windows within a few seconds.
function powerCard(pw) {
  const p = pw.pending;
  const status = p
    ? (p.action === 'wake' ? T('Waking up{0}…', p.label ? T(' into {0}', p.label) : '') : T('Restarting{0}…', p.label ? T(' into {0}', p.label) : ''))
    : pw.on ? T('On · {0}', pw.os || 'Linux') : T('Off, or in Windows');
  const sub = !pw.on && !p && (pw.last?.entry && pw.last.at > pw.seen - 120000
    ? T('Last started into {0} from Lilin {1}', pw.last.label, ago(pw.last.at))
    : T('Linux last answered {0}', ago(pw.seen)));
  const linuxFirst = [...pw.entries].sort((a, b) => (a.os === 'linux' ? 0 : 1) - (b.os === 'linux' ? 0 : 1));
  let buttons;
  if (pw.on) {
    // restarting is disruptive (a game might be running): two taps, like deleting a clip
    const sure = (label, entry) => h('button', {
      type: 'button', class: 'retry', disabled: Boolean(p),
      onclick: (e) => {
        const b = e.currentTarget;
        if (b.dataset.sure) { doPower(pw.host, 'restart', entry, b); return; }
        b.dataset.sure = '1';
        b.classList.add('is-sure');
        b.textContent = T('Tap again to restart');
        setTimeout(() => { if (b.isConnected && !b.disabled) { delete b.dataset.sure; b.classList.remove('is-sure'); b.textContent = label; } }, 4000);
      },
    }, label);
    buttons = [...linuxFirst.filter((e) => !e.current).map((e) => sure(T('Restart into {0}', e.label), e.title)), sure(T('Restart'), null)];
  } else {
    buttons = linuxFirst.map((e) => h('button', {
      type: 'button', class: `retry${e.os === 'linux' ? ' is-primary' : ''}`, disabled: !pw.canWake || p?.action === 'wake',
      onclick: (ev) => doPower(pw.host, 'wake', e.title, ev.currentTarget),
    }, T('Start {0}', e.label)));
    if (!buttons.length) buttons = [h('button', { type: 'button', class: 'retry is-primary', disabled: !pw.canWake, onclick: (ev) => doPower(pw.host, 'wake', null, ev.currentTarget) }, T('Turn on'))];
  }
  return h('div', { class: 'house-card power-card' },
    h('div', { class: 'house-card-head' },
      h('span', { class: `activity-dot${pw.on ? ' is-on' : ''}`, 'aria-hidden': 'true' }),
      h('span', { class: 'row-title' }, pw.host),
      h('span', { class: 'muted house-seen' }, status)),
    sub && h('p', { class: 'muted power-sub' }, sub),
    h('div', { class: 'power-actions' }, buttons),
    pw.notes.map((n) => h('p', { class: 'house-failed' }, n)));
}

async function doPower(host, action, entry, btn) {
  btn.disabled = true;
  try {
    const r = await api('/api/house/power', jsonPost({ host, action, entry }));
    toast(r.message);
  } catch (err) { toast(err.message); }
  await loadHouse();
  if (state.view === 'house') renderHouse();
}

// ---------- house → screen time (screentime.js) ----------
// iPhone-style Screen Time from the `screentime` daemon on each machine: a day with hourly bars,
// or a week with the daily average, plus most used apps, pickups and the longest session.
const ST_COLORS = ['social', 'games', 'entertainment', 'web', 'development', 'productivity', 'creativity', 'education', 'utilities'];
const stColor = (category) => {
  const key = String(category || '').toLowerCase().split(/[^a-z]/)[0];
  return ST_COLORS.includes(key) ? `st-c-${key}` : 'st-c-other';
};
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const shiftDate = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return localDate(d); };
const stDate = (date, opts) => new Date(`${date}T12:00:00`).toLocaleDateString(langTag, opts);
function fmtDur(s) {
  s = Math.round(s || 0);
  if (!s) return '0m';
  if (s < 60) return '<1m';
  const hrs = Math.floor(s / 3600), min = Math.floor((s % 3600) / 60);
  return hrs ? `${hrs}h ${pad2(min)}m` : `${min}m`;
}

const HOUR_AXIS = Array.from({ length: 24 }, (_, i) => (i % 6 ? null : pad2(i)));
// Gridline labels like iOS: 30m, 60m, 1h 30m, 4h
const stAxisLabel = (s) => (s <= 3600 ? `${Math.round(s / 60)}m` : s % 3600 ? fmtDur(s) : `${s / 3600}h`);

async function loadScreenTime() {
  const st = (state.st ||= { view: 'day', list: 'apps' });
  const q = new URLSearchParams({ today: localDate() });
  if (st.device) q.set('device', st.device);
  if (st.date) q.set('date', st.date);
  try { st.data = await api(`/api/house/screentime?${q}`); st.error = null; } catch (err) { st.error = err.message; }
}

async function stPick(changes) {
  Object.assign(state.st, changes);
  await loadScreenTime();
  if (state.view === 'house') renderHouse();
}

// Top three categories get their colour; everything else is "Other", like iOS.
function stLeaders(categories) {
  return (categories || []).filter((c) => c.name !== 'Other').slice(0, 3).map((c) => c.name);
}

// Stacked bars as plain elements (themeable with CSS). cols: [{ label, title, parts: {cat: s}, total, onclick? }]
function stChart(cols, { top, gridLabel, midLabel, avg, axis, label, leaders }) {
  const chart = h('div', { class: `st-chart${cols.length > 7 ? ' is-hourly' : ''}`, role: 'img', 'aria-label': label });
  const plot = h('div', { class: 'st-plot' },
    h('i', { class: 'st-gridline is-top' }, h('span', {}, gridLabel)),
    h('i', { class: 'st-gridline is-mid' }, midLabel && h('span', {}, midLabel)),
    avg != null && avg > 0 && h('i', { class: 'st-avg', style: `bottom:${Math.min(100, (100 * avg) / top)}%` }, h('span', {}, T('avg'))));
  for (const c of cols) {
    const segs = [];
    let other = c.total || 0;
    for (const name of leaders) {
      const v = c.parts[name] || 0;
      if (v > 0) { segs.push(h('i', { class: stColor(name), style: `height:${(100 * v) / (c.total || 1)}%` })); other -= v; }
    }
    if (other > 1) segs.push(h('i', { class: 'st-c-other', style: `height:${(100 * other) / (c.total || 1)}%` }));
    const height = c.total ? Math.max(2, Math.min(100, (100 * c.total) / top)) : 0;
    const bar = h(c.onclick ? 'button' : 'span', {
      class: `st-col${c.current ? ' is-current' : ''}`, title: c.title, type: c.onclick ? 'button' : null, onclick: c.onclick,
      'aria-label': c.onclick ? c.title : null,
    }, h('span', { class: 'st-stack', style: `height:${height}%` }, segs.reverse()));
    plot.append(bar);
  }
  chart.append(plot, h('div', { class: 'st-axis muted' }, axis.map((t) => h('span', {}, t || ''))));
  return chart;
}

function stLegend(categories, leaders) {
  const rows = leaders.map((name) => [name, categories.find((c) => c.name === name)?.seconds || 0]);
  return h('div', { class: 'st-legend' }, rows.map(([name, s]) =>
    h('span', {}, h('i', { class: `st-dot ${stColor(name)}` }), h('b', {}, name), ` ${fmtDur(s)}`)));
}

function stMostUsed(apps, categories) {
  const st = state.st;
  const showApps = st.list !== 'categories';
  const items = showApps ? apps : categories.map((c) => ({ name: c.name, category: c.name, seconds: c.seconds }));
  const best = items[0]?.seconds || 1;
  const shown = st.more ? items : items.slice(0, 8);
  return h('section', { class: 'st-card' },
    h('div', { class: 'st-card-head' }, h('h4', {}, T('Most used')),
      segmented([['apps', T('Apps')], ['categories', T('Categories')]], showApps ? 'apps' : 'categories', (list) => { st.list = list; st.more = false; renderHouse(); }, T('Most used by'))),
    items.length ? h('ol', { class: 'st-apps' }, shown.map((a) => h('li', {},
      h('span', { class: `st-icon ${stColor(a.category)}`, 'aria-hidden': 'true' }, (a.name || '?').trim().charAt(0).toUpperCase()),
      h('span', { class: 'st-app-main' },
        h('span', { class: 'st-app-line' }, h('span', { class: 'st-app-name' }, a.name), h('span', { class: 'st-app-time' }, fmtDur(a.seconds))),
        h('span', { class: 'st-app-bar' }, h('i', { class: stColor(a.category), style: `width:${Math.max(1.5, (100 * a.seconds) / best)}%` })),
        showApps && h('span', { class: 'st-app-cat muted' }, a.category)))))
      : h('p', { class: 'muted' }, T('Nothing used yet.')),
    items.length > 8 && h('button', { type: 'button', class: 'st-more', onclick: () => { st.more = !st.more; renderHouse(); } }, st.more ? T('Show less') : T('Show {0} more', items.length - 8)));
}

function stDayView(D) {
  const s = D.day;
  const out = [];
  if (!s) {
    out.push(h('section', { class: 'st-card st-hero' }, h('p', { class: 'st-eyebrow' }, T('Screen time')), h('p', { class: 'st-big' }, '0m'),
      h('p', { class: 'muted' }, D.date === localDate() ? T('Nothing yet today on this device.') : T('Nothing recorded this day.'))));
    return out;
  }
  const leaders = stLeaders(s.categories);
  const peak = Math.max(0, ...s.hourly.map((x) => x.seconds));
  const top = Math.max(3600, Math.ceil(peak / 1800) * 1800);
  const avg = D.week?.average;
  const diff = avg ? Math.round((100 * (s.total - avg)) / avg) : null;
  out.push(h('section', { class: 'st-card st-hero' },
    h('p', { class: 'st-eyebrow' }, T('Screen time')),
    h('div', { class: 'st-big-row' }, h('p', { class: 'st-big' }, fmtDur(s.total)),
      diff != null && D.week.days.filter((d) => d.total != null).length > 1 && h('span', { class: 'st-pill' },
        T('{0} {1}% {2} this week’s average', diff > 0 ? '↑' : diff < 0 ? '↓' : '=', Math.abs(diff), diff >= 0 ? T('above') : T('below')))),
    stChart(s.hourly.map((x, i) => ({ total: x.seconds, parts: x.categories, title: `${pad2(i)}:00 · ${fmtDur(x.seconds)}` })), {
      top, gridLabel: stAxisLabel(top), midLabel: stAxisLabel(top / 2), axis: HOUR_AXIS, leaders,
      label: T('Screen time by hour: {0} in total, busiest hour {1}', fmtDur(s.total), fmtDur(peak)),
    }),
    stLegend(s.categories, leaders),
    h('p', { class: 'st-updated muted' }, `${s.complete ? T('Complete day') : T('Updated')} · ${clock(s.generated * 1000)}${state.st.device === 'all' ? T(' · {0} devices', D.devices.length) : ''}`)));

  const grid = h('div', { class: 'st-grid' }, stMostUsed(s.apps, s.categories));
  const ptop = Math.max(1, ...s.pickupsHourly);
  grid.append(h('section', { class: 'st-card' },
    h('div', { class: 'st-card-head' }, h('h4', {}, T('Pickups'))),
    h('div', { class: 'st-stat-row' },
      h('div', {}, h('p', { class: 'st-num' }, String(s.pickups)), h('p', { class: 'muted' }, T('wakes and unlocks'))),
      h('div', {}, h('p', { class: 'st-num' }, s.firstPickup || '—'), h('p', { class: 'muted' }, T('first pickup')))),
    h('div', { class: 'st-ticks', role: 'img', 'aria-label': T('Pickups by hour, at most {0} in an hour', ptop) },
      s.pickupsHourly.map((n, i) => h('i', { title: (n === 1 ? T('{0}:00 · {1} pickup', pad2(i), n) : T('{0}:00 · {1} pickups', pad2(i), n)), style: `height:${n ? Math.max(12, (100 * n) / ptop) : 0}%` }))),
    h('div', { class: 'st-axis muted' }, HOUR_AXIS.map((t) => h('span', {}, t || ''))),
    s.afterPickup.length > 0 && h('div', { class: 'st-after' }, h('p', { class: 'st-sub' }, T('First used after pickup')),
      h('ul', {}, s.afterPickup.slice(0, 4).map((a) => h('li', {}, h('span', {}, a.name), h('span', { class: 'muted' }, String(a.count)))))),
    s.longest && h('div', { class: 'st-after' }, h('p', { class: 'st-sub' }, T('Longest session')),
      h('p', { class: 'st-longest' }, h('b', {}, fmtDur(s.longest.seconds)),
        h('span', { class: 'muted' }, ` ${s.longest.start}–${s.longest.end}${s.longest.name ? T(' · mostly {0}', s.longest.name) : ''}`)))));
  out.push(grid);
  return out;
}

function stWeekView(D) {
  const w = D.week;
  const leaders = stLeaders(w.categories);
  const peak = Math.max(0, ...w.days.map((d) => d.total || 0), w.average || 0);
  const top = Math.max(3600, Math.ceil(peak / 3600) * 3600);
  const today = localDate();
  const out = [h('section', { class: 'st-card st-hero' },
    h('p', { class: 'st-eyebrow' }, T('Daily average')),
    h('div', { class: 'st-big-row' }, h('p', { class: 'st-big' }, fmtDur(w.average)),
      w.change != null && h('span', { class: 'st-pill' }, T('{0} {1}% from last week', w.change > 0 ? '↑' : w.change < 0 ? '↓' : '=', Math.abs(w.change)))),
    stChart(w.days.map((d) => ({
      total: d.total || 0, parts: d.categories, current: d.date === today,
      title: `${stDate(d.date, { weekday: 'long', day: 'numeric', month: 'short' })} · ${d.total == null ? T('no data') : fmtDur(d.total)}`,
      onclick: d.total == null ? null : () => stPick({ view: 'day', date: d.date }),
    })), {
      top, gridLabel: stAxisLabel(top), midLabel: stAxisLabel(top / 2), avg: w.average, leaders,
      axis: w.days.map((d) => stDate(d.date, { weekday: 'short' }).slice(0, 1)),
      label: T('Screen time per day: daily average {0}', fmtDur(w.average)),
    }),
    stLegend(w.categories, leaders),
    h('div', { class: 'st-week-stats' },
      h('span', {}, h('b', {}, fmtDur(w.total)), h('span', { class: 'muted' }, T(' total'))),
      h('span', {}, h('b', {}, String(w.pickups)), h('span', { class: 'muted' }, T(' pickups · {0} a day', w.pickupsAverage))),
      w.longest && h('span', {}, h('b', {}, fmtDur(w.longest.seconds)), h('span', { class: 'muted' }, T(' longest session')))))];
  out.push(h('div', { class: 'st-grid' }, stMostUsed(w.apps, w.categories)));
  return out;
}

function screenTimeView() {
  const st = (state.st ||= { view: 'day', list: 'apps' });
  const D = st.data;
  if (st.error) return [notice(T('Couldn’t load Screen Time'), st.error, () => stPick({}))];
  if (!D) return [h('p', { class: 'muted' }, T('Loading…'))];
  if (!D.devices.length) {
    return [h('section', { class: 'st-card st-setup' },
      h('h4', {}, T('No Screen Time yet')),
      h('p', { class: 'muted' }, D.configured
        ? T('Install screentime on a machine and point its push at this server: set [push] url to /api/screentime here and the token to SCREENTIME_TOKEN.')
        : T('Set SCREENTIME_TOKEN in .env, restart Lilin, then point each machine’s screentime push at /api/screentime with that token.')),
      h('a', { href: 'https://github.com/Tjabooo/screentime', target: '_blank', rel: 'noopener' }, T('github.com/Tjabooo/screentime')))];
  }
  const today = localDate();
  const devices = D.devices.length > 1 ? [['all', T('All devices')], ...D.devices.map((d) => [d.name, d.name])] : D.devices.map((d) => [d.name, d.name]);
  const week = st.view === 'week';
  const date = D.date;
  let title;
  if (week) {
    const thisWeek = D.week.start <= today && today <= D.week.end;
    const lastWeek = shiftDate(D.week.start, 7) <= today && today <= shiftDate(D.week.end, 7);
    title = thisWeek ? T('This week') : lastWeek ? T('Last week')
      : `${stDate(D.week.start, { day: 'numeric', month: 'short' })} – ${stDate(D.week.end, { day: 'numeric', month: 'short' })}`;
  } else {
    title = date === today ? T('Today') : date === shiftDate(today, -1) ? T('Yesterday') : stDate(date, { weekday: 'long', day: 'numeric', month: 'long' });
  }
  const step = week ? 7 : 1;
  const first = D.dates[0] || date;
  const canBack = week ? D.week.start > first : date > first;
  const canForward = week ? D.week.end < today : date < today;
  const seen = D.devices.find((d) => d.name === D.device);
  const out = [
    h('div', { class: 'st-controls' },
      segmented(devices, D.device, (device) => stPick({ device }), T('Device')),
      segmented([['day', T('Day')], ['week', T('Week')]], week ? 'week' : 'day', (view) => stPick({ view }), T('Period'))),
    h('div', { class: 'st-datebar' },
      h('button', { type: 'button', class: 'st-step', disabled: !canBack, 'aria-label': week ? T('Previous week') : T('Previous day'), onclick: () => stPick({ date: shiftDate(date, -step) }) }, '‹'),
      h('div', { class: 'st-date' }, h('strong', {}, title),
        h('span', { class: 'muted' }, week ? `${stDate(D.week.start, { day: 'numeric', month: 'short' })} – ${stDate(D.week.end, { day: 'numeric', month: 'short' })}`
          : seen?.lastSeen ? T('{0} last reported {1}', seen.name, ago(seen.lastSeen)) : stDate(date, { weekday: 'short', day: 'numeric', month: 'short' }))),
      h('button', { type: 'button', class: 'st-step', disabled: !canForward, 'aria-label': week ? T('Next week') : T('Next day'), onclick: () => stPick({ date: shiftDate(date, step) > today ? today : shiftDate(date, step) }) }, '›')),
  ];
  return out.concat(week ? stWeekView(D) : stDayView(D));
}

// ---------- clips (server owner only) ----------
// Game clips from the desktop (clips.js). Sharing makes a public /c/ link that embeds in Discord.
async function loadClips() {
  try { state.clips = await api('/api/clips'); state.clipsError = null; } catch (err) { state.clipsError = err.message; }
}

async function shareClip(c, btn) {
  btn.disabled = true;
  try {
    const r = await api(`/api/clips/${c.id}/share`, { method: 'POST' });
    c.share = r;
    c.shareUrl = r.url;
    if (r.ready) await copyLink(r.url);
    else toast(T('Preparing a Discord-friendly copy… the link is ready in a minute.'));
  } catch (err) { toast(err.message); }
  await loadClips();
  renderClips();
}
const copyLink = (url) => copyWithToast(url, T('Link copied: paste it in Discord'));
// ---------- clip editor (lossless: never a lossy re-encode) ----------
// The clip is a row of parts on a timeline. Split at the playhead, then remove the parts you don't
// want; trimming the start or end is the same thing at the edges. What's kept is joined into a new
// file. AV1 clips (`exact` from the server) cut on the exact frame: at the start the frames before the
// cut are copied and hidden (an MP4 edit list), at later joins the frames between the cut and the next
// keyframe are rebuilt losslessly; the rest is copied. Other clips can only start a kept stretch
// on a keyframe, so it may begin a little early: the timeline shows that lead-in, and a cut too
// short to clear the next keyframe is flagged before saving.
const fmtT = (t) => { const d = Math.round(t * 10); return `${Math.floor(d / 600)}:${((d % 600) / 10).toFixed(1).padStart(4, '0')}`; };
// Game events on a clip's timeline (CS2 kills, deaths, rounds, the bomb: "<clip>.events.json").
const EVENT_ICONS = {
  kill: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/></svg>',
  hs: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><circle cx="12" cy="12" r="2.2" class="fill"/></svg>',
  death: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a7 7 0 0 0-7 7c0 2.4 1.2 4.2 3 5.3V19h8v-3.7c1.8-1.1 3-2.9 3-5.3a7 7 0 0 0-7-7Z"/><circle cx="9.3" cy="10.5" r="1.5" class="fill"/><circle cx="14.7" cy="10.5" r="1.5" class="fill"/><path d="M10.5 19v2M13.5 19v2"/></svg>',
  round_start: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/></svg>',
  round_end: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4M6 4h12v8H6M10 4v8M14 4v8M6 8h12"/></svg>',
  bomb_planted: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="14" r="6"/><path d="M14.8 9.7 17.5 7M19 3.5v1.6M21.4 6h-1.6M20.7 4.3l-1.1 1.1"/></svg>',
  bomb_defused: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>',
  bomb_exploded: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.5 1.8 5 4.9-2.2-2.2 4.9 5 1.8-5 1.8 2.2 4.9-4.9-2.2-1.8 5-1.8-5-4.9 2.2 2.2-4.9-5-1.8 5-1.8-2.2-4.9 4.9 2.2Z"/></svg>',
  other: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" class="fill"/></svg>',
};
// The recorder writes English labels; the ones Lilin knows are shown in your language.
const eventLabel = (e) => {
  const round = /^Round (\d+)$/.exec(e.label);
  if (round) return T('Round {0}', round[1]);
  return ({ Kill: T('Kill'), Headshot: T('Headshot'), Death: T('Death'), 'Round won': T('Round won'), 'Round lost': T('Round lost'), 'Round over': T('Round over'),
    'Bomb planted': T('Bomb planted'), 'Bomb defused': T('Bomb defused'), 'Bomb exploded': T('Bomb exploded') })[e.label] || e.label;
};
const eventKind = (e) => (e.type === 'kill' ? 'kill' : e.type === 'death' ? 'death' : e.type.startsWith('round_') ? 'round' : e.type.startsWith('bomb_') ? 'bomb' : 'other');
const EVENT_LEAD = 1; // jumping to an event lands this many seconds before it, so you see it happen

const EDIT_ICONS = {
  split: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.5 20 18M8.6 16.5 20 6"/></svg>',
  start: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16M19 12H9M13 8l-4 4 4 4"/></svg>',
  end: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 4v16M5 12h10M11 8l4 4-4 4"/></svg>',
  remove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  restore: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v5h5"/></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
};
async function openTrim(c, opener) {
  const video = h('video', { class: 'edit-video', src: `/api/clips/${c.id}/video`, playsinline: true, preload: 'auto' });
  try { video.volume = Math.min(1, Math.max(0, Number(localStorage.getItem('player:volume') ?? 1))); video.muted = localStorage.getItem('player:muted') === '1'; } catch { /* blocked */ }
  let duration = 0;
  let keys = [0];
  let exact = false;      // the server can cut this clip on any frame
  let frameDur = 1 / 30;  // one frame, for , and .
  let pieces = [];        // [{ start, end, keep }] covering the whole clip, in order
  let tracks = [];        // the clip's audio tracks (from the server); the mix isn't offered
  const removed = new Set();
  // Camera overlay (clips recorded with the OBS virtual camera): a box you drag and resize on the
  // picture, burned into the copy when it's on. Hold Shift (or turn on Crop) and drag a side to crop
  // it, like in OBS. Place, crop and on/off are remembered for the next clip.
  let cam = null;         // { offset, duration, width, height, crop?, shape? } from the server (the recorder's framing)
  let events = [];        // [{ t, type, label, hs }] game events in the clip, from the server
  let frameW = 16, frameH = 9;
  const noCrop = () => ({ l: 0, t: 0, r: 0, b: 0 });
  const camPlace = (() => {
    let v = null;
    try { v = JSON.parse(localStorage.getItem('clip:cam:place')); } catch { /* default */ }
    if (!v || ![v.x, v.y, v.w].every(Number.isFinite)) v = { x: 0.73, y: 0.04, w: 0.24 };
    const c = v.crop;
    v.crop = c && ['l', 't', 'r', 'b'].every((k) => Number.isFinite(c[k]) && c[k] >= 0) && c.l + c.r <= 0.95 && c.t + c.b <= 0.95 ? c : noCrop();
    return v;
  })();
  let cropMode = false;   // drag the sides to crop without holding Shift (phones)
  let camOn = (() => { try { return localStorage.getItem('clip:cam:on') !== '0'; } catch { return true; } })();
  const undo = [];
  let busy = false;
  const MIN_PIECE = 0.2;  // seconds; no slivers from double-clicking Split
  const snap = (t) => (exact ? t : keys.filter((k) => k <= t + 0.001).pop() ?? 0);
  // an exact cut that doesn't land on a keyframe's own frame gets a hidden or losslessly rebuilt lead-in
  const offKey = (t) => t > 0.0005 && !keys.some((k) => t >= k - 0.0005 && t < k + frameDur - 0.0005);
  // Kept stretches: neighbouring kept parts merge; `from` is where the copy really starts.
  const runs = () => {
    const out = [];
    for (const p of pieces) {
      if (!p.keep) continue;
      const last = out.at(-1);
      if (last && Math.abs(last.end - p.start) < 0.001) last.end = p.end;
      else out.push({ start: p.start, end: p.end });
    }
    for (const r of out) r.from = snap(r.start);
    return out;
  };
  const problem = (list) => {
    if (!list.length) return T('Everything is removed. Restore a part to keep it.');
    for (let i = 1; i < list.length; i++) {
      if (list[i].from < list[i - 1].end - 0.001) return T('The cut at {0} is too short to remove without re-encoding: the next part has to start on the keyframe at {1}. Make the cut longer, or restore it.', fmtT(list[i - 1].end), fmtT(list[i].from));
    }
    if (list.some((r) => r.end - r.start < 0.3)) return T('A kept part is shorter than 0.3 s. Remove it or make it longer.');
    if (list.reduce((n, r) => n + r.end - r.from, 0) < 1) return T('The edit has to be at least 1 second long.');
    return '';
  };
  const pieceAt = (t) => pieces.find((p) => t >= p.start && t < p.end) || pieces.at(-1);
  const remember = () => { undo.push(pieces.map((p) => ({ ...p }))); if (undo.length > 100) undo.shift(); };
  const split = (t) => {
    const p = pieceAt(t);
    if (!p || t - p.start < MIN_PIECE || p.end - t < MIN_PIECE) return false;
    pieces.splice(pieces.indexOf(p), 1, { start: p.start, end: t, keep: p.keep }, { start: t, end: p.end, keep: p.keep });
    return true;
  };
  const act = (what) => {
    if (!duration || busy) return;
    const t = video.currentTime;
    remember();
    const before = JSON.stringify(pieces);
    if (what === 'split' && !split(t)) toast(T('Too close to a split already'));
    if (what === 'toggle') { const p = pieceAt(t); p.keep = !p.keep; }
    if (what === 'start') { split(t); for (const p of pieces) if (p.end <= t + 0.001) p.keep = false; }
    if (what === 'end') { split(t); for (const p of pieces) if (p.start >= t - 0.001) p.keep = false; }
    if (JSON.stringify(pieces) === before) undo.pop();
    render();
  };
  const undoLast = () => { if (undo.length && !busy) { pieces = undo.pop(); render(); } };

  // ---- timeline ----
  const track = h('div', { class: 'edit-track' });
  const head = h('div', { class: 'edit-head' });
  const hover = h('div', { class: 'edit-hover', hidden: true });
  const timeline = h('div', { class: 'edit-timeline', role: 'slider', tabindex: 0, 'aria-label': T('Position in the clip'), 'aria-valuemin': 0 }, track, head, hover);
  const pos = (t) => `${duration ? (t / duration) * 100 : 0}%`;
  // game events: a lane of markers above the timeline (click = jump there), ticks on the track
  const marks = h('div', { class: 'edit-events', hidden: true, role: 'group', 'aria-label': T('Game events') });
  const keysHint = h('p', { class: 'edit-keys muted' }, T('Space play · S split · X remove or restore · [ ] start or end here · ← → 1 s · , . one frame · R rename · Ctrl+Z undo'));
  // The clip's name, renamed right here (same rename as on the clip card; R jumps into it)
  const nameWrap = inlineName({
    getName: () => c.title, label: T('Clip'), maxLength: 120,
    errorId: `edit-rename-error-${c.id}`, successMessage: T('Clip renamed'),
    save: async (next, previousTitle) => {
      const renamed = await api(`/api/clips/${c.id}/rename`, jsonPost({ title: next, previousTitle }));
      c.title = renamed.title;
      const current = state.clips?.clips.find((item) => item.id === c.id); if (current) current.title = renamed.title;
      if (state.view === 'clips') renderClips();
    },
  });
  nameWrap.classList.add('edit-name');
  const goToEvent = (e) => { video.currentTime = Math.max(0, e.t - EVENT_LEAD); updateHead(); };
  const jumpEvent = (dir) => {
    const t = video.currentTime;
    const e = dir > 0 ? events.find((x) => x.t - EVENT_LEAD > t + 0.05) : events.findLast((x) => x.t - EVENT_LEAD < t - 0.3);
    if (e) goToEvent(e);
  };
  function renderEvents() {
    if (!duration || !events.length) return;
    // markers closer than ~2 % of the timeline go up a row, so a quick 2K stays clickable
    const gap = duration * 0.022;
    const lastInRow = [-Infinity, -Infinity];
    marks.replaceChildren(...events.map((e) => {
      const row = e.t - lastInRow[0] >= gap ? 0 : e.t - lastInRow[1] >= gap ? 1 : 0;
      lastInRow[row] = e.t;
      const label = `${eventLabel(e)} · ${fmtT(e.t)}`;
      const b = h('button', { type: 'button', class: `edit-event is-${eventKind(e)}${e.hs ? ' is-hs' : ''}${row ? ' is-up' : ''}`, style: `left:${pos(e.t)}`, title: label, 'aria-label': label, onclick: () => goToEvent(e) });
      b.innerHTML = EVENT_ICONS[e.type === 'kill' && e.hs ? 'hs' : e.type] || EVENT_ICONS.other;
      return b;
    }));
    marks.classList.toggle('has-rows', events.some((_, i) => marks.children[i]?.classList.contains('is-up')));
    marks.hidden = false;
  }
  const timeAt = (x) => { const r = timeline.getBoundingClientRect(); return Math.min(Math.max((x - r.left) / r.width, 0), 1) * duration; };
  let scrubbing = false;
  timeline.addEventListener('pointerdown', (e) => {
    if (!duration) return;
    timeline.setPointerCapture(e.pointerId); scrubbing = true;
    video.currentTime = timeAt(e.clientX); updateHead();
  });
  timeline.addEventListener('pointermove', (e) => {
    if (!duration) return;
    if (scrubbing) { video.currentTime = timeAt(e.clientX); updateHead(); }
    if (e.pointerType === 'mouse' || scrubbing) {
      const t = timeAt(e.clientX);
      hover.hidden = false; hover.textContent = fmtT(t); hover.style.left = pos(t);
    }
  });
  const stopScrub = () => { scrubbing = false; };
  timeline.addEventListener('pointerup', stopScrub);
  timeline.addEventListener('pointercancel', stopScrub);
  timeline.addEventListener('pointerleave', () => { if (!scrubbing) hover.hidden = true; });

  // ---- controls ----
  const playBtn = h('button', { type: 'button', class: 'edit-play', 'aria-label': T('Play (Space)') });
  const now = h('span', { class: 'edit-now' }, '0:00.0');
  const total = h('span', { class: 'edit-total' }, '');
  const tool = (key, label, what, hint) => {
    const b = h('button', { type: 'button', class: 'edit-tool', title: hint, onclick: () => act(what) }, h('span', { class: 'edit-tool-label' }, label));
    b.insertAdjacentHTML('afterbegin', EDIT_ICONS[key]);
    return b;
  };
  const startBtn = tool('start', T('Start here'), 'start', T('Remove everything before the playhead ([)'));
  const splitBtn = tool('split', T('Split'), 'split', T('Split the clip at the playhead (S)'));
  const endBtn = tool('end', T('End here'), 'end', T('Remove everything after the playhead (])'));
  const toggleBtn = tool('remove', T('Remove part'), 'toggle', T('Remove or restore the part under the playhead (X)'));
  const undoBtn = h('button', { type: 'button', class: 'edit-tool edit-undo', title: T('Undo (Ctrl+Z)'), 'aria-label': T('Undo'), onclick: undoLast });
  undoBtn.innerHTML = EDIT_ICONS.undo;
  const info = h('p', { class: 'edit-info', role: 'status' }, T('Loading the clip…'));
  const camVideo = h('video', { class: 'edit-cam-video', muted: true, playsinline: true, preload: 'auto', 'aria-hidden': 'true' });
  const camHandle = h('div', { class: 'edit-cam-size', title: T('Drag to resize the camera') });
  const camView = h('div', { class: 'edit-cam-view' }, camVideo);
  const camBox = h('div', { class: 'edit-cam', title: T('Drag to move the camera · Shift+drag a side to crop it') }, camView, camHandle);
  const camFrame = h('div', { class: 'edit-cam-frame', hidden: true }, camBox);
  const camRow = h('div', { class: 'edit-tracks', hidden: true });
  // the part of the camera that's shown, in camera pixels
  const camSrcW = () => cam.width * (1 - camPlace.crop.l - camPlace.crop.r);
  const camSrcH = () => cam.height * (1 - camPlace.crop.t - camPlace.crop.b);
  // the box's width/height: stretched to the recorder's shape (OBS Stretch), else the kept part's own
  const camAspect = () => (camPlace.shape >= 0.2 && camPlace.shape <= 5 ? camPlace.shape : camSrcW() / camSrcH());
  const camH = () => (cam ? (camPlace.w * frameW) / camAspect() / frameH : 0); // height as a fraction of the picture
  const cropped = () => camPlace.crop.l + camPlace.crop.t + camPlace.crop.r + camPlace.crop.b > 0.0005;
  function clampCam() {
    camPlace.w = Math.min(Math.max(camPlace.w, 0.05), 1);
    if (camH() > 1) camPlace.w = (frameH * camAspect()) / frameW;
    camPlace.x = Math.min(Math.max(camPlace.x, 0), 1 - camPlace.w);
    camPlace.y = Math.min(Math.max(camPlace.y, 0), 1 - camH());
  }
  // the frame matches the picture inside the letterboxed video element
  function layoutCam() {
    camFrame.hidden = !cam || !camOn;
    if (camFrame.hidden) return;
    const bw = video.clientWidth, bh = video.clientHeight;
    const scale = Math.min(bw / frameW, bh / frameH);
    const w = frameW * scale, hgt = frameH * scale;
    Object.assign(camFrame.style, { left: `${video.offsetLeft + (bw - w) / 2}px`, top: `${video.offsetTop + (bh - hgt) / 2}px`, width: `${w}px`, height: `${hgt}px` });
    clampCam();
    Object.assign(camBox.style, { left: `${camPlace.x * 100}%`, top: `${camPlace.y * 100}%`, width: `${camPlace.w * 100}%`, height: `${camH() * 100}%` });
    // the whole camera, scaled so the kept part fills the box
    const { l, t, r, b } = camPlace.crop, sx = 1 - l - r, sy = 1 - t - b;
    Object.assign(camVideo.style, { width: `${100 / sx}%`, height: `${100 / sy}%`, left: `${(-l / sx) * 100}%`, top: `${(-t / sy) * 100}%` });
    camBox.classList.toggle('is-cropping', cropMode);
  }
  // which sides a crop drag pulls: the ones within a third of the box from the pointer, else the nearest
  function cropSides(e) {
    const r = camBox.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    const sides = [];
    if (fx < 1 / 3) sides.push('l'); else if (fx > 2 / 3) sides.push('r');
    if (fy < 1 / 3) sides.push('t'); else if (fy > 2 / 3) sides.push('b');
    if (!sides.length) {
      const d = { l: fx, r: 1 - fx, t: fy, b: 1 - fy };
      sides.push(Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a)));
    }
    return sides;
  }
  const CROP_CURSOR = { l: 'ew-resize', r: 'ew-resize', t: 'ns-resize', b: 'ns-resize', lt: 'nwse-resize', rb: 'nwse-resize', rt: 'nesw-resize', lb: 'nesw-resize' };
  camBox.addEventListener('pointermove', (e) => {
    if (e.buttons || e.target === camHandle) return;
    camBox.style.cursor = e.shiftKey || cropMode ? CROP_CURSOR[cropSides(e).join('')] : '';
  });
  camBox.addEventListener('pointerleave', () => { if (!camBox.classList.contains('is-dragging')) camBox.style.cursor = ''; });
  new ResizeObserver(layoutCam).observe(video);
  const rememberCam = () => { try { localStorage.setItem('clip:cam:place', JSON.stringify(camPlace)); localStorage.setItem('clip:cam:on', camOn ? '1' : '0'); } catch { /* private mode */ } };
  camBox.addEventListener('pointerdown', (e) => {
    if (busy) return;
    e.preventDefault();
    camBox.setPointerCapture(e.pointerId);
    const r = camFrame.getBoundingClientRect();
    const start = { ...camPlace, crop: { ...camPlace.crop }, px: e.clientX, py: e.clientY };
    const resizing = e.target === camHandle;
    const sides = !resizing && (e.shiftKey || cropMode) ? cropSides(e) : null;
    if (sides && camPlace.shape) { camPlace.shape = null; layoutCam(); start.w = camPlace.w; } // cropping by hand = its own shape again
    // a crop drag keeps the camera's scale and the opposite side where they are (like OBS's Alt+drag)
    const fullW = start.w / (1 - start.crop.l - start.crop.r);
    const fullH = camH() / (1 - start.crop.t - start.crop.b);
    const MIN_SHOWN = 0.05;
    camBox.classList.add('is-dragging');
    const move = (ev) => {
      const dx = (ev.clientX - start.px) / r.width, dy = (ev.clientY - start.py) / r.height;
      if (resizing) camPlace.w = start.w + Math.max(dx, (dy * frameH * camAspect()) / frameW);
      else if (sides) {
        const c = { ...start.crop };
        const clamp = (v, other) => Math.min(Math.max(v, 0), 1 - MIN_SHOWN - other);
        if (sides.includes('l')) c.l = clamp(start.crop.l + dx / fullW, c.r);
        if (sides.includes('r')) c.r = clamp(start.crop.r - dx / fullW, c.l);
        if (sides.includes('t')) c.t = clamp(start.crop.t + dy / fullH, c.b);
        if (sides.includes('b')) c.b = clamp(start.crop.b - dy / fullH, c.t);
        camPlace.crop = c;
        camPlace.x = start.x + (c.l - start.crop.l) * fullW;
        camPlace.y = start.y + (c.t - start.crop.t) * fullH;
        camPlace.w = fullW * (1 - c.l - c.r);
      } else { camPlace.x = start.x + dx; camPlace.y = start.y + dy; }
      layoutCam();
    };
    const up = () => { camBox.removeEventListener('pointermove', move); camBox.classList.remove('is-dragging'); rememberCam(); if (sides) renderCam(); };
    camBox.addEventListener('pointermove', move);
    camBox.addEventListener('pointerup', up, { once: true });
    camBox.addEventListener('pointercancel', up, { once: true });
  });
  // the camera follows the clip: same play/pause, re-aligned when it drifts or you seek
  function syncCam() {
    if (!cam || !camOn || !camVideo.src) return;
    const want = video.currentTime - cam.offset;
    const inside = want >= 0 && want < cam.duration - 0.05;
    camBox.classList.toggle('is-empty', !inside);
    if (!inside) { if (!camVideo.paused) camVideo.pause(); return; }
    if (Math.abs(camVideo.currentTime - want) > (video.paused ? 0.02 : 0.15)) camVideo.currentTime = want;
    if (video.paused && !camVideo.paused) camVideo.pause();
    if (!video.paused && camVideo.paused) camVideo.play().catch(() => {});
  }
  function renderCam() {
    camRow.hidden = !cam;
    if (!cam) return;
    camRow.replaceChildren(...[h('span', { class: 'edit-tracks-label' }, T('Overlay')),
      h('button', { type: 'button', class: `edit-chip${camOn ? '' : ' is-off'}`, 'aria-pressed': String(camOn),
        title: camOn ? T('Leave the camera out of the copy') : T('Put the camera in the copy'),
        onclick: () => { if (busy) return; camOn = !camOn; if (!camOn) cropMode = false; rememberCam(); renderCam(); layoutCam(); syncCam(); render(); } }, T('Camera')),
      camOn && h('button', { type: 'button', class: `edit-chip${cropMode ? '' : ' is-off'}`, 'aria-pressed': String(cropMode),
        title: T('Drag the camera’s sides to crop it (or hold Shift while dragging)'),
        onclick: () => { if (busy) return; cropMode = !cropMode; renderCam(); layoutCam(); } }, T('Crop')),
      camOn && cropped() && h('button', { type: 'button', class: 'edit-chip is-off', title: T('Show the whole camera again'),
        onclick: () => {
          if (busy) return;
          const fullW = camPlace.w / (1 - camPlace.crop.l - camPlace.crop.r);
          camPlace.x -= camPlace.crop.l * fullW; camPlace.y -= camPlace.crop.t * (camH() / (1 - camPlace.crop.t - camPlace.crop.b));
          camPlace.w = fullW; camPlace.crop = noCrop(); camPlace.shape = null;
          rememberCam(); renderCam(); layoutCam();
        } }, T('Uncrop'))].filter(Boolean));
  }
  // Audio: keep or leave out each separate track. Track 1 (the mix every player plays) is rebuilt.
  const trackRow = h('div', { class: 'edit-tracks', hidden: true });
  function renderTracks() {
    const own = tracks.filter((t) => !t.mix);
    trackRow.hidden = own.length < 2 && !tracks.some((t) => t.mix);
    if (trackRow.hidden) return;
    trackRow.replaceChildren(h('span', { class: 'edit-tracks-label' }, T('Audio')), ...own.map((t) => {
      const kept = !removed.has(t.index);
      const label = t.mic ? T('{0} (mic)', t.label) : t.label;
      return h('button', { type: 'button', class: `edit-chip${kept ? '' : ' is-off'}`, 'aria-pressed': String(kept),
        title: kept ? T('Leave {0} out of the copy', label) : T('Keep {0}', label),
        onclick: () => { if (busy) return; if (kept) removed.add(t.index); else removed.delete(t.index); renderTracks(); render(); } }, label);
    }));
  }
  const delOrig = h('input', { type: 'checkbox', id: 'trim-del' });
  const previewBtn = h('button', { type: 'button', class: 'retry', onclick: () => { const r = runs(); if (!r.length) return; video.currentTime = r[0].from; video.play().catch(() => {}); } }, T('Preview'));
  const save = h('button', { type: 'button', class: 'play-btn edit-save', disabled: true }, T('Save edited copy'));

  function updateHead() {
    const t = video.currentTime;
    head.style.left = pos(t);
    now.textContent = fmtT(t);
    timeline.setAttribute('aria-valuemax', String(Math.round(duration * 10) / 10));
    timeline.setAttribute('aria-valuenow', String(Math.round(t * 10) / 10));
    timeline.setAttribute('aria-valuetext', `${fmtT(t)} of ${fmtT(duration)}`);
    const p = duration && pieceAt(t);
    const removing = !p || p.keep;
    toggleBtn.querySelector('svg')?.remove();
    toggleBtn.insertAdjacentHTML('afterbegin', EDIT_ICONS[removing ? 'remove' : 'restore']);
    toggleBtn.querySelector('.edit-tool-label').textContent = removing ? T('Remove part') : T('Restore part');
    toggleBtn.classList.toggle('is-restore', !removing);
  }
  function render() {
    if (!duration) return;
    const list = runs();
    const issue = problem(list);
    const out = [];
    for (const p of pieces) {
      out.push(h('div', { class: `edit-piece ${p.keep ? 'is-kept' : 'is-cut'}`, style: `left:${pos(p.start)};width:${pos(p.end - p.start)}` }));
    }
    list.forEach((r, i) => {
      if (r.from < r.start - 0.01) {
        const clash = i > 0 && r.from < list[i - 1].end - 0.001;
        out.push(h('div', { class: `edit-lead${clash ? ' is-clash' : ''}`, title: T('Starts on the keyframe at {0}', fmtT(r.from)), style: `left:${pos(r.from)};width:${pos(r.start - r.from)}` }));
      }
    });
    for (const p of pieces.slice(1)) out.push(h('div', { class: 'edit-split', style: `left:${pos(p.start)}` }));
    for (const e of events) out.push(h('div', { class: `edit-mark is-${eventKind(e)}`, style: `left:${pos(e.t)}` }));
    track.replaceChildren(...out);
    const length = list.reduce((n, r) => n + r.end - r.from, 0);
    const early = list.some((r) => r.from < r.start - 0.05);
    total.textContent = T('of {0}', fmtT(duration));
    info.classList.toggle('is-error', Boolean(issue));
    const gone = tracks.filter((t) => removed.has(t.index)).map((t) => t.mic ? T('{0} (mic)', t.label) : t.label);
    const remix = gone.length && tracks.some((t) => t.mix) && tracks.filter((t) => !t.mix && !removed.has(t.index)).length > 1;
    const withCam = Boolean(cam && camOn);
    info.textContent = issue || (withCam ? T('{0} · {1} long{2} · camera burned in: the picture is re-encoded in full quality, which takes a few minutes', list.length === 1 ? T('Keeping 1 part') : T('Keeping {0} parts', list.length), fmtT(length), gone.length ? T(' · without {0}', gone.join(' and ')) : '') : '') || T('{0} · {1} long{2}{3} · {4}', list.length === 1 ? T('Keeping 1 part') : T('Keeping {0} parts', list.length), fmtT(length), early ? T(' · striped bits are kept so each part starts on a keyframe') : '', gone.length ? T(' · without {0}', gone.join(' and ')) : '', exact && list.some((r) => offKey(r.start)) ? T('exact cuts, every frame identical to the original{0}', remix ? T(', the mix re-encoded') : '') : remix ? T('video untouched, only the mix is re-encoded') : T('no re-encoding, same quality'));
    save.disabled = busy || Boolean(issue);
    save.textContent = busy ? T('Saving…') : list.length > 1 || gone.length || withCam ? T('Save edited copy') : T('Save trimmed copy');
    previewBtn.disabled = !list.length;
    undoBtn.disabled = !undo.length || busy;
    updateHead();
  }

  // ---- playback: removed parts are skipped when playing runs into them ----
  let lastKept = true;
  const keptAt = (t, list) => list.some((r) => t >= r.from - 0.001 && t < r.end);
  function watchFrame() {
    if (!duration) return;
    const list = runs();
    const t = video.currentTime;
    const inKept = keptAt(t, list);
    if (!video.paused && lastKept && !inKept && !video.seeking) {
      const next = list.find((r) => r.from >= t - 0.05);
      if (next) video.currentTime = next.from;
      else { video.pause(); video.currentTime = list.at(-1)?.end ?? t; }
      lastKept = true;
    } else lastKept = inKept;
    updateHead();
    syncCam();
  }
  const loop = () => {
    if (!video.isConnected || video.paused) return;
    watchFrame();
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(loop); else requestAnimationFrame(loop);
  };
  video.addEventListener('play', () => { lastKept = keptAt(video.currentTime, runs()); loop(); });
  video.addEventListener('seeked', () => { lastKept = keptAt(video.currentTime, runs()); updateHead(); syncCam(); });
  for (const ev of ['pause', 'timeupdate', 'ratechange']) video.addEventListener(ev, () => { camVideo.playbackRate = video.playbackRate; syncCam(); });
  video.addEventListener('timeupdate', updateHead);
  const syncPlay = () => {
    const playing = !video.paused && !video.ended;
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    playBtn.setAttribute('aria-label', playing ? T('Pause (Space)') : T('Play (Space)'));
  };
  for (const ev of ['play', 'pause', 'ended', 'emptied']) video.addEventListener(ev, syncPlay);
  syncPlay();
  const togglePlayback = () => { if (video.paused || video.ended) video.play().catch(() => {}); else video.pause(); };
  playBtn.addEventListener('click', togglePlayback);
  video.addEventListener('click', togglePlayback);

  save.addEventListener('click', async () => {
    const list = runs();
    if (problem(list)) return;
    busy = true; render();
    try {
      const overlay = cam && camOn ? { x: camPlace.x, y: camPlace.y, w: camPlace.w, crop: { ...camPlace.crop }, ...(camPlace.shape && { shape: camPlace.shape }) } : undefined;
      const r = await api(`/api/clips/${c.id}/trim`, jsonPost({ segments: list.map(({ start, end }) => ({ start, end })), removeTracks: [...removed], deleteOriginal: delOrig.checked, overlay }));
      if (r.job) { toast(T('Putting the camera in… “{0}” shows up in Trimmed Clips in a few minutes', c.title)); followRender(r.job); }
      else toast(T('Saved “{0}” in Trimmed Clips', r.title));
      closeTopOverlay();
      await loadClips();
      renderClips();
    } catch (err) {
      toast(err.message);
      busy = false; render();
    }
  });

  const content = h('div', { class: 'sheet-content edit' },
    h('div', { class: 'edit-top' }, h('p', { class: 'edit-eyebrow', id: 'sheet-title' }, T('Edit clip')), nameWrap),
    h('div', { class: 'edit-stage' }, video, camFrame),
    h('div', { class: 'edit-transport' }, playBtn, h('span', { class: 'edit-clock' }, now, ' ', total)),
    marks,
    timeline,
    h('div', { class: 'edit-tools' }, startBtn, splitBtn, endBtn, toggleBtn, undoBtn),
    trackRow,
    camRow,
    info,
    c.editing && h('p', { class: 'edit-info edit-busy', role: 'status' }, T('Your last edit of this clip is still being saved ({0}%). Saving again replaces it.', Math.round(c.editing.progress * 100))),
    h('div', { class: 'edit-actions' }, previewBtn, save),
    h('label', { class: 'trim-del', for: 'trim-del' }, delOrig, T(' Move the original to Deleted afterwards (kept 30 days)')),
    keysHint);
  // Keys while the editor is open. Text fields and the checkbox keep their own keys.
  const onKey = (e) => {
    if (!content.isConnected || !sheet.classList.contains('open') || e.target.matches?.('input:not([type="checkbox"]), textarea, select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoLast(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = (d) => { video.pause(); video.currentTime = Math.min(Math.max(video.currentTime + d, 0), duration); updateHead(); };
    const run = { ' ': togglePlayback, k: togglePlayback, s: () => act('split'), x: () => act('toggle'), Delete: () => act('toggle'), Backspace: () => act('toggle'),
      r: () => nameWrap.querySelector('button')?.click(), '[': () => act('start'), ']': () => act('end'), ArrowLeft: () => step(-1), ArrowRight: () => step(1), ',': () => step(-frameDur), '.': () => step(frameDur),
      ...(events.length ? { n: () => jumpEvent(1), p: () => jumpEvent(-1) } : {}) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!run || (e.key === ' ' && e.target.matches?.('button:not(.edit-play)'))) return;
    e.preventDefault();
    run();
  };
  const sheet = $('#sheet');
  document.addEventListener('keydown', onKey);
  sheet.classList.add('is-editor');
  $('#sheet-body').replaceChildren(content);
  pushOverlay(showSheet(sheet, $('#sheet-backdrop'), () => {
    sheet.classList.remove('is-editor');
    document.removeEventListener('keydown', onKey);
    video.pause(); video.removeAttribute('src'); video.load();
    camVideo.pause(); camVideo.removeAttribute('src'); camVideo.load();
    opener?.focus({ preventScroll: true });
  }));
  const ready = (d) => {
    if (duration || !(d > 0)) return;
    duration = d;
    pieces = [{ start: 0, end: d, keep: true }];
    render();
    renderEvents();
  };
  video.addEventListener('loadedmetadata', () => ready(video.duration), { once: true });
  playBtn.focus({ preventScroll: true });
  try {
    const k = await api(`/api/clips/${c.id}/keyframes`);
    keys = k.keyframes.length ? k.keyframes : [0];
    exact = Boolean(k.exact);
    if (k.frame > 0 && k.frame < 1) frameDur = k.frame;
    tracks = k.tracks || [];
    renderTracks();
    if (k.width > 0 && k.height > 0) { frameW = k.width; frameH = k.height; }
    if (k.cam?.width > 0 && k.cam?.height > 0 && k.cam.duration > 0) {
      cam = k.cam;
      if (cam.crop) { camPlace.crop = { ...cam.crop }; camPlace.shape = cam.shape || null; } // start with the framing it was recorded with
      else camPlace.shape = null;
      camVideo.src = `/api/clips/${c.id}/cam`;
      camVideo.addEventListener('loadeddata', syncCam, { once: true });
      renderCam(); layoutCam();
    }
    if (Array.isArray(k.events) && k.events.length) {
      events = k.events.filter((e) => Number.isFinite(e?.t) && typeof e.type === 'string' && typeof e.label === 'string');
      keysHint.append(T(' · N P next or previous game event'));
      renderEvents(); render();
    }
    ready(k.duration);
    render();
  } catch (err) { info.textContent = T('Couldn’t read the clip: {0}', err.message); info.classList.add('is-error'); }
}

// A camera edit renders on the server for a few minutes; say when it's there (or why not).
async function followRender(job) {
  for (let i = 0; i < 900; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    let r;
    try { r = await api(`/api/clips/renders/${job}`); } catch (err) { if (err.status === 404) return; continue; }
    if (r.state === 'working') continue;
    toast(r.state === 'done' ? T('Saved “{0}” in Trimmed Clips', r.title) : T('The camera edit failed: {0}', r.error));
    await loadClips();
    renderClips();
    return;
  }
}

async function deleteClip(c) {
  try {
    await api(`/api/clips/${c.id}/delete`, { method: 'POST' });
  } catch (err) { toast(err.message); }
  await loadClips();
  renderClips();
}
async function unshareClip(c) {
  try { await api(`/api/clips/${c.id}/unshare`, { method: 'POST' }); } catch (err) { toast(err.message); }
  await loadClips();
  renderClips();
}

const UNLINK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5 7.8 16.2a3 3 0 0 1-4.2-4.2l2.6-2.6a3 3 0 0 1 4.2 0M14.5 9.5l1.7-1.7a3 3 0 0 1 4.2 4.2l-2.6 2.6a3 3 0 0 1-4.2 0M4 4l16 16"/></svg>';
function inlineName({ getName, save, label, maxLength, errorId, className = '', successMessage }) {
  const wrap = h('div', { class: `clip-title-wrap ${className}` });
  function display(focus = false) {
    const button = h('button', { type: 'button', class: 'clip-title row-title', 'aria-label': T('Rename {0}: {1}', label.toLowerCase(), getName()), title: T('Rename {0}', label.toLowerCase()) },
      h('span', {}, getName()));
    button.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1 12-12a2.8 2.8 0 0 0-4-4L4 15z"/></svg>');
    button.addEventListener('click', edit);
    wrap.replaceChildren(button); if (focus) button.focus({ preventScroll: true });
  }
  function edit() {
    const previousTitle = getName();
    const height = wrap.getBoundingClientRect().height;
    wrap.style.minHeight = `${height}px`;
    let committing = false, settled = false, outsidePointer = false, afterPointer = null;
    const preserveClick = (e) => {
      if (wrap.contains(e.target) || outsidePointer) return;
      outsidePointer = true;
      const release = () => {
        document.removeEventListener('pointerup', release);
        document.removeEventListener('pointercancel', release);
        setTimeout(() => {
          outsidePointer = false;
          const complete = afterPointer; afterPointer = null; complete?.();
        }, 0);
      };
      document.addEventListener('pointerup', release);
      document.addEventListener('pointercancel', release);
    };
    document.addEventListener('pointerdown', preserveClick, true);
    const finish = (focus) => {
      settled = true;
      document.removeEventListener('pointerdown', preserveClick, true);
      const complete = () => { wrap.style.minHeight = ''; display(focus); };
      if (outsidePointer) afterPointer = complete;
      else complete();
    };
    const input = h('input', { type: 'text', maxlength: maxLength, value: getName(), 'aria-label': T('{0} name', label), autocomplete: 'off' });
    const error = h('p', { id: errorId, class: 'clip-rename-error', role: 'alert', hidden: true });
    const fail = (message) => {
      error.textContent = message; error.hidden = false;
      input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', error.id);
    };
    const commit = async (fromEnter = false) => {
      if (committing || settled) return;
      const title = input.value.trim();
      if (title === previousTitle) { finish(fromEnter && document.activeElement === input); return; }
      if (!title) { fail(T('Enter a {0} name.', label.toLowerCase())); return; }
      committing = true; input.readOnly = true; form.setAttribute('aria-busy', 'true'); error.hidden = true;
      input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby');
      try {
        await save(title, previousTitle, wrap);
        finish(fromEnter && document.activeElement === input); toast(successMessage);
      } catch (err) {
        fail(err.message);
        committing = false; input.readOnly = false; form.removeAttribute('aria-busy');
      }
    };
    const form = h('form', { class: 'clip-rename-form', onsubmit: (e) => { e.preventDefault(); commit(true); } }, input, error);
    input.style.minHeight = `${height}px`;
    input.addEventListener('blur', () => commit());
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      if (e.key === 'Escape' && !committing) { e.preventDefault(); e.stopPropagation(); finish(true); }
    });
    wrap.replaceChildren(form); input.focus(); input.select();
  }
  display(); return wrap;
}
function clipTitle(c) {
  return inlineName({
    getName: () => c.title, label: T('Clip'), maxLength: 120,
    errorId: `clip-rename-error-${c.id}`, successMessage: T('Clip renamed'),
    save: async (next, previousTitle, wrap) => {
      const renamed = await api(`/api/clips/${c.id}/rename`, jsonPost({ title: next, previousTitle }));
      c.title = renamed.title;
      const current = state.clips?.clips.find((item) => item.id === c.id); if (current) current.title = renamed.title;
      const card = wrap.closest('.clip');
      card?.querySelector('.clip-thumb')?.setAttribute('aria-label', T('Play {0}', c.title));
      card?.querySelector('.clip-delete')?.setAttribute('aria-label', T('Delete {0}', c.title));
      card?.querySelector('.clip-trim')?.setAttribute('aria-label', T('Edit {0}', c.title));
      card?.querySelector('.clip-download')?.setAttribute('aria-label', T('Download {0}', c.title));
    },
  });
}
function clipCard(c) {
  const when = new Date(c.mtime).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const thumb = h('button', { class: 'clip-thumb', 'aria-label': T('Play {0}', c.title) },
    h('img', { src: `/api/clips/${c.id}/thumb.jpg`, alt: '', loading: 'lazy' }));
  thumb.insertAdjacentHTML('beforeend', `<span class="clip-play">${ICONS.play}</span>`);
  thumb.addEventListener('click', () => openPlayer({ kind: 'clip', id: c.id, key: c.id, title: c.title }));
  const s = c.share;
  const link = s && `${location.origin}/c/${s.token}`;
  let actions;
  if (!s) actions = [h('button', { class: 'retry', onclick: (e) => shareClip(c, e.currentTarget) }, T('Share'))];
  else if (s.error) actions = [h('span', { class: 'muted clip-error' }, T('Couldn’t prepare it: {0}', s.error)), h('button', { class: 'retry', onclick: (e) => shareClip(c, e.currentTarget) }, T('Try again'))];
  else if (!s.ready) actions = [h('span', { class: 'muted clip-working' }, T('Preparing for Discord…'))];
  // the label hides on narrow cards (style.css), leaving the copy icon; aria-label keeps the name
  else actions = [h('button', { class: 'retry clip-copy', 'aria-label': T('Copy link'), title: T('Copy link'), onclick: () => copyLink(link) }, icon('copy'), h('span', { class: 'clip-btn-label' }, T('Copy link')))];
  if (s) actions.push(h('button', { class: 'icon-btn clip-unshare', 'aria-label': T('Stop sharing'), title: T('Stop sharing (the link stops working)'), onclick: () => unshareClip(c) }));
  // two taps: the first turns the bin into "Delete?", the second deletes (it waits 30 days in .deleted)
  const del = h('button', {
    class: 'icon-btn clip-delete', 'aria-label': T('Delete {0}', c.title), title: T('Delete clip'),
    onclick: (e) => {
      const b = e.currentTarget;
      if (b.dataset.sure) { b.disabled = true; deleteClip(c); return; }
      b.dataset.sure = '1';
      b.classList.add('is-sure');
      b.textContent = T('Delete?');
      setTimeout(() => { if (b.isConnected && !b.disabled) { delete b.dataset.sure; b.classList.remove('is-sure'); b.innerHTML = ICONS.trash; } }, 4000);
    },
  });
  // a camera edit renders for a few minutes: say so on the clip, or it looks like nothing happened
  if (c.editing) actions.unshift(h('span', { class: 'muted clip-working clip-editing', role: 'status' }, T('Adding your camera… {0}%', Math.round(c.editing.progress * 100))));
  // Download (Oliver 2026-12-15): the original file, untouched. The iPhone home-screen app can't download, so it
  // hands a signed link to Safari (like Download to phone); everywhere else it's a plain download.
  const dlHref = iosHomeScreen() && c.saveUrl ? `x-safari-${new URL(c.saveUrl, location.origin).href}` : `/api/clips/${c.id}/download`;
  actions.push(h('a', { class: 'icon-btn clip-download', href: dlHref, ...(dlHref.startsWith('x-safari-') ? {} : { download: '' }),
    'aria-label': T('Download {0}', c.title), title: T('Download (original quality)'), onclick: () => savedWhere() }));
  actions.push(h('button', { class: 'icon-btn clip-trim', 'aria-label': T('Edit {0}', c.title), title: T('Edit: trim or cut out parts (no quality loss)'), onclick: (e) => openTrim(c, e.currentTarget) }));
  actions.push(del);
  if (s?.ready) thumb.append(h('span', { class: 'clip-badge' }, T('Shared')));
  // Favorites (Oliver 2026-12-15): the star sits on the picture's corner, outside the play button
  const fav = h('button', { type: 'button', class: `clip-fav${c.favorite ? ' is-on' : ''}`, 'data-id': c.id, 'aria-pressed': String(Boolean(c.favorite)),
    'aria-label': T('Favorite {0}', c.title), title: T('Favorite'), onclick: (e) => toggleFavorite(c, e.currentTarget) });
  fav.innerHTML = ICONS.star;
  const card = h('li', { class: 'clip' }, thumb, fav,
    h('div', { class: 'clip-text' },
      clipTitle(c),
      h('div', { class: 'row-meta' }, h('span', {}, clipGameName(c.game)), h('span', {}, when), h('span', {}, fmtBytes(c.size)), s?.ready && h('span', { class: 'clip-shared' }, T('shared')))),
    h('div', { class: 'clip-actions' }, actions));
  const un = $('.clip-unshare', card);
  if (un) un.innerHTML = UNLINK_ICON;
  $('.clip-delete', card).innerHTML = ICONS.trash;
  $('.clip-download', card).innerHTML = ICONS.download;
  $('.clip-trim', card).innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.5 20 18M8.6 16.5 20 6"/></svg>';
  return card;
}

// Game posters (Oliver 2026-12-15): the tab opens on a shelf of posters, Favorites first, then one per game (the
// game with the newest clip first); a poster opens that game's clips. Back (the button, the phone's back gesture or
// Escape) returns to the shelf. The art comes from the server (clips.js gamePoster); games without any get a poster
// drawn from their newest clip. The filter searches the open page: every clip on the shelf, one game inside it.
const FAV_SHELF = '★';
const UP_SHELF = 'Uploads'; // editor: videos uploaded from a phone (CLIPS_DIR/Uploads), always on the shelf
// Upload + Editor, over the shelf and on the Uploads page
const clipsActions = () => h('div', { class: 'clips-actions' },
  h('button', { type: 'button', class: 'retry', onclick: () => clipUploads.pick() }, upIcon(), T('Upload videos')),
  allowedRoute('house/editor', state.me, state.status) && h('button', { type: 'button', class: 'retry', onclick: () => setView('house/editor') }, T('Editor')));
const upIcon = () => { const s = h('span', { class: 'ed-ico' }); s.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v5h16v-5"/></svg>'; return s; };
function uploadsPoster(ups) {
  const art = h('div', { class: 'clip-poster-art clip-up-art' });
  if (ups[0]) art.append(h('img', { src: `/api/clips/${ups[0].id}/thumb.jpg`, alt: '', loading: 'lazy' }));
  art.append(upIcon(), h('span', { class: 'clip-poster-made-name' }, T('Uploads')));
  if (ups.length) art.append(h('span', { class: 'clip-poster-count' }, String(ups.length)));
  return h('li', { class: ups.length ? '' : 'is-empty' },
    h('button', { class: 'clip-poster', type: 'button', 'aria-label': T('Uploads: {0}', plural(ups.length, 'clip')), onclick: () => openClipShelf(UP_SHELF) },
      art, h('span', { class: 'clip-poster-name' }, T('Uploads')),
      h('span', { class: 'clip-poster-meta' }, ups.length ? plural(ups.length, 'clip') : T('Videos from your phone'))));
}
let clipsShelf = null; // null: the shelf; FAV_SHELF: Favorites; otherwise a game folder
let clipsShelfBack = false; // the open game holds a history entry (pushOverlay)
const clipGameName = (g) => state.clips?.games?.[g]?.name || g.replace(/[-_]+/g, ' ');
function openClipShelf(key) {
  if (clipsShelfBack) return; // posters only show on the shelf
  clipsShelf = key; clipsShelfBack = true;
  pushOverlay(() => { clipsShelfBack = false; if (clipsShelf === key) { clipsShelf = null; if (state.view === 'clips') { renderClips(); window.scrollTo(0, 0); } } });
  renderClips(); window.scrollTo(0, 0);
}
function closeClipShelf() {
  if (clipsShelfBack) { closeTopOverlay(); return; }
  clipsShelf = null; renderClips(); window.scrollTo(0, 0);
}
async function toggleFavorite(c, btn) {
  const on = !c.favorite, was = c.favorite;
  const set = (v) => {
    c.favorite = v || undefined;
    const item = state.clips?.clips.find((x) => x.id === c.id); if (item) item.favorite = v || undefined;
    document.querySelectorAll(`#clips-body .clip-fav[data-id="${c.id}"]`).forEach((b) => { b.classList.toggle('is-on', Boolean(v)); b.setAttribute('aria-pressed', String(Boolean(v))); });
    const shelfFav = $('#clips-body .clip-poster-fav');
    if (shelfFav) shelfFav.replaceWith(favPoster());
  };
  set(on ? Date.now() : null);
  btn.disabled = true;
  try { await api(`/api/clips/${c.id}/favorite`, jsonPost({ on })); toast(on ? T('Added to Favorites') : T('Removed from Favorites')); }
  catch (err) { set(was); toast(err.message); }
  btn.disabled = false;
}
const favClips = () => (state.clips?.clips || []).filter((c) => c.favorite).sort((a, b) => b.favorite - a.favorite);
function favPoster() {
  const favs = favClips();
  const art = h('div', { class: 'clip-poster-art clip-fav-art' });
  if (favs[0]) art.append(h('img', { class: 'clip-fav-bg', src: `/api/clips/${favs[0].id}/thumb.jpg`, alt: '', loading: 'lazy' }));
  const mark = h('span', { class: 'clip-fav-mark' }); mark.innerHTML = ICONS.star;
  art.append(mark, h('span', { class: 'clip-poster-made-name' }, T('Favorites')));
  if (favs.length) art.append(h('span', { class: 'clip-poster-count' }, String(favs.length)));
  return h('li', { class: 'clip-poster-fav' + (favs.length ? '' : ' is-empty') },
    h('button', { class: 'clip-poster', type: 'button', 'aria-label': T('Favorites: {0}', plural(favs.length, 'clip')), onclick: () => openClipShelf(FAV_SHELF) },
      art, h('span', { class: 'clip-poster-name' }, T('Favorites')),
      h('span', { class: 'clip-poster-meta' }, favs.length ? plural(favs.length, 'clip') : T('Star a clip to keep it here'))));
}
function gamePosterCard(game, clips) {
  const name = clipGameName(game), info = state.clips.games?.[game] || {};
  const art = h('div', { class: 'clip-poster-art' });
  const count = h('span', { class: 'clip-poster-count' }, String(clips.length));
  // no box art: the newest clip's picture with the name set on it
  const made = () => { art.classList.add('is-made'); art.replaceChildren(h('img', { src: `/api/clips/${clips[0].id}/thumb.jpg`, alt: '', loading: 'lazy' }), h('span', { class: 'clip-poster-made-name' }, name), count); };
  if (info.poster) {
    const img = h('img', { src: info.poster, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', made, { once: true });
    art.append(img, count);
  } else made();
  return h('li', {}, h('button', { class: 'clip-poster', type: 'button', 'aria-label': `${name}: ${plural(clips.length, 'clip')}`, onclick: () => openClipShelf(game) },
    art, h('span', { class: 'clip-poster-name' }, name), h('span', { class: 'clip-poster-meta' }, `${plural(clips.length, 'clip')} · ${ago(clips[0].mtime)}`)));
}

function renderClips() {
  filterField('clips', T('Filter by game or name'), renderClips);
  const body = $('#clips-body');
  if (state.clipsError) { body.replaceChildren(notice(T('Couldn’t load clips'), state.clipsError, () => loadClips().then(renderClips))); return; }
  if (!state.clips) return;
  if (!state.clips.configured) { body.replaceChildren(notice(T('No clips folder'), T('Set CLIPS_DIR in .env to the folder your desktop syncs clips to.'))); return; }
  const q = norm(pageFilters.clips);
  const all = state.clips.clips;
  const match = (c) => !q || norm(`${c.title} ${c.game} ${clipGameName(c.game)}`).includes(q);
  if (!all.length) { body.replaceChildren(clipsActions(), clipUploads.tray, clipUploads.input, emptyState(T('No clips yet.'), T('Clips your desktop saves to the clips folder show up here, ready to trim and share.'))); return; }
  // One game's clips (or Favorites), newest first
  if (clipsShelf !== null && clipsShelf !== FAV_SHELF && clipsShelf !== UP_SHELF && !all.some((c) => c.game === clipsShelf)) clipsShelf = null; // its last clip went
  if (clipsShelf !== null) {
    const fav = clipsShelf === FAV_SHELF, up = clipsShelf === UP_SHELF;
    const mine = fav ? favClips() : all.filter((c) => c.game === clipsShelf).sort((a, b) => b.mtime - a.mtime);
    const list = mine.filter(match);
    const back = h('button', { type: 'button', class: 'clips-back', onclick: closeClipShelf }, icon('back'), h('span', {}, T('All games')));
    const head = h('div', { class: 'clips-game-head' }, back,
      h('h3', { class: 'clips-head' }, fav ? T('Favorites') : up ? T('Uploads') : clipGameName(clipsShelf), h('span', { class: 'clips-count' }, String(mine.length))));
    const out = [head];
    if (up) out.push(clipsActions(), clipUploads.tray, clipUploads.input);
    if (!mine.length) out.push(up ? emptyState(T('No uploads yet.'), T('Upload videos from your phone to trim, share or use them in the editor.')) : emptyState(T('No favorites yet.'), T('Tap the star on a clip to keep it here.')));
    else if (!list.length) out.push(notice(T('Nothing matches.'), T('Try part of a clip’s name.')));
    else out.push(h('ul', { class: 'clip-grid' }, list.map(clipCard)));
    body.replaceChildren(...out);
    return;
  }
  const list = all.filter(match);
  if (q) {
    // filtering the shelf: matching clips from every game, one gallery per game
    if (!list.length) { body.replaceChildren(notice(T('Nothing matches.'), T('Try a game or part of a clip’s name.'))); return; }
    const games = new Map();
    for (const c of [...list].sort((a, b) => b.mtime - a.mtime)) { if (!games.has(c.game)) games.set(c.game, []); games.get(c.game).push(c); }
    body.replaceChildren(...[...games].map(([game, clips]) => h('section', { class: 'clips-section' },
      h('h3', { class: 'clips-head' }, clipGameName(game), h('span', { class: 'clips-count' }, String(clips.length))),
      h('ul', { class: 'clip-grid' }, clips.map(clipCard)))));
    return;
  }
  // The shelf: a line of what's here, the posters (Favorites, then games by their newest clip), then the newest clips.
  const shared = all.filter((c) => c.share?.ready).length;
  const out = [h('p', { class: 'clips-summary muted' }, [plural(all.length, 'clip'), fmtBytes(all.reduce((n, c) => n + (c.size || 0), 0)),
    shared ? T('{0} shared', shared) : null].filter(Boolean).join(' · '))];
  const games = new Map();
  for (const c of [...all].sort((a, b) => b.mtime - a.mtime)) { if (!games.has(c.game)) games.set(c.game, []); games.get(c.game).push(c); }
  const ups = games.get(UP_SHELF) || [];
  games.delete(UP_SHELF);
  out.push(clipsActions(), clipUploads.tray, clipUploads.input);
  out.push(h('section', { class: 'clips-section' }, h('ul', { class: 'clip-shelf' }, favPoster(), uploadsPoster(ups), [...games].map(([game, clips]) => gamePosterCard(game, clips)))));
  const newest = [...all].sort((a, b) => b.mtime - a.mtime).slice(0, 8);
  out.push(h('section', { class: 'clips-section' }, h('h3', { class: 'clips-head' }, T('Latest')), h('ul', { class: 'clip-grid clip-latest' }, newest.map(clipCard))));
  body.replaceChildren(...out);
}

// ---------- page filters ----------
// Library, Activity, Machines, Game clips and Notes narrow their own lists with a small field beside the page's
// heading (pageFilters), separate from search. The field is made once and kept, so redraws never steal its focus.
function filterField(view, label, onChange) {
  const head = $(`#view-${view} .view-head`);
  let field = head.querySelector('.filter-field');
  if (field) return field;
  const box = h('input', { type: 'search', placeholder: label, 'aria-label': label, autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  let timer = 0;
  box.addEventListener('input', () => { pageFilters[view] = box.value; clearTimeout(timer); timer = setTimeout(onChange, 200); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box.value) { e.stopPropagation(); clearFilter(view); onChange(); } });
  field = h('label', { class: 'filter-field' }, icon('filter'), box);
  head.append(field);
  return field;
}
function clearFilter(view, value = '') {
  pageFilters[view] = value;
  const box = $(`#view-${view} .filter-field input`);
  if (box) box.value = value;
}

// ---------- search (search.js) ----------
// The header's box (an icon on phones) finds titles and places; results show in a layer over the page.
const searchToggle = $('#search-toggle');
const wideHeader = matchMedia('(min-width: 900px)');
// What's on the server plays at once: those matches come first, as rows with the lightning mark.
const searchInstantRow = ({ t }) => h('button', { type: 'button', class: 'sr-row', onclick: (ev) => { searchUi.remember(); searchUi.rememberTitle(t); openDetails(t, ev.currentTarget); } },
  t.poster ? h('img', { class: 'sr-thumb', src: t.poster, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'sr-thumb' }),
  h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, t.title),
    h('span', { class: 'set-hint' }, h('span', { class: 'instant-mark' }, icon('bolt')), [t.year, t.type === 'tv' ? T('Series') : T('Film')].filter(Boolean).join(' · '))));
function instantMatches(q) {
  const n = norm(q).trim();
  if (!n) return [];
  const hits = instantTitles().filter((x) => norm(x.t.title).includes(n));
  return [...hits.filter((x) => norm(x.t.title).startsWith(n)), ...hits.filter((x) => !norm(x.t.title).startsWith(n))].slice(0, 4);
}
const searchUi = createSearch({ h, T, lang, api, input, layer: $('#search-layer'), me: () => state.me, status: () => state.status,
  onLilin: (q) => instantMatches(q).map(searchInstantRow),
  openPlace: (p) => openPlace(p), titleGrid, titleCard, carousel, skeletonGrid, emptyState, notice,
  icon, openTitle: (t, el) => openDetails(t, el), poster: (t) => t.poster && toneArt(t.poster, posterTone(t.poster)),
  // lines: a quote's film or episode plays from just before the line (added to your library first, like
  // leaving Live does); the search stays open under the player, so closing it goes back to the results.
  lines: createQuoteLines({ h, T, api, fmtTime, remember: () => searchUi.remember(),
    // spoilers: a line from an episode past your next one stays hidden until you tap it
    shield: (r) => (r.kind === 'episode' && r.titleKey ? spoilers.view(r.titleKey) : null), veil: (el) => spoilers.veil(el),
    play: async (r, at) => {
    if (!state.library.some((f) => f.mediaKey && f.mediaKey === r.mediaKey)) {
      try { await api('/api/library/add', jsonPost({ ids: [r.id] })); loadLibrary().catch(() => {}); } catch { /* still plays */ }
    }
    await openPlayer({ kind: 'lib', id: r.id, key: r.id, mediaKey: r.mediaKey, title: r.title, filmTitle: r.kind === 'film' ? r.title : undefined,
      show: r.show, season: r.season, episode: r.episode, episodeName: r.episodeName, done: true }, { startAt: at });
  } }),
  footer: (q) => [
    state.status.admin && state.status.torrents && canDownload() && h('button', { type: 'button', class: 'chip', onclick: (e) => { searchUi.remember(); findTorrents(q, e.currentTarget); } },
      icon('search'), T('Search torrents for “{0}”', q)),
    state.status.notes && h('button', { type: 'button', class: 'chip', onclick: async () => { endSearch(); await setView('house/notes'); clearFilter('notes', q); await notesView.load(); } },
      icon('search'), T('Search notes for “{0}”', q)),
  ].filter(Boolean),
  // People: anyone on Lilin by name (friends search; nobody for restricted people or the shared home account).
  findPeople: async (q, signal) => {
    if (!state.me?.email || state.me.restricted) return [];
    const { people: found = [] } = await api(`/api/friends/search?q=${encodeURIComponent(q)}`, { signal });
    const hint = { friend: T('Friends'), sent: T('Asked'), received: T('Asked to be your friend') };
    return found.slice(0, 4).map((p) => ({ name: p.name, hint: hint[p.state] || '', face: people.face(p, { size: 32 }), open: (opener) => profiles.open(p, opener) }));
  },
  // Live: a channel by its name or what's on it now (the guide is fetched when search opens).
  findChannels: (q) => {
    const n = norm(q);
    return liveView.channels().map((c) => ({ c, now: liveView.onNow(c)?.title || '' }))
      .filter(({ c, now }) => norm(`${channelName(c, state.me)} ${now}`).includes(n)).slice(0, 4)
      .map(({ c, now }) => ({ number: c.number, name: channelName(c, state.me), now, tune: () => tuneIn(c.id) }));
  } });
// On the Comics tab the box searches comics (results on the page, not the layer) until "Search all of Lilin" (ebi 12-14).
let searchAll = false;
const comicsSearch = () => state.view === 'read' && !searchAll;
let comicsTimer = 0;
function searchPlaceholder() {
  const label = comicsSearch() ? T('Search comics') : T('Search Lilin');
  input.placeholder = label; input.setAttribute('aria-label', label);
}
function searchAllOfLilin(q) {
  searchAll = true; searchPlaceholder();
  clearTimeout(comicsTimer); mangaUI.search('');
  input.value = q; $('#q-clear').hidden = !q;
  setSearching(true); searchUi.render();
}
function setSearching(on) {
  document.body.classList.toggle('searching', on);
  searchToggle.setAttribute('aria-expanded', String(on));
  if (comicsSearch()) {
    if (on) { if (document.activeElement !== input) input.focus(); } else { clearTimeout(comicsTimer); mangaUI.search(''); }
    return;
  }
  if (on) { searchUi.open(); if (document.activeElement !== input) input.focus(); if (liveOn()) liveView.load(); } else searchUi.close(); // the channels, for search's Live group
}
function endSearch() { input.value = ''; $('#q-clear').hidden = true; setSearching(false); if (searchAll) { searchAll = false; searchPlaceholder(); } }
// Go to: a place opens its page, or runs its action (places.js ACTIONS).
const PLACE_ACTIONS = {
  'whats-new': () => showUpdateHistory(),
  'wrapped': (opener) => openWrapped(state.status?.wrapped?.year || new Date().getFullYear(), opener),
  'pick': () => pickUi.open(),
  'profile': (opener) => profiles.openMine(opener),
  'manage-downloads': (opener) => openTransferDetails(null, opener),
  'channels': (opener) => liveView.openEditor(opener),
  'torrents': (opener) => findTorrents('', opener),
  'phone-copies': (opener) => openTravelList(opener),
};
async function openPlace(p) {
  endSearch();
  if (!p.route) { PLACE_ACTIONS[p.action]?.(null); return; }
  await setView(p.route);
  if (p.id === 'saved') $('#discover-body .saved-shelf')?.scrollIntoView({ block: 'center' }); // My list lives on Discover
}
searchToggle.addEventListener('click', () => setSearching(true));
input.addEventListener('focus', () => { if (comicsSearch()) { if (!document.body.classList.contains('searching')) setSearching(true); } else if (!searchUi.isOpen()) setSearching(true); });
input.addEventListener('input', () => {
  $('#q-clear').hidden = !input.value;
  if (comicsSearch()) {
    clearTimeout(comicsTimer);
    const v = input.value;
    if (!v.trim()) mangaUI.search(''); else comicsTimer = setTimeout(() => mangaUI.search(v), 550);
    if (!document.body.classList.contains('searching')) setSearching(true);
    return;
  }
  if (searchUi.isOpen()) searchUi.render(); else setSearching(true);
});
$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (comicsSearch()) { clearTimeout(comicsTimer); mangaUI.search(input.value); input.blur(); window.scrollTo({ top: 0 }); return; }
  searchUi.remember();
  input.blur(); // hides the phone keyboard; the results stay
});
$('#q-clear').addEventListener('click', () => {
  input.value = ''; $('#q-clear').hidden = true;
  if (comicsSearch()) { clearTimeout(comicsTimer); mangaUI.search(''); } else searchUi.render();
  input.focus();
});
$('#search-cancel').addEventListener('click', () => { endSearch(); if (!wideHeader.matches) searchToggle.focus(); });
input.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  endSearch(); input.blur();
  if (!wideHeader.matches) searchToggle.focus();
});
// An empty box closes when you leave it (not while a press inside the results is still going on).
let searchPress = false;
$('#search-layer').addEventListener('pointerdown', () => { searchPress = true; });
window.addEventListener('pointerup', () => setTimeout(() => { searchPress = false; }, 300), true);
input.addEventListener('blur', () => setTimeout(() => {
  if (!input.value && !searchPress && document.activeElement !== input && !$('#search-layer').contains(document.activeElement) && !overlayStack.length) setSearching(false);
}, 200));
// "/" or Ctrl K (⌘K) jumps to the box.
document.addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const slash = e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (!slash && !(e.key.toLowerCase?.() === 'k' && (e.ctrlKey || e.metaKey))) return;
  if (!$('#player').hidden || overlayStack.length) return;
  e.preventDefault();
  setSearching(true);
});

// The header turns to glass once the page scrolls (style.css: html.scrolled).
let scrollFrame = 0;
function markScrolled() {
  scrollFrame = 0;
  document.documentElement.classList.toggle('scrolled', window.scrollY > 24);
}
window.addEventListener('scroll', () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(markScrolled); }, { passive: true });
markScrolled();

// Page changes: the new .view just fades in (style.css). No View Transitions: their snapshot of a page that is still
// filling in gets stretched into the finished page's box, so a page opened for the first time looked squashed.

// ---------- the shell: tabs, addresses and Back (routes.js) ----------
// Every screen has an address (#library, #you/watching, #house/people) and lights its tab. A tab opens the page it
// was last on (sessionStorage 'lilin:stack'); tapping the open tab goes up to its root, then to the top. A page
// opened from its tab's root gets its own history entry, so Back returns to the list; anything else replaces it.
const tabStack = (() => { try { return JSON.parse(sessionStorage.getItem('lilin:stack')) || {}; } catch { return {}; } })();
// Which tabs this person has (House: owners only).
function renderTabs() {
  const tabs = tabsFor(state.me, state.status);
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = !tabs.includes(t.dataset.view); });
}
function openTab(tab) {
  const r = ROUTES[state.route];
  if (document.body.classList.contains('searching')) { endSearch(); if (r?.tab === tab) return; } // a tab closes search
  if (r?.tab === tab) { if (state.route !== tab) goUp(); else window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const last = tabStack[tab];
  setView(last && ROUTES[last]?.tab === tab && allowedRoute(last, state.me, state.status) ? last : tab);
}
// Up from a page to its tab's root: Back when the page was opened from there, else straight to the root.
function goUp() {
  const r = ROUTES[state.route];
  if (!r || r.tab === state.route) return;
  if (history.state?.page === state.route && !overlayStack.length) history.back();
  else setView(r.tab);
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => openTab(t.dataset.view)));
$('#me-btn').addEventListener('click', () => openTab('you'));
// "‹ House" / "‹ You" over a page that has a view of its own (Activity, Notes, Game clips) or a House page.
function renderBackLink() {
  const r = ROUTES[state.route];
  const back = $(`#view-${state.view} > .view-back`);
  if (!back) return;
  back.hidden = !r?.sub;
  if (r?.sub) { back.textContent = `‹ ${T(ROUTES[r.tab].label)}`; back.onclick = goUp; }
}
// The address: #route. A replaced entry keeps its overlay mark, and its page mark if it had one.
function rememberView(id, push = false) {
  if (!id || location.hash === `#${id}`) return;
  const url = `${location.pathname}${location.search}#${id}`;
  if (push && !overlayStack.length) history.pushState({ page: id }, '', url);
  else history.replaceState(history.state?.overlay ? history.state : { page: history.state?.page ? id : null }, '', url);
}
// Back and Forward: closing a sheet restores the address it opened on (the profile still open on top, #@ebicat, so
// a reload comes back to it); with no sheet open they move between pages.
window.addEventListener('popstate', () => {
  const handle = [...document.querySelectorAll('.pf.open')].pop()?.dataset.handle;
  if (handle) {
    if (location.hash !== `#@${handle}`) history.replaceState(history.state, '', `${location.pathname}${location.search}#@${handle}`);
    return;
  }
  if (!popHadOverlay) {
    const id = resolve(location.hash, state.me, state.status);
    if (id && id !== state.route) { setView(id, { address: false }); return; }
  }
  rememberView(state.route);
});
// Opens a route (or an old address: 'settings', 'downloads'). Unknown or not allowed: nothing happens.
async function setView(target, { address = true } = {}) {
  const id = resolve(target, state.me, state.status);
  if (!id) return;
  const r = ROUTES[id];
  if (document.body.classList.contains('searching')) endSearch();
  if (r.view === 'library') invalidateLibraryProgress();
  if (id === state.route) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const fromRoot = state.route === r.tab;
  if (address) rememberView(id, Boolean(r.sub) && fromRoot);
  state.route = id; state.sub = r.sub || null; state.view = r.view;
  mangaUI.setActive(r.view === 'read'); // read: loads when its tab shows
  searchPlaceholder(); // "Search comics" on the Comics tab
  booksUI.setActive(r.view === 'books'); // books: loads when its tab shows
  friendsFeed.setActive(r.view === 'friends'); // the Friends tab: loads when it shows, keeps Right now fresh
  tabStack[r.tab] = id;
  try { sessionStorage.setItem('lilin:stack', JSON.stringify(tabStack)); } catch { /* private mode: no stacks */ }
  document.querySelectorAll('.tab').forEach((t) => { if (t.dataset.view === r.tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
  if (r.tab === 'you') $('#me-btn').setAttribute('aria-current', 'page'); else $('#me-btn').removeAttribute('aria-current');
  const show = () => {
    document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${r.view}`; });
    document.body.classList.toggle('has-billboard', r.view === 'discover' && Boolean($('#discover-body .billboard')));
    window.scrollTo(0, 0);
  };
  show();

  renderView(); // render cached data, then refresh
  const view = r.view;
  if (view === 'library') { await loadDownloads(); await Promise.all([loadLibrary(), loadConvert()]); }
  if (view === 'activity') await loadActivity();
  if (view === 'house') await loadHouse();
  if (view === 'clips') await loadClips();
  if (view === 'editor') await editorUI.load();
  if (view === 'live') await Promise.all([liveView.load(true), loadParties()]);
  if (view === 'notes') await notesView.load();
  if (view === 'you') await loadLibrary();
  if (state.route === id) { if (view === 'you') renderSettingsWhenStill(); else renderView(); }
  schedulePoll();
}
$('#home-link').addEventListener('click', async (e) => {
  e.preventDefault();
  disc.list = null; disc.genre = null; discSpot = null; // the logo goes to the top
  vibesUi.reset(); // vibes
  if (document.body.classList.contains('searching')) endSearch();
  if (state.route === 'discover') { await renderDiscover(); window.scrollTo({ top: 0 }); }
  else await setView('discover');
});
// Find torrents: House › Downloads, search's footer and Go to all open the same sheet (the owner's).
function findTorrents(query, opener) { return openTorrents({ query, opener }); }

// A link into Lilin (a tapped notification, or how this page was opened): ?friends=1 → You › Friends, ?ideas=1 →
// You › Ideas or House › Ideas, ?moment= plays it, ?travel=1 opens the phone list, ?note= focuses it. Returns true
// when it opened something.
async function openLink(url) {
  const params = url.searchParams;
  const id = linkRoute(params, state.me, state.status);
  if (params.get('moment')) momentsUI.jumpTo(params.get('moment')); // friends: Moments
  if (params.has('friends')) friendsUI.jumpNext(); // friends
  if (params.has('ideas')) { ideasView.jump = true; ideasView.loaded = false; await loadIdeas(); }
  if (!id) return false;
  if (id === state.route) renderView(); else await setView(id);
  if (params.has('travel')) openTravelList();
  if (params.get('feedItem')) await friendsFeed.openReaction(params.get('feedItem'));
  const note = params.get('note');
  if (note && /^\d+$/.test(note)) await notesView.focus(Number(note));
  return true;
}

// ---------- start ----------
// A tapped notification while Lilin is open (sw.js): open what it points at without a reload.
navigator.serviceWorker?.addEventListener('message', async (event) => {
  if (event.data?.type !== 'lilin:open') return;
  let url;
  try { url = new URL(event.data.url, location.origin); } catch { return; }
  if (url.origin !== location.origin) return;
  const token = url.searchParams.get('watch');
  if (token) { await offerWatchRoom(token); return; }
  if (url.searchParams.get('pick')) { pickUi.openPick(url.searchParams.get('pick')); return; } // pick: an invite or a match
  if (url.searchParams.get('pact')) { pactsUI.openPact(url.searchParams.get('pact')); return; } // together: an ask, or "is waiting for you"
  if (url.searchParams.get('update')) { await openUpdateNote(url.searchParams.get('update')); return; }
  if (url.searchParams.get('signin')) { await offerDeviceSignIn(url.searchParams.get('signin'), url.searchParams.get('on')); return; }
  if (await openLink(url)) return;
  const id = resolve(url.hash, state.me, state.status);
  if (id && id !== state.route) await setView(id);
});

(async function init() {
  const linkHash = location.hash; // a profile link (/#@ebicat) opens once Lilin has started
  try {
    state.status = await api('/api/status');
  } catch {
    const heading = $('#discover-heading');
    heading.textContent = T('Lilin isn’t answering'); heading.classList.add('sr-only');
    $('#discover-body').replaceChildren(emptyState(T('Lilin isn’t answering'),
      T('It’s probably restarting or updating. Give it a minute, then try again.'),
      { label: T('Try again'), run: () => location.reload() }));
    return;
  }
  state.me = state.status.me;
  viewAsUi.begin(state.status.viewAs); // view as: the read-only banner when this page shows Lilin as someone else
  renderTabs();
  renderMeButton();
  renderGetApp(); // the desktop app's download button (Windows and Linux computers)
  // The preview of a redesign (PREVIEW_DIR on the server): a small way back to the live app.
  if (state.status.preview) document.body.append(h('a', { class: 'preview-pill', href: '/preview/off', title: T('Leave the preview and go back to the live app') },
    h('span', { class: 'preview-pill-bulb', 'aria-hidden': 'true' }), h('strong', {}, T('Preview mode')), h('span', { class: 'preview-pill-sep', 'aria-hidden': 'true' }, '·'), T('Back to live')));
  if (!viewAsUi.viewing()) syncLanguage(); // view as: this browser keeps the owner's language
  if (state.me?.needsPassword) { showPasswordGate(); return; }
  if (state.me?.canSwitchToUsername && !viewAsUi.viewing() && !sessionStorage.getItem('lilin-username-later')) { showUsernameGate(); return; } // (view as: straight to their Lilin)
  state.rules = state.status.rules;
  applyTheme(prefs().theme);
  syncSkin();
  if (state.status.admin) loadIdeas().then(updateHouseDot); // House → Needs you lights the tab
  await Promise.all([loadLibrary(), loadDownloads(), loadSessions(), loadProgress(), loadWatchlist(), loadTravel()]);
  playQueue.load(); // queue: not waited for; Discover's row and the player's button follow when it arrives
  // A reload stays on the page it was on (#library, #you/watching; old addresses like #settings land on their new
  // homes); a fresh visit opens the chosen start view.
  const start = resolve(linkHash, state.me, state.status) || startRoute(prefs().startView, state.me, state.status);
  state.route = null;
  if (start !== 'discover') await setView(start);
  else { state.route = 'discover'; rememberView('discover'); $('.tab[data-view="discover"]').setAttribute('aria-current', 'page'); renderDiscover(); }
  profiles.fromHash(linkHash);
  listsUI.fromHash(linkHash); // lists
  medialogUI.fromUrl(); // medialog: back from Medialog's consent page (?medialog=linked)
  setTimeout(() => finishCard.resume(), 3500); // finish: a show finished on the TV (or closed at the credits) gets its card now
  const watchToken = new URL(location.href).searchParams.get('watch');
  if (watchToken) await offerWatchRoom(watchToken);
  // Reloaded while watching: back into that video. A link that opens something else wins.
  if (['watch', 'pick', 'play', 'friends', 'feedItem', 'ideas', 'moment', 'travel', 'note', 'wrapped', 'signin', 'update'].some((k) => new URL(location.href).searchParams.has(k))) forgetOpenPlayer();
  else reopenPlayerAfterReload().catch(() => forgetOpenPlayer()); // not awaited: live updates start meanwhile
  // pick: a Pick together invite (or its link) opens Lilin as ?pick=<id>
  if (new URL(location.href).searchParams.get('pick')) {
    const url = new URL(location.href); const id = url.searchParams.get('pick'); url.searchParams.delete('pick'); history.replaceState(null, '', url.pathname + url.search + url.hash);
    pickUi.openPick(id);
  }
  // Notification links (?friends=1, ?ideas=1, ?moment=<id>, ?travel=1) and shared note links (/c/n/<token> lands as
  // ?note=<id>): open where they point, then tidy the address.
  {
    const url = new URL(location.href);
    if (['friends', 'feedItem', 'ideas', 'moment', 'travel', 'note'].some((k) => url.searchParams.has(k))) {
      const clean = new URL(location.href);
      for (const k of ['friends', 'feedItem', 'ideas', 'moment', 'travel', 'note']) clean.searchParams.delete(k);
      history.replaceState(history.state, '', clean.pathname + clean.search + clean.hash);
      await openLink(url);
    }
  }
  // The iPhone Home Screen app hands a video to Safari for picture in picture as ?play=<library id>&t=<seconds>.
  const playId = new URL(location.href).searchParams.get('play');
  if (playId) {
    const startAt = Number(new URL(location.href).searchParams.get('t')) || 0;
    const url = new URL(location.href); url.searchParams.delete('play'); url.searchParams.delete('t'); history.replaceState(null, '', url.pathname + url.search + url.hash);
    const f = state.library.find((x) => x.id === playId);
    if (f) { await openPlayer(libraryFile(f), { startAt }); toast(T('Press play, then the pop-out button')); }
    else toast(T('That video isn’t here any more'));
  }
  // The Wrapped notification opens Lilin as ?wrapped=<year>: straight into the story.
  const wrappedYear = Number(new URL(location.href).searchParams.get('wrapped'));
  if (wrappedYear) {
    const url = new URL(location.href); url.searchParams.delete('wrapped'); history.replaceState(null, '', url.pathname + url.search + url.hash);
    if (wrappedYear > 2000 && wrappedYear < 3000) openWrapped(wrappedYear);
  }
  // A scanned sign-in QR (a computer's sign-in page, a TV) opens Lilin as ?signin=<code>&on=web|tv: ask first.
  const signinCode = new URL(location.href).searchParams.get('signin');
  if (signinCode) {
    const url = new URL(location.href); const on = url.searchParams.get('on');
    url.searchParams.delete('signin'); url.searchParams.delete('on'); history.replaceState(null, '', url.pathname + url.search + url.hash);
    await offerDeviceSignIn(signinCode, on);
  }
  // An update notification opens Lilin as ?update=<id>: show those notes.
  const updateId = new URL(location.href).searchParams.get('update');
  if (updateId) {
    const url = new URL(location.href); url.searchParams.delete('update'); history.replaceState(null, '', url.pathname + url.search + url.hash);
    await openUpdateNote(updateId);
  }
  pactsUI.load().then(() => pactsUI.fromUrl()); // together: pacts for the gate before Play; ?pact=<id> opens its show
  schedulePoll();
  connectLive();
  pushDevice.registerWorker();
  if (!viewAsUi.viewing()) notices.showPending(); // owner popups: over everything, OK to carry on (view as: theirs stay unread)
  setTimeout(maybeShowWhatsNew, 1200); // let the first screen settle before showing update notes
  // For you (the You tab's dot) and friend requests waiting for an answer (their popup)
  setTimeout(() => loadForYou().then(() => { if (sharesSocial()) maybeAskFriends(); }), 1600);
})();
