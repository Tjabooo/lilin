// Lilin: self-hosted media server for phones, browsers and TVs.
// No dependencies. Requires Node.js 22.13+ (node:sqlite without a flag).
import './env.js'; // must be the first import so .env is loaded before other modules read it
import * as lifecycle from './lifecycle.js'; // next: under supervisor.js it watches timers the other modules start
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import crypto from 'node:crypto';
import * as cast from './cast.js';
import { personPage } from './person.js';
import { guarded } from './provider-health.js';
import { ownerWatch } from './owner-watch.js';
import * as converter from './convert.js';
import * as torrents from './torrents.js';
import * as subtitles from './subtitles.js';
import { initSubfix } from './subfix.js';
import { createMagicSearch } from './magic-search.js';
import { createQuoteSearch, decodeSubtitle, parseSrt } from './quote-search.js'; // lines: quote search over the subtitles on the server
import { createPreviously, initPreviously, noteStop as noteWatchStop } from './previously.js'; // previously: the "Last time" recap card
import { cleanSubtitle } from './subfix.js'; // lines: OCR'd English is tidied before it's indexed
import * as subsync from './subsync.js';
import { SubDoctor } from './subdoctor.js';
import * as activity from './activity.js';
import * as house from './house.js';
import * as pulse from './pulse.js'; // pulse: playback health (House → Pulse)
import * as diskForecast from './disk-forecast.js'; // pulse: “Full in about N days” next to the Media drive
import { createTvPairing } from './tv.js';
import { createTvProfiles, hashKey as tvHashKey, DEVICE_HEADER as TV_DEVICE_HEADER } from './tv-profiles.js';
import { tvPlay } from './tv-play.js'; // the TV apps' Play (play first)
import { createTvForYou } from './tv-for-you.js'; // Discover's For you rows, ready to draw on a TV
import { createCopyCheck } from './copy-check.js'; // only cinema recordings of a recent film? (warned before Play)
import { startWeb as startWebSignIn, tvExtras as tvSignInExtras, placeOf as signInPlace, WEB_TTL_MS } from './signin-link.js';
import { createJellyfin } from './jellyfin.js';
import * as load from './load.js';
import { sendFileBody, goneSignal, pipeFile, PICTURE_HEADERS } from './send-file.js';
import { tizenHevcTag } from './mp4-keyframes.js';
import * as screenTime from './screentime.js';
import * as clips from './clips.js';
import * as editor from './editor.js'; // editor: House › Editor (the people who see Clips)
import { createStaticFiles } from './static-files.js';
import { createAssetVersions, VERSION_LENGTH } from './asset-versions.js';
import * as invites from './invites.js';
import * as inviteRequests from './invite-requests.js'; // members ask the owners for an invite link
import * as ideas from './ideas.js';
import * as exitWhy from './exit-why.js'; // exitwhy: Something off? after an early close
import * as notices from './notices.js'; // owner popups shown once on next open
import * as friends from './friends.js'; // friends
import * as feed from './feed.js'; // the Friends tab: friends' feed, hearts, right now, this week, picks
import * as pacts from './pacts.js'; // together: watch-along pacts with a friend
import { createPactApi } from './pacts-api.js'; // together: /api/pacts and its notifications
import * as profiles from './profiles.js'; // profiles: everyone's own page
import * as usernames from './usernames.js'; // sign in with @username instead of an email
import { isAccountId } from './account-ids.js';
import { ENV_FILE } from './env.js';
import * as profileBanner from './profile-banner.js'; // profiles: banners people upload
import * as profileComments from './profile-comments.js'; // the Comments section on profiles
import * as commentImages from './comment-images.js'; // profiles: pictures in comments
import * as profileHidden from './profile-hidden.js'; // hide from profile: titles kept off someone's profile
import * as letterboxd from './letterboxd.js'; // profiles: a linked Letterboxd account's diary, stars and reviews
import * as animeMap from './anime-map.js'; // MAL / AniList ids → Lilin titles (anime-list posters open the title page)
import * as filler from './filler.js'; // filler: Anime Filler List's filler / mixed episodes of long anime
import * as doze from './doze.js'; // doze: "Still watching?" and "You dozed off": autoplay chains nobody touched, and going back
import { episodeRatings } from './episode-ratings.js'; // ratings: the Ratings grid on show pages
import * as imdbRatings from './imdb-ratings.js'; // imdb: IMDb's episode scores where TMDB's are thin (anime)
import * as animeLists from './anime-lists.js'; // profiles: linked MyAnimeList / AniList accounts (the Anime section)
import * as medialog from './medialog.js'; // a connected Medialog account: its library here, what's played here there
import * as tasteMatch from './taste-match.js'; // taste: Taste match on a friend's profile
import * as wraps from './wrap.js'; // finish: a show's own Wrapped when you finish it, and the Finished shelf on profiles
import { titleStinger } from './stinger.js'; // stinger: a scene during or after a film's credits
import * as screensaver from './screensaver.js'; // the TV apps' library screensaver deck
import * as scout from './scout.js'; // scout: the idea scout agent's ideas in the owner's inbox
import * as reviews from './reviews.js'; // reviews: stars + written reviews (reviews.js)
import * as lists from './lists.js'; // lists: shelves people put together and share (lists.js)
import * as ghosts from './ghosts.js'; // ghost reactions: emoji left at a moment for friends who watch later (ghosts.js)
import * as queue from './queue.js'; // queue: Tonight's queue (Play next / Add to queue) and Shuffle's memory
import { episodicShow } from '../public/queue-model.js'; // queue: which shows get a Shuffle button
import * as moments from './moments.js'; // friends: Moments (pieces of films/episodes shared with friends or by link)
import * as manga from './manga.js'; // read: manga, manhwa and manhua (Suwayomi behind it)
import * as reading from './reading.js'; // reading: highlights, word lookup, reading together, streaks, chapter alerts
import * as mangaDiscover from './manga-discover.js'; // read: the front page (Asura + AniList charts)
import * as mangaEpub from './manga-epub.js'; // read: chapters as an EPUB for an e-reader
import * as books from './books.js'; // books: the Books tab (watched folder, uploads, Discover, the reader)
import { createAndroidTv, isAndroidPath } from './android-tv.js';
import { createTvVersion } from './tv-version.js';
import { createTvType } from './tv-type.js'; // Phone keyboard: typing in the TV's Search from a phone
import { createOneLine, unseenFilms } from './one-line.js'; // One line: a film by one sentence
import { softPoint } from './soft-landing.js'; // a TV resumes at a pause in the talking
import { createTvOpen, cleanTitle } from './tv-open.js'; // Open on TV: a title page from a phone onto the TV
import { createDownloadStories } from './download-story.js'; // Activity: what became of each Download
import { createDownloadPause, CHOICES as PAUSE_CHOICES } from './download-pause.js'; // Pause all downloads
import { checkup } from './checkup.js'; // "Is everything okay?"
import { checkTmdb, checkOpenSubtitles } from './setup/integrations.js';
import { innerPath as tvGatewayPath, gatewayAllows as tvGatewayAllows, createPairLimit } from './tv-gateway.js';
import { createOidc } from './oidc.js';
import * as shows from './shows.js';
import { seasonTitle } from '../public/season-names.js'; // TMDB season names worth showing ("Fourth Stage")
import * as season from './season.js';
import * as restoreContinue from './restore-continue.js'; // rebuild everyone's Continue watching as downloads after the files are gone
import { matchesRelease, exactFirst } from './release-match.js';
import { parseCatalogueSearch, needsExactCatalogueFallback, mergeCatalogueResults } from './title-search.js';
import { cleanQuery, createForgivingSearch, ruleVariants } from './search-forgive.js'; // typos, episode jumps ("bleach s2e45")
import { createTitleIndex } from './title-index.js'; // the titles forgiving search knows by name
import { parseName, folderShowTitle, bareEpisode } from './release-name.js';
import * as anime from './anime.js';
import { createAniSkip } from './aniskip.js';
import { downloadDestination, downloadFilePath, EXTRAS_FOLDER, promoFiles, unseenFiles } from './download-paths.js';
import { fetchTorrentFile, TorrentFetchError } from './torrent-fetch.js';
import { filterMode, filterApplies, firstAdult, adultReason, torrentFileNames, BLOCKED_MESSAGE } from './content-filter.js';
import * as smart from './smart-download.js';
import * as dubGraft from './dub-graft.js';
import * as svt from './svtplay.js';
import { createSvtQueue, expectedSize } from './svt-queue.js';
import { createDocumentaries } from './documentaries.js';
import { createDetails, episodeCredits } from './details.js'; // details: More details on title pages
import { createVibes } from './vibes.js'; // vibes: Discover's Moods
import { createMatch } from './match.js'; // pick: Pick together (swipe to match)
import { scratchPlan, liveRoot, usesScratch } from './scratch.js';
import { noteMoving, queueJumpCandidate, moveStatus } from './move-queue.js';
import { createTorrentLine, isLocalUrl } from './torrent-line.js';
import { LateTrims } from './late-trim.js'; // a pack's trim, applied when its file list comes late
import { createLiveSeeders } from './live-seeders.js';
import { createTwinFinder } from './twin-copy.js';
import { SwarmClock, tunnelState, deadFor, trackersSayDead, neverCame } from './swarm-health.js'; // is qBittorrent itself cut off? (no download is judged dead then)
import { finishedAction, StuckAtEnd, LostPriorities } from './finished-downloads.js';
import { ErroredDownloads } from './errored-downloads.js'; // stopped on a file error: checked and started again
import * as versions from './versions.js';
import { planEpisodeOrder, activeSeasons, holdSeason } from './episode-order.js';
import { FirstLastKeeper } from './first-last.js';
import { fakeRelease } from './fake-release.js';
import { mainVideo, otherFilm } from './same-name-film.js';
import { isDualAudio, PLAY_MARGIN, TIGHT_DISK } from './recommend.js';
import * as accounts from './accounts.js';
import { createOwnersOnly, openPath as ownersOnlyOpen, closedClipPath, closedTvSignIn } from './owners-only.js';
import { createOnceLinks, oncePage, ONCE_PATH } from './once-link.js'; // one-time sign-in links (node once-link.js <id>)
import { createClosedNotify } from './closed-notify.js';
import { createPrivateMode } from './private-mode.js'; // closed to all but a few: no traces, finished = deleted // closed page: email sign-ups for when Lilin is back // owners-only: maintenance for everyone but the owners
import * as cleanup from './cleanup.js';
import * as pressure from './disk-pressure.js';
import { storageReport, pressureReturns } from './storage-report.js';
import { freeBytes as diskFreeBytes, mediaFreeTarget, sameDrive } from './disk-space.js';
import * as moviePark from './movie-park.js'; // films started and left for a day: off the disk, places kept
import * as live from './live.js';
import { NotesStore } from './notes.js';
import { NotesUploads, mediaType } from './notes-media.js';
import { NotesOcr } from './notes-ocr.js';
import * as noteShare from './note-share.js';
import * as listShare from './list-share.js'; // shared list links with a poster card, /c/l/<id>
import { WatchRooms } from './watch.js';
import * as social from './social.js';
import * as tabTaste from './tab-taste.js'; // Discover → Anime / Asian drama from your own history
import { handleWatchPage } from './watch-page.js';
import { creditsFor, creditsGuessFor, filmIntroFor, introFor, introUnchecked, initCredits, knownTimes, recapFor, storedIntro, storedRecap } from './credits.js';
import { createThemeMusic } from './theme-music.js'; // theme: theme music on show pages
import { createLiveTv } from './live-tv.js';
import { LiveChat } from './live-chat.js'; // livechat
import { liveToken } from './channels.js'; // livechat
import { createTvPicks, MAX_BYTES as PICK_MAX_BYTES } from './tv-picks.js';
import * as whatsNew from './whats-new.js';
import { languageOf, inLanguage, currentLanguage, translate, tr } from './i18n.js';
import { nextAnimeSeason } from './anime-season.js'; // Discover → Anime: Upcoming next season
import { WatchlistStore, runRound as watchlistRound, baselineFrom, filmOut, dropStaleReleaseDates } from './watchlist.js';
import { WaitStore, runWaits, viewOf as waitView, hereMessage as waitHere, targetKey as waitKey } from './waits.js'; // Get it when it's out
import { PushStore, KINDS as PUSH_KINDS } from './push.js';
import { Previews } from './previews.js';
import { svg as qrSvg } from './qr.js';
import { waitProgress, waitFetch } from './travel-waits.js';
import { TravelStore, QUALITIES as TRAVEL_QUALITIES, travelName, estimateBytes, validQuality, sendsTheEnd } from './travel.js';
import { isHomeRequest, describeRequest } from './network.js';
import { createTrust, unresolved } from './trust.js';
import { createAuth, signInPage, safeNext, clientAddress, addressBucket, TV_HEADER, isRemote } from './auth.js';
import { osOf, nameIpad, deviceName } from './device.js';
import { createViewAs } from './view-as.js'; // view as: an owner sees Lilin as someone else, read-only
import { createTitleDoctor } from './title-doctor.js'; // title doctor: everything known about a title's files, for the owner
import { storedMarkers } from './credits.js'; // title doctor: intro / recap / credits marks and where they came from
import { checkConfig } from './config-check.js';
import { raiseServer } from './priority.js';
import { startPlaybackGuard } from './playback-guard.js';
import { PhoneStreams, segmentIndex, heavyFor, appleAuto, pickAudio, probe as probePhone, copyKeyframes, PHONE_QUALITIES } from './phone-stream.js';
import { preferredAudio, audioCode, trackDetails } from './audio-pref.js';
import { tvPlays, tvQuality } from './tv-safe.js';
import { creditsSong } from '../public/credits-song.js';
import * as historyCleanup from './history-cleanup.js'; // owners: You → Clean up history
import { createAirDates } from './air-dates.js'; // episodes that came out before TMDB's date
import { createTimePlan, tzOf } from './time-plan.js'; // timeplan: Got 40 minutes?, a show's time to finish
import { PartialStreams, parsePartialId, roomGate } from './partial-stream.js';
import { PartMemory } from './part-memory.js';
import { ColdStarts, ourLimit } from './cold-start.js';
import { PlayheadService, playheadBinding, mergeStates } from './playhead.js';
import { ensurePlayhead } from './setup/playhead.js';

import { APP_DIR, DATA_DIR, CACHE_DIR, PUBLIC_DIR, dataDirProblem, ensureDataDir, closeSecrets } from './paths.js';
import * as preview from './preview.js';
import { pickBackdrop, rankBackdrops } from './backdrop.js';
import { createHeroCutouts } from './hero-cutouts.js'; // the wave behind the people on Discover's big pictures
import { createComingSoon } from './coming-soon.js'; // comingsoon: Discover's Coming soon row and page
import { isHollow } from './hollow.js'; // a switched-off episode's file with hardly any data in it
import { KeepAhead, WATCHING_DAYS } from './keep-ahead.js'; // the next episodes of what someone watches, until they're here
import { createNewEpisodes } from './new-episodes.js'; // New episodes this week: shows that just aired one
import { writeStateFile } from './state-file.js';
import { parseOutsideJson } from './json-body.js';
import { withoutPaths } from './plain-error.js';
import * as nightfall from './nightfall.js'; // nightfall: a one-off scene in one account's player

{
  const problem = dataDirProblem();
  if (problem) { console.error(problem); process.exit(1); }
  ensureDataDir();
}

// PORT=0 asks the system for any free port (the tests use it); PORT is the real one once listening.
let PORT = process.env.PORT?.trim() === '0' ? 0 : Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const trust = createTrust();
const MEDIA_DIR = process.env.MEDIA_DIR ? path.resolve(process.env.MEDIA_DIR) : null;
const TMDB_TOKEN = process.env.TMDB_TOKEN || '';
const TMDB_KEY = process.env.TMDB_API_KEY || '';
const TMDB_LANG = process.env.TMDB_LANG || 'en-US';
const QBIT_URL = (process.env.QBIT_URL || '').replace(/\/+$/, '');
// Unfinished downloads that fit are kept on this (faster) drive, see scratch.js; empty = off.
const SCRATCH_DIR = process.env.SCRATCH_DIR ? path.resolve(process.env.SCRATCH_DIR) : null;
const SCRATCH_RESERVE = Math.max(1, Number(process.env.SCRATCH_RESERVE_GB) || 40) * 1024 ** 3;
// Conversions' temporary copies: SCRATCH_DIR\convert unless another (fast) drive is given, so
// downloads and conversions don't share one SSD.
const CONVERT_SCRATCH_DIR = process.env.CONVERT_SCRATCH_DIR ? path.resolve(process.env.CONVERT_SCRATCH_DIR)
  : SCRATCH_DIR ? path.join(SCRATCH_DIR, 'convert') : null;
const CONVERT_SCRATCH_RESERVE = Math.max(1, Number(process.env.CONVERT_SCRATCH_RESERVE_GB) || 40) * 1024 ** 3;
const sameDriveAs = (a, b) => Boolean(a && b) && path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase();
const CONVERT_SHARES_SCRATCH = sameDriveAs(CONVERT_SCRATCH_DIR, SCRATCH_DIR);
// TVs live on the home network, so they're only offered to visitors who are at home.
const CAST_WHEN_AWAY = (process.env.CAST_WHEN_AWAY || 'off').toLowerCase() === 'on';
const castAllowed = async (req) => CAST_WHEN_AWAY || (await isHomeRequest(req)) !== false;

// LAN address TVs use to reach this server. Override with SERVER_IP.
function lanAddress() {
  if (process.env.SERVER_IP) return process.env.SERVER_IP;
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V|Tailscale|ZeroTier|Loopback/i.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      // VPN tunnels (WireGuard, TUN adapters) have no hardware address and a /32: TVs can't reach those.
      if (a.mac === '00:00:00:00:00:00' || a.netmask === '255.255.255.255') continue;
      if (/^169\.254\./.test(a.address) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)) continue;
      return a.address;
    }
  }
  return '127.0.0.1';
}
const LAN_IP = lanAddress();
const watchRooms = new WatchRooms({ avatarOf: (id) => accounts.userById(id)?.avatar || null });
// Artwork for a room's link preview, from the TMDB cache only (Discord's crawler doesn't wait long).
function watchArtwork(media) {
  const art = media.season == null ? shows.knownFilm(media.mediaKey, media.title, media.year) : shows.knownShow(media.title, media.year);
  // An episode shows its own still (full size: link previews are large), then the show's backdrop.
  // (A film has no still: `false?.replace` would throw, so films check the type first.)
  const still = media.season != null ? shows.knownEpisode(media.title, media.year, media.season, media.episode)?.still : null;
  const image = (typeof still === 'string' ? still.replace('/t/p/w300/', '/t/p/original/') : null) || art?.backdrop || art?.poster;
  return image ? { image } : null;
}
setInterval(() => watchRooms.cleanup(), 3000).unref();
// How many Watch Together rooms have people in them, for ops scripts that restart Lilin only when nobody would
// be thrown out (a restart ends every room). Rewritten every 15 s; readers treat an old `at` as unknown.
const ROOMS_FILE = path.join(DATA_DIR, '.lilin-rooms.json');
function writeRoomsFile() {
  const occupied = [...watchRooms.rooms.values()].filter((r) => r.members.size);
  const body = JSON.stringify({ at: Date.now(), occupied: occupied.length, people: occupied.reduce((n, r) => n + r.members.size, 0),
    live: occupied.filter((r) => r.live).length });
  fs.writeFile(`${ROOMS_FILE}.tmp`, body, { mode: 0o600 }, (e) => { if (!e) fs.rename(`${ROOMS_FILE}.tmp`, ROOMS_FILE, () => {}); });
}
setInterval(writeRoomsFile, 15000).unref();
// Live TV (live-tv.js, channels.js): always-on channels from the library, played in Watch Together rooms.
// Parked with LIVE_TV=off: no Live tab, channels or API, and the picks stop downloading (docs/live-tv.md).
// TV_REPORTS=on: the TV apps send how each video played (like the website's players) and why one stopped.
const TV_REPORTS = /^(on|1|true|yes)$/i.test(String(process.env.TV_REPORTS || '').trim());
const LIVE_TV = !/^(off|0|false|no)$/i.test(String(process.env.LIVE_TV || '').trim());
const LIVE_TV_NAME = String(process.env.LIVE_TV_NAME || '').trim().slice(0, 30) || 'Lilin TV';
// DESKTOP_APP_URL: where the desktop app's installers are (Tjabooo/lilin-desktop's releases/latest/download, or a mirror
// with the same file names). Set = the header's download button on Windows and Linux computers; blank = no button.
const DESKTOP_APP_URL = (() => {
  const v = String(process.env.DESKTOP_APP_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : null;
})();
const liveTvName = () => accounts.serverSettings().liveName || LIVE_TV_NAME;
// livechat: each channel's chat, kept past its room; closed to restricted people (live-chat.js)
const liveChat = new LiveChat({ file: path.join(DATA_DIR, '.lilin-live-chat.json'), userById: (id) => accounts.userById(id),
  isRestricted: accounts.isRestricted,
  rooms: watchRooms, tokenOf: liveToken });
const liveTv = createLiveTv({
  file: path.join(DATA_DIR, '.lilin-channels.json'), watchRooms, accounts, social, chat: liveChat,
  library: liveLibrary, genres: () => genres(), name: liveTvName,
  timesOf: async (item) => {
    const file = converter.originalFor(item.file) || item.file;
    return knownTimes(file, (await creditPeers(file)).siblings);
  },
  mediaFor: (key) => {
    const item = (libraryCache.items || []).find((i) => !i.converting && accounts.mediaKey(i.full) === key);
    if (!item) return null;
    try { return roomLibraryMedia(item.id); } catch { return null; }
  },
  picks: () => (tvPicks ? tvPicks.summary() : null),
});
// Live TV picks (tv-picks.js): films and shows the server downloads by itself for the channels, up to this many GB. 0 = off.
const LIVE_TV_PICKS_GB = Math.max(0, Number(process.env.LIVE_TV_PICKS_GB) || 0);
const PICKS_RESERVE = 300 * 1024 ** 3; // the media drive always keeps this much free for people's own downloads
const TV_PICK_TAG = 'lilin-tv';
const FRESH_DAYS = 14;                 // the Fresh channel: picks, plus anything that arrived this recently
const stories = createDownloadStories({ dataDir: DATA_DIR });
activity.initActivity({ dataDir: DATA_DIR, storyFor: (id) => stories.view(id), nameForUser: accounts.displayNameFor, avatarForUser: accounts.avatarForEmail, idForUser: accounts.idForEmail,
  watchesFor: (lines, opts) => pulse.watchesFor(lines, opts) }); // pulse: how each watch went, and which stops weren't one
dubGraft.init({ dataDir: DATA_DIR });
accounts.initAccounts({ dataDir: DATA_DIR, adminEmails: activity.adminEmails(), mediaDir: MEDIA_DIR,
  notesEmails: String(process.env.NOTES_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean),
  clipsEmails: String(process.env.CLIPS_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean) });
// Clips: owners only, and only those in CLIPS_EMAILS when it is set.
const canSeeClips = (req) => activity.isAdmin(req) && Boolean(accounts.userFor(req).canSeeClips);
// View as (view-as.js): an owner looks at Lilin as someone else, read-only. Starts and ends go in Activity under the owner.
const viewAs = createViewAs({
  userById: (id) => accounts.userById(id),
  userByEmail: (email) => { const id = accounts.idForEmail(email); return id == null ? null : accounts.userById(id); },
  record: (req, detail, user) => activity.record(req, 'viewas', detail, { user }),
  readJson: (req) => readJson(req, 4096),
});
// Title doctor (title-doctor.js): what Lilin knows about one title's files, gathered from the parts that keep it.
const titleDoctor = createTitleDoctor({
  library: (user) => libraryView(user),
  source: (id) => librarySource(id),
  converter,
  timing: (srt) => subsync.stateOf(srt),
  subDoctor: (file) => subDoctor.state[file] || null,
  markers: (file) => storedMarkers(file),
  aniskip: (file) => aniskipTimes(file, { wait: 2500 }),
  holders: (file) => { const key = accounts.mediaKey(file); return key ? accounts.holders(key).map((id) => accounts.userById(id)?.name).filter(Boolean) : []; },
  subtitlesOn: () => subtitles.subtitlesConfigured(),
});
reviews.initReviews(); // reviews: own table in the accounts database
moviePark.initMoviePark(); // films off the disk with their places kept: own table in the accounts database
lists.initLists(); // lists: own tables in the accounts database
ghosts.initGhosts(); // ghost reactions: own table in the accounts database
initPreviously(); // previously: where a video was when it ended (watch_stops), in the accounts database
queue.initQueue(); // queue: own table in the accounts database
// Notifications (push.js): a download is ready, a new episode arrived, a Watch Together invite.
const push = new PushStore(DATA_DIR);
// A member's invite requests, with the link and how it's doing once an owner said yes (invites.js state).
function inviteRequestsView(req, list) {
  const byId = new Map(invites.listInvites().map((i) => [i.id, i]));
  return list.map(({ token, ...r }) => {
    const inv = r.inviteId && byId.get(r.inviteId);
    return { ...r, invite: inv ? { state: inv.state, expires: inv.expires, url: `${clips.baseUrl(req)}/c/i/${inv.token}` } : r.inviteId ? { state: 'gone' } : null };
  });
}
// Sends `kind` to each person who has it switched on, in the background.
function notify(userIds, kind, message) {
  const ids = [...new Set(userIds)].filter((id) => id != null && (!privateMode?.on() || privateMode.allowed(id)) && push.hasDevice(id)
    && (kind === 'test' || accounts.userById(id)?.settings?.[PUSH_KINDS[kind]] !== false));
  if (!ids.length) return Promise.resolve(0);
  // Each person gets it in their own language (Settings → Language).
  const byLanguage = new Map();
  for (const id of ids) {
    const lang = accounts.userById(id)?.settings?.language || 'en';
    byLanguage.set(lang, [...(byLanguage.get(lang) || []), id]);
  }
  return Promise.all([...byLanguage].map(([lang, people]) => push.send(people, kind,
    { ...message, title: translate(message.title, lang), body: translate(message.body, lang) })
    .catch((err) => { console.warn(`[push] ${err.message}`); return 0; })))
    .then((sent) => sent.reduce((total, n) => total + (Number(n) || 0), 0));
}
const auth = createAuth({ dataDir: DATA_DIR, resolveLogin: (typed) => usernames.identityForLogin(typed), lilinSignsIn: () => Boolean(oidc?.configured) });
const tvPairing = createTvPairing();
const tvProfiles = createTvProfiles(auth.store.db); // profiles on a TV (Who's watching?)
const tvPairLimit = createPairLimit(); // sign-in codes asked for from outside the home network (tv-gateway.js)
// Scan to sign in on a computer (signin-link.js): the sign-in page's QR codes, approved from a signed-in phone.
const webPairing = createTvPairing({ ttl: WEB_TTL_MS, maxPending: 300 });
const webPairLimit = createPairLimit({ max: 40 });
const tvDeviceLimit = createPairLimit({ max: 30 }); // new TV device keys handed out over the internet
// The Jellyfin plugin (jellyfin.js, jellyfin/): someone's own Jellyfin server showing their Lilin library.
const jellyfin = createJellyfin({
  dataDir: DATA_DIR,
  version: VERSION,
  libraryFor: jellyfinLibrary,
  resolveItem: jellyfinItem,
  sendVideo, sendJson, readJson, clientAddress,
  userById: accounts.userById,
  saveProgress: (...args) => saveProgressAllVersions(...args),
  progressOf: accounts.progressOf,
  readSubtitle: subtitles.readSubtitle,
  displayName: (user) => user.name || accounts.displayNameFor(user.email) || 'Home network',
});
watchRooms.attachStore(social.partyStore); // planned watch parties survive restarts
const personName = (id) => accounts.userById(id)?.name || 'Someone';
const avatarOf = (id) => accounts.userById(id)?.avatar || null;
// friends: who a person may see in social spots. Restricted people see nobody else (blind); nobody sees them (hide).
const socialSight = (user) => ({ blind: accounts.isRestricted(user), hide: new Set([...accounts.restrictedIds(), ...accounts.privateTitleActivityIds(user.id, friends.friendIds(user.id))]) });
const notes = new NotesStore(DATA_DIR, { fileDir: process.env.NOTES_FILES_DIR });
const watchlist = new WatchlistStore(DATA_DIR);
const waitStore = new WaitStore(path.join(DATA_DIR, '.lilin-waits.json')); // waits.js: "Get it when it's out"
// Text in Notes images becomes search keywords. Uploads are read right away; older images catch up after startup.
const notesOcr = new NotesOcr(notes);
// Previews of shared notes: video/image copies Discord can show. Shared notes get theirs at startup too.
const sharedMedia = new noteShare.SharedMedia(notes, { cacheDir: path.join(CACHE_DIR, 'notes-share') });
setTimeout(() => { for (const note of notes.sharedNotes()) sharedMedia.prepare(note); }, 5000).unref();
// Timeline previews: keyframe storyboards the player shows while you hover the seek bar.
const previews = new Previews(path.join(CACHE_DIR, 'previews'));
// Download to phone: small copies to take along (travel.js). The person who asked hears when one is ready.
const travel = new TravelStore({
  dataDir: DATA_DIR,
  dir: process.env.TRAVEL_DIR ? path.resolve(process.env.TRAVEL_DIR) : path.join(CACHE_DIR, 'travel'),
  keepDays: Math.max(1, Number(process.env.TRAVEL_KEEP_DAYS) || 7),
  maxBytes: Math.max(1, Number(process.env.TRAVEL_MAX_GB) || 50) * 1024 ** 3,
  resolve: travelSource,
  onChange: (userIds) => { for (const userId of userIds) live.publish('travel', { audience: 'user', userId }); },
  onReady: (userIds, row) => notify(userIds, 'download', { title: 'Ready for your phone',
    body: `${row.title} is ready. Open Lilin and save it on your phone before you go offline.`, url: '/?travel=1#library', tag: `travel-${row.copy_key}` }),
});
setTimeout(() => travel.resume(), 20_000).unref();
// Live update: the new server picks the queue up (resume above), so this one stops encoding at once.
lifecycle.onDrain(() => travel.handOver());
setInterval(() => travel.sweep(), 6 * 3600 * 1000).unref();
const notesUploads = new NotesUploads(notes, { onFile: () => notesOcr.kick() });
setTimeout(() => notesOcr.kick(), 30000).unref();
setInterval(() => { try { notesUploads.prune(); } catch { /* retried on the next upload */ } }, 3600000).unref();
house.initHouse({
  dataDir: DATA_DIR,
  mediaDir: MEDIA_DIR,
  clipsDir: process.env.CLIPS_DIR ? path.resolve(process.env.CLIPS_DIR) : null,
  qbitCheck: QBIT_URL ? async () => (await qbitRequest('/api/v2/app/version')).ok : null,
});
// pulse: playback health beacons and the drives' fill forecast (own tables in the accounts database)
pulse.initPulse({ nameForUser: accounts.displayNameFor, avatarForUser: accounts.avatarForEmail, idForUser: accounts.idForEmail, around: load.around });
diskForecast.initDiskForecast({ dirs: [{ label: 'Media', dir: MEDIA_DIR, onSample: reportStorage }, { label: 'Clips', dir: process.env.CLIPS_DIR ? path.resolve(process.env.CLIPS_DIR) : null }] });
load.initLoad({
  dataDir: DATA_DIR,
  mediaDir: MEDIA_DIR,
  clipsDir: process.env.CLIPS_DIR,
  ipName: house.hostForIp,
  conversionStatus: () => converter.converterStatus().current,
  behind: () => phoneStreams.starved(),
  torrentsUp: QBIT_URL ? async () => {
    const r = await qbitRequest('/api/v2/transfer/info');
    const t = await r.json();
    return { up: t.up_info_speed || 0, down: t.dl_info_speed || 0, upLimit: t.up_rate_limit || null };
  } : null,
});
// Playback first: this process a step above normal, background jobs below it (priority.js), and
// downloads on qBittorrent's alternative speed limits while anyone is watching (playback-guard.js).
raiseServer();
startPlaybackGuard({
  watching: () => load.watching() || activity.anyonePlaying(), // a live update: the video may still come from the old worker
  // someone watching a torrent while it downloads: global limits would cap that torrent too
  streamingDownload: () => [...partialStreams.entries.values()].some((e) => e.opened && Date.now() - e.last < 60_000 && !partialStreams.status(e).done),
  qbit: QBIT_URL ? (endpoint, init) => qbitRequest(endpoint, init) : null,
  stateFile: path.join(DATA_DIR, '.lilin-playback.json'),
});
shows.initShows({ dataDir: DATA_DIR });
anime.initAnime({ dataDir: DATA_DIR });
animeMap.init({ cacheDir: CACHE_DIR }).catch(() => {});
imdbRatings.init({ cacheDir: CACHE_DIR, enabled: process.env.IMDB_RATINGS !== 'off' }).catch(() => {}); // imdb: weekly datasets
setInterval(() => imdbRatings.refresh().catch(() => {}), 6 * 3600 * 1000).unref();
filler.initFiller({ cacheDir: CACHE_DIR, enabled: process.env.FILLER_GUIDE !== 'off' }); // filler
setInterval(() => animeMap.refresh().catch(() => {}), 6 * 3600 * 1000).unref();
initCredits({ dataDir: DATA_DIR });
// AniSkip: the community's opening/ending/recap times for anime, where Lilin's own search found nothing (aniskip.js).
const aniskip = createAniSkip({ dataDir: DATA_DIR, malIdOf: anime.malIdOf });
// What's new (whats-new.js): update notes everyone sees once, and an id for the web app being served.
whatsNew.initWhatsNew(path.join(APP_DIR, 'whats-new.json'));
const WEB_BUILD = whatsNew.buildId(['index.html', 'app.js', 'style.css'].map((f) => path.join(PUBLIC_DIR, f)));
// Each new update is also sent once as a notification to everyone who hasn't read it yet and has
// Settings → Notifications → Lilin updates on (whats-new.js updatesToPush/pushFor). Checked shortly
// after start and every two minutes, so a note added without a restart goes out too.
const UPDATE_PUSHES_FILE = path.join(DATA_DIR, '.lilin-update-pushes.json');
async function pushNewUpdates() {
  let pushed = [];
  try { pushed = JSON.parse(fs.readFileSync(UPDATE_PUSHES_FILE, 'utf8')).pushed || []; } catch { /* none yet */ }
  const fresh = whatsNew.updatesToPush(pushed);
  if (!fresh.length) return;
  // Written before sending: a crash halfway must never send the same update twice.
  const ids = fresh.map((e) => e.id);
  fs.writeFileSync(UPDATE_PUSHES_FILE, JSON.stringify({ pushed: [...ids, ...pushed].slice(0, 200) }, null, 1));
  let people = 0, devices = 0;
  for (const { id } of accounts.listUsers()) {
    const user = accounts.userById(id);
    if (!user || !push.hasDevice(id) || user.settings?.pushUpdate === false) continue;
    const message = inLanguage(user.settings?.language || 'en', () => whatsNew.pushFor(user, ids, { tr }));
    if (!message) continue;
    people++;
    devices += await push.send([id], 'update', message).catch((err) => { console.warn(`[push] ${err.message}`); return 0; });
  }
  console.log(`[push] update ${ids.join(', ')}: sent to ${people} ${people === 1 ? 'person' : 'people'} (${devices} device${devices === 1 ? '' : 's'})`);
}
// Lilin Wrapped release day (social.wrappedSeason): one "your year is here" notification per person who
// watched something, under the same Lilin updates switch. Sent years are kept in DATA_DIR/.lilin-wrapped-pushes.json.
const WRAPPED_PUSHES_FILE = path.join(DATA_DIR, '.lilin-wrapped-pushes.json');
async function pushWrapped() {
  let sent = [];
  try { sent = JSON.parse(fs.readFileSync(WRAPPED_PUSHES_FILE, 'utf8')).years || []; } catch { /* none yet */ }
  const year = social.wrappedPushDue(sent);
  if (!year) return;
  fs.writeFileSync(WRAPPED_PUSHES_FILE, JSON.stringify({ years: [year, ...sent] })); // before sending: never twice
  let people = 0;
  for (const { id } of accounts.listUsers()) {
    const user = accounts.userById(id);
    if (!user || !push.hasDevice(id) || user.settings?.pushUpdate === false) continue;
    const w = social.wrapped(id, year, personName);
    if (w.empty) continue;
    const message = inLanguage(user.settings?.language || 'en', () => ({
      title: tr('Your Lilin Wrapped {0} is here', year),
      body: w.topShow ? tr('{0} hours watched, and one show you couldn’t stop watching. Tap to see your year.', Math.max(1, Math.round(w.seconds / 3600)))
        : tr('{0} hours watched. Tap to see your year.', Math.max(1, Math.round(w.seconds / 3600))),
      url: `/?wrapped=${year}`, tag: 'lilin-wrapped',
    }));
    people++;
    await push.send([id], 'update', message).catch((err) => console.warn(`[push] ${err.message}`));
  }
  console.log(`[push] Wrapped ${year}: sent to ${people} ${people === 1 ? 'person' : 'people'}`);
}
const runUpdatePushes = () => {
  pushNewUpdates().catch((err) => console.warn(`[push] update notes: ${err.message}`));
  pushWrapped().catch((err) => console.warn(`[push] Wrapped: ${err.message}`));
};
setTimeout(runUpdatePushes, 20000).unref();
setInterval(runUpdatePushes, 120000).unref();
// The preview switch (preview.js): a second web app this browser can opt into at /preview.
const PREVIEW_DIR = preview.previewDir();
const androidTv = createAndroidTv({ port: () => PORT }); // the Android TV app's install page and file (tv/android)
const tvOpen = createTvOpen();
lifecycle.onDrain(() => tvOpen.close());
// Phone keyboard (tv-type.js): Search is open on a TV, so the phones of whoever is in there get a text box.
const tvType = createTvType({ changed: (userId) => live.publish('tv-type', { audience: 'user', userId }) });
lifecycle.onDrain(() => tvType.close());
const agentOf = (req) => String(req.headers['user-agent'] || '').slice(0, 300) || null;
// "LG TV", "Fire TV", …; null for a computer's browser trying the TV app.
const tvKind = (agent) => { const os = osOf(agent); return !os || ['Windows', 'Mac', 'Linux', 'iPhone', 'iPad'].includes(os) ? null : os === 'Android' ? 'Android TV' : os; };
const tvIdOf = (device) => device.slice(0, 16); // what pages see; the device itself is only known here
const tvReach = new Map(); // page id -> device
const tvDeviceOf = (id) => tvReach.get(id);
function tvsFor(user, req) {
  const list = tvOpen.reachable({ userId: user.id, atHome: !req.auth.remote });
  for (const tv of list) tvReach.set(tvIdOf(tv.device), tv.device);
  return list.map((tv) => ({ id: tvIdOf(tv.device), name: tv.name, home: tv.home }));
}
const downloadPause = createDownloadPause({ file: path.join(DATA_DIR, '.lilin-download-pause.json') });
const tvVersion = createTvVersion({ dir: path.join(PUBLIC_DIR, 'tv-rs'), android: androidTv.app, file: path.join(DATA_DIR, '.lilin-tv-update.json'), numbers: path.join(DATA_DIR, '.lilin-tv-versions.json') });
const webBuildFor = (req) => (preview.inPreview(req, PREVIEW_DIR) ? preview.previewBuild(PREVIEW_DIR) : WEB_BUILD);
screenTime.initScreenTime({ dataDir: DATA_DIR });
clips.initClips({ dataDir: DATA_DIR, cacheDir: CACHE_DIR, getEncoder: () => converter.converterStatus().encoder });
editor.initEditor({ dataDir: DATA_DIR, cacheDir: CACHE_DIR });
clips.watchClips(() => live.publish('clips', { audience: 'clips' })); // a new clip shows up in open Clips tabs
ideas.initIdeas({ dataDir: DATA_DIR });
exitWhy.initExitWhy({ dataDir: DATA_DIR }); // exitwhy
notices.initNotices({ dataDir: DATA_DIR });
friends.initFriends(); // friends: friend_links in .lilin.db
feed.initFeed(); // the Friends tab: feed_hearts in .lilin.db
pacts.initPacts(); // together: pacts and pact_notes in .lilin.db
profiles.initProfiles(); // profiles: profiles in .lilin.db
wraps.initWraps(); // finish: wraps (one stamp per person and finished show) in .lilin.db
profileBanner.initBanners({ dataDir: DATA_DIR }); // profiles: uploaded banners in .lilin-banners
commentImages.initCommentImages({ dataDir: DATA_DIR }); // profiles: comment pictures in .lilin-comment-images
letterboxd.initLetterboxd(); // letterboxd: linked accounts and what was imported from them
// Linked Letterboxd feeds are read again every few hours (letterboxd.SYNC_EVERY); checked every 20 minutes.
setInterval(() => letterboxd.syncRound().catch((e) => console.log(`[letterboxd] ${e.message || e}`)), 20 * 60 * 1000).unref();
// Linked anime lists likewise (anime-lists.js SYNC_EVERY), on the same 20-minute check.
setInterval(() => animeLists.syncRound().catch((e) => console.log(`[anime-lists] ${e.message || e}`)), 20 * 60 * 1000).unref();
medialog.initMedialog(); // medialog: connected Medialog accounts and the copy of their library
// Connected Medialog libraries are read again every few hours (medialog.SYNC_EVERY), on the same 20-minute check.
setInterval(() => medialog.syncRound({ titleOf: medialogTitle }).catch((e) => console.log(`[medialog] ${e.message || e}`)), 20 * 60 * 1000).unref();
scout.initScout({ dataDir: DATA_DIR }); // scout
moments.initMoments({ dataDir: DATA_DIR, cacheDir: CACHE_DIR, encoder: () => converter.converterStatus().encoder, // friends: Moments
  resolve: async (key) => { const i = key && (await scanLibrary())?.find((x) => accounts.mediaKey(x.full) === key); return i ? converter.preferConverted(i.full) : null; },
  ready: (m, ids) => { // a moment sent to friends can be watched now: tell them
    const from = accounts.userById(moments.ownerOf(m.id))?.name || 'Someone';
    notify(ids, 'share', { title: `${from} sent you a moment`, body: m.note || [m.title, m.label].filter(Boolean).join(' · '), url: `/?moment=${m.id}`, tag: `moment-${m.id}` });
    for (const id of ids) live.publish('moments', { audience: 'user', userId: id });
  } });
manga.initManga({ cacheDir: CACHE_DIR }); // read: shrunk covers in CACHE_DIR/manga-covers
books.initBooks({ cacheDir: CACHE_DIR }); // books: scans and watches BOOKS_DIR; covers in CACHE_DIR/book-covers
reading.initReading(); // reading: highlights, reading time, chapter alerts (own tables in the accounts database)
// reading: a followed comic got new chapters → the people who follow it hear about it. Every 20 minutes, from
// Suwayomi's own database (no source requests; Suwayomi's updater fetches new chapters itself).
if (manga.enabled()) {
  const chapterAlerts = async () => {
    try {
      for (const s of reading.newChapters(await manga.followedSeries())) {
        notify(s.followers, 'chapter', { title: s.added === 1 ? `New chapter of ${s.title}` : `${s.added} new chapters of ${s.title}`, body: s.latest.name, url: `/?comic=${s.mangaId}#read`, tag: `chapter-${s.mangaId}` });
      }
    } catch (e) { if (!/isn.t answering|ECONNREFUSED/.test(e.message)) console.warn(`[reading] chapter alerts: ${e.message}`); }
  };
  setTimeout(chapterAlerts, 3 * 60000).unref?.();
  setInterval(chapterAlerts, 20 * 60000).unref?.();
}
// LikLok (the clip feed) was removed 2026-12-13: its tables go with it.
accounts.database().exec('DROP TABLE IF EXISTS liklok_clips; DROP TABLE IF EXISTS liklok_scanned; DROP TABLE IF EXISTS liklok_events; DROP TABLE IF EXISTS liklok_nope; DROP TABLE IF EXISTS liklok_meta;');
// lines: quote search (quote-search.js). Every subtitle line beside the videos in an FTS5 index of its own
// (CACHE_DIR/lines.db), in English, Swedish and everyone's subtitle and app language. QUOTE_SEARCH=off hides it.
const quoteSearchOn = () => process.env.QUOTE_SEARCH !== 'off' && Boolean(MEDIA_DIR);
function quoteLanguages() {
  const langs = new Set(['en', 'sv']);
  for (const { settings } of accounts.database().prepare('SELECT settings FROM users').all()) {
    try { const s = JSON.parse(settings || '{}'); for (const l of [s.subLang, s.language]) if (l) langs.add(String(l).toLowerCase()); } catch { /* defaults */ }
  }
  return [...langs].filter((l) => subtitles.validLang(l));
}
const quotes = createQuoteSearch({ cacheDir: CACHE_DIR, library: () => liveLibrary(), languages: quoteLanguages,
  clean: (text, srt, lang) => (lang === 'en' ? cleanSubtitle(text, { lang }) : text),
  log: (m) => console.log(`[lines] ${m}`) });
if (quoteSearchOn()) quotes.start();
let quoteLibrary = { at: 0, items: [] }; // searches run as you type: the library is looked at once a minute
async function quoteItems() {
  if (Date.now() - quoteLibrary.at > 60_000) quoteLibrary = { at: Date.now(), items: await liveLibrary() };
  return quoteLibrary.items;
}
// previously: "Last time" for a show or film someone comes back to (previously.js): the last episode they watched and
// the last lines they heard before they stopped, from the subtitles saved beside the video.
function savedLines(id, langs) {
  const file = converter.preferConverted(librarySource(id));
  for (const lang of new Set([...langs, ...subtitles.localLanguages(file)])) {
    const srt = subtitles.validLang(lang) && subtitles.findSidecar(file, lang);
    if (srt) return { lang, file: srt };
  }
  return null;
}
// One line (one-line.js): a film picked by one sentence from it.
const oneLine = createOneLine({ lines: quotes });
// Soft landing (soft-landing.js): where a TV picks a video up again after a day away, or null for where it asked.
async function softLanding(user, id, at) {
  const listed = librarySource(id);
  const saved = accounts.progressOf(user.id)[`m:${accounts.mediaKey(listed)}`];
  if (softPoint(saved, at) == null) return null; // not that long ago: nothing to read
  const srt = savedLines(id, [user.settings?.subLang, 'en'].filter(Boolean));
  const cues = srt ? parseSrt(decodeSubtitle(await fs.promises.readFile(srt.file))).map((c) => ({ start: c.start / 1000, end: c.end / 1000 })) : [];
  const intro = storedIntro(converter.originalFor(listed) || listed);
  return softPoint(saved, at, { cues, introEnd: intro?.end ?? null });
}
const previously = createPreviously({
  items: () => quoteItems(), progressOf: (userId) => accounts.progressOf(userId),
  subtitle: savedLines,
  tidy: (srt) => subtitles.dropSubtitleCredits(subtitles.dropStereoTwins(srt)),
  episode: async (id, season, episode) => (tmdbOn() ? seasonEpisodes(await cachedTmdb(`/tv/${id}/season/${season}`, { append_to_response: 'credits' }, 6 * 3600 * 1000))
    .find((e) => e.number === episode) || null : null),
});
// pick: Pick together (match.js): everyone swipes the same posters; a title everyone says yes to is a match.
const match = createMatch({
  tmdb: (endpoint, params, lang) => (TMDB_LANGUAGES[lang] ? tmdb(endpoint, params, TMDB_LANGUAGES[lang]) : tmdb(endpoint, params)),
  mapTitle, hasDevice: (id) => push.hasDevice(id), notify, publish: (userId) => live.publish('match', { audience: 'user', userId }),
  serverKeys: async () => (await liveLibrary()).map((i) => i.titleKey).filter(Boolean),
  // a match becomes a Watch Together room (or a planned party) on the server's copy of the film, added to your library
  startRoom: async (user, card, { clientId, startsAt }) => {
    const items = (await libraryVisibleItems(await scanLibrary(), user)) || [];
    const ids = await shows.filmInfo(items.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), null);
    const copies = items.filter((i) => i.season == null && Number(ids.get(i.id)?.tmdbId) === Number(card.id) && !ids.get(i.id)?.movieAmbiguous);
    const mine = accounts.libraryOf(user.id);
    const copy = copies.find((i) => mine.has(accounts.mediaKey(i.full))) || copies[0];
    if (!copy) throw new HttpError(409, 'That film isn’t on the server yet. Open it to download it first.');
    if (accounts.addEntry(user.id, accounts.mediaKey(copy.full), 'added')) live.publish('library', { audience: 'user', userId: user.id });
    const media = roomLibraryMedia(copy.id);
    const room = startsAt != null ? watchRooms.plan(user, media, startsAt) : watchRooms.create(user, media, String(clientId || ''), 0);
    if (startsAt != null) live.publish('parties');
    return room;
  },
});
// timeplan: what fits in the time someone has (Discover's "Got 40 minutes?") and how long a show still takes them.
const timePlan = createTimePlan({
  tmdb: (endpoint) => tmdb(endpoint), library: () => liveLibrary(), watchlist: (userId) => watchlist.list(userId),
  seeds: (userId) => profiles.forYouSeeds(userId), similar: async (type, id) => titlePage(type, await titlePageData(type, id)).similar,
  lastFinished: (userId) => social.lastFinished(userId), finishedEpisodes: (userId) => social.finishedEpisodes(userId),
  hiddenOf: (userId) => accounts.continueHiddenOf(userId), disliked: (userId) => social.dislikedKeys(userId),
});
// The TV apps' For you and Because you watched rows (the website ranks its own in the browser).
const tvForYou = createTvForYou({
  seeds: (userId, type) => (type === 'anime' ? tabSeedsFor(userId, 'anime') : profiles.forYouSeeds(userId)),
  similar: async (type, id) => titlePage(type, await titlePageData(type, id)),
  genres, popular: async (g, type) => (await discoverGenre({ type, movieGenre: g.movie || null, tvGenre: g.tv || null, sort: 'popular', page: 1 })).results || [],
});
invites.initInvites({ dataDir: DATA_DIR, onEvent: activity.record, onJoin: accounts.joinedWith, passwordFor: (email) => Boolean(oidc.configured) && auth.hasPassword(email) });
inviteRequests.initInviteRequests({ dataDir: DATA_DIR });
// Lilin as the sign-in provider for Cloudflare Access (oidc.js): with it set up, invites sign people
// straight in and everyone signing in through Access is asked to pick a Lilin password.
const oidc = createOidc({
  dataDir: DATA_DIR, auth, nameFor: (email) => accounts.displayNameFor(email),
  onSignIn: (req, email) => activity.record(req, 'signin', 'Signed in to Lilin', { user: email }),
});
// A kill switch for the switch (and username invites): set true to send everyone back to email sign-up.
// 2026-11-23 the first switches looped at Cloudflare (revoking the old email's sign-ins); fixed in usernames.js/auth.js.
const USERNAMES_PAUSED = false;
usernames.initUsernames({ auth, activity, invites, envFile: ENV_FILE, logDirs: [path.join(APP_DIR, 'logs')] });
// Signed in through Access/a proxy but no Lilin password yet: the app blocks until they pick one.
const needsPassword = (req) => oidc.configured && req.auth?.via === 'proxy' && Boolean(req.auth.email) && !auth.hasPassword(req.auth.email);
cast.initCasting({ lanIp: LAN_IP });
subsync.initSubsync({ dataDir: DATA_DIR, cacheDir: CACHE_DIR, audioShift: (video) => converter.syncState(video).shift });
// English subtitles get OCR mistakes fixed as they're served, using words learned from the library.
initSubfix({ roots: [MEDIA_DIR], cacheFile: path.join(CACHE_DIR, 'subtitle-words.json') });
// English subtitles get the title's character names right ("cuddy" → "Cuddy") from its TMDB cast
// list, even when every release of the show writes them in lowercase (see subfix.js). Main
// characters (3+ episodes, top 20 billed in a film) are trusted more than one-off roles.
async function castOf(video) {
  if (!tmdbOn()) return [];
  const media = parseFile(video);
  const tv = media.season != null;
  const id = (tv ? shows.knownShow(media.title, media.year) : shows.knownFilm(accounts.mediaKey(video), media.title, media.year))?.id;
  if (!id) return [];
  const d = await cachedTmdb(tv ? `/tv/${id}/aggregate_credits` : `/movie/${id}/credits`, {}, 24 * 3600 * 1000);
  return (d.cast || []).flatMap((c) => (c.roles ? c.roles.map((r) => ({ name: r.character, main: r.episode_count >= 3 })) : [{ name: c.character, main: c.order < 20 }])).filter((c) => c.name);
}
subtitles.setCharacterSource(castOf);
// Forgiving search (search-forgive.js, title-index.js): "mikey17" finds Mickey 17, "bleach season 2, episode 45"
// offers that episode. SEARCH_INDEX=local keeps the index to the library and earlier searches (no TMDB export
// downloads); off turns the corrections off (episode jumps stay).
const searchIndexMode = () => (/^(off|no|false|0)$/i.test(process.env.SEARCH_INDEX || '') ? 'off' : /^local$/i.test(process.env.SEARCH_INDEX || '') ? 'local' : 'on');
const titleIndex = createTitleIndex({ dataDir: DATA_DIR, mode: searchIndexMode(), tmdb: (endpoint, params) => tmdb(endpoint, params),
  known: () => shows.knownTitles(), log: (line) => console.log(`[search] ${line}`) });
if (TMDB_TOKEN || TMDB_KEY) titleIndex.start();
const forgiving = createForgivingSearch({ index: searchIndexMode() === 'off' ? null : titleIndex,
  showDetails: (id) => cachedTmdb(`/tv/${id}`, {}, 3600 * 1000),
  seasonDetails: (id, n) => cachedTmdb(`/tv/${id}/season/${n}`, {}, 3600 * 1000),
  log: (line) => console.log(`[search] ${line}`) });
// TMDB's titles for a search, ranked (title-search.js): multi-search, plus the film and series searches page by page
// when the title is short or has a year ("9", "Up 2009"). cached: a correction's search (the same ones come back).
async function catalogueSearch(search, { cached = false } = {}) {
  const ask = cached ? (endpoint, params) => cachedTmdb(endpoint, params, 30 * 60000) : tmdbForViewer;
  const multiPromise = ask('/search/multi', { query: search.title, include_adult: 'false' });
  let answers;
  if (needsExactCatalogueFallback(search)) {
    const [multi, movieFirst, tvFirst] = await Promise.all([
      multiPromise,
      ask('/search/movie', catalogueParams(search, 'movie')),
      ask('/search/tv', catalogueParams(search, 'tv')),
    ]);
    const [moviePages, tvPages] = await Promise.all([
      exactCataloguePages(search, 'movie', movieFirst),
      exactCataloguePages(search, 'tv', tvFirst),
    ]);
    answers = [multi, ...moviePages, ...tvPages];
  } else {
    answers = [await multiPromise];
  }
  return mergeCatalogueResults(search, answers.map((data) => data.results || [])).filter(onlyScreen);
}
// An episode a search asked for ("bleach season 2, episode 45"): the show and where that episode is on TMDB.
function episodeJump(e) {
  const show = mapTitle(e.show, 'tv');
  if (!e.season) return { show, missing: e.missing || null };
  const today = new Date().toISOString().slice(0, 10);
  return { show, season: e.season, episode: e.episode, name: e.name, seasonName: e.seasonName, airDate: e.airDate,
    still: e.still ? `https://image.tmdb.org/t/p/w300${e.still}` : null, upcoming: Boolean(e.airDate && e.airDate > today), asked: e.asked };
}
// One TMDB title as a search result (forgiving search adds titles TMDB's word search can't see: "Fullmetal …").
async function catalogueItem(type, id) {
  const d = await cachedTmdb(`/${type}/${id}`, {}, 3600 * 1000);
  return d?.id ? { ...d, media_type: type, genre_ids: (d.genres || []).map((g) => g.id) } : null;
}
// MAGIc search (magic-search.js): a film or show from what someone remembers, found through
// Wikipedia's plot write-ups and TMDB (no language model). MAGIC_SEARCH=off hides it.
const magicOn = () => process.env.MAGIC_SEARCH !== 'off' && tmdbOn();
const WIKI_AGENT = 'Lilin (https://github.com/Tjabooo/lilin; media server MAGIc search)';
async function magicWiki(lang, params) {
  const r = await fetch(`https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': WIKI_AGENT, 'Api-User-Agent': WIKI_AGENT }, signal: AbortSignal.timeout(10000),
  });
  if (r.status === 429) throw Object.assign(new Error('Wikipedia asked us to slow down'), { code: 'busy' });
  if (!r.ok) throw new Error(`Wikipedia answered ${r.status}`);
  return r.json();
}
const WEEK = 7 * 24 * 3600 * 1000;
const magic = createMagicSearch({
  wiki: magicWiki,
  // A Wikidata item → the TMDB film or series it is (TMDB keeps Wikidata IDs); anything else is null.
  findTmdb: async (qid) => {
    if (!/^Q\d+$/.test(qid)) return null;
    const d = await cachedTmdb(`/find/${qid}`, { external_source: 'wikidata_id' }, WEEK);
    const m = (d.movie_results || []).find((x) => !x.adult), t = (d.tv_results || []).find((x) => !x.adult);
    return m ? mapTitle(m, 'movie') : t ? mapTitle(t, 'tv') : null;
  },
  extra: async (t) => {
    const d = await cachedTmdb(`/${t.type}/${t.id}/keywords`, {}, WEEK);
    return { text: (d.keywords || d.results || []).map((k) => k.name).join(' ') };
  },
  log: (m) => console.log(`[magic-search] ${m}`),
});
const magicUses = new Map(); // user id → recent search times (a few dozen an hour each)

// Broken English subtitles are guided by a human-made one of the same episode (subtitles.js).
subtitles.setReferenceSource({
  dir: path.join(CACHE_DIR, 'subtitle-references'),
  info: (video) => infoFor(video),
});
// The video's own subtitle tracks come before downloads. During Play now `info.hashFile` is the partial file.
subtitles.setOwnTracks({
  languages: (file, info) => subsync.embeddedLanguages(info?.hashFile || file),
  use: (file, info, lang) => {
    // growing: torrents that download straight into the library have hashFile === file while still partial.
    const growing = Boolean(info?.hashFile && (info.growing || info.hashFile !== file));
    return subsync.useOwnTrack(growing ? info.hashFile : file, subtitles.sidecarPath(file, lang), lang, { growing });
  },
  replaceable: (srt, opts) => subsync.replaceable(srt, opts),
  growing: (srt) => subsync.isGrowing(srt),
});
// Downloaded subtitles that can't be lined up: the next best uploads are tried.
subsync.setOtherUploads((srt, video, lang) => subtitles.otherUploads(video, infoFor(video), lang, srt));
// Another film's subtitles (subsync.js wrongFilm): those uploads are never picked for this video again, and the
// next best one is fetched (at most twice per file and server run, so a badly filed film can't eat the daily limit).
const wrongRefetches = new Map();
subsync.setWrongFilm((srt, video, lang) => {
  const n = subtitles.rejectUpload(srt);
  console.log(`[subtitles] ${path.basename(srt)}: another film's subtitles; ${n} upload${n === 1 ? '' : 's'} won't be picked for it again`);
  const tries = wrongRefetches.get(srt) || 0;
  if (tries >= 2 || !lang || !fs.existsSync(video)) return;
  wrongRefetches.set(srt, tries + 1);
  subtitles.ensureSubtitle(video, infoFor(video), lang, { patient: true })
    .catch((e) => console.log(`[subtitles] ${path.basename(srt)}: no other ${lang} subtitles yet (${e.message})`));
});
subtitles.initSubtitles({
  dataDir: DATA_DIR,
  // Downloaded subtitles get their timing checked in the background. Even a file-hash match is checked:
  // uploads are often tagged with the wrong release, and an in-sync file costs only a quick check.
  onDownload: (video, srt) => {
    if (subsync.autoSyncEnabled()) subsync.queueSync(srt, video);
  },
});

const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.m4a': 'audio/mp4', // editor: songs
  '.avi': 'video/x-msvideo',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}


// Manual release search for an anime title (?tv= / ?movie= TMDB id): its context, or null.
async function animeContextForSearch(params) {
  const type = params.get('tv') ? 'tv' : params.get('movie') ? 'movie' : null;
  const id = Number(params.get(type || ''));
  if (!type || !Number.isSafeInteger(id) || id <= 0 || !(TMDB_TOKEN || TMDB_KEY)) return null;
  const have = anime.contextFor(type, id);
  if (have) return have;
  try {
    const details = await tmdb(`/${type}/${id}`);
    if (!anime.isAnimeDetails(details)) return null;
    // At most a few seconds: the context keeps building for the next search.
    const built = anime.buildContext(type, id, tmdb, { details });
    built.catch(() => {});
    return await Promise.race([built, new Promise((ok) => setTimeout(() => ok(null), 4000))]);
  } catch { return null; }
}
// "Frieren: Beyond Journey's End S01E31" -> "Sousou no Frieren 31"; a season or title search -> the name.
function animeQuery(query, ctx) {
  const main = ctx.queryTitles[0];
  if (!main || shows.showKey(main) === shows.showKey(query)) return null;
  const ep = /\bS(\d{1,2})\s?E(\d{1,4})\b/i.exec(query);
  const s = ep && ctx.seasons.find((x) => x.n === Number(ep[1]));
  return ep ? `${main} ${String(s ? s.start + Number(ep[2]) - 1 : Number(ep[2])).padStart(2, '0')}` : main;
}
// A release of this anime (any of its names), and of the season/episode the query names.
function animeMatches(query, name, ctx) {
  const list = anime.resolve(anime.parseAnimeName(name), ctx);
  const parsed = anime.parseAnimeName(name);
  const ours = list || (parsed && ctx.keys.includes(shows.showKey(parsed.title))) || ctx.keys.includes(shows.showKey(parseName(name, { file: false }).title));
  if (!ours) return false;
  const ep = /\bS(\d{1,2})\s?E(\d{1,4})\b/i.exec(query);
  const sn = !ep && /\b(?:S|season\s*)(\d{1,2})\s*$/i.exec(query);
  if (ep) return Boolean(list?.some((x) => x.season === Number(ep[1]) && x.episode === Number(ep[2])));
  if (sn) return Boolean(list?.some((x) => x.season === Number(sn[1])));
  return true;
}

// ---------- file-name parsing (release-name.js) ----------
// Anime shows in the library get an anime context (anime.js) in the background, once; the next scan
// then places their files on TMDB's seasons ("Black Clover - 176" -> S02E06) under TMDB's name.
const animeLearning = new Set();
function learnAnime(showList) {
  for (const sh of showList) {
    if (!sh.anime || !sh.tmdbId || anime.contextFor('tv', sh.tmdbId) || animeLearning.has(sh.tmdbId)) continue;
    animeLearning.add(sh.tmdbId);
    anime.buildContext('tv', sh.tmdbId, tmdb)
      .then(() => invalidateLibrary())
      .catch((e) => console.warn(`[anime] ${sh.title}: ${e.message}`))
      .finally(() => setTimeout(() => animeLearning.delete(sh.tmdbId), 60 * 60 * 1000));
  }
}
// A file's name info; "The Bear/Season 2/S02E05.mkv" takes the show's name from the nearest folder
// that has one (inside MEDIA_DIR or a download folder: never higher than three levels up).
function parseFile(full) {
  const parsed = parseName(path.basename(full), { allowEmpty: true });
  if (!parsed.title && parsed.season != null) {
    let d = path.dirname(full);
    for (let i = 0; i < 3 && (!MEDIA_DIR || d.length > MEDIA_DIR.length); i++, d = path.dirname(d)) {
      const t = parseName(path.basename(d), { file: false });
      const title = folderShowTitle(t.title);
      if (title && !/^(season|series|s)\s*\d+$/i.test(title)) { parsed.title = title; parsed.year ??= t.year; break; }
    }
  }
  // Numbered by position only, in a folder named for the show: "Angel Beats! (2010) [kuchikirukia]/01. Angel Beats! (2010)
  // [BD 1080p].mkv" is episode 1 (2026-12-07: read as a title "01 Angel Beats!" with no episode).
  const lead = parsed.season == null && parsed.episode == null && /^(\d{1,3})\.\s+(\S.*)$/.exec(path.basename(full));
  if (lead && Number(lead[1]) > 0) {
    const rest = parseName(lead[2], { allowEmpty: true });
    const folder = parseName(path.basename(path.dirname(full)), { file: false });
    if (rest.title && rest.episode == null && folder.title && season.sameShow(rest.title, folder.title)) {
      Object.assign(parsed, { title: rest.title, year: rest.year ?? parsed.year, season: 1, episode: Number(lead[1]) });
    }
  }
  if (!parsed.title) parsed.title = path.basename(full).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ').trim();
  // "Show 02.mp4" of a known series: episode 2 (release-name.js bareEpisode). A file someone identified as a film stays one.
  const bare = bareEpisode(parsed, (t) => Boolean(shows.knownShow(t)) && !shows.knownFilm(accounts.mediaKey(full), parsed.title, parsed.year)?.id);
  if (bare) Object.assign(parsed, bare);
  // Anime: "Black Clover - 176" / "Sousou no Frieren S2 - 03" on TMDB's seasons (Black Clover S02E06,
  // Frieren S01E31), under TMDB's name, once the show's anime context is cached (anime.js).
  if (parsed.anime || (parsed.season != null && parsed.episode != null)) {
    const folders = [path.basename(path.dirname(full)), path.basename(path.dirname(path.dirname(full)))];
    const placed = anime.placeFile(parsed, path.basename(full), { folders, prefer: shows.knownShow(parsed.title, parsed.year)?.id });
    if (placed && parsed.episodeEnd) parsed.episodeEnd += placed.episode - parsed.episode;
    if (placed) Object.assign(parsed, placed);
  }
  return parsed;
}

// ---------- TMDB ----------
function tmdb(endpoint, params = {}, language = TMDB_LANG) {
  return guarded('tmdb', () => tmdbRequest(endpoint, params, language)).then((body) => airDates(endpoint, body));
}
const airDates = createAirDates({ externalIds: (id) => guarded('tmdb', () => tmdbRequest(`/tv/${id}/external_ids`, {}, TMDB_LANG)) });
async function tmdbRequest(endpoint, params, language) {
  const url = new URL(`https://api.themoviedb.org/3${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('language', language);
  const headers = { accept: 'application/json' };
  if (TMDB_TOKEN) headers.authorization = `Bearer ${TMDB_TOKEN}`;
  else if (TMDB_KEY) url.searchParams.set('api_key', TMDB_KEY);
  else throw new HttpError(503, 'Search needs a TMDB key. Add TMDB_TOKEN to .env and restart the server.');

  let r;
  try {
    r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new HttpError(504, 'Could not reach TMDB. Check the server’s internet connection.');
  }
  if (r.status === 401 || r.status === 403) throw Object.assign(new HttpError(502, 'TMDB rejected the key. Check TMDB_TOKEN in .env.'), { providerReason: 'key' });
  if (r.status === 404) throw Object.assign(new HttpError(502, 'TMDB responded with 404.'), { resourceMissing: true });
  if (r.status === 429) throw Object.assign(new HttpError(502, 'TMDB responded with 429.'), { providerReason: 'limited' });
  if (!r.ok) throw new HttpError(502, `TMDB responded with ${r.status}.`);
  const body = await r.json();
  return body?.release_dates ? dropStaleReleaseDates(body) : body; // a delayed film's leftover old date (watchlist.js)
}

function mapTitle(x, knownType) {
  const type = knownType || x.media_type || (x.first_air_date !== undefined ? 'tv' : 'movie');
  const date = x.release_date || x.first_air_date || '';
  return {
    id: x.id,
    type,
    title: x.title || x.name,
    year: date ? Number(date.slice(0, 4)) : null,
    overview: x.overview || '',
    rating: x.vote_average ? Math.round(x.vote_average * 10) / 10 : null,
    poster: x.poster_path ? `https://image.tmdb.org/t/p/w342${x.poster_path}` : null,
    backdrop: x.backdrop_path ? `https://image.tmdb.org/t/p/w780${x.backdrop_path}` : null,
    genres: x.genre_ids || [],
    lang: x.original_language || null, // Discover → Anime / Asian drama: For you keeps that tab's titles
    popularity: x.popularity || 0,
    votes: x.vote_count || 0,
    date,
  };
}

const onlyScreen = (x) => x.media_type === 'movie' || x.media_type === 'tv';

function exactCatalogueHit(search, item) {
  const expected = shows.showKey(search.title);
  const names = [item.title, item.original_title, item.name, item.original_name].filter(Boolean);
  const date = item.release_date || item.first_air_date || '';
  return names.some((name) => shows.showKey(name) === expected)
    && (!search.year || date.startsWith(String(search.year)));
}

function catalogueParams(search, type, page = 1) {
  return {
    query: search.title,
    include_adult: 'false',
    page: String(page),
    ...(search.year && type === 'movie' ? { primary_release_year: String(search.year) } : {}),
    ...(search.year && type === 'tv' ? { first_air_date_year: String(search.year) } : {}),
  };
}

// TMDB text search is relevance-ranked, so a one-character exact title can be several pages deep.
// Search a few pages in small parallel batches, but only for short/year-qualified queries.
async function exactCataloguePages(search, type, first) {
  const pages = [first];
  if ((first.results || []).some((item) => exactCatalogueHit(search, item))) return pages;
  const lastPage = Math.min(Math.max(1, Number(first.total_pages) || 1), 8);
  for (let start = 2; start <= lastPage; start += 3) {
    const numbers = Array.from({ length: Math.min(3, lastPage - start + 1) }, (_, i) => start + i);
    const batch = await Promise.all(numbers.map((page) => tmdbForViewer(`/search/${type}`, catalogueParams(search, type, page))));
    pages.push(...batch);
    if (batch.some((data) => (data.results || []).some((item) => exactCatalogueHit(search, item)))) break;
  }
  return pages;
}

// ---------- discover ----------
const tmdbCache = new Map(); // key -> { at, promise }
// The same TMDB answer with descriptions and genre names in the viewer's language. Titles stay as they are:
// the library, Search and finding a release all go by them. What TMDB hasn't translated stays in TMDB_LANG.
const TMDB_LANGUAGES = { sv: 'sv-SE' };
const placeholderEpisode = /^(avsnitt|episode) \d+$/i;
function overlayTmdb(base, local) {
  if (!base || !local) return base;
  const out = { ...base };
  for (const field of ['overview', 'tagline']) if (local[field]) out[field] = local[field];
  if (base.episode_number != null && local.name && !placeholderEpisode.test(local.name)) out.name = local.name;
  if (base.season_number != null && base.episode_number == null && local.name) out.name = local.name;
  if (base.id != null && base.name != null && base.title == null && base.first_air_date == null && base.season_number == null && local.name) out.name = local.name; // genres
  for (const list of ['results', 'episodes', 'seasons', 'genres']) {
    if (!Array.isArray(base[list]) || !Array.isArray(local[list])) continue;
    const byId = new Map(local[list].map((x) => [x.id, x]));
    out[list] = base[list].map((x) => overlayTmdb(x, byId.get(x.id)));
    // TMDB leaves a few genre names untranslated (its Swedish list says Music and Kids): Lilin's own catalogue fills in.
    if (list === 'genres') out[list] = out[list].map((g, i) => (g?.name && g.name === base[list][i]?.name ? { ...g, name: tr(g.name) } : g));
  }
  return out;
}
async function tmdbForViewer(endpoint, params = {}) {
  const language = TMDB_LANGUAGES[currentLanguage()];
  if (!language || language === TMDB_LANG) return tmdb(endpoint, params);
  const [base, local] = await Promise.all([tmdb(endpoint, params), tmdb(endpoint, params, language).catch(() => null)]);
  return overlayTmdb(base, local);
}

function cachedTmdb(endpoint, params = {}, ttl = 30 * 60 * 1000) {
  const key = currentLanguage() + endpoint + JSON.stringify(params);
  const hit = tmdbCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = tmdbForViewer(endpoint, params);
  tmdbCache.set(key, { at: Date.now(), promise });
  promise.catch(() => tmdbCache.delete(key));
  if (tmdbCache.size > 300) tmdbCache.delete(tmdbCache.keys().next().value);
  return promise;
}

// Medialog (medialog.js): the name Lilin uses for a title it brings over ("tv:1399" → "Game of Thrones"), from TMDB;
// Medialog's own (the original title, "Show: Season 2") when TMDB isn't set up or doesn't answer.
async function medialogTitle(key, fallback) {
  if (!TMDB_TOKEN && !TMDB_KEY) return fallback;
  const [kind, id] = String(key).split(':');
  try { const d = await cachedTmdb(`/${kind}/${id}`, {}, 24 * 3600 * 1000); return d?.title || d?.name || fallback; } catch { return fallback; }
}

// Discover → Anime: Japanese animation (TMDB genre 16 + original language ja).
const ANIME = { with_genres: '16', with_original_language: 'ja', include_adult: 'false' };
// TMDB keyword IDs (looked up 2026-11-20). Demographics first, then themes.
const ANIME_KEYWORDS = {
  shounen: '207826',
  seinen: '195668',
  shoujo: '206437',
  josei: '229074',
  isekai: '237451',
  'dark-fantasy': '177895',
  'slice-of-life': '9914',
  romance: '9840',
  sports: '6075',
  mecha: '10046',
  psychological: '272553|12565',
  supernatural: '6152',
  iyashikei: '291483',
  'magical-girl': '292887',
  idols: '287664|251523',
  cyberpunk: '12190',
  'martial-arts': '779',
  'time-travel': '4379',
  school: '190116|317537',
};
// Discover → Asian drama: Korean, Chinese and Japanese live-action series and films (zh = Mandarin, cn = Cantonese). Daily wrestling, variety and
// tokusatsu top TMDB's popularity for these languages, so rows sort by votes or stick to recent shows.
const DRAMA_NOT = '16,99,10762,10763,10764,10767'; // Animation, Documentary, Kids, News, Reality, Talk
const DRAMA = (lang) => ({ with_original_language: lang, with_genres: '18|35', without_genres: DRAMA_NOT, include_adult: 'false' });
const DRAMA_ANY = (lang) => ({ with_original_language: lang, without_genres: DRAMA_NOT, include_adult: 'false' });
const DRAMA_FILM = (lang) => ({ with_original_language: lang, without_genres: '16,99', include_adult: 'false', sort_by: 'popularity.desc', 'vote_count.gte': '50', 'primary_release_date.lte': daysFromNow(0) });
const dramaNew = (lang) => ({ ...DRAMA(lang), sort_by: 'popularity.desc', 'first_air_date.gte': daysFromNow(-120), 'first_air_date.lte': daysFromNow(0) });
// TMDB keyword IDs (looked up 2026-11-25): romance, joseon | joseon dynasty | historical drama, high school, revenge,
// xianxia | xianxia and wuxia | wuxia.
const DRAMA_LANGS = 'ko|zh|cn|ja';
const DRAMA_KEYWORDS = { romance: '9840', sageuk: '276156|232421|192772', xianxia: '234890|384653|184656', school: '6270', revenge: '9748' };
// Curated lists: [TMDB endpoint, media type, params()?]. Also the whitelist for "See all".
const LISTS = {
  'trending-all': ['/trending/all/week', null],
  'trending-movie': ['/trending/movie/week', 'movie'],
  'trending-tv': ['/trending/tv/week', 'tv'],
  // TMDB's raw /tv/popular is topped by daily talk shows, news and decades-old reruns (Watch What Happens Live, Tagesschau,
  // Johnny Carson), and /movie/popular by unreleased 0-vote titles. Discover with a vote floor, no talk/news/reality/soap/kids,
  // and (for shows) an episode in the last year keeps the rows to things people actually watch now.
  'popular-movie': ['/discover/movie', 'movie', () => ({ sort_by: 'popularity.desc', include_adult: 'false', 'vote_count.gte': '200', 'primary_release_date.lte': daysFromNow(0) })],
  'popular-tv': ['/discover/tv', 'tv', () => ({ sort_by: 'popularity.desc', include_adult: 'false', without_genres: '10762,10763,10764,10766,10767', 'vote_count.gte': '150', 'air_date.gte': daysFromNow(-365) })],
  'top-movie': ['/movie/top_rated', 'movie'],
  'top-tv': ['/tv/top_rated', 'tv'],
  'cinemas': ['/movie/now_playing', 'movie'],
  'on-air': ['/tv/on_the_air', 'tv'],
  'airing-today': ['/tv/airing_today', 'tv'],
  // Discover → Anime: Japanese animation (TMDB genre 16 + original language ja), films and series.
  'anime-popular-tv': ['/discover/tv', 'tv', () => ({ ...ANIME, sort_by: 'popularity.desc' })],
  'anime-season': ['/discover/tv', 'tv', () => ({ ...ANIME, sort_by: 'popularity.desc', 'first_air_date.gte': daysFromNow(-120), 'first_air_date.lte': daysFromNow(0) })],
  // AniList's "Upcoming next season": new series starting in the next anime season (Winter Jan–Mar, Spring, Summer, Fall).
  'anime-upcoming': ['/discover/tv', 'tv', () => ({ ...ANIME, sort_by: 'popularity.desc', ...nextAnimeSeason() })],
  'anime-airing': ['/discover/tv', 'tv', () => ({ ...ANIME, sort_by: 'popularity.desc', 'air_date.gte': daysFromNow(-7), 'air_date.lte': daysFromNow(0) })],
  'anime-popular-movie': ['/discover/movie', 'movie', () => ({ ...ANIME, sort_by: 'popularity.desc', 'primary_release_date.lte': daysFromNow(0) })],
  'anime-top-tv': ['/discover/tv', 'tv', () => ({ ...ANIME, sort_by: 'vote_average.desc', 'vote_count.gte': '300' })],
  'anime-top-movie': ['/discover/movie', 'movie', () => ({ ...ANIME, sort_by: 'vote_average.desc', 'vote_count.gte': '300' })],
  // Anime categories: series with that TMDB keyword (| = any of them), the most watched first (popularity puts
  // long-running kids' shows like Detective Conan on top of everything).
  ...Object.fromEntries(Object.entries(ANIME_KEYWORDS).map(([k, kw]) => [`anime-${k}`, ['/discover/tv', 'tv', () => ({ ...ANIME, with_keywords: kw, sort_by: 'vote_count.desc' })]])),
  // Asian drama
  'kdrama-new': ['/discover/tv', 'tv', () => dramaNew('ko')],
  'jdrama-new': ['/discover/tv', 'tv', () => dramaNew('ja')],
  'cdrama-new': ['/discover/tv', 'tv', () => dramaNew('zh|cn')],
  // This week's episodes of shows that started in the last year (keeps out decades-long daily shows).
  'drama-airing': ['/discover/tv', 'tv', () => ({ ...DRAMA(DRAMA_LANGS), sort_by: 'popularity.desc', 'air_date.gte': daysFromNow(-7), 'air_date.lte': daysFromNow(0), 'first_air_date.gte': daysFromNow(-365) })],
  'kdrama-hot': ['/discover/tv', 'tv', () => ({ ...DRAMA('ko'), sort_by: 'popularity.desc', 'first_air_date.gte': daysFromNow(-730), 'first_air_date.lte': daysFromNow(0), 'vote_count.gte': '10' })],
  'cdrama-hot': ['/discover/tv', 'tv', () => ({ ...DRAMA('zh|cn'), sort_by: 'popularity.desc', 'first_air_date.gte': daysFromNow(-730), 'first_air_date.lte': daysFromNow(0), 'vote_count.gte': '10' })],
  'kdrama-loved': ['/discover/tv', 'tv', () => ({ ...DRAMA('ko'), sort_by: 'vote_count.desc' })],
  'jdrama-loved': ['/discover/tv', 'tv', () => ({ ...DRAMA('ja'), sort_by: 'vote_count.desc' })],
  'cdrama-loved': ['/discover/tv', 'tv', () => ({ ...DRAMA('zh|cn'), sort_by: 'vote_count.desc' })],
  'drama-comedy': ['/discover/tv', 'tv', () => ({ ...DRAMA_ANY(DRAMA_LANGS), with_genres: '35', sort_by: 'vote_count.desc' })],
  'drama-crime': ['/discover/tv', 'tv', () => ({ ...DRAMA_ANY(DRAMA_LANGS), with_genres: '80|9648', sort_by: 'vote_count.desc' })],
  'drama-fantasy': ['/discover/tv', 'tv', () => ({ ...DRAMA_ANY(DRAMA_LANGS), with_genres: '10765', sort_by: 'vote_count.desc' })],
  ...Object.fromEntries(Object.entries(DRAMA_KEYWORDS).map(([k, kw]) => [`drama-${k}`, ['/discover/tv', 'tv', () => ({ ...DRAMA_ANY(k === 'sageuk' ? 'ko' : k === 'xianxia' ? 'zh|cn' : DRAMA_LANGS), with_keywords: kw, sort_by: 'vote_count.desc' })]])),
  'korean-films': ['/discover/movie', 'movie', () => DRAMA_FILM('ko')],
  'japanese-films': ['/discover/movie', 'movie', () => DRAMA_FILM('ja')],
  'chinese-films': ['/discover/movie', 'movie', () => DRAMA_FILM('zh|cn')],
  'kdrama-top': ['/discover/tv', 'tv', () => ({ ...DRAMA('ko'), sort_by: 'vote_average.desc', 'vote_count.gte': '200' })],
  'jdrama-top': ['/discover/tv', 'tv', () => ({ ...DRAMA('ja'), sort_by: 'vote_average.desc', 'vote_count.gte': '100' })],
  'cdrama-top': ['/discover/tv', 'tv', () => ({ ...DRAMA('zh|cn'), sort_by: 'vote_average.desc', 'vote_count.gte': '50' })],
};
const daysFromNow = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const HOME_ROWS = {
  all: [['trending-all', 'Trending this week'], ['popular-movie', 'Popular films'], ['popular-tv', 'Popular shows'],
    ['cinemas', 'In cinemas now'], ['on-air', 'New episodes this week'], ['coming-soon', 'Coming soon'], ['top-movie', 'Top rated films'], ['top-tv', 'Top rated shows']],
  movie: [['trending-movie', 'Trending films'], ['popular-movie', 'Popular'], ['cinemas', 'In cinemas now'],
    ['coming-soon-movie', 'Coming soon'], ['top-movie', 'Top rated']],
  tv: [['trending-tv', 'Trending shows'], ['popular-tv', 'Popular'], ['airing-today', 'Airing today'],
    ['on-air', 'New episodes this week'], ['coming-soon-tv', 'Coming soon'], ['top-tv', 'Top rated']],
  anime: [['anime-season', 'New this season'], ['anime-popular-tv', 'Popular anime'], ['anime-airing', 'New episodes this week'], ['anime-upcoming', 'Upcoming next season'],
    ['anime-shounen', 'Shōnen'], ['anime-seinen', 'Seinen'], ['anime-shoujo', 'Shōjo'], ['anime-josei', 'Josei'], ['anime-isekai', 'Isekai'],
    ['anime-popular-movie', 'Anime films'], ['anime-dark-fantasy', 'Dark fantasy'], ['anime-slice-of-life', 'Slice of life'], ['anime-romance', 'Romance'], ['anime-sports', 'Sports'],
    ['anime-mecha', 'Mecha'], ['anime-psychological', 'Psychological'], ['anime-supernatural', 'Supernatural'], ['anime-iyashikei', 'Iyashikei: cosy and calm'], ['anime-magical-girl', 'Magical girls'], ['anime-idols', 'Idols'],
    ['anime-cyberpunk', 'Cyberpunk'], ['anime-martial-arts', 'Martial arts'], ['anime-time-travel', 'Time travel'], ['anime-school', 'School life'], ['anime-top-tv', 'Top rated series'], ['anime-top-movie', 'Top rated films']],
  drama: [['kdrama-new', 'New K-dramas'], ['drama-airing', 'New episodes this week'], ['kdrama-hot', 'Popular K-dramas right now'], ['cdrama-new', 'New C-dramas'],
    ['jdrama-new', 'New J-dramas'], ['cdrama-hot', 'Popular C-dramas right now'], ['kdrama-loved', 'Most-loved K-dramas'], ['cdrama-loved', 'Most-loved C-dramas'],
    ['jdrama-loved', 'Most-loved J-dramas'], ['drama-romance', 'Romance'], ['drama-comedy', 'Romcoms and comedies'], ['drama-crime', 'Crime and mystery'],
    ['drama-fantasy', 'Fantasy and sci-fi'], ['drama-sageuk', 'Sageuk: palace and period dramas'], ['drama-xianxia', 'Xianxia and wuxia'], ['drama-school', 'School days'],
    ['drama-revenge', 'Revenge'], ['korean-films', 'Korean films'], ['chinese-films', 'Chinese films'], ['japanese-films', 'Japanese films'],
    ['kdrama-top', 'Top rated K-dramas'], ['cdrama-top', 'Top rated C-dramas'], ['jdrama-top', 'Top rated J-dramas']],
};
// comingsoon: films and shows about to come out, ranked by closeness and buzz (src/coming-soon.js)
const TMDB_REGION = (process.env.TMDB_REGION || TMDB_LANG.split('-')[1] || 'US').trim().toUpperCase();
const copyCheck = createCopyCheck({
  details: (id) => cachedTmdb(`/movie/${id}`, { append_to_response: 'release_dates' }, 6 * 3600 * 1000),
  filmOut, now: () => Date.now(),
  search: (query) => torrents.searchTorrents(query, 'movie', { quick: true }).then((f) => f.results || []),
  matches: (query, name) => matchesRelease(query, name, parseName),
});
const comingSoon = createComingSoon({ tmdb, listTmdb: (endpoint, params) => cachedTmdb(endpoint, params, 3 * 3600 * 1000), mapTitle,
  region: TMDB_REGION, language: currentLanguage, log: (line) => console.warn(line) });
if (TMDB_TOKEN || TMDB_KEY) setTimeout(() => comingSoon.warm(), 20_000).unref();
const newEpisodes = createNewEpisodes({ tmdb, listTmdb: (endpoint, params) => cachedTmdb(endpoint, params, 2 * 3600 * 1000), mapTitle,
  language: currentLanguage, log: (line) => console.warn(line) });
if (TMDB_TOKEN || TMDB_KEY) setTimeout(() => newEpisodes.warm(), 25_000).unref();

// Trailers first, then teasers; official ones in your language, then English; the biggest and newest wins.
function pickTrailer(videos, lang) {
  const kinds = ['Trailer', 'Teaser'];
  const score = (v) => (kinds.length - kinds.indexOf(v.type)) * 1000
    + (v.official ? 200 : 0)
    + (v.iso_639_1 === lang ? 100 : v.iso_639_1 === 'en' ? 50 : 0)
    + Math.min(Number(v.size) || 0, 2160) / 100;
  const best = videos
    .filter((v) => v.site === 'YouTube' && kinds.includes(v.type) && /^[\w-]{6,20}$/.test(v.key || ''))
    .sort((a, b) => score(b) - score(a) || String(b.published_at || '').localeCompare(String(a.published_at || '')))[0];
  return best ? { key: best.key, name: best.name || best.type, type: best.type } : null;
}

// What /api/title/:type/:id/page sends: the parts of a TMDB details answer the title page uses.
const TMDB_IMG = 'https://image.tmdb.org/t/p/';
const TMDB_IMAGE_ORIGIN = 'https://image.tmdb.org';
const artCache = new Map(); // /api/art: path -> { at, type, body }
function sendArt(res, art) {
  res.writeHead(200, { 'Content-Type': art.type, 'Cache-Control': 'private, max-age=86400', 'Content-Length': art.body.length });
  res.end(art.body);
}
function pickLogo(logos, original) {
  const score = (l) => (l.iso_639_1 === 'en' ? 300 : l.iso_639_1 === original ? 200 : l.iso_639_1 == null ? 100 : 0)
    + (/\.png$/i.test(l.file_path) ? 20 : 0) + (Number(l.vote_average) || 0) * 2 + Math.min(Number(l.width) || 0, 2000) / 1000;
  const best = (logos || []).filter((l) => l?.file_path && /\.(png|svg)$/i.test(l.file_path)).sort((a, b) => score(b) - score(a))[0];
  if (!best) return null;
  return { url: `${TMDB_IMG}${/\.svg$/i.test(best.file_path) ? 'original' : 'w500'}${best.file_path}`, aspect: Number(best.aspect_ratio) || null };
}
// The age rating in the reader's language: Swedish ratings (Btl, 15) for Swedish, American then British for English.
function certification(type, d) {
  const order = currentLanguage() === 'sv' ? ['SE', 'US', 'GB'] : ['US', 'GB', 'SE'];
  if (type === 'tv') {
    const list = d.content_ratings?.results || [];
    for (const c of order) { const r = list.find((x) => x.iso_3166_1 === c && x.rating); if (r) return r.rating; }
    return null;
  }
  const list = d.release_dates?.results || [];
  for (const c of order) {
    const r = list.find((x) => x.iso_3166_1 === c)?.release_dates?.find((x) => x.certification);
    if (r) return r.certification;
  }
  return null;
}
export function titlePage(type, d) {
  const credits = type === 'tv' ? d.aggregate_credits : d.credits;
  return {
    logo: pickLogo(d.images?.logos, d.original_language),
    // A big textless backdrop (src/backdrop.js), w780 so the client's bigArt() can ask for the size the screen needs.
    backdrop: ((file) => (file ? `${TMDB_IMG}w780${file}` : null))(pickBackdrop(d.images?.backdrops) || d.backdrop_path || null),
    tagline: d.tagline || '',
    overview: d.overview || '', // title pages opened from cards without one (someone's profile, lists)
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null, // title pages opened from cards without one
    runtime: type === 'tv' ? (d.episode_run_time?.[0] || d.last_episode_to_air?.runtime || null) : (d.runtime || null),
    genres: (d.genres || []).map((g) => g.name).filter(Boolean),
    certification: certification(type, d),
    seasons: type === 'tv' ? d.number_of_seasons || null : null,
    episodes: type === 'tv' ? d.number_of_episodes || null : null,
    status: d.status || null,
    // Films: whether a proper copy can be had yet (watchlist.js filmOut); the page says Coming soon until then.
    release: type === 'movie' ? filmOut(d) : null,
    stinger: titleStinger(type, d), // stinger: 'during' | 'after' | 'both' | null (TMDB keywords, src/stinger.js)
    // queue: a show whose episode order matters little (sitcom, cartoon, procedural) gets Shuffle beside Play
    episodic: type === 'tv' ? episodicShow({ genreIds: (d.genres || []).map((g) => g.id), showType: d.type || null, episodes: d.number_of_episodes, seasons: d.number_of_seasons,
      anime: (d.genres || []).some((g) => g.id === 16) && (d.original_language === 'ja' || (d.origin_country || []).includes('JP')) }) : null,
    cast: (credits?.cast || []).filter((c) => c.name && c.id).slice(0, 50).map((c) => ({
      id: c.id, name: c.name,
      character: c.character || c.roles?.[0]?.character || '',
      photo: c.profile_path ? `${TMDB_IMG}w185${c.profile_path}` : null,
    })),
    similar: (d.recommendations?.results || []).filter((x) => x.poster_path && (x.media_type ? ['movie', 'tv'].includes(x.media_type) : true))
      .slice(0, 20).map((x) => mapTitle(x, x.media_type || type)),
  };
}
export const seasonEpisodes = (d) => (d.episodes || []).map((e) => ({
  number: e.episode_number, name: e.name || null, overview: e.overview || '', runtime: e.runtime || null,
  airDate: e.air_date || null, still: e.still_path ? `${TMDB_IMG}w300${e.still_path}` : null,
  ...(episodeCredits(e, d.credits?.cast) ? { credits: episodeCredits(e, d.credits?.cast) } : {}), // details: director, writers, cast
}));

async function discoverList(key, page = 1) {
  if (comingSoon.handles(key)) return comingSoon.list(key, page); // comingsoon
  if (newEpisodes.handles(key)) return newEpisodes.list(key, page);
  const [endpoint, type, params] = LISTS[key] || [];
  if (!endpoint) throw new HttpError(400, 'Unknown list.');
  const data = await cachedTmdb(endpoint, { ...params?.(), page: String(page) });
  const results = (data.results || []).filter((x) => type || onlyScreen(x)).map((x) => mapTitle(x, type));
  return { results, page: data.page || page, totalPages: Math.min(data.total_pages || 1, 500) };
}

// Discover without the titles this person gave a thumbs down (their own browsing only: search still
// finds them). Works on copies, since the lists themselves are cached for everyone.
const titleKey = (t) => (t && t.id != null && /^\d+$/.test(String(t.id)) ? `${t.type === 'tv' ? 'tv' : 'movie'}:${t.id}` : null);
function withoutDisliked(user, data) {
  const gone = social.dislikedKeys(user?.id);
  if (!gone.size || !data) return data;
  const keep = (list) => (Array.isArray(list) ? list.filter((t) => !gone.has(titleKey(t))) : list);
  const out = { ...data };
  for (const k of ['featured', 'results', 'items']) if (Array.isArray(out[k])) out[k] = keep(out[k]);
  if (Array.isArray(out.rows)) out.rows = out.rows.map((r) => ({ ...r, items: keep(r.items) })).filter((r) => !Array.isArray(r.items) || r.items.length);
  return out;
}

// The TV app for someone with Anime off (its Settings, or tools/tv-profiles.mjs): its rows leave anime out.
const noAnimeOnTv = (req, user) => user?.settings?.tvAnime === 'off' && Boolean(req.headers['x-lilin-tv']);
const isAnimeCard = (t) => t?.lang === 'ja' && Array.isArray(t.genres) && t.genres.includes(16);
function browsing(req, user, data) {
  const out = withoutDisliked(user, data);
  if (!out || !noAnimeOnTv(req, user)) return out;
  const keep = (list) => list.filter((t) => !isAnimeCard(t));
  const copy = { ...out };
  for (const k of ['featured', 'results', 'items']) if (Array.isArray(copy[k])) copy[k] = keep(copy[k]);
  if (Array.isArray(copy.rows)) {
    copy.rows = copy.rows.filter((r) => !String(r.key || '').startsWith('anime'))
      .map((r) => (Array.isArray(r.items) ? { ...r, items: keep(r.items) } : r)).filter((r) => !Array.isArray(r.items) || r.items.length);
  }
  return copy;
}

// The full TMDB record behind a title page (images, credits, ...), cached 12 h; the billboard reads it too.
function titlePageData(type, id) {
  const lang = TMDB_LANG.split('-')[0];
  return cachedTmdb(`/${type}/${id}`, {
    append_to_response: type === 'tv' ? 'images,aggregate_credits,recommendations,content_ratings,keywords' : 'images,credits,recommendations,release_dates,keywords', // keywords: stinger, billboard ecchi skip
    include_image_language: [...new Set(['en', lang, 'null'])].join(','),
  }, 12 * 3600 * 1000);
}
// A billboard title with our own banner pick (src/backdrop.js) in place of TMDB's default. Never holds
// Discover up: a slow or failed lookup keeps the default.
// Fan-service titles never take the billboard (they still show in the rows): TMDB's ecchi keywords, plus
// titles TMDB hasn't tagged yet.
const BILLBOARD_SKIP_KEYWORDS = new Set([195669, 285672]); // ecchi, etchi
const BILLBOARD_SKIP = new Set(['tv:334504']); // The Lonely Snow Widow and the Cursed Ring (untagged)
// A picture chosen by hand, for a title whose best liked one says little or puts everyone at the edge.
const BILLBOARD_PICTURE = new Map([
  ['tv:224377', '/6jQfoieBZOZxGpxfdzjgskDD9l9.jpg'], // Harry Potter: the three of them at Hogwarts
  ['movie:1170608', '/1cxzpqTYfHFgsheowsxbijkPnq8.jpg'], // Dune: Part Three: Paul and Chani back to back
]);
async function bannerArt(t) {
  if (!['movie', 'tv'].includes(t.type) || !Number.isSafeInteger(t.id)) return heroCutouts.dress(t, [t.backdrop]); // SVT Play
  if (BILLBOARD_SKIP.has(`${t.type}:${t.id}`)) return null;
  const d = await Promise.race([titlePageData(t.type, t.id), new Promise((r) => setTimeout(r, 2500, null).unref())]).catch(() => null);
  const kw = d?.keywords?.results || d?.keywords?.keywords || [];
  if (kw.some((k) => BILLBOARD_SKIP_KEYWORDS.has(k.id))) return null;
  const ranked = rankBackdrops(d?.images?.backdrops), chosen = BILLBOARD_PICTURE.get(`${t.type}:${t.id}`);
  const files = (ranked.includes(chosen) ? [chosen] : ranked).map((f) => `${TMDB_IMG}w780${f}`);
  return heroCutouts.dress(files.length ? { ...t, backdrop: files[0] } : t, files.length ? files : [t.backdrop]);
}
const heroCutouts = createHeroCutouts({ dir: path.join(CACHE_DIR, 'hero-cutouts'), python: process.env.HERO_CUTOUT_PYTHON || null,
  models: process.env.HERO_CUTOUT_MODELS || path.join(CACHE_DIR, 'hero-models'), log: (line) => console.log(line) });
// Looked at before anyone opens Discover, so a title that starts trending has its wave when it's first seen.
async function warmHero() {
  if (!tmdbOn()) return;
  for (const type of Object.keys(HOME_ROWS)) await discoverHome(type).catch(() => {});
  await docsHome().catch(() => {});
}
if (heroCutouts.on) { setTimeout(warmHero, 40_000).unref(); setInterval(warmHero, 3600_000).unref(); }

async function discoverHome(type) {
  const rows = HOME_ROWS[type] || HOME_ROWS.all;
  const lists = await Promise.all(rows.map(([key]) => (comingSoon.handles(key) ? comingSoon.list(key, 1, { wait: 2500 }) // comingsoon: skipped until built
    : newEpisodes.handles(key) ? newEpisodes.list(key, 1, { wait: 2500 }) : discoverList(key)).catch(() => null)));
  const featured = (await Promise.all((lists[0]?.results || []).filter((t) => t.backdrop && t.overview).slice(0, 10).map(bannerArt)))
    .filter(Boolean).sort((a, b) => (heroCutouts.on ? Boolean(b.cut) - Boolean(a.cut) : 0)).slice(0, 6); // still being looked at: waits behind those with a wave
  return {
    featured,
    rows: rows.map(([key, title], i) => ({ key, title: translate(title), items: lists[i]?.results || [] })).filter((r) => r.items.length),
  };
}

// Discover → Anime / Asian drama from your own history (tab-taste.js). Your For you seeds of that tab: the
// top watched titles, kept when TMDB says they're anime (or Asian drama).
const TAB_SEED_POOL = 24, TAB_DETAILS_TTL = 6 * 3600 * 1000;
async function tabSeedsFor(userId, tab) {
  if (!tmdbOn()) return [];
  const seeds = profiles.forYouSeeds(userId, { limit: TAB_SEED_POOL });
  const details = await Promise.all(seeds.map((s) => cachedTmdb(`/${s.type}/${s.id}`, {}, TAB_DETAILS_TTL).catch(() => null)));
  return tabTaste.tabSeeds(seeds, details, tab);
}
// The tab's categories as Moods tiles, the ones that share keywords with what you watch first.
const TAB_MOODS = {
  anime: Object.keys(ANIME_KEYWORDS).map((k) => `anime-${k}`),
  drama: [...Object.keys(DRAMA_KEYWORDS).map((k) => `drama-${k}`), 'drama-comedy', 'drama-crime', 'drama-fantasy'],
};
async function tabMoods(userId, tab) {
  const seeds = await tabSeedsFor(userId, tab);
  const tagged = await Promise.all(seeds.map(async (s) => {
    const [d, kw] = await Promise.all([cachedTmdb(`/${s.type}/${s.id}`, {}, TAB_DETAILS_TTL).catch(() => null),
      cachedTmdb(`/${s.type}/${s.id}/keywords`, {}, 24 * 3600 * 1000).catch(() => null)]);
    return { title: d?.name || d?.title || s.title, weight: s.weight, genres: (d?.genres || []).map((g) => g.id), keywords: (kw?.results || kw?.keywords || []).map((k) => k.id) };
  }));
  const titles = new Map(HOME_ROWS[tab].map(([key, title]) => [key, title]));
  const categories = TAB_MOODS[tab].filter((key) => LISTS[key]?.[2] && titles.has(key))
    .map((key) => tabTaste.categoryOf(key, translate(titles.get(key)), LISTS[key][2](), tab));
  return tabTaste.rankMoods(categories, tagged);
}

// TMDB splits genres by media type and TV merges some ("Action & Adventure"). One list, matched by ID.
const TV_EQUIVALENT = { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 };
const SKIP_GENRES = new Set([10770, 10763, 10766, 10767]); // TV Movie, News, Soap, Talk
async function genres() {
  const [movie, tv] = await Promise.all([
    cachedTmdb('/genre/movie/list', {}, 24 * 3600 * 1000),
    cachedTmdb('/genre/tv/list', {}, 24 * 3600 * 1000),
  ]);
  const tvIds = new Set((tv.genres || []).map((g) => g.id));
  const merged = (movie.genres || []).filter((g) => !SKIP_GENRES.has(g.id)).map((g) => ({
    name: g.name,
    movie: g.id,
    tv: TV_EQUIVALENT[g.id] || (tvIds.has(g.id) ? g.id : null),
  }));
  const covered = new Set(merged.map((g) => g.tv));
  for (const g of tv.genres || []) {
    if (!covered.has(g.id) && !SKIP_GENRES.has(g.id) && !Object.values(TV_EQUIVALENT).includes(g.id)) {
      merged.push({ name: g.name, movie: null, tv: g.id });
    }
  }
  return merged.sort((a, b) => a.name.localeCompare(b.name));
}

const SORTS = {
  popular: { movie: { sort_by: 'popularity.desc' }, tv: { sort_by: 'popularity.desc' }, by: (t) => t.popularity },
  rating: {
    movie: { sort_by: 'vote_average.desc', 'vote_count.gte': '500' },
    tv: { sort_by: 'vote_average.desc', 'vote_count.gte': '200' },
    by: (t) => t.rating || 0,
  },
  newest: {
    movie: { sort_by: 'primary_release_date.desc', 'vote_count.gte': '20' },
    tv: { sort_by: 'first_air_date.desc', 'vote_count.gte': '20' },
    by: (t) => t.date,
  },
};

// Genre browsing. With type 'all', films and shows are fetched side by side and merged.
async function discoverGenre({ type, movieGenre, tvGenre, sort, page }) {
  const order = SORTS[sort] || SORTS.popular;
  const anime = type === 'anime';
  const drama = type === 'drama'; // Asian drama: Korean, Chinese and Japanese, no animation
  if (anime || drama) type = 'all';
  const today = new Date().toISOString().slice(0, 10);
  const fetchType = async (t, genre) => {
    if (!genre) return { results: [], totalPages: 0 };
    const params = { ...order[t], with_genres: String(genre), page: String(page), include_adult: 'false' };
    if (anime) Object.assign(params, { with_genres: genre === 16 ? '16' : `16,${genre}`, with_original_language: 'ja' });
    if (drama) Object.assign(params, { with_original_language: DRAMA_LANGS, without_genres: t === 'tv' ? DRAMA_NOT : '16,99' });
    if (t === 'movie') params['primary_release_date.lte'] = today;
    else params['first_air_date.lte'] = today;
    const data = await cachedTmdb(`/discover/${t}`, params);
    return { results: (data.results || []).map((x) => mapTitle(x, t)), totalPages: Math.min(data.total_pages || 1, 500) };
  };
  const parts = await Promise.all([
    type !== 'tv' ? fetchType('movie', movieGenre) : null,
    type !== 'movie' ? fetchType('tv', tvGenre) : null,
  ]);
  const results = parts.flatMap((x) => x?.results || []);
  if (type === 'all') results.sort((a, b) => (order.by(b) > order.by(a) ? 1 : order.by(b) < order.by(a) ? -1 : 0));
  return { results, page, totalPages: Math.max(...parts.map((x) => x?.totalPages || 0)) };
}

// ---------- documentaries ----------
const docs = createDocumentaries({
  tmdb: (endpoint, params) => cachedTmdb(endpoint, params), mapTitle, svtCategory: svt.svtCategory, svtOn: svt.svtEnabled, translate, language: currentLanguage,
});
async function docsHome() {
  const data = await docs.home();
  return data?.featured ? { ...data, featured: (await Promise.all(data.featured.map(bannerArt))).filter(Boolean) } : data;
}

// details: More details on title pages (crew, facts, links, soundtrack from Wikidata + MusicBrainz)
const titleDetails = createDetails({
  tmdb: (endpoint, params) => cachedTmdb(endpoint, params, 12 * 3600 * 1000), country: () => (currentLanguage() === 'sv' ? 'SE' : 'US'),
  cacheFile: path.join(CACHE_DIR, 'title-music.json'), enabled: process.env.TITLE_MUSIC !== 'off', log: (line) => console.log(line),
});
// vibes: Discover's Moods ("Slow-burn rainy day thriller"), src/vibes.js
const vibes = createVibes({ tmdb: (endpoint, params) => tmdbForViewer(endpoint, params), mapTitle, language: currentLanguage });

// ---------- SVT Play ----------
// Saved into the media folder like any download, under requester's library (src/svt-queue.js).
const svtQueue = MEDIA_DIR ? createSvtQueue({
  mediaDir: MEDIA_DIR, dataDir: DATA_DIR, ffmpeg: process.env.FFMPEG || 'ffmpeg',
  freeBytes: () => freeBytesFor('tv'),
  onChange: () => live.publish('library'),
  onSaved: svtSaved,
  log: (line) => console.log(line),
  held: () => downloadPause.active(),
}) : null;
if (svtQueue) process.on('exit', () => svtQueue.stopAll());

async function svtSaved(job, full) {
  const key = accounts.mediaKey(full);
  const arrived = new Map();
  for (const userId of job.requesters) if (accounts.addEntry(userId, key, 'download')) arrived.set(userId, [full]);
  if (job.kind === 'film' && job.tmdbId) {
    const details = await tmdb(`/movie/${job.tmdbId}`).catch(() => null);
    if (details) shows.identifyFilm(key, details);
  }
  invalidateLibrary();
  if (arrived.size) announceArrivals(job.hash, arrived, job.requesters).catch((e) => console.log(`[push] arrivals: ${e.message}`));
  if (job.kind === 'series') prepSeasonOf(full);
}

// The TMDB title with exactly this name (and year, for films), or null: SVT titles TMDB doesn't know
// keep SVT's own artwork instead of the closest guess.
async function svtIdentity(title) {
  if (!tmdbOn()) return null;
  const key = shows.showKey(title.title);
  const series = title.kind === 'series';
  try {
    const { results = [] } = await cachedTmdb(series ? '/search/tv' : '/search/movie', { query: title.title, include_adult: 'false' }, 6 * 3600 * 1000);
    const exact = results.filter((r) => [r.name, r.original_name, r.title, r.original_title].some((n) => n && shows.showKey(n) === key));
    const yearOf = (r) => Number(String(r.first_air_date || r.release_date || '').slice(0, 4)) || null;
    const fits = series ? exact : exact.filter((r) => !title.year || !yearOf(r) || Math.abs(yearOf(r) - title.year) <= 1);
    return fits.length === 1 || (series && fits.length) ? fits[0].id : null;
  } catch { return null; }
}

// What of a title is already here for this person, per episode (or the film).
async function svtHave(user, title) {
  const key = shows.showKey(title.title);
  const items = (await libraryVisibleItems(await scanLibrary(), user)) || [];
  const mine = accounts.libraryOf(user.id);
  const same = items.filter((i) => shows.showKey(i.title) === key);
  const statusOf = (item, videoId) => {
    if (item) return { status: mine.has(accounts.mediaKey(item.full)) ? 'library' : 'server', libraryId: item.id };
    const job = videoId && svtQueue?.get(svt.svtHashOf(videoId));
    if (!job) return { status: null, libraryId: null };
    return { status: job.state === 'error' ? 'failed' : 'queued', libraryId: null, state: job.state, progress: job.progress || 0, error: job.error || null };
  };
  return { same, statusOf };
}

async function svtTitleView(user, path) {
  const title = await svt.svtTitle(path);
  if (!title) throw new HttpError(404, 'SVT Play doesn’t have this right now.');
  const { same, statusOf } = await svtHave(user, title);
  if (title.kind === 'film') return { ...title, ...statusOf(same.find((i) => i.season == null), title.videoId) };
  return { ...title, seasons: title.seasons.map((s) => ({ ...s, episodes: s.episodes.map((e) => ({
    ...e, ...statusOf(same.find((i) => i.season === s.number && i.episode === e.number), e.videoId),
  })) })) };
}

// SVT copy protects some bought-in shows and films (AMC, HBO…): those can't be saved from there, so they
// go the usual way instead. The first video speaks for the whole title; the answer is kept for a day.
const svtLocked = new Map(); // path -> { at, locked }
async function svtProtected(title) {
  const kept = svtLocked.get(title.path);
  if (kept && Date.now() - kept.at < 24 * 3600 * 1000) return kept.locked;
  const first = title.kind === 'film' ? title.videoId : title.seasons?.flatMap((s) => s.episodes)[0]?.videoId;
  if (!first) return false;
  let locked = false;
  try { locked = (await svt.svtVideo(first)).copyProtected; } catch { return false; }
  svtLocked.set(title.path, { at: Date.now(), locked });
  return locked;
}

// Queues a whole film, a season, or chosen episodes. What's already on the server just joins this person's
// library. `name` (a TMDB title) replaces SVT's so the files land under the show the person picked.
async function svtAdd(user, title, { seasons = null, episodes = null, name = null, tmdbId = null } = {}) {
  if (!svtQueue) throw new HttpError(503, 'No media folder is set up. Add MEDIA_DIR to .env and restart.');
  const shown = name || title.title;
  const identity = tmdbId ?? await svtIdentity(title);
  const poster = title.poster || title.wide;
  const common = { path: title.path, title: shown, kind: title.kind, year: title.year, tmdbId: identity,
    poster, backdrop: title.backdrop, requester: user.id };
  const { same, statusOf } = await svtHave(user, { title: shown });
  const result = { queued: 0, added: 0, have: 0, episodes: [] };
  const take = (item, spec) => {
    const state = statusOf(item, spec.videoId);
    if (state.status === 'library') { result.have++; return; }
    if (state.status === 'server') {
      if (accounts.addEntry(user.id, accounts.mediaKey(item.full), 'added')) result.added++;
      return;
    }
    svtQueue.add({ ...common, ...spec });
    result.queued++;
  };
  if (title.kind === 'film') {
    if (!identity) shows.pinFilmArt(shown, { title: shown, overview: title.overview, poster, backdrop: title.backdrop, genres: title.genres });
    take(same.find((i) => i.season == null), { videoId: title.videoId, season: null, episode: null, episodeName: null, minutes: title.minutes });
  } else {
    const picked = title.seasons.filter((s) => !seasons || seasons.includes(s.number));
    const art = { title: shown, overview: title.overview, year: title.year, poster, backdrop: title.backdrop, genres: title.genres,
      seasonNames: {}, episodes: {} };
    for (const s of title.seasons) {
      if (s.dated && s.name) art.seasonNames[s.number] = s.name;
      art.episodes[s.number] = Object.fromEntries(s.episodes.map((e) => [e.number, { name: e.name, still: e.still }]));
    }
    shows.pinShow(shown, identity, art);
    const showId = identity ? `tv-${identity}` : `name-${shows.showKey(shown)}`;
    for (const s of picked) {
      for (const e of s.episodes) {
        if (episodes && !episodes.includes(e.number)) continue;
        take(same.find((i) => i.season === s.number && i.episode === e.number), {
          videoId: e.videoId, season: s.number, episode: e.number, episodeName: e.name, minutes: e.minutes, showId, showKey: shows.showKey(shown),
        });
        result.episodes.push(e.number);
      }
    }
  }
  if (result.added) invalidateLibrary();
  return result;
}

// Smart Download's other source: exactly this title on SVT Play, or nothing. A show's seasons have to be
// numbered the way TMDB numbers them, which SVT's dated seasons ("Sommar 2026") aren't.
// Another TMDB show also goes by this English name (Swedish Ondskan and the American Evil are both "Evil"):
// smart-download.js then searches the show's own name and wants the year on English-named releases.
async function tvTitleTwin(title, tmdbId) {
  const key = shows.showKey(title);
  const found = await tmdb('/search/tv', { query: title });
  return (found.results || []).some((r) => r.id !== tmdbId && [r.name, r.original_name].some((n) => n && shows.showKey(n) === key));
}

function svtAlternative(user, { type, title, originalTitle, year, tmdbId }) {
  if (!svt.svtEnabled() || !svtQueue) return null;
  const keys = new Set([title, originalTitle].filter(Boolean).map(shows.showKey));
  return async ({ season, episodes }) => {
    let hit = null;
    for (const name of [title, originalTitle].filter(Boolean)) {
      hit = (await svt.svtSearch(name)).find((t) => keys.has(shows.showKey(t.title)) && (type === 'tv' ? t.kind === 'series' : true));
      if (hit) break;
    }
    if (!hit) return null;
    const found = await svt.svtTitle(hit.path);
    if (!found) return null;
    if (year && found.year && Math.abs(year - found.year) > 1) return null;
    if (await svtProtected(found)) return null;
    const message = 'Free on SVT Play, so it’s coming from there. On its way.';
    if (type === 'movie') {
      if (found.kind !== 'film') return null;
      await svtAdd(user, found, { name: title, tmdbId });
      return { name: `${title} (SVT Play)`, quality: '1080p', source: 'svt', message };
    }
    if (found.kind !== 'series') return null;
    const inSeason = found.seasons.find((s) => s.number === season && !s.dated);
    if (!inSeason) return null;
    const wanted = inSeason.episodes.map((e) => e.number).filter((e) => !episodes || episodes.includes(e));
    if (!wanted.length) return null;
    await svtAdd(user, found, { seasons: [season], episodes: wanted, name: title, tmdbId });
    return { name: `${title} (SVT Play)`, quality: '1080p', source: 'svt', episodes: wanted, message };
  };
}

// "Add" on a title SVT copy protects: the same film or show from the usual sources, and the copies
// that already failed on SVT leave the downloads list.
async function svtLockedAdd(user, title, seasons, episodes) {
  const tmdbId = await svtIdentity(title);
  if (!tmdbId) throw new HttpError(409, 'SVT copy protects this one, and Lilin couldn’t tell which title it is elsewhere. Search for it instead.');
  const videos = title.kind === 'film' ? [title.videoId] : title.seasons.flatMap((s) => s.episodes.map((e) => e.videoId));
  for (const v of videos) {
    const job = v && svtQueue?.get(svt.svtHashOf(v));
    if (job?.state === 'error') await svtQueue.remove(job.hash).catch(() => {});
  }
  const message = 'SVT copy protects this one, so it’s coming from the usual sources instead. On its way.';
  if (title.kind === 'film') {
    await startSmartFor(user, { type: 'movie', tmdbId });
    return { queued: 1, added: 0, have: 0, episodes: [], elsewhere: true, tmdbId, message };
  }
  const picked = title.seasons.filter((s) => !s.dated && (!seasons || seasons.includes(s.number)));
  if (!picked.length) throw new HttpError(409, 'SVT copy protects this one. Search for it to get it from the usual sources.');
  for (const s of picked) await startSmartFor(user, { type: 'tv', tmdbId, season: s.number, episodes: episodes?.length ? episodes : undefined });
  return { queued: picked.length, added: 0, have: 0, episodes: episodes || [], elsewhere: true, tmdbId, message };
}

// ---------- library ----------
let libraryCache = { at: 0, items: [] };
let libraryScan = null;
let libraryRevision = 0;
function invalidateLibrary() { libraryCache.at = 0; libraryRevision++; live.publish('library'); kickTravelWaits(); }
let libraryIds = null; // what the last scan found, so files added or removed outside Lilin show up live

// stale: the page's library (libraryView) takes the last finished scan while a new one runs. Busy times
// (many downloads and conversions finishing) invalidate the cache every few seconds, and waiting on a fresh scan
// then took a minute or more: the app gives up after 15 s and showed an empty library (no Continue watching).
// When the scan it didn't wait for finishes and found something else, pages are told to fetch again.
let libraryStaleServed = null; // the libraryCache.sig handed out
async function scanLibrary({ stale = false } = {}) {
  if (!MEDIA_DIR) return null;
  if (Date.now() - libraryCache.at < 30_000) return libraryCache.items;
  if (!libraryScan) {
    const task = (async () => {
      // A completion/delete during a scan must not turn its earlier view into a fresh cache: scan again, but
      // at most three times in a row (a busy server would otherwise never finish).
      let revision, passes = 0;
      do { revision = libraryRevision; await scanLibraryNow(); } while (revision !== libraryRevision && ++passes < 3);
      return libraryCache.items;
    })();
    const done = task.finally(() => {
      if (libraryScan === done) libraryScan = null;
      if (libraryStaleServed != null && libraryStaleServed !== libraryCache.sig) live.publish('library');
      libraryStaleServed = null;
    });
    libraryScan = done;
  }
  if (stale && libraryCache.scannedAt) { libraryStaleServed ??= libraryCache.sig; return libraryCache.items; }
  return libraryScan;
}

// Bonus material inside a title's folder (Plex/Jellyfin names): not films of their own, so not in the
// library (they showed up as extra "versions" of the film). Deleting the film takes them along.
const isExtrasDir = (dir) => EXTRAS_FOLDER.test(path.basename(dir)) && path.relative(MEDIA_DIR, dir).split(path.sep).length >= 3;
// After a film is deleted: its folder's extras subfolders go too, once no other video is left beside them.
function removeOrphanExtras(dir, deleted = []) {
  if (!MEDIA_DIR || !isInside(dir, MEDIA_DIR) || path.relative(MEDIA_DIR, dir).split(path.sep).length < 2) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  const gone = new Set(deleted.map((f) => path.resolve(f)));
  const extras = entries.filter((e) => e.isDirectory() && isExtrasDir(path.join(dir, e.name)));
  const othersLeft = entries.some((e) => e.isFile() && VIDEO_EXT.has(path.extname(e.name).toLowerCase())
    && !converter.isTempFile(e.name) && !gone.has(path.resolve(dir, e.name)))
    || entries.some((e) => e.isDirectory() && !extras.includes(e));
  if (othersLeft) return;
  for (const e of extras) {
    try { fs.rmSync(path.join(dir, e.name), { recursive: true, force: true }); console.log(`[library] deleted extras folder ${e.name} of ${path.basename(dir)}`); }
    catch (error) { console.warn(`[library] couldn’t delete extras folder ${e.name}: ${error.message}`); }
  }
}

// Release-group promo clips ("KINGDOM  RG.mp4", 20 s, 4 MB) sit beside the real film and showed up as a
// film of their own. A tiny video next to one at least 100× its size in the same folder is not a title.
// A small file that isn't an episode and runs under 3 minutes is never a film either (intros, ads,
// trailers on their own); its length is probed once per file version.
const PROMO_MAX_BYTES = 50 * 1024 ** 2;
const SHORT_PROBE_BYTES = 150 * 1024 ** 2;
const PROMO_MAX_SECONDS = 180;
const promoLength = new Map(); // full -> { tag, seconds }
async function dropPromoClips(items) {
  const biggest = new Map();
  for (const i of items) {
    const dir = path.dirname(i.full);
    biggest.set(dir, Math.max(biggest.get(dir) || 0, i.size));
  }
  const promo = new Set();
  const probes = [];
  for (const i of items) {
    if (i.size < PROMO_MAX_BYTES && biggest.get(path.dirname(i.full)) >= Math.max(i.size * 100, 300 * 1024 ** 2)) { promo.add(i); continue; }
    if (i.size >= SHORT_PROBE_BYTES || i.season != null || i.episode != null) continue;
    const tag = `${i.size}|${i.added}`;
    const known = promoLength.get(i.full);
    if (known?.tag === tag) { if (known.seconds && known.seconds < PROMO_MAX_SECONDS) promo.add(i); continue; }
    probes.push(converter.probeDuration(i.full).catch(() => null).then((seconds) => {
      promoLength.set(i.full, { tag, seconds });
      if (seconds && seconds < PROMO_MAX_SECONDS) promo.add(i);
    }));
  }
  await Promise.all(probes);
  for (let n = items.length - 1; n >= 0; n--) if (promo.has(items[n])) items.splice(n, 1);
}

async function scanLibraryNow() {
  const items = [];
  async function walk(dir, depth) {
    if (depth > 6) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch {
      if (depth === 0) throw new HttpError(503, 'The media folder could not be read. Check that its drive is connected and try again.');
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!isExtrasDir(full)) await walk(full, depth + 1); continue; }
      const ext = path.extname(e.name).toLowerCase();
      if (!VIDEO_EXT.has(ext) || /\bsample\b/i.test(e.name) || converter.isTempFile(e.name)) continue;
      const stat = await fs.promises.stat(full).catch(() => null);
      if (!stat) continue;
      const rel = path.relative(MEDIA_DIR, full);
      const parsed = parseFile(full);
      items.push({
        id: Buffer.from(rel).toString('base64url'),
        file: e.name,
        size: stat.size,
        added: stat.mtimeMs,
        format: ext.slice(1),
        full,
        ...parsed,
      });
    }
  }
  await walk(MEDIA_DIR, 0);
  await dropPromoClips(items);
  // Once converted, only the MP4 copy is listed.
  const fulls = new Set(items.map((i) => i.full));
  const visible = items.filter((i) => !(converter.needsConversion(i.full) && fulls.has(converter.twinPath(i.full))));
  visible.sort((a, b) => b.added - a.added);
  libraryCache = { at: Date.now(), scannedAt: Date.now(), items: visible, all: items, sig: visible.map((i) => `${i.id}:${i.size}:${i.added}`).join('|') };
  const ids = visible.map((i) => i.id).sort().join('|');
  if (libraryIds != null && ids !== libraryIds) live.publish('library');
  libraryIds = ids;
  return visible;
}

// librarySource: the file on disk. libraryPath: what gets streamed (the MP4 copy, if one exists).
function librarySource(id) {
  if (!MEDIA_DIR) throw new HttpError(404, 'No media folder is set up.');
  const rel = Buffer.from(id, 'base64url').toString();
  const full = path.resolve(MEDIA_DIR, rel);
  // Reject paths outside MEDIA_DIR, and ids that decode to something no path can hold.
  if (!full.startsWith(MEDIA_DIR + path.sep) || full.includes('\0')) throw new HttpError(400, 'Invalid file.');
  // The library lists videos only: whatever else lies in the folder (text files, images) has no id.
  if (!VIDEO_EXT.has(path.extname(full).toLowerCase())) throw new HttpError(400, 'Invalid file.');
  return full;
}
const libraryPath = (id) => converter.preferConverted(librarySource(id));

// ---------- qBittorrent ----------
let qbitCookie = '';
let qbitWarned = 0; // the pages ask every few seconds: one line in the log every 10 minutes is enough
function qbitUnreachable() {
  if (Date.now() - qbitWarned < 10 * 60_000) return;
  qbitWarned = Date.now();
  console.warn(`[downloads] qBittorrent isn’t reachable at ${QBIT_URL}`);
}
let qbitSigningIn = null;

function qbitLogin() {
  if (qbitSigningIn) return qbitSigningIn;
  const task = guarded('qbit', signInQbit);
  const done = task.finally(() => { if (qbitSigningIn === done) qbitSigningIn = null; });
  qbitSigningIn = done;
  return done;
}

async function signInQbit() {
  const body = new URLSearchParams({
    username: process.env.QBIT_USER || '',
    password: process.env.QBIT_PASS || '',
  });
  let r;
  try {
    r = await fetch(`${QBIT_URL}/api/v2/auth/login`, {
      method: 'POST', body, headers: { Referer: QBIT_URL }, signal: AbortSignal.timeout(5000),
    });
  } catch { throw new HttpError(503, 'qBittorrent could not be reached while signing in. Try again when it is running.'); }
  const text = (await r.text()).trim();
  if (r.status === 403) {
    throw Object.assign(new HttpError(502, 'qBittorrent has temporarily blocked sign-ins after too many failed attempts. Restart qBittorrent to clear it.'), { providerReason: 'login' });
  }
  // Older versions reply "Ok.", newer ones 204; "Fails." means bad credentials.
  if (!r.ok || /^fails/i.test(text)) {
    throw Object.assign(new HttpError(502, 'Could not sign in to qBittorrent. Check QBIT_USER and QBIT_PASS in .env.'), { providerReason: 'login' });
  }
  const cookie = (r.headers.getSetCookie?.() || [])[0]?.split(';')[0];
  qbitCookie = cookie || ''; // absent when localhost auth bypass is enabled
}

// Lilin's file-priority changes wipe qBittorrent's first/last piece priority: it's put back after each (first-last.js).
const firstLast = new FirstLastKeeper({
  info: async (hash) => (await (await qbitRequest(`/api/v2/torrents/info?hashes=${hash}`)).json())?.[0] || null,
  toggle: (hash) => qbitRequest('/api/v2/torrents/toggleFirstLastPiecePrio', { method: 'POST', body: new URLSearchParams({ hashes: hash }) }),
});
async function qbitRequest(endpoint, init = {}, retry = true) {
  if (!QBIT_URL) throw new HttpError(503, 'Downloads aren’t connected. Add QBIT_URL to .env and restart.');
  let r;
  try {
    const headers = { Referer: QBIT_URL };
    if (qbitCookie) headers.cookie = qbitCookie;
    r = await fetch(QBIT_URL + endpoint, { ...init, headers, signal: AbortSignal.timeout(15000) });
  } catch {
    qbitUnreachable(); // the address goes in the log: everyone who downloads can see the message
    throw new HttpError(503, 'qBittorrent isn’t reachable. Is it running with Web UI turned on?');
  }
  if ((r.status === 401 || r.status === 403) && retry) {
    await qbitLogin();
    return qbitRequest(endpoint, init, false);
  }
  if (r.status === 401 || r.status === 403) {
    throw new HttpError(502, 'qBittorrent accepted the sign-in but still refused access. Tick “Bypass authentication for clients on localhost” in its Web UI settings.');
  }
  if (!r.ok && r.status !== 415) throw new HttpError(502, `qBittorrent responded with ${r.status}.`);
  if (r.ok && endpoint === '/api/v2/torrents/filePrio') {
    try { firstLast.touch(new URLSearchParams(init.body).get('hash')); } catch { /* not a form body */ }
  }
  return r;
}

const torrentInventory = { at: 0, items: null, pending: null, lastGood: 0 };
const knownLibraryAvailability = new Map();
async function qbit(endpoint) {
  let data;
  try { data = await (await qbitRequest(endpoint)).json(); }
  catch (error) {
    if (/^\/api\/v2\/torrents\/info(?:\?|$)/.test(endpoint)) torrentInventory.at = 0;
    throw error;
  }
  if (/^\/api\/v2\/torrents\/info(?:\?|$)/.test(endpoint) && !/[?&](?:hashes|filter)=/.test(endpoint) && Array.isArray(data)) {
    torrentInventory.at = torrentInventory.lastGood = Date.now(); torrentInventory.items = data;
  }
  return data;
}
// One person's library as the Library tab (and the Jellyfin plugin) sees it.
// Descriptions in the library come from the shared cache in TMDB_LANG. A viewer in another language gets theirs
// from a small cache of their own, which fills up a batch at a time, like genres do.
function localizedLibrary(view) {
  const lang = currentLanguage();
  const language = TMDB_LANGUAGES[lang];
  if (!language || language === TMDB_LANG) return view;
  const fetchOverview = async (type, id) => (await tmdb(`/${type}/${id}`, {}, language)).overview || '';
  shows.backfillOverviews(lang, 'tv', view.shows.map((s) => s.tmdbId), fetchOverview).catch(() => {});
  shows.backfillOverviews(lang, 'movie', view.items.filter((f) => f.season == null).map((f) => f.tmdbId), fetchOverview).catch(() => {});
  return {
    ...view,
    shows: view.shows.map((s) => ({ ...s, overview: shows.localOverview(lang, 'tv', s.tmdbId) || s.overview })),
    items: view.items.map((f) => (f.season == null && f.overview ? { ...f, overview: shows.localOverview(lang, 'movie', f.tmdbId) || f.overview } : f)),
  };
}

async function libraryView(user) {
  const items = await libraryVisibleItems(await scanLibrary({ stale: true }), user);
  if (!items) throw new HttpError(503, 'No media folder is set up. Add MEDIA_DIR to .env and restart.');
  // A video whose MP4 copy is being made can't be played yet (the player disables Play).
  const converting = converter.convertingFile();
  // Episodes are grouped into shows and seasons (TMDB posters and episode names when it answers in time).
  const tmdbOn = Boolean(TMDB_TOKEN || TMDB_KEY);
  const [{ shows: showList, showOf }, filmOf] = await Promise.all([
    shows.groupShows(items, tmdbOn ? tmdb : null),
    shows.filmInfo(items.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), tmdbOn ? tmdb : null),
  ]);
  if (tmdbOn) learnAnime(showList);
  filler.attach(showList, anime.contextFor); // filler: fillerGuide on anime with a known guide
  // `items` is this person's library, with when each video was added. `server` is everything
  // else on the server (no word on whose it is), so search can offer to add it instead of downloading
  // it again.
  const mine = accounts.libraryOf(user.id);
  const own = [];
  const server = [];
  for (const { full, ...rest } of items) {
    const mediaKey = accounts.mediaKey(full);
    const entry = mediaKey && mine.get(mediaKey);
    const base = { ...rest, mediaKey, ...showOf.get(rest.id), ...filmOf.get(rest.id) };
    Object.assign(base, versions.versionInfo({ ...base, full }));
    // Any copy with English audio counts, grafted ones too (2026-12-14: Solo Leveling E1-5 had the dub only on the
    // older copy, and phones picked the undubbed upgrade).
    if (hasDubAudio(full) && wantsDub(user, base.filmTitle || base.title)) base.preferDub = true;
    if (dubGraft.hasGraft(full)) base.dubGrafted = true;
    if (hasDubAudio(full)) base.hasDub = true; // the DUB mark on cards
    base.versionKey = versions.versionKey(base);
    if (!entry) { server.push(base); continue; }
    own.push({
      ...base,
      converting: Boolean(converting) && converting === full && converter.needsConversion(full),
      convertPercent: Boolean(converting) && converting === full ? convertPercentOf(full) : null,
      source: entry.source,
      addedAt: entry.addedAt,
    });
  }
  const myShows = new Set([...own, ...server].map((i) => i.show).filter(Boolean));
  rememberVersions([...own, ...server]);
  // Versions (versions.js): one item per film or episode, the others under `versions`.
  return { items: versions.collapseVersions(own), server, shows: showList.filter((s) => myShows.has(s.id)) };
}

// Media key -> the media keys of every version of the same title (itself included), so a watch
// position saved on one version is saved on all of them (web, TV app, Jellyfin alike).
const versionSiblings = new Map();
function rememberVersions(items) {
  const groups = new Map();
  for (const i of items) if (i.versionKey && i.mediaKey) groups.set(i.versionKey, [...(groups.get(i.versionKey) || []), i.mediaKey]);
  for (const keys of groups.values()) {
    if (keys.length > 1) for (const k of keys) versionSiblings.set(k, keys);
    else versionSiblings.delete(keys[0]);
  }
  if (versionSiblings.size > 20000) versionSiblings.clear();
}
// Finishing an episode leaves the earlier episodes' half-watched resume points behind (a peek at S01E01, the last
// minutes of S03E01's credits): drop the ones saved before that finish, every version of each, so Continue watching
// (web and TV) doesn't bring the show back once the last episode is done. Goes by the show's last finished episode.
function dropStaleEpisodeProgress(userId, titleKey) {
  const fin = social.lastFinished(userId)[titleKey];
  if (!fin) return 0;
  const refs = new Set();
  for (const ref of social.episodeRefsBefore(userId, titleKey, fin.season, fin.episode)) {
    refs.add(ref);
    const key = /^m:(.+)$/.exec(ref)?.[1];
    for (const other of versionSiblings.get(key) || []) refs.add(`m:${other}`);
  }
  return accounts.dropProgressBefore(userId, refs, fin.at);
}

// Stopped this far in counts as finished (long credits, or the last scene skipped), from every app: the TV apps only
// count the credits or the last 90 s themselves. Same share as Plex and Jellyfin.
const FINISHED_SHARE = 0.9;
// What follows from finishing a film or an episode, watched here or offline.
function finishedWatching(user, { ref, about, kind, id }) {
  if (tmdbOn()) wraps.noteFinish(user.id, about, wrapDeps).catch(() => {}); // finish: a finale stamps the show as finished (wrap.js)
  if (about.season != null && /^tv:\d+$/.test(String(about.titleKey || ''))) dropStaleEpisodeProgress(user.id, about.titleKey);
  queue.dropPlayed(user.id, about, /^m:(.+)$/.exec(String(ref || ''))?.[1] || null); // queue: finished = out of the queue
  if (privateMode.deletesFor(user.id)) { // private mode, or DELETE_FINISHED: finished = off the disk soon
    finishedIds(user, { id: kind === 'lib' ? id : null, ref }).then((ids) => privateMode.finished(user.id, { ids, ref, label: about.title || '' }))
      .catch((e) => console.warn(`[private-mode] ${e.message}`));
  }
  if (about.season != null) pactApi.finished(user, about); // together: the partner's page, "is waiting for you", done together
}
function saveProgressAllVersions(userId, ref, time, duration, opts = {}) { // opts.loose (queue): a shuffled episode
  accounts.saveProgress(userId, ref, time, duration, opts);
  const key = /^m:(.+)$/.exec(String(ref || ''))?.[1];
  for (const other of versionSiblings.get(key) || []) {
    if (other !== key) accounts.saveProgress(userId, `m:${other}`, time, duration, opts);
  }
}

// The Jellyfin plugin's view: the Library tab's items plus the subtitles saved beside each video.
async function jellyfinLibrary(user) {
  const { items, shows: showList } = await libraryView(user);
  for (const item of items) {
    try { item.subtitleLangs = [...subtitles.localLanguages(libraryPath(item.id))].sort(); } catch { item.subtitleLangs = []; }
  }
  return { items, shows: showList };
}

// A video a Jellyfin .strm points at, if it's still in this person's library. A file converted since
// the plugin's last sync is found again under its MP4 name (same media key).
async function jellyfinItem(user, id) {
  let full;
  try { full = librarySource(id); } catch { throw new HttpError(404, 'Not found.'); }
  const key = accounts.mediaKey(full);
  if (!key || !accounts.hasEntry(user.id, key)) throw new HttpError(404, 'That video isn’t in your Lilin library any more.');
  if (!fs.existsSync(full)) {
    const twin = (await scanLibrary())?.find((i) => accounts.mediaKey(i.full) === key);
    if (!twin) throw new HttpError(404, 'That file is no longer on the server.');
    full = twin.full;
  }
  return { stream: converter.preferConverted(full), label: streamLabel(full) };
}

async function libraryVisibleItems(items, user) {
  if (!QBIT_URL || !items) return items;
  const mine = accounts.libraryOf(user.id);
  const trusted = (item) => mine.has(accounts.mediaKey(item.full)) && knownLibraryAvailability.get(accounts.mediaKey(item.full)) !== false;
  let torrents = torrentInventory.items, stale = 0;
  if (!torrents || Date.now() - torrentInventory.at > 5000) {
    try {
      if (!torrentInventory.pending) {
        torrentInventory.pending = qbit('/api/v2/torrents/info').finally(() => { torrentInventory.pending = null; });
      }
      torrents = await torrentInventory.pending;
    } catch {
      // qBittorrent stalls now and then under heavy disk writes (15 s timeouts seen 2026-12-08). The last list it
      // gave (up to 30 min old) still says which files belong to a download; a file in none of them is finished.
      // With no list at all, a disconnected client must not make existing trusted ownership disappear, and
      // unowned files can't be offered for adoption until their completion can be established again.
      if (!torrentInventory.items || Date.now() - (torrentInventory.lastGood || 0) > 30 * 60_000) return items.filter(trusted);
      torrents = torrentInventory.items; stale = torrentInventory.lastGood;
    }
  }
  const availability = new Map(), uncertain = [];
  const relevant = torrents.filter((t) => items.some((i) => isInside(i.full, t.save_path || MEDIA_DIR)));
  await Promise.all(relevant.map(async (t) => {
    try {
      const files = await torrentFileMetadata(t);
      await Promise.all(files.filter((f) => isVideo(f.name)).map(async (f) => {
        const key = accounts.mediaKey(torrentFilePath(t, f));
        if (!key) return;
        const ready = !deletingDownloads.has(t.hash.toLowerCase()) && f.priority !== 0 && await downloadAvailable(t, f);
        availability.set(key, availability.get(key) === false ? false : ready);
      }));
    } catch { uncertain.push(t.content_path || t.save_path); }
  }));
  return items.filter((item) => {
    const key = accounts.mediaKey(item.full);
    if (availability.has(key)) {
      const ready = availability.get(key); knownLibraryAvailability.set(key, ready); return ready;
    }
    if (uncertain.some((dir) => dir && isInside(item.full, dir))) return trusted(item);
    // From an old list: only a file nobody has written to since that list (a download added after it is still
    // being written, so it waits like before).
    if (stale) { let mtime = Infinity; try { mtime = fs.statSync(item.full).mtimeMs; } catch { /* gone */ } if (!(mtime < stale)) return trusted(item); }
    knownLibraryAvailability.set(key, true);
    return true;
  });
}

// Coalesce file metadata between viewers/polls and bound requests for large torrent lists.
// Completion changes bypass the short cache so a newly finished episode is available immediately.
const torrentFilesCache = new Map();
let torrentFileRequests = 0;
const torrentFileWaiters = [];
async function fetchTorrentFiles(hash) {
  if (torrentFileRequests >= 4) await new Promise((resolve) => torrentFileWaiters.push(resolve));
  else torrentFileRequests++;
  try { return await qbit(`/api/v2/torrents/files?hash=${encodeURIComponent(hash)}`); }
  finally {
    const next = torrentFileWaiters.shift();
    if (next) next(); else torrentFileRequests--;
  }
}
function torrentFileMetadata(t, { fresh = false } = {}) {
  const key = `${t.save_path || ''}|${t.progress >= 1}`;
  const previous = torrentFilesCache.get(t.hash);
  if (!fresh && previous?.key === key && (previous.pending || Date.now() - previous.at < 5000)) return previous.promise;
  // A claim and the metadata view can safely share an in-flight request.
  if (previous?.pending && previous.key === key) return previous.promise;
  const entry = { key, at: Date.now(), pending: true, promise: null };
  entry.promise = fetchTorrentFiles(t.hash).then((files) => {
    if (!Array.isArray(files)) throw new Error('Invalid qBittorrent file list.');
    entry.at = Date.now(); entry.pending = false;
    return files;
  }).catch((error) => { if (torrentFilesCache.get(t.hash) === entry) torrentFilesCache.delete(t.hash); throw error; });
  torrentFilesCache.set(t.hash, entry);
  if (torrentFilesCache.size > 500) torrentFilesCache.delete(torrentFilesCache.keys().next().value);
  return entry.promise;
}
// Where the file will be once the download is complete (its save path). Library identity, claims
// and conversions all use this path, so a download kept on the scratch drive only becomes part of
// the library after qBittorrent has moved it there.
function torrentFilePath(t, f) {
  const full = downloadFilePath(t.save_path, f.name);
  if (!full) throw new HttpError(502, 'qBittorrent returned an unsafe file path.');
  return full;
}
// Where the file is right now: on the scratch drive while it's still downloading there.
function torrentLivePath(t, f) {
  const root = liveRoot(t);
  const full = root && downloadFilePath(root, f.name);
  if (!full) throw new HttpError(502, 'qBittorrent returned an unsafe file path.');
  return full;
}
const fileExists = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const downloadStatCache = new Map();
let downloadStatRequests = 0;
const downloadStatWaiters = [];
async function statDownloadFile(full) {
  if (downloadStatRequests >= 8) await new Promise((resolve) => downloadStatWaiters.push(resolve));
  else downloadStatRequests++;
  try { return await fs.promises.stat(full).catch(() => null); }
  finally { const next = downloadStatWaiters.shift(); if (next) next(); else downloadStatRequests--; }
}
// Play now only shows once the start of the video is really on disk: the file's first piece downloaded and
// verified. qBittorrent's piece states are cached briefly because the downloads list polls every few seconds.
const pieceStatesCache = new Map();
function torrentPieceStates(hash) {
  const cached = pieceStatesCache.get(hash);
  if (cached && Date.now() - cached.at < 3000) return cached.promise;
  const entry = { at: Date.now(), promise: qbit(`/api/v2/torrents/pieceStates?hash=${encodeURIComponent(hash)}`)
    .then((states) => (Array.isArray(states) ? states : null)).catch(() => null) };
  pieceStatesCache.set(hash, entry);
  if (pieceStatesCache.size > 500) pieceStatesCache.delete(pieceStatesCache.keys().next().value);
  return entry.promise;
}
// 'done' (first piece verified), 'downloading' (qBittorrent is fetching it) or 'waiting'. qBittorrent
// reports pieces only as missing / downloading / done, so there is no percentage inside a piece.
export function fileStartState(f, states) {
  if (fileStarted(f, states)) return 'done';
  const first = Array.isArray(f.piece_range) ? f.piece_range[0] : null;
  return states && Number.isInteger(first) && states[first] === 1 ? 'downloading' : 'waiting';
}
export function fileStarted(f, states) {
  if (f.progress >= 1) return true;
  const first = Array.isArray(f.piece_range) ? f.piece_range[0] : null;
  if (states && Number.isInteger(first)) return states[first] === 2; // 2 = downloaded and verified
  return false;
}

function downloadAvailable(t, f, { fresh = false } = {}) {
  if (!(f.progress >= 1) || BUSY_STATES.test(t.state || '')) return Promise.resolve(false);
  let full;
  try { full = torrentFilePath(t, f); } catch { return Promise.resolve(false); }
  const key = `${full}|${f.size || 0}`, cached = downloadStatCache.get(key);
  if (!fresh && cached && Date.now() - cached.at < 1500) return cached.promise;
  const entry = { at: Date.now(), promise: statDownloadFile(full).then((stat) => Boolean(stat?.isFile() && (!f.size || stat.size >= f.size))) };
  downloadStatCache.set(key, entry);
  if (downloadStatCache.size > 2000) downloadStatCache.delete(downloadStatCache.keys().next().value);
  return entry.promise;
}

function torrentIdentity(name) {
  const parsed = parseName(name, { file: false });
  if (parsed.season != null) return parsed;
  // Anime batches: "[SubsPlease] Black Clover (01-170) (1080p) [Batch]" is Black Clover (season 1).
  const a = anime.parseAnimeName(name);
  if (a?.title && !a.movie && (a.batch || a.seasons)) return { ...parsed, title: a.title, season: a.seasons?.length === 1 ? a.seasons[0] : a.seasons ? null : 1 };
  const pack = /\b(?:S(\d{1,2})|season[\s._-]*(\d{1,2}))\b/i.exec(name.replace(/[._]+/g, ' '));
  return pack ? { ...parsed, title: parseName(name.slice(0, pack.index), { file: false }).title, season: Number(pack[1] || pack[2]) } : parsed;
}

// Adds a magnet link, .torrent URL or uploaded .torrent file. `user` is who it's for: the torrent is
// tagged lilin-u<id> (and a magnet's infohash recorded) so it lands in their library when it finishes.
const downloadAdds = new Map();
const recentlyAddedDownloads = new Map();
const deletingDownloads = new Set();
function assertDownloadNotDeleting(hash) {
  if (hash && deletingDownloads.has(hash.toLowerCase())) throw new HttpError(409, 'This download is being removed. Wait for it to finish, then try again.');
}
async function addDownload(opts) {
  // Private mode (private-mode.js): the disk is only for the allowed accounts. Nothing starts for anyone else or for
  // the server itself (background dub fetches, list re-queues), only an allowed account's own downloads and the
  // spare releases racing their first watch (cold-start.js).
  if (privateMode?.on() && !opts.spare && !(opts.user && privateMode.allowed(opts.user.id))) {
    console.log(`[private] not downloading ${String(opts.name || 'a torrent').slice(0, 120)}: private mode`);
    throw new HttpError(403, 'Lilin is closed right now.');
  }
  const hash = accounts.magnetHash(opts.link);
  if (!hash) return addDownloadNow(opts);
  const task = (downloadAdds.get(hash) || Promise.resolve()).catch(() => {}).then(() => addDownloadNow(opts));
  const done = task.finally(() => { if (downloadAdds.get(hash) === done) downloadAdds.delete(hash); });
  downloadAdds.set(hash, done);
  return done;
}
// spare: a first-time watch's spare release (cold-start.js): fetches its file list only, then qBittorrent stops it.
// It's nobody's (tagged lilin-race, no records) until it takes over from the pick.
// Something with this torrent's name is already in the folder it saves into (its earlier files): loose match
// on letters and digits, so "Rick.and.Morty.S03.1080p.BluRay.x265" finds "Rick.and.Morty.S03.1080p.BluRay.x265-RARBG".
async function filesFromBefore(dir, names) {
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const want = names.map(norm).filter((n) => n.length >= 8);
  if (!want.length) return false;
  try {
    return (await fs.promises.readdir(dir)).some((e) => { const n = norm(e); return want.some((w) => n.startsWith(w)); });
  } catch { return false; }
}
async function addDownloadNow({ link, file, bytes = 0, user = null, name = '', film = null, show = null, mediaType = null, tags = '', spare = false, extraUhd = false }) {
  // .torrent links are downloaded here and handed to qBittorrent as a file: its own web requests
  // may be fenced off by the torrent VPN kill switch.
  if (!file && /^https?:\/\//i.test(String(link || '').trim())) {
    let got;
    try { got = await fetchTorrentFile(String(link).trim()); } catch (e) {
      throw new HttpError(400, e instanceof TorrentFetchError ? e.message : 'Couldn’t download the .torrent file.');
    }
    if (got.magnet) return addDownload({ link: got.magnet, bytes, user, name, film, show, mediaType, tags, spare });
    file = got.file;
  }
  // Adult content never reaches qBittorrent: the name, the magnet's dn, the .torrent's own file names
  // and the chosen TMDB identity are checked first. Magnets without names are checked again by
  // contentGuardRound() once their file list arrives.
  if (filterApplies(user)) {
    let dn = /[?&]dn=([^&]+)/.exec(String(link || ''))?.[1] || '';
    try { dn = decodeURIComponent(dn.replace(/\+/g, ' ')); } catch { /* keep it encoded */ }
    const found = (film?.adult || show?.adult) ? { name: name || film?.title || show?.name, reason: 'an adult TMDB title' }
      : firstAdult([name, dn, ...(file ? torrentFileNames(file) : [])]);
    if (found) {
      contentBlocked(user, name || found.name, found);
      throw new HttpError(403, BLOCKED_MESSAGE);
    }
  }
  const hash = accounts.magnetHash(link);
  assertDownloadNotDeleting(hash);
  if (hash && user && !spare) {
    const [existing] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
    assertDownloadNotDeleting(hash);
    if (existing) {
      accounts.recordTorrent(hash, torrentOwner(existing), existing.name);
      accounts.requestTorrent(hash, user.id, name);
      if (film && !shows.filmDownload(hash)) shows.rememberFilmDownload(hash, film);
      if (show && !shows.showDownload(hash)) shows.rememberShowDownload(hash, show, torrentIdentity(name));
      if (/^(missingFiles|error|unknown)$/.test(existing.state || '')) await retryDownload(existing);
      await claimCompletedTorrents([existing]);
      return { existing: true, hash, complete: existing.progress >= 1 };
    }
  }
  const form = new FormData();
  if (spare) {
    form.append('tags', RACE_TAG);
    form.append('stopCondition', 'MetadataReceived');
  } else if (user) {
    form.append('tags', accounts.tagFor(user.id));
  } else if (tags) {
    form.append('tags', tags);
  }
  const destination = downloadDestination(MEDIA_DIR, { mediaType, film, name });
  if (destination) {
    await fs.promises.mkdir(destination, { recursive: true });
    form.append('savepath', destination);
  }
  if (file) {
    form.append('torrents', new Blob([file], { type: 'application/x-bittorrent' }), 'upload.torrent');
  } else {
    const url = String(link || '').trim();
    if (!/^magnet:\?/i.test(url) && !/^https?:\/\//i.test(url)) {
      throw new HttpError(400, 'Paste a magnet link (magnet:?…) or a link to a .torrent file.');
    }
    form.append('urls', url);
  }
  // The first and last pieces come early, so Play now (which waits for the start) shows up quickly.
  if (PARTIAL_ENABLED) form.append('firstLastPiecePrio', 'true');
  // Start on the scratch drive when it has plenty of room, so the data never has to be moved there
  // later (qBittorrent's files are sparse: moving a started download copies its full size). The scratch
  // round still sends it back if it turns out too big.
  // Not a torrent Lilin had before (a pack re-added for more episodes): its finished files are already in
  // the library, and a download path on the scratch drive makes qBittorrent move them all there until the
  // new ones finish, so they can't be played meanwhile (2026-12-16: willem's Rick and Morty S03 E03 waited
  // 2 min 45 s while E04 came from the same pack).
  const before = hash && destination ? accounts.torrentRow(hash) : null;
  const hadBefore = Boolean(before) && await filesFromBefore(destination, [before.name, name]);
  if (hadBefore) keepOffScratch.add(hash.toLowerCase());
  if (SCRATCH_DIR && QBIT_URL && !hadBefore) {
    try {
      if ((await scratchRoom({ forDownloads: true })) >= SCRATCH_START_ROOM) { form.append('downloadPath', SCRATCH_DIR); form.append('useDownloadPath', 'true'); }
    } catch { /* unknown: the media drive, as before */ }
  }
  // Only after duplicate detection and content checks. For a season, bytes is the
  // selected window, not the size of every file in the release.
  const reserve = !spare && destination && mediaFreeTarget() && Number.isFinite(bytes) && bytes > 0;
  if (reserve) await reserveDownload(destination, bytes, hash, extraUhd);
  let r;
  try { r = await qbitRequest('/api/v2/torrents/add', { method: 'POST', body: form }); }
  catch (e) { if (reserve && hash) reservations.delete(hash); throw e; }
  const text = (await r.text()).trim();
  // Rejected input: "Fails." on older versions, 415 on newer ones.
  if (r.status === 415 || /^fails/i.test(text)) {
    if (reserve && hash) reservations.delete(hash);
    throw new HttpError(400, file ? 'qBittorrent couldn’t read that .torrent file.' : 'qBittorrent couldn’t use that link.');
  }
  if (spare) { torrentInventory.at = 0; return { existing: false, hash }; }
  if (hash && user) {
    assertDownloadNotDeleting(hash);
    const recent = recentlyAddedDownloads.get(hash);
    accounts.requestTorrent(hash, user.id, name, { restart: !recent || Date.now() - recent > 60000 });
    recentlyAddedDownloads.set(hash, Date.now());
    if (recentlyAddedDownloads.size > 500) recentlyAddedDownloads.delete(recentlyAddedDownloads.keys().next().value);
    torrentFilesCache.delete(hash);
    torrentInventory.at = 0;
  }
  if (film && hash) shows.rememberFilmDownload(hash, film);
  if (show && hash) shows.rememberShowDownload(hash, show, torrentIdentity(name));
  setTimeout(() => contentGuardRound(), 1000);
  if (SCRATCH_DIR) setTimeout(() => scratchRound(), 4000);
  return { existing: false, hash };
}

// Episodes of a show's season that are already here: in the library, or in qBittorrent (an episode,
// or a season pack, which counts as every episode). Episodes already on the server go straight into
// `user`'s library instead of being downloaded twice.
// dub: only dual-audio copies count, so a subtitled copy never stands in for the dub someone asked for.
// A Library file of this show: by name, or (tmdbId given) by any other name the Library matched to the same TMDB show
// ("The.Office.US.S04E09" files are TMDB's "The Office", 2026-12-05).
const ofShowItem = (i, key, tmdbId = null) => season.sameShow(i.title, key)
  || (Boolean(tmdbId) && Number(shows.knownShow(i.title, i.year)?.id) === Number(tmdbId));
// tmdbId: the show's, so files and downloads under another name of it count too.
// except: hashes that don't count (a lighter copy fetched next to a slow 4K one: lightFollowUps).
async function haveEpisodes(key, seasonNo, user = null, ctx = null, { dub = false, tmdbId = null, except = null } = {}) {
  const have = new Set();
  const queued = new Set(); // in `have` because a download has them, not yet playable
  have.queued = queued;
  have.uhd = new Set(); // ready or queued, even if an HD version is already playable
  have.hd = new Set();  // ready lower-resolution versions only
  let list = [];
  try { list = await qbit('/api/v2/torrents/info'); } catch { /* qBittorrent down: library only */ }
  const relevant = list.filter((t) => {
    if (except?.has(String(t.hash).toLowerCase())) return false;
    if (dub && !isDualAudio(t.name)) return false;
    // Anime: a torrent Lilin downloaded for this show, or any name the context places in this season.
    if (ctx && (shows.showDownload(t.hash)?.id === ctx.id || season.episodesIn(t.name, seasonNo, ctx).length)) return true;
    const identity = torrentIdentity(t.name);
    return (identity.season === seasonNo && (season.sameShow(identity.title, key) || (tmdbId && Number(shows.showDownload(t.hash)?.id) === Number(tmdbId))))
      || Boolean(season.seasonSet(t.name, key, seasonNo, parseName));
  });
  const managed = new Map();
  // A set of several seasons ("S01-S10"): only its files that name this season count.
  const thisSeason = new RegExp(`\\bS0?${seasonNo}\\s?E\\d|\\b0?${seasonNo}x\\d`, 'i');
  for (const t of relevant) {
    try {
      const files = await torrentFileMetadata(t, { fresh: true });
      // No file list yet (just added, still asking peers): its name says what it holds, and those episodes are on their
      // way. Evangelion, 2026-12-16: the Blu-ray season was added at 18:23, Keep ahead looked at 18:25 before its files
      // were known, and fetched E02 as a 480p single and E03 from a DVD batch, which then held the Blu-ray set back.
      if (!files.length && t.progress < 1 && !/^(missingFiles|error|unknown)$/.test(t.state || '')) {
        for (const ep of season.episodesIn(t.name, seasonNo, ctx)) {
          have.add(ep); queued.add(ep);
          if (versions.qualityOf(t.name) === '2160p') have.uhd.add(ep);
        }
        continue;
      }
      const isSet = !ctx && Boolean(season.seasonSet(t.name, key, seasonNo, parseName));
      let covered = false;
      for (const f of files) {
        const full = torrentFilePath(t, f);
        const selected = f.priority !== 0 && isVideo(f.name);
        const ready = selected && f.progress >= 1 && fileExists(full) && !BUSY_STATES.test(t.state || '');
        managed.set(path.resolve(full).toLowerCase(), ready);
        if (!selected) continue;
        if (isSet && !thisSeason.test(path.basename(f.name.replace(/\\/g, '/')).replace(/[._]+/g, ' '))) continue;
        const failed = /^(missingFiles|error|unknown)$/.test(t.state || '');
        // Selected queued files count, but a completed/missing download must prove its files exist.
        if (!ready && (failed || t.progress >= 1)) continue;
        const quality = versions.qualityOf(path.basename(f.name)) || versions.qualityOf(t.name);
        for (const ep of packFileEpisodes(f.name, seasonNo, ctx)) {
          have.add(ep); if (!ready) queued.add(ep); covered = true;
          if (quality === '2160p') have.uhd.add(ep);
        }
      }
      if (covered && user) {
        accounts.recordTorrent(t.hash, torrentOwner(t), t.name);
        accounts.requestTorrent(t.hash, user.id, t.name);
      }
    } catch { /* Unreadable file metadata does not prove episode coverage. */ }
  }
  const library = await libraryVisibleItems(await scanLibrary(), user || accounts.ownerUser());
  for (const i of library || []) {
    if (ctx ? i.episode == null || !(season.sameShow(i.title, key) || ctx.keys.includes(shows.showKey(i.title)))
      : i.season !== seasonNo || i.episode == null || !ofShowItem(i, key, tmdbId)) continue;
    const managedState = managed.get(path.resolve(i.full).toLowerCase());
    // A partial file may already be visible in MEDIA_DIR; never adopt it as a playable episode.
    if (managedState === false || (managedState == null && relevant.some((t) => isInside(i.full, t.content_path || path.join(t.save_path || '', t.name))))) continue;
    if (dub && !hasDubAudio(i.full) && !(await probeEnglish(i.full))) continue;
    const eps = ctx ? (i.season === seasonNo && i.title === ctx.title ? [i.episode] : season.episodesIn(i.file, seasonNo, ctx)) : season.episodesIn(i.file, seasonNo);
    if (ctx && !eps.length) continue;
    const quality = versions.qualityOf(i.file);
    for (const ep of eps) {
      have.add(ep); queued.delete(ep);
      if (quality === '2160p') have.uhd.add(ep);
      else if (quality) have.hd.add(ep);
    }
    if (user) accounts.addEntry(user.id, accounts.mediaKey(i.full), 'added');
  }
  return have;
}

// This person asked for this anime dubbed (Download panel), by any of its names.
function wantsDub(user, title) {
  const ctx = title ? anime.contextForTitle(title) : null;
  return Boolean(ctx && user?.settings?.dubbed?.includes(`${ctx.type}:${ctx.id}`));
}

function rememberDub(user, type, id, on) {
  const key = `${type}:${id}`;
  const list = (user.settings?.dubbed || []).filter((k) => k !== key);
  if (on || list.length !== (user.settings?.dubbed || []).length) accounts.updateMe(user, { dubbed: on ? [...list, key] : list });
}

// A copy with an English track: dual audio by name, a grafted dub, or English audio found inside (dubRound looks).
const hasDubAudio = (full) => isDualAudio(full) || dubGraft.hasGraft(full) || dubGraft.englishOf(full) === true;
// A copy not looked at yet: read its audio tracks now (a dub fetch asks before downloading another copy). True when
// it has an English track.
async function probeEnglish(full) {
  if (dubGraft.englishOf(full) !== undefined) return dubGraft.englishOf(full) === true;
  try { const en = dubGraft.noteEnglish(full, await converter.probeAudio(full)); dubGraft.saveEnglish(); return en; }
  catch { return false; }
}

// ---- English dubs for anime (dub-graft.js) ----
// Downloading an anime also fetches a dual-audio release of it (two minutes later, in the background, dual audio
// only). Once both copies of an episode are on the server, the dub becomes an audio track of the copy that was
// asked for and the dual-audio copy is deleted. No dub out yet: tried again weekly, six times in all.
const DUB_RETRY_MS = 7 * 24 * 3600 * 1000, DUB_TRIES = 6;
const DUB_COPY_MAX = { movie: 10, episode: 2.5 }; // GB per film / per episode a dub fetch may add
const dubKey = (b) => `${b.type}:${b.tmdbId}:${b.season ?? ''}`;
function queueDubFetch(user, body) {
  const key = dubKey(body), prev = dubGraft.tryOf(key);
  // Episodes asked for now and before; a whole season (no list) either time stays the whole season.
  const episodes = !body.episodes ? null : !prev ? body.episodes
    : prev.body?.episodes ? [...new Set([...prev.body.episodes, ...body.episodes])].sort((a, b) => a - b) : null;
  dubGraft.noteTry(key, { user: user.id, body: { ...body, episodes, range: Boolean(episodes && (prev?.body?.range || body.range)) }, count: 0, at: 0 });
  // Three minutes apart: each search can start FlareSolverr's Chrome, and on Windows every Chrome start logs a failed
  // logon for the account; a burst of them locked it out (2026-11-21), so the Lilin task couldn't start.
  dubSlot = Math.max(Date.now() + 2 * 60 * 1000, dubSlot + 3 * 60 * 1000);
  setTimeout(() => runDubFetch(key), dubSlot - Date.now()).unref?.();
}
let dubSlot = 0;
// The copy that was asked for may carry English audio itself, which nobody knows until it's here: the dub fetch
// waits for it (every 20 minutes, two days at most). 2026-12-08: Perfect Blue's dub fetch ran while its 1080p was
// still downloading and added a 45 GB 4K remux; the 1080p turned out to have the English track.
const DUB_WAIT_MS = 20 * 60 * 1000, DUB_WAIT_MAX = 144;
async function originalOnItsWay(body) {
  let list = [];
  try { list = await qbit('/api/v2/torrents/info'); } catch { return false; }
  const id = Number(body.tmdbId);
  return list.some((t) => Number(t.progress) < 1 && !isDualAudio(t.name) && !dubGraft.isCompanion(t.hash)
    && !/^(missingFiles|error)$/.test(t.state || '')
    && Number((body.type === 'tv' ? shows.showDownload(t.hash) : shows.filmDownload(t.hash))?.id) === id);
}
async function runDubFetch(key) {
  const t = dubGraft.tryOf(key);
  const user = t && accounts.userById(t.user);
  if (!user || (t.at && Date.now() - t.at < 3600_000)) return; // already ran (the queue and a retry can meet)
  if ((t.waits || 0) < DUB_WAIT_MAX && await originalOnItsWay(t.body)) {
    dubGraft.noteTry(key, { waits: (t.waits || 0) + 1 });
    setTimeout(() => runDubFetch(key), DUB_WAIT_MS).unref?.();
    return;
  }
  dubGraft.noteTry(key, { at: Date.now(), count: (t.count || 0) + 1, waits: 0 });
  try { await startSmartFor(user, { ...t.body, dub: true, dubCompanion: true, dubFetch: true }, { background: true, onAdded: (hash) => dubGraft.noteCompanion(hash) }); }
  catch (e) { console.warn(`[dub] ${key}: ${e.message}`); }
}
// Weekly retries, and fetches queued before a restart that never ran (at 0), a minute apart.
function dubRetries() {
  let delay = 0;
  for (const [key, t] of dubGraft.allTries()) {
    if ((t.count || 0) >= DUB_TRIES || (t.at && Date.now() - t.at < DUB_RETRY_MS)) continue;
    setTimeout(() => runDubFetch(key), delay).unref?.();
    delay += 3 * 60_000;
  }
}
setTimeout(dubRetries, 3 * 60 * 1000).unref();
setInterval(dubRetries, 6 * 3600 * 1000).unref();

// Dual-audio copies still waiting to give their dub to another copy: not converted meanwhile.
let dubPending = new Set();
let dubBusy = false;
async function dubRound() {
  if (dubBusy || !MEDIA_DIR) return;
  dubBusy = true;
  try {
    const items = await scanLibrary();
    if (!items?.length) return;
    let list = [];
    if (QBIT_URL) { try { list = await qbit('/api/v2/torrents/info'); } catch { return; } }
    const owned = (file) => list.some((t) => isInside(file, t.content_path || path.join(t.save_path || '', t.name)));
    const tmdbOn = Boolean(TMDB_TOKEN || TMDB_KEY);
    const [{ showOf }, filmOf] = await Promise.all([
      shows.groupShows(items, tmdbOn ? tmdb : null),
      shows.filmInfo(items.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), tmdbOn ? tmdb : null),
    ]);
    // Which anime files carry an English track, read from the files themselves (a few dozen per round).
    const unfinished = (file) => list.some((t) => (t.progress ?? 1) < 1 && isInside(file, t.content_path || path.join(t.save_path || '', t.name)));
    let looked = 0, found = 0;
    for (const i of items) {
      if (looked >= 40) break;
      if (dubGraft.englishOf(i.full) !== undefined || isDualAudio(i.full) || dubGraft.hasGraft(i.full)) continue;
      const showId = /^tv-(\d+)$/.exec(showOf.get(i.id)?.show || '')?.[1];
      const filmId = filmOf.get(i.id)?.tmdbId;
      if (!(showId ? anime.contextFor('tv', showId) : filmId && anime.contextFor('movie', filmId))) continue;
      if (unfinished(i.full) || converter.isBusy(i.full)) continue;
      looked++;
      try { if (dubGraft.noteEnglish(i.full, await converter.probeAudio(i.full))) found++; } catch { /* unreadable now: next round */ }
    }
    if (looked) {
      dubGraft.saveEnglish();
      if (found) { console.log(`[dub] ${found} of ${looked} anime file${looked > 1 ? 's' : ''} already have English audio`); invalidateLibrary(); }
    }
    if (Math.random() < 0.05) dubGraft.pruneEnglish(items.map((i) => i.full));
    // Files a dub fetch brought, remembered while qBittorrent still knows which download they came from.
    for (const t of list) {
      if (!dubGraft.isCompanion(t.hash)) continue;
      const root = t.content_path || path.join(t.save_path || '', t.name);
      for (const i of items) if (isInside(i.full, root)) dubGraft.noteCompanionFile(i.full);
    }
    const isDubCopy = (full) => isDualAudio(full) || dubGraft.isCompanionFile(full);
    if (!items.some((i) => isDubCopy(i.full))) { dubPending = new Set(); return; }
    const groups = new Map();
    for (const i of items) {
      const key = versions.versionKey({ ...i, ...showOf.get(i.id), ...filmOf.get(i.id) });
      if (key) groups.set(key, [...(groups.get(key) || []), i]);
    }
    // A season that's dubbed except a few episodes (a dual-audio pack that skipped episodes already here, from
    // another release): fetch the dub of those episodes once, the same way a new download does.
    const seasons = new Map();
    for (const i of items) {
      const id = /^tv-(\d+)$/.exec(showOf.get(i.id)?.show || '')?.[1];
      if (!id || i.season == null || i.episode == null) continue;
      const k = `${id}:${i.season}`;
      if (!seasons.has(k)) seasons.set(k, { tmdbId: Number(id), season: i.season, all: new Map(), dubbed: new Set() });
      const se = seasons.get(k);
      se.all.set(i.episode, i);
      if (hasDubAudio(i.full)) se.dubbed.add(i.episode);
    }
    for (const se of seasons.values()) {
      const missing = [...se.all.keys()].filter((ep) => !se.dubbed.has(ep)).sort((a, b) => a - b);
      if (!se.dubbed.size || !missing.length) continue;
      // Already fetched for this season: only episodes whose dub an upgrade swapped away, or copies that arrived after
      // the fetch ran, get another go (once: the new fetch moves the try's time past them).
      const tried = dubGraft.tryOf(dubKey({ type: 'tv', ...se }));
      if (tried) {
        const newer = (full) => { try { return tried.at > 0 && fs.statSync(full).mtimeMs > tried.at; } catch { return false; } };
        const lost = missing.filter((ep) => dubGraft.isLost(se.all.get(ep).full) || newer(se.all.get(ep).full));
        if (!lost.length) continue;
        missing.splice(0, missing.length, ...lost);
        // Just these episodes, not the whole season again (queueDubFetch adds to the episodes asked for before).
        dubGraft.noteTry(dubKey({ type: 'tv', ...se }), { body: { ...tried.body, episodes: lost } });
      }
      for (const ep of missing) dubGraft.clearLost(se.all.get(ep).full);
      const holder = accounts.holders(accounts.mediaKey(se.all.get(missing[0]).full))[0];
      const user = (holder && accounts.userById(holder)) || accounts.ownerUser();
      if (!user) continue;
      console.log(`[dub] tv ${se.tmdbId} season ${se.season}: fetching the dub of episode${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`);
      queueDubFetch(user, { type: 'tv', tmdbId: se.tmdbId, season: se.season, episodes: missing, range: false });
    }
    const pending = new Set();
    for (const group of groups.values()) {
      const dubs = group.filter((i) => isDubCopy(i.full));
      const others = group.filter((i) => !isDubCopy(i.full) && dubGraft.englishOf(i.full) !== true);
      // A copy a dub fetch brought while the copy that was asked for already has English audio: not needed.
      const english = group.find((i) => !isDubCopy(i.full) && !owned(i.full) && (dubGraft.englishOf(i.full) === true || dubGraft.hasGraft(i.full)));
      if (!dubs.length || (!others.length && !english)) continue;
      for (const d of dubs) {
        const spare = !others.length && dubGraft.isCompanionFile(d.full);
        if (!others.length && !spare) continue; // a dual-audio copy someone chose: a version of its own
        if (owned(d.full)) { pending.add(d.full); if (converter.isBusy(d.full)) await converter.cancel(d.full).catch(() => {}); continue; } // still downloading or seeding
        const done = spare ? english : others.find((o) => dubGraft.hasGraft(o.full));
        const target = done || others.find((o) => !dubGraft.pairFailed(o.full, d.full) && !owned(o.full));
        if (!target) continue; // nothing it could go into: it stays a version of its own
        pending.add(d.full);
        // Only here for its English track: no browser copy of it.
        if (converter.isBusy(d.full)) await converter.cancel(d.full).catch(() => {});
        if (spare && watchRooms.protects(accounts.mediaKey(d.full))) continue; // someone is watching it: next round
        if (!done) {
          if (converter.needsConversion(target.full) || converter.isBusy(target.full) || converter.isBusy(d.full)
            || watchRooms.protects(accounts.mediaKey(target.full))) continue; // next round
          const r = await dubGraft.graft(target.full, d.full, { beforeSwap: () => converter.forget(target.full) });
          if (!r.ok) continue;
        }
        // Its captions for the dub, when the English copy has none yet (dub grafted before captions were kept, 2026-12-14).
        if (done || spare) {
          const english = done || target;
          if (!dubGraft.hasCaptions(english.full)) { const c = await dubGraft.addCaptions(english.full, d.full); if (c.busy) continue; }
        }
        // Whoever had the dual-audio copy has the episode with the dub instead.
        const tKey = accounts.mediaKey(target.full);
        for (const id of accounts.holders(accounts.mediaKey(d.full))) accounts.addEntry(id, tKey, 'added');
        try {
          await deleteMediaPlan(await deletePlan(d.id), 'file', { everyone: true });
          pending.delete(d.full);
          if (spare) console.log(`[dub] ${d.file}: deleted, only fetched for an English track ${target.file} already has`);
        } catch (e) { console.warn(`[dub] couldn't delete ${d.file} yet: ${e.message}`); }
      }
    }
    dubPending = pending;
    invalidateLibrary();
  } catch (e) { console.warn(`[dub] ${e.message}`); }
  finally { dubBusy = false; }
}
setTimeout(dubRound, 90_000).unref();
setInterval(dubRound, 3 * 60 * 1000).unref();

const humanDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
function notOutMessage(title, rel) {
  const when = rel.expect ? ` It should be out around ${humanDay(rel.expect)}.` : '';
  return `${title} isn’t out to stream or buy yet, so the only copies around are cinema recordings.${when} Add it to My list and it downloads by itself once a good copy is out.`;
}
// Someone pressed Play or Download on episodes whose only download never got a byte (swarm-health.js neverCame): those
// don't count as on their way, so another release is looked for. The dead one goes once its replacement is added, and
// whoever waited for it gets that one. Single-episode downloads only; nothing while qBittorrent is cut off.
async function stuckEpisodes({ title, original, tmdbId, seasonNo, episodes }) {
  if (swarmClock.since == null) return [];
  const list = await qbit('/api/v2/torrents/info').catch(() => []);
  return list.filter((t) => neverCame(t) && !partialStreams.activeHashes().has(t.hash.toLowerCase())).flatMap((t) => {
    const id = torrentIdentity(t.name);
    const mine = id.season === seasonNo && (season.sameShow(id.title, title) || (original && season.sameShow(id.title, original))
      || Number(shows.showDownload(t.hash)?.id) === tmdbId);
    const eps = mine ? season.episodesIn(t.name, seasonNo) : [];
    return eps.length && eps.every((e) => episodes.includes(e)) ? [{ t, hash: t.hash.toLowerCase(), eps }] : [];
  });
}
async function replaceStuck(stuck, added, name, seasonNo) {
  const eps = season.episodesIn(name, seasonNo); // none: a pack, which has them all
  for (const s of [...stuck]) {
    if (s.hash === added.hash.toLowerCase() || (eps.length && !s.eps.every((e) => eps.includes(e)))) continue;
    stuck.splice(stuck.indexOf(s), 1);
    try {
      for (const id of accounts.torrentWanters(s.hash)) accounts.requestTorrent(added.hash, id, name);
      stories.gone(s.hash, 'dead');
      await removeDownloadWithFiles(s.t);
      if (savedPicks.delete(s.hash)) savePicks();
      for (const w of waitStore.wentDead(s.hash)) live.publish('waits', { audience: 'user', userId: w.userId });
      console.log(`[swarm] removed ${s.t.name}: it never got a byte; ${name} takes its place`);
    } catch (e) { console.warn(`[swarm] couldn’t replace ${s.t.name}: ${e.message}`); }
  }
}
// The Download command (smart-download.js) for one person: a film, a season or some episodes.
// Used by the Download button and by Save for later / Follow (watchlist.js) in the background.
// background: nobody is about to watch it (Save for later / Follow, the episodes after one being watched); else a
// film or single episode is a first-time watch (cold-start.js). onAdded(hash): each torrent the job adds.
// viewer (viewerOf): who it's for, from the request that asked; null for background work (no budget).
async function startSmartFor(user, body, { background = false, onAdded = null, viewer = null, besides = null, extraUhd = false, overSd = false, story = null } = {}) {
  if (!QBIT_URL) throw new HttpError(503, 'Downloads aren’t connected. Add QBIT_URL to .env and restart.');
  const type = body.type === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(body.tmdbId);
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'Which film or show?');
  if (!TMDB_TOKEN && !TMDB_KEY) throw new HttpError(503, 'Downloading by title needs TMDB. Add TMDB_TOKEN to .env and restart.');
  const details = await tmdb(`/${type}/${tmdbId}`, type === 'movie' ? { append_to_response: 'release_dates' } : {});
  const title = String((type === 'tv' ? details.name : details.title) || '').trim();
  if (!title) throw new HttpError(404, 'That title couldn’t be found.');
  // Films that aren't out to stream or buy yet only exist as cinema recordings: refuse instead of grabbing one.
  if (type === 'movie' && !filmOut(details).out) throw new HttpError(409, notOutMessage(title, filmOut(details)));
  if (details.adult && filterApplies(user)) {
    contentBlocked(user, title, { name: title, reason: 'an adult TMDB title' });
    throw new HttpError(403, BLOCKED_MESSAGE);
  }
  const date = type === 'tv' ? details.first_air_date : details.release_date;
  const year = date ? Number(date.slice(0, 4)) : null;
  const original = String((type === 'tv' ? details.original_name : details.original_title) || '').trim();
  const seasonNo = type === 'tv' ? Number(body.season) : null;
  if (type === 'tv' && (!Number.isInteger(seasonNo) || seasonNo < 1 || seasonNo > 99)) throw new HttpError(400, 'Which season?');
  const episodes = type === 'tv' && Array.isArray(body.episodes)
    ? [...new Set(body.episodes.map(Number).filter((e) => Number.isInteger(e) && e > 0 && e < 5000))].slice(0, 1500) : null;
  const range = Boolean(body.range && episodes?.length > 1); // "Episodes 150–200": batches may serve it
  const film = type === 'movie' ? details : null, show = type === 'tv' ? details : null;
  const subs = subtitles.subtitlesConfigured() && user.settings?.subLang ? [user.settings.subLang] : [];
  // Anime: every known name and how its seasons line up with TMDB's (anime.js). Without AniList it
  // still has TMDB's names; a failure only means the plain search below.
  const animeCtx = anime.isAnimeDetails(details)
    ? anime.buildContext(type, tmdbId, tmdb, { details }).catch((e) => { console.warn(`[anime] ${title}: ${e.message}`); return null; })
    : null; // a promise: the job waits for it, the Download button doesn't
  const upgrade = type === 'tv' && body.upgrade ? await upgradeSource(user, title, seasonNo, tmdbId) : null;
  // A film here below 4K, from the player's "Get a sharper copy": the quality it's here in (smart-download.js lift).
  // A thin copy (a YTS-sized 1080p, under THIN_FILM_BPS) may also be lifted by a much bigger copy at the same
  // resolution: that's what a 1080p screen can show. thinOnly: nothing unless thin. tvLift (a TV playing it, liftOnTv):
  // nothing when it's here in 4K already (or thin 4K). Only "Get a sharper copy" by hand may take a remux.
  const here = type === 'movie' && body.upgrade ? await filmQualityHere(tmdbId, user) : null;
  const thin = Boolean(here && thinFilm(here, Number(details.runtime) || 0));
  if (here && body.thinOnly && !thin) throw new HttpError(409, 'This copy already looks sharp enough.');
  if (here && body.tvLift && here.quality === '2160p' && !thin) throw new HttpError(409, 'This film is here in 4K already.');
  const lift = here?.quality || null;
  const remuxOk = Boolean(lift && !body.thinOnly && !body.tvLift);
  if (lift) background = true; // nobody waits on it: no cold start, and it yields to first watches
  // Dubbed: dual-audio releases only, anime only. The choice is remembered for the player.
  const dub = Boolean(animeCtx && !upgrade && body.dub === true);
  if (animeCtx && !upgrade && typeof body.dub === 'boolean' && !body.dubCompanion && !body.asServer) rememberDub(user, type, tmdbId, dub);
  // Running time (minutes, a film's or an episode's): Best Quality checks a pick can play while it downloads.
  const runtime = Number(type === 'tv' ? details.episode_run_time?.[0] || details.last_episode_to_air?.runtime : details.runtime) || null;
  const want = { ...downloadWant(user, body, { background, viewer }), runtime, ...(extraUhd ? { extraUhd } : {}), ...(remuxOk ? { remuxOk } : {}),
    ...(body.allowCam === true && type === 'movie' ? { allowCam: true } : {}) };
  // A dub fetch is only here for its English track: Save Space (a compact 1080p or 720p), never a giant copy.
  // (keep-ahead's dubbed episodes are watched as they are: dubCompanion without dubFetch keeps the usual quality.)
  if (body.dubFetch) {
    const cap = (type === 'movie' ? DUB_COPY_MAX.movie : DUB_COPY_MAX.episode) * 1024 ** 3;
    Object.assign(want, { profile: 'save', screen: 'hd', maxBytes: want.maxBytes > 0 ? Math.min(want.maxBytes, cap) : cap });
  }
  const documentary = (details.genres || []).some((g) => g.id === 99);
  // An owner's "Download without playing" (title ⋯, card peek): the server's download, not theirs (ebi 2026-12-16).
  // Nobody's torrent (accounts.systemTorrent + SERVER_TAG, like Live TV picks): its files land in no library,
  // Downloads says "Started by the server" and Activity "Lilin started downloading".
  // Private mode refuses the server's own downloads, so there it's the owner's own (ebi 2026-12-18: Download refused).
  const forServer = Boolean(body.asServer && user.isOwner && !upgrade && !lift && !privateMode?.allowed(user.id));
  const stuck = type === 'tv' && episodes?.length && !background && !upgrade && !forServer && !animeCtx
    ? await stuckEpisodes({ title, original, tmdbId, seasonNo, episodes }) : [];
  for (const s of stuck) smart.passOver(s.hash);
  const passed = new Set([...(besides ? [String(besides).toLowerCase()] : []), ...stuck.map((s) => s.hash)]);
  story ||= stories.begin(); // a retry after a dead release goes on with the story it had
  const id = smart.startSmartJob({
    story, type, title, year, tmdbId, season: seasonNo, episodes: upgrade || !episodes?.length ? null : episodes, range: !upgrade && range, requester: user.id, subs, anime: upgrade ? null : animeCtx, dub, background, lift,
    liftBytes: thin ? here.bytes : null,
    upgrade: upgrade && { episodes: upgrade.episodes, bytes: upgrade.bytes, names: upgrade.names, quality: upgrade.quality },
    originalTitle: original && original !== title && /^[\p{Script=Latin}\d\s\p{P}]+$/u.test(original) ? original : null,
    want,
    preferAlternative: !upgrade && !animeCtx && details.original_language === 'sv',
    retry: body.retry === true, // a dead pick's second try (deadSwarm): a second dead pick stays
    forServer,
    // Part of a pack: a whole season asked for brings the next SEASON_WINDOW episodes; Keep ahead brings the rest.
    window: type === 'tv' && !upgrade && !forServer && !episodes?.length ? SEASON_WINDOW : 0,
  }, {
    parseName, magnetFor1337x: torrents.magnetFor1337x, titleTwin: () => tvTitleTwin(title, tmdbId),
    // Someone is waiting to watch: the sites that answer quickly decide (torrents.js, quick).
    // (opts: what settles a search, how long the slower sites may take: smart-download.js)
    // Each release's seeders as the trackers count them now, not as the site listed them (live-seeders.js).
    searchTorrents: (q, t, opts = {}) => torrents.searchTorrents(q, t, { documentary, quick: !background && !upgrade, good: opts.good, wait: opts.wait, hurry: opts.hurry, sharp: opts.sharp }).then(withLiveSeeders),
    confirmSeeders,
    alternative: upgrade || extraUhd || animeCtx || forServer ? null : svtAlternative(user, { type, title, originalTitle: original, year, tmdbId }),
    addDownload: async (opts) => {
      const early = forServer && accounts.magnetHash(opts.link);
      if (early) accounts.systemTorrent(early, opts.name);
      const added = await addDownload({ ...opts, extraUhd, ...(forServer ? { user: null, tags: SERVER_TAG } : { user }), film, show });
      if (added?.hash) stories.added(story, added.hash, opts.name, { had: Boolean(added.existing && added.complete) });
      if (added?.hash && stuck.length) await replaceStuck(stuck, added, opts.name, seasonNo);
      if (added?.hash) { if (forServer) accounts.systemTorrent(added.hash, opts.name); onAdded?.(added.hash); if (!body.retry && !extraUhd) rememberPick(added.hash, user.id, body); }
      return added;
    },
    coldStart: background || forServer || !coldStarts ? null : (start) => coldStarts.register({ ...start, viewer: { screen: want.screen, budget: want.budget }, userId: user.id, runtime: type === 'tv' ? runtime || 45 : runtime, title, tmdbId }),
    wantSubtitles: (link, list, name) => { subtitles.wantSubtitles(link, list, name); setTimeout(checkSubtitleWants, 30_000); },
    filmHave: () => filmHave(tmdbId, user, want.quality, { dub, onTheWay: Boolean(lift), forServer }),
    freeBytes: (type) => freeBytesFor(type, extraUhd),
    seasonEpisodes: (t, y, n) => shows.seasonEpisodes(t, y, n, tmdb),
    haveEpisodes: async (key, n, ctx) => {
      const have = await haveEpisodes(key, n, forServer ? null : user, ctx, { dub, tmdbId, except: passed.size ? passed : null });
      if (overSd) return Object.assign(new Set(have.queued), { queued: have.queued }); // the soft copy here doesn't count
      return extraUhd ? have.uhd : have;
    },
    finishedEpisodes: (n) => new Set(accounts.database().prepare('SELECT DISTINCT episode FROM watch_log WHERE user_id = ? AND title_key = ? AND season = ? AND finished = 1 AND episode IS NOT NULL')
      .all(user.id, `tv:${tmdbId}`, n).map((r) => Number(r.episode))),
    trimPack: (link, n, owned, ctx, opts = {}) => trimSeasonPack(link, n, owned, { ctx, only: opts.only ?? null }), removePack: removeNewPack,
    reopenPack: (link, n, owned, ctx) => reopenPack(link, n, owned, { ctx, key: shows.showKey(title) }),
    torrentsHere: async () => new Set((await qbit('/api/v2/torrents/info')).map((t) => t.hash.toLowerCase())),
    inOrder: ({ hash, existing }, n) => { if (!existing) orderEpisodes(hash, shows.showKey(title), n); },
    upgrading: ({ hash }, n) => registerUpgrade(hash, { title, season: n, by: user.id, old: upgrade?.old || [] }),
    log: (msg) => console.log(msg),
  });
  // An anime: its English dub is fetched alongside and added to these episodes as an audio track (dub-graft.js).
  if (animeCtx && !dub && !upgrade && !lift && !body.dubCompanion && !body.retry) queueDubFetch(user, { type, tmdbId, season: seasonNo, episodes: episodes?.length ? episodes : null, range, ...(forServer ? { asServer: true } : {}) });
  return { id, title, type, season: seasonNo, episodes: upgrade ? null : episodes, upgrade: Boolean(upgrade || lift), forServer, story: smart.smartJob(id)?.story || story };
}
// The best copy of this film here, for someone who can watch it ({ quality: "1080p", bytes }: the biggest one of the
// best quality); 409 when it isn't here or is already 4K.
const LIFT_RANK = { '2160p': 4, '1440p': 3, '1080p': 2, '720p': 1, SD: 0 };
async function filmQualityHere(tmdbId, user) {
  const items = (await libraryVisibleItems(await scanLibrary(), user)) || [];
  const ids = items.length ? await shows.filmInfo(items.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), null) : new Map();
  const here = items.filter((i) => Number(ids.get(i.id)?.tmdbId) === Number(tmdbId) && !ids.get(i.id)?.movieAmbiguous)
    .map((i) => ({ quality: versions.qualityOf(i.file) || '1080p', bytes: Number(i.size) || 0 }))
    .sort((a, b) => LIFT_RANK[b.quality] - LIFT_RANK[a.quality] || b.bytes - a.bytes);
  if (!here.length) throw new HttpError(409, 'This film isn’t on the server yet.');
  if (here[0].quality === '2160p') throw new HttpError(409, 'This film is already here in 4K.');
  return here[0];
}
// "Get a sharper copy" on an episode (the TV's Quality menu): a 4K copy of just that one beside the copy that's here
// (1080p when it's here in 720p or less). Nothing is replaced, unlike Upgrade quality, so anyone who may download can
// ask, whoever else has the episode; the same rules as the 4K copies Keep ahead fetches (screen, line, disk, no remux).
async function sharperEpisode(user, body, viewer) {
  const tmdbId = Number(body.tmdbId), seasonNo = Number(body.season), episode = Number(body.episodes?.[0]);
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0 || !Number.isInteger(seasonNo) || !Number.isInteger(episode)) throw new HttpError(400, 'Which episode?');
  const details = await tmdb(`/tv/${tmdbId}`);
  if (anime.isAnimeDetails(details)) throw new HttpError(409, 'Anime hardly ever comes sharper than this.');
  const key = shows.showKey(details.name || '');
  const ranks = ((await libraryVisibleItems(await scanLibrary(), user)) || [])
    .filter((i) => i.season === seasonNo && i.episode != null && (i.episode === episode || season.episodesIn(i.file, seasonNo).includes(episode)) && ofShowItem(i, key, tmdbId))
    .map((i) => LIFT_RANK[versions.qualityOf(i.file) || '1080p']);
  if (!ranks.length) throw new HttpError(409, 'This episode isn’t on the server yet.');
  const best = Math.max(...ranks);
  if (best >= LIFT_RANK['2160p']) throw new HttpError(409, 'This episode is already here in 4K.');
  const uhd = best >= LIFT_RANK['1080p'];
  const quality = uhd ? '2160p' : '1080p';
  return startSmartFor(user, { type: 'tv', tmdbId, season: seasonNo, episodes: [episode], screen: 'uhd', prefer: quality, quality },
    { background: true, viewer, onAdded: addFollowUp, extraUhd: uhd, overSd: !uhd });
}
// A copy too small for its picture: a 1080p (or lower) film under 5 Mbit/s over its running time (minutes) looks
// soft on a TV (YTS: ~2.6 Mbit/s). Unknown size or running time: not thin. public/app.js thinCopy says the same.
const THIN_FILM_BPS = 5e6;
const thinFilm = ({ quality, bytes }, runtime) => LIFT_RANK[quality] <= LIFT_RANK['1080p'] && bytes > 0 && runtime > 0
  && bytes * 8 / (runtime * 60) < THIN_FILM_BPS;

// A TV playing a film that's here below 4K (or only as a thin copy): the best 4K its line carries downloads in the
// background, as another version, and the TV plays it from then on (Oliver 2026-12-15: TVs always get 4K; ebi 12-14:
// Leon's Fire TV, The Odyssey in a 2.6 Mbit/s YTS 1080p). TVs don't start downloads themselves, so this is where it
// happens. Once a week per film at most, whether a copy was found or not ("4k:" keys; bare ids are the old thin-only).
const THIN_LIFT_FILE = path.join(DATA_DIR, '.lilin-thin-lifts.json');
const thinLifts = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(THIN_LIFT_FILE, 'utf8')); } catch { return {}; } })()));
const TV_DEVICES = new Set(['Lilin TV app', 'Samsung TV', 'LG TV', 'Fire TV', 'Smart TV']);
const onTv = (req) => Boolean(req.headers[TV_HEADER]) || TV_DEVICES.has(osOf(req.headers['user-agent'] || ''));
async function liftOnTv(req, user, id) {
  const item = (libraryCache.all || libraryCache.items || []).find((i) => i.id === id);
  if (!item || item.season != null || item.episode != null || !user) return;
  const info = (await shows.filmInfo([{ ...item, mediaKey: accounts.mediaKey(item.full) }], null)).get(item.id);
  const tmdbId = Number(info?.tmdbId);
  const key = `4k:${tmdbId}`;
  if (!tmdbId || info.movieAmbiguous || Date.now() - (thinLifts.get(key) || 0) < 7 * 24 * 3600 * 1000) return;
  const viewer = await viewerOf(req, user);
  thinLifts.set(key, Date.now());
  for (const [k, at] of thinLifts) if (Date.now() - at > 30 * 24 * 3600 * 1000) thinLifts.delete(k);
  try { fs.writeFileSync(THIN_LIFT_FILE, JSON.stringify(Object.fromEntries(thinLifts))); } catch (e) { console.warn(`[thin] ${e.message}`); }
  try {
    const { title } = await startSmartFor(user, { type: 'movie', tmdbId, upgrade: true, tvLift: true, screen: 'uhd' }, { background: true, viewer });
    console.log(`[thin] ${title}: played on a TV below 4K, looking for a 4K copy (${viewer.budget ? `${Math.round(viewer.budget * 8 / 1e6 / VIEWER_HEADROOM)} Mbit/s line` : 'at home'})`);
  } catch (e) { if (e.status !== 409) console.warn(`[thin] film ${tmdbId}: ${e.message}`); }
}

// ---- Upgrade quality ----
// The season as this person has it (their library): its files, episodes, size and release name.
// Replacing deletes files, so someone else's copy can only be upgraded by the server's owner.
async function upgradeSource(user, title, seasonNo, tmdbId = null) {
  const key = shows.showKey(title);
  const items = ((await libraryVisibleItems(await scanLibrary(), user)) || [])
    .filter((i) => i.season === seasonNo && i.episode != null && ofShowItem(i, key, tmdbId));
  if (!items.length) throw new HttpError(409, 'There’s nothing of this season in your library to upgrade.');
  if (!user.isOwner && items.some((i) => accounts.heldOutside(accounts.mediaKey(i.full), user.id))) {
    throw new HttpError(403, 'Someone else also has these episodes, so only the server’s owner can upgrade them.');
  }
  if ([...upgrades.values()].some((u) => u.old.some((o) => items.some((i) => samePath(i.full, o.full))))) {
    throw new HttpError(409, 'This season is already being upgraded. The old episodes are swapped as the new ones finish.');
  }
  const old = items.map((i) => ({ id: i.id, full: i.full, episodes: season.episodesIn(i.file, seasonNo).length ? season.episodesIn(i.file, seasonNo) : [i.episode] }));
  const folder = path.basename(path.dirname(items[0].full));
  const files = items.map((i) => path.basename(i.file, path.extname(i.file)));
  const names = [...new Set(/\b(s\d{1,2}|season)\b/i.test(folder.replace(/[._]+/g, ' ')) ? [folder, ...files] : files)];
  return {
    old, names, bytes: items.reduce((n, i) => n + (i.size || 0), 0),
    episodes: [...new Set(old.flatMap((o) => o.episodes))].sort((a, b) => a - b),
    quality: versions.qualityOf(names[0]) || versions.qualityOf(items[0].file),
  };
}
// New download hash -> { title, season, by, old: [{ id, full, episodes }], at }. Saved across restarts.
const UPGRADE_FILE = path.join(DATA_DIR, '.lilin-upgrades.json');
const upgrades = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(UPGRADE_FILE, 'utf8')); } catch { return {}; } })()));
for (const u of upgrades.values()) if (!u.total) Object.assign(u, { total: u.old.length, swapped: u.swapped || [] }); // saved before 2026-11-22
const saveUpgrades = () => { try { writeStateFile(UPGRADE_FILE, JSON.stringify(Object.fromEntries(upgrades))); } catch (e) { console.warn(`[upgrade] ${e.message}`); } };
function registerUpgrade(hash, entry) {
  if (!hash || !entry.old.length) return;
  upgrades.set(hash.toLowerCase(), { ...entry, total: entry.old.length, swapped: [], at: Date.now() });
  saveUpgrades();
}
// Each old episode goes once its new one has finished: libraries and watch progress move to the new
// file first, so nobody loses their place. Busy files (being watched, converting, in a Watch Together room)
// wait for the next round. Whoever started the upgrade hears which episodes got sharper (a push per round),
// and the season page shows how far it is (the transfer's `upgrade`). Episodes the new download doesn't have keep their old file. If the new
// download is removed, the old episodes simply stay.
let upgradeBusy = false;
async function upgradeRound() {
  if (!QBIT_URL || !upgrades.size || upgradeBusy) return;
  upgradeBusy = true;
  let changed = false;
  try {
    const list = await qbit(`/api/v2/torrents/info?hashes=${[...upgrades.keys()].join('|')}`);
    const byHash = new Map(list.map((t) => [t.hash.toLowerCase(), t]));
    for (const [hash, u] of [...upgrades]) {
      const label = `${u.title} S${String(u.season).padStart(2, '0')}`;
      const t = byHash.get(hash);
      if (!t) { upgrades.delete(hash); changed = true; console.log(`[upgrade] ${label}: new download removed, old episodes kept`); continue; }
      let files;
      try { files = await torrentFileMetadata(t, { fresh: true }); } catch { continue; }
      const ready = new Map(); // episode -> finished new file
      for (const f of files) {
        if (f.priority === 0 || !isVideo(f.name) || f.progress < 1) continue;
        const full = torrentFilePath(t, f);
        if (!fileExists(full)) continue;
        // (Read like a season pack's files: "Season 2/Show - 05.mkv" isn't season 1's, extras and "._" leftovers no episode.)
        for (const ep of packFileEpisodes(f.name, u.season, null)) if (!ready.has(ep)) ready.set(ep, full);
      }
      const finished = t.progress >= 1 && !BUSY_STATES.test(t.state || '');
      const left = [];
      for (const old of u.old) {
        const target = old.episodes.every((e) => ready.has(e)) ? ready.get(old.episodes[0]) : null;
        if (!target) { if (!finished) left.push(old); continue; }
        if (samePath(target, old.full)) continue;
        if (!await replaceWithUpgrade(old, target)) left.push(old);
      }
      const swappedNow = u.old.filter((o) => !left.includes(o) && o.swapped).flatMap((o) => o.episodes);
      if (left.length !== u.old.length) changed = true;
      if (swappedNow.length) {
        u.swapped = [...new Set([...(u.swapped || []), ...swappedNow])].sort((a, b) => a - b);
        announceUpgrade(u, swappedNow, t, hash);
      }
      if (left.length) u.old = left;
      else { upgrades.delete(hash); console.log(`[upgrade] ${label}: done, every old episode replaced`); }
    }
  } catch (e) {
    console.warn(`[upgrade] ${e.message}`);
  } finally {
    if (changed) saveUpgrades();
    upgradeBusy = false;
  }
}
// Someone mid-episode keeps the copy they're on: it's swapped after they stop (2026-11-22, Rings of Power S02E03).
const UPGRADE_PLAY_QUIET = 3 * 60 * 1000;
async function replaceWithUpgrade(old, target) {
  if (!fileExists(old.full)) return true;
  const oldKey = accounts.mediaKey(old.full), newKey = accounts.mediaKey(target);
  if (converter.isBusy(old.full) || watchRooms.protects(oldKey)) return false;
  if (load.watchingFile(old.full) || accounts.playedWithin(oldKey, UPGRADE_PLAY_QUIET)) return false;
  // The old copy's English track (grafted or its own) goes with it: the new one gets the dub fetched again.
  const dubLost = hasDubAudio(old.full) && !hasDubAudio(target);
  accounts.moveMedia(oldKey, newKey);
  try {
    await deleteMedia(old.id, 'file', { everyone: true });
    if (dubLost) dubGraft.noteLost(target);
    if (oldKey) accounts.markGone(oldKey);
    console.log(`[upgrade] replaced ${path.basename(old.full)} with ${path.basename(target)}`);
    old.swapped = true;
    prepSeasonOf(target);
    return true;
  } catch (e) {
    console.warn(`[upgrade] ${path.basename(old.full)} kept for now: ${e.message}`);
    return false;
  }
}
const upgradeQuality = (name) => ((q) => (q === '2160p' ? '4K' : q))(versions.qualityOf(String(name || ''))) || null;
function announceUpgrade(u, episodes, t, hash) {
  const show = pushTitle(u.title);
  const code = (e) => `S${String(u.season).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
  const quality = upgradeQuality(t.name);
  notify([u.by], 'download', {
    title: episodes.length === 1 ? `${show} ${code(episodes[0])} is sharper now` : `${episodes.length} episodes of ${show} are sharper now`,
    body: quality ? `Now in ${quality}. Your place is kept.` : 'Your place is kept.',
    url: titleLink('tv', shows.showDownload(hash)?.id || shows.knownShow(u.title, null)?.id), tag: `upgrade-${hash}`,
  });
}
setInterval(() => upgradeRound(), 30_000).unref();

// ---- Save for later and Follow (watchlist.js) ----
const tmdbOn = () => Boolean(TMDB_TOKEN || TMDB_KEY);
// ---- profiles (profiles.js): title cards for favourites, activity, reviews and likes ----
async function profileCard(key) {
  if (!social.validTitleKey(key) || !tmdbOn()) return null;
  const [kind, id] = key.split(':');
  try { return mapTitle(await cachedTmdb(`/${kind}/${id}`, {}, 24 * 3600 * 1000), kind); } catch { return null; }
}
// The poster of the season someone is on (feed.js seasonOf), when the entry has one. Same cached TMDB answer as its card.
async function seasonPoster(x) {
  if (feed.seasonOf(x) == null || !String(x.key).startsWith('tv:') || !social.validTitleKey(x.key) || !tmdbOn()) return null;
  try {
    const file = feed.seasonPosterPath(x, await cachedTmdb(`/tv/${x.key.slice(3)}`, {}, 24 * 3600 * 1000));
    return file ? `${TMDB_IMG}w342${file}` : null;
  } catch { return null; }
}
// Adds card (or null when TMDB doesn't answer: the app shows the saved title) to each { key }, and seasonPoster.
async function withCards(list) {
  const [cards, posters] = await Promise.all([Promise.all(list.map((x) => profileCard(x.key))), Promise.all(list.map(seasonPoster))]);
  return list.map((x, i) => ({ ...x, card: cards[i], ...(posters[i] ? { seasonPoster: posters[i] } : {}) }));
}
async function feedCards(list) {
  const comicIds = [...new Set(list.filter((x) => x.kind === 'comic').map((x) => x.mangaId))];
  const names = comicIds.length && manga.enabled() ? await manga.titlesOf(comicIds).catch(() => new Map()) : new Map();
  return withCards(list.map((x) => x.kind === 'comic' ? { ...x, title: names.get(x.mangaId) || null } : x));
}
function feedRoomKey(media) {
  const tv = media.season != null;
  const title = tv ? shows.knownShow(media.title, media.year) : shows.knownFilm(media.mediaKey, media.title, media.year);
  return title?.id ? `${tv ? 'tv' : 'movie'}:${title.id}` : null;
}
// The TV app's Watch together row: each room with its title's pictures ({ poster, backdrop }, null when TMDB doesn't know).
const roomPictures = (rooms) => Promise.all(rooms.map(async (r) => {
  const key = feedRoomKey(watchRooms.room(r.token).media);
  const card = key ? await profileCard(key) : null;
  return { ...r, card: card && { poster: card.poster, backdrop: card.backdrop } };
}));
// Letterboxd export imports run in the background (hundreds of films to look up on TMDB): userId → progress.
const letterboxdImports = new Map();
async function letterboxdFilm({ title, year }) {
  if (!title) return null;
  const search = async (params) => (await cachedTmdb('/search/movie', { query: title, include_adult: 'false', ...params }, 7 * 24 * 3600 * 1000)).results || [];
  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  let list = year ? await search({ year }) : [];
  // TMDB's year search matches any release of the film (a festival run), so its hits keep their year even when
  // the main release date is later: Letterboxd's Terrifier is 2016, TMDB's is 2018.
  const yearMatched = list.length > 0;
  if (!list.length) list = await search({});
  const yearOf = (r) => Number(String(r.release_date || '').slice(0, 4)) || null;
  // Several films can share a name and year (a feature and a short): take the one most people have seen.
  const seen = (r) => (r.vote_count || 0) * 1000 + (r.popularity || 0);
  const exact = list.filter((r) => norm(r.title) === norm(title) && (!year || yearMatched || yearOf(r) === year)).sort((a, b) => seen(b) - seen(a));
  const pick = exact[0]
    || list.find((r) => !year || Math.abs((yearOf(r) || 0) - year) <= 1) || null;
  return pick ? `movie:${pick.id}` : null;
}
function startLetterboxdImport(user, buf) {
  const job = { state: 'running', done: 0, total: 0, started: Date.now(), result: null, error: null };
  letterboxdImports.set(user.id, job);
  (async () => {
    try {
      const out = await letterboxd.importExport(user.id, buf, { findFilm: letterboxdFilm, progress: (done, total) => { job.done = done; job.total = total; } });
      // The export knows the username: link it so new diary entries keep coming from the feed.
      if (out.username && !letterboxd.linkOf(user.id)) {
        letterboxd.setLink(user.id, out.username);
        try { await letterboxd.sync(user.id); } catch { /* kept as the link's error */ }
      }
      if (out.favorites.length) await profiles.save(user, { favorites: out.favorites }, { resolve: profileCard });
      job.result = { films: out.films, missed: out.missed, favorites: out.favorites.length };
      job.state = 'done';
    } catch (e) { job.error = e.status ? e.message : 'The import failed. Try again.'; job.state = 'failed'; console.log(`[letterboxd] import for ${user.id}: ${e.message || e}`); }
    live.publish('profile', { audience: 'user', userId: user.id });
  })();
}

// ---- finish cards (wrap.js): what it asks TMDB, all from the caches the title pages already fill ----
const wrapDeps = {
  show: (id) => cachedTmdb(`/tv/${id}`, {}, 24 * 3600 * 1000), // the same answer profile cards use
  page: async (id) => {
    const d = await titlePageData('tv', id);
    const page = titlePage('tv', d);
    return { card: mapTitle(d, 'tv'), logo: page.logo, backdrop: page.backdrop, similar: page.similar };
  },
  grid: (id) => episodeRatings(String(id), { // the show page's Ratings grid, same cached requests
    show: (tv) => cachedTmdb(`/tv/${tv}`, {}, 6 * 3600 * 1000),
    season: (tv, n) => cachedTmdb(`/tv/${tv}/season/${n}`, { append_to_response: 'credits' }, 6 * 3600 * 1000),
    imdb: async (tv) => (imdbRatings.ready() ? imdbRatings.episodesOf((await cachedTmdb(`/tv/${tv}/external_ids`, {}, 7 * 24 * 3600 * 1000))?.imdb_id) : null),
  }),
  still: async (id, season, episode) => {
    const d = await cachedTmdb(`/tv/${id}/season/${season}`, { append_to_response: 'credits' }, 6 * 3600 * 1000);
    const file = (d.episodes || []).find((e) => e.episode_number === episode)?.still_path;
    return file ? `${TMDB_IMG}w780${file}` : null;
  },
};
// Once per database, a minute after start: stamps for the shows people finished before finish cards existed.
// Straight to TMDB (not through the small cache the pages share), one show at a time.
setTimeout(() => {
  if (tmdbOn()) wraps.backfill({ show: (id) => tmdb(`/tv/${id}`) }, { log: (line) => console.log(line) }).catch((e) => console.warn(`[wrap] ${e.message}`));
}, 60_000).unref();

async function profileView(viewer, target) {
  const v = profiles.view(viewer, target);
  if (v.locked) return v;
  const [recent, reviewList, liked, match, hidden, finished] = await Promise.all([withCards(v.recent), withCards(v.reviews.reviews), withCards(v.liked),
    tasteMatch.forProfile(viewer, target, v, { withCards }), withCards(v.hidden || []), // taste: Taste match on a friend's profile, else null
    wraps.forProfile(viewer, target, v, { withCards })]); // finish: the Finished shelf, else null
  const look = v.look;
  // The banner: a picked title's picture, else (auto) a favourite's or the last thing they watched.
  const auto = v.favorites.find((f) => f.backdrop)?.backdrop || recent.find((r) => r.card?.backdrop)?.card.backdrop || liked.find((r) => r.card?.backdrop)?.card.backdrop || null;
  const banner = look.banner === 'title' ? look.bannerImage : look.banner === 'upload' ? profileBanner.bannerUrl(target.id, look.upload)
    : look.banner === 'auto' && auto ? auto.replace(/\/t\/p\/w\d+\//, '/t/p/w1280/') : null;
  const [pinned] = v.pinned ? await withCards([v.pinned]) : [null];
  // quotes: book highlights with a note shared with friends (reading.js): friends and the person themself see them
  const quotes = books.enabled() && (v.me || v.sections.some((s) => s.id === 'quotes' && s.on)) ? reading.sharedQuotes(viewer, target.id, (kind, id) => (kind === 'book' ? books.titleOf(id) : null)) : [];
  return { ...v, banner, recent, reviews: { ...v.reviews, reviews: reviewList }, liked: liked.filter((l) => l.card), match, finished, hidden, hiddenKeys: (v.hidden || []).map((x) => x.key), pinned, quotes,
    // the editor shows your uploaded banner even while the banner is set to something else
    uploadUrl: v.me ? profileBanner.bannerUrl(target.id, look.upload) : undefined,
    // Comments (profile-comments.js): the first page while the section is on; an owner peeking can read, not post
    comments: !accounts.isRestricted(viewer) && (v.me || v.sections.some((s) => s.id === 'comments' && s.on)) ? { ...profileComments.list(viewer, target.id), canPost: v.me || !v.ownerPeek } : null };
}

const mayAutoDownload = (u) => Boolean(u && u.canDownload && QBIT_URL && tmdbOn() && torrents.torrentsEnabled());
function watchMeta(type, d) {
  const date = type === 'tv' ? d.first_air_date : d.release_date;
  return {
    title: String((type === 'tv' ? d.name : d.title) || '').trim() || 'Untitled', year: date ? Number(date.slice(0, 4)) : null,
    poster: d.poster_path ? `https://image.tmdb.org/t/p/w342${d.poster_path}` : null,
    backdrop: d.backdrop_path ? `https://image.tmdb.org/t/p/w780${d.backdrop_path}` : null,
    overview: d.overview || null, rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
  };
}
// Keep ahead: watching an episode queues the next KEEP_AHEAD ones (into the next season too) in the background,
// so a show started with Play now doesn't stop after each episode (from two minutes in: sampling one doesn't count). Episodes already here, on the server or
// downloading are left alone by the season job (haveEpisodes); an anime goes by this person's dub choice. What isn't
// found, or isn't out yet, is asked for again later: src/keep-ahead.js.
const KEEP_AHEAD = Math.max(0, Math.min(5, Number(process.env.KEEP_AHEAD_EPISODES ?? 2) || 0));
// Part of a pack (smart-download.js window): a whole season asked for brings this many episodes (the one they're up
// to and the next ones); 0 = the whole season, as before.
const SEASON_WINDOW = Math.max(0, Math.min(20, Number(process.env.SEASON_WINDOW_EPISODES ?? 0) || 0));
const AHEAD_FILE = path.join(DATA_DIR, '.lilin-keep-ahead.json');
const aheadId = (rec) => Number(rec.key.slice(3));
const aheadShow = (rec) => cachedTmdb(`/tv/${aheadId(rec)}`, {}, 6 * 3600 * 1000);
const aheadUser = (rec) => { const u = accounts.userById(rec.userId); if (!mayAutoDownload(u)) throw new Error('may not download'); return u; };
const aheadCtx = (rec) => anime.contextFor('tv', aheadId(rec));
const aheadSeeded = fs.existsSync(AHEAD_FILE);
const ahead = new KeepAhead({
  count: KEEP_AHEAD,
  load: () => { try { return JSON.parse(fs.readFileSync(AHEAD_FILE, 'utf8')); } catch { return {}; } },
  // (A process on its way out after an update leaves the file to the new one.)
  save: (all) => { if (lifecycle.isDraining()) return; try { writeStateFile(AHEAD_FILE, JSON.stringify(all)); } catch (e) { console.warn(`[keep-ahead] ${e.message}`); } },
  log: (line) => console.log(`[keep-ahead] ${line}`),
  next: async (rec) => {
    const details = await aheadShow(rec);
    const counts = Object.fromEntries((details.seasons || []).map((x) => [x.season_number, x.episode_count]));
    return { name: details.name, episodes: season.episodesAfter({ season: rec.season, episode: rec.episode, episodeEnd: rec.end, n: KEEP_AHEAD, counts, ctx: aheadCtx(rec) }) };
  },
  packs: async (rec, next) => rec.screen === 'uhd' ? null : packsAhead(aheadUser(rec), await aheadShow(rec), aheadId(rec), aheadCtx(rec), rec.season, Math.max(rec.episode, rec.end || 0), [...new Set(next.episodes.map((x) => x.season))]),
  dub: async (rec) => wantsDub(aheadUser(rec), (await aheadShow(rec)).name),
  aired: async (rec, n) => {
    const today = new Date().toISOString().slice(0, 10);
    const d = await cachedTmdb(`/tv/${aheadId(rec)}/season/${n}`, { append_to_response: 'credits' }, 6 * 3600 * 1000).catch((e) => { if (e.resourceMissing) return { episodes: [] }; throw e; });
    return new Set((d.episodes || []).filter((e) => e.air_date && e.air_date <= today).map((e) => e.episode_number));
  },
  have: async (rec, n, { dub }) => haveEpisodes(shows.showKey((await aheadShow(rec)).name || ''), n, aheadUser(rec), aheadCtx(rec), { dub, tmdbId: aheadId(rec) }),
  improve: async (rec, n, episodes) => {
    if (aheadCtx(rec) || lifecycle.isDraining()) return;
    const free = await freeBytesFor('tv', true);
    if (!Number.isFinite(free) || free < TIGHT_DISK) return;
    const { id } = await startSmartFor(aheadUser(rec), { type: 'tv', tmdbId: aheadId(rec), season: n, episodes,
      screen: 'uhd', prefer: '2160p', quality: '2160p' }, { background: true, viewer: rec, extraUhd: true, onAdded: addFollowUp });
    const job = await smartJobEnd(id);
    console.log(`[keep-ahead] 4K ${rec.key} S${n} E${episodes.join(',')} for ${rec.userId}: ${job?.outcome || job?.state}`);
  },
  fetch: async (rec, n, episodes, { dub }) => {
    const user = aheadUser(rec);
    const prefer = rec.screen ? (rec.screen === 'uhd' ? '2160p' : null) : await seasonQuality(user, (await aheadShow(rec)).name, aheadId(rec), rec.season, rec.episode).catch(() => null);
    const companion = dub ? { dub: true, dubCompanion: true } : (await ahead.deps.dub(rec)) ? { dubCompanion: true } : {};
    const { id } = await startSmartFor(user, { type: 'tv', tmdbId: aheadId(rec), season: n, episodes, screen: rec.screen, ...(prefer ? { prefer } : {}), ...companion }, { background: true, viewer: rec, onAdded: addFollowUp });
    return smartJobEnd(id);
  },
  // Taken off Continue watching since, or not allowed to download any more: left alone.
  hiddenAt: (rec) => (mayAutoDownload(accounts.userById(rec.userId)) ? accounts.continueHiddenOf(rec.userId)?.[rec.key] ?? -1 : Infinity),
});
if (KEEP_AHEAD) {
  setTimeout(() => {
    if (aheadSeeded) return;
    // The first start with this list: who is in the middle of what, for the episodes still to air.
    ahead.seed(accounts.database().prepare(`SELECT user_id AS userId, title_key AS key, season, episode, MAX(last_at) AS at FROM watch_log
      WHERE title_key LIKE 'tv:%' AND season > 0 AND episode > 0 AND shuffled = 0 AND seconds >= 120 AND last_at >= ? GROUP BY user_id, title_key`).all(Date.now() - WATCHING_DAYS * 24 * 3600 * 1000));
  }, 60_000).unref();
  let sweeping = false;
  const sweepAhead = () => {
    if (sweeping || !QBIT_URL) return;
    sweeping = true;
    ahead.sweep().catch((e) => console.warn(`[keep-ahead] ${e.message}`)).finally(() => { sweeping = false; });
  };
  // Pick up overdue work after a reload without waiting a full interval.
  if (aheadSeeded) setTimeout(sweepAhead, 15_000).unref();
  setInterval(sweepAhead, 5 * 60_000).unref();
}
async function keepAhead(user, about, req, screen, mbps) {
  if (!KEEP_AHEAD || !mayAutoDownload(user)) return;
  const seasonNo = Number(about?.season), episode = Number(about?.episode);
  if (!/^tv:\d+$/.test(String(about?.titleKey || '')) || !Number.isInteger(seasonNo) || seasonNo < 1 || !Number.isInteger(episode) || episode < 1) return;
  const display = onTv(req) ? 'uhd' : SCREENS.includes(screen) ? screen : null;
  const old = ahead.recs.get(`${user.id}:${about.titleKey}`);
  // Avoid repeating the home-network lookup on each progress heartbeat.
  let budget;
  if (display && (old?.screen !== display || old?.season !== seasonNo || old?.episode !== episode)) {
    budget = (await viewerOf(req, user, { mbps })).budget;
  }
  await ahead.note({ userId: user.id, key: about.titleKey, season: seasonNo, episode, episodeEnd: about.episodeEnd, screen: display, budget });
}
// Packs of this show already on the server (Lilin's downloads of it): the next FOLLOW_EPISODES episodes in them are
// switched on, no search, one release throughout. A binge from a pack keeps 24 episodes ahead instead of running down
// to keep-ahead's two once the first watch's follow-up (followPack) is used up. later: next seasons keep-ahead reached
// into (from their episode 1). Two packs holding the same episodes: only the first one gets them.
async function packsAhead(user, details, tmdbId, ctx, seasonNo, last, later = []) {
  const mine = (await qbit('/api/v2/torrents/info')).filter((t) => Number(shows.showDownload(t.hash)?.id) === tmdbId);
  if (!mine.length) return;
  const key = shows.showKey(details.name || '');
  const windows = [[seasonNo, last], ...later.filter((n) => n !== seasonNo).map((n) => [n, 0])];
  for (const [n, from] of windows) {
    const have = await haveEpisodes(key, n, user, ctx, { tmdbId });
    const skip = { has: (e) => have.has(e) || e <= from || e > from + FOLLOW_EPISODES };
    for (const t of mine) {
      const r = await reopenPack(`magnet:?xt=urn:btih:${t.hash}`, n, skip, { timeout: 5000, ctx, key }).catch(() => null);
      r?.covered?.forEach((e) => have.add(e));
      if (r?.reopened) console.log(`[keep-ahead] ${details.name} S${String(n).padStart(2, '0')}: ${r.reopened} more episode(s) of ${t.name} switched on`);
    }
  }
}
// The season's picture: 4K when the episode being watched (else the season's latest one here) is 2160p, so keep-ahead
// carries on in 4K (a healthy 4K release first, else the usual 1080p) instead of dropping a 4K season to 1080p.
async function seasonQuality(user, title, tmdbId, seasonNo, episode) {
  const key = shows.showKey(title || '');
  const items = ((await libraryVisibleItems(await scanLibrary(), user)) || [])
    .filter((i) => i.season === seasonNo && i.episode != null && ofShowItem(i, key, tmdbId));
  const item = items.find((i) => i.episode === episode) || items.toSorted((a, b) => b.episode - a.episode)[0];
  return versions.qualityOf(item?.file) === '2160p' ? '2160p' : null;
}
// Restore Continue watching (restore-continue.js): download what everyone's row held, one job per film or show
// season, credited to the person (the owner when they can't download). POST /api/house/restore-continue (?dry=1).
let restoring = null;
async function restoreContinuePlan() {
  const ownerRow = accounts.listUsers().find((u) => u.isOwner);
  const owner = ownerRow ? accounts.userById(ownerRow.id) : null;
  const groups = new Map(); // "movie:557" | "tv:1408:5" -> { user, body, title, who, dub }
  const cards = new Map(); // userId -> cards counted (the app shows 12; a caught-up show is no card)
  for (const w of restoreContinue.continueWanted({ limit: Infinity })) {
    if ((cards.get(w.userId) || 0) >= restoreContinue.PER_PERSON) continue;
    const person = accounts.userById(w.userId);
    const user = mayAutoDownload(person) ? person : owner;
    if (!user) continue;
    const who = person?.name || `#${w.userId}`;
    const [type, idText] = w.key.split(':');
    const tmdbId = Number(idText);
    if (type === 'movie') {
      if (!groups.has(w.key)) groups.set(w.key, { user, body: { type: 'movie', tmdbId }, title: w.title, who: new Set(), dub: false });
      groups.get(w.key).who.add(who);
      cards.set(w.userId, (cards.get(w.userId) || 0) + 1);
      continue;
    }
    if (!Number.isInteger(w.season) || w.season < 1 || !Number.isInteger(w.episode) || w.episode < 1) continue;
    const details = await cachedTmdb(`/tv/${tmdbId}`, {}, 6 * 3600 * 1000).catch(() => null);
    if (!details?.name) continue;
    const counts = Object.fromEntries((details.seasons || []).map((x) => [x.season_number, x.episode_count]));
    const after = season.episodesAfter({ season: w.season, episode: w.episode, n: w.kind === 'resume' ? 2 : 3, counts, ctx: anime.contextFor('tv', tmdbId) });
    if (w.kind === 'next' && !after.length) continue; // caught up: no Up next card
    cards.set(w.userId, (cards.get(w.userId) || 0) + 1);
    for (const e of [...(w.kind === 'resume' ? [{ season: w.season, episode: w.episode }] : []), ...after]) {
      const k = `${w.key}:${e.season}`;
      if (!groups.has(k)) groups.set(k, { user, body: { type: 'tv', tmdbId, season: e.season, episodes: [] }, title: details.name, who: new Set(), dub: wantsDub(person || user, details.name) });
      const g = groups.get(k);
      if (!g.body.episodes.includes(e.episode)) g.body.episodes.push(e.episode);
      g.who.add(who);
    }
  }
  for (const g of groups.values()) g.body.episodes?.sort((a, b) => a - b);
  return [...groups.values()];
}
// Explicit jobs (POST body { jobs: [{ userId, type, tmdbId, title, season, episodes }] }): for what the row rules
// miss (more than 12 titles, plays the watch log never matched, finished titles someone wants back).
function restoreContinueJobs(list) {
  const ownerRow = accounts.listUsers().find((u) => u.isOwner);
  return list.slice(0, 200).map((j) => {
    const person = accounts.userById(Number(j.userId)) || (ownerRow && accounts.userById(ownerRow.id));
    const tmdbId = Number(j.tmdbId);
    if (!person || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
    const tv = j.type === 'tv';
    const episodes = tv && Array.isArray(j.episodes) && j.episodes.length ? j.episodes.map(Number) : undefined;
    const title = String(j.title || `${tv ? 'tv' : 'movie'}:${tmdbId}`).slice(0, 200);
    return { user: person, body: { type: tv ? 'tv' : 'movie', tmdbId, ...(tv ? { season: Number(j.season), ...(episodes ? { episodes } : {}) } : {}) }, title, who: new Set([person.name || String(person.id)]), dub: tv && wantsDub(person, title) };
  }).filter(Boolean);
}
async function restoreContinueRun(plan) {
  for (const g of plan) {
    const what = g.body.type === 'tv' ? `${g.title} S${String(g.body.season).padStart(2, '0')} ${g.body.episodes ? `E${g.body.episodes.join(',')}` : 'whole season'}` : g.title;
    await startSmartFor(g.user, { ...g.body, ...(g.dub ? { dub: true, dubCompanion: true } : {}) }, { background: true })
      .then(() => console.log(`[restore-continue] ${what} for ${g.user.name || g.user.id} (row of ${[...g.who].join(', ')})`))
      .catch((err) => console.warn(`[restore-continue] ${what}: ${err.message}`));
    await new Promise((r) => setTimeout(r, 1500));
  }
  console.log(`[restore-continue] done: ${plan.length} downloads asked for`);
}
// My list downloads are tagged LIST_TAG so they yield to first-time watches (cold-start.js priority), even after a restart.
const LIST_TAG = 'lilin-list';
const hasTag = (t, tag) => String(t.tags || '').split(',').some((x) => x.trim() === tag);
async function finishedSmartJob(user, body) {
  const onAdded = (hash) => qbitRequest('/api/v2/torrents/addTags', { method: 'POST', body: new URLSearchParams({ hashes: hash, tags: LIST_TAG }) })
    .catch((e) => console.warn(`[watchlist] couldn’t tag ${hash}: ${e.message}`));
  const { id } = await startSmartFor(user, body, { background: true, onAdded });
  return smartJobEnd(id);
}
async function smartJobEnd(id) {
  for (const end = Date.now() + 20 * 60 * 1000; Date.now() < end;) {
    const job = smart.smartJob(id);
    if (!job || job.state !== 'running') return job;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return smart.smartJob(id);
}
let watchlistBusy = false, watchlistAgain = false;
async function checkWatchlist() {
  if (!tmdbOn()) return;
  if (watchlistBusy) { watchlistAgain = true; return; }
  watchlistBusy = true;
  try {
    do {
      watchlistAgain = false;
      await watchlistRound(watchlist, {
        user: (id) => accounts.userById(id), canAuto: mayAutoDownload,
        film: (id) => cachedTmdb(`/movie/${id}`, { append_to_response: 'release_dates' }, 6 * 3600 * 1000),
        show: (id) => cachedTmdb(`/tv/${id}`, {}, 3600 * 1000),
        season: (id, n) => cachedTmdb(`/tv/${id}/season/${n}`, {}, 3600 * 1000),
        download: finishedSmartJob,
        finished: (userId, tmdbId) => social.lastFinished(userId)[`tv:${tmdbId}`] || null,
        notify: (userId, msg) => notify([userId], 'mylist', { url: '/', ...msg, tag: `mylist-${msg.title}`.slice(0, 64) }),
        changed: (userId) => live.publish('watchlist', { audience: 'user', userId }),
        log: (msg) => console.log(msg),
      });
    } while (watchlistAgain);
  } catch (e) { console.log(`[watchlist] ${e.message || e}`); } finally { watchlistBusy = false; }
}
setInterval(checkWatchlist, 10 * 60 * 1000).unref();
setTimeout(checkWatchlist, 60 * 1000).unref();

// ---- Get it when it's out (waits.js) ----
// When a waited-for title is out: a film by its digital or disc date (watchlist.js filmOut), an episode by its air
// date, a whole season by its first episode's. TMDB only, cached: no torrent search happens before this says out.
async function waitRelease(w) {
  const today = new Date().toISOString().slice(0, 10);
  if (w.type === 'movie') {
    const rel = filmOut(dropStaleReleaseDates(await cachedTmdb(`/movie/${w.tmdbId}`, { append_to_response: 'release_dates' }, 6 * 3600 * 1000)), today);
    return { out: rel.out, date: rel.expect || rel.date || null };
  }
  const season = await cachedTmdb(`/tv/${w.tmdbId}/season/${w.season}`, {}, 3 * 3600 * 1000);
  const eps = (season?.episodes || []).filter((e) => (w.episode != null ? e.episode_number === w.episode : true));
  const date = eps.map((e) => e.air_date).filter(Boolean).sort()[0] || null;
  return { out: Boolean(date && date <= today), date };
}
// The meta a wait shows (title, poster) and, when it isn't out yet, its date.
async function waitTitle(type, tmdbId) {
  const d = await cachedTmdb(`/${type}/${tmdbId}`, {}, 3600 * 1000);
  return watchMeta(type, d);
}
// Is any of these downloads still in qBittorrent? (A wait "coming" by one that left without landing waits again.)
async function torrentsPresent(hashes) {
  const list = await qbit(`/api/v2/torrents/info?hashes=${hashes.join('|')}`);
  return list.length > 0;
}
let waitsBusy = false;
async function checkWaits() {
  if (waitsBusy || !tmdbOn() || !QBIT_URL) return;
  waitsBusy = true;
  try {
    await runWaits(waitStore, {
      user: (id) => accounts.userById(id), canDownload: mayAutoDownload,
      release: waitRelease, download: finishedSmartJob, present: torrentsPresent,
      notify: (w, msg) => notify([w.userId], 'mylist', { ...msg, tag: `wait-${w.id}` }),
      changed: (userId) => { live.publish('waits', { audience: 'user', userId }); live.publish('waits', { audience: 'admin' }); },
      log: (msg) => console.log(msg),
    });
  } catch (e) { console.log(`[waits] ${e.message || e}`); } finally { waitsBusy = false; }
}
setInterval(checkWaits, 5 * 60 * 1000).unref();
setTimeout(checkWaits, 90 * 1000).unref();
// Every Download that ends teaches the waits something (smart-download.js job.verdict): what it found is said up front
// on the title page for the next few hours, and a dead pick's retry that found nothing healthy becomes a wait for the
// person it was for (they asked for it; it isn't quietly dropped), with a notification that says so.
smart.onJobDone((job) => { if (job?.story) stories.ended(job.story, job); });
smart.onJobDone((job, spec) => {
  if (!job || !spec?.tmdbId || spec.upgrade || spec.lift || spec.forServer) return;
  const one = spec.type === 'tv' && Array.isArray(spec.episodes) && spec.episodes.length === 1 ? spec.episodes[0] : null;
  if (spec.type === 'tv' && spec.episodes?.length > 1) return; // a few episodes at once: no one thing to wait for
  const target = { type: spec.type === 'tv' ? 'tv' : 'movie', tmdbId: spec.tmdbId, season: spec.season ?? null, episode: one };
  if (['started', 'queued', 'have'].includes(job.outcome)) { waitStore.clearVerdict(target); return; }
  if (job.outcome !== 'none' || !job.verdict) return;
  waitStore.noteVerdict(target, job.verdict);
  waitStore.save();
  const user = spec.retry && spec.requester != null ? accounts.userById(spec.requester) : null;
  if (!user || !mayAutoDownload(user) || job.verdict.reason === 'not-out' || waitStore.find(user.id, target)) return;
  waitTitle(target.type, target.tmdbId).then((meta) => {
    const w = waitStore.add(user.id, target, meta, { reason: 'stalled', auto: true, checked: true, note: job.message });
    const what = target.type === 'tv' ? `${meta.title} S${String(target.season).padStart(2, '0')}${one != null ? `E${String(one).padStart(2, '0')}` : ''}` : meta.title;
    console.log(`[waits] ${what}: its download died and nothing healthier is around; waiting for it for ${user.name || user.id}`);
    notify([user.id], 'mylist', { title: `Nobody’s sharing ${what} right now`, body: 'Lilin is waiting for it and will tell you the moment it’s here.', url: '/#you/waiting', tag: `wait-${w.id}` });
    live.publish('waits', { audience: 'user', userId: user.id });
  }).catch((e) => console.warn(`[waits] ${e.message || e}`));
});

// ---- smart downloads (smart-download.js): what the job needs from the server ----
// Space left for new downloads on the disk a film or show goes to: free space, minus what queued
// downloads still have to write there, minus a reserve so the disk never fills up completely.
const DISK_RESERVE = 5 * 1024 ** 3;
const reservations = new Map(); // magnet hash -> selected bytes until metadata and pack priorities settle
let pressureTail = Promise.resolve();
function withDiskLock(fn) {
  const task = pressureTail.then(fn);
  pressureTail = task.catch(() => {});
  return task;
}

async function pendingBytes(dir) {
  let pending = 0;
  const now = Date.now();
  const unseen = new Map(reservations);
  for (const [hash, r] of reservations) {
    if (now >= r.until) { reservations.delete(hash); unseen.delete(hash); }
  }
  if (QBIT_URL) {
    for (const t of await qbit('/api/v2/torrents/info')) {
      const hash = t.hash?.toLowerCase();
      const r = reservations.get(hash);
      unseen.delete(hash);
      if (!sameDrive(dir, t.save_path || dir)) continue;
      // Before trimPack finishes, amount_left may briefly describe the whole
      // season. Once bytes land, count only the part still to be written.
      const left = Math.max(0, Number(t.amount_left) || 0);
      if (r && t.progress >= 1) reservations.delete(hash);
      else if (r) pending += left ? Math.min(left, r.bytes) : r.bytes;
      else if (!/^(stopped|paused|error|missingFiles)/i.test(t.state || '')) pending += left;
    }
  }
  for (const r of unseen.values()) if (sameDrive(dir, r.dir)) pending += r.bytes;
  return pending;
}

const pressureHistory = pressureReturns();
async function reportStorage(dir) {
  if (!mediaFreeTarget() || !libraryCache.scannedAt) return;
  // Reuse a completed scan. A read-only sample must never invoke mediaBudget
  // (which can evict), trigger a new scan or take the admission lock.
  const pending = await pendingBytes(dir).catch(() => null);
  const files = libraryCache.all.map(i => ({ key: accounts.mediaKey(i.full), size: i.size }));
  const counts = storageReport(accounts.database(), files);
  console.log('[storage-sample] ' + JSON.stringify({ pending, scanAgeMs: Date.now() - libraryCache.scannedAt, ...counts }));
}

async function mediaBudget(dir, need = 0, noEviction = false) {
  const target = mediaFreeTarget();
  const st = await fs.promises.statfs(dir);
  const capacity = Number(st.blocks) * Number(st.bsize);
  const available = Number(st.bavail) * Number(st.bsize);
  let pending;
  try { pending = await pendingBytes(dir); }
  catch {
    // A missing queue cannot justify eviction or a new reservation.
    return need || noEviction ? 0 : available - DISK_RESERVE;
  }
  const budget = available - pending - DISK_RESERVE;
  // Optional 4K versions can only spend genuinely free space, never displace another video.
  if (noEviction) return available - pending - Math.max(target, DISK_RESERVE);
  if (!target || available - pending - need >= target) return budget;
  if (target + pending + need >= capacity) return 0; // impossible request or bad configuration
  let byKey;
  const left = await pressure.makeRoom({
    target: target + pending + need,
    free: () => diskFreeBytes(dir),
    list: async () => {
      const items = await scanLibrary();
      byKey = new Map(items.map(i => [accounts.mediaKey(i.full), i]));
      return pressure.candidates(accounts).filter(key => byKey.has(key));
    },
    remove: async key => {
      const item = byKey.get(key);
      if (!sameDrive(dir, item.full)) return false;
      const plan = await deletePlan(item.id);
      const { original, torrent } = plan;
      if (accounts.mediaKey(original) !== key || !sameDrive(dir, original) || converter.isBusy(original)
          || load.watchingFile(original) || watchRooms.protects(key) || !pressure.canEvict(accounts.database(), key)) return false;
      if (torrent && (!torrent.complete || accounts.torrentClaimants(torrent.hash).length
          || deletingDownloads.has(torrent.hash.toLowerCase()))) return false;
      try {
        await deleteMedia(item.id, 'file', { everyone: true, checkedPlan: plan });
      } catch (e) {
        console.warn('[disk-pressure] ' + e.message);
        return false;
      }
      // qBittorrent accepts a delete before unlinking the file. Do not spend
      // those bytes twice or evict the next file while this one is still here.
      if (torrent && torrent.videos.length <= 1) {
        for (let n = 0; n < 10 && fs.existsSync(original); n++) await new Promise(resolve => setTimeout(resolve, 50));
      }
      accounts.removeAll(key);
      accounts.markGone(key);
      activity.record(SYSTEM, 'cleanup', titleOf(item.full), { user: 'Lilin', meta: { days: pressure.PROTECTED_DAYS } });
      pressureHistory.removed(key);
      console.log('[disk-pressure] removed one download');
      return true;
    },
  });
  return left == null ? 0 : left - pending - DISK_RESERVE;
}

function reserveDownload(dir, bytes, hash, noEviction = false) {
  return withDiskLock(async () => {
    const budget = await mediaBudget(dir, bytes, noEviction);
    const reserve = noEviction ? 0 : Math.max(0, mediaFreeTarget() - DISK_RESERVE);
    if (budget < bytes + reserve) {
      throw new HttpError(507, 'Not enough free space for a suitable download (' + Math.max(0, Math.floor(budget / 1024 ** 3)) + ' GB free).');
    }
    if (hash) reservations.set(hash, { dir, bytes, until: Date.now() + 60000 });
  });
}

async function freeBytesFor(type, noEviction = false) {
  if (!MEDIA_DIR) return Infinity;
  const dir = downloadDestination(MEDIA_DIR, { mediaType: type }) || MEDIA_DIR;
  const target = fs.existsSync(dir) ? dir : MEDIA_DIR;
  try { return await withDiskLock(() => mediaBudget(target, 0, noEviction)); }
  catch (e) {
    if (mediaFreeTarget()) console.warn('[disk-pressure] ' + e.message);
    return noEviction ? 0 : Infinity; // unknown: the size limit from Settings still applies
  }
}

// A film you already have, can have (someone else's copy on the server joins your library), or that
// is already downloading (you're added to its requesters, as when adding the same magnet twice).
// quality: an exact resolution was asked for (Advanced). A copy in another resolution doesn't count:
// the new one becomes a version of the film (versions.js).
// onTheWay: only whether a copy is still downloading (a sharper copy of a film that's here: smart-download.js lift).
async function filmHave(tmdbId, user, quality = null, { dub = false, onTheWay = false, forServer = false } = {}) {
  const items = onTheWay ? null : await libraryVisibleItems(await scanLibrary(), user);
  if (items?.length) {
    const ids = await shows.filmInfo(items.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), null);
    const mine = accounts.libraryOf(user.id);
    const matches = [];
    for (const i of items) {
      if (Number(ids.get(i.id)?.tmdbId) !== Number(tmdbId) || ids.get(i.id)?.movieAmbiguous
        || (quality && !versions.sameQuality(versions.qualityOf(i.file), quality))) continue;
      if (!dub || hasDubAudio(i.full) || await probeEnglish(i.full)) matches.push(i);
    }
    if (matches.some((i) => mine.has(accounts.mediaKey(i.full)))) return 'library';
    if (matches.length && forServer) return 'server'; // the server's download: nobody's library gets it
    if (matches.length) {
      for (const i of matches) accounts.addEntry(user.id, accounts.mediaKey(i.full), 'added');
      return 'server';
    }
  }
  let list = [];
  try { list = await qbit('/api/v2/torrents/info'); } catch { return null; }
  const active = list.find((t) => Number(shows.filmDownload(t.hash)?.id) === Number(tmdbId) && (!dub || isDualAudio(t.name)) && !/^(missingFiles|error|unknown)$/.test(t.state || '')
    && (!onTheWay || Number(t.progress) < 1));
  if (!active) return null;
  accounts.recordTorrent(active.hash, torrentOwner(active), active.name);
  if (!forServer) accounts.requestTorrent(active.hash, user.id, active.name);
  return 'downloading';
}

// A season pack that was just added: wait (bounded) for its file list, switch off the episodes
// already here and report the episodes it really contains. null when the file list never came.
// Anime (ctx): files of other seasons are switched off too (a "(01-170)" batch for one TMDB season).
async function packFilesOf(hash, timeout) {
  let files = [];
  for (const end = Date.now() + timeout; Date.now() < end;) {
    try { files = await qbit(`/api/v2/torrents/files?hash=${hash}`); } catch { files = []; }
    if (files.length) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return files;
}

// Episodes of TMDB season `seasonNo` in one file of a pack (season.js): `name` is its path inside the torrent.
const packFileEpisodes = (name, seasonNo, ctx) => season.packFileEpisodes(String(name).replace(/\\/g, '/'), seasonNo, ctx);
// The batch is already on the server, perhaps with episodes switched off (someone's range, or ones
// deleted earlier). Switches back on the ones this request wants, so "on the way" is true.
async function reopenPack(link, seasonNo, owned, { timeout = 45000, ctx = null, key = null } = {}) {
  const hash = accounts.magnetHash(link);
  if (!hash) return null;
  const files = await packFilesOf(hash, timeout);
  if (!files.length) return null;
  const [t] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
  if (!t) return null;
  const covered = new Set(), on = [];
  let deleted = false;
  files.forEach((f, i) => {
    if (!isVideo(f.name)) return;
    const eps = packFileEpisodes(f.name, seasonNo, ctx).filter((e) => !owned.has(e));
    if (!eps.length) return;
    eps.forEach((e) => covered.add(e));
    if (f.priority !== 0) return;
    on.push(f.index ?? i);
    // Fully downloaded once and since deleted: qBittorrent still counts those pieces as done.
    try { if (f.progress >= 0.99 && !fileExists(torrentFilePath(t, f)) && !fileExists(torrentLivePath(t, f))) deleted = true; } catch { deleted = true; }
  });
  if (!on.length) return { covered, skipped: 0 };
  await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash, id: on.join('|'), priority: '1' }) });
  if (deleted) await qbitRequest('/api/v2/torrents/recheck', { method: 'POST', body: new URLSearchParams({ hashes: hash }) });
  const entry = episodeOrder.get(hash.toLowerCase());
  if (!entry?.held && /^(paused|stopped)/.test(t.state || '')) await setPaused(hash, false);
  if (!entry) orderEpisodes(hash, key, seasonNo);
  torrentFilesCache.delete(hash);
  torrentInventory.at = 0;
  return { covered, skipped: 0, reopened: on.length };
}

// only: one episode wanted from the pack (a first watch, smart-download.js): every other file is switched off, other
// seasons' too (a set of every season). Files that aren't this season's episodes go off too (season.js packPlan),
// unless keepOthers (a pack someone picked by hand).
// The file list didn't come in time: the same trim is applied when it does (late-trim.js), so the pack never downloads whole.
const lateTrims = new LateTrims({
  exists: async (hash) => Boolean((await qbit(`/api/v2/torrents/info?hashes=${hash}`))[0]),
  files: (hash) => qbit(`/api/v2/torrents/files?hash=${hash}`),
  skip: async (hash, indexes) => {
    await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash, id: indexes.join('|'), priority: '0' }) });
    torrentFilesCache.delete(hash); torrentInventory.at = 0;
  },
  remove: async (hash) => {
    await qbitRequest('/api/v2/torrents/delete', { method: 'POST', body: new URLSearchParams({ hashes: hash, deleteFiles: 'true' }) });
    torrentFilesCache.delete(hash); torrentInventory.at = 0;
  },
  isVideo: (name) => isVideo(name), log: (line) => console.log(line),
});
setInterval(() => { if (QBIT_URL) lateTrims.round().catch(() => {}); }, 15e3).unref();
async function trimSeasonPack(link, seasonNo, owned, { timeout = 45000, ctx = null, only = null, keepOthers = false } = {}) {
  const hash = accounts.magnetHash(link);
  if (!hash) return null;
  const files = await packFilesOf(hash, timeout);
  if (!files.length) { lateTrims.add(hash, { seasonNo, owned, ctx, only, keepOthers }); return null; }
  const { covered, skip, allOwned } = season.packPlan(files, seasonNo, owned, { ctx, only, isVideo, keepOthers });
  if (skip.length) await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash, id: skip.join('|'), priority: '0' }) });
  torrentFilesCache.delete(hash);
  torrentInventory.at = 0;
  return { covered, skipped: skip.length, allOwned };
}

// ---- versions: no second copy in the same resolution (versions.js) ----
// A manual download (release list, Find torrents, a pasted link) of a film or episode that's already
// here in the same resolution is refused with what's here and what to do instead. Another resolution
// is fine: it becomes a version. Season packs aren't refused (they may fill gaps): the episodes already
// here in that resolution are switched off instead. Returns { seasonNo, owned } for that.
async function newVersionCheck(user, { link, name, film, show, mediaType }) {
  // The same torrent again (already in qBittorrent, or its files still here) is shared or resumed, not copied.
  const hash = accounts.magnetHash(link);
  if (hash && (await qbit(`/api/v2/torrents/info?hashes=${hash}`).catch(() => []))[0]) return null;
  const items = await libraryVisibleItems(await scanLibrary(), user);
  if (!items?.length) return null;
  const quality = versions.qualityOf(name);
  const mine = accounts.libraryOf(user.id);
  const label = quality === '2160p' ? '4K' : quality || 'this quality';
  const plainName = (n) => String(n).replace(/\.[a-z0-9]{2,4}$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const release = plainName(name);
  const ownFiles = (i) => plainName(i.file) === release || plainName(path.basename(path.dirname(i.full))) === release;
  const same = (i) => versions.sameQuality(versions.qualityOf(i.file), quality) && !ownFiles(i);
  const refuse = (title, found) => {
    const yours = found.some((i) => mine.has(accounts.mediaKey(i.full)));
    throw new HttpError(409, `${title} is already ${yours ? 'in your library' : 'on the server'} in ${label}. `
      + (yours ? 'Pick a release in another quality (it becomes a version you can switch to), or use Upgrade quality to replace it.'
        : 'Add it to your library instead of downloading it again.'));
  };
  const identity = torrentIdentity(name);
  const isShow = show || mediaType === 'tv' || identity.season != null;
  if (!isShow) {
    const parsed = parseName(name, { file: false });
    const films = items.filter((i) => i.season == null);
    if (!films.length) return null;
    const info = await shows.filmInfo(films.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), null);
    const found = films.filter((i) => {
      const f = info.get(i.id);
      if (film) return Number(f?.tmdbId) === Number(film.id) && !f?.movieAmbiguous;
      return shows.showKey(f?.filmTitle || i.title) === shows.showKey(parsed.title)
        && (!parsed.year || !(f?.year || i.year) || Math.abs((f?.year || i.year) - parsed.year) <= 1);
    }).filter(same);
    if (found.length) refuse(film?.title || parsed.title, found);
    return null;
  }
  const seasonNo = identity.season;
  if (seasonNo == null) return null;
  const key = shows.showKey(show?.name || identity.title || '');
  if (!key) return null;
  const here = items.filter((i) => i.season === seasonNo && i.episode != null && ofShowItem(i, key, show?.id) && same(i));
  const eps = season.episodesIn(name, seasonNo);
  if (eps.length) {
    const found = here.filter((i) => eps.includes(i.episode));
    if (eps.every((e) => found.some((i) => i.episode === e))) {
      refuse(`${show?.name || identity.title} S${String(seasonNo).padStart(2, '0')}${eps.length === 1 ? `E${String(eps[0]).padStart(2, '0')}` : ''}`, found);
    }
    return null;
  }
  return { seasonNo, owned: new Set(here.map((i) => i.episode)), here: here.map((i) => ({ full: i.full, episode: i.episode })) };
}
// Once the pack's file list is known: files already on disk at the pack's own paths are the pack
// itself (a re-add or a resume), not other copies, so they never count as owned.
async function trimDuplicatePack(link, { seasonNo, here }) {
  const hash = accounts.magnetHash(link);
  if (!hash) return;
  let files = [], t = null;
  for (const end = Date.now() + 45000; Date.now() < end && !files.length;) {
    try { [t] = await qbit(`/api/v2/torrents/info?hashes=${hash}`); files = t ? await qbit(`/api/v2/torrents/files?hash=${hash}`) : []; } catch { files = []; }
    if (!files.length) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!t || !files.length) return;
  const own = new Set(files.map((f) => path.resolve(torrentFilePath(t, f)).toLowerCase()));
  const owned = new Set(here.filter((i) => !own.has(path.resolve(i.full).toLowerCase())).map((i) => i.episode));
  if (!owned.size) return;
  trimSeasonPack(link, seasonNo, owned, { keepOthers: true }).then(async (trim) => {
    if (!trim?.covered) return;
    if (trim.allOwned) {
      await removeNewPack(link);
      console.log(`[versions] removed a season ${seasonNo} pack: every episode was already here in that quality`);
    } else if (trim.skipped) console.log(`[versions] season ${seasonNo} pack: ${trim.skipped} episodes already here in that quality switched off`);
  }).catch((e) => console.warn(`[versions] ${e.message}`));
}

async function removeNewPack(link) {
  const hash = accounts.magnetHash(link);
  if (!hash) return;
  await qbitRequest('/api/v2/torrents/delete', { method: 'POST', body: new URLSearchParams({ hashes: hash, deleteFiles: 'true' }) });
  torrentFilesCache.delete(hash);
  torrentInventory.at = 0;
}

// What a download looks for. The picture follows the viewer, not a setting (Oliver 2026-11-18: the Quality setting is
// gone; 2026-12-15: the best picture their screen shows and their line carries, straight away, no quick 1080p first).
// Films always take Best Quality (recommend.js), within:
// - body.screen (app.js sharpScreen): "hd" = a 1080p monitor or a phone, nothing above 1080p; "uhd" (1440p/4K monitors,
//   TVs, anything that doesn't say) = 4K too. TVs always count as "uhd".
// - viewer.budget (viewerBudget): bytes/s of picture the line carries; 0 = no limit (at home, or nobody watching).
// - body.hevc (app.js playsHevc): false = this browser waits for a converted copy of HEVC, so H.264 goes first.
// No remux unless someone asks for the sharpest copy by hand (remuxOk). Background saves (Save for later, Follow: no
// screen to go by) take up to 1080p; the player's "Get a sharper copy" and a TV playing it lift it.
// Episodes take Best Quality too (Oliver 2026-12-16), kept to 1080p, no remux and a per-episode cap unless the season
// is already 4K, and back to Balanced when the media drive runs low (recommend.js overShowCap, showProfile).
// Settings → Downloads keeps the size limit and the audio language.
const EXACT_QUALITIES = ['2160p', '1440p', '1080p', '720p'];
const SCREENS = ['hd', 'uhd'];
function downloadWant(user, body = {}, { background = false, viewer = null } = {}) {
  const s = user.settings || {};
  const screen = viewer?.tv ? 'uhd' : SCREENS.includes(body.screen) ? body.screen : background ? 'hd' : 'uhd';
  return {
    profile: 'best',
    screen,
    budget: viewer?.budget > 0 ? viewer.budget : 0,
    hevc: viewer?.tv ? true : typeof body.hevc === 'boolean' ? body.hevc : null,
    prefer: EXACT_QUALITIES.includes(body.prefer) ? body.prefer : null, // keep-ahead: the season's 4K (soft, unlike quality)
    quality: EXACT_QUALITIES.includes(body.quality) ? body.quality : null,
    maxBytes: Number(s.maxSize) > 0 ? Number(s.maxSize) * 1024 ** 3 : 0,
    audioLang: s.audioLang || '',
  };
}

// How much picture a viewer's line carries (bytes/s; 0 = no limit). At home: anything. Elsewhere: the speed their
// browser measured (connection.js, sent as body.mbps), else their latest measured sittings (Pulse), else a guess
// that fits a 4K web copy but no remux. 70 % of it, like playback's own fit (connection.js HEADROOM).
const VIEWER_HEADROOM = 0.7;
const REMOTE_GUESS_MBPS = 30;
async function viewerOf(req, user, body = {}) {
  const tv = onTv(req);
  const home = await isHomeRequest(req).catch(() => null);
  if (home === true) return { tv, budget: 0 };
  const sent = Number(body.mbps);
  const mbps = sent > 0 && sent < 100000 ? sent : pulse.lastMbps(user?.id) || REMOTE_GUESS_MBPS;
  return { tv, budget: mbps * VIEWER_HEADROOM * 1e6 / 8 };
}

// ---- episodes in order (episode-order.js) ----
// Torrents a Download Season added: hash -> { key, season, held }. held = stopped by Lilin to
// let an earlier episode download first. Saved, so a restart doesn't leave episodes stopped.
const ORDER_FILE = path.join(DATA_DIR, '.lilin-episode-order.json');
const episodeOrder = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(ORDER_FILE, 'utf8')); } catch { return {}; } })()));
const saveEpisodeOrder = () => { try { fs.writeFileSync(ORDER_FILE, JSON.stringify(Object.fromEntries(episodeOrder))); } catch (e) { console.warn(`[order] ${e.message}`); } };
const finishedEpisodeFiles = new Set();
function orderEpisodes(hash, key, seasonNo) {
  if (!hash || !key || !Number.isInteger(seasonNo)) return;
  episodeOrder.set(hash.toLowerCase(), { key, season: seasonNo, held: false });
  saveEpisodeOrder();
  setTimeout(() => episodeOrderRound().catch(() => {}), 1500);
}
// The person took over this download (paused, resumed or removed it): Lilin stops ordering it.
function releaseEpisodeOrder(hash) {
  if (episodeOrder.delete(String(hash).toLowerCase())) saveEpisodeOrder();
}
let orderBusy = false;
// When each ordered torrent was last seen stalled: one Lilin stopped keeps counting as stalled for a
// while (episode-order.js), then gets another try.
const lastStalled = new Map();
const STALL_MEMORY = 30 * 60e3;
async function episodeOrderRound() {
  if (!QBIT_URL || !episodeOrder.size || orderBusy || downloadPause.active()) return;
  orderBusy = true;
  try {
    // Someone is watching these with Play now: they run, and their season's order goes on from them.
    const watching = partialStreams.activeHashes();
    const list = await qbit(`/api/v2/torrents/info?hashes=${[...episodeOrder.keys()].join('|')}`);
    const present = new Set(list.map((t) => t.hash.toLowerCase()));
    let changed = false;
    for (const hash of [...episodeOrder.keys()]) if (!present.has(hash)) { episodeOrder.delete(hash); changed = true; }
    const groups = new Map();
    for (const t of list) {
      const entry = episodeOrder.get(t.hash.toLowerCase());
      if (t.progress >= 1) { episodeOrder.delete(t.hash.toLowerCase()); changed = true; continue; }
      const files = await qbit(`/api/v2/torrents/files?hash=${t.hash}`).catch(() => []);
      for (const f of files) {
        const id = `${t.hash}:${f.index ?? files.indexOf(f)}`;
        if (f.progress >= 1 && f.priority !== 0 && isVideo(f.name) && !finishedEpisodeFiles.has(id)) {
          finishedEpisodeFiles.add(id);
          converter.convertSoon(); // a finished episode becomes an MP4 while the next one downloads
          invalidateLibrary();
        }
      }
      const hashKey = t.hash.toLowerCase();
      if (/^(stalledDL|metaDL|forcedMetaDL)$/.test(t.state || '')) lastStalled.set(hashKey, Date.now());
      const wasStalled = Date.now() - (lastStalled.get(hashKey) || 0) < STALL_MEMORY;
      const group = `${entry.key}|${entry.season}`;
      if (!groups.has(group)) groups.set(group, { key: entry.key, season: entry.season, ctx: anime.contextForTitle(entry.key), torrents: [], watching, from: null });
      if (Number.isInteger(entry.from) && !(entry.from <= groups.get(group).from)) groups.get(group).from = entry.from;
      groups.get(group).torrents.push({ hash: hashKey, name: t.name, state: t.state, progress: t.progress, wasStalled,
        files: files.map((f, i) => ({ index: f.index ?? i, name: f.name, progress: f.progress, priority: f.priority })) });
    }
    if (finishedEpisodeFiles.size > 5000) finishedEpisodeFiles.clear();
    for (const hash of lastStalled.keys()) if (!episodeOrder.has(hash)) lastStalled.delete(hash);
    const held = new Set([...episodeOrder].filter(([, e]) => e.held).map(([hash]) => hash));
    // Seasons in order: per show and person, later seasons wait for the earliest (episode-order.js).
    const plans = new Map(), byShow = new Map();
    for (const [id, group] of groups) {
      const plan = planEpisodeOrder(group, held);
      plans.set(id, plan);
      if (plan.watched != null && plan.watched !== group.from) {
        for (const t of group.torrents) { const e = episodeOrder.get(t.hash); if (e) e.from = plan.watched; }
        console.log(`[order] ${group.key} season ${group.season}: someone is watching episode ${plan.watched}, going on from there`);
        changed = true;
      }
      const wanters = [...new Set(group.torrents.flatMap((t) => accounts.torrentWanters(t.hash)))];
      byShow.set(group.key, [...(byShow.get(group.key) || []), { id, season: group.season, wanters, plan }]);
    }
    for (const [key, seasons] of byShow) {
      if (seasons.length < 2) continue;
      const active = activeSeasons(seasons);
      for (const s of seasons) {
        if (active.has(s.season)) continue;
        const hold = holdSeason(s.plan);
        if (hold.stop.length) console.log(`[order] ${key} season ${s.season} waits for season ${[...active].sort((a, b) => a - b).join('/')}`);
        plans.set(s.id, hold);
      }
    }
    // Asked again now: a Play now that opened while this round read qBittorrent (one round starts 1.5 s after a
    // Download, the player opens right after) must not get its pack's priorities set under it.
    for (const hash of partialStreams.activeHashes()) watching.add(hash);
    for (const id of groups.keys()) {
      const plan = plans.get(id);
      // Someone is watching this one with Play now: it keeps its own order until they stop.
      plan.priorities = plan.priorities.filter(({ hash }) => !watching.has(hash));
      plan.stop = plan.stop.filter((hash) => !watching.has(hash));
      for (const t of groups.get(id).torrents) {
        if (watching.has(t.hash) && held.has(t.hash) && /^(paused|stopped)/.test(t.state || '') && !plan.start.includes(t.hash)) plan.start.push(t.hash);
      }
      for (const { hash, ids, priority } of plan.priorities) {
        await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash, id: ids.join('|'), priority: String(priority) }) });
        torrentFilesCache.delete(hash);
      }
      for (const hash of plan.stop) { await setPaused(hash, true); episodeOrder.get(hash).held = true; changed = true; }
      for (const hash of plan.start) { await setPaused(hash, false); episodeOrder.get(hash).held = false; changed = true; }
      if (plan.stop.length || plan.start.length) torrentInventory.at = 0;
    }
    if (changed) saveEpisodeOrder();
  } catch (e) {
    console.warn(`[order] ${e.message}`);
  } finally { orderBusy = false; }
}
setInterval(() => episodeOrderRound(), 5000).unref();

// ---- content filter (content-filter.js) ----
// Logged in the activity feed (the owner sees it under What happened) and the server log.
function contentBlocked(user, title, found) {
  console.warn(`[content-filter] blocked ${user?.email || 'a download'}: ${title} (${found.reason}${found.name && found.name !== title ? ` in ${found.name}` : ''})`);
  activity.record(SYSTEM, 'blocked', `${String(title || 'a torrent').slice(0, 200)} (adult content)`, { user: user?.email || 'Lilin' });
}
// Lilin's downloads are checked once their name and file list are known (a magnet's files arrive
// with its metadata, a few seconds after it's added). Adult ones are removed with their files.
// Downloads that finished before this server started are only reported, never deleted.
const contentChecked = new Set();
const contentGuardSince = Math.floor(Date.now() / 1000);
let contentGuardBusy = false;
async function contentGuardRound() {
  if (!QBIT_URL || filterMode() === 'off' || contentGuardBusy) return;
  contentGuardBusy = true;
  try {
    const list = await qbit('/api/v2/torrents/info');
    const present = new Set();
    for (const t of list) {
      const hash = t.hash.toLowerCase();
      present.add(hash);
      if (contentChecked.has(hash) || deletingDownloads.has(hash)) continue;
      const ownerId = accounts.torrentRow(hash)?.user_id ?? accounts.userFromTags(t.tags);
      // Not added through Lilin, or its owner isn't filtered: left alone.
      if (ownerId == null || !filterApplies(accounts.userById(ownerId))) { contentChecked.add(hash); continue; }
      let found = firstAdult([t.name]);
      if (!found) {
        const files = await torrentFileMetadata(t, { fresh: true }).catch(() => null);
        if (!files?.length) continue; // no metadata yet: next round
        found = firstAdult(files.map((f) => f.name));
      }
      contentChecked.add(hash);
      if (!found) continue;
      const who = accounts.userById(ownerId);
      if (Number(t.added_on) < contentGuardSince && t.progress >= 1) {
        console.warn(`[content-filter] ${t.name} looks like adult content (${found.reason}) but finished before this check started: left alone`);
        continue;
      }
      await removeBlockedDownload(t, who, found).catch((e) => {
        contentChecked.delete(hash); // try again next round
        console.warn(`[content-filter] couldn’t remove ${t.name}: ${e.message}`);
      });
    }
    for (const hash of contentChecked) if (!present.has(hash)) contentChecked.delete(hash);
  } catch { /* qBittorrent down: next round */ }
  finally { contentGuardBusy = false; }
}
async function removeBlockedDownload(t, user, found) {
  await removeDownloadWithFiles(t);
  stories.gone(t.hash, 'blocked');
  contentBlocked(user, t.name, found);
}
async function removeDownloadWithFiles(t) {
  const hash = t.hash.toLowerCase();
  deletingDownloads.add(hash);
  try {
    releaseEpisodeOrder(t.hash);
    await qbitRequest('/api/v2/torrents/delete', {
      method: 'POST', body: new URLSearchParams({ hashes: t.hash, deleteFiles: 'true' }),
    });
  } finally { deletingDownloads.delete(hash); }
  torrentFilesCache.delete(t.hash);
  recentlyAddedDownloads.delete(hash);
  torrentInventory.at = 0;
  invalidateLibrary();
  if (t.content_path) setTimeout(() => { removeEmptyFolders(path.dirname(t.content_path)); invalidateLibrary(); }, 4000);
}
setInterval(() => contentGuardRound(), 3000).unref();

// ---- fake releases (fake-release.js) ----
// A download Lilin added that turns out to hold a program instead of a video is removed with its
// files, never picked again (remembered in a file across restarts), and the Download that picked it
// runs again for what's still missing. Downloads that finished before this server started are left
// alone: what's already here is the owner's business.
const FAKES_FILE = path.join(DATA_DIR, '.lilin-fakes.json');
const knownFakes = (() => { try { return JSON.parse(fs.readFileSync(FAKES_FILE, 'utf8')); } catch { return []; } })();
smart.loadFakes(knownFakes);
const fakeChecked = new Set();
const fakeGuardSince = Math.floor(Date.now() / 1000);
let fakeGuardBusy = false;
async function fakeGuardRound() {
  if (!QBIT_URL || fakeGuardBusy) return;
  fakeGuardBusy = true;
  try {
    const list = await qbit('/api/v2/torrents/info');
    const present = new Set();
    for (const t of list) {
      const hash = t.hash.toLowerCase();
      present.add(hash);
      if (deletingDownloads.has(hash)) continue;
      if (!extrasChecked.has(hash) && t.progress < 1) await skipUnseen(t, Boolean(shows.filmDownload(hash)));
      if (fakeChecked.has(hash)) continue;
      if (coldStarts?.owns(hash)) continue; // a first-time watch checks its pick and spares itself (cold-start.js)
      const ownerId = accounts.torrentRow(hash)?.user_id ?? accounts.userFromTags(t.tags);
      if (ownerId == null || (Number(t.added_on) < fakeGuardSince && t.progress >= 1)) { fakeChecked.add(hash); continue; }
      const files = await torrentFileMetadata(t, { fresh: true }).catch(() => null);
      if (!files?.length) continue; // no metadata yet: next round
      fakeChecked.add(hash);
      const why = fakeRelease(files);
      if (why) { if (!await blockFake(t, why, ownerId)) fakeChecked.delete(hash); continue; }
      const film = shows.filmDownload(hash);
      if (film?.id && Number(film.runtime) > 0 && mainVideo(files)) sameNamePending.set(hash, { film, since: Date.now(), tried: 0 });
    }
    for (const hash of fakeChecked) if (!present.has(hash)) fakeChecked.delete(hash);
    for (const hash of extrasChecked) if (!present.has(hash)) extrasChecked.delete(hash);
    for (const hash of sameNamePending.keys()) if (!present.has(hash)) sameNamePending.delete(hash);
  } catch { /* qBittorrent down: next round */ }
  finally { fakeGuardBusy = false; }
}
setInterval(() => fakeGuardRound(), 3000).unref();
// A film download's extras (download-paths.js unseenFiles), and any download's promo clips and samples
// (promoFiles): switched off once its file list is here, since the library never shows them.
const extrasChecked = new Set();
async function skipUnseen(t, film = true) {
  const files = await torrentFileMetadata(t, { fresh: true }).catch(() => null);
  if (!files?.length) return; // no metadata yet: next round
  extrasChecked.add(t.hash.toLowerCase());
  const off = [...new Set([...(film ? unseenFiles(files, isVideo) : []), ...promoFiles(files, isVideo)])];
  if (!off.length) return;
  try {
    await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash: t.hash, id: off.join('|'), priority: '0' }) });
    torrentFilesCache.delete(t.hash);
    torrentInventory.at = 0;
    console.log(`[downloads] "${t.name}": ${off.length} extra(s)/promo clip(s) switched off, the library doesn't show them`);
  } catch (e) { extrasChecked.delete(t.hash.toLowerCase()); console.warn(`[downloads] "${t.name}": ${e.message}`); }
}

// Removes a fake (or wrong-film) download with its files and runs its Download again. notFilm: the TMDB
// film it was mistaken for; such an upload is real, so it stays allowed for every other film.
// retry false: already replaced (a first-time watch's spare took over), so the Download doesn't run again.
// removed: the torrent is gone already. ref: its 1337x page, when Lilin's search didn't add it (a spare).
async function blockFake(t, why, ownerId, { notFilm = null, retry = true, removed = false, ref = null } = {}) {
  const hash = t.hash.toLowerCase();
  if (!removed) {
    try { await removeDownloadWithFiles(t); } catch (e) {
      console.warn(`[fake] couldn’t remove ${t.name}: ${e.message}`);
      return false;
    }
  }
  const story = stories.of(hash);
  stories.gone(hash, notFilm ? 'film' : 'fake');
  const found = smart.fakeFound(hash, { notFilm, retry, ref });
  knownFakes.push({ hash, ref: found?.ref || undefined, uploader: found?.uploader || undefined, name: t.name, at: Date.now(), ...(notFilm ? { notFilm } : {}) });
  try { fs.writeFileSync(FAKES_FILE, JSON.stringify(knownFakes.slice(-1000))); } catch (e) { console.warn(`[fake] ${e.message}`); }
  console.warn(`[fake] removed ${t.name}: it ${why}${found?.retried ? '; looking for another release' : ''}`);
  activity.record(SYSTEM, 'blocked', `${String(t.name).slice(0, 200)} (${notFilm ? 'wrong film' : 'fake'}: ${why})`, { user: accounts.userById(ownerId)?.email || 'Lilin', meta: story ? { job: story } : null });
  return true;
}

// ---- same-name films (same-name-film.js) ----
// A film download whose one main video is as long as another film of the same name, and nowhere near
// the film it was added for, is that other film ("The Odyssey 2026" uploads of the 92-minute Odyssey
// while Nolan's 173-minute one wasn't out). Its length is read once the start and end of the video are
// here (first and last pieces come first), so this happens in the download's first minutes.
const sameNamePending = new Map(); // hash -> { film, since, tried }
const SAME_NAME_GIVE_UP = 6 * 60 * 60 * 1000;
const PIECE_HAVE = 2;
const sameTitleFilm = (a, b) => {
  const keys = (f) => [f.title, f.original_title].filter(Boolean).map((x) => shows.showKey(x)).filter(Boolean);
  const theirs = new Set(keys(b));
  return keys(a).some((k) => theirs.has(k));
};
// Other films with this film's title (any year), with runtimes. Cached a day per film.
const sameNameCache = new Map();
function sameNameFilms(film) {
  const hit = sameNameCache.get(film.id);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.promise;
  const promise = (async () => {
    const titles = [...new Set([film.title, film.original_title].filter(Boolean))];
    const found = new Map();
    for (const query of titles) {
      for (const r of (await tmdb('/search/movie', { query })).results || []) {
        if (r.id !== film.id && sameTitleFilm(r, film)) found.set(r.id, r);
      }
    }
    const out = [];
    for (const r of [...found.values()].slice(0, 10)) {
      const d = await cachedTmdb(`/movie/${r.id}`, {}, 24 * 3600 * 1000).catch(() => null);
      if (d?.id) out.push(d);
    }
    return out;
  })();
  sameNameCache.set(film.id, { at: Date.now(), promise });
  promise.catch(() => sameNameCache.delete(film.id));
  if (sameNameCache.size > 200) sameNameCache.delete(sameNameCache.keys().next().value);
  return promise;
}
let sameNameBusy = false;
async function sameNameRound() {
  if (!QBIT_URL || sameNameBusy || !sameNamePending.size) return;
  sameNameBusy = true;
  try {
    for (const [hash, job] of sameNamePending) {
      if (Date.now() - job.since > SAME_NAME_GIVE_UP) { sameNamePending.delete(hash); continue; }
      if (Date.now() - (job.last || 0) < (job.tried ? 60_000 : 10_000)) continue;
      job.last = Date.now();
      const [t] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
      if (!t) { sameNamePending.delete(hash); continue; }
      if (deletingDownloads.has(hash)) continue;
      // Only films with a same-name twin far from its runtime are worth reading the video for.
      const others = await sameNameFilms(job.film).catch(() => null);
      if (!others) continue;
      if (!others.some((o) => Number(o.runtime) > 0 && Math.abs(Number(o.runtime) - Number(job.film.runtime)) >= 20)) { sameNamePending.delete(hash); continue; }
      const files = await torrentFileMetadata(t).catch(() => null);
      const main = mainVideo(files);
      if (!main) { sameNamePending.delete(hash); continue; }
      if (t.progress < 1) {
        const states = await qbit(`/api/v2/torrents/pieceStates?hash=${hash}`).catch(() => null);
        const [first, last] = Array.isArray(main.piece_range) ? main.piece_range : [];
        if (!Array.isArray(states) || first == null || states[first] !== PIECE_HAVE || states[last] !== PIECE_HAVE) continue;
      }
      let file;
      try { file = torrentLivePath(t, main); } catch { sameNamePending.delete(hash); continue; }
      job.tried++;
      const seconds = await converter.probeDuration(file);
      if (!seconds) { if (t.progress >= 1 || job.tried >= 30) sameNamePending.delete(hash); continue; } // MP4 index still coming: later
      sameNamePending.delete(hash);
      const verdict = otherFilm(seconds / 60, job.film, others, sameTitleFilm);
      if (!verdict) continue;
      const ownerId = accounts.torrentRow(hash)?.user_id ?? accounts.userFromTags(t.tags);
      await blockFake(t, verdict.why, ownerId, { notFilm: job.film.id });
    }
  } catch (e) { console.warn(`[same-name] ${e.message}`); }
  finally { sameNameBusy = false; }
}
setInterval(() => sameNameRound(), 5000).unref();

// ---- slow swarms (smart-download.js, recommend.js streamable) ----
// A Best Quality download has to play while it downloads. Its first minutes are measured: from one
// minute after it starts moving, for four minutes. Slower than its own picture's bitrate while the
// line had room (so the swarm, not the line, is the limit) and nobody is watching it: removed with
// its files, and its Download runs again without it (once). Every measurement is logged with the
// seeder guess, to tune SEEDER_SPEED.
const SWARM_SETTLE = 60e3, SWARM_WINDOW = 4 * 60e3, LINE_ROOM = 18 * 1024 ** 2, SWARM_AGAIN = 5;
const swarmProbes = new Map(); // hash -> { at, bytes } | 'done'
let swarmBusy = false;
// A dead swarm never reaches the speed check above (it waits for data that never comes): 2026-12-09 ebi's All of Us
// Are Dead and Killing Eve singles sat at 0 seeders for hours. Any download Lilin picked that has had no seeder and
// no data for DEAD_AFTER (from when it was added or last received anything) is removed and its Download runs again
// without it, like a slow one. Not while someone is watching it.
const DEAD_AFTER = 10 * 60e3;
// With the line itself down (the torrent VPN's tunnel, the router, the provider) every download looks dead or slow.
// torrent-line.js checks that qBittorrent's connection passes traffic; nothing is removed while it doesn't, and
// waiting times only count from when it last started working (see lineUpSince below).
const torrentLine = createTorrentLine({
  prefs: () => qbit('/api/v2/app/preferences'), local: isLocalUrl(QBIT_URL),
  enabled: !/^(0|off|false|no)$/i.test(process.env.TORRENT_LINE_CHECK || ''),
});
// Live seeder counts from the public trackers, asked over qBittorrent's own connection (live-seeders.js).
const liveSeeders = createLiveSeeders({
  prefs: () => qbit('/api/v2/app/preferences'), local: isLocalUrl(QBIT_URL),
  enabled: Boolean(QBIT_URL) && !/^(0|off|false|no)$/i.test(process.env.LIVE_SEEDERS || ''),
});
const withLiveSeeders = async (found) => ({ ...found, results: await liveSeeders.check(found.results || []).catch(() => found.results) });
const CONFIRM_MS = 8000; // the release's page can hide behind a slow Cloudflare check: then its listed count stands
const confirmSeeders = async (r) => {
  let timer;
  const link = await Promise.race([torrents.magnetFor1337x(r.ref).catch(() => null), new Promise((done) => { timer = setTimeout(done, CONFIRM_MS, null); })]);
  clearTimeout(timer);
  return link ? liveSeeders.confirm(accounts.magnetHash(link)) : null;
};
// What each pick was downloaded for ({ userId, body: the Download request, at }), saved so a dead pick added before a
// restart can still be removed and its Download run again (smart-download.js only remembers its origins in memory).
const PICKS_FILE = path.join(DATA_DIR, '.lilin-pick-requests.json');
const PICK_TTL = 3 * 24 * 3600e3;
const savedPicks = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(PICKS_FILE, 'utf8')); } catch { return {}; } })()));
function savePicks() {
  for (const [h, v] of savedPicks) if (!(Date.now() - v.at < PICK_TTL)) savedPicks.delete(h);
  try { writeStateFile(PICKS_FILE, JSON.stringify(Object.fromEntries(savedPicks))); } catch (e) { console.warn(`[swarm] ${e.message}`); }
}
function rememberPick(hash, userId, body) {
  const saved = { userId, body: { ...body }, at: Date.now() };
  if (JSON.stringify(saved).length > 8000) return;
  savedPicks.set(String(hash).toLowerCase(), saved);
  savePicks();
}
// 12-09: ebi's Gilmore Girls S02E16 sat at 98% for hours: its only seeder left, 41 leechers all missing the same
// pieces, and it had no saved pick (queued before picks were saved), so it was never replaced. Two more cases now:
// a download that stalled part-way counts as dead when nobody it can reach holds the missing pieces (availability
// under 1) for DEAD_PARTIAL_AFTER; and a Lilin download with no saved pick is rebuilt from its name (title, season,
// episodes -> TMDB) when every tracker says it has no seeders at all, after DEAD_REBUILD_AFTER.
const DEAD_PARTIAL_AFTER = 30 * 60e3;
const DEAD_REBUILD_AFTER = 60 * 60e3;
const unrebuildable = new Map(); // hash -> when its name couldn't be turned into a Download (retried after 6 h)
// The Download a dead download was for, from its name, or null. Packs only ask again for the episodes still wanted.
async function deadRequestFromName(t, hash) {
  const at = unrebuildable.get(hash);
  if (at && Date.now() - at < 6 * 3600e3) return null;
  const fail = () => { unrebuildable.set(hash, Date.now()); return null; };
  const id = torrentIdentity(t.name);
  if (!id?.title) return fail();
  const series = id.season != null;
  if (!series && id.episode != null) return fail();
  const tmdbId = await svtIdentity({ title: id.title, year: id.year, kind: series ? 'series' : 'movie' });
  if (!tmdbId) return fail();
  if (!series) return { type: 'movie', tmdbId };
  let episodes = id.episode != null ? [id.episode] : [];
  if (id.episode != null && id.episodeEnd > id.episode) for (let e = id.episode + 1; e <= id.episodeEnd && e - id.episode < 40; e++) episodes.push(e);
  if (!episodes.length) {
    const files = await qbit(`/api/v2/torrents/files?hash=${hash}`).catch(() => []);
    for (const f of files) {
      if (!f.priority || f.progress >= 1) continue;
      const p = parseName(path.basename(f.name), { allowEmpty: true });
      if (p.episode != null && (p.season == null || p.season === id.season) && !episodes.includes(p.episode)) episodes.push(p.episode);
    }
    episodes.sort((a, b) => a - b);
  }
  return { type: 'tv', tmdbId, season: id.season, ...(episodes.length ? { episodes } : {}) };
}
// Only time qBittorrent has been online AND its line has passed traffic counts: with the torrent tunnel down, the
// line out (torrent-line.js, lineUpSince = Infinity while it is down), or qBittorrent just back after being stopped
// (swarm-health.js), every download looks like a dead swarm and would be removed with the data it has.
const TORRENT_VPN_STATUS = process.env.TORRENT_VPN_STATUS
  || (process.platform === 'win32' ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'TorrentVpn-Status', 'status.json') : '');
const swarmClock = new SwarmClock();
async function deadSwarm(t, hash, lineUpSince = 0) {
  const onlineSince = swarmClock.since == null ? null : Math.max(swarmClock.since, lineUpSince);
  let dead = deadFor(t, { onlineSince });
  if (dead && dead.idle < (dead.partial ? DEAD_PARTIAL_AFTER : DEAD_AFTER)) dead = null;
  // A fresh pick the trackers say has no seeder at all (swarm-health.js trackersSayDead): dead now, not in 10-30 min.
  let quick = false;
  if (!dead && onlineSince != null && t.num_seeds === 0 && !(t.availability >= 1) && Date.now() - (t.added_on || 0) * 1000 < 31 * 60e3
    && (smart.deadCandidate(hash) || savedPicks.has(hash))) {
    const trackers = await qbit(`/api/v2/torrents/trackers?hash=${hash}`).catch(() => []);
    quick = trackersSayDead(t, trackers, { onlineSince });
    if (quick) dead = { partial: t.progress > 0, since: (t.added_on || 0) * 1000, idle: 0 };
  }
  if (!dead) return false;
  const { since, idle } = dead;
  const saved = savedPicks.get(hash);
  const candidate = smart.deadCandidate(hash);
  const fromDisk = !candidate && saved && !saved.body?.retry && Date.now() - saved.at < PICK_TTL ? saved : null;
  let fromName = null;
  if (!candidate && !fromDisk) {
    // Only Lilin's own downloads (tagged for someone), only when no tracker knows a seeder, and only after a longer wait.
    const ownerId = accounts.userFromTags(t.tags) ?? accounts.torrentRow(hash)?.user_id;
    if (saved || ownerId == null || t.num_complete > 0 || idle < DEAD_REBUILD_AFTER) return false;
    const person = accounts.userById(ownerId);
    const ownerRow = accounts.listUsers().find((u) => u.isOwner);
    const user = person && mayAutoDownload(person) ? person : ownerRow ? accounts.userById(ownerRow.id) : null;
    const body = user && await deadRequestFromName(t, hash).catch(() => null);
    if (!body) return false;
    fromName = { user, body };
  }
  if (partialStreams.activeHashes().has(hash)) return false;
  try { await removeDownloadWithFiles(t); } catch (e) { console.warn(`[swarm] couldn’t remove ${t.name}: ${e.message}`); return true; }
  if (saved) { savedPicks.delete(hash); savePicks(); }
  for (const w of waitStore.wentDead(hash)) live.publish('waits', { audience: 'user', userId: w.userId }); // waits.js: waiting again
  const story = stories.of(hash);
  stories.gone(hash, 'dead');
  let retried = smart.slowFound(hash); // never picked again for a day; reruns the Download when it's in memory
  const rerun = fromName || (fromDisk && fromDisk.body?.rerun !== false ? { user: accounts.userById(fromDisk.userId), body: fromDisk.body } : null);
  if (rerun) {
    retried = rerun.user ? await startSmartFor(rerun.user, { ...rerun.body, retry: true }, { background: true, story }).then(() => true, (e) => { console.warn(`[swarm] ${t.name}: ${e.message}`); return false; }) : false;
  }
  const why = quick ? 'no tracker knows a seeder and its peers don’t have it all' : `no seeders for ${Math.round((Date.now() - since) / 60e3)} min`;
  console.warn(`[swarm] removed ${t.name}: ${why}${retried ? '; looking for a release that has some' : ''}`);
  const ownerId = accounts.torrentRow(hash)?.user_id ?? accounts.userFromTags(t.tags);
  activity.record(SYSTEM, 'slow', `${String(t.name).slice(0, 200)} (no seeders)`, { user: accounts.userById(ownerId)?.email || 'Lilin', meta: story ? { job: story } : null });
  return true;
}
async function slowSwarmRound() {
  if (!QBIT_URL || swarmBusy) return;
  swarmBusy = true;
  try {
    let list;
    try { list = await qbit('/api/v2/torrents/info?filter=downloading'); }
    catch { swarmClock.down(); return; } // qBittorrent down: next round, and the waits start over once it's back
    const present = new Set();
    let line = null;
    if (list.length) {
      line = await qbit('/api/v2/transfer/info').catch(() => null);
      const wasOnline = swarmClock.since != null;
      const online = swarmClock.see({ info: line, torrents: list, tunnel: await tunnelState(TORRENT_VPN_STATUS) }) != null;
      if (online !== wasOnline) console.warn(online ? '[swarm] qBittorrent is back online: downloads are judged again from now' : '[swarm] qBittorrent is cut off (the torrent tunnel or the connection is down): no download is judged dead or slow until it’s back');
      // Cut off: nothing is dead or slow by its own fault, and a speed measured across the outage says nothing.
      if (!online) { for (const [hash, probe] of swarmProbes) if (probe !== 'done') swarmProbes.delete(hash); return; }
    }
    const lineUpSince = list.length ? await torrentLine.check() : Infinity;
    for (const t of list) {
      const hash = t.hash.toLowerCase();
      present.add(hash);
      if (deletingDownloads.has(hash)) continue;
      if (await deadSwarm(t, hash, lineUpSince)) continue;
      if (swarmProbes.get(hash) === 'done') continue;
      const need = smart.swarmNeed(hash);
      if (!need) { swarmProbes.set(hash, 'done'); continue; }
      if (t.state !== 'downloading' || !(t.dlspeed > 0)) continue; // metadata, stalled or queued: not yet
      const now = Date.now(), probe = swarmProbes.get(hash);
      if (!probe) { swarmProbes.set(hash, { first: now }); continue; }
      if (probe.at == null) { if (now - probe.first >= SWARM_SETTLE) Object.assign(probe, { at: now, bytes: t.downloaded }); continue; }
      if (now - probe.at < SWARM_WINDOW) continue;
      // The line was down during the measurement (or is now): that says nothing about the swarm. Measured again.
      if (lineUpSince > probe.at) { swarmProbes.set(hash, { first: now }); continue; }
      const speed = (t.downloaded - probe.bytes) / ((now - probe.at) / 1000);
      const rate = need.need / PLAY_MARGIN;
      line ??= await qbit('/api/v2/transfer/info').catch(() => null);
      const busy = line && line.dl_info_speed > LINE_ROOM;
      const tooSlow = speed < rate && t.progress < 0.6;
      const MB = (b) => (b / 1024 ** 2).toFixed(1);
      console.log(`[swarm] ${t.name}: ${need.seeders} seeders, guessed ${MB(need.guess)} MB/s, measured ${MB(speed)} MB/s, picture ${MB(rate)} MB/s${tooSlow ? busy ? ' (too slow, but the line is busy)' : '' : ', keeps up'}`);
      // Too slow while other downloads filled the line says nothing yet: measured again, a few times.
      const again = (probe.again || 0) + 1;
      swarmProbes.set(hash, tooSlow && busy && again <= SWARM_AGAIN ? { first: now, again } : 'done');
      if (!tooSlow || busy) continue;
      if (partialStreams.activeHashes().has(hash)) { console.log(`[swarm] ${t.name}: too slow, but someone is watching it: kept`); continue; }
      try { await removeDownloadWithFiles(t); } catch (e) { console.warn(`[swarm] couldn’t remove ${t.name}: ${e.message}`); continue; }
      const story = stories.of(hash);
      stories.gone(hash, 'slow', { speed: Number(MB(speed)), need: Number(MB(rate)) });
      const retried = smart.slowFound(hash);
      console.warn(`[swarm] removed ${t.name}: its swarm can’t keep up with the picture${retried ? '; looking for a release that can' : ''}`);
      const ownerId = accounts.torrentRow(hash)?.user_id ?? accounts.userFromTags(t.tags);
      activity.record(SYSTEM, 'slow', `${String(t.name).slice(0, 200)} (${MB(speed)} of ${MB(rate)} MB/s)`, { user: accounts.userById(ownerId)?.email || 'Lilin', meta: story ? { job: story } : null });
    }
    for (const hash of swarmProbes.keys()) if (!present.has(hash)) swarmProbes.delete(hash);
  } catch { /* qBittorrent down: next round */ }
  finally { swarmBusy = false; }
}
setInterval(() => slowSwarmRound(), 20e3).unref();

async function readRaw(req, limit, tooLarge = 'That file is too large for a .torrent.') {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, tooLarge);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const validHash = (h) => /^[a-f0-9]{40}$|^[a-f0-9]{64}$/i.test(h);

// Who a torrent is for: recorded when it was added through Lilin, or its lilin-u<id> tag.
// Torrents added straight in qBittorrent belong to the owner.
// Live TV picks (tv-picks.js) are nobody's.
const isPickTorrent = (t) => Boolean(tvPicks?.ownsHash(t.hash)) || String(t.tags || '').split(',').some((tag) => tag.trim() === TV_PICK_TAG);
// A first-time watch's spare release (cold-start.js) is nobody's until it takes over.
const RACE_TAG = 'lilin-race';
const isRaceTorrent = (t) => String(t.tags || '').split(',').some((tag) => tag.trim() === RACE_TAG);
// An owner's "Download without playing": the server's own download (startSmartFor forServer), nobody's.
const SERVER_TAG = 'lilin-server';
const isServerTorrent = (t) => String(t.tags || '').split(',').some((tag) => tag.trim() === SERVER_TAG);
const torrentOwner = (t) => accounts.torrentRow(t.hash)?.user_id ?? (isPickTorrent(t) || isRaceTorrent(t) || isServerTorrent(t) ? null : accounts.userFromTags(t.tags) ?? accounts.ownerUser()?.id ?? null);

// The user's own downloads; `all` (the owner only) lists everyone's, with whose each one is.
// An SVT Play copy in the shape of a torrent, so every client's download views just show it.
function svtDownloadView(job, user, all) {
  const mates = accounts.libraryMates(user.id);
  const mine = job.requesters.some((id) => mates.includes(id));
  if (!mine && !all) return null;
  const size = expectedSize(job);
  return {
    source: 'svt', hash: job.hash, svtPath: job.path, batchDone: job.batchDone || 0,
    mediaType: job.kind === 'series' ? 'tv' : 'movie', tmdbId: job.tmdbId || null, canonicalTitle: job.title,
    showKey: job.showKey || null, showId: job.showId || null, poster: job.poster || null, backdrop: job.backdrop || null,
    added: job.added, ready: false, hasVideo: true, files: [],
    episodes: job.kind === 'series' ? [{ season: job.season, episode: job.episode, progress: job.progress, available: false, libraryId: null }] : [],
    libraryIds: [], owner: all ? accounts.userById(job.requesters[0])?.name || null : undefined,
    mine, canManage: user.isOwner || mine, name: job.name, title: job.title, year: job.year || null,
    season: job.season ?? null, episode: job.episode ?? null,
    progress: job.progress, speed: job.speed || 0,
    eta: job.speed > 0 && size ? Math.max(0, Math.round((size - job.bytes) / job.speed)) : null,
    seeds: null, swarmSeeds: null, size,
    state: job.state, transferComplete: false, done: false, converting: false, subs: [], error: job.error || null,
  };
}

async function listDownloads(user, all = false) {
  const copies = (svtQueue?.list() || []).map((job) => svtDownloadView(job, user, all)).filter(Boolean);
  // A server without qBittorrent can still have SVT Play copies under way.
  const torrents = await qbit('/api/v2/torrents/info?sort=added_on&reverse=true').catch((e) => { if (copies.length) return []; throw e; });
  // The browser polls this every few seconds. Claim completed files before returning so the
  // next library refresh doesn't wait for the minute-long maintenance round.
  await claimCompletedTorrents(torrents);
  const names = new Map();
  const nameOf = (id) => {
    if (!names.has(id)) names.set(id, id == null ? null : accounts.userById(id)?.name || null);
    return names.get(id);
  };
  const mates = accounts.libraryMates(user.id); // a shared library shows the group's downloads too
  const owned = torrents.filter((t) => !isRaceTorrent(t)).map((t) => [t, torrentOwner(t), accounts.torrentRequesters(t.hash).some((id) => mates.includes(id))])
    .filter(([, owner, requested]) => all || mates.includes(owner) || requested);
  await scanLibrary();
  const library = new Map((libraryCache.items || []).map((i) => [accounts.mediaKey(i.full), i]));
  const mine = accounts.libraryOf(user.id);
  const moves = await moveQueueStatus(torrents).catch(() => new Map());
  const transfers = await Promise.all(owned.map(async ([t, owner, requested]) => {
    let files = [], filesKnown = false;
    try { files = await torrentFileMetadata(t); filesKnown = true; } catch { /* Keep the download visible while qBittorrent refreshes metadata. */ }
    const videos = files.filter((f) => f.priority !== 0 && isVideo(f.name));
    let parsed = torrentIdentity(t.name);
    if (parsed.season == null && videos.length) {
      const first = parseName(path.basename(videos[0].name), { file: true });
      if (first.season != null) parsed = { ...parsed, ...first };
    }
    const film = shows.filmDownload(t.hash), show = shows.showDownload(t.hash);
    const cachedShow = shows.knownShow(parsed.title, parsed.year), cachedFilm = shows.knownFilm(null, parsed.title, parsed.year);
    const mediaType = film ? 'movie' : show || parsed.season != null || cachedShow ? 'tv' : cachedFilm?.id || parsed.year ? 'movie' : null;
    const art = film ? mapTitle(film, 'movie') : show ? mapTitle(show, 'tv') : mediaType === 'tv' ? cachedShow : cachedFilm;
    const tmdbId = film?.id || show?.id || art?.id || null;
    const canonicalTitle = art?.title || parsed.title;
    const showKey = mediaType === 'tv' ? shows.showKey(canonicalTitle) : null;
    const streamable = PARTIAL_ENABLED && filesKnown && videos.length > 0 && STREAMABLE_TORRENT.test(t.state || '');
    // playhead's pieces count too (a first-time watch's start often comes from it, cold-start.js).
    const states = streamable && t.progress < 1 ? mergeStates(await torrentPieceStates(t.hash), partialStreams.assistOwn(t.hash)) : null;
    const safeFiles = await Promise.all(videos.map(async (f) => {
      let full = null;
      try { full = torrentFilePath(t, f); } catch { /* Invalid metadata cannot become playable. */ }
      const key = full && accounts.mediaKey(full);
      const item = key && mine.has(key) && library.get(key);
      return { name: path.basename(f.name.replace(/\\/g, '/')), size: f.size || 0, progress: f.progress || 0,
        available: await downloadAvailable(t, f), started: fileStarted(f, states), startState: fileStartState(f, states),
        index: f.index ?? files.indexOf(f), mediaKey: key || null,
        libraryId: item?.id || null };
    }));
    const episodes = [];
    const animeCtx = mediaType === 'tv' ? anime.contextForTitle(canonicalTitle) : null;
    // TMDB episode names, so Play now's player heading says "Season 1, Episode 1: A Shadow of the Past".
    const tmdbFn = TMDB_TOKEN || TMDB_KEY ? tmdb : null;
    const episodeNameOf = (s, e) => (mediaType === 'tv' && tmdbId ? shows.episodeNameById(tmdbId, s, e, tmdbFn) : null);
    for (let i = 0; i < videos.length; i++) {
      // The file's own name first: a batch's folder ("Show - 001 ~ 170") isn't this file's episode.
      const base = safeFiles[i].name;
      const placed = animeCtx && anime.resolve(anime.parseAnimeName(base, { file: true }), animeCtx);
      const fileSeason = parseName(base, { file: true }).season ?? parseName(videos[i].name).season ?? parsed.season;
      const own = season.episodesIn(base, fileSeason);
      let list = placed?.length ? placed : (own.length ? own : season.episodesIn(videos[i].name, fileSeason)).map((episode) => ({ season: fileSeason, episode }));
      // A pack's files numbered only by position ("01. Angel Beats! (2010) [BD].mkv"): read the way cold starts do.
      if (!list.length && videos.length > 1) list = season.packFileEpisodes(videos[i].name, fileSeason ?? 1, animeCtx).map((episode) => ({ season: fileSeason ?? 1, episode }));
      for (const { season: s, episode } of list) {
        episodes.push({ season: s, episode, progress: safeFiles[i].progress,
          available: safeFiles[i].available, started: safeFiles[i].started, libraryId: safeFiles[i].libraryId,
          fileIndex: safeFiles[i].index, mediaKey: safeFiles[i].mediaKey, episodeName: episodeNameOf(s, episode) });
      }
    }
    const packFiles = files.filter((f) => isVideo(f.name)).length;
    const primary = safeFiles.toSorted((a, b) => b.size - a.size)[0];
    const selected = files.filter((f) => f.priority !== 0);
    const verifiedComplete = t.progress >= 1 && selected.length > 0 && (await Promise.all(selected.map((f) => downloadAvailable(t, f)))).every(Boolean);
    return {
    hash: t.hash,
    mediaType, tmdbId, canonicalTitle, showKey,
    showId: mediaType === 'tv' ? tmdbId ? `tv-${tmdbId}` : `name-${showKey}${parsed.year ? `-${parsed.year}` : ''}` : null,
    poster: art?.poster || null, backdrop: art?.backdrop || null,
    added: t.added_on ? t.added_on * 1000 : accounts.torrentRow(t.hash)?.added_at || null,
    ready: Boolean(primary?.available), hasVideo: filesKnown ? videos.length > 0 : null, files: safeFiles, episodes,
    canPlayNow: streamable,
    packFiles, skippedFiles: packFiles - videos.length, dualAudio: isDualAudio(t.name),
    others: accounts.torrentWanters(t.hash).some((id) => id !== user.id),
    // A season upgrade (Upgrade quality): how many of the old episodes are swapped for this download's so far.
    upgrade: ((u) => (u ? { season: u.season, total: u.total || u.old.length, swapped: (u.swapped || []).length, quality: upgradeQuality(t.name) } : null))(upgrades.get(String(t.hash).toLowerCase())),
    libraryIds: [...new Set(safeFiles.map((f) => f.libraryId).filter(Boolean))],
    owner: all ? nameOf(owner) : undefined,
    mine: mates.includes(owner) || requested,
    canManage: user.isOwner || mates.includes(owner),
    name: t.name,
    ...parsed,
    episodeName: parsed.episode != null ? episodeNameOf(parsed.season, parsed.episode) : null,
    progress: t.progress,
    speed: t.dlspeed,
    eta: t.eta >= 8640000 ? null : t.eta,
    // Seeders this transfer is connected to, and how many the trackers report in the whole swarm (null when unknown).
    seeds: Number.isFinite(t.num_seeds) ? t.num_seeds : null,
    swarmSeeds: Number.isFinite(t.num_complete) && t.num_complete >= 0 ? t.num_complete : null,
    size: t.size,
    // Stopped by Lilin so an earlier episode downloads first: waiting its turn, not paused.
    state: /^(paused|stopped)/.test(t.state || '') && partialStreams.steppedBack(t.hash) ? 'downloading' // playhead goes first (partial-stream.js)
      : episodeOrder.get(t.hash.toLowerCase())?.held && /^(paused|stopped)/.test(t.state || '') ? 'queuedDL' : t.state,
    transferComplete: t.progress >= 1,
    done: Boolean(verifiedComplete),
    move: moves.get(t.hash) || null, // finished, on its way into the library (move-queue.js)
    converting: convertingIn(t),
    convertPercent: convertPercentIn(t),
    subs: subtitles.subtitleWants(t.hash),
    };
  }));
  return [...copies, ...transfers];
}

// True while the converter is making the MP4 copy of a video from this download.
function convertingIn(t) {
  const file = converter.convertingFile();
  if (!file || !converter.needsConversion(file) || !t.content_path) return false;
  return samePath(file, t.content_path) || isInside(file, t.content_path);
}

// How far along that MP4 copy is, or null.
function convertPercentOf(file) {
  const job = file && converter.jobFiles().active.find((j) => samePath(j.file, file));
  return job && Number.isFinite(job.slot?.percent) ? job.slot.percent : null;
}
function convertPercentIn(t) {
  if (!convertingIn(t)) return null;
  return convertPercentOf(converter.convertingFile());
}

async function downloadSource(hash) {
  if (!validHash(hash)) throw new HttpError(400, 'Invalid download.');
  const [info] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
  if (!info) throw new HttpError(404, 'That download no longer exists.');
  const files = await torrentFileMetadata(info, { fresh: true });
  const video = files
    .filter((f) => f.priority !== 0 && isVideo(f.name))
    .sort((a, b) => b.size - a.size)[0];
  if (!video) throw new HttpError(404, 'This download has no playable video file.');
  if (!(video.progress >= 1) || BUSY_STATES.test(info.state || '')) throw new HttpError(409, 'This video hasn’t finished downloading yet.');
  let full = torrentFilePath(info, video);
  if (!fileExists(full)) full = torrentLivePath(info, video); // finished, not yet moved off the scratch drive
  if (!fileExists(full)) throw new HttpError(409, 'The downloaded video is missing. Retry the download to check its files.');
  return full;
}
const downloadPath = async (hash) => converter.preferConverted(await downloadSource(hash));

async function sourceFile(kind, id) {
  if (kind === 'lib') return librarySource(String(id));
  if (kind === 'dl') {
    if (!validHash(String(id))) throw new HttpError(400, 'Invalid download.');
    return downloadSource(String(id));
  }
  throw new HttpError(400, 'Unknown media type.');
}
// Where a video's subtitles are kept and what they're looked up by. A Play now video (still downloading) keeps them
// where the finished file will be, so they're already beside it once the download completes; its OpenSubtitles hash
// comes from the file as it is now (the first and last pieces arrive first).
// The forced track (only the lines spoken in another language, and signs) the player shows while
// subtitles are off: a "<video>.<lang>.forced.srt" beside the video, or the video's own forced track,
// saved beside it the first time. English first, then the server's language. { lang, url } or null.
const FORCED_LANGS = () => [...new Set(['en', currentLanguage()])];
async function forcedFor(kind, id, file) {
  const url = (lang) => ({ lang, url: `/api/subs/file/${kind}/${encodeURIComponent(id)}/${lang}.forced.vtt` });
  for (const lang of FORCED_LANGS()) if (subtitles.forcedSidecar(file, lang)) return url(lang);
  for (const lang of FORCED_LANGS()) {
    const job = subsync.saveForcedTrack(file, lang, subtitles.forcedSidecarPath(file, lang)).catch(() => null);
    // A big file takes a while to read: this time the player goes on without it, next time it's there.
    const saved = await Promise.race([job, new Promise((r) => { setTimeout(() => r(null), 5000).unref?.(); })]);
    if (saved) return url(lang);
  }
  return null;
}
async function subsTarget(user, kind, id) {
  if (kind === 'part') {
    const partId = resolvePartId(String(id || ''));
    if (user) await partialAccess(user, partId);
    let entry;
    try { entry = await partialStreams.entry(partId); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
    const file = entry.finalFile || entry.file;
    // Partial until the whole file has arrived where it's kept (it's moved off the scratch drive when it finishes).
    const partial = !partialStreams.status(entry).done || !fileExists(file);
    return { file, info: { ...infoFor(file), hashFile: partial ? entry.file : file, growing: partial }, partial };
  }
  const file = converter.preferConverted(await sourceFile(kind, id));
  return { file, info: infoFor(file), partial: false };
}
// Whether a video carries its own text subtitle track (what a phone player could show).
async function hasTextSubs(file) {
  try {
    const out = await new Promise((resolve, reject) => execFile(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-select_streams', 's',
      '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file], { timeout: 15000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
    return /\b(mov_text|subrip|ass|ssa|webvtt)\b/.test(out);
  } catch { return false; }
}
// What a travel copy is made from: the original (all audio tracks), with the subtitles saved beside it
// or beside its MP4 copy.
// users: the copy is being made for them now, so subtitles that aren't saved yet are fetched first. A film that landed
// a minute ago has none, and the copy would go on the plane without them (ebi 2026-12-22).
async function travelSource(kind, id, { dub = false, users = null } = {}) {
  const source = await sourceFile(kind, id);
  const served = converter.preferConverted(source);
  if (users) await travelSubtitles(source, served, users);
  const langs = [...new Set([...subtitles.localLanguages(source), ...subtitles.localLanguages(served)])];
  const subs = langs.map((lang) => ({ lang, read: () => subtitles.readSubtitle(subtitles.findSidecar(source, lang) ? source : served, lang, { dub }) }));
  return { source, subs };
}
// Each person's subtitle language (English when they haven't picked one), and English for anime, which is drawn into the
// picture. Best effort and never longer than TRAVEL_SUBS_MS: none online, or today's limit used up, means a copy without.
const TRAVEL_SUBS_MS = 2 * 60_000;
async function travelSubtitles(source, served, users) {
  if (!fileExists(served)) return; // deleted since it was asked for: making the copy says so, there's nothing to fetch
  const info = infoFor(served);
  const langs = new Set(users.map((id) => accounts.userById(id)?.settings?.subLang || 'en').filter(subtitles.validLang));
  if (anime.contextForTitle(info.title)) langs.add('en');
  const have = new Set([...subtitles.localLanguages(source), ...subtitles.localLanguages(served)]);
  const missing = [...langs].filter((lang) => !have.has(lang));
  let late = false;
  const fetching = Promise.all([...langs].map(async (lang) => {
    if (missing.includes(lang)) {
      await subtitles.ensureSubtitle(served, info, lang, { patient: true })
        .catch((e) => console.log(`[travel] ${path.basename(served)}: no ${lang} subtitles (${e.message})`));
    }
    // Fresh ones are lined up with the sound right after (subsync.js): the copy keeps whatever timing it gets now, for good.
    const srt = subtitles.findSidecar(source, lang) || subtitles.findSidecar(served, lang);
    while (srt && !late && ['queued', 'syncing'].includes(subsync.stateOf(srt).state)) await new Promise((r) => setTimeout(r, 1000));
  }));
  let timer;
  await Promise.race([fetching, new Promise((r) => { timer = setTimeout(r, TRAVEL_SUBS_MS); })]);
  clearTimeout(timer); late = true;
}
// Phone copies asked for while the episode was still downloading (travel.js travel_wait): once the episode is in the
// person's library and finished (not a file qBittorrent is still writing), the real copy is asked for and the wait goes.
var travelWaitTimer = null, travelWaitRunning = false; // var: invalidateLibrary can run before this line
function kickTravelWaits(delay = 15_000) {
  if (travelWaitTimer) return;
  travelWaitTimer = setTimeout(() => { travelWaitTimer = null; resolveTravelWaits().catch((err) => console.warn(`[travel] waits: ${err.message}`)); }, delay);
  travelWaitTimer.unref?.();
}
async function resolveTravelWaits() {
  if (travelWaitRunning) return;
  const waits = travel.allWaits();
  if (!waits.length) return;
  travelWaitRunning = true;
  try {
    const items = await scanLibrary();
    const touched = new Set();
    for (const w of waits) {
      const user = accounts.userById(w.user_id);
      if (!user) { travel.dropWait(w); continue; }
      if (w.season === -1) { // a film: a finished copy of it that this person can see
        const visible = (await libraryVisibleItems(items, user)) || [];
        const films = visible.filter((i) => i.season == null);
        const ids = films.length ? await shows.filmInfo(films.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), null) : new Map();
        const file = films.filter((i) => Number(ids.get(i.id)?.tmdbId) === Number(w.tmdb_id) && !ids.get(i.id)?.movieAmbiguous)
          .sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0))[0];
        if (!file) continue;
        try {
          await travel.request(w.user_id, [{ kind: 'lib', id: file.id, title: w.title, wait: w, dub: wantsDub(user, infoFor(file.full || '')?.title) }], w.quality);
          travel.dropWait(w);
          touched.add(w.user_id);
        } catch (err) { console.warn(`[travel] wait for ${w.title}: ${err.message}`); }
        continue;
      }
      const have = await haveEpisodes(w.show, w.season, user, null, { tmdbId: w.tmdb_id });
      if (!have.has(w.episode) || have.queued.has(w.episode)) continue;
      const file = ((await libraryVisibleItems(items, user)) || [])
        .find((i) => i.season === w.season && i.episode === w.episode && ofShowItem(i, w.show, w.tmdb_id));
      if (!file) continue;
      try {
        await travel.request(w.user_id, [{ kind: 'lib', id: file.id, title: w.title, wait: w, dub: wantsDub(user, infoFor(file.full || '')?.title) }], w.quality);
        travel.dropWait(w);
        touched.add(w.user_id);
      } catch (err) { console.warn(`[travel] wait for ${w.title}: ${err.message}`); }
    }
    for (const userId of touched) live.publish('travel', { audience: 'user', userId });
    await tellFailedWaits();
  } finally { travelWaitRunning = false; }
}
setInterval(() => kickTravelWaits(0), 3 * 60_000).unref();
// How each waiting copy's download is going (travel-waits.js). Kept for a few seconds: the phone list asks while it's open.
const waitSeen = new Map(); // "user|wait id" -> when a download for it was last around
const waitSweepStart = Date.now();
async function waitDownloads(row, torrents) {
  const mine = [];
  for (const t of torrents) {
    const known = row.season === -1 ? shows.filmDownload(t.hash) : shows.showDownload(t.hash);
    if (!row.tmdb_id || Number(known?.id) !== Number(row.tmdb_id)) continue;
    if (row.season === -1) { mine.push({ progress: Number(t.progress) || 0, eta: t.eta, speed: t.dlspeed, state: t.state }); continue; }
    const files = await torrentFileMetadata(t).catch(() => []);
    const ctx = anime.contextForTitle(known.name || known.title || '');
    const f = files.find((x) => x.priority !== 0 && isVideo(x.name) && packFileEpisodes(x.name, row.season, ctx).includes(row.episode));
    // No file list yet (still asking peers): on its way when the name says so.
    if (f || (!files.length && season.episodesIn(t.name, row.season, ctx).includes(row.episode))) {
      mine.push({ progress: Number(f?.progress) || 0, eta: t.eta, speed: t.dlspeed, state: t.state });
    }
  }
  if (!mine.length) { // SVT Play downloads aren't torrents
    const name = shows.showKey(String(row.title).replace(/ (\(\d{4}\)|S\d+ E\d+)$/, ''));
    for (const j of svtQueue?.list() || []) {
      if (name && !/^(error|paused)/i.test(j.state || '') && shows.showKey(j.name || '').startsWith(name)) mine.push({ progress: Number(j.progress) || 0, eta: j.eta, speed: j.speed, state: '' });
    }
  }
  return mine;
}
// Nobody should find out at the gate: a download that isn't coming is said once.
async function tellFailedWaits() {
  const untold = travel.allWaits().filter((w) => !w.told);
  for (const userId of new Set(untold.map((w) => w.user_id))) {
    for (const item of await travelWaitItems(userId)) {
      const row = item.state === 'failed' && untold.find((w) => w.user_id === userId && TravelStore.waitId(w) === item.id && w.quality === item.quality);
      if (!row) continue;
      travel.toldWait(row);
      notify([userId], 'download', { title: 'Your phone copy is stuck', body: `${row.title} couldn’t be downloaded. Open Lilin to try again.`, url: '/?travel=1#library', tag: `travel-wait-${item.id}` });
      live.publish('travel', { audience: 'user', userId });
    }
  }
}
async function travelWaitItems(userId) {
  const rows = travel.waitsFor(userId);
  if (!rows.length) return [];
  let torrents = null;
  try { torrents = torrentInventory.items && Date.now() - torrentInventory.at < 5000 ? torrentInventory.items : await qbit('/api/v2/torrents/info'); } catch { /* qBittorrent is away: plain "waiting" */ }
  return Promise.all(rows.map(async (row) => {
    const item = travelWaitItem(row), key = `${userId}|${item.id}`;
    if (!torrents) return item;
    const downloads = await waitDownloads(row, torrents).catch(() => []);
    if (downloads.length) waitSeen.set(key, Date.now());
    return { ...item, ...waitProgress(downloads, { askedAt: row.requested_at, seenAt: waitSeen.get(key), startedAt: waitSweepStart }) };
  }));
}
// "Severance S01 E03" → that episode's name, from the show cache: a copy can outlive its file in the library.
function travelEpisodeName(title, wait = null) {
  const m = /^(.+?) S(\d+) E(\d+)$/.exec(title || '');
  if (!m) return null;
  return (wait?.tmdbId && shows.episodeNameById(wait.tmdbId, Number(m[2]), Number(m[3]), TMDB_TOKEN || TMDB_KEY ? tmdb : null))
    || shows.knownShowNamed(m[1])?.episodes?.[Number(m[2])]?.[Number(m[3])]?.name || null;
}
const travelWaitItem = (row) => ({ kind: 'wait', id: TravelStore.waitId(row), fromWait: TravelStore.waitRef(row), quality: row.quality, label: TRAVEL_QUALITIES[row.quality]?.label || row.quality,
  title: row.title, episodeName: travelEpisodeName(row.title, TravelStore.waitRef(row)), requestedAt: row.requested_at, downloadedAt: null, duration: null, estimate: null, state: 'waiting', url: null, fetch: waitFetch(row) });
const travelItems = async (userId) => [...await travelWaitItems(userId), ...travel.rowsFor(userId).map(travelItem)];
const travelUrl = (row) => `/api/travel/file/${row.copy_key}/${encodeURIComponent(travelName(row.title, row.quality))}`;
function travelItem(row) {
  const copy = travel.copyState(row.copy_key);
  return { kind: row.kind, id: row.media_id, quality: row.quality, label: TRAVEL_QUALITIES[row.quality]?.label || row.quality,
    title: row.title, episodeName: travelEpisodeName(row.title, row.wait_ref ? JSON.parse(row.wait_ref) : null), requestedAt: row.requested_at, downloadedAt: row.downloaded_at ?? null, duration: row.duration ?? null, dub: Boolean(row.dub),
    key: row.copy_key, fromWait: row.wait_ref ? JSON.parse(row.wait_ref) : null, estimate: estimateBytes(row.duration, row.quality, row.audio), ...copy, url: copy.state === 'ready' ? travelUrl(row) : null,
    saveUrl: copy.state === 'ready' ? saveLink(row.user_id, `t-${row.copy_key}`, travelName(row.title, row.quality)) : null };
}
const attachment = (name) => `attachment; filename="${String(name).replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

// ---------- signed stream links ----------
// AirPlay and Chromecast hand the video URL to the TV, which fetches it itself and can't
// sign in to Cloudflare Access. /play/ links carry an expiring signature instead, so only
// that one file can be fetched, and only for a limited time.
const PLAY_LINK_HOURS = 12;
const streamSecret = (() => {
  if (process.env.STREAM_SECRET) return process.env.STREAM_SECRET;
  const file = path.join(DATA_DIR, '.lilin-secret');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* first run */ }
  const secret = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(file, secret, { mode: 0o600 }); } catch { /* links then only last until restart */ }
  return secret;
})();
const signPlay = (kind, id, variant, exp) => crypto.createHmac('sha256', streamSecret)
  .update(`${kind}|${id}|${variant}|${exp}`).digest('base64url').slice(0, 32);

// variant "browser" = the copy with browser-friendly audio (H.264 video if the file is HEVC and an H.264
// copy exists); "browser-hevc" = the same for a browser that plays HEVC, which keeps the HEVC file;
// "tv" = original audio for TVs.
const BROWSER_VARIANTS = ['browser', 'browser-hevc'];
// "phone1080" / "phone720" / "phone480" (+ "-a<stream>" for a chosen audio track): a live, lighter HLS stream made from
// the best file there is (phone-stream.js). The file itself is never changed.
// "-s<lang>" draws that language's subtitles into the picture: casting (AirPlay, Chromecast) can't carry the page's own
// subtitle tracks, so a TV gets them burned in (tvLink).
// "phonecopy" / "phonehd": the live streams a computer's browser gets in place of a browser copy (LIVE_BROWSER_STREAMS,
// see liveChoice): the picture as it is with the sound made live, or H.264 up to 1080p. Same engine, same limits.
// "-d<lang>" = the captions written for the dub being heard, "-f<lang>" = only the foreign lines (the forced track).
const PHONE_VARIANT = /^phone(1080|720|480|copy|hd)(?:-a(\d{1,5}))?(?:-([sdf][a-z]{2,3}(?:-[a-z]{2})?))?$/;
// Each server process has its own folder: during a live update (supervisor.js) the old process may still be
// making pieces for the same play links. Folders of processes that are gone (and the old flat layout) go.
const PHONE_ROOT = path.join(CACHE_DIR, 'phone');
try {
  for (const name of fs.readdirSync(PHONE_ROOT)) {
    let live = false;
    if (/^\d+$/.test(name) && Number(name) !== process.pid) { try { process.kill(Number(name), 0); live = true; } catch { /* gone */ } }
    if (!live) fs.rmSync(path.join(PHONE_ROOT, name), { recursive: true, force: true });
  }
} catch { /* no folder yet */ }
const phoneStreams = new PhoneStreams({ dir: path.join(PHONE_ROOT, String(process.pid)) });
// Stepping back for a new server process: live streams (and Play now's engine) move to the new one when the
// player asks for its next piece there. Pieces already being waited for get a moment to arrive first.
lifecycle.onDrain(() => phoneStreams.close(), { afterMs: 20_000 });
// Play now: the same live stream, from a video qBittorrent is still downloading (partial-stream.js).
const PARTIAL_ENABLED = !/^(0|off|false|no)$/i.test(process.env.PARTIAL_STREAMS || '') && Boolean(QBIT_URL);
// playhead next to qBittorrent for Play now (src/playhead.js): PLAY_NOW_ENGINE=qbit turns it off.
const PLAY_NOW_ENGINE = (process.env.PLAY_NOW_ENGINE || 'auto').trim().toLowerCase();
let playheadInstall = null;
const playhead = PARTIAL_ENABLED && PLAY_NOW_ENGINE !== 'qbit'
  ? new PlayheadService({
    canStart: () => !lifecycle.isPaused(),
    bin: () => (playheadInstall ||= ensurePlayhead({ dataDir: DATA_DIR }).catch((error) => { playheadInstall = null; throw error; })),
    binding: () => playheadBinding({ qbit }),
    dataDir: DATA_DIR,
    cacheDir: path.join(CACHE_DIR, 'playhead'),
    dns: (process.env.PLAYHEAD_DNS || '').split(/[,\s]+/).filter(Boolean),
  })
  : null;
if (playhead) process.on('exit', () => playhead.stop());
if (playhead) lifecycle.onDrain(() => playhead.stop(), { afterMs: 20_000 });
const partMemory = new PartMemory(path.join(DATA_DIR, '.lilin-part-memory.json'));
const partialStreams = new PartialStreams({
  memory: partMemory,
  holdsFile: path.join(DATA_DIR, '.lilin-play-holds.json'),
  assist: playhead,
  exportTorrent: async (hash) => Buffer.from(await (await qbitRequest(`/api/v2/torrents/export?hash=${hash}`)).arrayBuffer()),
  peersOf: async (hash) => Object.keys((await qbit(`/api/v2/sync/torrentPeers?hash=${hash}&rid=0`))?.peers || {}).slice(0, 80),
  trackersOf: async (hash) => (await qbit(`/api/v2/torrents/trackers?hash=${hash}`) || []).map((t) => t.url).filter((u) => /^(udp|http):\/\//i.test(u)),
  qbit,
  post: (endpoint, body) => qbitRequest(endpoint, { method: 'POST', body }).then(() => torrentFilesCache.clear()),
  filePath: (t, f) => torrentLivePath(t, f),
  finalPath: (t, f) => torrentFilePath(t, f),
  isVideo: (name) => isVideo(name),
  pause: (hash) => setPaused(hash, true),
  start: async (hash) => {
    const held = episodeOrder.get(hash);
    if (held?.held) { held.held = false; saveEpisodeOrder(); }
    await setPaused(hash, false);
    torrentInventory.at = 0;
  },
});
const STREAMABLE_TORRENT = /^(?!error$|missingFiles$|checking|moving$|metaDL$|forcedMetaDL$|allocating$)/;

// ---- first-time watches (cold-start.js) ----
// Someone pressed Download on a film or one episode: it downloads for watching from the start, spare releases stand
// by in case the pick can't deliver, and background downloads wait while it starts. A Play now key whose download
// was swapped for a spare keeps working: it leads to the new one (a player already polling it just carries on).
// (Kept in partMemory, so a reload doesn't lose them: dino 12-16's Tropic Thunder swapped to a spare at 18:21, and after
// the 18:37 reload his player's status polls asked about the old, removed download and never heard the film was done.)
function resolvePartId(id) {
  for (let i = 0; i < 5; i++) {
    const next = partMemory.alias(id);
    if (!next) break;
    id = next;
  }
  return id;
}
// hash -> when: the episodes after one someone started watching (cold-start follow-ups and keep-ahead). Saved so a reload
// doesn't forget them: they're what gets held back while someone's video stalls (nona 12-20: a keep-ahead pack kept
// writing at full speed through her stalls after a reload).
const FOLLOW_FILE = path.join(DATA_DIR, '.lilin-follow-ups.json');
const followUps = new Map((() => { try { return Object.entries(JSON.parse(fs.readFileSync(FOLLOW_FILE, 'utf8'))); } catch { return []; } })());
const saveFollowUps = () => { try { writeStateFile(FOLLOW_FILE, JSON.stringify(Object.fromEntries(followUps))); } catch (e) { console.warn(`[cold] ${e.message}`); } };
function addFollowUp(hash) { if (hash) { followUps.set(String(hash).toLowerCase(), Date.now()); saveFollowUps(); } }
// Part of a pack (SEASON_WINDOW_EPISODES): only as far ahead as the window, not a binge's worth that may never be watched.
const FOLLOW_EPISODES = SEASON_WINDOW > 0 ? Math.max(KEEP_AHEAD, SEASON_WINDOW - 1) : 24;
// The file someone will watch: the film's main video, or the episode's.
function coldFile(c, t, files) {
  const videos = files.map((f, i) => ({ ...f, index: f.index ?? i })).filter((f) => f.priority !== 0 && isVideo(f.name));
  if (!videos.length) return null;
  if (c.kind === 'episode') {
    const ctx = c.title ? anime.contextForTitle(c.title) : null;
    const hit = videos.find((f) => packFileEpisodes(f.name, c.season, ctx).includes(c.episode))
      || (!c.pack && videos.find((f) => season.episodesIn(f.name, c.season).includes(c.episode)));
    if (hit) return hit.index;
    if (videos.length > 1) return null;
  }
  return videos.toSorted((a, b) => b.size - a.size)[0].index;
}
// One episode watched from a pack: the episodes after it in the pack (this season, up to FOLLOW_EPISODES) are switched
// on, so they come next, in order (episode-order.js), before anything else is searched for.
async function followPack(c, user, show) {
  const files = await qbit(`/api/v2/torrents/files?hash=${c.hash}`);
  if (!Array.isArray(files) || !files.length) return;
  const ctx = anime.contextForTitle(show.name || c.title || '');
  const have = await haveEpisodes(shows.showKey(show.name || c.title || ''), c.season, user, ctx, { tmdbId: show.id || null });
  const on = [];
  files.forEach((f, i) => {
    if (f.priority !== 0 || !isVideo(f.name)) return;
    const eps = packFileEpisodes(f.name, c.season, ctx);
    if (eps.length && eps.every((e) => e > c.episode && e <= c.episode + FOLLOW_EPISODES && !have.has(e))) on.push(f.index ?? i);
  });
  if (!on.length) return;
  await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash: c.hash, id: on.join('|'), priority: '1' }) });
  torrentFilesCache.delete(c.hash);
  torrentInventory.at = 0;
  if (!episodeOrder.has(c.hash)) orderEpisodes(c.hash, shows.showKey(show.name || c.title || ''), c.season);
  console.log(`[cold] ${show.name || c.title} S${String(c.season).padStart(2, '0')}: ${on.length} more episode(s) of ${c.name} switched on`);
}
// A 4K (or 1440p) episode fetched ahead for someone (a follow-up) that comes down slower than an episode plays: at
// its average speed the rest won't be here within LIGHT_WITHIN, so pressing Play on it would buffer. A 1080p copy of
// that episode comes too (another version: the 4K still plays once it's whole, the 1080p meanwhile). Oliver 12-20:
// "the same thing happens for the next episode and so on". Once per download; single episodes only (a pack's files
// share one speed and a 1080p pack is what the follow-up would have fetched anyway).
const LIGHT_WITHIN = 45 * 60;   // s: about an episode
const LIGHT_AFTER = 5 * 60;     // s of downloading before its speed counts
const lightened = new Set();
async function lightFollowUps() {
  if (!followUps.size || !QBIT_URL) return;
  const list = await qbit(`/api/v2/torrents/info?hashes=${[...followUps.keys()].join('|')}`).catch(() => []);
  for (const t of list) {
    const hash = String(t.hash).toLowerCase();
    if (lightened.has(hash) || t.progress >= 1 || /^(paused|stopped|error|missingFiles)/.test(t.state || '')) continue;
    const p = parseName(t.name, { file: false });
    if (!['2160p', '1440p'].includes(versions.qualityOf(t.name)) || p.season == null || p.episode == null) continue;
    const active = Number(t.time_active) || 0;
    if (active < LIGHT_AFTER) continue;
    const speed = (Number(t.downloaded) || 0) / active;
    const left = (Number(t.size) || 0) * (1 - (Number(t.progress) || 0));
    if (speed > 0 && left / speed <= LIGHT_WITHIN) continue;
    const show = shows.showDownload(t.hash);
    const user = accounts.userById(accounts.torrentRow(t.hash)?.user_id);
    if (!show?.id || !user?.canDownload) continue;
    lightened.add(hash);
    const ep = `S${String(p.season).padStart(2, '0')}E${String(p.episode).padStart(2, '0')}`;
    console.log(`[cold] ${show.name || p.title} ${ep}: ${t.name} comes at ${(speed / 1024 ** 2).toFixed(1)} MB/s, ${Math.round(left / Math.max(speed, 1) / 60)} min to go; a 1080p copy comes too`);
    startSmartFor(user, { type: 'tv', tmdbId: show.id, season: p.season, episodes: [p.episode], screen: 'hd', quality: '1080p' },
      { background: true, onAdded: addFollowUp, besides: hash })
      .catch((e) => console.warn(`[cold] ${show.name || p.title} ${ep}: no 1080p copy (${e.message})`));
  }
}
setInterval(() => { lightFollowUps().catch((e) => console.warn(`[cold] lighter copies: ${e.message}`)); }, 60_000).unref();
// A film's Best Quality copy, too heavy for a first watch (smart-download.js, betterCopy): downloaded in the background
// as another version of the film (versions.js) once the quick copy plays well.
async function betterCopyFollows(c, user) {
  if (!c.better || !user?.canDownload) return;
  const link = c.better.magnet || await torrents.magnetFor1337x(c.better.ref).catch(() => null);
  const hash = accounts.magnetHash(link);
  if (!hash || hash === c.hash) return;
  const film = shows.filmDownload(c.hash);
  const added = await addDownload({ link, user, name: c.better.name, film, mediaType: 'movie' });
  if (added?.hash) addFollowUp(added.hash);
  console.log(`[cold] ${c.title || c.name}: the better copy follows in the background (${c.better.name})`);
}
const coldStarts = PARTIAL_ENABLED ? new ColdStarts({
  info: async (hashes) => new Map((await qbit(`/api/v2/torrents/info?hashes=${hashes.join('|')}`)).map((t) => [t.hash.toLowerCase(), t])),
  files: async (t) => (/metaDL/i.test(t.state || '') ? [] : torrentFileMetadata(t)),
  pickFile: coldFile,
  fake: (files) => fakeRelease(files),
  partial: partialStreams,
  addSpare: async (c, r) => {
    const user = accounts.userById(c.userId);
    const link = r.magnet || await torrents.magnetFor1337x(r.ref).catch(() => null);
    const hash = accounts.magnetHash(link);
    if (!user || !hash || hash === c.hash) return null;
    const [here] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
    if (here) return null; // someone has it already: not a spare
    const film = shows.filmDownload(c.hash), show = shows.showDownload(c.hash);
    await addDownload({ link, user, name: r.name, film, show, mediaType: c.kind === 'movie' ? 'movie' : 'tv', spare: true });
    return { hash, name: r.name, link, ref: r.magnet ? null : r.ref || null, uploader: smart.uploaderOf(r) };
  },
  startSpare: (hash) => setPaused(hash, false),
  stopSpare: (hash) => setPaused(hash, true),
  kick: async (hash) => { await setPaused(hash, true); await new Promise((r) => setTimeout(r, 500)); await setPaused(hash, false); },
  prepareSpare: async (hash, files, index) => {
    const off = files.map((f, i) => f.index ?? i).filter((i) => i !== index && files.find((f, j) => (f.index ?? j) === i).priority !== 0);
    if (off.length) await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash, id: off.join('|'), priority: '0' }) });
    torrentFilesCache.delete(hash);
  },
  swap: async (c, spare, why) => {
    const user = accounts.userById(c.userId);
    const [neu] = await qbit(`/api/v2/torrents/info?hashes=${spare.hash}`);
    if (!user || !neu) return false;
    const [old] = await qbit(`/api/v2/torrents/info?hashes=${c.hash}`);
    const tags = (tag) => new URLSearchParams({ hashes: spare.hash, tags: tag });
    await qbitRequest('/api/v2/torrents/removeTags', { method: 'POST', body: tags(RACE_TAG) });
    await qbitRequest('/api/v2/torrents/addTags', { method: 'POST', body: tags(accounts.tagFor(user.id)) });
    accounts.requestTorrent(spare.hash, user.id, neu.name, { restart: true });
    recentlyAddedDownloads.set(spare.hash, Date.now());
    const film = shows.filmDownload(c.hash), show = shows.showDownload(c.hash);
    if (film) shows.rememberFilmDownload(spare.hash, film);
    if (show) shows.rememberShowDownload(spare.hash, show, torrentIdentity(neu.name));
    // 'keeps up': a sharper pick (4K) that couldn't feed the picture gave way to a lighter copy that plays now; the sharp
    // one isn't slow or bad, it just can't play while it downloads, so it keeps coming in the background (below).
    const sharpBehind = why === 'keeps up' && Boolean(old) && ['2160p', '1440p'].includes(versions.qualityOf(old.name));
    smart.raceSwapped(c.hash, spare.hash, { name: neu.name, link: spare.link, ref: spare.ref, uploader: spare.uploader, slow: why !== 'fake' && !sharpBehind });
    const story = stories.of(c.hash);
    stories.swapped(c.hash, spare.hash, neu.name, { why: why === 'fake' ? 'fake' : 'slow', keep: sharpBehind,
      ...(why === 'faster' ? { speed: Math.round(c.rate / 1024 ** 2 * 10) / 10, need: Math.round(c.need / 1024 ** 2 * 10) / 10 } : {}) });
    const order = episodeOrder.get(c.hash);
    if (order) orderEpisodes(spare.hash, order.key, order.season);
    if (/^(paused|stopped)/.test(neu.state || '')) await setPaused(spare.hash, false);
    if (c.fileIndex != null && spare.fileIndex != null) partMemory.setAlias(`${c.hash}-${c.fileIndex}`, `${spare.hash}-${spare.fileIndex}`);
    // The old pick goes, unless someone else wants it too, or it's the sharper copy following in the background.
    if (sharpBehind) console.log(`[cold] ${c.title || c.name}: ${old.name} keeps downloading in the background; it becomes another version once it's here`);
    else if (old) {
      const others = accounts.torrentWanters(c.hash).filter((id) => id !== user.id);
      accounts.leaveTorrent(c.hash, user.id);
      if (!others.length) await removeDownloadWithFiles(old).catch((e) => console.warn(`[cold] couldn’t remove ${old.name}: ${e.message}`));
    }
    torrentInventory.at = 0;
    if (why === 'faster') activity.record(SYSTEM, 'slow', `${String(old?.name || c.name).slice(0, 200)} (${(c.rate / 1024 ** 2).toFixed(1)} of ${(c.need / 1024 ** 2).toFixed(1)} MB/s)`,
      { user: user.email || 'Lilin', meta: { title: c.title || undefined, swapped: true, ...(story ? { job: story } : {}) } });
    return true;
  },
  removeSpare: async (hash) => {
    deletingDownloads.add(hash);
    try { await qbitRequest('/api/v2/torrents/delete', { method: 'POST', body: new URLSearchParams({ hashes: hash, deleteFiles: 'true' }) }); }
    finally { deletingDownloads.delete(hash); }
    torrentFilesCache.delete(hash);
    torrentInventory.at = 0;
  },
  fakeFound: async (c, hash, name, why, { primary, retry = false }) => {
    if (primary && retry) {
      const [t] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
      if (t) await blockFake(t, why, c.userId);
      return;
    }
    const spare = !primary && c.spares.find((x) => x.hash === hash);
    await blockFake({ hash, name }, why, c.userId, { retry: false, removed: true, ref: spare?.ref || null });
  },
  followUp: async (c) => {
    const user = accounts.userById(c.userId);
    if (c.kind === 'movie') return betterCopyFollows(c, user);
    const show = shows.showDownload(c.hash);
    const wantsUhd = c.viewer?.screen === 'uhd';
    if (c.pack && (!wantsUhd || versions.qualityOf(c.name) === '2160p') && user?.canDownload && show?.id && c.season != null && c.episode != null) await followPack(c, user, show).catch((e) => console.warn(`[cold] ${c.title || c.name}: ${e.message}`));
    if (!user || !show?.id || c.season == null || c.episode == null || !user.canDownload) return;
    const episodes = Array.from({ length: FOLLOW_EPISODES }, (_, i) => c.episode + 1 + i);
    // Keep the requested quality even if the first watch could only start in HD.
    const pickQuality = versions.qualityOf(c.sharpName || c.name); // sharpName: a 4K that gave way to a 1080p
    const sharp = wantsUhd ? { screen: 'uhd', prefer: '2160p' }
      : c.viewer?.screen !== 'hd' && ['2160p', '1440p'].includes(pickQuality) ? { screen: 'uhd', prefer: pickQuality } : {};
    await startSmartFor(user, { type: 'tv', tmdbId: show.id, season: c.season, episodes, range: !wantsUhd, ...sharp },
      { background: true, viewer: c.viewer, onAdded: addFollowUp });
    console.log(`[cold] ${show.name || c.title} S${String(c.season).padStart(2, '0')}: the episodes after ${c.episode} are on their way too`);
  },
  dropPick: async (c, why = `no episode ${c.episode} in it`) => {
    const [t] = await qbit(`/api/v2/torrents/info?hashes=${c.hash}`);
    const others = accounts.torrentWanters(c.hash).filter((id) => id !== c.userId);
    accounts.leaveTorrent(c.hash, c.userId);
    if (t && !others.length) await removeDownloadWithFiles(t).catch((e) => console.warn(`[cold] couldn’t remove ${t.name}: ${e.message}`));
    const retried = smart.slowFound(c.hash); // skipped for a day; the Download runs once more without it
    console.log(`[cold] ${c.title || c.name}: removed ${c.name} (${why})${retried ? ', looking again' : ''}`);
  },
  background: async () => {
    let pruned = false;
    for (const [h, at] of followUps) if (Date.now() - at > 24 * 3600e3) { followUps.delete(h); pruned = true; }
    if (pruned) saveFollowUps();
    // A follow-up someone is watching through Play now right now is theirs, not background.
    const watched = new Set([...partialStreams.entries.values()].filter((e) => e.opened && Date.now() - e.last < 60_000).map((e) => String(e.hash).toLowerCase()));
    const list = await qbit('/api/v2/torrents/info?filter=downloading');
    return list.filter((t) => !watched.has(t.hash.toLowerCase()) && (isPickTorrent(t) || hasTag(t, LIST_TAG) || upgrades.has(t.hash.toLowerCase()) || followUps.has(t.hash.toLowerCase()))).map((t) => t.hash);
  },
  // Someone is watching a download that has fallen behind: background downloads wait for it too.
  // So is a live stream (lower quality or a phone) that has little ready ahead of the player.
  // And anyone whose video stalled in the last few minutes (pulse beacons): the media drive and the line are theirs.
  // And anyone at all while the drive is jammed (load.js), so it's over before their video freezes.
  behind: () => phoneStreams.starved() || pulse.recentStall() || load.driveJammed() || [...partialStreams.entries.values()].some((e) => {
    if (!e.opened || !e.started || Date.now() - e.last > 60_000) return false;
    const st = partialStreams.status(e);
    return !st.done && st.keepsUp === false;
  }),
  jammed: () => load.driveJammed(),
  // Downloads someone is watching, with what their picture needs (bytes/s). One still starting is left alone.
  watching: () => [...partialStreams.entries.values()].filter((e) => e.opened && e.started && !e.gone && Date.now() - e.last < 60_000 && e.info?.bitrate > 0)
    .map((e) => ({ hash: e.hash, need: e.info.bitrate / 8 })),
  holdConversions: (on) => converter.holdBackground(on),
  setLimit: (hashes, limit) => qbitRequest('/api/v2/torrents/setDownloadLimit', { method: 'POST', body: new URLSearchParams({ hashes: hashes.join('|'), limit: String(limit) }) }),
  log: { info: (m) => console.log(m), warn: (m) => console.warn(m) },
}) : null;
if (coldStarts) setInterval(() => coldStarts.round().catch(() => {}), 2000).unref();
// Leftovers from before a restart: spares that never took over, and background downloads still held back.
async function coldLeftovers() {
  if (!coldStarts) return;
  try {
    const list = await qbit('/api/v2/torrents/info');
    for (const t of list) {
      const hash = t.hash.toLowerCase();
      if (isRaceTorrent(t) && !coldStarts.owns(hash) && t.progress < 1) {
        await qbitRequest('/api/v2/torrents/delete', { method: 'POST', body: new URLSearchParams({ hashes: t.hash, deleteFiles: 'true' }) }).catch(() => {});
        console.log(`[cold] removed a spare left over from before a restart: ${t.name}`);
      } else if (ourLimit(t.dl_limit) && !coldStarts.throttled.has(hash) && !coldStarts.paced.has(hash)) {
        await qbitRequest('/api/v2/torrents/setDownloadLimit', { method: 'POST', body: new URLSearchParams({ hashes: t.hash, limit: '0' }) }).catch(() => {});
      }
    }
  } catch { /* qBittorrent down: next time */ }
}
setTimeout(() => coldLeftovers(), 20_000).unref();
setInterval(() => coldLeftovers(), 10 * 60_000).unref();
// Play now is for downloads in this person's library: their own, their group's, or ones they asked for too.
async function partialAccess(user, id) {
  if (!PARTIAL_ENABLED) throw new HttpError(404, 'Not found.');
  const parsed = parsePartialId(id);
  if (!parsed) throw new HttpError(400, 'Invalid video.');
  if (partialStreams.finished(id)) return null; // watched to the end of its download; the torrent has gone
  // (qBittorrent can take many seconds to answer; the player asks this every second or two while a video starts. What it
  // said a moment ago will do then: who may watch is checked below either way.)
  const asking = qbit(`/api/v2/torrents/info?hashes=${parsed.hash}`).then((list) => list[0] || null);
  const t = await partialStreams.torrentSoon(id, asking);
  // Finished and removed since the stream last looked (wimbygrimby 12-13: every status poll got this 404, so the
  // player never heard the download was done and never offered or switched to the finished file).
  if (!t && await partialStreams.leftFinished(id)) return null;
  if (!t) throw new HttpError(404, 'That download no longer exists.');
  const mates = accounts.libraryMates(user.id);
  if (!user.isOwner && !mates.includes(torrentOwner(t)) && !accounts.torrentRequesters(t.hash).some((who) => mates.includes(who))) {
    throw new HttpError(403, 'That’s someone else’s download.');
  }
  if (!STREAMABLE_TORRENT.test(t.state || '')) throw new HttpError(409, 'This download can’t be played right now. Try again in a moment.');
  return t;
}
// The signed Play now stream once the start of the video is there; { ready: false, status } before that.
// audio: a stream index from `tracks` (the player's Audio menu); without one, someone who asked for this anime dubbed
// gets the English track, everyone else the file's default.
async function partialLink(req, id, { audio = null, user = null, sub = null } = {}) {
  let opened;
  try { opened = await partialStreams.open(id); }
  catch (e) { throw new HttpError(e.status || 500, e.message); }
  const { entry, ready } = opened;
  const status = partialStreams.status(entry);
  if (!ready) return { ready: false, status };
  if (!entry.announced) { entry.announced = true; activity.record(req, 'play', activityName(entry.file), { quietMs: 3 * 3600 * 1000 }); }
  const tracks = partialTracks(entry.info);
  let chosen = audio != null ? tracks.find((t) => t.index === Number(audio)) || null : null; // Number(null) is stream 0
  if (!chosen && audio == null && user && tracks.length > 1 && wantsDub(user, infoFor(entry.file)?.title)) chosen = tracks.find((t) => /^(en|eng|english)$/i.test(t.language || '')) || null;
  // A dub first (a Russian voice-over on an English film): their language / the original instead.
  if (!chosen && audio == null && tracks.length > 1) chosen = await audioPreference(user, entry.finalFile || entry.file, tracks).catch(() => null);
  if (sub) await partialSubtitle(id, sub); // fails here, before the TV is asked to play anything
  const variant = `phone1080${chosen ? `-a${chosen.index}` : ''}${sub ? `-s${sub}` : ''}`;
  const abr = chosen ? `abr-a${chosen.index}` : 'abr';
  const exp = Math.floor(Date.now() / 1000) + PLAY_LINK_HOURS * 3600;
  return { ready: true, status, ...(sub && { burned: sub }), url: `/play/part/${id}/${variant}/${exp}/${signPlay('part', id, variant, exp)}/index.m3u8`,
    adaptiveUrl: `/play/part/${id}/${abr}/${exp}/${signPlay('part', id, abr, exp)}/master.m3u8`,
    sourceHeight: entry.info.height || null, tracks, audio: chosen ? chosen.index : (pickAudio(entry.info.audios || [])?.index ?? null) };
}
// The .srt drawn into a still-downloading video's stream for a TV (AirPlay), from where the player's own subtitles are kept.
async function partialSubtitle(id, lang) {
  if (!subtitles.validLang(lang)) throw new HttpError(400, 'Unknown language.');
  const { file, info, partial } = await subsTarget(null, 'part', id);
  const srt = await subtitles.ensureSubtitle(file, info, lang, { pending: partial, showNow: true });
  if (!srt || !fs.existsSync(srt)) throw new HttpError(404, 'Those subtitles aren’t on the server.');
  return srt;
}
// A still-downloading video's audio tracks, the way the player's Audio menu lists them.
function partialTracks(info) {
  return (info?.audios || []).map((a, i) => ({ index: a.index, audioIndex: i, language: a.tags?.language || null,
    title: a.tags?.title || null, codec: a.codec_name || null, channels: a.channels || null, default: Boolean(a.disposition?.default) }));
}
// The library copy of a finished download (by media key), if the library has it yet.
async function libraryItemFor(key) {
  if (!key) return null;
  return ((await scanLibrary()) || []).find((i) => accounts.mediaKey(i.full) === key && !i.converting) || null;
}

// Watch Together on Play now: every room on a video that's still downloading keeps that download running
// (open() is what keeps it boosted) and holds the room until the download is far enough ahead. When the
// download has gone (finished and moved on), the room carries on with the library copy.
const roomSpeeds = new Map(); // token -> smoothed seconds of video downloaded per second
async function checkDownloadRooms() {
  for (const room of watchRooms.roomsWith('part')) {
    const { token } = room;
    try {
      const { entry } = await partialStreams.open(room.media.id);
      const status = partialStreams.status(entry);
      const duration = status.duration || 0;
      const bitrate = entry.info?.bitrate || 0;
      const now = bitrate > 0 ? (status.speed * 8) / bitrate : 0;
      // Smoothed while it moves; a download that has stopped is stopped (smoothing would promise it for hours).
      const rate = now <= 0 ? 0 : roomSpeeds.has(token) ? roomSpeeds.get(token) * 0.7 + now * 0.3 : now;
      roomSpeeds.set(token, rate);
      const gate = entry.info ? roomGate({ done: status.done, duration, position: watchRooms.current(room), edge: (status.inOrder || 0) * duration,
        rate: status.paused ? 0 : rate, holding: room.download ? room.download.holding : true }) : { holding: true, wait: null };
      watchRooms.setDownload(token, { ...gate, progress: status.progress, done: status.done });
    } catch (e) {
      if (e.status !== 404) continue;
      const item = await libraryItemFor(room.media.mediaKey);
      if (item) { try { watchRooms.switchMedia(token, roomLibraryMedia(item.id)); } catch { /* the room ended meanwhile */ } }
    }
  }
  for (const token of roomSpeeds.keys()) if (!watchRooms.rooms.has(token)) roomSpeeds.delete(token);
}
let checkingRooms = false;
setInterval(() => {
  if (checkingRooms || !PARTIAL_ENABLED) return;
  checkingRooms = true;
  checkDownloadRooms().catch((e) => console.warn(`[watch] ${e.message}`)).finally(() => { checkingRooms = false; });
}, 2000).unref();
// Everything on the server Live TV can air: one item per title (no second versions), with what the channels
// sort by (show, genres, anime). Adult videos never go on a channel unless the content filter is off.
async function liveLibrary() {
  const all = await libraryVisibleItems(await scanLibrary(), { id: -1 });
  if (!all) return [];
  const ready = all.filter((i) => !i.converting && isVideo(i.full));
  const tmdbOn = Boolean(TMDB_TOKEN || TMDB_KEY);
  const [{ shows: showList, showOf }, filmOf] = await Promise.all([
    shows.groupShows(ready, tmdbOn ? tmdb : null),
    shows.filmInfo(ready.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), tmdbOn ? tmdb : null),
  ]);
  const showById = new Map(showList.map((x) => [x.id, x]));
  const seen = new Set(), out = [];
  for (const i of ready) {
    const key = accounts.mediaKey(i.full);
    if (!key || (filterMode() !== 'off' && adultReason(i.full))) continue;
    const so = showOf.get(i.id), fo = filmOf.get(i.id);
    const show = so ? showById.get(so.show) : null;
    const kind = i.season == null ? 'film' : i.episode != null && show ? 'episode' : null;
    if (!kind) continue;
    const version = versions.versionKey({ ...i, mediaKey: key, ...so, ...fo });
    if (version && seen.has(version)) continue;
    if (version) seen.add(version);
    out.push({ key, id: i.id, file: i.full, kind, show: so?.show || null, showTitle: show?.title || null,
      title: kind === 'film' ? fo?.filmTitle || i.title : i.title, season: i.season ?? null, episode: i.episode ?? null,
      episodeName: so?.episodeName || null, genres: (kind === 'episode' ? show?.genres : fo?.genres) || [], anime: Boolean(show?.anime),
      art: so?.still || show?.backdrop || fo?.backdrop || show?.poster || fo?.poster || null,
      titleKey: kind === 'episode' ? (show?.tmdbId ? `tv:${show.tmdbId}` : null) : (fo?.tmdbId ? `movie:${fo.tmdbId}` : null),
      fresh: Boolean(tvPicks?.isPick(key)) || (i.added > 0 && Date.now() - i.added < FRESH_DAYS * 24 * 3600 * 1000) });
  }
  return out;
}

// A guest watching in someone's Watch Together room gets the video in their own library, so Continue watching
// (which lists library videos) keeps their place once the room ends. Only the video the room is playing.
function addRoomVideo(user, token, id) {
  if (!/^[A-Za-z0-9_-]{24}$/.test(String(token || '')) || !id) return;
  try {
    const room = watchRooms.rooms.get(String(token));
    if (room?.media?.kind !== 'lib' || String(room.media.id) !== String(id)) return;
    if (![...room.members.values()].some((m) => m.userId === user.id)) return; // only people in the room
    const full = librarySource(id);
    if (!full || !fs.existsSync(full)) return;
    const key = accounts.mediaKey(full);
    if (accounts.hasEntry(user.id, key)) return;
    if (accounts.addEntry(user.id, key, 'added')) {
      live.publish('library', { audience: 'user', userId: user.id });
      console.log(`[watch] ${user.name || user.id}: ${titleOf(full)} added from a room`);
    }
  } catch (e) { console.warn(`[watch] room library add: ${e.message}`); }
}

// What a room says about a library video.
function roomLibraryMedia(id) {
  const full = librarySource(id);
  const key = accounts.mediaKey(full);
  if (!isVideo(full) || !fs.existsSync(full)) throw new HttpError(404, 'That video is no longer available.');
  const info = parseFile(full);
  const film = info.season == null ? shows.knownFilm(key, info.title, info.year) : null;
  return { kind: 'lib', id, mediaKey: key, ...info,
    title: film?.title || info.title, size: fs.statSync(full).size, format: path.extname(full).slice(1) };
}

async function streamFile(kind, id, variant) {
  if (kind === 'part') throw new HttpError(409, 'This video hasn’t finished downloading yet.');
  if (PHONE_VARIANT.test(variant) || variant === 'tizen-hevc') return streamFile(kind, id, 'browser-hevc');
  const selected = variant.match(/^(browser(?:-hevc)?)-a(\d+)-([a-f0-9]{24})$/);
  if (selected) {
    const base = await streamFile(kind, id, selected[1]);
    const file = converter.selectedAudioPath(base, Number(selected[2]), selected[3]);
    if (!file) throw new HttpError(410, 'This audio selection has expired. Choose the language again.');
    // Keep actively streamed selections out of the cache's stale-file cleanup.
    fs.promises.utimes(file, new Date(), new Date()).catch(() => {});
    return file;
  }
  const browser = BROWSER_VARIANTS.includes(variant);
  const hevc = variant === 'browser-hevc';
  if (kind === 'lib') return browser ? converter.preferConverted(librarySource(id), { browser: true, hevc }) : libraryPath(id);
  if (kind === 'dl') {
    if (!validHash(id)) throw new HttpError(400, 'Invalid download.');
    return browser ? converter.preferConverted(await downloadSource(id), { browser: true, hevc }) : downloadPath(id);
  }
  throw new HttpError(400, 'Unknown media type.');
}

// quality (phones): "auto" = the phone stream when the video is too heavy for a phone (above 1080p or a very
// high bitrate) or its picture won't play in this browser ("auto-phone", "auto-pad": appleAuto); "1080" / "720" / "480" = always; else the file as is.
async function phoneChoice(kind, id, variant, quality, plays) {
  if (!BROWSER_VARIANTS.includes(variant) || !['auto', 'auto-phone', 'auto-pad', '1080', '720', '480'].includes(quality)) return variant;
  if (!quality.startsWith('auto')) return `phone${quality}`;
  try {
    const info = await probePhone(await streamFile(kind, id, 'browser-hevc'));
    if (heavyFor(info, quality)) return 'phone1080';
    if (quality === 'auto-pad') return variant; // (as before: what it can't decode gets its own live stream)
    const vid = await converter.probeVideo(await streamFile(kind, id, variant));
    if (vid && !converter.videoBrowserSafe(vid, { hevc: variant === 'browser-hevc', plays })) return 'phone1080';
  } catch { /* unreadable: the normal link says why */ }
  return variant;
}

const autoQuality = async (req, quality) => (/^auto/.test(quality || '') ? appleAuto(quality, req.headers['user-agent'], await isHomeRequest(req).catch(() => null)) : quality);

async function phoneLink(kind, id, variant, audio, audioSource) {
  const file = await streamFile(kind, id, variant);
  if (!fs.existsSync(file)) throw new HttpError(404, 'That file is no longer on the server.');
  let selection = {};
  if (audio !== null && audio !== undefined) {
    if (!/^\d{1,5}$/.test(String(audio))) throw new HttpError(400, 'Invalid audio selection.');
    if (audioSource !== converter.audioSourceKey(file)) throw new HttpError(409, 'Audio tracks changed. Open Audio and choose the language again.');
    const track = Number(audio);
    if (!(await converter.probeAudio(file))?.some((t) => t.index === track)) throw new HttpError(400, 'That audio track is not available.');
    const [, q, , burn] = PHONE_VARIANT.exec(variant);
    variant = `phone${q}-a${track}${burn ? `-${burn}` : ''}`;
    selection = { ready: true, track, audioSource };
  }
  const exp = Math.floor(Date.now() / 1000) + PLAY_LINK_HOURS * 3600;
  return {
    ...selection,
    url: `/play/${kind}/${id}/${variant}/${exp}/${signPlay(kind, id, variant, exp)}/index.m3u8`,
    name: path.basename(file), ext: 'm3u8', quality: PHONE_VARIANT.exec(variant)[1],
  };
}

// The codecs a browser says it plays (?plays=ac3,eac3,hevc...), or null when it doesn't say.
const playsParam = (q) => (q.has('plays') ? new Set(String(q.get('plays') || '').split(',').filter(Boolean)) : null);

// LIVE_BROWSER_STREAMS: the live stream a browser gets for a file it can't play as it is, where it used to get (or wait
// for) a browser copy: 'copy' (the picture as it is, the sound made live) or 'hd' (H.264 made live, up to 1080p), see
// converter.liveNeed. null = the file plays as it is, or the setting is off. A language selection always needs live audio.
// Keep the reported video codecs so changing language does not force an unnecessary video encode.
// 'copy' needs the file's keyframes (an MP4's index, phone-stream.js copyKeyframes); anything else gets 'hd'.
// Rooms: every member asks for their own link, so each browser gets what it plays; the live stream keeps the file's
// timeline, so the room still syncs on the same seconds.
async function liveChoice(kind, id, variant, plays, { selectedAudio = false, peek = false } = {}) { // peek: only asking, nothing is queued
  if (!converter.liveBrowserStreams() || !BROWSER_VARIANTS.includes(variant) || !['lib', 'dl'].includes(kind)) return null;
  const file = await streamFile(kind, id, variant);
  let tracks = null, vid = null;
  try { [tracks, vid] = await Promise.all([converter.probeAudio(file), converter.probeVideo(file)]); } catch { return null; }
  const hevc = variant === 'browser-hevc';
  let need = converter.liveNeed(vid, selectedAudio ? null : tracks, { hevc, plays: plays ?? new Set() });
  if (selectedAudio) need ??= 'copy';
  if (!need) return null;
  if (need === 'copy') {
    const info = await probePhone(file).catch(() => null);
    if (!info || !(await copyKeyframes(file, info))) need = 'hd';
  }
  // An MKV streamed live because its MP4 copy isn't there yet: the copy (which replaces it) moves up the queue.
  if (!peek && kind === 'lib' && converter.needsConversion(file) && converter.requestMp4Copy(await sourceFile(kind, id))) {
    console.log(`[convert] ${path.basename(file)}: streamed live to a browser, its MP4 copy moved up`);
  }
  return need;
}

// While a single-audio copy is made (minutes for a film on the media disk), the player bridges with the live
// phone stream of the same video in the chosen language, which starts in a second or two. `audio` refers to the
// browser file's tracks (audioSource); the phone stream is made from the HEVC-capable pick, which can be another
// file with other track numbers, so the track is matched by what it is.
async function bridgeLink(kind, id, variant, audio, audioSource) {
  if (!BROWSER_VARIANTS.includes(variant) || !/^\d{1,5}$/.test(String(audio))) throw new HttpError(400, 'Invalid audio selection.');
  const browserFile = await streamFile(kind, id, variant);
  if (audioSource !== converter.audioSourceKey(browserFile)) throw new HttpError(409, 'Audio tracks changed. Open Audio and choose the language again.');
  const track = Number(audio);
  const wanted = (await converter.probeAudio(browserFile))?.find((t) => t.index === track);
  if (!wanted) throw new HttpError(400, 'That audio track is not available.');
  const phoneFile = await streamFile(kind, id, 'phone1080');
  const match = phoneFile === browserFile ? wanted : converter.matchAudioTrack(wanted, await converter.probeAudio(phoneFile));
  if (!match) throw new HttpError(409, 'This audio can’t be streamed right away.');
  const link = await phoneLink(kind, id, 'phone1080', match.index, converter.audioSourceKey(phoneFile));
  return { ...link, ready: true, bridge: true, track, audioSource };
}

// Samsung (Tizen) TVs refuse HEVC labelled "hev1" (common in 4K Dolby Vision WEB-DLs): AVPlay answers
// PLAYER_ERROR_NOT_SUPPORTED_FORMAT. Such a TV gets the H.264 copy when one exists (and the relabelled HEVC
// copy is queued for next time), else the relabelled copy is made now (a stream copy, a minute or two)
// while the TV's request waits on its "Loading" screen.
// AVPlay can time out preparing HEVC fMP4 HLS even when the same video plays directly.
// In live mode change only the MP4 sample entry in responses for this TV. No second file.
const TIZEN_FIX_WAIT_MS = 10 * 60 * 1000;
async function tizenLink(req, kind, id, user) {
  const served = await streamFile(kind, id, 'browser-hevc');
  let vid = null;
  try { vid = await converter.probeVideo(served); } catch { /* unreadable: try it as is */ }
  if (!vid || vid.codec !== 'hevc' || vid.tag === 'hvc1') return playLink(kind, id, 'browser-hevc');
  if (converter.liveBrowserStreams() && vid.tag === 'hev1') {
    if (await tizenHevcTag(served) != null) return filePlayLink(kind, id, 'tizen-hevc', served);
    const info = await probePhone(served).catch(() => null);
    const pref = info && await audioPreference(user, served, info.audios || []).catch(() => null);
    return phoneLink(kind, id, 'phonehd', pref?.index, converter.audioSourceKey(served));
  }
  const source = await sourceFile(kind, id);
  const fix = converter.requestBrowserAudio(source);
  if ((await streamFile(kind, id, 'browser')) !== served) return playLink(kind, id, 'browser');
  if (!fix.fixable) return playLink(kind, id, 'browser-hevc');
  console.log(`[tv] ${path.basename(served)}: hev1 HEVC, waiting for the relabelled copy`);
  const until = Date.now() + TIZEN_FIX_WAIT_MS;
  while (Date.now() < until && !req.destroyed && converter.jobState(source)) await new Promise((r) => setTimeout(r, 2000));
  return playLink(kind, id, 'browser-hevc');
}

// plays: the extra codecs the browser reported (playsParam), or null for players that don't say (TV apps, older pages).
// Only a browser that says what it plays is ever given a live stream in place of the file (LIVE_BROWSER_STREAMS).
async function playLink(kind, id, variant, audio = null, audioSource = null, retry = false, quality = null, bridge = false, plays = null) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new HttpError(400, 'Invalid file.');
  // A language picked in the Audio menu: with live streams on, no single-language copy is made either; the live stream
  // carries that track (copied picture where this browser plays it).
  if (audio !== null && BROWSER_VARIANTS.includes(variant) && converter.liveBrowserStreams() && ['lib', 'dl'].includes(kind)) {
    const need = await liveChoice(kind, id, variant, plays, { selectedAudio: true });
    if (need) return { ...(await phoneLink(kind, id, `phone${need}`, audio, audioSource)), live: need };
  }
  if (bridge && audio !== null && !PHONE_VARIANT.test(variant)) return bridgeLink(kind, id, variant, audio, audioSource);
  if (audio === null && quality === 'abr') {
    if (!['lib', 'dl'].includes(kind)) throw new HttpError(400, 'Unknown media type.');
    const link = adaptiveLink(kind, id);
    try { link.sourceHeight = (await probePhone(await streamFile(kind, id, 'browser-hevc'))).height || null; } catch { /* unknown */ }
    return link;
  }
  if (audio === null && quality) {
    // The player's quality menu names the original's resolution ("made live from the 4K file").
    let chosen = await phoneChoice(kind, id, variant, quality, plays);
    // A file this browser can't play as it is: its live stream, where a browser copy used to be waited for.
    const need = plays && BROWSER_VARIANTS.includes(chosen) ? await liveChoice(kind, id, chosen, plays) : null;
    if (need) chosen = `phone${need}`;
    const link = await playLink(kind, id, chosen, null, null, retry);
    if (need) link.live = need;
    try { link.sourceHeight = (await probePhone(await streamFile(kind, id, 'browser-hevc'))).height || null; } catch { /* unknown */ }
    return link;
  }
  if (PHONE_VARIANT.test(variant)) return phoneLink(kind, id, variant, audio, audioSource);
  if (![...BROWSER_VARIANTS, 'tv'].includes(variant)) throw new HttpError(400, 'Unknown variant.');
  let file = await streamFile(kind, id, variant);
  let selection = {};
  if (audio !== null) {
    if (!BROWSER_VARIANTS.includes(variant) || !/^\d{1,5}$/.test(String(audio))) throw new HttpError(400, 'Invalid audio selection.');
    const track = Number(audio);
    const result = await converter.requestAudioTrack(file, track, audioSource, { retry });
    selection = { ready: result.ready, track, audioSource };
    if (!result.ready) return { ...selection, state: result.state };
    file = result.file;
    variant = `${variant}-a${track}-${audioSource}`;
  }
  return filePlayLink(kind, id, variant, file, selection);
}

function filePlayLink(kind, id, variant, file, selection = {}) {
  if (!fs.existsSync(file)) throw new HttpError(404, 'That file is no longer on the server.');
  const exp = Math.floor(Date.now() / 1000) + PLAY_LINK_HOURS * 3600;
  const name = path.basename(file);
  return {
    ...selection,
    url: `/play/${kind}/${id}/${variant}/${exp}/${signPlay(kind, id, variant, exp)}/${encodeURIComponent(name)}`,
    name,
    ext: path.extname(name).slice(1).toLowerCase(),
    quality: 'original',
  };
}

// Whether this browser can already play a job's video as served right now (so it isn't waiting for the job).
// Same checks as /api/media/.../audio: video codec, default audio codec and audio alignment.
async function browserPlaysNow(job, plays) {
  if (job.kind === 'retire') return true; // the MP4 copy exists; only the original's subtitles are being saved
  const hevc = plays.has('hevc');
  const served = converter.preferConverted(job.file, { browser: true, hevc });
  if (converter.needsConversion(served)) return false; // no MP4 copy yet: Play waits for it
  try {
    const [tracks, vid] = await Promise.all([converter.probeAudio(served), converter.probeVideo(served)]);
    const main = tracks?.[0]?.codec;
    return converter.videoBrowserSafe(vid, { hevc }) && converter.isAligned(tracks)
      && (!main || converter.BROWSER_AUDIO.has(main) || plays.has(main));
  } catch { return false; }
}

// The conversion banner for one person: only videos in their library, and only jobs their browser is
// actually waiting for. A browser that already plays a file never sees its background copies.
const CONVERT_QUEUE_CHECK = 30;
async function convertStatusFor(user, plays) {
  const all = converter.converterStatus();
  const jobs = converter.jobFiles();
  const mine = user ? accounts.libraryOf(user.id) : new Map();
  const inLibrary = (file) => { const key = file && accounts.mediaKey(file); return Boolean(key && mine.has(key)); };
  const waiting = async (job) => inLibrary(job.file) && !(await browserPlaysNow(job, plays));
  const active = [];
  for (const job of jobs.active) if (await waiting(job)) active.push(job.slot);
  let queued = 0;
  for (const job of jobs.queued.slice(0, CONVERT_QUEUE_CHECK)) if (await waiting(job)) queued += 1;
  return {
    enabled: all.enabled, reason: all.reason, encoder: all.encoder, done: all.done, lowSpace: all.lowSpace,
    active, current: active[0] || null, queued,
    recentFailures: jobs.failures.filter((f) => inLibrary(f.file)).map(({ name, error }) => ({ name, error })),
  };
}

// The file a signed /play/ path names, once its signature checks out (expiry is the caller's business).
function verifiedPlayPath(pathname) {
  const m = pathname.match(/^\/play\/(lib|dl|part)\/([A-Za-z0-9_-]+)\/(browser(?:-hevc)?(?:-a\d+-[a-f0-9]{24})?|tizen-hevc|tv|abr(?:-a\d{1,5})?|phone(?:1080|720|480|copy|hd)(?:-a\d{1,5})?(?:-[sdf][a-z]{2,3}(?:-[a-z]{2})?)?)\/(\d+)\/([A-Za-z0-9_-]+)(?:\/[^/]*)?$/);
  if (!m) throw new HttpError(404, 'Not found.');
  const [, kind, id, variant, exp, sig] = m;
  const expected = signPlay(kind, id, variant, exp);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    throw new HttpError(403, 'Invalid link.');
  }
  return { kind, id, variant, exp: Number(exp) };
}

// Signed download links (ebi 2026-12-14): an iPhone home-screen app has no downloads and no Safari sign-in, so the
// page opens these in Safari instead. One person's phone copy (t-<key>), a file at full quality (lib-/dl-<id>), a book
// (b-<id>) or a run of comic chapters as an EPUB (m-<from>-<to>).
const SAVE_LINK = /^\/play\/save\/(\d{1,9})\/(t-[a-f0-9]{24}|c-[\w-]{16}|b-\d{1,9}|m-\d{1,9}-\d{1,9}|(?:lib|dl)-[A-Za-z0-9_-]{1,1000})\/(\d+)\/([A-Za-z0-9_-]+)(?:\/[^/]*)?$/;
function saveLink(userId, target, name) {
  // Whole hours, so a list asked for twice carries the same links (the Books tab redraws only when its list changed).
  const exp = (Math.ceil(Date.now() / 3600000) + PLAY_LINK_HOURS) * 3600;
  return `/play/save/${userId}/${target}/${exp}/${signPlay('save', `${userId}:${target}`, 'save', exp)}/${encodeURIComponent(name)}`;
}
// A book with its signed link, for the iPhone home-screen app's Download.
const withSave = (user, b) => (b.missing ? b : { ...b, saveUrl: saveLink(user.id, `b-${b.id}`, `${b.title}.${b.format}`.replace(/[\\/]/g, '_')) });
function verifiedSaveLink(pathname) {
  const m = SAVE_LINK.exec(pathname);
  if (!m) return null;
  const [, uid, target, exp, sig] = m;
  const expected = signPlay('save', `${uid}:${target}`, 'save', exp);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return { userId: Number(uid), target, exp: Number(exp) };
}
// Clip download (Oliver 2026-12-15, to get clips on his phone): the original file as it is, nothing re-encoded.
// Track 1 is the mix, which is what phones play; AV1 plays on recent iPhones and Androids.
async function sendClipDownload(req, res, id) {
  const { file, title } = await clips.clipDownload(id);
  const name = `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 150)}${path.extname(file).toLowerCase() || '.mp4'}`;
  return sendVideo(req, res, file, { headers: { 'Content-Disposition': attachment(name) }, label: `Clip download · ${title}` });
}
// Activity: a video going to someone's device. A file gets a line when it starts and one when its last byte has gone out;
// a copy kept in Lilin only the second. 'finish' never comes for a download that was cut off.
function logSaving(req, res, title, file, { mode, size, user, saved }) {
  const line = (done) => activity.record(req, 'offline', title, { ...(user ? { user } : {}), quietMs: 10 * 60000, meta: { mode, size, done } });
  if (mode === 'file' && req.method === 'GET' && !/^bytes=(?!0-)/.test(String(req.headers.range || ''))) line(false);
  if (sendsTheEnd(req, fs.statSync(file).size)) res.once('finish', () => { if (res.statusCode < 300) { line(true); saved?.(); } });
}
async function handleSave(req, res, url) {
  const link = verifiedSaveLink(url.pathname);
  if (!link) throw new HttpError(403, 'Invalid link.');
  const reads = /^[bm]-/.test(link.target); // a book or comic
  if (link.exp < Date.now() / 1000) throw new HttpError(410, reads ? 'This link has expired. Go back to Lilin and tap Download again.' : 'This link has expired. Open Download to phone in Lilin again.');
  const user = accounts.userById(link.userId);
  if (!user) throw new HttpError(403, 'Invalid link.');
  const first = req.method === 'GET' && !/^bytes=(?!0-)/.test(String(req.headers.range || '')); // once per download
  if (link.target.startsWith('t-')) {
    const key = link.target.slice(2), row = travel.rowByKey(user.id, key);
    if (!row || !travel.ready(key)) throw new HttpError(404, 'That phone copy isn’t ready, or has been cleared away. Ask for it again.');
    if (first) travel.markDownloaded(user.id, key);
    logSaving(req, res, row.title, travel.filePath(key), { mode: 'file', size: TRAVEL_QUALITIES[row.quality]?.label || row.quality, user: user.email, saved: () => travel.markSaved(user.id, key) });
    const name = travelName(row.title, row.quality);
    return sendVideo(req, res, travel.filePath(key), { headers: { 'Content-Type': 'video/mp4', 'Content-Disposition': attachment(name) }, label: `Phone copy · ${row.title}` });
  }
  if (link.target.startsWith('c-')) { // a clip, untouched (clips are the owner's: still checked per link)
    if (!user.canSeeClips) throw new HttpError(403, 'Only the server’s owner can see clips.');
    return sendClipDownload(req, res, link.target.slice(2));
  }
  if (reads) { // the same doors as /api/books and /api/manga
    const [what, from, to] = link.target.split('-');
    const part = what === 'b' ? books : manga;
    if (!part.enabled() || !part.allowed(user)) throw new HttpError(404, 'Not found.');
    if (what === 'm') return mangaEpubDownload(req, res, user, Number(from), Number(to));
    try { return await books.file(req, res, Number(from), { download: true }); } catch (e) { throw e.status ? new HttpError(e.status, e.message) : e; }
  }
  const [, kind, id] = /^(lib|dl)-(.+)$/.exec(link.target);
  const served = converter.preferConverted(await sourceFile(kind, id));
  if (fileExists(served)) logSaving(req, res, activityName(served), served, { mode: 'file', size: 'Full quality', user: user.email });
  return sendVideo(req, res, served, { headers: { 'Content-Disposition': attachment(path.basename(served)) }, label: `Download · ${path.basename(served)}` });
}

async function handlePlay(req, res, url) {
  if (url.pathname.startsWith('/play/save/')) return handleSave(req, res, url);
  const { kind, id, variant, exp } = verifiedPlayPath(url.pathname);
  if (exp < Date.now() / 1000) throw new HttpError(410, 'This link has expired. Start playback again.');
  const abr = /^abr(?:-a(\d{1,5}))?$/.exec(variant);
  if (abr) return sendAdaptiveMaster(req, res, url, { kind, id, exp, audio: abr[1] != null ? Number(abr[1]) : null });
  if (kind === 'part') {
    if (!PHONE_QUALITIES.includes(PHONE_VARIANT.exec(variant)?.[1])) throw new HttpError(404, 'Not found.');
    return sendPartialPiece(req, res, url, { id, variant });
  }
  if (PHONE_VARIANT.test(variant)) return sendPhonePiece(req, res, url, { kind, id, variant });
  const tizen = variant === 'tizen-hevc';
  let file = await streamFile(kind, id, variant);
  // A link keeps serving the file it was made for: an MP4 or browser copy finishing mid-playback would otherwise
  // answer the player's next range requests from a file with another size and layout (until it switches over).
  let named = null;
  try { named = decodeURIComponent(url.pathname.split('/').pop() || ''); } catch { /* not a name */ }
  if (named && path.basename(file) !== named) file = (await linkedPlayFile(kind, id, named)) || file;
  // Library files name their stream for House → Sharing (cheap); downloads keep the file's own name.
  const at = tizen ? await tizenHevcTag(file) : null;
  const patch = at == null ? null : { at, bytes: Buffer.from('hvc1') };
  return sendVideo(req, res, file, { patch, label: kind === 'lib' ? streamLabel(librarySource(id)) : null });
}
// The version of a video named `name` that a play link was made for (the original, its MP4 copy or a browser
// copy of either), if it's still there.
async function linkedPlayFile(kind, id, name) {
  let source;
  try { source = kind === 'lib' ? librarySource(id) : await downloadSource(id); } catch { return null; }
  const twin = converter.needsConversion(source) ? converter.twinPath(source) : null;
  const versions = [source, twin].filter(Boolean);
  return [...versions, ...versions.flatMap((f) => [converter.fixPath(f), converter.h264Path(f)])]
    .find((f) => f && path.basename(f) === name && fs.existsSync(f)) || null;
}

// The adaptive stream (TV apps on a slow or uneven connection): an HLS master playlist over the live 1080p
// and 720p streams of the same video. Both force a keyframe every 4 s from the same start, so their pieces
// line up and the player (ExoPlayer) moves between them on its own as the connection changes, without
// reopening anything. Each rung is its own signed phone link; only the rung being played runs ffmpeg.
export const ADAPTIVE_RUNGS = [
  { quality: '1080', bandwidth: 8_000_000, average: 6_200_000, codecs: 'avc1.640028,mp4a.40.2' },
  { quality: '720', bandwidth: 3_200_000, average: 2_600_000, codecs: 'avc1.64001f,mp4a.40.2' },
  { quality: '480', bandwidth: 1_300_000, average: 1_050_000, codecs: 'avc1.64001e,mp4a.40.2' },
];
export function adaptiveMaster(rungUrl, audio = null) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const r of ADAPTIVE_RUNGS) {
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},AVERAGE-BANDWIDTH=${r.average},CODECS="${r.codecs}"`, rungUrl(`phone${r.quality}${audio != null ? `-a${audio}` : ''}`));
  }
  return lines.join('\n') + '\n';
}
const SPEEDTEST_BLOCK = crypto.randomBytes(256 * 1024);
function sendSpeedtest(req, res, kb) {
  const total = Math.min(8192, Math.max(64, Number(kb) || 4096)) * 1024;
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': total, 'Cache-Control': 'no-store, no-transform' });
  let sent = 0;
  const pump = () => {
    while (sent < total) {
      const n = Math.min(SPEEDTEST_BLOCK.length, total - sent);
      sent += n;
      if (!res.write(n === SPEEDTEST_BLOCK.length ? SPEEDTEST_BLOCK : SPEEDTEST_BLOCK.subarray(0, n))) { res.once('drain', pump); return; }
    }
    res.end();
  };
  res.on('close', () => { sent = total; }); // gone early: stop writing
  pump();
}
function adaptiveLink(kind, id, audio = null) {
  const exp = Math.floor(Date.now() / 1000) + PLAY_LINK_HOURS * 3600;
  const abr = audio != null ? `abr-a${audio}` : 'abr';
  return { url: `/play/${kind}/${id}/${abr}/${exp}/${signPlay(kind, id, abr, exp)}/master.m3u8`, ext: 'm3u8', adaptive: true };
}
async function sendAdaptiveMaster(req, res, url, { kind, id, exp, audio = null }) {
  if (url.pathname.split('/').pop() !== 'master.m3u8') throw new HttpError(404, 'Not found.');
  if (kind !== 'part') {
    const file = await streamFile(kind, id, 'phone1080');
    if (!fs.existsSync(file)) throw new HttpError(404, 'That file is no longer on the server.');
  }
  // Relative to /play/<kind>/<id>/abr/<exp>/<sig>/, so it works the same through the TV gateway.
  const body = adaptiveMaster((variant) => `../../../${variant}/${exp}/${signPlay(kind, id, variant, exp)}/index.m3u8`, audio);
  res.writeHead(200, { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(body) });
  return res.end(req.method === 'HEAD' ? undefined : body);
}

// The .srt a "-s<lang>" (or -d, -f: PHONE_VARIANT) stream draws into the picture (fetched now if it isn't on the server yet).
async function burnSubtitle(kind, id, burn) {
  const how = burn[0], lang = burn.slice(1);
  if (!subtitles.validLang(lang)) throw new HttpError(400, 'Unknown language.');
  const file = converter.preferConverted(await sourceFile(kind, id));
  if (how === 'f') {
    const forced = subtitles.forcedSidecar(file, lang);
    if (!forced) throw new HttpError(404, 'Those subtitles aren’t on the server.');
    return forced;
  }
  const dub = how === 'd' && lang === 'en' ? subtitles.findDubSidecar(file) : null;
  if (dub) return dub;
  const srt = await subtitles.ensureSubtitle(file, infoFor(file), lang);
  if (!srt || !fs.existsSync(srt)) throw new HttpError(404, 'Those subtitles aren’t on the server.');
  return srt;
}

// What a TV gets (AirPlay, Chromecast with subtitles, Play on TV to an Apple TV):
// - the file itself when TVs play it (tv-safe.js) and it starts on the right language;
// - else a live H.264 stream: with subtitles on (a TV can't show the player's own subtitle track, so they're burned in),
//   on a connection that was given a lighter version (quality), or after a TV refused the file (stream).
// track + trackSource: the audio the viewer hears now, as numbered in the file their browser plays. Without one, the
// language they prefer. lan: the address a TV on the home network reaches directly (Play on TV), else a path.
async function tvLink(user, kind, id, { sub = null, how = 's', track = null, trackSource = null, quality = null, stream = false, lan = false } = {}) {
  if (!['lib', 'dl'].includes(kind)) throw new HttpError(409, sub ? 'Subtitles can be sent to a TV once the download has finished.' : 'This video hasn’t finished downloading yet.');
  if (!/^[A-Za-z0-9_-]+$/.test(String(id))) throw new HttpError(400, 'Invalid file.');
  const burn = sub ? `${how}${sub}` : null; // how: PHONE_VARIANT's letter
  if (burn) await burnSubtitle(kind, id, burn); // fails here, before the TV is asked to play anything
  const out = (link, more = {}) => ({ ...link, ...more, url: lan ? `http://${LAN_IP}:${PORT}${link.url}` : link.url });
  const source = await streamFile(kind, id, 'phone1080');
  const tracks = (await converter.probeAudio(source).catch(() => null)) || [];
  let wanted = null;
  if (/^\d{1,5}$/.test(String(track ?? ''))) {
    for (const file of new Set([source, await streamFile(kind, id, 'browser')])) {
      if (!fs.existsSync(file) || converter.audioSourceKey(file) !== trackSource) continue;
      const heard = (await converter.probeAudio(file).catch(() => null))?.find((t) => t.index === Number(track));
      if (heard) wanted = file === source ? heard : converter.matchAudioTrack(heard, tracks);
      break;
    }
  }
  wanted ||= await audioPreference(user, source, tracks).catch(() => null);
  if (!sub && !quality && !stream) {
    for (const variant of ['tv', 'browser-hevc']) {
      const file = await streamFile(kind, id, variant);
      const info = await probePhone(file).catch(() => null);
      if (!info) continue;
      const audio = pickAudio(info.audios || []);
      const rightAudio = !wanted || !audio || (info.audios || []).length < 2 || trackLanguage(wanted) === trackLanguage(audio);
      if (rightAudio && tvPlays({ ext: path.extname(file).slice(1), video: info.video, audio })) return out(filePlayLink(kind, id, variant, file), { variant });
    }
  }
  const variant = `phone${tvQuality(quality)}${burn ? `-${burn}` : ''}`;
  return out(await phoneLink(kind, id, variant, wanted ? wanted.index : null, wanted ? converter.audioSourceKey(source) : null), sub ? { burned: sub } : {});
}

// The phone stream's playlist (index.m3u8) or one of its 4-second pieces (s00012.ts). One session per
// play link: the signature is its key.
async function sendPhonePiece(req, res, url, { kind, id, variant }) {
  const parts = url.pathname.split('/');
  const name = parts.pop();
  const sig = parts.pop();
  const [, quality, audio, burnLang] = PHONE_VARIANT.exec(variant);
  if (burnLang && quality === 'copy') throw new HttpError(400, 'Subtitles can’t be drawn into a copied picture.');
  const file = await streamFile(kind, id, variant);
  const kindLabel = quality === 'copy' ? 'browser stream, sound made live' : quality === 'hd' ? 'browser stream up to 1080p' : `${quality}p`;
  const label = `${kind === 'lib' ? streamLabel(librarySource(id)) : streamLabel(file)} · ${kindLabel}${burnLang ? ` · ${burnLang.slice(1)} subtitles` : ''}`;
  const burn = burnLang && !phoneStreams.sessions.has(sig) ? await burnSubtitle(kind, id, burnLang) : null;
  let session;
  try { session = await phoneStreams.open(sig, { file, quality, audioIndex: audio == null ? null : Number(audio), label, burn }); }
  catch (e) { throw new HttpError(e.status || 500, e.message); }
  converter.noteServed(file); // keep a cached copy being streamed out of the cache cleanup
  const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
  if (name === 'index.m3u8') {
    const body = phoneStreams.playlist(session);
    res.writeHead(200, { ...headers, 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(body) });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  // A "copy" stream is fMP4: its init segment, then pieces named .m4s (phone-stream.js copyPlaylist).
  const n = segmentIndex(name);
  if (n == null && !(name === 'init.mp4' && session.copy)) throw new HttpError(404, 'Not found.');
  if (n != null && /\.m4s$/.test(name) !== Boolean(session.copy)) throw new HttpError(404, 'Not found.');
  // A player that seeks away drops this request: stop waiting for a piece nobody will read.
  const stop = goneSignal(res);
  let piece;
  try { piece = n == null ? await phoneStreams.init(session, { signal: stop.signal }) : await phoneStreams.segment(session, n, { signal: stop.signal }); }
  catch (e) { throw new HttpError(e.status || 500, e.message); }
  const size = (await fs.promises.stat(piece)).size;
  res.writeHead(200, { ...headers, 'Content-Type': session.copy ? 'video/mp4' : 'video/mp2t', 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  // One stream per session in House → Sharing (keyed by its folder, which has no bitrate of its own).
  sendFileBody(res, piece, { highWaterMark: STREAM_READ_BYTES, track: () => trackStream(req, session.dir, size, label) });
}

// Play now: the same playlist and pieces, from a video still downloading. A piece the download hasn't reached
// yet can take minutes, and proxies give up on a silent response, so after a while the response starts with
// MPEG-TS null packets (which players skip) to show it is still coming.
const NULL_TS_PACKET = (() => { const b = Buffer.alloc(188, 0xff); b[0] = 0x47; b[1] = 0x1f; b[2] = 0xff; b[3] = 0x10; return b; })();
const PIECE_HOLD_MS = 20_000;
const PIECE_BEAT_MS = 15_000;
async function sendPartialPiece(req, res, url, { id, variant }) {
  const name = url.pathname.split('/').pop();
  const [, quality, audio, burnLang] = PHONE_VARIANT.exec(variant);
  const sig = url.pathname.split('/').at(-2);
  let opened;
  try { opened = await partialStreams.open(id); }
  catch (e) { throw new HttpError(e.status || 500, e.message); }
  const entry = opened.entry;
  if (!entry.info) throw new HttpError(503, 'This video is still starting.');
  const input = await partialStreams.inputUrl(entry);
  const label = `${streamLabel(entry.file)} · ${quality}p`;
  const burn = burnLang && !phoneStreams.sessions.has(sig) ? await partialSubtitle(id, burnLang.slice(1)) : null;
  const session = await phoneStreams.open(sig, { file: input, info: entry.info, burn, quality, audioIndex: audio == null ? null : Number(audio), label, linear: () => partialStreams.linearStart(entry) });
  const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
  if (name === 'index.m3u8') {
    const body = phoneStreams.playlist(session);
    res.writeHead(200, { ...headers, 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(body) });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  const n = segmentIndex(name);
  if (n == null) throw new HttpError(404, 'Not found.');
  const stop = goneSignal(res);
  const making = phoneStreams.segment(session, n, { patient: true, signal: stop.signal });
  making.catch(() => {});
  let held = false;
  let piece = await Promise.race([making, new Promise((resolve) => { held = setTimeout(() => resolve(null), PIECE_HOLD_MS); })]).catch((e) => { throw new HttpError(e.status || 500, e.message); });
  clearTimeout(held);
  const size = piece ? (await fs.promises.stat(piece)).size : null;
  if (req.method === 'HEAD') { res.writeHead(200, { ...headers, 'Content-Type': 'video/mp2t' }); return res.end(); }
  if (piece) res.writeHead(200, { ...headers, 'Content-Type': 'video/mp2t', 'Content-Length': size });
  else {
    res.writeHead(200, { ...headers, 'Content-Type': 'video/mp2t' });
    res.write(NULL_TS_PACKET);
    const beat = setInterval(() => res.write(NULL_TS_PACKET), PIECE_BEAT_MS);
    try { piece = await making; }
    catch { return res.destroy(); }
    finally { clearInterval(beat); }
  }
  const bytes = size ?? (await fs.promises.stat(piece)).size;
  sendFileBody(res, piece, { highWaterMark: STREAM_READ_BYTES, track: () => trackStream(req, session.dir, bytes, label) });
}

// Stats for nerds: what ffprobe says about the exact file the player streams (its src path), and
// about the original release when the player gets a browser copy of it.
async function streamInfo(req, src) {
  let file;
  let served = translate('Original file');
  let original = null;
  let expires = null;
  let m;
  if (src.startsWith('/play/')) {
    const link = verifiedPlayPath(src);
    if (link.kind === 'part') return { known: false, reason: 'This video is still downloading.' };
    expires = link.exp * 1000;
    file = await streamFile(link.kind, link.id, link.variant);
    const source = await sourceFile(link.kind, link.id);
    const first = converter.originalFor(source) || source;
    const selected = link.variant.match(/^browser-a(\d+)-/);
    const phone = PHONE_VARIANT.exec(link.variant);
    served = phone?.[1] === 'copy' ? translate('Live stream for this browser: the picture as it is, the sound made live')
      : phone?.[1] === 'hd' ? translate('Live stream for this browser: up to 1080p H.264, made live from this file')
      : phone ? translate(`Phone quality: ${phone[1]}p H.264, made live from this file`)
      : link.variant === 'tv' ? 'TV version (original audio)'
      : selected ? `Single-audio copy (audio track ${Number(selected[1])})`
        : translate(file === first ? 'Original file' : 'Browser copy');
    if (first !== file && fs.existsSync(first)) original = first;
  } else if ((m = src.match(/^\/api\/clips\/([\w-]{16})\/video$/))) {
    if (!canSeeClips(req)) throw new HttpError(403, 'Only the server’s owner can see clips.');
    file = await clips.clipFile(m[1]);
    served = 'Clip file';
  } else return { known: false, reason: 'No file details for this kind of video.' };
  if (!fs.existsSync(file)) throw new HttpError(404, 'That file is no longer on the server.');
  const describe = async (f) => {
    const started = Date.now();
    const info = await converter.probeDetails(f).catch(() => null);
    return info && { name: path.basename(f), modified: fs.statSync(f).mtimeMs, probeMs: Date.now() - started, ...info };
  };
  const [playing, originalInfo] = await Promise.all([describe(file), original ? describe(original).catch(() => null) : null]);
  if (!playing) return { known: false, reason: 'ffprobe couldn’t read this file on the server.' };
  return { known: true, served, expires, file: playing, original: originalInfo };
}

// Title, year and episode used for subtitle searches. Episodes carry their show's TMDB ID (parentTmdbId), so the
// search can't land on another show with a similar name.
const infoFor = (file) => {
  const parsed = parseFile(file);
  const film = parsed.season == null ? shows.knownFilm(accounts.mediaKey(file), parsed.title, parsed.year) : null;
  const show = parsed.season != null ? shows.knownShow(parsed.title, parsed.year) : null;
  return { ...parsed, tmdbId: film?.id || null, parentTmdbId: show?.id || null, hashFile: converter.originalFor(file) || file };
};

const twinOf = createTwinFinder({
  items: async (user) => { const mine = accounts.libraryOf(user.id); return (libraryCache.items || []).filter((i) => mine.has(accounts.mediaKey(i.full))); },
  infoOf: infoFor, probe: (file) => converter.probeDuration(file),
});

// AniSkip's times for an anime episode file ({ intro, credits, recap }, each possibly null), or null when the file
// isn't an anime episode Lilin can place on AniList's seasons. Answers within `wait` ms or not at all this time.
async function aniskipTimes(file, { wait = 4000 } = {}) {
  const info = infoFor(file);
  if (info.season == null || !Number.isInteger(info.episode)) return null;
  const where = anime.entryEpisode(anime.contextForTitle(info.title, info.year), info.season, info.episode);
  if (!where) return null;
  const duration = (await knownTimes(file).catch(() => null))?.duration;
  if (!duration) return null;
  return Promise.race([aniskip.timesFor(where, duration), new Promise((resolve) => { setTimeout(resolve, wait, null).unref?.(); })]);
}

// The language the title of a file was made in (TMDB's original_language, 'en'), or null when unknown.
// A show's is kept with its details (shows.js), so a slow TMDB can't leave an English show on its Italian dub (Harry
// Potter S01, Italian first). Otherwise cached for a day (cachedTmdb), and a slow TMDB answers null rather than hold up
// playback.
async function originalLanguageOf(file, { wait = 2500 } = {}) {
  const info = infoFor(file);
  const kept = info.season != null ? shows.knownLanguage(info.parentTmdbId) : null;
  if (/^[a-z]{2}$/.test(kept || '') && kept !== 'xx') return kept;
  if (!tmdbOn()) return null;
  const look = async () => {
    const tv = info.season != null;
    let d = null;
    if (!tv && info.tmdbId) d = await cachedTmdb(`/movie/${info.tmdbId}`, {}, 24 * 3600 * 1000);
    else if (tv && info.parentTmdbId) d = await cachedTmdb(`/tv/${info.parentTmdbId}`, {}, 24 * 3600 * 1000);
    else if (info.title) {
      const params = { query: info.title, ...(info.year ? { [tv ? 'first_air_date_year' : 'year']: String(info.year) } : {}) };
      d = (await cachedTmdb(`/search/${tv ? 'tv' : 'movie'}`, params, 24 * 3600 * 1000))?.results?.[0] || null;
    }
    const code = String(d?.original_language || '').toLowerCase();
    return /^[a-z]{2}$/.test(code) && code !== 'xx' ? code : null;
  };
  return Promise.race([look().catch(() => null), new Promise((r) => setTimeout(() => r(null), wait))]);
}
// The audio track a player should start on for this person (audio-pref.js), or null for the file's default.
// tracks: [{ index, language, default }] or ffprobe audio streams.
async function audioPreference(user, file, tracks) {
  if (!tracks || tracks.length < 2) return null;
  const title = infoFor(file)?.title;
  return preferredAudio(tracks, { setting: user?.settings?.audioLang || '', original: await originalLanguageOf(file), dub: wantsDub(user, title) });
}
const trackLanguage = (t) => (t ? audioCode(t.language ?? t.tags?.language) || null : null);

// ---------- streaming (HTTP range requests) ----------
// Media is read in large pieces (STREAM_READ_KB, 4 MB by default). With Node's default 64 KB, a stream
// on a hard drive that is also busy with a download or a conversion waits in the drive's queue for
// every 64 KB; measured on a busy HDD, a 4 MB range took 0.6-2.9 s that way and 11-45 ms in one read.
const STREAM_READ_BYTES = Math.min(64 * 1024, Math.max(64, Number(process.env.STREAM_READ_KB) || 4096)) * 1024;
// What House → Sharing calls a stream: "House S02 E06", "Clip · dust2 ace".
const CLIPS_ROOT = process.env.CLIPS_DIR ? path.resolve(process.env.CLIPS_DIR) : null;
function streamLabel(file) {
  if (CLIPS_ROOT && file.startsWith(CLIPS_ROOT + path.sep)) return `Clip · ${path.basename(file).replace(/\.[a-z0-9]{2,4}$/i, '')}`;
  const info = parseFile(file);
  const ep = info.season != null ? ` S${String(info.season).padStart(2, '0')} E${String(info.episode).padStart(2, '0')}` : '';
  return `${info.title}${info.year && !ep ? ` (${info.year})` : ''}${ep}`;
}
// The TV a cast is being served to, from the cast session that holds this file's link.
function tvFor(req) {
  const m = /^\/(?:api\/stream|play)\/(lib|dl)\/([A-Za-z0-9_-]+)(?:\/([\w-]+))?/.exec(req.url || '');
  if (!m || /[?&]browser\b/.test(req.url) || (req.url.startsWith('/play/') && m[3] !== 'tv')) return null;
  const s = cast.listSessions().find((x) => x.media?.ref?.kind === m[1] && x.media?.ref?.id === m[2]);
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/i, '');
  return s?.deviceName || house.hostForIp(ip) || `TV at ${ip}`;
}
function trackStream(req, file, size, label) {
  const email = String(req.headers['cf-access-authenticated-user-email'] || '').trim().toLowerCase();
  return load.trackStream(req, {
    file, size, label: label || streamLabel(file),
    who: email ? accounts.displayNameFor(email) : null,
    account: pulse.identityOf(req),
    tv: req.headers['cf-ray'] ? null : tvFor(req),
    fromHome: req.headers['cf-ray'] ? isHomeRequest(req) : null,
  });
}

async function sendVideo(req, res, file, { captionUrl, headers = {}, label = null, patch = null } = {}) {
  let stat;
  try { stat = await fs.promises.stat(file); } catch { /* gone */ }
  if (!stat?.isFile()) throw new HttpError(404, 'That file is no longer on the server.');
  converter.noteServed(file); // cached browser copies watched recently are kept when room is needed
  const size = stat.size;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  const base = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    // Required by DLNA renderers.
    'transferMode.dlna.org': 'Streaming',
    'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
    ...headers,
  };
  if (captionUrl) base['CaptionInfo.sec'] = captionUrl; // Samsung subtitle header

  let start = 0;
  let end = size - 1;
  let status = 200;

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && m[1] === '' && m[2] !== '') {
      start = Math.max(size - Number(m[2]), 0);
    } else if (m && m[1] !== '') {
      start = Number(m[1]);
      if (m[2] !== '') end = Math.min(Number(m[2]), size - 1);
    }
    if (!m || start >= size || start > end) {
      res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    status = 206;
    base['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }

  res.writeHead(status, { ...base, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD' || size === 0) return res.end(); // nothing to read (an empty file can't be read from byte 0 to -1)
  sendFileBody(res, file, { start, end, highWaterMark: STREAM_READ_BYTES, patch, track: () => trackStream(req, file, size, label) });
}

// ---------- casting ----------
// Each browser sends a random ID (X-Lilin-Client), so the remote and "now playing" bar only show the
// TVs that browser started. Pages loaded before this existed send no ID; they're told apart by their
// Cloudflare Access login and address instead. Anyone can still pick any TV from the TV list.
const castOwners = new Map(); // deviceId -> who started what's playing
function clientOf(req) {
  const id = String(req.headers['x-lilin-client'] || '').replace(/[^\w-]/g, '').slice(0, 64);
  if (id) return id;
  const who = req.headers['cf-access-authenticated-user-email'] || '';
  const where = req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '';
  return `anon:${who}|${where}`;
}
const isMine = (req, deviceId) => castOwners.get(deviceId) === clientOf(req);
// The exact file each cast started with. An MP4 or audio-fixed copy can finish mid-playback, and
// switching files under a TV's range requests (different size and layout) breaks playback.
const castFiles = new Map(); // "kind:id" -> file
const castFile = (kind, id) => {
  const file = castFiles.get(`${kind}:${id}`);
  return file && fs.existsSync(file) ? file : null;
};
async function resolveMedia(kind, id, subLang = null) {
  const file = converter.preferConverted(await sourceFile(kind, id));
  let stat;
  try { stat = await fs.promises.stat(file); } catch { throw new HttpError(404, 'That file is no longer on the server.'); }
  castFiles.set(`${kind}:${id}`, file);
  const name = path.basename(file);
  const ext = path.extname(name).slice(1).toLowerCase();
  const info = parseName(name);
  const episode = info.season != null ? `S${String(info.season).padStart(2, '0')} E${String(info.episode).padStart(2, '0')}` : null;
  let subUrl = null;
  if (subLang) {
    const srt = await subtitles.ensureSubtitle(file, infoFor(file), subLang);
    subsync.ensureSync(srt, file);
    subUrl = `http://${LAN_IP}:${PORT}/api/subs/file/${kind}/${id}/${subLang}.srt`;
  }
  return {
    // Some TVs infer the format from the file name at the end of the URL.
    url: `http://${LAN_IP}:${PORT}/api/stream/${kind}/${id}/${subLang ? `sub-${subLang}/` : ''}${encodeURIComponent(name)}`,
    subUrl,
    subLang,
    title: info.title,
    subtitle: episode || (info.year ? String(info.year) : ''),
    mime: MIME[`.${ext}`] || 'video/mp4',
    size: stat.size,
    ext,
    ref: { kind, id: String(id) },
  };
}

// What a TV is sent. Smart TVs (DLNA) take the subtitle file next to the video; an Apple TV only shows subtitles
// inside the stream, and only opens some formats (tvLink).
async function castMedia(deviceId, kind, id, sub, user = null) {
  const appleTv = cast.knownDevices().find((d) => d.id === deviceId)?.kind === 'airplay';
  if (!appleTv) return resolveMedia(kind, id, sub);
  const media = await resolveMedia(kind, id, null);
  const link = await tvLink(user, kind, id, { sub, lan: true });
  if (link.ext !== 'm3u8') return { ...media, url: link.url, ext: link.ext, mime: MIME[`.${link.ext}`] || 'video/mp4', size: null };
  return { ...media, url: link.url, ext: 'm3u8', mime: 'application/vnd.apple.mpegurl', size: null, subLang: sub };
}

const NOTES_JSON_MAX_BYTES = 6 * 1024 * 1024; // 1M-char notes plus UTF-8/JSON overhead; other APIs keep the 100 KB default.
async function readJson(req, maxBytes = 100_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > maxBytes) throw new HttpError(413, 'Request too large.');
    chunks.push(c);
  }
  try { return parseOutsideJson(Buffer.concat(chunks).toString() || '{}'); } catch { throw new HttpError(400, 'Invalid JSON.'); }
}

// ---------- API routes ----------
// "Dune (2021)", "Severance S02 E03": how a file is named in the activity log.
// Episodes are converted to MP4 keeping their HEVC video (fast, full quality, plays on TVs, iPhones,
// Safari and Chrome). A browser without HEVC (Firefox, Zen) needs an H.264 copy, which takes a minute
// or two per episode. When one episode needs it, the next NEXT_EPISODES of the show get theirs made in
// the background, so the next episode starts right away.
// Sound works the same way: E-AC-3/DTS plays in Edge but is silent in Chrome and Firefox until the browser copy
// with stereo AAC exists, so the next episodes' copies are made ahead too (converter.queueBrowserAudio).
// The player asks every 3 s while a copy is made: once per episode and browser kind every 10 minutes is enough.
const NEXT_EPISODES = Math.max(0, Number(process.env.PREPARE_NEXT_EPISODES ?? 2) || 0);
const nextPrepared = new Map();
async function prepareNextEpisodes(source, plays) {
  if (!NEXT_EPISODES || converter.liveBrowserStreams()) return; // live streams need nothing made ahead
  const seenKey = `${source}|${[...plays].sort().join(',')}`;
  if (Date.now() - (nextPrepared.get(seenKey) || 0) < 10 * 60_000) return;
  nextPrepared.set(seenKey, Date.now());
  if (nextPrepared.size > 200) nextPrepared.delete(nextPrepared.keys().next().value);
  const items = await scanLibrary();
  const all = libraryCache.all || items || [];
  const here = all.find((i) => samePath(i.full, source)) || items.find((i) => samePath(converter.preferConverted(i.full), source));
  if (!here || here.season == null) return;
  const key = shows.showKey(here.title);
  const order = (i) => i.season * 10000 + i.episode;
  const seen = new Set();
  const next = items
    .filter((i) => i.season != null && shows.showKey(i.title) === key && order(i) > order(here))
    .sort((a, b) => order(a) - order(b))
    .filter((i) => !seen.has(order(i)) && seen.add(order(i))) // one file per episode
    .slice(0, NEXT_EPISODES);
  for (const i of next) {
    const served = converter.preferConverted(i.full);
    const v = await converter.probeVideo(served).catch(() => null);
    if (v && !converter.videoBrowserSafe(v, { hevc: plays.has('hevc') }) && converter.queueBrowserVideo(i.full)) {
      console.log(`[convert] getting the next episode ready for this browser: ${path.basename(served)}`);
    }
    // What this browser would get for it now: no sound (or late sound) means its browser copy is made ahead.
    const forBrowser = converter.preferConverted(i.full, { browser: true, hevc: plays.has('hevc') });
    const tracks = await converter.probeAudio(forBrowser).catch(() => null);
    const main = tracks?.[0]?.codec;
    const soundOk = !main || ((converter.BROWSER_AUDIO.has(main) || plays.has(main)) && converter.isAligned(tracks));
    if (!soundOk && converter.queueBrowserAudio(i.full)) {
      console.log(`[convert] getting the next episode's sound ready for this browser: ${path.basename(forBrowser)}`);
    }
  }
}

// Other episodes of the same show and season, nearest first (the next one before the previous one),
// one file per episode, as originals; plus the next episode's file.
async function creditPeers(file) {
  const items = await scanLibrary();
  const all = libraryCache.all || items || [];
  const here = all.find((i) => samePath(i.full, file));
  if (!here || here.season == null || here.episode == null) return { siblings: [], film: !!here && here.season == null && here.episode == null };
  const key = shows.showKey(here.title);
  const rank = (i) => Math.abs(i.episode - here.episode) * 2 + (i.episode < here.episode ? 1 : 0);
  const seen = new Set([here.episode]);
  const siblings = all
    .filter((i) => i.season === here.season && i.episode != null && shows.showKey(i.title) === key)
    .map((i) => ({ episode: i.episode, full: converter.originalFor(i.full) || i.full }))
    .sort((a, b) => rank(a) - rank(b) || a.full.localeCompare(b.full))
    .filter((i) => !seen.has(i.episode) && seen.add(i.episode));
  // season: the whole season, nearest first, for a theme song another episode's neighbours found (credits.js themeIntro).
  return { siblings: siblings.slice(0, 4).map((i) => i.full), season: siblings.map((i) => i.full), next: siblings.find((i) => i.episode === here.episode + 1)?.full };
}

// Skip recap: up to six episodes before this one in the show's order (originals, nearest first), across
// seasons, so a premiere's "Previously on" is compared with the last season's finale.
async function recapPeers(file) {
  const items = await scanLibrary();
  const all = libraryCache.all || items || [];
  const here = all.find((i) => samePath(i.full, file));
  if (!here || here.season == null || here.episode == null) return [];
  const key = shows.showKey(here.title);
  const seen = new Set();
  return all
    .filter((i) => i.season != null && i.episode != null && shows.showKey(i.title) === key
      && (i.season < here.season || (i.season === here.season && i.episode < here.episode)))
    .sort((a, b) => b.season - a.season || b.episode - a.episode || a.full.localeCompare(b.full))
    .filter((i) => !seen.has(`${i.season}|${i.episode}`) && seen.add(`${i.season}|${i.episode}`))
    .slice(0, 6).map((i) => converter.originalFor(i.full) || i.full);
}
const CREDITS_WAIT = 4000;
const englishSidecar = (file) => subtitles.findSidecar(file, 'en') || [...subtitles.localLanguages(file)].map((l) => subtitles.findSidecar(file, l)).find(Boolean) || null;
// The audio is compared with the two nearest earlier episodes; the subtitles with up to six (cheap to read).
async function recapOf(file, siblings, options) {
  const earlier = await recapPeers(file);
  const earlierSubs = earlier.map((f) => subtitles.findSidecar(f, 'en')).filter(Boolean);
  return recapFor(file, earlier.slice(0, 2), siblings, subtitles.findSidecar(file, 'en') || null, earlierSubs, options);
}

// theme: every episode of the show a file belongs to (originals), for its theme music. Nothing is decoded here.
const themeMusic = createThemeMusic({ dir: path.join(CACHE_DIR, 'theme-music'), storedIntro, idle: () => !load.watching(),
  search: async (file) => { const peers = await creditPeers(file); return introFor(file, peers.siblings, { season: peers.season }); } });
async function themeEpisodes(file) {
  const items = await scanLibrary();
  const all = libraryCache.all || items || [];
  const here = all.find((i) => samePath(i.full, file));
  if (!here || here.season == null || here.episode == null) return null;
  const key = shows.showKey(here.title);
  const mine = all.filter((i) => i.season != null && i.episode != null && shows.showKey(i.title) === key);
  const copies = new Set(mine.filter((i) => converter.needsConversion(i.full)).map((i) => converter.twinPath(i.full)));
  // An MP4 copy's original is listed too, and Skip intro's findings are kept under the original.
  return { key, episodes: mine.filter((i) => !copies.has(i.full)).map((i) => ({ file: i.full, season: i.season, episode: i.episode })) };
}

// Skip intro and Up next for a whole season, worked out when its episodes arrive. Otherwise the first
// play has to compare the audio itself, and the button can turn up after the intro has passed. One
// decode at a time, so someone pressing play waits for the one in progress at most, and with longer
// pauses while anyone is watching. Saved, so a restart carries on where it was.
const PREP_FILE = path.join(DATA_DIR, '.lilin-prep-seasons.json');
const seasonsToPrep = new Map((() => { try { return JSON.parse(fs.readFileSync(PREP_FILE, 'utf8')); } catch { return []; } })());
const savePrepSeasons = () => { try { fs.writeFileSync(PREP_FILE, JSON.stringify([...seasonsToPrep])); } catch (e) { console.warn(`[prep] ${e.message}`); } };
let prepRunning = false;
const PREP_DELAY = 30e3; // episodes of a pack land in a burst
const RECAP_WAIT = 25e3; // a play waits this long for Skip recap's first look; it carries on for next time
function startSeasonPrep() {
  if (prepRunning || !seasonsToPrep.size) return;
  prepRunning = true;
  setTimeout(() => runSeasonPrep().catch((e) => console.warn(`[prep] ${e.message}`)).finally(() => { prepRunning = false; }), PREP_DELAY).unref();
}
function prepSeasonOf(file) {
  const { title, season, episode } = parseFile(file);
  if (season == null || episode == null) return;
  const key = shows.showKey(title);
  seasonsToPrep.set(`${key}|${season}`, { key, season });
  savePrepSeasons();
  startSeasonPrep();
}
async function runSeasonPrep() {
  for (let next; (next = seasonsToPrep.entries().next().value);) {
    const [id, job] = next;
    try { await prepSeason(job); } catch (e) { console.warn(`[prep] ${e.message}`); }
    if (seasonsToPrep.get(id) === job) { seasonsToPrep.delete(id); savePrepSeasons(); } // more arrived meanwhile: goes again
  }
}
async function prepSeason({ key, season, sweep = false }) {
  await scanLibrary();
  const files = new Set((libraryCache.all || [])
    .filter((i) => i.season === season && i.episode != null && shows.showKey(i.title) === key)
    .sort((a, b) => a.episode - b.episode)
    .map((i) => converter.originalFor(i.full) || i.full));
  for (const file of files) {
    const { siblings, season: all } = await creditPeers(file);
    await introFor(file, siblings, { season: all });
    await creditsFor(file, siblings);
    await recapOf(file, siblings, { audio: !sweep });
    await new Promise((resolve) => { setTimeout(resolve, load.watching() ? 15e3 : 1e3); });
  }
  // A theme found only by a later pair of episodes: the earlier ones look for it now (cheap when none was found).
  for (const file of files) {
    if (storedIntro(file)) continue;
    const { siblings, season: all } = await creditPeers(file);
    await introFor(file, siblings, { season: all });
  }
  if (files.size) console.log(`[prep] Skip intro, Skip recap and Up next ready for ${files.size} files of ${key} season ${season}`);
}
setTimeout(startSeasonPrep, 60e3).unref();
// Seasons that never got that (episodes that arrived some other way: a pack finishing after its first episode,
// files copied in by hand, ones whose findings were evicted) are found by a sweep of the library, so Skip
// intro is ready before anyone presses play. The sweep only reads the openings; recaps come from subtitles.
const PREP_SWEEP_EVERY = 6 * 3600e3;
async function prepUncheckedSeasons() {
  await scanLibrary();
  const seasons = new Map();
  for (const i of libraryCache.all || []) {
    if (i.season == null || i.episode == null) continue;
    const id = `${shows.showKey(i.title)}|${i.season}`;
    const s = seasons.get(id) || { key: shows.showKey(i.title), season: i.season, episodes: new Set(), files: [] };
    s.episodes.add(i.episode);
    s.files.push(converter.originalFor(i.full) || i.full);
    seasons.set(id, s);
  }
  let queued = 0;
  for (const [id, s] of seasons) {
    if (s.episodes.size < 2 || seasonsToPrep.has(id) || !s.files.some(introUnchecked)) continue;
    seasonsToPrep.set(id, { key: s.key, season: s.season, sweep: true });
    queued++;
  }
  if (queued) { console.log(`[prep] sweep: ${queued} seasons without Skip intro checks queued`); savePrepSeasons(); startSeasonPrep(); }
}
setTimeout(() => prepUncheckedSeasons().catch((e) => console.warn(`[prep] sweep: ${e.message}`)), 10 * 60e3).unref();
setInterval(() => prepUncheckedSeasons().catch((e) => console.warn(`[prep] sweep: ${e.message}`)), PREP_SWEEP_EVERY).unref();

function titleOf(file) {
  const info = parseFile(file); // a full path: "Show/Season 1/S01E05.mkv" takes the show's folder name
  const ep = info.season != null ? ` S${String(info.season).padStart(2, '0')} E${String(info.episode).padStart(2, '0')}` : '';
  return `${info.title}${info.year && !ep ? ` (${info.year})` : ''}${ep}`;
}

// Activity's name for a video file: TMDB's name when the cache knows the film or show ("Big Stan (2007)", "Percy Jackson
// and the Olympians S03 E08"), else titleOf the file. Every line about one video uses it (play, stop, finish, subtitles,
// offline), so the page can put a start and its stop on one line (ebi 2026-12-15: lines said the same video three ways).
const epTag = (season, episode) => ` S${String(season).padStart(2, '0')} E${String(episode).padStart(2, '0')}`;
function activityName(file) {
  try {
    const info = parseFile(file);
    if (info.season != null && Number.isFinite(Number(info.episode))) {
      const show = shows.knownShow(info.title, info.year);
      if (show?.title) return `${show.title}${epTag(info.season, info.episode)}`;
    } else if (info.season == null) {
      const film = shows.knownFilm(accounts.mediaKey(file), info.title, info.year);
      if (film?.id && film.title) return `${film.title}${film.year ? ` (${film.year})` : ''}`;
    }
  } catch { /* named from the file below */ }
  return titleOf(file);
}

// Activity: what the player had open, named like the 'play' lines (activityName of the file) when the file can still be
// found, otherwise by its TMDB id (titleKey), otherwise from what the player says it is (Play now, the TV apps, a file
// that has gone since).
async function playedTitle({ kind, id, about } = {}) {
  if ((kind === 'lib' || kind === 'dl') && id) {
    try { const file = await sourceFile(kind, String(id)); if (file) return activityName(file); } catch { /* gone or not ours to name */ }
  }
  const a = about && typeof about === 'object' ? about : {};
  const n = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const season = n(a.season), episode = n(a.episode);
  const key = /^(movie|tv):(\d{1,9})$/.exec(String(a.titleKey || ''));
  const known = key && shows.knownName(key[1], key[2]);
  if (known && key[1] === 'tv' && season != null && episode != null) return `${known.title}${epTag(season, episode)}`;
  if (known && key[1] === 'movie') return `${known.title}${known.year ? ` (${known.year})` : ''}`;
  const name = String(a.title || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!name) return null;
  return season != null && episode != null ? `${name}${epTag(season, episode)}` : name;
}
const secondsOrNull = (v) => (v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.min(Number(v), 48 * 3600));
// Activity: searches are logged once the person stops typing (the page searches as they type), so "d", "du", "dun"
// don't each get a line. One pending search per person and kind of search. A typed search asks for titles and for
// lines (quote search) at once: that is one search, logged as a title search with the titles found, or as a line
// search when only lines turned something up.
const pendingSearches = new Map(); // who|kind -> { timer, q, headers, found, meta }
function searchMeta({ found, meta }) {
  if (!('title' in found) && !('lines' in found)) return meta;
  const { title, lines } = found;
  if (title > 0 || (title != null && !(lines > 0))) return { ...meta, results: title };
  return { ...meta, results: lines, mode: 'lines' };
}
// Activity's episode lines name the season by TMDB's name when it has a real one ("Initial D · Fourth Stage E08"):
// { show: { season: name } } for the shows in these lines, from the cached show details (no TMDB calls).
function activitySeasonNames(lines) {
  const out = {};
  for (const line of lines) {
    const m = /^(?:.* subtitles for )?(.+?) (?:S(\d+) E\d+(?:[–,-].*)?|season (\d+)(?:, .*)?)$/.exec(String(line || ''));
    if (!m || out[m[1]]) continue;
    const seasons = shows.knownShowNamed(m[1])?.seasons || {};
    const named = Object.fromEntries(Object.entries(seasons).map(([n, x]) => [n, seasonTitle(x?.name)]).filter(([, x]) => x));
    if (Object.keys(named).length) out[m[1]] = named;
  }
  return out;
}

function noteSearch(req, user, mode, q, meta = {}) {
  if (req.viewAs) return; // view as: an owner's searches while looking as someone aren't that person's
  const kind = mode === 'lines' ? 'title' : mode;
  const key = `${user?.id ?? clientAddress(req)}|${kind}`;
  const was = pendingSearches.get(key);
  if (was) clearTimeout(was.timer);
  const found = was && was.q === q && kind === 'title' ? was.found : {};
  if (kind === 'title') found[mode] = meta.results;
  const { results, ...rest } = meta;
  const entry = { q, headers: req.headers, found, meta: kind === 'title' ? rest : { ...meta, mode } };
  entry.timer = setTimeout(() => {
    pendingSearches.delete(key);
    activity.record({ headers: entry.headers }, 'search', entry.q, { quietMs: 10 * 60000, meta: searchMeta(entry) });
  }, 4000);
  entry.timer.unref?.();
  pendingSearches.set(key, entry);
}

// Notifications for files that just landed in people's libraries: "ready to watch" for the people who
// downloaded them, and "new episode" for others who have that show in their library.
const watchInvitesSent = new Map(); // room|person -> when they were last invited
const pushTestsSent = new Map();
let agentPushes = []; // times of recent agent notifications (rate limit)
const announcedEpisodes = new Set(); // media keys already announced as new episodes since startup
setInterval(() => { for (const [k, at] of watchInvitesSent) if (Date.now() - at > 120000) watchInvitesSent.delete(k); }, 600000).unref();
// together: watch-along pacts (pacts.js, pacts-api.js). A show's seasons as a pact counts them: TMDB's, with anime's
// running episode numbers; null without TMDB (pacts then compare episodes without a progress track).
async function pactShowMap(id) {
  if (!tmdbOn()) return null;
  const d = await cachedTmdb(`/tv/${id}`, {}, 6 * 3600 * 1000);
  const starts = anime.isAnimeDetails(d) ? await anime.seasonStarts(Number(id), (ep) => cachedTmdb(ep, {}, 6 * 3600 * 1000), d).catch(() => []) : [];
  const map = pacts.showMapFrom(d, starts);
  return map && { ...map, tab: tabTaste.tabOf(d) };
}
const pactApi = createPactApi({ sendJson, readJson, notify, publish: live.publish, showMap: pactShowMap, card: profileCard,
  rooms: watchRooms, roomInvited: watchInvitesSent, record: (req, action, detail) => activity.record(req, action, detail) });
setInterval(() => pactApi.tick(), 5 * 60 * 1000).unref(); // "is waiting for you" that fell in the night goes out after 09:00
const pushTitle = (title) => shows.knownShow(title, null)?.title || title;
const announcedListFilms = new Set(); // films already announced to the people with them on My list, since startup
// "New episode" pushes are for episodes that just came out (TMDB air date in the last two weeks), not old
// episodes that just landed on Lilin. A show TMDB doesn't know never counts as new.
const NEW_EPISODE_DAYS = 14;
async function justAired(info) {
  const show = shows.knownShow(info.title, info.year);
  if (!show?.id || info.season == null || info.episode == null) return null;
  let date = show.episodes?.[info.season]?.[info.episode]?.airDate;
  if (!date && tmdbOn()) {
    const d = await cachedTmdb(`/tv/${show.id}/season/${info.season}`, {}, 6 * 3600 * 1000).catch(() => null);
    date = (d?.episodes || []).find((e) => e.episode_number === info.episode)?.air_date;
  }
  const age = date ? (Date.now() - Date.parse(date)) / 86400000 : NaN;
  return age >= -1 && age <= NEW_EPISODE_DAYS ? show.id : null;
}
// Does a file that just landed fulfil this wait (waits.js)? Same show or film by name, and the season / episode.
function arrivalFits(w, info) {
  if (!info?.title || shows.showKey(info.title) !== shows.showKey(w.title)) return false;
  if (w.type === 'movie') return info.season == null;
  if (info.season !== w.season) return false;
  return w.episode == null || (info.episode != null && w.episode >= info.episode && w.episode <= (info.episodeEnd ?? info.episode));
}
// Where a notification about a title goes: its page (app.js openTitleLink), or what plays instantly when TMDB doesn't know it.
const titleLink = (type, id) => (/^\d{1,9}$/.test(String(id ?? '')) ? `/?title=${type}:${id}` : '/#discover/instant');
async function filmLink(full, info, hash = null) {
  const picked = hash && shows.filmDownload(hash)?.id;
  if (picked) return titleLink('movie', picked);
  const item = { id: 'push', title: info.title, year: info.year, season: null, full, mediaKey: accounts.mediaKey(full) };
  const found = await shows.filmInfo([item], tmdbOn() ? tmdb : null).catch(() => null);
  return titleLink('movie', found?.get('push')?.tmdbId);
}
// The page for files that landed together: one show's, one film's, else Discover's Instant filter.
async function arrivalLink(hash, files, infos, shown) {
  if (shown.size !== 1) return '/#discover/instant';
  if (infos[0].season == null) return filmLink(files[0], infos[0], hash);
  return titleLink('tv', shows.showDownload(hash)?.id || shows.knownShow(infos[0].title, infos[0].year)?.id);
}
async function announceArrivals(hash, arrived, claimants) {
  for (const files of arrived.values()) for (const file of files) {
    if (pressureHistory.returned(accounts.mediaKey(file))) console.log('[disk-pressure] one download fetched again');
  }
  const follows = new Map(); // person -> show keys they follow (shows on My list, watchlist.js)
  for (const r of watchlist.followers()) {
    if (!follows.has(r.user_id)) follows.set(r.user_id, new Set());
    follows.get(r.user_id).add(shows.showKey(r.title));
  }
  const listed = new Map(); // person -> "film:key" / "tv:key" -> the title as their list has it
  for (const r of watchlist.listed()) {
    if (!listed.has(r.user_id)) listed.set(r.user_id, new Map());
    listed.get(r.user_id).set(`${r.type === 'tv' ? 'tv' : 'film'}:${shows.showKey(r.title)}`, r.title);
  }
  const listName = (userId, key) => listed.get(userId)?.get(key) || null;
  for (const [userId, files] of arrived) {
    const infos = files.map(parseFile);
    const shown = new Set(infos.map((i) => (i.season != null ? shows.showKey(i.title) : `film:${i.title}`)));
    // Something they were waiting for (waits.js): "it's here", opening it ready to play, instead of the usual line.
    const waited = waitStore.arrived(userId, hash, (w) => infos.some((i) => arrivalFits(w, i)));
    if (waited.length) {
      for (const w of waited) {
        notify([userId], 'mylist', { ...waitHere(w), tag: `wait-${w.id}` });
        live.publish('waits', { audience: 'user', userId });
      }
      live.publish('waits', { audience: 'admin' });
      continue;
    }
    const url = await arrivalLink(hash, files, infos, shown);
    // From My list: the film it was waiting for, or the season a show on it starts with.
    const filmName = files.length === 1 && infos[0].season == null ? listName(userId, `film:${shows.showKey(infos[0].title)}`) : null;
    const showName = shown.size === 1 && infos[0].season != null && files.length > 1 ? listName(userId, `tv:${[...shown][0]}`) : null;
    if (filmName || showName) {
      if (filmName) announcedListFilms.add(`film:${shows.showKey(infos[0].title)}`);
      notify([userId], 'mylist', { title: filmName ? `From My list: ${filmName} is ready` : `From My list: ${files.length} episodes of ${showName} are ready`,
        body: filmName ? 'A good copy just downloaded. It plays instantly now. Tap to watch.' : 'They play instantly now. Tap to watch.',
        url, tag: `download-${hash.toLowerCase()}` });
      continue;
    }
    // A followed show's episodes that downloaded by themselves count as new episodes.
    if (shown.size === 1 && infos[0].season != null && follows.get(userId)?.has([...shown][0])
      && (await Promise.all(infos.map(justAired))).every(Boolean)) {
      const name = pushTitle(infos[0].title);
      notify([userId], 'episode', { title: files.length === 1 ? `New episode of ${name}` : `${files.length} new episodes of ${name}`,
        body: files.length === 1 ? `${titleOf(files[0])} plays instantly now. Tap to watch.` : 'They play instantly now. Tap to watch.', url, tag: `download-${hash.toLowerCase()}` });
      continue;
    }
    let title;
    if (files.length === 1) title = `${titleOf(files[0])} is ready`;
    else if (shown.size === 1 && infos[0].season != null) title = `${files.length} episodes of ${pushTitle(infos[0].title)} are ready`;
    else title = `${files.length} videos are ready`;
    // Its own page; several titles at once: Discover's Instant filter has them.
    notify([userId], 'download', { title, body: files.length === 1 ? 'It plays instantly now. Tap to watch.' : 'They play instantly now. Tap to watch.',
      url, tag: `download-${hash.toLowerCase()}` });
  }
  // A film on someone else's list landed (someone got it): they hear once that it plays now.
  const skipList = new Set(claimants);
  if (announcedListFilms.size > 2000) announcedListFilms.clear();
  for (const full of new Set([...arrived.values()].flat())) {
    const info = parseFile(full);
    if (info.season != null) continue;
    const key = `film:${shows.showKey(info.title)}`;
    const people = [...listed.keys()].filter((id) => !skipList.has(id) && listName(id, key));
    if (!people.length || announcedListFilms.has(key)) continue;
    announcedListFilms.add(key);
    const url = await filmLink(full, info);
    for (const id of people) notify([id], 'mylist', { title: `From My list: ${listName(id, key)} is on Lilin`,
      body: 'A good copy just arrived. It plays instantly now. Tap to watch.', url, tag: `mylist-${key}`.slice(0, 64) });
  }
  // New episodes: everyone else who actually watches the show (has finished at least one episode of it) hears
  // once per episode, and only for episodes that just aired, not old ones someone just downloaded.
  const episodes = [...new Set([...arrived.values()].flat())].map((full) => ({ key: accounts.mediaKey(full), info: parseFile(full) }))
    .filter((e) => e.key && e.info.season != null && !announcedEpisodes.has(e.key));
  if (!episodes.length) return;
  const skip = new Set(claimants);
  const byShow = new Map();
  if (announcedEpisodes.size > 5000) announcedEpisodes.clear();
  for (const e of episodes) {
    announcedEpisodes.add(e.key);
    const id = await justAired(e.info);
    if (!id) continue;
    byShow.set(id, [...(byShow.get(id) || []), e]);
  }
  const label = (i) => `S${String(i.season).padStart(2, '0')} E${String(i.episode).padStart(2, '0')}`;
  for (const [id, eps] of byShow) {
    const people = social.showWatchers(`tv:${id}`).filter((uid) => !skip.has(uid));
    if (!people.length) continue;
    eps.sort((a, b) => a.info.season - b.info.season || a.info.episode - b.info.episode);
    const name = pushTitle(eps[0].info.title);
    notify(people, 'episode', {
      title: eps.length === 1 ? `New episode of ${name}` : `${eps.length} new episodes of ${name}`,
      body: eps.length === 1 ? `${label(eps[0].info)} just came out and is on Lilin. Find it on the show’s page to add it to your library.`
        : `${label(eps[0].info)} to ${label(eps.at(-1).info)} just came out and are on Lilin. Find them on the show’s page to add them to your library.`,
      url: titleLink('tv', id), tag: `episode-${id}`.slice(0, 64),
    });
  }
}

// /api/client/report: a few log lines a minute per person at most.
const clientReports = new Map();
// A voice assistant or script on a home machine acting for the owner ("remove X as a friend", "read me the
// open bug reports"): HOUSE_TOKEN straight from the home network plus `x-lilin-as: owner`, and only these calls.
const OWNER_AGENT_CALLS = [
  ['GET', /^\/api\/friends(\/search)?$/],
  ['POST', /^\/api\/friends\/(request|accept|remove)$/],
  ['GET', /^\/api\/ideas$/],
  ['POST', /^\/api\/ideas\/[a-f0-9]{8}$/],
  ['GET', /^\/api\/activity$/],
];
const ownerAgentCall = (method, p) => OWNER_AGENT_CALLS.some(([m, re]) => m === method && re.test(p));

// Comics → EPUB: one at a time per person and two in the whole house (every page goes through ffmpeg).
const epubJobs = new Map(); // user id → { gone, done }
async function mangaEpubDownload(req, res, user, from, to, check = false) {
  if (!Number.isInteger(from) || from <= 0) throw new HttpError(400, 'Pick the chapters first.');
  // Safari asks "download this?" and may then fetch the link afresh: the dropped first try winds down, then this one starts.
  const last = epubJobs.get(user.id);
  if (last?.gone) await Promise.race([last.done, new Promise((r) => setTimeout(r, 20000))]);
  if (epubJobs.has(user.id)) throw new HttpError(429, 'Your last EPUB is still being made. Try again when it has downloaded.');
  if (epubJobs.size >= 2) throw new HttpError(503, 'Two EPUBs are being made right now. Try again in a minute.');
  const job = { gone: false };
  let ended;
  job.done = new Promise((r) => { ended = r; });
  epubJobs.set(user.id, job);
  try {
    const run = await manga.chapterRun(from, Number.isInteger(to) && to > 0 ? to : from);
    if (run.chapters.length > mangaEpub.MAX_CHAPTERS) throw new HttpError(400, `At most ${mangaEpub.MAX_CHAPTERS} chapters in one EPUB.`);
    await manga.pageCount(run.chapters[0].id); // the source answers before the download starts (a clear error if not)
    const name = mangaEpub.fileName(run.series, run.chapters);
    const saveUrl = check ? saveLink(user.id, `m-${from}-${Number.isInteger(to) && to > 0 ? to : from}`, name) : null; // the iPhone home-screen app's way (handleSave)
    if (check) return sendJson(res, 200, { ok: true, name, chapters: run.chapters.length, saveUrl }); // the page asks first, so a no comes back as words
    res.writeHead(200, {
      'Content-Type': 'application/epub+zip',
      'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    let go = null; // the write waiting for room
    res.on('drain', () => go?.());
    res.on('close', () => { if (!res.writableFinished) job.gone = true; go?.(); });
    const write = (b) => new Promise((resolve) => { if (job.gone || res.write(b)) resolve(); else go = resolve; });
    activity.record(req, 'read', `EPUB: ${run.series.title}, ${run.chapters.length === 1 ? run.chapters[0].name : `${run.chapters[0].name} – ${run.chapters.at(-1).name}`}`, { quietMs: 60000, user: user.email });
    const ok = await mangaEpub.writeEpub({
      series: run.series, chapters: run.chapters, write, stopped: () => job.gone,
      images: async (id) => mangaEpub.fetchAll(await manga.pageCount(id).catch(() => 0), (n) => manga.pageBytes(id, n)),
    });
    if (ok) res.end(); else res.destroy();
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof HttpError || !e.status) throw e;
    throw new HttpError(e.status, e.message);
  } finally { epubJobs.delete(user.id); ended(); }
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  let m;
  if (p.startsWith('/api/auth/')) return handleAuth(req, res, p);

  // House reports from the laptop/desktop (token + home network only; see house.js). Handled before
  // activity.seen() so the machines don't show up as people in the Activity tab.
  if (p === '/api/house/report') {
    if (!house.agentAllowed(req)) throw new HttpError(403, 'Not allowed.');
    house.acceptReport(req, await readJson(req));
    return sendJson(res, 200, { ok: true });
  }
  // An agent on one of the home machines (a script, Claude, Codex) asking the owner for attention: one push to the
  // owner's devices. Same gate as House reports (HOUSE_TOKEN, straight from the home network); max 1 per 20 s, 30 a day.
  if (p === '/api/agent/notify' && req.method === 'POST') {
    if (!house.agentAllowed(req)) throw new HttpError(403, 'Not allowed.');
    const body = await readJson(req);
    const title = String(body.title || '').trim().slice(0, 60);
    if (!title) throw new HttpError(400, 'A title is needed.');
    const owner = accounts.ownerUser();
    if (!owner || !push.hasDevice(owner.id)) return sendJson(res, 200, { sent: 0, reason: 'The owner has no device with notifications on.' });
    const now = Date.now();
    agentPushes = agentPushes.filter((t) => now - t < 86400000);
    if (agentPushes.length >= 30 || now - (agentPushes.at(-1) || 0) < 20000) throw new HttpError(429, 'Too many agent notifications; try again later.');
    agentPushes.push(now);
    const url = typeof body.url === 'string' && /^\/(?![\/\\])/.test(body.url) ? body.url.slice(0, 200) : '/';
    const sent = await notify([owner.id], 'agent', { title, body: String(body.body || '').trim().slice(0, 200), url });
    return sendJson(res, 200, { sent });
  }
  if (p === '/api/house/summary') {
    if (!house.agentAllowed(req) && !activity.isAdmin(req)) throw new HttpError(403, 'Not allowed.');
    return sendJson(res, 200, await house.houseSummary());
  }
  // What sharing costs the server right now (load.js): House → Sharing, Archfleet, the machines' panels.
  if (p === '/api/house/restore-continue' && req.method === 'POST') {
    if (!house.agentAllowed(req) && !activity.isAdmin(req)) throw new HttpError(403, 'Not allowed.');
    if (restoring) throw new HttpError(409, 'Already restoring.');
    const asked = await readJson(req).catch(() => null);
    const plan = Array.isArray(asked?.jobs) ? restoreContinueJobs(asked.jobs) : await restoreContinuePlan();
    const start = url.searchParams.get('dry') !== '1';
    if (start) restoring = restoreContinueRun(plan).finally(() => { restoring = null; });
    return sendJson(res, 200, { started: start, jobs: plan.map((g) => ({ title: g.title, type: g.body.type, season: g.body.season ?? null, episodes: g.body.episodes ?? null, for: g.user.name, rowOf: [...g.who], dub: g.dub })) });
  }
  if (p === '/api/house/load') {
    if (!house.agentAllowed(req) && !activity.isAdmin(req)) throw new HttpError(403, 'Not allowed.');
    return sendJson(res, 200, load.loadReport({ hours: url.searchParams.get('hours') === '24' ? 24 : 1 }));
  }
  // scout: the idea scout runner (agents/lilin-scout, SCOUT_TOKEN) reads the inbox, posts ideas and reports builds (scout.js).
  if (p === '/api/scout/ideas' || p.startsWith('/api/scout/ideas/')) {
    if (!scout.tokenAllowed(req)) throw new HttpError(scout.scoutConfigured() ? 403 : 404, scout.scoutConfigured() ? 'Wrong token.' : 'Set SCOUT_TOKEN in .env first.');
    if (p === '/api/scout/ideas' && req.method === 'GET') {
      return sendJson(res, 200, { ideas: scout.all(), member: ideas.all().map(({ id, kind, text, status, reply, created }) => ({ id, kind, text, status, reply, created })) });
    }
    let idea = null;
    if (p === '/api/scout/ideas' && req.method === 'POST') idea = scout.add(await readJson(req, 100_000), { taken: (id) => Boolean(ideas.byId(id)) });
    else if ((m = p.match(/^\/api\/scout\/ideas\/([a-f0-9]{8})$/)) && req.method === 'POST') idea = scout.update(m[1], await readJson(req, 100_000));
    else throw new HttpError(404, 'Not found.');
    live.publish('ideas', { audience: 'admin' });
    return sendJson(res, 200, { idea });
  }
  // Daily summaries from the screentime daemon on each machine (screentime.js). Its own token, so
  // a laptop can catch up on queued days; handled here so machines don't show up in Activity.
  if (p === '/api/screentime' && req.method === 'POST') {
    if (!screenTime.tokenAllowed(req)) throw new HttpError(screenTime.screenTimeConfigured() ? 403 : 404, screenTime.screenTimeConfigured() ? 'Wrong token.' : 'Set SCREENTIME_TOKEN in .env first.');
    try { return sendJson(res, 200, screenTime.acceptSummary(await readJson(req, 400_000))); } catch (err) {
      if (err.status) throw new HttpError(err.status, err.message);
      throw err;
    }
  }
  // `lilin-house boot` (root, on a dual-boot machine): reports its boot menu + network card and
  // gets back whether to restart, and into what (house.js, "power").
  if (p === '/api/house/boot' && req.method === 'POST') {
    if (!house.agentAllowed(req)) throw new HttpError(403, 'Not allowed.');
    return sendJson(res, 200, house.bootPoll(req, await readJson(req)));
  }

  // Signing in the TV app (tv.js): the TV asks for a code and waits; a signed-in phone approves it.
  // From the home network, or from anywhere through the TV gateway (/c/tv, tv-gateway.js): the code is only
  // good once a signed-in person enters it on their phone.
  if (p === '/api/tv/pair/start' && req.method === 'POST') {
    if (req.auth.remote && !req.tvGateway) throw new HttpError(403, 'Sign in a TV from the home network.');
    if (req.auth.remote && !tvPairLimit(addressBucket(clientAddress(req)))) throw Object.assign(new HttpError(429, 'Too many sign-in codes. Wait a few minutes and try again.'), { retryAfter: 600 });
    const started = tvPairing.start({ label: { kind: 'tv' }, where: signInPlace(req) });
    return sendJson(res, 200, { ...started, ...tvSignInExtras(started.code, clips.baseUrl(req)) });
  }
  if (p === '/api/tv/pair/poll') {
    if (req.auth.remote && !req.tvGateway) throw new HttpError(403, 'Sign in a TV from the home network.');
    return sendJson(res, 200, tvPairing.poll(url.searchParams.get('id')));
  }
  if (p === '/api/tv/version' && req.method === 'GET') {
    const q = url.searchParams;
    tvProfiles.beat(req.headers[TV_DEVICE_HEADER], { app: q.get('app'), video: q.get('on') === 'video', who: req.auth.email || req.auth.via || null, agent: agentOf(req) });
    return sendJson(res, 200, tvVersion());
  }
  // Profiles on a TV (tv-profiles.js): the TV checks in with its device key (a new one if it has none) and gets
  // the profiles someone added for it, each a TV session of its own. From the home network, through the TV gateway,
  // or with a TV's own session.
  if (p === '/api/tv/profiles/inbox' && req.method === 'GET') {
    if (req.auth.remote && !req.tvGateway && req.auth.via !== 'session') throw new HttpError(403, 'Sign in a TV from the home network.');
    if (req.auth.remote && !tvProfiles.knows(req.headers[TV_DEVICE_HEADER]) && !tvDeviceLimit(addressBucket(clientAddress(req)))) throw Object.assign(new HttpError(429, 'Too many sign-in codes. Wait a few minutes and try again.'), { retryAfter: 600 });
    const got = tvProfiles.inbox(req.headers[TV_DEVICE_HEADER], { address: clientAddress(req), who: req.auth.email || req.auth.via || '', agent: agentOf(req),
      home: !req.auth.remote && req.auth.via === 'home' });
    const profiles = got.drops.map((d) => {
      const u = accounts.userById(d.userId);
      return u && { token: d.token, id: u.id, name: u.name || accounts.displayNameFor(u.email) || '', avatar: u.avatar || '' };
    }).filter(Boolean);
    return sendJson(res, 200, { device: got.device, profiles });
  }

  const asOwner = req.headers['x-lilin-as'] !== undefined;
  if (asOwner && !(req.headers['x-lilin-as'] === 'owner' && house.agentAllowed(req) && ownerAgentCall(req.method, p))) throw new HttpError(403, 'Not allowed.');
  if (!asOwner) activity.seen(req);
  { // video requests often come without the Access email: remember who this visitor's address is
    const email = String(req.headers['cf-access-authenticated-user-email'] || '').trim().toLowerCase();
    if (email && req.headers['cf-connecting-ip'] && !req.viewAs) load.noteVisitor(req.headers['cf-connecting-ip'], accounts.displayNameFor(email)); // (view as: the address is the owner's)
  }
  const user = asOwner ? accounts.ownerUser() : accounts.userFor(req);
  // Live updates (live.js): one stream per open page, and every successful change announces itself.
  if (p === '/api/events' && req.method === 'GET') return live.subscribe(req, res, { userId: user.id, admin: activity.isAdmin(req), notes: activity.isAdmin(req) && Boolean(user.canSeeNotes), clips: canSeeClips(req), tab: url.searchParams.get('tab') });
  if (req.method === 'POST') res.once('finish', () => live.afterRequest(p, res.statusCode, { userId: user.id, tab: req.headers['x-lilin-tab'] }));

  // Watch-room links still require the normal Cloudflare sign-in. A room grants access to this
  // one title, without adding it to every participant's library or changing anyone's subtitles.
  // Watch rooms live in this worker's memory. A worker stepping back for an update still answers a request on a
  // kept-alive connection, but it doesn't know rooms started on the new worker and would say "this room has ended"
  // (ebi kicked out of a room, 2026-12-16). Send the request back: on a fresh connection it reaches the new worker.
  if (lifecycle.isDraining() && /^\/api\/watch(?:\/|$)/.test(p)) {
    res.setHeader('Connection', 'close'); res.setHeader('Retry-After', '1');
    return sendJson(res, 503, { error: 'Lilin is updating. Try again in a second.', retry: true });
  }
  if (p === '/api/watch/clock') return sendJson(res, 200, { serverNow: Date.now() });
  const watchMedia = (id) => {
    const full = librarySource(id);
    const key = accounts.mediaKey(full);
    if (!key || !accounts.hasEntry(user.id, key)) throw new HttpError(403, 'Add this title to your library before hosting a room.');
    return roomLibraryMedia(id);
  };
  // A video still downloading (Play now): whoever may watch the download may host a room on it.
  const watchPartMedia = async (id) => {
    if (!(await partialAccess(user, id))) throw new HttpError(409, 'This download has finished. Play it from your library.');
    let opened;
    try { opened = await partialStreams.open(id); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
    const file = opened.entry.file;
    const key = accounts.mediaKey(file);
    const info = parseFile(file);
    const film = info.season == null ? shows.knownFilm(key, info.title, info.year) : null;
    return { kind: 'part', id, mediaKey: key, ...info, title: film?.title || info.title, size: opened.entry.size, format: path.extname(file).slice(1) };
  };
  if (p === '/api/watch' && req.method === 'POST') {
    const body = await readJson(req);
    const id = String(body.id || '');
    const media = parsePartialId(id) ? await watchPartMedia(id) : watchMedia(id);
    const room = watchRooms.create(user, media, String(body.clientId || ''), Number(body.position || 0));
    activity.record(req, 'watch', `started a room for ${media.title}`);
    return sendJson(res, 200, room);
  }
  // Invite people to a room with a notification: anyone else who has Watch Together invites on.
  if ((m = p.match(/^\/api\/watch\/([A-Za-z0-9_-]{24})\/(invitees|invite)$/))) {
    const [, token, action] = m;
    const body = req.method === 'POST' ? await readJson(req) : {};
    const room = watchRooms.room(token);
    watchRooms.member(room, user, String(body.clientId || url.searchParams.get('clientId') || ''));
    if (room.live) throw new HttpError(409, 'Everyone can tune in to a channel from the Live tab.');
    // friends: restricted people share rooms by link only, and are never offered as invitees
    if (accounts.isRestricted(user)) throw new HttpError(403, 'Copy the room link and send it instead.');
    const inRoom = new Set([...room.members.values()].map((v) => v.userId));
    const invitees = accounts.listUsers().filter((u) => !inRoom.has(u.id) && !u.restricted && push.hasDevice(u.id) && u.settings?.pushWatch !== false)
      .map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));
    { const mine = new Set(friends.friendIds(user.id)); invitees.sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id))); } // friends first
    if (action === 'invitees') return sendJson(res, 200, { people: invitees });
    if (req.method !== 'POST') throw new HttpError(405, 'Unsupported watch-room action.');
    const allowedIds = new Set(invitees.map((u) => u.id));
    const ids = (Array.isArray(body.userIds) ? body.userIds : []).map(Number).filter((id) => allowedIds.has(id)).slice(0, 20)
      .filter((id) => { // one invite per person per room every two minutes
        const k = `${token}|${id}`, last = watchInvitesSent.get(k) || 0;
        if (Date.now() - last < 120000) return false;
        watchInvitesSent.set(k, Date.now());
        return true;
      });
    if (!ids.length) throw new HttpError(400, 'Choose someone to invite (each person can be invited once every two minutes).');
    const what = [room.media.title, room.media.season != null ? `S${String(room.media.season).padStart(2, '0')} E${String(room.media.episode).padStart(2, '0')}` : ''].filter(Boolean).join(' ');
    const sent = await notify(ids, 'watch', { title: `${user.name || 'Someone'} wants to watch with you`, body: `${what}. Tap to join the room.`, url: `/?watch=${token}`, tag: `watch-${token}` });
    activity.record(req, 'watch', `invited ${ids.length === 1 ? accounts.userById(ids[0])?.name : `${ids.length} people`} to ${room.media.title}`);
    return sendJson(res, 200, { invited: ids.length, sent });
  }
  // A party planned for later: the invite works right away and shows a countdown until it starts.
  if (p === '/api/watch/plan' && req.method === 'POST') {
    const body = await readJson(req);
    const media = watchMedia(String(body.id || ''));
    const room = watchRooms.plan(user, media, Number(body.startsAt));
    activity.record(req, 'watch', `planned a watch party for ${media.title}`);
    return sendJson(res, 200, room);
  }
  if (p === '/api/watch/parties') {
    const parties = watchRooms.parties(user);
    return sendJson(res, 200, { parties: req.headers['x-lilin-tv'] ? await roomPictures(parties) : parties });
  }
  // Live's Watch with someone: rooms going on now that you can join without a link. You see a room when its host is
  // your friend (friends.js), or when you were in it before; the host can take it off with the room panel's switch.
  // friends: restricted people share and join rooms by link only.
  if (p === '/api/watch/open') {
    if (accounts.isRestricted(user)) return sendJson(res, 200, { rooms: [] });
    const rooms = watchRooms.openRooms(user, (room, hostId) => friends.areFriends(user.id, hostId) || room.people.has(user.id));
    return sendJson(res, 200, { rooms: req.headers['x-lilin-tv'] ? await roomPictures(rooms) : rooms });
  }
  if (!LIVE_TV && /^\/api\/live(?:\/|$)/.test(p)) throw new HttpError(404, 'Live TV is off on this server.');
  // Live TV: the guide, tuning in (then the room's own /api/watch/<token>/… routes), the owner's channels.
  if (p === '/api/live') {
    const num = (k) => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : undefined);
    return sendJson(res, 200, await liveTv.guide(user, { from: num('from'), to: num('to') }));
  }
  if ((m = p.match(/^\/api\/live\/([\w-]{1,40})\/tune$/)) && req.method === 'POST') {
    const body = await readJson(req);
    try { return sendJson(res, 200, await liveTv.tune(user, m[1], String(body.clientId || ''))); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
  }
  // livechat: the owner takes a message out of a channel's chat
  if ((m = p.match(/^\/api\/live\/([\w-]{1,40})\/chat\/delete$/)) && req.method === 'POST') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can remove messages.');
    const body = await readJson(req);
    try { liveChat.remove(m[1], Number(body.id)); } catch (e) { throw new HttpError(e.status || 500, e.message); }
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/live/channels') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can make channels.');
    if (req.method === 'POST') {
      const body = await readJson(req);
      try {
        if (body.remove) { const gone = (await liveTv.editor()).channels?.find((c) => c.id === String(body.remove)); liveTv.removeChannel(String(body.remove)); activity.record(req, 'channel', gone?.name || String(body.remove), { meta: { removed: true } }); return sendJson(res, 200, await liveTv.editor()); }
        const saved = liveTv.saveChannel(body);
        activity.record(req, 'channel', saved?.name || String(body.name || ''), { quietMs: 60000 });
        return sendJson(res, 200, await liveTv.editor());
      } catch (e) { throw new HttpError(e.status || 500, e.message); }
    }
    return sendJson(res, 200, await liveTv.editor());
  }
  if ((m = p.match(/^\/api\/watch\/([A-Za-z0-9_-]{24})\/(preview|join|events|heartbeat|control|leave|play-link|part-status|switch|chat|react|schedule|cancel|listed)$/))) {
    const [, token, action] = m;
    if (action === 'preview') return sendJson(res, 200, watchRooms.preview(token));
    if (req.method === 'POST') {
      const body = await readJson(req);
      const client = String(body.clientId || '');
      if (action === 'cancel') { watchRooms.cancel(token, user); return sendJson(res, 200, { ok: true }); }
      if (action === 'listed') return sendJson(res, 200, watchRooms.setListed(token, user, client, body.listed));
      if (action === 'chat') return sendJson(res, 200, watchRooms.chat(token, user, client, body.text));
      if (action === 'react') return sendJson(res, 200, { ok: watchRooms.react(token, user, client, String(body.emoji || '')) });
      if (action === 'schedule') return sendJson(res, 200, watchRooms.schedule(token, user, client, body.startsAt ?? null));
      if (action === 'join') return sendJson(res, 200, watchRooms.join(token, user, client));
      if (action === 'heartbeat') return sendJson(res, 200, watchRooms.heartbeat(token, user, client, body));
      if (action === 'control') return sendJson(res, 200, watchRooms.control(token, user, client, body.action, body.position));
      if (action === 'audio') return sendJson(res, 200, watchRooms.setAudio(token, user, client, body.language));
      if (action === 'leave') { watchRooms.leave(token, user, client); return sendJson(res, 200, { ok: true }); }
      if (action === 'switch') {
        // The host takes the room from Play now to the finished file in the library.
        const room = watchRooms.room(token);
        watchRooms.member(room, user, client);
        if (room.host !== client) throw new HttpError(403, 'Only the host can switch the room to full quality.');
        if (room.media.kind !== 'part') throw new HttpError(409, 'This room is already playing the full-quality video.');
        const item = await libraryItemFor(room.media.mediaKey);
        if (!item) throw new HttpError(409, 'The full-quality video isn’t in the library yet.');
        return sendJson(res, 200, watchRooms.switchMedia(token, roomLibraryMedia(item.id), { user, client }));
      }
    }
    const client = String(url.searchParams.get('clientId') || '');
    const room = watchRooms.room(token);
    watchRooms.member(room, user, client);
    if (!room.media && ['play-link', 'part-status'].includes(action)) throw new HttpError(409, 'Nothing is on this channel right now.');
    // A room on a download: the room is the access, so guests need no part of the download themselves.
    if (action === 'play-link' && room.media.kind === 'part') return sendJson(res, 200, await partialLink(req, room.media.id));
    if (action === 'part-status') {
      if (room.media.kind !== 'part') return sendJson(res, 200, { done: true, libraryId: null });
      let opened;
      try { opened = await partialStreams.open(room.media.id); }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
      const status = partialStreams.status(opened.entry);
      return sendJson(res, 200, { ...status, libraryId: status.done ? (await libraryItemFor(room.media.mediaKey))?.id || null : null });
    }
    if (action === 'play-link') {
      const asked = String(url.searchParams.get('variant') || '');
      const variant = asked === 'browser-hevc' || /^phone(1080|720|480)$/.test(asked) ? asked : 'browser';
      // Each member's own browser: one that can't play the room's file as it is gets the live stream of it (liveChoice).
      // Its timeline is the file's, so the room keeps everyone at the same second as before.
      return sendJson(res, 200, await playLink(room.media.kind, room.media.id, variant, null, null, false, await autoQuality(req, url.searchParams.get('quality')), false, playsParam(url.searchParams)));
    }
    if (action === 'events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform',
        'CDN-Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      req.socket.setNoDelay(true);
      res.flushHeaders();
      const send = (state) => {
        if (res.destroyed || res.writableEnded) return;
        res.write(`data: ${JSON.stringify(state)}\n\n`);
        if (state.left || state.ended) res.end();
        else if (res.writableLength > 256 * 1024) res.destroy();
      };
      res.write('retry: 1000\n\n');
      const unsubscribe = watchRooms.subscribe(token, user, client, send);
      if (!watchRooms.room(token).live) live.publish('parties'); // Live's Watch with someone lists rooms someone is connected to
      const ping = setInterval(() => { if (!res.destroyed) res.write(': keepalive\n\n'); }, 10000);
      res.on('close', () => { clearInterval(ping); unsubscribe(); });
      return;
    }
    throw new HttpError(405, 'Unsupported watch-room action.');
  }

  // ---- notifications on this person's devices (push.js) ----
  if (p === '/api/push') return sendJson(res, 200, { publicKey: push.publicKey(), devices: push.devices(user.id) });
  if (p === '/api/push/subscribe' && req.method === 'POST') {
    const body = await readJson(req);
    const before = JSON.stringify(push.devices(user.id));
    const id = push.subscribe(user.id, body.subscription, body.label, String(body.replaces || ''));
    // Pages register themselves again whenever Settings opens: only a real change is announced, or they'd redraw in a loop.
    if (JSON.stringify(push.devices(user.id)) !== before) live.publish('push', { audience: 'user', userId: user.id });
    return sendJson(res, 200, { id, devices: push.devices(user.id) });
  }
  if (p === '/api/push/unsubscribe' && req.method === 'POST') {
    const body = await readJson(req);
    if (push.unsubscribe(user.id, { endpoint: String(body.endpoint || ''), id: String(body.id || '') })) live.publish('push', { audience: 'user', userId: user.id });
    return sendJson(res, 200, { devices: push.devices(user.id) });
  }
  if (p === '/api/push/test' && req.method === 'POST') {
    if (!push.hasDevice(user.id)) throw new HttpError(400, 'Turn notifications on for this device first.');
    if (Date.now() - (pushTestsSent.get(user.id) || 0) < 10000) throw new HttpError(429, 'Wait a few seconds before sending another test.');
    pushTestsSent.set(user.id, Date.now());
    const sent = await notify([user.id], 'test', { title: 'Notifications work', body: 'You’ll hear when downloads are ready, new episodes arrive and someone invites you to watch.', url: '/#settings', tag: 'test' });
    return sendJson(res, 200, { sent, devices: push.devices(user.id) });
  }

  // ---- the signed-in person: profile, preferences, watch progress ----
  if (p === '/api/me') {
    if (req.method === 'POST') {
      const next = accounts.updateMe(user, await readJson(req));
      watchRooms.renameUser(next);
      return sendJson(res, 200, { me: meOut(next, req) });
    }
    return sendJson(res, 200, { me: meOut(user, req) });
  }
  // nightfall (src/nightfall.js): the page says the scene started, so it never plays again.
  if (p === '/api/me/fx' && req.method === 'POST') return sendJson(res, 200, { ok: nightfall.played(user.id) });
  // Account → Switch to a username: the email is replaced by the account's id everywhere and deleted.
  if (p === '/api/me/username' && req.method === 'POST') {
    if (USERNAMES_PAUSED) throw new HttpError(503, 'Switching to a username is paused for now.');
    if (!oidc.configured) throw new HttpError(400, 'Usernames need Lilin to be the sign-in for Cloudflare (OIDC_* in .env).');
    const { username } = await readJson(req);
    const done = await usernames.switchToUsername(user, username);
    activity.record(req, 'signin', 'Switched to a username', { user: done.identity });
    return sendJson(res, 200, { ok: true, signIn: `@${done.handle}` });
  }
  // Profile pictures: anyone signed in sees everyone's (they show beside names all over Lilin).
  if ((m = p.match(/^\/api\/avatar\/(\d{1,9})$/)) && req.method === 'GET') {
    const found = accounts.avatarFile(Number(m[1]));
    if (!found) throw new HttpError(404, 'No picture.');
    res.writeHead(200, { 'Content-Type': found.type, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'private, no-cache' });
    return res.end(await fs.promises.readFile(found.file));
  }
  // POST an image to set your picture; an empty POST removes it.
  if (p === '/api/me/avatar' && req.method === 'POST') {
    const body = await readRaw(req, 700 * 1024, 'That picture is too large.');
    const image = body.length ? body : null;
    const next = accounts.setAvatar(user.id, image);
    watchRooms.renameUser(next);
    return sendJson(res, 200, { me: meOut(next, req) });
  }
  if (p.startsWith('/api/jellyfin') && await jellyfin.handleApi(req, res, p, user)) return;
  // Which pool a code is in: the QR says (on=web|tv); a typed code is looked up in both.
  const signInPool = (code, on) => (on === 'web' || (on !== 'tv' && !tvPairing.has(code) && webPairing.has(code)) ? 'web' : 'tv');
  // The phone, before saying yes to a scanned code: what's asking and roughly where it is.
  if (p === '/api/tv/pair/info' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    const on = signInPool(code, url.searchParams.get('on'));
    const pool = on === 'web' ? webPairing : tvPairing;
    const found = pool.peek(`u${user.id}`, code, { notFound: on === 'web' ? 'That code has expired or was already used. Show a new one on the computer.' : undefined });
    return sendJson(res, 200, { on, ...found });
  }
  if (p === '/api/tv/pair/approve' && req.method === 'POST') {
    const body = await readJson(req, 4096);
    if (signInPool(body.code, body.on) === 'web') {
      // A computer's sign-in page: it gets a normal session for this person when it next asks (/c/qr/poll).
      const email = req.auth.via === 'home' ? null : req.auth.email;
      if (!email) throw new HttpError(400, 'Sign in with your own account on this phone first: the shared home network account can’t sign in a computer.');
      if (!auth.hasPassword(email)) throw new HttpError(400, 'Pick a Lilin password first.');
      const result = webPairing.approve(`u${user.id}`, body.code, () => ({ email, name: user.name || accounts.displayNameFor(email) || '' }),
        { notFound: 'That code has expired or was already used. Show a new one on the computer.' });
      activity.record(req, 'signin', 'Signed in a computer by scanning a code');
      return sendJson(res, 200, result);
    }
    const email = req.auth.via === 'home' ? null : req.auth.email;
    const result = tvPairing.approve(`u${user.id}`, body.code, () => ({
      // The shared Home network account has no email: its TV simply uses home network access.
      token: email ? auth.createSession(req, email, 'Lilin TV app') : null,
      name: user.name || accounts.displayNameFor(email) || 'Home network',
    }));
    activity.record(req, 'signin', 'Signed in a TV');
    return sendJson(res, 200, result);
  }
  // Activity: someone closed the player (or moved on to another video) before the end: where they were, or that it
  // never got going at all (waited: how long they looked at the spinner). Finished ones come with the progress save.
  if (p === '/api/activity/exit' && req.method === 'POST') {
    const { kind, id, about, time, duration, loaded, waited, why, ref, only, skipped } = await readJson(req, 8192);
    activity.stoppedPlaying(req, typeof ref === 'string' ? ref : null); // no longer "Watching now"
    if (only === 'stop') return sendJson(res, 200, { ok: true }); // live TV / finished: nothing to log
    const title = await playedTitle({ kind, id, about });
    if (title) {
      const meta = loaded
        ? { time: secondsOrNull(time) ?? 0, duration: secondsOrNull(duration) ?? undefined, skipped: secondsOrNull(skipped) || undefined }
        : { loaded: false, waited: secondsOrNull(waited) ?? undefined, why: typeof why === 'string' ? why : undefined };
      activity.record(req, 'exit', title, { meta });
    }
    return sendJson(res, 200, { ok: true });
  }
  // exitwhy: "Something off?" after an early close (exit-why.js). /ask: may the page show the card now (the card then
  // counts as shown); /answer: one tap with the player's facts; GET: owners' Early exits; /handled: owners mark answers dealt with.
  if (p.startsWith('/api/exitwhy')) {
    if (p === '/api/exitwhy/ask' && req.method === 'POST') {
      const body = await readJson(req, 8192);
      // the shared home network account isn't one person; private mode leaves no traces
      if (req.auth.via === 'home' || privateMode.allowed(user.id)) return sendJson(res, 200, { ask: false, why: 'quiet' });
      const title = await playedTitle(body || {}).catch(() => null);
      return sendJson(res, 200, exitWhy.ask(user, { ...body, title: title || body?.about?.title }, { device: deviceName(req) }));
    }
    if (p === '/api/exitwhy/answer' && req.method === 'POST') {
      const body = await readJson(req, 16 * 1024);
      const diag = body?.diag && typeof body.diag === 'object' ? { ...body.diag } : null;
      // the file itself or its converted copy (as House → Pulse tells them apart)
      if (diag?.src === 'direct' && diag.served && body?.kind && body?.mediaId) {
        try { if (path.basename(await sourceFile(String(body.kind), String(body.mediaId))) !== String(diag.served)) diag.src = 'copy'; } catch { /* gone */ }
      }
      const { record, first } = exitWhy.answer(user, { ...body, diag });
      if (first) {
        activity.record(req, 'exitwhy', record.title, { meta: { reason: record.reason } });
        // the wrong episode or film: the owners hear at once (the file needs a look, not a statistic)
        const owners = accounts.listUsers().filter((u) => u.isOwner && u.id !== user.id).map((u) => u.id);
        if (record.reason === 'wrong' && owners.length) {
          notify(owners, 'idea', { title: `${record.name || 'Someone'} says this is the wrong episode or film`, body: record.title.slice(0, 160),
            url: '/?ideas=1#settings', tag: `exitwhy-${record.id}` });
        }
        if (record.reason !== 'just') live.publish('exitwhy', { audience: 'admin' });
      }
      return sendJson(res, 200, { ok: true, reason: record.reason });
    }
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can see early exits.');
    if (p === '/api/exitwhy' && req.method === 'GET') {
      const out = exitWhy.report({ days: Number(url.searchParams.get('days')) === 90 ? 90 : 30 });
      const face = (id) => accounts.userById(id)?.avatar || null;
      for (const r of [...out.recent, ...out.titles.flatMap((t) => t.entries)]) r.avatar = face(r.userId);
      return sendJson(res, 200, out);
    }
    if (p === '/api/exitwhy/handled' && req.method === 'POST') {
      const body = await readJson(req, 4096);
      const n = exitWhy.handle({ key: body?.key ? String(body.key) : null, id: body?.id ? String(body.id) : null, undo: body?.undo === true });
      return sendJson(res, 200, { ok: true, changed: n });
    }
    throw new HttpError(404, 'Not found.');
  }
  // pulse: playback health (pulse.js). Everyone's player reports how each sitting went (start time, stalls, errors);
  // the page reading them is for owners and whoever may see Activity.
  if (p === '/api/pulse/beacon' && req.method === 'POST') {
    if (privateMode.allowed(user.id)) { await readJson(req, 64 * 1024); return sendJson(res, 200, { ok: true }); } // private mode: no sittings
    await pulse.accept(req, await readJson(req, 64 * 1024), { userId: user.id, titleOf: playedTitle, fileOf: sourceFile });
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/pulse' && req.method === 'GET') {
    if (!activity.isAdmin(req) && !user?.canSeeActivity) throw new HttpError(403, 'Only the server’s owner can see activity.');
    return sendJson(res, 200, pulse.report());
  }
  // Medialog (medialog.js). GET /api/medialog: connected or not, as whom, how syncing goes. /connect sends the browser to
  // Medialog's consent page and /callback brings it back. /sync reads the library again, /unlink disconnects. The player:
  // /settle { about, time, duration, finished, closing } after a video ends or closes (→ { prompt } when the rating popup
  // is due), /review { key, season, rating, notes } saves the popup, /embed { key, season } → the Medialog editor's
  // address for the player's Medialog button, /reload { key, season } reads that entry back when the editor closes.
  if (p === '/api/medialog' || p.startsWith('/api/medialog/')) {
    if (!medialog.configured()) throw new HttpError(404, 'Medialog isn’t set up on this server.');
    if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Connect Medialog from your own account.');
    if (p === '/api/medialog' && req.method === 'GET') return sendJson(res, 200, medialog.status(user.id));
    if (p === '/api/medialog/connect' && req.method === 'GET') {
      res.writeHead(303, { Location: medialog.authorizeUrl(user.id, `${clips.baseUrl(req)}/api/medialog/callback`), 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (p === '/api/medialog/callback' && req.method === 'GET') {
      let back = '/?medialog=linked';
      try {
        await medialog.finishLink({ code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error') }, { userId: user.id });
        medialog.sync(user.id, { titleOf: medialogTitle }).catch((e) => console.log(`[medialog] first sync for ${user.id}: ${e.message || e}`));
      } catch (e) { back = `/?medialog=failed&why=${encodeURIComponent(translate(e.message || 'Medialog didn’t connect. Try again.', languageOf(req)).slice(0, 200))}`; }
      res.writeHead(303, { Location: back, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (req.method !== 'POST') throw new HttpError(404, 'Not found.');
    const body = await readJson(req, 16 * 1024);
    if (p === '/api/medialog/unlink') { await medialog.unlink(user.id); return sendJson(res, 200, medialog.status(user.id)); }
    if (p === '/api/medialog/sync') {
      const added = await medialog.sync(user.id, { titleOf: medialogTitle });
      return sendJson(res, 200, { ...medialog.status(user.id), added });
    }
    if (p === '/api/medialog/settle') {
      const { about, time, duration, finished, closing } = body;
      if (!about || typeof about !== 'object') throw new HttpError(400, 'Which film or show?');
      return sendJson(res, 200, await medialog.settle(user.id, about, { time: secondsOrNull(time), duration: secondsOrNull(duration), finished: finished === true, closing: closing === true }));
    }
    if (p === '/api/medialog/review') return sendJson(res, 200, { entry: await medialog.review(user.id, body) });
    if (p === '/api/medialog/embed') return sendJson(res, 200, await medialog.embed(user.id, body));
    if (p === '/api/medialog/reload') return sendJson(res, 200, { entry: await medialog.reload(user.id, body) });
    throw new HttpError(404, 'Not found.');
  }
  // For you's seeds: what you watch most, by recent hours (profiles.js forYouSeeds). ?type=anime|drama: that tab's only.
  if (p === '/api/me/for-you' && req.method === 'GET') {
    const tab = ['anime', 'drama'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : null;
    return sendJson(res, 200, { seeds: tab ? await tabSeedsFor(user.id, tab) : profiles.forYouSeeds(user.id) });
  }
  // timeplan (time-plan.js): what fits in the time you have. ?min=20|45|90|150|bed|auto, or= (auto's daytime length),
  // tz= (the browser's getTimezoneOffset()), type= the Discover tab.
  if (p === '/api/me/fits' && req.method === 'GET') {
    if (!tmdbOn()) return sendJson(res, 200, { budget: null, total: 0, items: [] });
    const q = url.searchParams;
    const fits = await timePlan.fits(user.id, { min: q.get('min'), or: q.get('or'), tz: tzOf(q.get('tz')), type: q.get('type') || 'all', here: q.get('here') });
    return sendJson(res, 200, user.isOwner ? { ...fits, canForget: true } : fits);
  }
  // Clean up history (history-cleanup.js), owners: GET lists everything they've played or read, POST { key } removes one.
  if (p === '/api/me/history-cleanup') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can change this.');
    if (req.method === 'GET') return sendJson(res, 200, { items: await historyCleanup.list(user.id) });
    if (req.method !== 'POST') throw new HttpError(404, 'Not found.');
    const gone = historyCleanup.remove(user.id, String((await readJson(req, 4 * 1024)).key || ''));
    for (const ref of gone.refs) { try { saveProgressAllVersions(user.id, ref, null, 0); } catch { /* not a video ref */ } }
    if (gone.hide) accounts.hideFromContinue(user.id, gone.hide);
    return sendJson(res, 200, { ok: true });
  }
  // timeplan, owners: Remove from history (the row's Edit). { key } → the last 30 days of watching that title are
  // deleted with their resume points (profiles.forgetRecent), and the card is hidden like Continue watching's ×
  // (covers a "Next episode" that comes from older watching).
  if (p === '/api/me/fits/forget' && req.method === 'POST') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can change this.');
    const key = String((await readJson(req, 4 * 1024)).key || '');
    if (!/^(movie|tv):\d{1,9}$/.test(key)) throw new HttpError(400, 'Which film or show?');
    const refs = profiles.forgetRecent(user.id, key);
    for (const ref of refs) { try { saveProgressAllVersions(user.id, ref, null, 0); } catch { /* not a video ref */ } }
    accounts.hideFromContinue(user.id, key);
    return sendJson(res, 200, { ok: true, deleted: refs.length });
  }
  // timeplan: a show's page: episodes left, how long they take, when you'd finish at your pace. ?id= TMDB's, tz=.
  if (p === '/api/me/time-left' && req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (!/^\d{1,9}$/.test(id)) throw new HttpError(400, 'Which show?');
    if (!tmdbOn()) return sendJson(res, 200, { started: false });
    return sendJson(res, 200, await timePlan.timeLeft(user.id, Number(id), { tz: tzOf(url.searchParams.get('tz')) }));
  }
  if (p === '/api/me/progress') {
    if (req.method === 'POST') {
      // auto: autoplay started this episode and nobody has touched anything since (asleep?): it plays and counts
      // as watch time, but isn't marked finished, so Up next stays on the first episode they slept through.
      const { ref, time: sentTime, duration, watched, about, room, live: onAir, auto, why: sentWhy, kind, id, paused, rate, tv, closing, skipped, shuffle, touch, rest, screen, mbps } = await readJson(req);
      const shuffled = shuffle === true; // queue: played by Shuffle (watched as usual, but the show's place never moves back)
      // 90 % in (FINISHED_SHARE) is a finished save, whichever app sent it. Autoplay nobody touched still isn't.
      const nearEnd = !onAir && !auto && sentTime != null && Number(duration) > 0 && Number(sentTime) / Number(duration) >= FINISHED_SHARE;
      const time = nearEnd ? null : sentTime;
      const why = nearEnd && !sentWhy ? 'most' : sentWhy;
      // Watching a channel counts as watching (Wrapped), but only "Keep watching" makes a resume point.
      if (!onAir && time == null) noteWatchStop(user.id, ref, sentTime, duration); // previously: where they were when it ended
      if (!onAir) saveProgressAllVersions(user.id, ref, time, duration, { loose: shuffled });
      // A film's kept place (movie-park.js) has done its job once any copy of it is played again or it's finished.
      const filmId = /^movie:(\d+)$/.exec(String(about?.titleKey || ''))?.[1];
      if (!onAir && filmId && (time == null || Number(time) > 0)) moviePark.unpark(user.id, filmId);
      const parkedShowId = /^tv:(\d+)$/.exec(String(about?.titleKey || ''))?.[1];
      if (!onAir && parkedShowId && (time == null || Number(time) > 0)) moviePark.unparkShow(user.id, parkedShowId);
      if (!onAir && kind === 'lib' && Number(watched) > 0) addRoomVideo(user, room, id);
      // Medialog (medialog.js): Watching / progress / Completed there follow what's played here. Not waited for.
      if (!onAir && about && typeof about === 'object') medialog.track(user.id, about, { time: secondsOrNull(time), duration: secondsOrNull(duration), finished: time == null && !auto, closing: Boolean(closing) }).catch(() => {});
      // Activity: reached the credits / the end / pressed Next episode. The website says why; the TV apps don't, so for
      // them a finished save with watch time in it counts (Mark as watched by hand sends none). Credits keep saving
      // "finished" every 15 s, hence the long quiet time.
      const finishWhy = ['credits', 'next', 'end', 'most'].includes(why) ? why : null;
      // Activity's "Watching now" (owners only): where they are in it, playing or paused.
      // Closing: kept a minute in case the exit line (/api/activity/exit) never makes it; then logged from this save.
      if (closing && secondsOrNull(time) != null) activity.closingPlayer(req, String(ref || ''), { time: secondsOrNull(time), duration: secondsOrNull(duration) });
      else if (closing) activity.stoppedPlaying(req, String(ref || ''));
      else if (time != null && secondsOrNull(time) != null) {
        const known = activity.playingTitle(req, String(ref || ''));
        (known ? Promise.resolve(known) : playedTitle({ kind, id, about })).then((title) => activity.playing(req, {
          ref: String(ref || ''), title, titleKey: social.validTitleKey(about?.titleKey) ? about.titleKey : null,
          time: secondsOrNull(time), duration: secondsOrNull(duration), paused, live: Boolean(onAir), rate, tv, // tv: airplay | cast, playing on a TV from this device
        })).catch(() => {});
      } else if (finishWhy || Number(watched) > 0) activity.stoppedPlaying(req, String(ref || ''));
      if (!onAir && time == null && (finishWhy || (why == null && Number(watched) > 0))) {
        playedTitle({ kind, id, about }).then((title) => title && activity.record(req, 'finished', title, { quietMs: 3 * 3600 * 1000,
          meta: { why: finishWhy || undefined, auto: auto ? true : undefined, duration: secondsOrNull(duration) ?? undefined,
            skipped: secondsOrNull(skipped) || undefined } }))
          .catch(() => {});
      }
      // Watch time for Wrapped and Popular on Lilin (see social.js), with who was in the same room.
      if (about && typeof about === 'object') {
        const companions = /^[A-Za-z0-9_-]{24}$/.test(String(room || '')) ? watchRooms.companions(room, user.id) : [];
        const finished = !onAir && !auto && time == null;
        const credit = social.logWatch(user.id, { ref, about, watched, finished, companions, shuffled });
        // doze (doze.js): where they last pressed something and what autoplay chained after it. Not in a room (others are awake).
        if (!onAir && !companions.length && !room) {
          try { doze.noteSave(user.id, about, { ref, auto, time, duration, credit, watched, touch, rest }); } catch (e) { console.warn(`[doze] ${e.message}`); }
        }
        if (finished) finishedWatching(user, { ref, about, kind, id });
        if (!onAir && !shuffled && about.season != null && (time == null || Number(time) >= 120)) { // a shuffled episode isn't a reason to fetch the ones after it
          // A two-episode library file ("S01E01-E02"): keep ahead from its second episode.
          const item = kind === 'lib' ? libraryCache.items.find((i) => i.id === id) : null;
          keepAhead(user, { ...about, episodeEnd: item?.season === Number(about.season) && item?.episode === Number(about.episode) ? item.episodeEnd : undefined }, req, screen, mbps)
            .catch((e) => console.warn(`[keep-ahead] ${e.message}`));
        }
      }
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 200, { progress: accounts.progressOf(user.id), finished: social.lastFinished(user.id),
      seen: social.finishedEpisodes(user.id),
      hidden: accounts.continueHiddenOf(user.id),
      parked: moviePark.parkedOf(user.id), // films off the disk with their place kept (movie-park.js)
      parkedShows: moviePark.parkedShowsOf(user.id), // shows off the disk, with the episode to go on from
      doze: doze.offersOf(user.id) }); // doze: "You dozed off" offers, per show
  }
  // Watched in the offline player (public/kept.js), sent once there's a connection (public/keep.js): where they stopped, or
  // that they finished it, and when. Whatever they did here since then counts over it; the watch time is added either way.
  if (p === '/api/me/progress/offline' && req.method === 'POST') {
    const { ref, about: sentAbout, kind, id, time: sentTime, duration: sentDuration, watched, at: sentAt, screen } = await readJson(req, 4096);
    const about = sentAbout && typeof sentAbout === 'object' ? sentAbout : {}, now = Date.now();
    const at = Math.min(now, Math.round(Number(sentAt))), duration = secondsOrNull(sentDuration);
    if (!(at > 0) || !(duration > 0) || (sentTime != null && secondsOrNull(sentTime) == null)) throw new HttpError(400, 'Bad position.');
    const time = sentTime == null || sentTime / duration >= FINISHED_SHARE ? null : Number(sentTime), finished = time == null;
    const mediaKey = /^m:(.+)$/.exec(String(ref || ''))?.[1];
    const placeAt = accounts.progressAt(user.id, [ref, ...(versionSiblings.get(mediaKey) || []).map((k) => `m:${k}`)]), doneAt = social.finishedAt(user.id, ref, about);
    if ((finished ? doneAt : placeAt) === at) return sendJson(res, 200, { ok: true, newer: false }); // the answer got lost last time: it's in already
    const newer = placeAt > at || doneAt > at;
    if (!newer) saveProgressAllVersions(user.id, ref, time, duration, { at });
    social.logWatch(user.id, { ref, about, watched: Math.min(Number(watched) || 0, duration * 2), finished, away: true, now: at });
    if (!newer) {
      const [, type, titleId] = /^(movie|tv):(\d+)$/.exec(String(about.titleKey || '')) || [];
      if (type === 'movie') moviePark.unpark(user.id, titleId);
      if (type === 'tv') moviePark.unparkShow(user.id, titleId);
      if (finished) finishedWatching(user, { ref, about, kind, id });
      // Further on in the show since then: that's where they are, not here.
      if (!(type === 'tv' && social.lastFinished(user.id)[about.titleKey]?.at > at)) {
        medialog.track(user.id, about, { time, duration, finished, closing: true }).catch(() => {});
        if (about.season != null && (finished || time >= 120)) keepAhead(user, about, req, screen).catch((e) => console.warn(`[keep-ahead] ${e.message}`));
      }
      if (finished) playedTitle({ kind, id, about }).then((title) => title && activity.record(req, 'finished', title, { at, quietMs: 3 * 3600 * 1000, meta: { duration } })).catch(() => {});
    }
    live.publish('progress', { audience: 'user', userId: user.id, exceptTab: String(req.headers['x-lilin-tab'] || '') });
    return sendJson(res, 200, { ok: true, newer });
  }
  // doze (doze.js): "You may have fallen asleep in E5 around 23:40". GET: this person's open offers ({ offers, undone }).
  // POST { key: "tv:ID", answer: 'back' | 'keep' }: Go back (the chained episodes are un-watched again and the show
  // resumes just before their last input) or I watched them (they count as finished). Answers with the new progress.
  if (p === '/api/me/doze') {
    if (req.method === 'GET') return sendJson(res, 200, doze.offersOf(user.id));
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
    const { key, answer } = await readJson(req, 2048);
    const done = doze.answer(user.id, key, answer, { saveProgress: saveProgressAllVersions });
    if (done?.answer === 'keep') {
      dropStaleEpisodeProgress(user.id, key);
      for (const [season, episode] of done.finished) medialog.track(user.id, { titleKey: key, title: done.title, season, episode }, { finished: true }).catch(() => {});
    } else if (done?.answer === 'back') {
      const pad = (n) => String(n).padStart(2, '0');
      activity.record(req, 'rewind', `${done.title} S${pad(done.resume.season)} E${pad(done.resume.episode)}`,
        { meta: { time: done.resume.time, episodes: done.episodes.length } });
    }
    // their other devices read the progress again (live.js): the offer goes there too
    if (done) live.publish('progress', { audience: 'user', userId: user.id, exceptTab: String(req.headers['x-lilin-tab'] || '') });
    return sendJson(res, 200, { ok: true, answered: done?.answer || null, resume: done?.resume || null,
      progress: accounts.progressOf(user.id), finished: social.lastFinished(user.id), seen: social.finishedEpisodes(user.id), doze: doze.offersOf(user.id) });
  }
  // previously: "Last time" for a show ("key=tv:ID") or a film ("ref=m:<media key>") this person comes back to: the
  // last episode they watched and the last lines they heard before they stopped (their own watch log and resume points).
  if (p === '/api/me/previously' && req.method === 'GET') {
    const langs = [...new Set([user?.settings?.subLang, currentLanguage(), 'en'].filter(Boolean))];
    return sendJson(res, 200, { previously: await previously.lookup(user, { key: url.searchParams.get('key'), ref: url.searchParams.get('ref') }, langs) });
  }
  // Mark episodes watched or not watched by hand (the ⋯ on an episode row or a season), copy or no copy.
  if (p === '/api/me/seen' && req.method === 'POST') {
    const { key, season, episode, episodes, seen, title } = await readJson(req);
    // episodes: a whole season at once (the season's ⋯); episode: just one
    const list = Array.isArray(episodes) ? episodes.slice(0, 500) : [episode];
    // in episode order, a millisecond apart, so the last one counts as the last finished (Up next goes by it)
    const at = Date.now();
    list.map(Number).sort((a, b) => a - b).forEach((e, i) => social.markEpisode(user.id, { key: String(key || ''), season, episode: e, seen: Boolean(seen), title, now: at + i }));
    if (seen) dropStaleEpisodeProgress(user.id, String(key || ''));
    if (seen && privateMode.deletesFor(user.id)) { // private mode, or DELETE_FINISHED: marked watched = off the disk soon
      finishedIds(user, { show: String(key || ''), season, episodes: list }).then((ids) => privateMode.finished(user.id, { ids, label: String(title || key || '') }))
        .catch((e) => console.warn(`[private-mode] ${e.message}`));
    }
    if (seen) for (const e of list) queue.dropPlayed(user.id, { titleKey: String(key || ''), season, episode: e }); // queue
    pactApi.finished(user, { titleKey: String(key || '') }, { quiet: true }); // together: marked by hand moves your place, without a nudge
    try { doze.marked(user.id, key, season, list); } catch (e) { console.warn(`[doze] ${e.message}`); } // doze: ticking them by hand answers a "You dozed off" offer about them
    return sendJson(res, 200, { ok: true, seen: social.finishedEpisodes(user.id), finished: social.lastFinished(user.id) });
  }
  // queue (queue.js): this person's play queue, on every device. POST { op: add|next|remove|played|order|clear, item | key | keys }.
  if (p === '/api/me/queue') {
    if (req.method === 'POST') return sendJson(res, 200, { items: queue.updateQueue(user.id, await readJson(req)) });
    return sendJson(res, 200, { items: queue.queueOf(user.id) });
  }
  // queue: when they last watched each episode of a show, for Shuffle's weighting
  if (p === '/api/me/shuffle' && req.method === 'GET') return sendJson(res, 200, { last: queue.lastWatched(user.id, url.searchParams.get('key')) });
  // Remove from Continue watching, everywhere this person signs in. at: only for moving an older hide over.
  if (p === '/api/me/continue/hide' && req.method === 'POST') {
    const { key, at } = await readJson(req);
    const filmId = /^movie:(\d+)$/.exec(String(key || ''))?.[1];
    if (filmId) moviePark.unpark(user.id, filmId); // a kept place (movie-park.js) goes with its card
    const showId = /^tv:(\d+)$/.exec(String(key || ''))?.[1];
    if (showId) moviePark.unparkShow(user.id, showId);
    return sendJson(res, 200, { ok: true, at: accounts.hideFromContinue(user.id, key, at) });
  }
  // Recent searches and titles opened from search, the same on every device this person signs in on.
  if (p === '/api/me/recent-search') {
    if (req.method === 'POST') return sendJson(res, 200, accounts.updateRecentSearches(user.id, await readJson(req)));
    return sendJson(res, 200, accounts.recentSearchesOf(user.id));
  }
  // Lilin Wrapped: one person's year (defaults to this one).
  if (p === '/api/me/wrapped') {
    const year = Number(url.searchParams.get('year')) || new Date().getFullYear();
    const w = social.wrapped(user.id, year, personName, avatarOf);
    if (w.empty || (!TMDB_TOKEN && !TMDB_KEY)) return sendJson(res, 200, w);
    // Pictures for the top titles, and genres weighted by time, from TMDB (cached, so this stays quick).
    const keys = [...new Set([...w.top.map((t) => t.key), w.topShow?.key, w.binge?.key, w.lilin.top?.key, ...w.genreKeys.map((g) => g.key)].filter(Boolean))];
    const details = new Map((await Promise.allSettled(keys.map(async (key) => {
      const [kind, id] = key.split(':');
      return [key, await cachedTmdb(`/${kind}/${id}`, {}, 24 * 3600 * 1000)];
    }))).filter((r) => r.status === 'fulfilled').map((r) => r.value));
    const pic = (key) => {
      const d = details.get(key);
      return d ? { poster: d.poster_path ? `https://image.tmdb.org/t/p/w342${d.poster_path}` : null,
        backdrop: d.backdrop_path ? `https://image.tmdb.org/t/p/w780${d.backdrop_path}` : null } : {};
    };
    const genres = new Map();
    for (const { key, seconds } of w.genreKeys) {
      for (const g of details.get(key)?.genres || []) genres.set(g.name, (genres.get(g.name) || 0) + seconds);
    }
    const { genreKeys, ...rest } = w;
    return sendJson(res, 200, { ...rest,
      top: w.top.map((t) => ({ ...t, ...pic(t.key) })),
      topShow: w.topShow && { ...w.topShow, ...pic(w.topShow.key) },
      binge: w.binge && { ...w.binge, ...pic(w.binge.key) },
      lilin: { ...w.lilin, top: w.lilin.top && { ...w.lilin.top, ...pic(w.lilin.top.key) } },
      genres: [...genres].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, seconds]) => ({ name, seconds: Math.round(seconds) })),
    });
  }
  // finish cards (wrap.js): your card for a show you finished ({ finished: false } until then). ?just=S:E is the
  // player asking right after an episode ended: fresh says whether this is the moment to show it.
  // /seen: the card was shown, so it won't come up by itself again. /unseen: a finish from the last days whose card
  // hasn't been (finished on the TV, or the app was closed at the credits).
  // /api/wraps/<person>: their Finished shelf as their profile shows it (?offset= for more), or with ?key= one card.
  if (p === '/api/me/wrap' || p.startsWith('/api/me/wrap/') || p.startsWith('/api/wraps/')) {
    try {
      if (p === '/api/me/wrap' && req.method === 'GET') {
        const just = /^(\d{1,4}):(\d{1,5})$/.exec(url.searchParams.get('just') || '');
        return sendJson(res, 200, await wraps.card(user, String(url.searchParams.get('key') || ''), wrapDeps,
          { just: just ? { season: Number(just[1]), episode: Number(just[2]) } : null }));
      }
      if (p === '/api/me/wrap/seen' && req.method === 'POST') {
        wraps.markSeen(user.id, String((await readJson(req)).key || ''));
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/api/me/wrap/unseen' && req.method === 'GET') return sendJson(res, 200, { wrap: wraps.unseen(user.id) });
      if ((m = p.match(/^\/api\/wraps\/(\d{1,9})$/)) && req.method === 'GET') {
        const target = accounts.userById(Number(m[1]));
        if (!target) throw new HttpError(404, 'No such profile.');
        const view = profiles.view(user, target);
        const key = url.searchParams.get('key');
        if (key) return sendJson(res, 200, target.id === user.id ? await wraps.card(user, key, wrapDeps) : await wraps.cardFor(user, target, key, view, wrapDeps));
        const shelf = await wraps.forProfile(user, target, view, { withCards, offset: Number(url.searchParams.get('offset')) || 0 });
        if (!shelf) throw new HttpError(404, 'Not found.');
        return sendJson(res, 200, shelf);
      }
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    throw new HttpError(404, 'Not found.');
  }
  // A browser feature failed on someone's device (picture in picture so far): log the browser's own reason,
  // so it can be fixed without that device at hand. Only logged, never stored.
  if (p === '/api/client/report' && req.method === 'POST') {
    const { kind, detail } = await readJson(req, 4000);
    const who = user.email || 'Home network';
    const t = Date.now();
    const recent = (clientReports.get(who) || []).filter((at) => t - at < 60_000);
    if (recent.length < 6) {
      if (clientReports.size > 200) clientReports.clear();
      clientReports.set(who, [...recent, t]);
      const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
      console.log(`[client] ${who}: ${clean(kind, 30)} failed: ${clean(detail, 800)} · ${clean(req.headers['user-agent'], 160)}`);
    }
    return sendJson(res, 200, { ok: true });
  }
  // ---- social: thumbs up/down, who liked a title, Popular on Lilin ----
  if (p === '/api/social/rate' && req.method === 'POST') {
    const { key, value, title } = await readJson(req);
    if (manga.MANGA_KEY.test(String(key || ''))) { // Comics: a series' thumbs (manga.js)
      if (!manga.allowed(user)) throw new HttpError(403, 'Comics aren’t on for your account.');
      try { manga.rate(user.id, String(key), value, title); } catch (e) { throw new HttpError(e.status || 400, e.message); }
      live.publish('social');
      return sendJson(res, 200, manga.ratingFor(user.id, String(key), personName, avatarOf, socialSight(user)));
    }
    social.rate(user.id, String(key || ''), value, title);
    if (reviews.onThumb(user.id, String(key), value)) live.publish('reviews'); // reviews: stars follow the thumb
    return sendJson(res, 200, social.ratingFor(user.id, String(key), personName, avatarOf, socialSight(user)));
  }
  if (p === '/api/social/title' && manga.MANGA_KEY.test(String(url.searchParams.get('key') || ''))) {
    if (!manga.allowed(user)) throw new HttpError(403, 'Comics aren’t on for your account.');
    return sendJson(res, 200, manga.ratingFor(user.id, String(url.searchParams.get('key')), personName, avatarOf, socialSight(user)));
  }
  if (p === '/api/social/title') return sendJson(res, 200, social.ratingFor(user.id, String(url.searchParams.get('key') || ''), personName, avatarOf, socialSight(user)));
  // reviews: stars + written reviews on a title (reviews.js). Restricted people neither write nor see them, and theirs are hidden.
  if (p === '/api/reviews' || p === '/api/reviews/delete') {
    const viewer = { id: user.id, isOwner: Boolean(user.isOwner), restricted: accounts.isRestricted(user) };
    const reviewsFor = (key, all = false) => {
      const hide = new Set([...socialSight(user).hide, ...profileHidden.hiddenBy(key)]);
      return reviews.forTitle(viewer, key, { all, friends: new Set(friends.friendIds(user.id)), nameOf: personName, avatarOf, hidden: (id) => hide.has(id) });
    };
    if (req.method === 'GET') return sendJson(res, 200, reviewsFor(String(url.searchParams.get('key') || ''), url.searchParams.get('all') === '1'));
    const body = await readJson(req, 16000);
    const key = String(body.key || '');
    if (p === '/api/reviews/delete') reviews.remove(viewer, key, body.userId ?? user.id);
    else {
      if (viewer.restricted) throw new HttpError(403, 'Reviews aren’t available on your account.');
      reviews.save(user.id, key, body);
      live.publish('social'); // the thumb may have changed with the stars
    }
    return sendJson(res, 200, { ...reviewsFor(key, Boolean(body.all)), rating: social.ratingFor(user.id, key, personName, avatarOf, socialSight(user)) });
  }
  // ghost reactions (ghosts.js): yours and your friends' on the film or episode playing; drop one; take one back.
  if (p === '/api/ghosts' || p === '/api/ghosts/delete') {
    try {
      if (accounts.isRestricted(user) || !profiles.canHaveProfile(user)) {
        if (req.method === 'GET') return sendJson(res, 200, { reactions: [], emoji: [], off: true });
        throw new HttpError(403, 'Reactions aren’t available on your account.');
      }
      if (req.method === 'GET') {
        const hide = accounts.restrictedIds();
        const q = Object.fromEntries(url.searchParams);
        return sendJson(res, 200, ghosts.forVideo(user.id, q, { friends: new Set(friends.friendIds(user.id)), hidden: (id) => hide.has(id), nameOf: personName, avatarOf }));
      }
      const body = await readJson(req, 4000);
      if (p === '/api/ghosts/delete') { ghosts.remove(user.id, body.id); return sendJson(res, 200, { ok: true }); }
      return sendJson(res, 200, { reaction: ghosts.add(user.id, body) });
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
  }
  // lists (lists.js): shelves of films and shows on profiles, each with its own link. Seeing one = seeing its maker's profile.
  if (p === '/api/lists' || p.startsWith('/api/lists/')) {
    try {
      const canSee = (ownerId) => { const o = accounts.userById(ownerId); try { return Boolean(o) && ['self', 'full'].includes(profiles.access(user, o)); } catch { return false; } };
      const maker = (l) => { const o = accounts.userById(l.userId); const pf = o && profiles.profileOf(o); return { ...l, person: o ? { id: o.id, name: o.name, avatar: o.avatar, handle: pf?.handle } : null }; };
      if (p === '/api/lists' && req.method === 'GET') { // yours (the Add to list picker marks the ones holding ?key)
        if (!profiles.canHaveProfile(user)) return sendJson(res, 200, { lists: [], off: true });
        return sendJson(res, 200, { lists: lists.listsOf(user.id, { self: true, key: url.searchParams.get('key') }) });
      }
      if (p === '/api/lists' && req.method === 'POST') {
        if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Lists aren’t available on this account.');
        const l = await lists.create(user.id, await readJson(req, 16000), { resolve: profileCard });
        live.publish('profile', { audience: 'user', userId: user.id });
        return sendJson(res, 200, { list: maker(l) });
      }
      const lm = p.match(/^\/api\/lists\/([a-z0-9]{10})(?:\/(add|remove|delete))?$/);
      if (!lm) throw new HttpError(404, 'Not found.');
      if (req.method === 'GET') return sendJson(res, 200, { list: maker(lists.get(lm[1], user.id, canSee)) });
      if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Lists aren’t available on this account.');
      const body = await readJson(req, 64 * 1024);
      let out;
      if (lm[2] === 'add') {
        // resolve only runs for a title that isn't on the list yet, so a repeat add logs nothing.
        let card = null;
        out = { list: await lists.add(user.id, lm[1], body.key, { resolve: async (k) => (card = await profileCard(k)) }) };
        if (card?.title) activity.record(req, 'list', card.year ? `${card.title} (${card.year})` : card.title, { quietMs: 10 * 60000, meta: { list: out.list?.name } });
      }
      else if (lm[2] === 'remove') {
        const item = lists.get(lm[1], user.id, canSee).items?.find((i) => i.key === String(body.key || ''));
        out = { list: lists.removeItem(user.id, lm[1], body.key) };
        if (item?.title) activity.record(req, 'unlist', item.year ? `${item.title} (${item.year})` : item.title, { quietMs: 10 * 60000, meta: { list: out.list?.name } });
      } else if (lm[2] === 'delete') {
        const name = lists.get(lm[1], user.id, canSee).name;
        lists.remove(user.id, lm[1]); out = { ok: true };
        activity.record(req, 'unlist', name || 'a list', { meta: { whole: true } });
      }
      else out = { list: maker(lists.update(user.id, lm[1], body)) };
      live.publish('profile', { audience: 'user', userId: user.id });
      return sendJson(res, 200, out);
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
  }
  if (p === '/api/social/ratings') {
    const keys = String(url.searchParams.get('keys') || '').split(',').slice(0, 500);
    return sendJson(res, 200, { ratings: social.ratingsFor(user.id, keys) });
  }
  // One title's card (a linked anime list's poster opens its title page: the list only knows the TMDB key).
  { const m = /^\/api\/card\/(movie|tv)\/(\d{1,9})$/.exec(p);
    if (m) {
      const card = await profileCard(`${m[1]}:${m[2]}`);
      if (!card) throw new HttpError(404, 'That title isn’t there.');
      return sendJson(res, 200, card);
    } }
  if (p === '/api/social/popular') {
    const type = ['movie', 'tv', 'anime', 'drama'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'all';
    if (!TMDB_TOKEN && !TMDB_KEY) return sendJson(res, 200, { items: [] });
    const disliked = social.dislikedKeys(user.id);
    // Anime / Asian drama: the house's ranking over everything, kept when TMDB says the title is that tab's
    const tab = type === 'anime' || type === 'drama' ? type : null;
    const ranked = social.popular({ type: tab ? 'all' : type, limit: (tab ? 50 : 20) + disliked.size }).filter((r) => !disliked.has(r.key)).slice(0, tab ? 50 : 20);
    const sight = socialSight(user);
    const cards = await Promise.allSettled(ranked.map(async (r) => {
      const [kind, id] = r.key.split(':');
      const details = await cachedTmdb(`/${kind}/${id}`, {}, 6 * 3600 * 1000);
      if (tab && tabTaste.tabOf(details) !== tab) return null;
      const card = mapTitle(details, kind);
      const hidden = profileHidden.hiddenBy(r.key);
      const others = r.likedBy.filter((u) => u !== user.id && !sight.hide.has(u) && !hidden.has(u) && !sight.blind);
      return { ...card, likes: r.likes, viewers: r.viewers,
        likedBy: others.map(personName).slice(0, 4),
        people: others.slice(0, 4).map((u) => ({ name: personName(u), avatar: avatarOf(u) })),
        youLiked: r.likedBy.includes(user.id) };
    }));
    return sendJson(res, 200, { items: cards.filter((c) => c.status === 'fulfilled' && c.value).map((c) => c.value).slice(0, 20) });
  }
  // ---- the owner's settings: server rules and people ----
  if (p.startsWith('/api/admin/')) {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can change this.');
    // Owners outside NOTES_EMAILS don't get Notes at all: no tab, and its API looks absent.
    if (p.startsWith('/api/admin/notes') && !user.canSeeNotes) throw new HttpError(404, 'Not found.');
    // All configured admins share this inbox. No note content is put in Activity logs.
    const noteFor = (note) => ({ ...note, authorName: accounts.displayNameFor(note.author),
      shareMedia: note.shareToken && !note.deletedAt ? sharedMedia.state(note) : null });
    if (p === '/api/admin/notes/uploads' && req.method === 'POST') return sendJson(res,201,notesUploads.start(await readJson(req),user.email));
    if ((m = p.match(/^\/api\/admin\/notes\/uploads\/([a-f0-9]{32})(?:\/(finish|cancel))?$/))) {
      if (req.method === 'GET' && !m[2]) return sendJson(res,200,notesUploads.status(m[1],user.email));
      if (req.method === 'POST') {
        const result = m[2] === 'finish' ? notesUploads.finish(m[1],user.email)
          : m[2] === 'cancel' ? notesUploads.cancel(m[1],user.email)
          : await notesUploads.append(m[1],user.email,Number(url.searchParams.get('offset')),req);
        return sendJson(res,200,result);
      }
    }
    if ((m = p.match(/^\/api\/admin\/notes\/files\/([a-f0-9]{64})$/))) {
      const file = notes.file(m[1]);
      if (!file) throw new HttpError(404, 'Attachment not found.');
      const type = url.searchParams.get('view') === '1' && mediaType(file.full,file.mime);
      return sendVideo(req,res,file.full,{headers:{ 'Content-Type':type || 'application/octet-stream',
        'Content-Disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store' }, label: `Note · ${file.name}`});
    }
    if (p === '/api/admin/notes') {
      if (req.method === 'GET') {
        const result = notes.list(Object.fromEntries(url.searchParams));
        return sendJson(res, 200, { ...result, notes: result.notes.map(noteFor) });
      }
      if (req.method === 'POST') return sendJson(res, 201, { note: noteFor(notes.create(await readJson(req, NOTES_JSON_MAX_BYTES), user.email)) });
    }
    if (p === '/api/admin/notes/import' && req.method === 'POST') {
      const result = notes.import(await readJson(req, 20 * 1024 * 1024), user.email);
      activity.record(req, 'notes-import', `imported ${result.added} notes`);
      return sendJson(res, 200, result);
    }
    if ((m = p.match(/^\/api\/admin\/notes\/(\d+)\/(share|unshare)$/)) && req.method === 'POST') {
      const note = m[2] === 'share' ? notes.share(m[1]) : notes.unshare(m[1]);
      if (note.shareToken) sharedMedia.prepare(note); else sharedMedia.cleanup();
      return sendJson(res, 200, { note: noteFor(note), url: note.shareToken ? `${clips.baseUrl(req)}/c/n/${note.shareToken}` : null });
    }
    if ((m = p.match(/^\/api\/admin\/notes\/(\d+)(?:\/(trash|restore))?$/))) {
      if (req.method === 'GET' && !m[2]) return sendJson(res, 200, { note: noteFor(notes.get(m[1])) });
      if (req.method === 'POST') {
        const note = notes.update(m[1], await readJson(req, NOTES_JSON_MAX_BYTES), m[2] || 'edit');
        if (m[2] === 'trash' && note.shareToken) sharedMedia.cleanup();
        if (m[2] === 'restore' && note.shareToken) sharedMedia.prepare(note);
        return sendJson(res, 200, { note: noteFor(note) });
      }
    }
    if (p === '/api/admin/settings') {
      if (req.method === 'POST') {
        const patch = await readJson(req);
        const was = accounts.serverSettings();
        const next = accounts.updateServerSettings(patch);
        // One line per rule that really changed, with what it was and what it is now.
        for (const k of Object.keys(next)) if (String(was[k] ?? '') !== String(next[k] ?? '')) activity.record(req, 'settings', k, { meta: { from: String(was[k] ?? ''), to: String(next[k] ?? '') } });
        return sendJson(res, 200, { settings: next, choices: accounts.choices() });
      }
      return sendJson(res, 200, { settings: accounts.serverSettings(), choices: accounts.choices() });
    }
    if (p === '/api/admin/users') {
      // Sizes come from the files on disk: each video counts once per person who has it.
      const sizes = new Map();
      for (const i of (await scanLibrary()) || []) sizes.set(accounts.mediaKey(i.full), i.size);
      const users = accounts.listUsers().map(({ keys, ...u }) => {
        const held = keys.filter((k) => sizes.has(k));
        return { ...u, login: u.email ? usernames.signInName(u.email) : null, items: held.length, size: held.reduce((n, k) => n + sizes.get(k), 0) };
      });
      return sendJson(res, 200, { users });
    }
    // Storage: every video on disk under the person who downloaded it (a video two people downloaded is under
    // both). Videos nobody downloaded (Live TV picks, files copied in by hand, leftovers) go under the server.
    if (p === '/api/admin/storage') {
      const files = (await scanLibrary()) || [];
      const byKey = new Map();
      for (const r of accounts.storageRows()) {
        if (!byKey.has(r.key)) byKey.set(r.key, []);
        byKey.get(r.key).push(r);
      }
      const names = new Map();
      const nameOf = (id) => {
        if (!names.has(id)) names.set(id, accounts.userById(id)?.name || null);
        return names.get(id);
      };
      const sections = new Map(); // user id ('server' for nobody) -> Map(title -> group)
      const put = (owner, f, rows, added) => {
        if (!sections.has(owner)) sections.set(owner, new Map());
        const groups = sections.get(owner);
        const gk = `${String(f.title || '').toLowerCase()}|${f.year || ''}`;
        let g = groups.get(gk);
        if (!g) groups.set(gk, g = { title: f.title, year: f.year || null, size: 0, added: 0, seasons: new Map(), others: new Set(), episodes: new Set() });
        g.size += f.size;
        g.added = Math.max(g.added, added || 0);
        const sk = f.season ?? null;
        if (!g.seasons.has(sk)) g.seasons.set(sk, { season: sk, ids: [], size: 0, episodes: new Set() });
        const season = g.seasons.get(sk);
        season.ids.push(f.id);
        season.size += f.size;
        const ep = f.episode != null ? `${sk}:${f.episode}` : f.id;
        season.episodes.add(ep);
        g.episodes.add(ep);
        for (const r of rows) if (r.userId !== owner) g.others.add(r.userId);
      };
      for (const f of files) {
        const rows = byKey.get(accounts.mediaKey(f.full)) || [];
        const downloads = rows.filter((r) => r.source === 'download');
        if (downloads.length) for (const r of downloads) put(r.userId, f, rows, r.addedAt);
        else put('server', f, rows, f.added);
      }
      const out = [...sections].map(([owner, groups]) => {
        const list = [...groups.values()].map((g) => ({
          title: g.title, year: g.year, size: g.size, added: g.added, episodes: g.episodes.size,
          others: [...g.others].map((id) => nameOf(id) || 'Someone who left'),
          seasons: [...g.seasons.values()].sort((a, b) => (a.season ?? -1) - (b.season ?? -1))
            .map((x) => ({ season: x.season, ids: x.ids, size: x.size, episodes: x.episodes.size })),
        })).sort((a, b) => b.size - a.size);
        const u = owner === 'server' ? null : accounts.userById(owner);
        return { id: owner, server: owner === 'server', name: owner === 'server' ? null : u?.name || 'Someone who left', avatar: u?.avatar || null,
          size: list.reduce((n, g) => n + g.size, 0), groups: list };
      }).sort((a, b) => (a.server - b.server) || b.size - a.size);
      return sendJson(res, 200, { sections: out, total: files.reduce((n, f) => n + f.size, 0), disk: await diskForecast.mainDisk() }); // pulse: the drive and when it fills
    }
    // The owner can give someone a picture (handy for family who never open Settings).
    if ((m = p.match(/^\/api\/admin\/users\/(\d+)\/avatar$/)) && req.method === 'POST') {
      const body = await readRaw(req, 700 * 1024, 'That picture is too large.');
      const image = body.length ? body : null;
      const u = accounts.setAvatar(Number(m[1]), image);
      watchRooms.renameUser(u);
      activity.record(req, 'permission', `${image ? 'set' : 'removed'} ${u.name}’s picture`);
      return sendJson(res, 200, { avatar: u.avatar });
    }
    if ((m = p.match(/^\/api\/admin\/users\/(\d+)$/)) && req.method === 'POST') {
      const body = await readJson(req);
      const u = accounts.updateUser(Number(m[1]), body);
      if ('canDownload' in body) activity.record(req, 'permission', `${u.name} ${body.canDownload ? 'can' : 'can’t'} download`);
      if ('canInvite' in body) activity.record(req, 'permission', `${u.name} ${body.canInvite ? 'can' : 'can’t'} invite people`);
      if ('restricted' in body) activity.record(req, 'permission', `${u.name} ${body.restricted ? 'is restricted' : 'is no longer restricted'}`); // friends
      if ('canSeeActivity' in body) activity.record(req, 'permission', `${u.name} ${body.canSeeActivity ? 'can' : 'can’t'} see activity`);
      if ('bestFirst' in body) activity.record(req, 'permission', `${u.name} ${body.bestFirst ? 'gets 4K right away' : 'starts on a quick 1080p again'}`);
      if ('libraryWith' in body) {
        const mates = accounts.libraryMates(u.id).filter((id) => id !== u.id).map((id) => accounts.userById(id)?.name).filter(Boolean);
        activity.record(req, 'permission', mates.length ? `${u.name} shares a library with ${mates.join(', ')}` : `${u.name} has their own library again`);
        live.publish('library');
      }
      return sendJson(res, 200, { ok: true });
    }
    // Title doctor (title-doctor.js): everything known about one title's files, for the ⋯ on its page. /file: one
    // copy's streams (an ffprobe) once it's opened on the sheet. Both only read.
    if (p === '/api/admin/title-doctor' && req.method === 'GET') {
      const q = url.searchParams;
      return sendJson(res, 200, await titleDoctor.report({ type: q.get('type'), tmdbId: q.get('tmdbId'), show: q.get('show'), file: q.get('file') }, user));
    }
    if (p === '/api/admin/title-doctor/file' && req.method === 'GET') {
      try { return sendJson(res, 200, await titleDoctor.details(String(url.searchParams.get('id') || ''))); }
      catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    }
    throw new HttpError(404, 'Unknown admin route.');
  }

  if (p === '/api/house') {
    if (!activity.isAdmin(req)) throw new HttpError(403, 'Only the server’s owner can see the house.');
    const report = await house.houseReport();
    if (Array.isArray(report?.server?.disks)) report.server = { ...report.server, disks: diskForecast.withForecasts(report.server.disks) }; // pulse: when each drive fills
    if (Array.isArray(report?.server?.services)) report.server = { ...report.server, services: report.server.services.map((x) => ({ ...x, detail: translate(x.detail) })) };
    if (Array.isArray(report?.issues)) report.issues = report.issues.map(speakIssue);
    const tvNow = tvVersion();
    report.tvs = { newest: tvNow.app, number: tvNow.number || null, updating: tvVersion.pushed(), list: tvProfiles.list(tvKind).map(({ who, ...tv }) => ({ ...tv, number: tvVersion.number(tv.app), name: who?.includes('@') ? accounts.displayNameFor(who) : null })) };
    report.machines = report.machines.map((x) => ({ ...x, failed: x.failed.map((line) => translate(line)) })); // "3 one-off jobs failed"
    return sendJson(res, 200, report);
  }
  if (p === '/api/house/screentime') {
    if (!activity.isAdmin(req)) throw new HttpError(403, 'Only the server’s owner can see Screen Time.');
    const q = url.searchParams;
    return sendJson(res, 200, screenTime.screenTimeReport({ device: q.get('device') || '', date: q.get('date') || '', today: q.get('today') || '' }));
  }
  if (p === '/api/house/power' && req.method === 'POST') {
    if (!activity.isAdmin(req)) throw new HttpError(403, 'Only the server’s owner can turn machines on.');
    const { host, action, entry } = await readJson(req);
    const r = await house.powerAction(String(host || ''), String(action || ''), entry == null ? null : String(entry));
    activity.record(req, action === 'wake' ? 'wake' : 'restart', r.detail);
    return sendJson(res, 200, { ok: true, message: r.message });
  }
  // Update now for every TV app (tv-version.js): they start over with the newest version once they aren't playing.
  if (p === '/api/tv/update' && req.method === 'POST') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can update the TVs.');
    if (!tvVersion.push()) throw new HttpError(503, 'The TV app isn’t on the server right now. Try again in a minute.');
    activity.record(req, 'tvupdate', '', { quietMs: 60000 });
    return sendJson(res, 200, { ok: true });
  }
  // Open on TV (tv-open.js). The TV asks (GET) while a menu is up; a phone or computer lists the TVs it can reach and
  // sends one a title. Answers once the TV has the page up, or says it didn't.
  if (p === '/api/tv/open' && req.method === 'GET') {
    const key = req.headers[TV_DEVICE_HEADER];
    if (!tvProfiles.knows(key)) throw new HttpError(404, 'Not found.');
    return sendJson(res, 200, await tvOpen.listen(tvHashKey(key), { userId: user.id, home: req.auth.via === 'home', name: tvKind(agentOf(req)) || 'TV' },
      { got: url.searchParams.get('got'), onGone: (fn) => res.once('close', fn) }));
  }
  // Phone keyboard (tv-type.js). The TV asks (GET /type) while its Search is up; phones hear 'tv-type', ask which TVs
  // (GET /typing) and send what's typed (POST /type).
  if (p === '/api/tv/type' && req.method === 'GET') {
    const key = req.headers[TV_DEVICE_HEADER];
    if (!tvProfiles.knows(key) || req.auth.via === 'home') throw new HttpError(404, 'Not found.');
    const device = tvHashKey(key), q = url.searchParams;
    if (q.get('done')) { tvType.done(device, user.id); return sendJson(res, 200, { typed: null }); }
    return sendJson(res, 200, await tvType.listen(device, { userId: user.id, name: tvKind(agentOf(req)) || 'TV' }, { q: q.get('q'), got: q.get('got'), onGone: (fn) => res.once('close', fn) }));
  }
  if (p === '/api/tv/typing' && req.method === 'GET') return sendJson(res, 200, { tvs: req.viewAs || req.auth.via === 'home' ? [] : tvType.typing(user.id) });
  if (p === '/api/tv/type' && req.method === 'POST') {
    const body = await readJson(req, 4 * 1024);
    if (!tvType.type(user.id, String(body.tv || ''), body.text)) throw new HttpError(404, 'Search isn’t open on that TV any more.');
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/tv/reach' && req.method === 'GET') return sendJson(res, 200, { tvs: tvsFor(user, req) });
  if (p === '/api/tv/send' && req.method === 'POST') {
    const body = await readJson(req);
    const title = cleanTitle(body.title);
    if (!title) throw new HttpError(400, 'That title can’t be opened on a TV.');
    const tv = tvsFor(user, req).find((x) => x.id === String(body.tv || ''));
    if (!tv) throw new HttpError(404, 'Lilin isn’t open on that TV any more.');
    return sendJson(res, 200, { opened: await tvOpen.send(tvDeviceOf(tv.id), title) });
  }
  // Is everything okay? (checkup.js): one press on House looks at the server, drives, downloads, subtitles and the rest.
  if (p === '/api/house/checkup' && req.method === 'POST') {
    if (!activity.isAdmin(req)) throw new HttpError(403, 'Only the server’s owner can see the house.');
    return sendJson(res, 200, await runCheckup());
  }
  // Owner popups (notices.js): shown once to everyone but restricted people the next time they open Lilin.
  if (p === '/api/notices' || p.startsWith('/api/notices/')) {
    // Shared TV screens only need the recipient's next message, never the owner's list or composer.
    if (p === '/api/notices/pending' && req.method === 'GET') {
      const pending = notices.pendingFor(user, { restricted: accounts.isRestricted(user) });
      return sendJson(res, 200, { next: pending[0] || null });
    }
    if (p === '/api/notices' && req.method === 'GET') {
      // people: who the owner can address a message to (the composer's "Pick people").
      const people = user.isOwner ? accounts.listUsers().filter((u) => !u.isOwner).map((u) => { let handle = null; try { handle = profiles.profileOf(u)?.handle || null; } catch { /* no profile row yet */ } return { id: u.id, name: u.name, handle, restricted: u.restricted, lastSeen: u.lastSeen }; }) : undefined;
      return sendJson(res, 200, { pending: notices.pendingFor(user, { restricted: accounts.isRestricted(user) }), all: user.isOwner ? notices.all() : undefined, people });
    }
    if ((m = p.match(/^\/api\/notices\/([a-f0-9]{8})\/seen$/)) && req.method === 'POST') {
      notices.seen(user, m[1], { restricted: accounts.isRestricted(user) });
      return sendJson(res, 200, { ok: true });
    }
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can send popups.');
    if (p === '/api/notices' && req.method === 'POST') {
      const sent = notices.add(await readJson(req));
      activity.record(req, 'popup', sent.title.en || sent.title.sv || sent.text.en || sent.text.sv, { meta: { people: sent.users?.length || 0 } });
      return sendJson(res, 200, { all: notices.all() });
    }
    if ((m = p.match(/^\/api\/notices\/([a-f0-9]{8})\/(stop|delete)$/)) && req.method === 'POST') {
      if (m[2] === 'stop') notices.stop(m[1]); else notices.remove(m[1]);
      return sendJson(res, 200, { all: notices.all() });
    }
    throw new HttpError(404, 'Not found.');
  }
  // The idea box (ideas.js): anyone sends the owner an idea for Lilin; the owner answers in Settings.
  if (p === '/api/ideas' || p.startsWith('/api/ideas/')) {
    if (p === '/api/ideas' && req.method === 'GET') {
      return sendJson(res, 200, { mine: ideas.mine(user.id), all: user.isOwner ? ideas.all().map((i) => ({ ...i, avatar: accounts.userById(i.userId)?.avatar || null })) : undefined, scout: user.isOwner ? scout.all() : undefined /* scout */ });
    }
    if (p === '/api/ideas' && req.method === 'POST') {
      const idea = ideas.add(user, await readJson(req));
      const subsReport = idea.kind === 'subs'; // a subtitle report from the player (lands under Bugs)
      const playReport = idea.kind === 'play'; // Report on Getting it ready's "Couldn't find a good copy" (Bugs too)
      const SUB_ISSUE_TEXT = { sync: 'Out of sync', wrong: 'Wrong or bad lines', missing: 'Lines missing', language: 'Wrong language', other: 'Other problem' };
      const reportLine = subsReport ? [SUB_ISSUE_TEXT[idea.issue], idea.about?.title, idea.text].filter(Boolean).join(' · ')
        : playReport ? [idea.about?.title, idea.about?.why, idea.text].filter(Boolean).join(' · ') : idea.text;
      activity.record(req, 'idea', reportLine.slice(0, 80));
      const owner = accounts.ownerUser();
      if (owner && owner.id !== user.id) {
        notify([owner.id], 'idea', { title: subsReport ? `${idea.name || 'Someone'} reported a subtitle problem` : playReport ? `${idea.name || 'Someone'} couldn’t play ${idea.about?.title || 'something'}` : `${idea.name || 'Someone'} has an idea`, body: reportLine.slice(0, 160), url: '/?ideas=1#settings', tag: `idea-${idea.id}` });
      }
      return sendJson(res, 200, { idea, mine: ideas.mine(user.id) });
    }
    if ((m = p.match(/^\/api\/ideas\/([a-f0-9]{8})$/)) && req.method === 'POST') {
      if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can answer ideas.');
      // scout: accept / comment / not now on one of the scout's ideas
      if (scout.byId(m[1])) return sendJson(res, 200, { idea: scout.act(m[1], await readJson(req)) });
      const { idea, changed } = ideas.answer(m[1], await readJson(req));
      if (changed && idea.userId !== user.id) {
        const title = (idea.kind === 'subs'
          ? { planned: 'Your subtitle report is being looked at', added: 'The subtitles you reported are fixed', notnow: 'An answer to your subtitle report' }
          : { planned: 'Your idea is planned', added: 'Your idea is in Lilin now', notnow: 'An answer to your idea' })[idea.status]
          || (idea.reply ? 'An answer to your idea' : null);
        // 'idea': the sender's own switch (Answers to your ideas), apart from Lilin updates (release notes only)
        if (title) notify([idea.userId], 'idea', { title, body: idea.reply || idea.text.slice(0, 160) || idea.about?.title || '', url: '/?ideas=1#settings', tag: `idea-${idea.id}` });
      }
      return sendJson(res, 200, { idea });
    }
    if ((m = p.match(/^\/api\/ideas\/([a-f0-9]{8})\/delete$/)) && req.method === 'POST') {
      // scout: the owner removes one of the scout's ideas
      if (user.isOwner && scout.byId(m[1])) { scout.remove(m[1]); return sendJson(res, 200, { ok: true, mine: ideas.mine(user.id) }); }
      ideas.remove(m[1], user);
      return sendJson(res, 200, { ok: true, mine: ideas.mine(user.id) });
    }
    throw new HttpError(404, 'Not found.');
  }
  // friends: Moments (moments.js): cut a piece of something you're watching, send it to friends or copy its link.
  if (p === '/api/moments' || p.startsWith('/api/moments/')) {
    try {
      if (p === '/api/moments' && req.method === 'GET') return sendJson(res, 200, moments.list(user));
      if (p === '/api/moments' && req.method === 'POST') {
        const body = await readJson(req, 300_000);
        const kind = String(body.kind || ''), id = String(body.id || '');
        if (!['lib', 'dl'].includes(kind)) throw new HttpError(400, 'Moments can be made from your library.');
        const source = await sourceFile(kind, id);
        const key = accounts.mediaKey(source);
        const inRoom = [...watchRooms.rooms.values()].some((r) => r.media?.mediaKey === key && [...r.members.values()].some((v) => v.userId === user.id));
        if (!user.isOwner && !inRoom && !(key && accounts.hasEntry(user.id, key))) throw new HttpError(403, 'That isn’t in your library.');
        const info = parseFile(source);
        const moment = await moments.create(user, { file: converter.preferConverted(source), mediaKey: key, audioLang: user.settings?.audioLang || '',
          title: String(body.title || '') || info.title, label: String(body.label || ''), titleKey: String(body.titleKey || '') }, body);
        activity.record(req, 'moment', `${moment.title}${moment.label ? ` ${moment.label}` : ''}`);
        if (Array.isArray(body.to) && body.to.length && !accounts.isRestricted(user)) {
          const r = moments.send(user, moment.id, body.to);
          return sendJson(res, 200, { ...r, link: `${clips.baseUrl(req)}${moment.url}` });
        }
        return sendJson(res, 200, { moment, sent: 0, link: `${clips.baseUrl(req)}${moment.url}` });
      }
      if ((m = p.match(/^\/api\/moments\/([a-f0-9]{12})\/(send|delete|seen)$/)) && req.method === 'POST') {
        const body = await readJson(req);
        if (m[2] === 'send') return sendJson(res, 200, moments.send(user, m[1], body.userIds));
        if (m[2] === 'delete') return sendJson(res, 200, moments.remove(user, m[1]));
        moments.markSeen(user, m[1]);
        return sendJson(res, 200, { ok: true });
      }
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    throw new HttpError(404, 'Not found.');
  }
  // read: manga, manhwa and manhua (manga.js, Suwayomi behind it). Off (no MANGA_URL, MANGA=off) or not for this
  // person (MANGA_EMAILS): it isn't there.
  if (p.startsWith('/api/manga/')) {
    if (!manga.enabled() || !manga.allowed(user)) throw new HttpError(404, 'Not found.');
    try {
      const sp = url.searchParams;
      if (p === '/api/manga/home' && req.method === 'GET') return sendJson(res, 200, await manga.home(user, sp.get('source') || null));
      if (p === '/api/manga/browse' && req.method === 'GET') return sendJson(res, 200, await manga.browse(sp.get('source'), sp.get('type'), sp.get('page')));
      if (p === '/api/manga/search' && req.method === 'GET') {
        const found = await manga.search(sp.get('q'), sp.get('source') || null);
        const q = String(found?.query || '').trim(); // Activity's comic links look titles up here: not a search
        if (q && sp.get('from') !== 'activity') noteSearch(req, user, 'comics', q.slice(0, 200), { results: found.items?.length ?? 0 });
        return sendJson(res, 200, found);
      }
      if ((m = p.match(/^\/api\/manga\/series\/(\d{1,9})$/)) && req.method === 'GET') return sendJson(res, 200, { ...await manga.series(user, Number(m[1])), readers: manga.readersOf(user.id, Number(m[1]), personName, avatarOf, socialSight(user)) });
      if ((m = p.match(/^\/api\/manga\/chapter\/(\d{1,9})$/)) && req.method === 'GET') return sendJson(res, 200, await manga.chapter(user, Number(m[1])));
      if ((m = p.match(/^\/api\/manga\/page\/(\d{1,9})\/(\d{1,4})$/)) && req.method === 'GET') return await manga.page(res, Number(m[1]), Number(m[2]), { webp: /image\/webp/.test(req.headers.accept || '') });
      if ((m = p.match(/^\/api\/manga\/cover\/(\d{1,9})$/)) && req.method === 'GET') return await manga.cover(res, Number(m[1]), { webp: /image\/webp/.test(req.headers.accept || '') });
      // A run of chapters as one EPUB for an e-reader (manga-epub.js), made while it downloads.
      if (p === '/api/manga/epub' && req.method === 'GET') return await mangaEpubDownload(req, res, user, Number(sp.get('from')), Number(sp.get('to')), sp.get('check') === '1');
      if (p === '/api/manga/discover' && req.method === 'GET') return sendJson(res, 200, await mangaDiscover.discover(sp.get('kind') || ''));
      if (p === '/api/manga/row' && req.method === 'GET') return sendJson(res, 200, await mangaDiscover.row(sp.get('id') || mangaDiscover.genreRow(sp.get('kind') || '', sp.get('genre'), sp.get('sort') || 'popular'), sp.get('page')));
      if (p === '/api/manga/open' && req.method === 'GET') return sendJson(res, 200, await mangaDiscover.open(sp.get('key')));
      if (p === '/api/manga/art' && req.method === 'GET') return await mangaDiscover.artImage(res, sp.get('u'), sp.get('w'), { webp: /image\/webp/.test(req.headers.accept || '') });
      if (p === '/api/manga/progress' && req.method === 'POST') {
        const r = await manga.progress(user, await readJson(req));
        if (r.log) activity.record(req, 'read', r.log, { quietMs: 6 * 3600000, meta: { comic: r.mangaId } });
        if (r.now) activity.reading(req, { kind: 'comic', id: r.mangaId, ...r.now }); // Activity → Reading now
        return sendJson(res, 200, { ok: true, done: r.done });
      }
      if (p === '/api/manga/mark' && req.method === 'POST') return sendJson(res, 200, await manga.mark(user, await readJson(req)));
      if (p === '/api/manga/follow' && req.method === 'POST') return sendJson(res, 200, await manga.follow(user, await readJson(req)));
      if (p === '/api/manga/shelf-hide' && req.method === 'POST') return sendJson(res, 200, manga.hideFromShelf(user, await readJson(req)));
      // Import from Asura Scans: started here, then polled (it looks every series up, which takes a while).
      if (p === '/api/manga/import' && req.method === 'POST') {
        const job = manga.startImport(user, await readJson(req, 3_000_000));
        activity.record(req, 'read', `${job.total} series from Asura Scans`, { quietMs: 60000 });
        return sendJson(res, 200, job);
      }
      if (p === '/api/manga/import' && req.method === 'GET') return sendJson(res, 200, { job: manga.importStatus(user) });
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    throw new HttpError(404, 'Not found.');
  }
  // reading: what Books and Comics share (reading.js): the word lookup, time spent reading, the reading card.
  if (p.startsWith('/api/reading/')) {
    if (!(books.enabled() && books.allowed(user)) && !(manga.enabled() && manga.allowed(user))) throw new HttpError(404, 'Not found.');
    try {
      const sp = url.searchParams;
      if (p === '/api/reading/define' && req.method === 'GET') return sendJson(res, 200, await reading.define(user, { w: sp.get('w'), lang: sp.get('lang'), to: sp.get('to') }));
      if (p === '/api/reading/time' && req.method === 'POST') {
        const body = await readJson(req);
        activity.stillReading(req, body?.kind);
        return sendJson(res, 200, reading.logTime(user, body));
      }
      if (p === '/api/reading/left' && req.method === 'POST') { // the reader closed / hidden / back: Activity's "stopped reading"
        const body = await readJson(req);
        activity.leftReader(req, { kind: body?.kind, id: body?.id ?? null, closed: body?.closed === true, back: body?.back === true });
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/api/reading/stats' && req.method === 'GET') {
        const today = sp.get('today');
        const year = Number(sp.get('year')) || null;
        const d = /^\d{4}-\d{2}-\d{2}$/.test(today || '') ? today : new Date().toISOString().slice(0, 10);
        const y = year || Number(d.slice(0, 4));
        const from = Date.parse(`${y}-01-01T00:00:00Z`) - 86400000, to = Date.parse(`${y + 1}-01-01T00:00:00Z`) + 86400000;
        const kind = sp.get('kind'); // 'book' (Books tab) or 'comic' (Comics tab): each card counts its own time
        const comics = kind !== 'book' && manga.enabled() && manga.allowed(user) ? await manga.chaptersRead(user, from, to).catch(() => ({ n: 0, series: [] })) : { n: 0, series: [] };
        return sendJson(res, 200, reading.stats(user, { today: d, year: y, kind, bookOf: (id) => books.titleOf(id), chaptersIn: () => comics }));
      }
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    throw new HttpError(404, 'Not found.');
  }
  // books: the Books tab (books.js; sources in book-sources.js). Off (BOOKS=off) or not for this person
  // (BOOKS_EMAILS): it isn't there.
  if (p.startsWith('/api/books/')) {
    if (!books.enabled() || !books.allowed(user)) throw new HttpError(404, 'Not found.');
    try {
      const sp = url.searchParams;
      if (req.method === 'GET') {
        if (p === '/api/books/library') { const l = books.library(user); return sendJson(res, 200, { ...l, books: l.books.map((b) => withSave(user, b)), reading: l.reading.map((b) => withSave(user, b)) }); }
        if (p === '/api/books/find') return sendJson(res, 200, books.findByTitle(sp.get('title'))); // Activity's book links
        if (p === '/api/books/discover') return sendJson(res, 200, await books.discover(sp.get('q'), sp.get('page'), user));
        if (p === '/api/books/discover/book') return sendJson(res, 200, await books.discoverDetails(sp.get('id'), user));
        if (p === '/api/books/art') return await books.art(res, sp.get('u') || '');
        // Discover's catalogue (book-catalogue.js): front page, a genre, search, one book, and whether the source has a copy
        if (p === '/api/books/catalogue') return sendJson(res, 200, await books.catalogueHome(sp.get('lang'), user));
        if (p === '/api/books/catalogue/genre') return sendJson(res, 200, await books.catalogueGenre(sp.get('id'), sp.get('sort'), sp.get('page'), sp.get('lang'), user));
        if (p === '/api/books/catalogue/search') {
          const q = String(sp.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
          const rules = searchIndexMode() !== 'off' ? (t) => ruleVariants(t).find((v) => v.why !== 'spaces')?.text : null;
          const found = await books.catalogueSearch(sp.get('q'), sp.get('page'), sp.get('lang'), user, { exact: sp.get('exact') === '1', rules });
          if (q && !(Number(sp.get('page')) > 1)) noteSearch(req, user, 'books', q, { results: Number.isFinite(found?.total) ? found.total : found?.items?.length ?? 0 });
          return sendJson(res, 200, found);
        }
        if (p === '/api/books/catalogue/book') return sendJson(res, 200, await books.catalogueBook(sp.get('id'), sp.get('lang'), user));
        if (p === '/api/books/catalogue/copy') { // ?wait=60: { pending: true } after that many seconds, ask again (Cloudflare's 100 s)
          const wait = Number(sp.get('wait')) > 0 ? Math.min(90, Number(sp.get('wait'))) * 1000 : Infinity;
          const found = await books.findCopyWaiting(sp.get('id'), sp.get('lang'), wait);
          return sendJson(res, found.pending ? 202 : 200, found);
        }
        // reading.js: your highlights, a book's marks and readers, Who's this?, friends to read with
        if (p === '/api/books/quotes') return sendJson(res, 200, { quotes: reading.quotes(user, (kind, id) => (kind === 'book' ? books.titleOf(id) : null)) });
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/marks$/))) {
          const id = Number(m[1]);
          return sendJson(res, 200, reading.marksFor(user, 'book', id, { upto: books.furthestOf(user, id), readers: books.readersOf(user, id) }));
        }
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/who$/))) {
          const id = Number(m[1]);
          const upto = Math.max(0, Math.min(Number(sp.get('upto')) || 0, books.furthestOf(user, id)));
          return sendJson(res, 200, reading.mentions(await books.textsOf(id, upto), sp.get('name'), upto));
        }
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/friends$/))) {
          const id = Number(m[1]);
          const readers = new Set(books.readersOf(user, id).map((r) => r.userId));
          const people = accounts.isRestricted(user) ? [] : friends.friendIds(user.id).map((fid) => accounts.userById(fid)).filter(Boolean)
            .map((u) => ({ id: u.id, name: u.name, avatar: u.avatar || null, reading: readers.has(u.id) }));
          return sendJson(res, 200, { people });
        }
        if ((m = p.match(/^\/api\/books\/cover\/(\d{1,9})$/))) return books.cover(res, Number(m[1]));
        if ((m = p.match(/^\/api\/books\/(\d{1,9})$/))) return sendJson(res, 200, withSave(user, await books.details(user, Number(m[1]), { reading: Boolean(req.headers['x-lilin-reading']) })));
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/search$/))) return sendJson(res, 200, await books.search(user, Number(m[1]), sp.get('q')));
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/bookmarks$/))) return sendJson(res, 200, { bookmarks: books.bookmarks(user, Number(m[1])) });
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/chapter\/(\d{1,5})$/))) return sendJson(res, 200, await books.chapter(user, Number(m[1]), Number(m[2])));
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/res$/))) return await books.resource(res, Number(m[1]), sp.get('p') || '');
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/file$/))) return await books.file(req, res, Number(m[1]), { download: sp.has('download') });
      }
      if (req.method === 'POST') {
        if (p === '/api/books/upload') {
          const book = await books.upload(req, user, sp.get('name'));
          activity.record(req, 'add', `${book.title} (book)`, { quietMs: 60000, meta: { book: book.id } });
          return sendJson(res, 201, { book });
        }
        if (p === '/api/books/discover/add') {
          const book = await books.addFromSource(user, (await readJson(req)).id);
          activity.record(req, 'add', `${book.title} (book)`, { quietMs: 60000, meta: { book: book.id } });
          return sendJson(res, 200, { book });
        }
        if (p === '/api/books/catalogue/add') { // { id, lang, wait: 60 }: { pending: true } (202) after that many seconds, POST again
          const body = await readJson(req);
          const wait = Number(body.wait) > 0 ? Math.min(90, Number(body.wait)) * 1000 : Infinity;
          const r = await books.addFromCatalogueWaiting(user, body.id, body.lang, wait);
          if (r.pending) return sendJson(res, 202, { pending: true });
          activity.record(req, 'add', `${r.book.title} (book)`, { quietMs: 60000, meta: { book: r.book.id } });
          return sendJson(res, 200, { book: r.book });
        }
        if (p === '/api/books/scan' && user.isOwner) return sendJson(res, 200, await books.scan());
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/progress$/))) {
          const r = books.progress(user, Number(m[1]), await readJson(req));
          if (r.log) activity.record(req, 'read', r.log, { quietMs: 6 * 3600000, meta: { book: r.id } });
          if (r.now) activity.reading(req, { kind: 'book', id: r.id, ...r.now }); // Activity → Reading now
          if (r.finished) activity.record(req, 'finished', `${r.finished} (book)`, { meta: { book: r.id } });
          // A stale save (base older than the stored place) answers 200 with the stored place: api() throws on errors.
          if (r.stale) return sendJson(res, 200, { ok: false, stale: true, done: r.done, at: r.at, progress: r.progress });
          return sendJson(res, 200, { ok: true, done: r.done, at: r.at, shelved: r.shelved });
        }
        // Mark as not finished / Reset progress (the book sheet, a tile's menu)
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/unfinish$/))) return sendJson(res, 200, books.unfinish(user, Number(m[1]), { reset: Boolean((await readJson(req)).reset) }));
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/bookmarks$/))) return sendJson(res, 200, books.saveBookmark(user, Number(m[1]), await readJson(req)));
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/marks$/))) return sendJson(res, 200, reading.saveMark(user, 'book', Number(m[1]), await readJson(req)));
        // Read with…: puts the book on a friend's shelf and tells them.
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/share$/))) {
          const other = Number((await readJson(req)).userId);
          if (!friends.areFriends(user.id, other)) throw new HttpError(403, 'You can only read with friends.');
          const r = books.shareTo(user, Number(m[1]), other);
          notify([other], 'share', { title: `${user.name || 'A friend'} wants to read ${r.title} with you`, body: r.had ? 'It’s in your Books library. You’ll see each other’s place as you read.' : 'It’s in your Books library now. You’ll see each other’s place as you read.', url: `/?book=${m[1]}#books`, tag: `read-${m[1]}` });
          return sendJson(res, 200, { ok: true });
        }
        if ((m = p.match(/^\/api\/books\/(\d{1,9})\/delete$/))) {
          const r = books.remove(user, Number(m[1]));
          activity.record(req, 'delete', `${r.title} (book)`);
          return sendJson(res, 200, { ok: true });
        }
      }
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    throw new HttpError(404, 'Not found.');
  }
  // profiles: everyone's own page (profiles.js). Who sees what is decided there; this adds the title cards.
  if (p === '/api/profiles' || p.startsWith('/api/profiles/')) {
    try {
      if (p === '/api/profiles/me' && req.method === 'POST') {
        // friends: Restrict. Restricted people edit their own page too: only they ever see it (profiles.save)
        if (!profiles.canHaveProfile(user) && !accounts.isRestricted(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        await profiles.save(user, await readJson(req, 64 * 1024), { resolve: profileCard });
        return sendJson(res, 200, await profileView(user, user));
      }
      if (p === '/api/profiles/me') return sendJson(res, 200, await profileView(user, user));
      // An uploaded banner (profile-banner.js): POST the picture's bytes to set it, an empty POST removes it. Re-encoded
      // here (no metadata survives), at most UPLOADS_PER_HOUR a person.
      if (p === '/api/profiles/me/banner' && req.method === 'POST') {
        if (!profiles.canHaveProfile(user) && !accounts.isRestricted(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        const body = await readRaw(req, profileBanner.BANNER_MAX, 'That picture is too large. Keep it under 8 MB.');
        if (!body.length) {
          profileBanner.removeBanner(user.id);
          profiles.setUpload(user, null);
          return sendJson(res, 200, await profileView(user, user));
        }
        profileBanner.checkImage(body); // a wrong file says so before it counts against the limit
        if (!profileBanner.allowUpload(user.id)) throw Object.assign(new HttpError(429, 'That’s a lot of banners. Try again in an hour.'), { retryAfter: 3600 });
        profiles.setUpload(user, await profileBanner.saveBanner(user.id, body));
        return sendJson(res, 200, await profileView(user, user));
      }
      // Edit dates in the diary (History): move a day's watches of one title to another day (profiles.moveWatch).
      if (p === '/api/profiles/me/diary/move' && req.method === 'POST') {
        if (!profiles.canHaveProfile(user) && !accounts.isRestricted(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        const { key, day, to, time, episodes } = await readJson(req, 16 * 1024);
        return sendJson(res, 200, { ok: true, moved: profiles.moveWatch(user.id, { key: String(key || ''), day: String(day || ''), to: String(to || ''), time, episodes }) });
      }
      // Delete from history (the diary's Edit): those watches go for good, and with them their resume points.
      if (p === '/api/profiles/me/diary/delete' && req.method === 'POST') {
        if (!profiles.canHaveProfile(user) && !accounts.isRestricted(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        const { key, day, episodes } = await readJson(req, 16 * 1024);
        const refs = profiles.deleteWatch(user.id, { key: String(key || ''), day: String(day || ''), episodes });
        for (const ref of refs) { try { saveProgressAllVersions(user.id, ref, null, 0); } catch { /* not a video ref (x: marks) */ } }
        return sendJson(res, 200, { ok: true, deleted: refs.length });
      }
      // Hide from my profile (profile-hidden.js): GET ?key= says whether a title is hidden, POST { key, hidden } switches it.
      if (p === '/api/profiles/me/hidden') {
        if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        if (req.method === 'POST') {
          const body = await readJson(req, 4 * 1024);
          return sendJson(res, 200, { key: body.key, hidden: profileHidden.setHidden(user.id, String(body.key || ''), Boolean(body.hidden)) });
        }
        const key = String(url.searchParams.get('key') || '');
        return sendJson(res, 200, { key, hidden: profileHidden.isHidden(user.id, key) });
      }
      // Letterboxd (letterboxd.js): { username } links and reads the feed now, { username: '' } unlinks, /sync reads it
      // again, /import takes the export zip (runs in the background; GET /import says how far it got).
      // Anime lists (anime-lists.js): { service, username } links and reads the list now, { service, username: '' }
      // unlinks, /sync { service } reads it again. /parts { hidden: [part] } switches parts of the Anime section off.
      if (p === '/api/profiles/me/anime/parts') {
        if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        if (req.method !== 'POST') throw new HttpError(404, 'Not found.');
        animeLists.setHidden(user.id, (await readJson(req, 4 * 1024)).hidden);
        return sendJson(res, 200, await profileView(user, user));
      }
      if (p === '/api/profiles/me/anime' || p === '/api/profiles/me/anime/sync' || p === '/api/profiles/me/anime/full') {
        if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        if (req.method !== 'POST') throw new HttpError(404, 'Not found.');
        const body = await readJson(req, 4 * 1024);
        const service = String(body.service || '');
        if (!animeLists.SERVICES.includes(service)) throw new HttpError(400, 'Pick AniList or MyAnimeList.');
        if (p.endsWith('/sync')) await animeLists.sync(user.id, service);
        else if (p.endsWith('/full')) await animeLists.setShowFull(user.id, service, Boolean(body.on)); // { service, on }
        else if (!String(body.username ?? '').trim()) animeLists.unlink(user.id, service);
        else await animeLists.link(user.id, service, body.username);
        return sendJson(res, 200, await profileView(user, user));
      }
      if (p.startsWith('/api/profiles/me/letterboxd')) {
        if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
        if (p === '/api/profiles/me/letterboxd' && req.method === 'POST') {
          const body = await readJson(req, 4 * 1024);
          if (!String(body.username ?? '').trim()) letterboxd.unlink(user.id);
          else {
            const had = letterboxd.linkOf(user.id);
            letterboxd.setLink(user.id, body.username);
            try { await letterboxd.sync(user.id); } catch (e) {
              if (!had) letterboxd.unlink(user.id); // a typo shouldn't stay linked
              throw e;
            }
          }
          return sendJson(res, 200, await profileView(user, user));
        }
        if (p === '/api/profiles/me/letterboxd/sync' && req.method === 'POST') {
          await letterboxd.sync(user.id);
          return sendJson(res, 200, await profileView(user, user));
        }
        if (p === '/api/profiles/me/letterboxd/import' && req.method === 'POST') {
          if (letterboxdImports.get(user.id)?.state === 'running') throw new HttpError(409, 'An import is already running.');
          const buf = await readRaw(req, 25 * 1024 * 1024, 'That file is too large for a Letterboxd export.');
          letterboxd.parseExport(buf); // a wrong file fails here, before anything starts
          startLetterboxdImport(user, buf);
          return sendJson(res, 202, letterboxdImports.get(user.id));
        }
        if (p === '/api/profiles/me/letterboxd/import' && req.method === 'GET') return sendJson(res, 200, letterboxdImports.get(user.id) || { state: 'none' });
        throw new HttpError(404, 'Not found.');
      }
      // Comments (profile-comments.js): GET ?offset= pages, POST { text, replyTo, image } posts (image: a picture's
      // bytes in base64, comment-images.js), POST /comments/<id>/delete deletes, /like { on } likes, /report sends it to
      // the owner's idea box (under Bugs), GET /comments/<id>/image is its picture.
      if ((m = p.match(/^\/api\/profiles\/(\d{1,9})\/comments(?:\/(\d{1,12})\/(delete|like|report|image))?$/))) {
        const target = accounts.userById(Number(m[1]));
        if (!target) throw new HttpError(404, 'No such profile.');
        // friends: Restrict. Restricted people have no comments at all, not even on their own page.
        if (accounts.isRestricted(user)) throw new HttpError(403, 'Comments aren’t available on your account.');
        const sight = profiles.access(user, target);
        const on = sight === 'self' || (sight === 'full' && profiles.profileOf(target).sections.some((s) => s.id === 'comments' && s.on));
        if (!on) throw new HttpError(403, 'Comments aren’t open on this profile.');
        if (m[3] === 'image') {
          const id = req.method === 'GET' && profileComments.pictureOf(target.id, Number(m[2]));
          const found = id && commentImages.pictureFile(id);
          if (!found) throw new HttpError(404, 'No picture.');
          res.writeHead(200, { 'Content-Type': found.type, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=31536000, immutable' });
          return res.end(await fs.promises.readFile(found.file));
        }
        if (m[2] && req.method !== 'POST') throw new HttpError(404, 'Not found.');
        if (m[3] === 'delete') {
          profileComments.remove(user, m[2]);
          return sendJson(res, 200, { ok: true });
        }
        const writer = () => {
          if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
          if (profiles.view(user, target).ownerPeek) throw new HttpError(403, 'This profile isn’t shared with you, so you can’t comment on it.');
        };
        if (m[3] === 'like') {
          writer();
          return sendJson(res, 200, profileComments.like(user, target.id, Number(m[2]), Boolean((await readJson(req, 1024)).on)));
        }
        if (m[3] === 'report') {
          if (!profiles.canHaveProfile(user)) throw new HttpError(403, 'Profiles aren’t available on this account.');
          const c = profileComments.reportable(user, target.id, Number(m[2]));
          const handle = profiles.profileOf(target).handle;
          const idea = ideas.add(user, { kind: 'fix', text: `Reported comment by ${c.author} on @${handle}'s profile (comment ${c.id}): “${c.text}”` });
          activity.record(req, 'idea', `comment report @${handle}`.slice(0, 80));
          const owner = accounts.ownerUser();
          if (owner && owner.id !== user.id) notify([owner.id], 'idea', { title: `${user.name || 'Someone'} reported a comment`, body: `On @${handle}: ${c.text}`.slice(0, 160), url: `/?comment=${c.id}#@${handle}`, tag: `idea-${idea.id}` });
          return sendJson(res, 200, { ok: true });
        }
        if (req.method === 'POST') {
          writer();
          const body = await readJson(req, Math.ceil(commentImages.IMAGE_MAX * 4 / 3) + 16 * 1024);
          let picture = null;
          if (body.image) {
            const buf = Buffer.from(String(body.image), 'base64');
            commentImages.checkPicture(buf); // a wrong file says so before it counts against the limit
            if (!commentImages.allowPicture(user.id)) throw Object.assign(new HttpError(429, 'That’s a lot of pictures. Try again in an hour.'), { retryAfter: 3600 });
            picture = await commentImages.preparePicture(buf);
          }
          const comment = profileComments.add(user, target.id, body.text, Date.now(), body.replyTo == null ? null : Number(body.replyTo), picture);
          const said = (comment.text || '📷 Picture').slice(0, 140);
          const link = `/?comment=${comment.id}#@${profiles.profileOf(target).handle}`;
          const told = new Set([user.id]);
          const answered = comment.replyingTo?.authorId;
          if (answered && !told.has(answered)) {
            told.add(answered);
            notify([answered], 'comment', { title: `${user.name || 'Someone'} replied to your comment`, body: said, url: link, tag: `comment-${comment.parent}` });
          }
          if (!told.has(target.id)) notify([target.id], 'comment', { title: `${user.name || 'Someone'} commented on your profile`, body: said, url: link, tag: `comment-${target.id}` });
          delete comment.replyingTo;
          return sendJson(res, 200, { comment, ...profileComments.list(user, target.id) });
        }
        return sendJson(res, 200, profileComments.list(user, target.id, { offset: Number(url.searchParams.get('offset')) || 0 }));
      }
      if ((m = p.match(/^\/api\/profiles\/(?:(\d{1,9})|@([A-Za-z0-9._]{1,24}))(?:\/(diary|reviews|liked|banner|anime\/mal|anime\/anilist|manga\/mal|manga\/anilist))?$/)) && req.method === 'GET') {
        const id = m[1] ? Number(m[1]) : profiles.idForHandle(m[2]);
        const target = id ? accounts.userById(id) : null;
        if (!target) throw new HttpError(404, 'No such profile.');
        if (!m[3]) return sendJson(res, 200, await profileView(user, target));
        const sight = profiles.access(user, target);
        // Their uploaded banner: only for people who can see the whole profile, and only while it's the banner in use.
        if (m[3] === 'banner') {
          const found = (sight === 'self' || (sight === 'full' && profiles.profileOf(target).look.banner === 'upload')) && profileBanner.bannerFile(target.id);
          if (!found) throw new HttpError(404, 'No banner.');
          res.writeHead(200, { 'Content-Type': found.type, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline',
            'Cache-Control': url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'private, no-cache' });
          return res.end(await fs.promises.readFile(found.file));
        }
        const shown = (section) => sight === 'self' || (sight === 'full' && profiles.profileOf(target).sections.some((s) => s.id === section && s.on));
        const offset = Number(url.searchParams.get('offset')) || 0;
        if (m[3] === 'diary') {
          if (!shown('recent')) throw new HttpError(403, 'This diary is private.');
          const d = profiles.diary(target.id, { offset, type: url.searchParams.get('type'), hide: sight === 'self' ? null : profileHidden.hiddenKeys(target.id), quiet: sight !== 'self' });
          return sendJson(res, 200, { ...d, entries: await withCards(d.entries) });
        }
        if (m[3] === 'liked') { // You → Liked: 24 at a time
          if (!shown('liked')) throw new HttpError(403, 'These likes are private.');
          const page = profiles.likedBy(target.id, 25, offset, sight !== 'self');
          return sendJson(res, 200, { liked: await withCards(page.slice(0, 24)), more: page.length > 24 });
        }
        // a linked anime (or manga) list in full (anime-lists.js), when they chose to show it and the Anime section is on
        if (m[3].startsWith('anime/') || m[3].startsWith('manga/')) {
          const list = shown('anime') && animeLists.fullListOf(target.id, m[3].slice(6), m[3].slice(0, 5));
          if (!list) throw new HttpError(404, 'This list isn’t shown.');
          return sendJson(res, 200, list);
        }
        if (!shown('reviews')) throw new HttpError(403, 'These reviews are private.');
        const r = profiles.reviewsBy(target.id, { offset, limit: 20, others: sight !== 'self' });
        return sendJson(res, 200, { ...r, reviews: await withCards(r.reviews) });
      }
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    throw new HttpError(404, 'Not found.');
  }
  // together: watch-along pacts with a friend (pacts.js; the routes are in pacts-api.js)
  if (p === '/api/pacts' || p.startsWith('/api/pacts/')) {
    try { return await pactApi.handle(req, res, url, user); }
    catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
  }
  // The Friends tab: one overview, paged activity, live cards, and a private link to your own reacted-to post.
  if (p === '/api/feed' || p.startsWith('/api/feed/')) {
    try {
      if (p === '/api/feed/heart' && req.method === 'POST') {
        const body = await readJson(req, 2048);
        const { n, mine, names, fresh, entry } = feed.heart(user, body.owner, body.item, Boolean(body.on));
        if (fresh) {
          const what = entry.title || 'this';
          const name = user.name || 'A friend';
          const title = entry.review ? `${name} liked your review of ${what}` : entry.kind === 'comic' ? `${name} liked your reading activity`
            : `${name} liked your ${entry.kind === 'book' ? 'reading' : 'watch'} of ${what}`;
          const link = new URLSearchParams({ feedItem: entry.id });
          notify([entry.who.id], 'comment', { title, body: 'On the Friends tab', url: `/?${link}#friends`, tag: `heart-${entry.id}` });
        }
        return sendJson(res, 200, { n, mine, names });
      }
      if (req.method !== 'GET') throw new HttpError(405, 'Not allowed.');
      if (p === '/api/feed/item') {
        const item = feed.ownItem(user, url.searchParams.get('item'));
        if (!item) throw new HttpError(404, 'That activity is no longer available.');
        return sendJson(res, 200, { item: (await feedCards([item]))[0] });
      }
      if (p !== '/api/feed' && p !== '/api/feed/items' && p !== '/api/feed/now') throw new HttpError(404, 'Not found.');
      const visible = feed.visibleFriends(user);
      const pageOf = async () => {
        const result = feed.page(user, { friends: visible, filter: url.searchParams.get('filter') || 'all', before: url.searchParams.get('before') });
        return { items: await feedCards(result.items), next: result.next };
      };
      if (p === '/api/feed/items') return sendJson(res, 200, await pageOf());
      const rooms = accounts.isRestricted(user) ? [] : watchRooms.openRooms(user,
        (room, hostId) => friends.areFriends(user.id, hostId) || room.people.has(user.id), feedRoomKey);
      const nowCards = withCards(feed.now(user, { friends: visible, nowFor: activity.nowFor, readingFor: activity.readingFor, rooms }));
      if (p === '/api/feed/now') return sendJson(res, 200, { now: await nowCards });
      const [right, page, picks] = await Promise.all([nowCards, pageOf(), withCards(feed.picks(user, { friends: visible }))]);
      return sendJson(res, 200, {
        friends: visible.length, hasFriends: friends.friendIds(user.id).length > 0,
        ...page, now: right, week: feed.week(user, { friends: visible }), picks: picks.filter((x) => x.card),
      });
    } catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
  }
  // friends: the friends list (friends.js). Requests need the other person's yes; restricted people have none.
  if (p === '/api/friends' || p.startsWith('/api/friends/')) {
    if (p === '/api/friends' && req.method === 'GET') return sendJson(res, 200, friends.view(user));
    if (p === '/api/friends/search') return sendJson(res, 200, { people: friends.search(user, url.searchParams.get('q')) });
    if ((m = p.match(/^\/api\/friends\/(request|accept|remove)$/)) && req.method === 'POST') {
      const id = Number((await readJson(req)).id);
      let r;
      try { r = m[1] === 'request' ? friends.request(user, id) : m[1] === 'accept' ? friends.accept(user, id) : friends.remove(user, id); }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
      if (m[1] === 'remove') pactApi.unfriended(user.id, id); // together: what the two watched together ends with the friendship
      if (r.notify && r.state === 'sent') {
        notify([id], 'friend', { title: `${user.name || 'Someone'} wants to be friends`, body: 'Tap to answer.', url: '/?friends=1#settings', tag: `friend-${user.id}` });
      } else if (r.notify && r.state === 'friend') {
        notify([id], 'friend', { title: `${user.name || 'Someone'} is your friend now`, body: 'You can share moments with each other.', url: `/#@${profiles.profileOf(user).handle}`, tag: `friend-${user.id}` });
      }
      live.publish('friends', { audience: 'user', userId: id });
      return sendJson(res, 200, { ...r, ...friends.view(user) });
    }
    throw new HttpError(404, 'Not found.');
  }
  // Ask to invite a friend (invite-requests.js): members without "Can invite people" ask the owners, who say yes or no
  // in the Invite sheet. A yes makes a one-time link in the member's name; they send it on from the same sheet.
  if (p === '/api/invite-requests' || p.startsWith('/api/invite-requests/')) {
    if (!user?.email || accounts.isRestricted(user)) throw new HttpError(403, 'You can’t invite people.');
    if (!user.canAskInvite) throw new HttpError(404, 'Not found.');
    if (!invites.invitesConfigured()) throw new HttpError(503, 'Invites aren’t set up on this server.');
    if (p === '/api/invite-requests' && req.method === 'GET') {
      return sendJson(res, 200, { requests: inviteRequestsView(req, inviteRequests.mine(user.id)), max: inviteRequests.MAX_PENDING });
    }
    if (p === '/api/invite-requests' && req.method === 'POST') {
      if (user.canInvite) throw new HttpError(400, 'You can make invite links yourself.');
      const r = inviteRequests.ask(user, await readJson(req));
      activity.record(req, 'invite', `asked to invite ${r.name}`);
      const owners = activity.adminEmails().map((e) => accounts.idForEmail(e)).filter((id) => id != null && id !== user.id);
      notify(owners, 'idea', { title: `${user.name || 'Someone'} wants to invite ${r.name}`, body: r.why || 'Say yes or no in Invite someone to Lilin.', url: '/#you/invite', tag: `invite-request-${r.id}` });
      live.publish('invites', { audience: 'admin' });
      return sendJson(res, 200, { request: r, requests: inviteRequestsView(req, inviteRequests.mine(user.id)) });
    }
    if ((m = p.match(/^\/api\/invite-requests\/([a-f0-9]{8})\/cancel$/)) && req.method === 'POST') {
      inviteRequests.cancel(m[1], user.id);
      live.publish('invites', { audience: 'admin' });
      return sendJson(res, 200, { requests: inviteRequestsView(req, inviteRequests.mine(user.id)) });
    }
    throw new HttpError(404, 'Not found.');
  }
  // Invite links made by members the owner allows to invite ("Can invite people" in People).
  // Same one-time links as the owner's, at most a few open at a time, and only their own.
  if (p === '/api/invites' || p.startsWith('/api/invites/')) {
    if (!user?.canInvite) throw new HttpError(403, 'You can’t invite people. Ask the server’s owner.');
    if (!invites.invitesConfigured()) throw new HttpError(503, 'Invites aren’t set up on this server.');
    if (p === '/api/invites' && req.method === 'GET') {
      return sendJson(res, 200, { invites: invites.openInvitesBy(user.id), max: invites.MEMBER_OPEN_INVITES, passwords: Boolean(oidc.configured) });
    }
    if (p === '/api/invites' && req.method === 'POST') {
      if (invites.openInvitesBy(user.id).length >= invites.MEMBER_OPEN_INVITES) {
        throw new HttpError(400, `You have ${invites.MEMBER_OPEN_INVITES} open invites. Cancel one, or wait until one is used.`);
      }
      const { note } = await readJson(req);
      const inv = invites.createInvite(req, note, null, { id: user.id, name: user.name });
      activity.record(req, 'invite', inv.note || 'a new invite');
      return sendJson(res, 200, inv);
    }
    if ((m = p.match(/^\/api\/invites\/([a-f0-9]{8})\/revoke$/)) && req.method === 'POST') {
      invites.revokeInvite(m[1], user.id);
      return sendJson(res, 200, { ok: true });
    }
    throw new HttpError(404, 'Not found.');
  }
  // Who has access (the Zero Trust email list) and invite links: owner only.
  if (p === '/api/access' || p.startsWith('/api/access/')) {
    if (!activity.isAdmin(req)) throw new HttpError(403, 'Only the server’s owner can manage access.');
    if (p === '/api/access') {
      if (!invites.invitesConfigured()) return sendJson(res, 200, { configured: false, members: [], invites: [] });
      let members = null;
      let error = null;
      try { members = await invites.members(); } catch (e) { error = e.message; }
      const names = Object.fromEntries((members || []).map((email) => [email, accounts.displayNameFor(email)]));
      const logins = Object.fromEntries((members || []).filter((id) => isAccountId(id)).map((id) => [id, usernames.signInName(id)]));
      return sendJson(res, 200, { configured: true, members, names, logins, error, owners: activity.adminEmails(), invites: invites.listInvites(),
        passwords: oidc.configured ? auth.store.emails() : null,
        requests: inviteRequests.pending().map((r) => ({ ...r, avatar: accounts.userById(r.userId)?.avatar || null })) });
    }
    // Ask to invite a friend: an owner says yes (a link in the member's name) or no; the member hears either way.
    if ((m = p.match(/^\/api\/access\/requests\/([a-f0-9]{8})\/(accept|decline)$/)) && req.method === 'POST') {
      const yes = m[2] === 'accept';
      const r = inviteRequests.answer(m[1], yes, user, (q) => invites.createInvite(req, q.name, null, { id: q.userId, name: q.userName }));
      activity.record(req, 'invite', `${yes ? 'said yes to' : 'said no to'} ${r.userName || 'someone'} inviting ${r.name}`);
      notify([r.userId], 'friend', yes
        ? { title: `You can invite ${r.name} now`, body: 'Your link is ready in Invite someone to Lilin. Send it to them.', url: '/#you/invite', tag: `invite-request-${r.id}` }
        : { title: `No invite for ${r.name} this time`, body: 'An owner said no to this one.', url: '/#you/invite', tag: `invite-request-${r.id}` });
      live.publish('invites', { audience: 'user', userId: r.userId });
      live.publish('invites', { audience: 'admin' });
      return sendJson(res, 200, { request: r, requests: inviteRequests.pending() });
    }
    if (p === '/api/access/rename' && req.method === 'POST') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Enter a person and a name.');
      const { email, name, previousName } = body;
      const identity = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!invites.invitesConfigured()) throw new HttpError(503, 'Access management is not configured.');
      if (!(await invites.members()).includes(identity)) throw new HttpError(404, 'That person is no longer in the access list.');
      const renamed = accounts.renameUser(identity, name, previousName);
      watchRooms.renameUser(renamed);
      return sendJson(res, 200, { user: accounts.publicUser(renamed) });
    }
    if (p === '/api/access/invite' && req.method === 'POST') {
      const { note } = await readJson(req);
      const inv = invites.createInvite(req, note);
      if (user) accounts.rememberInviteMaker(inv.id, user.id);
      activity.record(req, 'invite', inv.note || 'a new invite');
      return sendJson(res, 200, inv);
    }
    // A one-time link that lets an existing member (who signed in with Cloudflare's codes) pick a password.
    // For someone who already has one (forgot it), `reset: true` makes a reset link: it replaces the password.
    if (p === '/api/access/password-link' && req.method === 'POST') {
      if (!oidc.configured) throw new HttpError(400, 'Lilin sign-in for Cloudflare isn’t set up (OIDC_* in .env).');
      const { email, reset } = await readJson(req);
      const identity = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!(await invites.members()).includes(identity)) throw new HttpError(404, 'That person is no longer in the access list.');
      const has = auth.hasPassword(identity);
      if (has && !reset) throw new HttpError(400, 'They already have a password.');
      if (!has && reset) throw new HttpError(400, 'They don’t have a password yet: send a password link instead.');
      const name = accounts.displayNameFor(identity) || identity;
      const inv = invites.createInvite(req, reset ? `New password for ${name}` : `Password for ${name}`, identity, null, { reset: has });
      activity.record(req, 'invite', inv.note);
      return sendJson(res, 200, inv);
    }
    if ((m = p.match(/^\/api\/access\/invite\/([a-f0-9]{8})\/revoke$/)) && req.method === 'POST') {
      invites.revokeInvite(m[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/access/remove' && req.method === 'POST') {
      const { email } = await readJson(req);
      const left = await invites.removeMember(email, activity.adminEmails());
      auth.store.remove(String(email || '')); // their Lilin password and sessions go too
      // and their Cloudflare sign-ins, then their Access seat (free plan: 50 seats; a removed member's seat stayed taken)
      invites.revokeAccess(String(email || '')).catch((e) => console.warn('[invites] revoke:', e.message))
        .then(() => invites.unseat?.(String(email || ''))).catch((e) => console.warn('[invites] seat:', e.message));
      const gone = accounts.listUsers().find((u) => u.email && u.email === String(email || '').trim().toLowerCase());
      invites.forgetPerson(email, gone?.id ?? null); // no open link lets them back in
      if (gone) { push.forgetUser(gone.id); jellyfin.store.removeUser(gone.id); inviteRequests.forgetUser(gone.id); } // their devices stop getting notifications, their Jellyfin servers lose access
      activity.record(req, 'revoke', String(email || '').toLowerCase());
      return sendJson(res, 200, { members: left });
    }
    throw new HttpError(404, 'Unknown access route.');
  }
  // editor: projects, songs, uploads and renders (src/editor.js); the same people as Clips
  if (p.startsWith('/api/editor/')) {
    if (!canSeeClips(req)) throw new HttpError(403, 'Only the server’s owner can use the editor.');
    try { return await editor.handle(req, res, p, url, { sendJson, sendVideo, readJson }); }
    catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
  }
  if (p === '/api/clips' || p.startsWith('/api/clips/')) {
    if (!canSeeClips(req)) throw new HttpError(403, 'Only the server’s owner can see clips.');
    if (p === '/api/clips') {
      const list = await clips.listClips(), uid = accounts.userFor(req).id;
      // signed links for the iPhone home-screen app, which downloads through Safari (see handleSave)
      return sendJson(res, 200, { ...list, clips: list.clips.map((c) => ({ ...c, saveUrl: saveLink(uid, `c-${c.id}`, `${c.id}.mp4`) })) });
    }
    // the game's box art for its poster on the Clips tab (clips.js gamePoster)
    if (p === '/api/clips/poster') {
      const art = await clips.gamePoster(url.searchParams.get('game'));
      if (!art) throw new HttpError(404, 'No poster for this game.');
      let data;
      try { data = await fs.promises.readFile(art.file); } catch { throw new HttpError(404, 'No poster for this game.'); }
      res.writeHead(200, { 'Content-Type': art.type, 'Cache-Control': 'private, max-age=604800' });
      return res.end(data);
    }
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/favorite$/)) && req.method === 'POST') {
      const body = await readJson(req, 1024);
      return sendJson(res, 200, await clips.setFavorite(m[1], Boolean(body?.on)));
    }
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/thumb\.jpg$/))) {
      let data;
      try { data = await fs.promises.readFile(await clips.thumbnail(m[1])); } catch { throw new HttpError(404, 'No picture for this clip.'); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
      return res.end(data);
    }
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/video$/))) return sendVideo(req, res, editor.previewFile(m[1]) || await clips.clipFile(m[1])); // editor: phone videos play from their preview copy
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/download$/))) return sendClipDownload(req, res, m[1]);
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/preview(?:\/(\d{1,4})\.jpg)?$/))) return sendPreview(res, await clips.clipFile(m[1]), m[2]);
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/keyframes$/))) return sendJson(res, 200, await clips.trimInfo(m[1]));
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/cam$/))) return sendVideo(req, res, await clips.camFile(m[1]));
    if ((m = p.match(/^\/api\/clips\/renders\/([0-9a-f]{16})$/))) return sendJson(res, 200, clips.renderState(m[1]));
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/rename$/)) && req.method === 'POST') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object') throw new HttpError(400, 'Send a clip name.');
      return sendJson(res, 200, await clips.renameClip(m[1], body.title, body.previousTitle));
    }
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/trim$/)) && req.method === 'POST') {
      const { start, end, segments, deleteOriginal, removeTracks, overlay } = await readJson(req);
      // segments: the parts to keep, in order. A single start/end is one part (older pages).
      // removeTracks: audio tracks to leave out (the mix is rebuilt from the rest).
      // overlay: { x, y, w, crop?: { l, t, r, b } } burns the clip’s camera in there, cropped (a re-encode: runs in the background).
      const options = { deleteOriginal: Boolean(deleteOriginal), removeTracks: removeTracks ?? [], overlay: overlay ?? null };
      if (options.overlay) {
        activity.record(req, 'trim', await clips.checkTrim(m[1], segments ?? [{ start, end }], options));
        return sendJson(res, 202, clips.startTrim(m[1], segments ?? [{ start, end }], options));
      }
      const r = await clips.trim(m[1], segments ?? [{ start, end }], options);
      activity.record(req, 'trim', r.original);
      return sendJson(res, 200, r);
    }
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/delete$/)) && req.method === 'POST') {
      const r = await clips.deleteClip(m[1]);
      activity.record(req, 'delete', `the clip ${r.title}`);
      return sendJson(res, 200, r);
    }
    if ((m = p.match(/^\/api\/clips\/([\w-]{16})\/(share|unshare)$/)) && req.method === 'POST') {
      if (m[2] === 'unshare') {
        const r = await clips.unshare(m[1]);
        activity.record(req, 'unshare', r.title);
        return sendJson(res, 200, r);
      }
      const r = await clips.share(m[1]);
      activity.record(req, 'share', r.title, { quietMs: 60000 });
      return sendJson(res, 200, { ...r, url: `${clips.baseUrl(req)}/c/${r.token}` });
    }
    throw new HttpError(404, 'Unknown clips route.');
  }

  if (p === '/api/activity') {
    if (!asOwner && !activity.isAdmin(req) && !user?.canSeeActivity) throw new HttpError(403, 'Only the server’s owner can see activity.');
    const sp = url.searchParams;
    const out = activity.report({ limit: sp.get('limit'), user: sp.get('user') || null, q: sp.get('q') || '', since: sp.get('since'), actions: sp.get('actions') || '', not: sp.get('not') || '' });
    await books.activityChapters(out);
    return sendJson(res, 200, { ...out, seasonNames: activitySeasonNames([...out.events.map((e) => e.detail), ...out.people.map((x) => x.now?.title)]) });
  }

  if (p === '/api/status') {
    return sendJson(res, 200, {
      search: Boolean(TMDB_TOKEN || TMDB_KEY), library: Boolean(MEDIA_DIR), downloads: Boolean(QBIT_URL),
      magic: magicOn(),
      lines: quoteSearchOn() && quotes.ready(), // lines: quote search has something to find
      torrents: torrents.torrentsEnabled(),
      subtitles: subtitles.subtitlesConfigured(),
      casting: await castAllowed(req),
      admin: activity.isAdmin(req),
      notes: activity.isAdmin(req) && Boolean(user?.canSeeNotes),
      manga: manga.enabled() && manga.allowed(user), // read: the Read tab
      books: books.enabled() && books.allowed(user), // books: the Books tab
      feed: true, // the Friends tab (feed.js): this server has /api/feed
      clips: canSeeClips(req) && clips.clipsConfigured(),
      me: { ...meOut(user, req), hasPassword: auth.hasPassword(req.auth.email), needsPassword: needsPassword(req) },
      rules: accounts.serverSettings(),
      tvReports: TV_REPORTS, // the TV apps tell how videos play there (Pulse, and the log: tv/rust/src/health.rs)
      phoneOnly: DELETE_AFTER_PHONE, // a title fetched for a phone copy leaves the server once it's on the phone
      liveTv: LIVE_TV, // off: no Live tab (Watch with someone is in You)
      liveName: liveTvName(),
      desktopApp: DESKTOP_APP_URL, // the header's download button (null: none)
      subLangs: subtitles.subtitleLanguages(),
      whatsNew: whatsNew.statusFor(user, webBuildFor(req)),
      wrapped: social.wrappedSeason(),
      ...(req.viewAs && { viewAs: viewAs.stateFor(req) }), // view as: the page's read-only banner
      ...(preview.inPreview(req, PREVIEW_DIR) && { preview: true }),
    });
  }
  // Every update's notes, for Settings → What's new.
  if (p === '/api/whats-new') return sendJson(res, 200, { updates: whatsNew.allFor(user), seen: user.settings.seenUpdate || null });
  if (p === '/api/convert') {
    const plays = new Set((url.searchParams.get('plays') || '').split(',').filter(Boolean));
    return sendJson(res, 200, await convertStatusFor(user, plays));
  }
  if (p.startsWith('/api/hero-cut/')) {
    const file = heroCutouts.file(p.slice('/api/hero-cut/'.length));
    if (!file || !fs.existsSync(file)) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=2592000, immutable', ...PICTURE_HEADERS });
    return pipeFile(res, file);
  }
  if (p === '/api/discover/home') {
    return sendJson(res, 200, browsing(req, user, await discoverHome(url.searchParams.get('type') || 'all')));
  }
  // comingsoon: everything in Coming soon for the full page (grouped by week and month in public/coming-soon.js)
  if (p === '/api/discover/coming-soon') {
    const type = ['movie', 'tv'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'all';
    return sendJson(res, 200, withoutDisliked(user, { items: await comingSoon.items(type), region: TMDB_REGION }));
  }
  // New episodes (Discover, your shows): each show's latest aired episode by TMDB's air date, not when Lilin got it.
  if (p === '/api/discover/aired') {
    const ids = [...new Set(String(url.searchParams.get('ids') || '').split(',').filter((x) => /^\d{1,9}$/.test(x)))].slice(0, 80);
    const today = new Date().toISOString().slice(0, 10);
    const out = {};
    await Promise.all(ids.map(async (id) => {
      const d = await cachedTmdb(`/tv/${id}`, {}, 3 * 3600 * 1000).catch(() => null);
      const e = d?.last_episode_to_air;
      if (e?.air_date && e.air_date <= today && e.season_number >= 1) out[id] = { season: e.season_number, episode: e.episode_number, date: e.air_date };
    }));
    return sendJson(res, 200, { items: out });
  }
  if (p === '/api/discover/list') {
    const page = Math.max(1, Math.min(500, Number(url.searchParams.get('page')) || 1));
    return sendJson(res, 200, browsing(req, user, await discoverList(url.searchParams.get('key'), page)));
  }
  // The best trailer TMDB knows for a film or show (YouTube only: that's what the title sheet can embed).
  if ((m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)\/trailer$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { trailer: null });
    const lang = TMDB_LANG.split('-')[0];
    const d = await cachedTmdb(`/${m[1]}/${m[2]}/videos`, { include_video_language: [...new Set([lang, 'en', 'null'])].join(',') }, 12 * 3600 * 1000);
    return sendJson(res, 200, { trailer: pickTrailer(d.results || [], lang) });
  }
  // The main actors, for the Cast line under a description. A show counts its whole run, not just the latest season.
  if ((m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)\/cast$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { cast: [], people: [] });
    const d = await cachedTmdb(m[1] === 'tv' ? `/tv/${m[2]}/aggregate_credits` : `/movie/${m[2]}/credits`, {}, 24 * 3600 * 1000);
    const people = (d.cast || []).filter((c) => c.name && c.id).slice(0, 5).map((c) => ({ name: c.name, id: c.id }));
    return sendJson(res, 200, { cast: people.map((c) => c.name), people });
  }
  // A small TMDB picture through this server, so the web app can read its colours (a title page's colour wash,
  // whether a logo is light). TMDB's image CDN only adds CORS headers when asked and can serve a copy cached
  // without them, which a page can't read. TMDB's host and small sizes only; kept in memory for a day.
  if (p === '/api/art') {
    const want = String(url.searchParams.get('path') || '');
    // w500 and w780: the finish card's share picture (finish-card.js) draws the logo and the backdrop on a canvas
    if (!/^\/t\/p\/w(92|154|185|300|500|780)\/[A-Za-z0-9_-]{4,64}\.(jpg|png)$/.test(want)) throw new HttpError(400, 'Not a TMDB picture.');
    const hit = artCache.get(want);
    if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return sendArt(res, hit);
    let r;
    try { r = await fetch(TMDB_IMAGE_ORIGIN + want, { signal: AbortSignal.timeout(8000) }); } catch { throw new HttpError(502, 'TMDB didn’t answer.'); }
    if (!r.ok) throw new HttpError(404, 'No such picture.');
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 400 * 1024) throw new HttpError(413, 'That picture is too big.');
    const art = { at: Date.now(), type: want.endsWith('.png') ? 'image/png' : 'image/jpeg', body };
    if (!/^\/t\/p\/w(500|780)\//.test(want)) artCache.set(want, art); // the big ones are rare: the browser keeps them, not this server's memory
    if (artCache.size > 300) artCache.delete(artCache.keys().next().value);
    return sendArt(res, art);
  }
  // A title page's extras beyond the card: logo art, runtime, genres, tagline, age rating, the cast with
  // faces and titles like it. One TMDB call (append_to_response), cached 12 h like the trailer.
  if ((m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)\/page$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { page: null });
    return sendJson(res, 200, { page: titlePage(m[1], await titlePageData(m[1], m[2])) });
  }
  // person: an actor's page in the TV app (src/person.js), opened from a title page's cast.
  if ((m = p.match(/^\/api\/person\/(\d{1,9})$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { person: null });
    const d = await cachedTmdb(`/person/${m[1]}`, { append_to_response: 'combined_credits,translations' }, 24 * 3600 * 1000);
    return sendJson(res, 200, { person: personPage(d, mapTitle) });
  }
  // details: the More details disclosure (src/details.js); the page asks only when someone opens it.
  if ((m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)\/details$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { details: null });
    return sendJson(res, 200, { details: await titleDetails.titleDetails(m[1], m[2]) });
  }
  // song: the TV apps' credits card. The same best guess as the website's (public/credits-song.js), from More details'
  // soundtrack; pending while MusicBrainz is still being asked (the TV asks again).
  if ((m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)\/song$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { song: null });
    const det = await titleDetails.titleDetails(m[1], m[2]);
    const pick = creditsSong(det?.music?.albums, { type: m[1] });
    const artist = pick && (pick.track.artist || (/^various artists$/i.test(pick.album.artist || '') ? '' : pick.album.artist));
    return sendJson(res, 200, { pending: Boolean(det?.musicPending) && !pick,
      song: pick ? { title: pick.track.title, by: [artist, pick.album.title].filter(Boolean).join(' · '), why: pick.why } : null });
  }
  // One season's episodes with descriptions, running times and air dates, for a title page's episode list.
  if ((m = p.match(/^\/api\/tv\/(\d+)\/season\/(\d+)$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { episodes: [] });
    // credits: the season's regular cast, the episode credits' Starring row (details.js episodeCredits)
    const d = await cachedTmdb(`/tv/${m[1]}/season/${m[2]}`, { append_to_response: 'credits' }, 6 * 3600 * 1000);
    return sendJson(res, 200, { episodes: seasonEpisodes(d) });
  }
  // ratings: every season's TMDB episode scores for the folded Ratings grid (episode-ratings.js), from the same cached
  // season details as the episode list; the page asks only when someone opens it.
  if ((m = p.match(/^\/api\/tv\/(\d+)\/ratings$/)) && req.method === 'GET') {
    if (!tmdbOn()) return sendJson(res, 200, { ratings: null });
    return sendJson(res, 200, { ratings: await episodeRatings(m[1], {
      show: (id) => cachedTmdb(`/tv/${id}`, {}, 6 * 3600 * 1000),
      season: (id, n) => cachedTmdb(`/tv/${id}/season/${n}`, { append_to_response: 'credits' }, 6 * 3600 * 1000), // same request as the episode list's, so one cached copy
      // imdb: IMDb's scores where TMDB's are blank (imdb-ratings.js; most anime)
      imdb: async (id) => (imdbRatings.ready() ? imdbRatings.episodesOf((await cachedTmdb(`/tv/${id}/external_ids`, {}, 7 * 24 * 3600 * 1000))?.imdb_id) : null),
    }) });
  }
  // Anime get an Audio choice in the Download panel; `dubbed`: what this person last chose for it.
  if ((m = p.match(/^\/api\/title\/(movie|tv)\/(\d+)\/dub$/))) {
    if (!tmdbOn()) return sendJson(res, 200, { anime: false, dubbed: false });
    const d = await cachedTmdb(`/${m[1]}/${m[2]}`, {}, 6 * 3600 * 1000);
    // Adding someone's dual-audio copy from the server: the same choice, with no download to carry it.
    if (req.method === 'POST') {
      if (anime.isAnimeDetails(d)) rememberDub(user, m[1], m[2], (await readJson(req)).dubbed === true);
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 200, { anime: anime.isAnimeDetails(d), dubbed: Boolean(user.settings?.dubbed?.includes(`${m[1]}:${m[2]}`)) });
  }
  // The player's Audio menu: English or Japanese picked on an anime is remembered like the Download panel's
  // choice, so the next episode starts on the same audio.
  if ((m = p.match(/^\/api\/media\/(lib|dl|part)\/([A-Za-z0-9_-]+)\/audio-language$/)) && req.method === 'POST') {
    const language = String((await readJson(req)).language || '').toLowerCase();
    const { info } = await subsTarget(user, m[1], m[2]);
    const ctx = info?.title ? anime.contextForTitle(info.title) : null;
    if (ctx && /^(en|ja)$/.test(language)) rememberDub(user, ctx.type, ctx.id, language === 'en');
    return sendJson(res, 200, { ok: true, remembered: Boolean(ctx) });
  }
  // filler: a long anime's filler guide (filler.js) for its title page, in TMDB's numbering; pending while it's read.
  if ((m = p.match(/^\/api\/filler\/tv\/(\d+)$/)) && req.method === 'GET') {
    if (!filler.enabled() || !tmdbOn()) return sendJson(res, 200, { guide: null });
    const d = await cachedTmdb(`/tv/${m[1]}`, {}, 6 * 3600 * 1000);
    if (!anime.isAnimeDetails(d)) return sendJson(res, 200, { guide: null });
    const late = (ms) => new Promise((ok) => setTimeout(ok, ms, undefined));
    const ctx = await Promise.race([anime.buildContext('tv', Number(m[1]), tmdb, { details: d }).catch(() => null), late(8000)]);
    if (ctx === null) return sendJson(res, 200, { guide: null });
    const guide = ctx && await Promise.race([filler.guideFor(ctx), late(8000)]);
    return sendJson(res, 200, guide === undefined ? { guide: null, pending: true } : { guide: guide || null });
  }
  // A show's seasons (TMDB), for the season chips in the details and show sheets.
  if ((m = p.match(/^\/api\/tv\/(\d+)\/seasons$/))) {
    const d = await cachedTmdb(`/tv/${m[1]}`, {}, 6 * 3600 * 1000);
    const today = new Date().toISOString().slice(0, 10);
    // Anime: where each season's numbering starts (One Piece's season 21 is episodes 892-1088), for
    // the Download panel's episode range. TMDB alone answers that, so the list shows at once; the full
    // context (AniList, a few seconds behind its queue) builds in the background for Play and Download.
    let ctx = null;
    if (anime.isAnimeDetails(d)) {
      anime.buildContext('tv', Number(m[1]), tmdb, { details: d }).catch(() => {});
      ctx = { seasons: await anime.seasonStarts(Number(m[1]), (ep) => cachedTmdb(ep, {}, 6 * 3600 * 1000), d).catch(() => []) };
    }
    return sendJson(res, 200, {
      seasons: (d.seasons || []).filter((x) => x.season_number > 0).map((x) => ({
        number: x.season_number,
        name: x.name || `Season ${x.season_number}`,
        episodes: x.episode_count || null,
        first: ctx?.seasons?.find((c) => c.n === x.season_number)?.first || 1,
        upcoming: shows.seasonUpcoming(d, x, today),
      })),
    });
  }
  // ---- Save for later and Follow (watchlist.js) ----
  if (p === '/api/watchlist' && req.method === 'GET') {
    return sendJson(res, 200, { items: watchlist.list(user.id), autoDownload: mayAutoDownload(user) });
  }
  if (p === '/api/watchlist' && req.method === 'POST') {
    // My list: { type, tmdbId, saved } adds (true) or removes (false). Pages from before My list send follow.
    const body = await readJson(req);
    const type = body.type === 'tv' ? 'tv' : body.type === 'movie' ? 'movie' : null;
    const tmdbId = Number(body.tmdbId);
    if (!type || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'Which film or show?');
    const on = body.saved ?? body.follow;
    const old = watchlist.get(user.id, type, tmdbId);
    const mine = () => watchlist.list(user.id).find((i) => i.type === type && i.id === tmdbId) || null;
    if (on == null) return sendJson(res, 200, { item: mine() });
    if (!on) {
      watchlist.remove(user.id, type, tmdbId);
      if (old?.title && (old.saved || old.follow)) activity.record(req, 'unlist', old.year ? `${old.title} (${old.year})` : old.title, { quietMs: 10 * 60000 });
      return sendJson(res, 200, { item: null });
    }
    if (!tmdbOn()) throw new HttpError(503, 'My list needs TMDB. Add TMDB_TOKEN to .env and restart.');
    const details = await cachedTmdb(`/${type}/${tmdbId}`, {}, 3600 * 1000);
    // New episodes start after the one that aired last; what came before is the season to start with (watchlist.js).
    const flags = { saved: true, ...(type === 'tv' && !old?.baseline ? { baseline: baselineFrom(details) } : {}) };
    const meta = watchMeta(type, details);
    watchlist.set(user.id, type, tmdbId, meta, flags);
    // Activity: "added X to My list" (only a real add, not a re-save; quietMs stops add/remove/add from repeating it).
    if (!(old?.saved || old?.follow)) activity.record(req, 'list', meta.year ? `${meta.title} (${meta.year})` : meta.title, { quietMs: 10 * 60000 });
    setImmediate(checkWatchlist);
    return sendJson(res, 200, { item: mine() });
  }
  // ---- Get it when it's out (waits.js) ----
  if (p === '/api/waits' && req.method === 'GET') {
    const everyone = user.isOwner && url.searchParams.get('all') === '1';
    const who = (id) => ({ id, name: accounts.userById(id)?.name || 'Someone' });
    return sendJson(res, 200, {
      waits: waitStore.list(user.id).map((w) => waitView(w)),
      ...(everyone ? { everyone: waitStore.all().filter((w) => w.userId !== user.id).map((w) => waitView(w, who(w.userId))) } : {}),
      canWait: mayAutoDownload(user),
    });
  }
  if (p === '/api/waits/title' && req.method === 'GET') {
    // A title page: your waits for it, and what Lilin last found for any part of it (said before anyone presses Play).
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const tmdbId = Number(url.searchParams.get('tmdbId'));
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'Which film or show?');
    const prefix = `${type}:${tmdbId}`;
    const verdicts = {};
    for (const key of waitStore.verdicts.keys()) {
      if (key !== prefix && !key.startsWith(`${prefix}:`)) continue;
      const v = waitStore.verdictFor(key);
      if (v) verdicts[key] = v;
    }
    // The title itself (a notification's link opens it from this) and, for a show, the next episode TMDB has dated.
    const d = tmdbOn() ? await cachedTmdb(`/${type}/${tmdbId}`, {}, 3600 * 1000).catch(() => null) : null;
    const nx = type === 'tv' ? d?.next_episode_to_air : null;
    const t = d ? { type, id: tmdbId, ...watchMeta(type, d), date: (type === 'tv' ? d.first_air_date : d.release_date) || null } : null;
    return sendJson(res, 200, { waits: waitStore.forTitle(user.id, type, tmdbId).map((w) => waitView(w)), verdicts, canWait: mayAutoDownload(user), t,
      next: nx?.season_number >= 1 && nx.episode_number >= 1 ? { season: nx.season_number, episode: nx.episode_number, airDate: nx.air_date || null, name: nx.name || null } : null });
  }
  if (p === '/api/waits' && req.method === 'POST') {
    // { type, tmdbId, season?, episode?, reason?, date?, checked? }: wait for a film, an episode or a whole season.
    // checked: the Play or Download that just looked found nothing (its job's verdict is the reason).
    const body = await readJson(req);
    const type = body.type === 'tv' ? 'tv' : body.type === 'movie' ? 'movie' : null;
    const tmdbId = Number(body.tmdbId);
    if (!type || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'Which film or show?');
    const season = type === 'tv' ? Number(body.season) : null;
    const episode = type === 'tv' && body.episode != null ? Number(body.episode) : null;
    if (type === 'tv' && (!Number.isInteger(season) || season < 1 || season > 99)) throw new HttpError(400, 'Which season?');
    if (episode != null && (!Number.isInteger(episode) || episode < 1 || episode > 5000)) throw new HttpError(400, 'Which episode?');
    if (!mayAutoDownload(user)) throw new HttpError(403, 'Lilin can’t download for you, so it can’t get this when it’s out.');
    if (!tmdbOn()) throw new HttpError(503, 'Waiting for a title needs TMDB. Add TMDB_TOKEN to .env and restart.');
    const target = { type, tmdbId, season, episode };
    const meta = await waitTitle(type, tmdbId);
    // Not out yet is TMDB's to say (cheap); anything else is what the last look found, else "not found" and a look soon.
    const rel = await waitRelease({ type, tmdbId, season, episode }).catch(() => null);
    const known = waitStore.verdictFor(waitKey(target));
    const asked = ['no-seeders', 'not-found', 'stalled'].includes(body.reason) ? body.reason : null;
    const why = rel && !rel.out ? { reason: 'not-out', date: rel.date }
      : { reason: asked || (known?.reason !== 'not-out' && known?.reason) || 'not-found', checked: body.checked === true || Boolean(known) };
    const w = waitStore.add(user.id, target, meta, why);
    const what = type === 'tv' ? `${meta.title} S${String(season).padStart(2, '0')}${episode != null ? `E${String(episode).padStart(2, '0')}` : ''}` : meta.title;
    activity.record(req, 'wait', what, { quietMs: 10 * 60000 });
    live.publish('waits', { audience: 'admin' });
    return sendJson(res, 200, { wait: waitView(w) });
  }
  if ((m = p.match(/^\/api\/waits\/([a-f0-9]{10})\/cancel$/)) && req.method === 'POST') {
    const w = waitStore.cancel(m[1], user);
    if (!w) throw new HttpError(404, 'That wait is gone already.');
    if (w.title) activity.record(req, 'unwait', `${w.title}${w.season != null ? ` S${String(w.season).padStart(2, '0')}${w.episode != null ? `E${String(w.episode).padStart(2, '0')}` : ''}` : ''}`);
    if (w.userId !== user.id) live.publish('waits', { audience: 'user', userId: w.userId });
    live.publish('waits', { audience: 'admin' });
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/watchlist/seen' && req.method === 'POST') {
    const tmdbId = Number((await readJson(req)).tmdbId);
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'Which show?');
    return sendJson(res, 200, { cleared: watchlist.markSeen(user.id, tmdbId) });
  }
  if (p === '/api/discover/genres') {
    return sendJson(res, 200, { genres: await genres() });
  }
  if (p === '/api/discover/genre') {
    const type = ['movie', 'tv', 'anime', 'drama'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'all';
    const id = (k) => (/^\d+$/.test(url.searchParams.get(k) || '') ? Number(url.searchParams.get(k)) : null);
    const page = Math.max(1, Math.min(500, Number(url.searchParams.get('page')) || 1));
    return sendJson(res, 200, browsing(req, user, await discoverGenre({
      type, movieGenre: id('movie'), tvGenre: id('tv'), sort: url.searchParams.get('sort'), page,
    })));
  }
  if (p === '/api/search') {
    // cleanQuery: a client that encoded the query twice sent "one%20piece"
    const q = cleanQuery(url.searchParams.get('q'));
    if (!q) return sendJson(res, 200, { results: [], svt: [] });
    const fromActivity = url.searchParams.get('from') === 'activity'; // Activity opening a title it names, not someone searching
    const { title, year } = parseCatalogueSearch(q);
    const withYear = (text) => (year ? `${text} ${year}` : text);
    // SVT Play may answer late or not at all: its titles are a bonus, never a reason to wait long.
    const svtHitsPromise = Promise.race([svt.svtSearch(title), new Promise((r) => setTimeout(() => r([]), 5000))]);
    // Typos and episode jumps (search-forgive.js): from Activity, and with exact=1 ("Search for … instead"), as typed.
    const found = await forgiving.run(title, {
      search: (text) => catalogueSearch(parseCatalogueSearch(withYear(text))),
      fixSearch: (text) => catalogueSearch(parseCatalogueSearch(withYear(text)), { cached: true }),
      scope: `${currentLanguage()}|${year || ''}`,
      exact: fromActivity || url.searchParams.get('exact') === '1' || searchIndexMode() === 'off',
      fetchItem: catalogueItem,
    });
    const svtHits = await svtHitsPromise;
    // Ranked again as a whole: a correction's titles by the corrected name, added ones ("Fullmetal …") in their place.
    const shown = mergeCatalogueResults(parseCatalogueSearch(withYear(found.corrected?.text || found.text)), [found.items]);
    const out = { results: shown.map((x) => mapTitle(x)), svt: svtHits };
    if (found.corrected) out.corrected = { query: withYear(found.corrected.query), from: q };
    if (found.suggestions?.length && !shown.length && !svtHits.length) out.suggestions = found.suggestions;
    if (found.episode) out.episode = episodeJump(found.episode);
    if (!fromActivity) noteSearch(req, user, 'title', q, { results: shown.length + svtHits.length, ...(out.corrected ? { fixed: out.corrected.query } : {}) });
    return sendJson(res, 200, out);
  }
  // MAGIc search: titles from a description (magic-search.js, Wikipedia + TMDB); a few seconds
  if (p === '/api/magic-search') {
    if (!magicOn()) throw new HttpError(503, 'MAGIc search isn’t set up on this server.');
    const q = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (q.length < 3) return sendJson(res, 200, { results: [], sure: false });
    const who = user?.id || clientAddress(req);
    const recent = (magicUses.get(who) || []).filter((t) => Date.now() - t < 3600 * 1000);
    if (recent.length >= 40) throw new HttpError(429, 'That’s a lot of MAGIc searches. Try again in a while.');
    magicUses.set(who, [...recent, Date.now()]);
    try {
      const data = await magic.search(q, { lang: currentLanguage() });
      noteSearch(req, user, 'magic', q, { results: Array.isArray(data?.results) ? data.results.length : undefined });
      return sendJson(res, 200, withoutDisliked(user, data));
    } catch (err) {
      if (err.code === 'busy' || err.code === 'offline') throw new HttpError(503, 'MAGIc search can’t reach Wikipedia right now. Try again in a minute, or search by title.');
      console.warn(`[magic-search] ${err.message}`);
      throw new HttpError(502, 'MAGIc search didn’t work this time. Try again in a moment.');
    }
  }
  // lines: films and episodes on the server where a line is said (quote-search.js), best first
  if (p === '/api/lines') {
    if (!quoteSearchOn()) throw new HttpError(404, 'Quote search is off on this server.');
    const q = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const langs = [...new Set([user?.settings?.subLang, currentLanguage(), 'en'].filter(Boolean))];
    const results = quotes.search(q, { items: await quoteItems(), langs }).map((r) => ({ id: r.id, mediaKey: r.key, kind: r.kind,
      title: r.title, show: r.show, showTitle: r.showTitle, season: r.season, episode: r.episode, episodeName: r.episodeName,
      art: r.art, titleKey: r.titleKey, lang: r.lang, count: r.count, line: r.line, times: r.times }));
    if (q.length >= 3) noteSearch(req, user, 'lines', q, { results: results.length });
    return sendJson(res, 200, { results, indexing: quotes.status().indexing });
  }
  // ---- documentaries ----
  if (p === '/api/docs/home') return sendJson(res, 200, withoutDisliked(user, await docsHome()));
  if (p === '/api/docs/category') {
    const page = Math.max(1, Math.min(500, Number(url.searchParams.get('page')) || 1));
    const data = await docs.category(url.searchParams.get('id'), {
      type: ['movie', 'tv'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'all',
      sort: url.searchParams.get('sort'), page,
    });
    if (!data) throw new HttpError(404, 'There’s no such category.');
    return sendJson(res, 200, withoutDisliked(user, data));
  }
  // vibes: the Moods chips on Discover and one mood's titles (best first; the page shuffles them)
  if (p === '/api/vibes') return sendJson(res, 200, { vibes: tmdbOn() ? vibes.list().filter((v) => !(noAnimeOnTv(req, user) && String(v.id).includes('anime'))) : [] });
  // Moods on Anime / Asian drama: the tab's categories, ranked by what you watch there.
  if (p === '/api/discover/moods') {
    const tab = ['anime', 'drama'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : null;
    return sendJson(res, 200, { moods: tab && tmdbOn() ? await tabMoods(user.id, tab) : [] });
  }
  if ((m = p.match(/^\/api\/vibes\/([a-z0-9-]{1,40})$/))) {
    if (!tmdbOn()) throw new HttpError(503, 'Moods need TMDB. Add TMDB_TOKEN to .env and restart.');
    const data = await vibes.vibe(m[1]);
    if (!data) throw new HttpError(404, 'There’s no such mood.');
    return sendJson(res, 200, browsing(req, user, data));
  }
  // pick: Pick together (match.js): start a pick, join one, swipe, invite, watch a match together
  if (p === '/api/match' || p.startsWith('/api/match/')) {
    if (!tmdbOn()) throw new HttpError(503, 'Picking together needs TMDB. Add TMDB_TOKEN to .env and restart.');
    const body = req.method === 'POST' ? await readJson(req) : {};
    let out;
    try { out = await match.api(user, req.method, p, body, url.searchParams); }
    catch (e) { if (e instanceof HttpError || !e.status) throw e; throw new HttpError(e.status, e.message); }
    if (!out) throw new HttpError(404, 'Not found.');
    return sendJson(res, 200, out);
  }
  if (p === '/api/svt/title') {
    const svtPath = url.searchParams.get('path') || '';
    if (!svt.validPath(svtPath)) throw new HttpError(400, 'That isn’t an SVT Play title.');
    return sendJson(res, 200, await svtTitleView(user, svtPath));
  }
  if (p === '/api/svt/add' && req.method === 'POST') {
    if (!user.canDownload) throw new HttpError(403, 'The server’s owner hasn’t turned on downloads for you. Ask them, or add things that are already on the server.');
    const body = await readJson(req);
    if (!svt.validPath(body.path)) throw new HttpError(400, 'That isn’t an SVT Play title.');
    const title = await svt.svtTitle(body.path);
    if (!title) throw new HttpError(404, 'SVT Play doesn’t have this right now.');
    const numbers = (v) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 5000).slice(0, 500) : null);
    if (await svtProtected(title)) return sendJson(res, 200, await svtLockedAdd(user, title, numbers(body.seasons), numbers(body.episodes)));
    const result = await svtAdd(user, title, { seasons: numbers(body.seasons), episodes: numbers(body.episodes) });
    activity.record(req, 'download', `${title.title} (SVT Play)`, { quietMs: 60000 });
    return sendJson(res, 200, {
      ...result,
      message: result.queued ? 'On its way from SVT Play.' : result.added ? 'It was already on the server, so it’s in your library now.' : 'Already in your library.',
    });
  }
  // `tag` names this exact answer: a page that sends it back (?have=) gets a few bytes when nothing changed, not the library.
  if (p === '/api/library') {
    const view = localizedLibrary(await libraryView(user));
    const tag = crypto.createHash('sha1').update(JSON.stringify(view)).digest('base64url');
    return sendJson(res, 200, url.searchParams.get('have') === tag ? { same: true, tag } : { ...view, tag });
  }
  // screensaver: the TV apps' slideshow of titles on the server (src/screensaver.js)
  if (p === '/api/tv/screensaver' && req.method === 'GET') {
    return sendJson(res, 200, screensaver.deckFor(user, await libraryView(user), { nameOf: personName, disliked: social.dislikedKeys(user.id) }));
  }
  // One line: a sentence from a film they haven't seen, and which film it is (the TV shows the title only once it starts).
  // ?not=ID,ID: films that came up already.
  if (p === '/api/tv/line' && req.method === 'GET') {
    if (!quoteSearchOn()) throw new HttpError(404, 'Quote search is off on this server.');
    const noAnime = noAnimeOnTv(req, user);
    const films = unseenFilms(await libraryView(user), accounts.database(), user.id, { skip: social.dislikedKeys(user.id), keep: (it) => !it.converting && !(noAnime && it.genres?.includes(16)) });
    const langs = [...new Set([user.settings?.subLang, currentLanguage(), 'en'].filter(Boolean))];
    const not = new Set((url.searchParams.get('not') || '').split(',').slice(0, 300).map(Number));
    const found = oneLine(films, { langs, not });
    if (!found) return sendJson(res, 200, { line: null });
    const { id, title, year, poster, backdrop } = found.film;
    return sendJson(res, 200, { line: found.line, lang: found.lang, title: { type: 'movie', id, title, year, poster, backdrop } });
  }
  // tv: what the TV app's Settings may change about the account (not the rest of /api/me: a TV's session lives in a living room)
  if (p === '/api/tv/settings' && req.method === 'POST') {
    const body = await readJson(req, 4 * 1024);
    const patch = Object.fromEntries(['skipIntro', 'skipFiller', 'stillWatching', 'tvAnime'].filter((k) => k in body).map((k) => [k, body[k]]));
    if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to change.');
    const next = accounts.updateMe(user, patch);
    return sendJson(res, 200, { me: meOut(next, req) });
  }
  // tv: Discover's For you and Because you watched rows (src/tv-for-you.js). ?type=movie|tv|anime: that tab's only.
  if (p === '/api/tv/for-you' && req.method === 'GET') {
    if (!tmdbOn()) return sendJson(res, 200, { forYou: [], because: [] });
    const type = ['movie', 'tv', 'anime'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'all';
    const view = await libraryView(user);
    const owned = new Set([...view.items.filter((i) => i.season == null && i.tmdbId).map((i) => `movie:${i.tmdbId}`),
      ...view.shows.filter((s) => s.tmdbId).map((s) => `tv:${s.tmdbId}`)]);
    const rows = await tvForYou(user, { type, owned });
    const gone = social.dislikedKeys(user.id);
    const noAnime = noAnimeOnTv(req, user);
    const keep = (list) => list.filter((t) => !gone.has(`${t.type}:${t.id}`) && !(noAnime && isAnimeCard(t)));
    return sendJson(res, 200, { forYou: keep(rows.forYou), because: rows.because.map((r) => ({ ...r, items: keep(r.items) })) });
  }
  // Add videos already on the server to your library (no copy is made).
  if (p === '/api/library/identify') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can change a film’s identity.');
    if (!['GET', 'POST'].includes(req.method)) throw new HttpError(405, 'Use GET or POST.');
    const body = req.method === 'POST' ? await readJson(req) : null;
    const id = String(body?.id || url.searchParams.get('id') || '');
    const item = (await scanLibrary() || []).find((i) => i.id === id && i.season == null);
    if (!item) throw new HttpError(404, 'That film is no longer in the library.');
    if (!body) {
      const q = String(url.searchParams.get('q') || item.title).trim().slice(0, 150);
      const result = await tmdb('/search/movie', { query: q, include_adult: 'false' });
      return sendJson(res, 200, { results: (result.results || []).map((r) => ({ ...mapTitle(r, 'movie'), releaseDate: r.release_date || null })) });
    }
    const tmdbId = Number(body.tmdbId);
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'Choose a film from the results.');
    const details = await tmdb(`/movie/${tmdbId}`);
    shows.identifyFilm(accounts.mediaKey(item.full), details);
    activity.record(req, 'identify', `${item.title} → ${details.title}${details.release_date ? ` (${details.release_date.slice(0, 4)})` : ''}`);
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/library/add' && req.method === 'POST') {
    const ids = [].concat((await readJson(req)).ids || []).map(String).slice(0, 500);
    const available = new Set((await libraryVisibleItems(await scanLibrary(), user) || []).map((i) => i.id));
    let added = 0;
    for (const id of ids) {
      const full = librarySource(id);
      if (!available.has(id)) throw new HttpError(409, 'That video is not ready to add. Wait for its download to finish, then try again.');
      if ((torrentInventory.items || []).some((t) => deletingDownloads.has(t.hash.toLowerCase()) && isInside(full, t.save_path || MEDIA_DIR))) {
        throw new HttpError(409, 'A download in this folder is being removed. Wait for it to finish, then try again.');
      }
      if (!fs.existsSync(full)) continue;
      if (accounts.addEntry(user.id, accounts.mediaKey(full), 'added')) added++;
    }
    if (added) activity.record(req, 'add', ids.length === 1 ? activityName(librarySource(ids[0])) : `${added} videos`, { quietMs: 60000 });
    return sendJson(res, 200, { added });
  }
  if ((p === '/api/downloads/add' || p === '/api/downloads/smart') && !user.canDownload) {
    throw new HttpError(403, 'The server’s owner hasn’t turned on downloads for you. Ask them, or add things that are already on the server.');
  }
  if (p === '/api/downloads/add' && req.method === 'POST') {
    if (/application\/json/i.test(req.headers['content-type'] || '')) {
      const body = await readJson(req);
      const dn = /[?&]dn=([^&]+)/.exec(String(body.link || ''))?.[1];
      let name = String(body.name || '');
      if (!name && dn) { try { name = decodeURIComponent(dn.replace(/\+/g, ' ')); } catch { name = dn; } }
      let film = null, show = null;
      if (body.movieId != null && body.tvId != null) throw new HttpError(400, 'Choose a film or a show identity.');
      if (body.movieId != null) {
        const id = Number(body.movieId);
        if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Invalid film identity.');
        film = await tmdb(`/movie/${id}`);
      }
      if (body.tvId != null) {
        const id = Number(body.tvId);
        if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Invalid show identity.');
        show = await tmdb(`/tv/${id}`);
      }
      // An upload Lilin already found to be another film with the same name (same-name-film.js).
      if (film && smart.isWrongFilm({ magnet: String(body.link || '') }, film.id)) {
        throw new HttpError(409, 'Lilin already checked this upload: it’s a different film with the same name. Pick another one.');
      }
      const check = name ? await newVersionCheck(user, { link: String(body.link || ''), name, film, show, mediaType: body.mediaType }) : null;
      const added = await addDownload({ link: body.link, user, name, film, show,
        mediaType: ['tv', 'movie'].includes(body.mediaType) ? body.mediaType : null });
      // A season pack: episodes already here in the same resolution are switched off once its file list arrives.
      if (check?.owned?.size && added && !added.existing) trimDuplicatePack(String(body.link || ''), check).catch((e) => console.warn(`[versions] ${e.message}`));
      const story = added?.hash ? stories.begin() : null;
      if (story) stories.added(story, added.hash, name || '', { had: Boolean(added.existing && added.complete) });
      activity.record(req, 'download', name || 'a torrent link', { meta: story ? { job: story } : null });
      // Subtitles chosen in torrent search are fetched when the download completes.
      if (Array.isArray(body.subs) && body.subs.length) {
        subtitles.wantSubtitles(String(body.link || ''), body.subs, String(body.name || ''));
        setTimeout(checkSubtitleWants, 30_000);
      }
    } else {
      const file = await readRaw(req, 10 * 1024 * 1024);
      if (!file.length) throw new HttpError(400, 'The file was empty.');
      await addDownload({ file, user });
      activity.record(req, 'download', 'a .torrent file');
    }
    return sendJson(res, 200, { ok: true });
  }
  // ---- Download: one command for a film, a season or some episodes (see smart-download.js) ----
  if (p === '/api/downloads/smart' && req.method === 'POST') {
    const body = await readJson(req);
    // An owner downloading for someone (ebi/Oliver 12-20): the download is theirs (their library, their Continue
    // watching), as if they had pressed Download, with nobody watching yet. Owners only; Activity says who asked.
    const forId = body.forUser == null ? null : Number(body.forUser);
    const target = forId != null && user.isOwner ? accounts.userById(forId) : null;
    if (forId != null && (!user.isOwner || !target)) throw new HttpError(user.isOwner ? 404 : 403, user.isOwner ? 'That person isn’t on Lilin.' : 'Only an owner can download for someone else.');
    // Not the owner's screen or line: 4K when asked for (prefer), else what a background download takes.
    const { asServer, forUser, hevc, mbps, screen, ...rest } = body;
    const sharper = body.sharper === true && body.type === 'tv';
    // A Download of its own, not the one a phone copy starts: what was only for the phone stays after all.
    if (body.forPhone !== true) travel.keepOnServer((target || user).id, { tmdbId: Number(body.tmdbId), season: body.type === 'tv' ? Number(body.season) : -1,
      episodes: body.type === 'tv' && Array.isArray(body.episodes) ? body.episodes.map(Number) : null });
    const { id, title, type, season: seasonNo, episodes, upgrade, forServer, story } = target
      ? await startSmartFor(target, { ...rest, ...(rest.prefer ? { screen: 'uhd' } : {}) }, { background: true, onAdded: addFollowUp })
      : sharper ? await sharperEpisode(user, body, await viewerOf(req, user, body))
      : await startSmartFor(user, body, { viewer: await viewerOf(req, user, body) });
    const what = type === 'tv'
      ? `${title} season ${seasonNo}${episodes?.length ? `, ${episodes.length === 1 ? `episode ${episodes[0]}` : `${episodes.length} episodes`}` : ''}` : title;
    // The server's download (an owner's Download without playing) is Lilin's line in Activity, not theirs.
    activity.record(forServer ? SYSTEM : req, upgrade || (sharper && !target) ? 'upgrade' : 'download', target ? `${what} for ${target.name}` : what,
      { ...(forServer ? { user: 'Lilin' } : {}), meta: story ? { job: story } : null });
    return sendJson(res, 202, { id });
  }
  if ((m = p.match(/^\/api\/downloads\/smart\/([a-f0-9]{12})$/))) {
    const job = smart.smartJob(m[1], { userId: user.id, owner: user.isOwner });
    if (!job) throw new HttpError(404, 'That download request is no longer tracked.');
    return sendJson(res, 200, job);
  }
  // ---- torrent search ----
  if (p === '/api/torrents/search') {
    const query = url.searchParams.get('q');
    const adult = !filterApplies(user);
    const ctx = await animeContextForSearch(url.searchParams);
    let found = await torrents.searchTorrents(query, url.searchParams.get('type'), { adult });
    // Anime: also under its romanised name ("Sousou no Frieren" for "Frieren: Beyond Journey's End").
    const romaji = ctx && animeQuery(query, ctx);
    if (romaji) {
      const more = await torrents.searchTorrents(romaji, 'all', { adult }).catch(() => null);
      if (more) {
        const seen = new Set(found.results.map((r) => r.magnet || r.ref || r.name));
        found = { ...found, results: [...found.results, ...more.results.filter((r) => !seen.has(r.magnet || r.ref || r.name))].sort((a, b) => b.seeders - a.seeders) };
      }
    }
    return sendJson(res, 200, url.searchParams.get('strict') === '1'
      ? { ...found, results: found.results.filter((r) => matchesRelease(query, r.name, parseName) || (ctx && animeMatches(query, r.name, ctx))) } : { ...found, results: exactFirst(query, found.results, parseName) });
  }
  if (p === '/api/torrents/magnet') {
    return sendJson(res, 200, { magnet: await torrents.magnetFor1337x(url.searchParams.get('ref')) });
  }
  if (p === '/api/downloads') {
    return sendJson(res, 200, { items: await listDownloads(user, user.isOwner && url.searchParams.get('all') === '1'), pausedUntil: downloadPause.until() });
  }
  // Pause all downloads (download-pause.js): owners, for a while.
  if ((p === '/api/downloads/pause-all' || p === '/api/downloads/start-all') && req.method === 'POST') {
    if (!user.isOwner) throw new HttpError(403, 'Only the server’s owner can pause every download.');
    if (p === '/api/downloads/start-all') { await endDownloadPause(`${user.name || 'an owner'} started them again`); activity.record(req, 'startall', ''); return sendJson(res, 200, { pausedUntil: null }); }
    const { choice } = await readJson(req);
    if (!PAUSE_CHOICES.includes(choice)) throw new HttpError(400, 'Pick how long to pause for.');
    if (!QBIT_URL) throw new HttpError(404, 'Downloads aren’t set up on this server.');
    const until = downloadPause.begin(choice);
    console.log(`[pause] every download waits until ${new Date(until).toLocaleString('sv-SE')}`);
    await downloadPauseRound();
    activity.record(req, 'holdall', String(choice), { meta: { until } });
    return sendJson(res, 200, { pausedUntil: until });
  }
  if ((m = p.match(/^\/api\/downloads\/([a-f0-9]{40}|[a-f0-9]{64})\/(pause|resume|retry|delete)$/i)) && req.method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    const copy = svtQueue?.get(m[1]);
    if (copy) {
      if (!user.isOwner && !copy.requesters.some((id) => accounts.sameLibrary(id, user.id))) throw new HttpError(403, 'That’s someone else’s download.');
      if (m[2] === 'delete') await svtQueue.remove(copy.hash);
      else if (m[2] === 'pause') svtQueue.pause(copy.hash);
      else svtQueue.resume(copy.hash);
      activity.record(req, m[2], copy.name);
      return sendJson(res, 200, { ok: true });
    }
    const [t] = await qbit(`/api/v2/torrents/info?hashes=${m[1]}`);
    if (!t) throw new HttpError(404, 'That download no longer exists.');
    if (!user.isOwner && !accounts.sameLibrary(torrentOwner(t), user.id)) throw new HttpError(403, 'That’s someone else’s download.');
    if (['resume', 'retry'].includes(m[2]) && !user.canDownload) throw new HttpError(403, 'Downloads have been turned off for you. Ask the server’s owner before resuming this download.');
    // Everything is paused for a while (download-pause.js): owners can still start one; what someone pauses stays paused.
    if (downloadPause.active()) {
      if (['resume', 'retry'].includes(m[2])) {
        if (!user.isOwner) throw new HttpError(409, 'All downloads are paused for a while. They start again by themselves.');
        downloadPause.allow(t.hash);
      } else downloadPause.forget(t.hash);
    }
    releaseEpisodeOrder(t.hash); // pausing, resuming or removing it yourself overrides the episode order
    if (m[2] === 'delete') {
      await deleteDownload(t, body.files !== false, user);
      stories.gone(t.hash, 'cancelled');
      activity.record(req, 'delete', `${t.name}${body.files === false ? ' (download only, files kept)' : ''}`);
    } else if (m[2] === 'retry') {
      await retryDownload(t);
      activity.record(req, 'resume', `${t.name} (checking files and retrying)`);
    } else {
      await setPaused(t.hash, m[2] === 'pause');
      activity.record(req, m[2], t.name);
    }
    return sendJson(res, 200, { ok: true });
  }
  // "Remove from my library" for a download: others who want it keep it; nobody else, and it's cancelled.
  if ((m = p.match(/^\/api\/downloads\/([a-f0-9]{40}|[a-f0-9]{64})\/leave$/i)) && req.method === 'POST') {
    const [t] = await qbit(`/api/v2/torrents/info?hashes=${m[1]}`);
    if (!t) throw new HttpError(404, 'That download no longer exists.');
    accounts.recordTorrent(t.hash, torrentOwner(t), t.name);
    const wanters = accounts.torrentWanters(t.hash);
    if (!wanters.includes(user.id)) return sendJson(res, 200, { ok: true, kept: true });
    if (wanters.length === 1) {
      releaseEpisodeOrder(t.hash);
      await deleteDownload(t, true, user);
      stories.gone(t.hash, 'cancelled');
      activity.record(req, 'delete', t.name);
      return sendJson(res, 200, { ok: true, kept: false });
    }
    accounts.leaveTorrent(t.hash, user.id);
    for (const f of await torrentFileMetadata(t).catch(() => [])) {
      let key = null;
      try { key = accounts.mediaKey(torrentFilePath(t, f)); } catch { /* unsafe path: never in a library */ }
      if (key) accounts.removeEntry(user.id, key);
    }
    invalidateLibrary();
    activity.record(req, 'remove', t.name);
    return sendJson(res, 200, { ok: true, kept: true });
  }
  // Before Play on a recent film: a proper copy, or only cinema recordings (src/copy-check.js)?
  if ((m = p.match(/^\/api\/title\/movie\/(\d{1,9})\/copies$/))) {
    if (!tmdbOn() || !torrents.torrentsEnabled()) return sendJson(res, 200, { verdict: 'skip' });
    try { return sendJson(res, 200, await copyCheck.check(m[1])); } catch { return sendJson(res, 200, { verdict: 'skip' }); }
  }
  // The TV apps' Play (play first, src/tv-play.js): POST starts what's needed, GET follows it.
  if (p === '/api/tv/play') {
    const q = req.method === 'POST' ? await readJson(req) : Object.fromEntries(url.searchParams);
    const deps = {
      libraryView,
      listDownloads: (u) => listDownloads(u),
      // The TV that pressed Play: 4K, within what its line carries (viewerOf; at home no limit).
      startSmart: async (u, body) => startSmartFor(u, body, { viewer: await viewerOf(req, u) }),
      smartJob: (id, u) => (/^[a-f0-9]{12}$/.test(id) ? smart.smartJob(id, { userId: u.id, owner: u.isOwner }) : null),
      partLink: async (u, id) => { const r = resolvePartId(id); if (!(await partialAccess(u, r))) return null; return partialLink(req, r, { user: u }); },
      addToLibrary: async (u, item) => {
        const available = new Set((await libraryVisibleItems(await scanLibrary(), u) || []).map((i) => i.id));
        const full = librarySource(item.id);
        if (!available.has(item.id) || !full || !fs.existsSync(full)) return false;
        accounts.addEntry(u.id, accounts.mediaKey(full), 'added');
        activity.record(req, 'add', activityName(full), { quietMs: 60000 });
        return true;
      },
    };
    const r = await tvPlay(deps, user, q, { start: req.method === 'POST' });
    if (r.job && req.method === 'POST') activity.record(req, 'download', String(q.title || `TMDB ${q.type} ${q.tmdbId}`).slice(0, 200), { meta: { job: smart.smartJob(r.job)?.story } });
    return sendJson(res, 200, r);
  }
  // ---- casting ----
  // Play now: asks for the download to run for playback; polled until the start of the video has arrived.
  if (p === '/api/part/open' || p === '/api/part/status') {
    const id = resolvePartId(url.searchParams.get('id') || ''); // (a first-time watch may have moved to a spare)
    await partialAccess(user, id);
    if (p === '/api/part/open') {
      const audio = url.searchParams.get('audio');
      const link = await partialLink(req, id, { audio: audio != null && /^\d{1,5}$/.test(audio) ? Number(audio) : null, user,
        sub: String(url.searchParams.get('sub') || '').toLowerCase() || null });
      return sendJson(res, link.ready ? 200 : 202, link);
    }
    let opened;
    try { opened = await partialStreams.open(id); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
    const { entry } = opened;
    const status = partialStreams.status(entry);
    // The finished file in this person's library, once there is one to switch to.
    let libraryId = null;
    if (status.done) {
      const key = accounts.mediaKey(entry.file);
      if (key && accounts.libraryOf(user.id).has(key)) libraryId = (libraryCache.items || []).find((i) => accounts.mediaKey(i.full) === key)?.id || null;
    } else {
      libraryId = await twinOf(user, entry, status).catch(() => null); // too slow, and the same cut is here in another copy
      if (libraryId) status.done = true;
    }
    return sendJson(res, 200, { ...status, libraryId });
  }
  if (p === '/api/play-link') {
    const q = url.searchParams;
    const tizen = /tizen/i.test(req.headers['user-agent'] || '') && q.get('variant') === 'browser-hevc' && q.get('audio') === null && !q.get('quality');
    let quality = await autoQuality(req, q.get('quality'));
    // Safari (and every iPhone/iPad browser) can't open MKV at all. A fresh MKV whose MP4 copy isn't made yet plays
    // through the live 1080p stream instead, and its MP4 copy moves to the front of the queue so the next play is the file.
    if (!tizen && q.get('nomkv') === '1' && q.get('audio') === null && ['lib', 'dl'].includes(q.get('kind')) && !['abr', '1080', '720', '480'].includes(quality)) {
      try {
        const source = await sourceFile(q.get('kind'), q.get('id') || '');
        if (converter.needsConversion(converter.preferConverted(source, { browser: true, hevc: q.get('variant') === 'browser-hevc' }))) {
          if (q.get('kind') === 'lib' && converter.requestMp4Copy(source)) console.log(`[convert] ${path.basename(source)}: opened in a browser that can't play MKV, its MP4 copy moved up`);
          quality = '1080';
        }
      } catch { /* unknown file: the normal link says why */ }
    }
    // Casting from the browser (its AirPlay / Chromecast button): what a TV plays, with any subtitles burned in.
    const castSub = String(q.get('sub') || '').toLowerCase();
    if ((castSub || q.get('cast') === '1') && !tizen && q.get('audio') === null) {
      return sendJson(res, 200, await tvLink(user, q.get('kind') || '', q.get('id') || '', { sub: castSub || null, how: q.get('forced') === '1' ? 'f' : q.get('dub') === '1' ? 'd' : 's', track: q.get('track'),
        trackSource: q.get('trackSource'), quality: ['1080', '720', '480'].includes(quality) ? quality : null, stream: q.get('stream') === '1' }));
    }
    const link = tizen ? await tizenLink(req, q.get('kind') || '', q.get('id') || '', user) : await playLink(q.get('kind') || '', q.get('id') || '', q.get('variant') || 'browser', q.get('audio'), q.get('audioSource'), q.get('audioRetry') === '1', quality, q.get('bridge') === '1', playsParam(q));
    // Named from the library/download file: browsers often stream a cached copy named by a hash.
    if (link.url && q.get('audio') === null) activity.record(req, 'play', activityName(await sourceFile(q.get('kind'), q.get('id'))), { quietMs: 3 * 3600 * 1000 });
    if (link.url && q.get('audio') === null && q.get('kind') === 'lib' && onTv(req)) liftOnTv(req, user, q.get('id') || '').catch((e) => console.warn(`[thin] ${e.message}`));
    // Nobody picked a track: the one to start on when a dub comes first (audio-pref.js). The adaptive stream
    // carries it; a file says which language the player should switch to (the TV apps pick it themselves).
    if (link.url && q.get('audio') === null && ['lib', 'dl'].includes(q.get('kind'))) {
      try {
        const kind = q.get('kind'), id = q.get('id');
        if (link.adaptive) {
          const phoneFile = await streamFile(kind, id, 'phone1080');
          const pref = await audioPreference(user, phoneFile, (await probePhone(phoneFile)).audios || []);
          if (pref) link.url = adaptiveLink(kind, id, pref.index).url;
        } else if (!/\.m3u8(?:$|\?)/.test(link.url)) {
          const source = await sourceFile(kind, id);
          link.preferAudio = trackLanguage(await audioPreference(user, source, await converter.probeAudio(source)));
          // What tells the tracks apart, read from the very file the link plays (a copy can have others than the source).
          const served = await converter.probeAudio(await streamFile(kind, id, link.url.split('/')[4]));
          if (served?.length > 1) link.audioTracks = trackDetails(served);
        }
      } catch { /* unreadable: the file's default track */ }
    }
    // The TV apps say where they mean to start (at=SECONDS).
    if (link.url && q.get('kind') === 'lib' && Number(q.get('at')) > 0) {
      const soft = await softLanding(user, q.get('id') || '', Number(q.get('at'))).catch((e) => { console.warn(`[soft] ${e.message}`); return null; });
      if (soft != null) link.soft = soft;
    }
    return sendJson(res, link.ready === false ? 202 : 200, link);
  }
  // The player's connection test (public/connection.js): up to 8 MB of random bytes (random, so nothing on the way
  // can compress them), timed in the browser. Its result picks the version and stream that will play smoothly.
  if (p === '/api/speedtest' && req.method === 'GET') return sendSpeedtest(req, res, url.searchParams.get('kb'));
  // Bitrates of library files (kbps, picture height), for that choice. Probes are cached per file.
  // With variant and plays (as for a play link): live = the live stream this browser would get instead, or null.
  if (p === '/api/bitrates' && req.method === 'GET') {
    const ids = String(url.searchParams.get('ids') || '').split(',').filter((id) => /^[A-Za-z0-9_-]{1,600}$/.test(id)).slice(0, 8);
    const out = {}, plays = playsParam(url.searchParams);
    await Promise.all(ids.map(async (id) => {
      try {
        const info = await Promise.race([probePhone(librarySource(id)), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 5000))]);
        const live = plays && await liveChoice('lib', id, url.searchParams.get('variant') || 'browser', plays, { peek: true }).catch(() => null);
        out[id] = { kbps: Math.round((info.bitrate || 0) / 1000) || null, height: info.height || null, ...(plays ? { live } : {}) };
      } catch { out[id] = null; }
    }));
    return sendJson(res, 200, { bitrates: out });
  }
  if (p === '/api/network') {
    return sendJson(res, 200, { ...(await describeRequest(req, { full: user.isOwner })), castAllowed: await castAllowed(req), castWhenAwaySetting: CAST_WHEN_AWAY });
  }
  if (p === '/api/cast/devices') {
    if (!(await castAllowed(req))) return sendJson(res, 200, { devices: [], notes: [], away: true });
    const data = url.searchParams.get('refresh') ? await cast.discover() : { devices: cast.knownDevices(), notes: [] };
    // What each TV is playing, and whether it was started from this device.
    const devices = data.devices.map((d) => {
      const s = cast.getSession(d.id);
      return s ? { ...d, session: { ...s, mine: isMine(req, d.id) } } : d;
    });
    return sendJson(res, 200, { ...data, devices });
  }
  if (p === '/api/cast/sessions') {
    // Only this device's own casts, so even a page that doesn't filter (an older cached copy) shows nothing else.
    cast.pruneSessions().catch(() => {}); // not awaited: a switched-off TV takes seconds to time out; the next poll sees it
    return sendJson(res, 200, { sessions: cast.listSessions().filter((s) => isMine(req, s.deviceId)).map((s) => ({ ...s, mine: true })) });
  }
  if (p === '/api/cast/play' && req.method === 'POST') {
    if (!(await castAllowed(req))) {
      throw new HttpError(403, 'You’re away from home, so the TVs there aren’t available. Play it on this device instead.');
    }
    const body = await readJson(req);
    const sub = body.sub && subtitles.validLang(body.sub) ? String(body.sub).toLowerCase() : null;
    const media = await castMedia(String(body.deviceId || ''), body.kind, body.id, sub, user);
    const session = await cast.castTo(String(body.deviceId || ''), media);
    castOwners.set(session.deviceId, clientOf(req));
    console.log(`[cast] ${session.title} on ${session.deviceName}, started by ${clientOf(req).slice(0, 12)}`);
    activity.record(req, 'cast', `${session.title}${session.subtitle ? ` ${session.subtitle}` : ''} → ${session.deviceName}`);
    return sendJson(res, 200, { session: { ...session, mine: true } });
  }
  // A TV that's playing: its remote is for people at home (like starting something on it), or whoever started this one.
  if ((m = p.match(/^\/api\/cast\/([\w-]+)\/(?:status|control|subtitles)$/)) && !isMine(req, m[1]) && !(await castAllowed(req))) {
    throw new HttpError(403, 'You’re away from home, so the TVs there aren’t available. Play it on this device instead.');
  }
  if ((m = p.match(/^\/api\/cast\/([\w-]+)\/subtitles$/)) && req.method === 'POST') {
    // DLNA can't swap subtitles mid-playback: restart with the new track and seek back.
    const body = await readJson(req);
    const session = cast.getSession(m[1]);
    if (!session) throw new HttpError(404, 'Nothing is playing on that TV.');
    const sub = body.lang && subtitles.validLang(body.lang) ? String(body.lang).toLowerCase() : null;
    const media = await castMedia(m[1], session.media.kind, session.media.id, sub, user);
    let position = null;
    try { position = (await cast.status(m[1])).position; } catch { /* start from the beginning */ }
    const next = await cast.castTo(m[1], media);
    cast.resumeAt(m[1], position).catch(() => {});
    return sendJson(res, 200, { session: next, resumeAt: position });
  }
  if ((m = p.match(/^\/api\/cast\/([\w-]+)\/status$/))) return sendJson(res, 200, await cast.status(m[1]));
  if ((m = p.match(/^\/api\/cast\/([\w-]+)\/control$/)) && req.method === 'POST') {
    const body = await readJson(req);
    const before = cast.getSession(m[1]);
    const result = await cast.control(m[1], String(body.action || ''), Number(body.value));
    if (body.action === 'stop' && before) activity.record(req, 'stop', `${before.title} on ${before.deviceName}`);
    return sendJson(res, 200, result);
  }

  // ---- subtitles ----
  if (p === '/api/subs/langs') {
    const kind = url.searchParams.get('kind');
    if (kind) {
      const { file, info } = await subsTarget(user, kind, url.searchParams.get('id'));
      // anime: Japanese audio, so the player turns on English subtitles for people who never chose any.
      // Not for a dual-audio copy of an anime they asked for dubbed.
      const heardDubbed = hasDubAudio(file) && wantsDub(user, info?.title);
      return sendJson(res, 200, {
        ...await subtitles.languagesForFile(file, info),
        anime: Boolean(info?.title && anime.contextForTitle(info.title)) && !heardDubbed,
        forced: kind === 'part' ? null : await forcedFor(kind, url.searchParams.get('id'), file),
      });
    }
    // Not downloaded yet (torrent search): look up by title.
    const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
    if (!q) return sendJson(res, 200, { languages: [], configured: subtitles.subtitlesConfigured() });
    const info = parseName(q);
    if (url.searchParams.get('type') === 'tv') info.tv = true;
    return sendJson(res, 200, await subtitles.languagesForTitle(info));
  }
  if (p === '/api/subs/fetch' && req.method === 'POST') {
    const body = await readJson(req);
    const lang = String(body.lang || '').toLowerCase();
    const { file, info, partial } = await subsTarget(user, body.kind, body.id);
    const plain = await subtitles.ensureSubtitle(file, info, lang, { pending: partial, showNow: true });
    // Hearing the English dub (body.dub from the player): captions written for the dub when the server has them.
    const dubSrt = body.dub && lang === 'en' && !partial ? subtitles.findDubSidecar(file) : null;
    const srt = dubSrt || plain;
    // The file as it is now: the player loads the track again when it has changed since (read again from the
    // finished video, or retimed), instead of keeping the partial read it may have loaded meanwhile.
    const { stamp } = subsync.stateOf(srt);
    // The timing check listens to the video's sound: a download still missing pieces waits until it's watched in full.
    // Read from the video while it downloads: read again (now and then, and once complete).
    // Both wait for a read of the video's own track that's still going on: it makes them unnecessary.
    const check = () => {
      const now = subtitles.findSidecar(file, lang) || plain;
      if (!partial) subsync.ensureSync(now, file);
      subsync.refreshOwnTrack(now, partial ? info.hashFile : file, partial).catch(() => {});
    };
    const reading = subtitles.readingOwn(file, lang);
    if (reading) reading.then(check).catch((e) => console.warn(`[subtitles] ${path.basename(file)}: ${e.message}`));
    else check();
    // quiet: a TV reading along with the subtitles off (Last lines): nobody asked for subtitles.
    if (!body.quiet) activity.record(req, 'subtitles', `${subtitles.LANG_NAMES[lang] || lang} subtitles for ${activityName(file)}`, { quietMs: 24 * 3600 * 1000 });
    // Picked in a player (web, or the TV apps, which don't say): the account's subtitle language from now on, so the
    // next episode starts with them. The web player's automatic pick at the start sends remember: false.
    if (body.remember !== false && user?.id && user.settings?.subLang !== lang) {
      try { accounts.updateMe(user, { subLang: lang }); } catch { /* keep the subtitles anyway */ }
    }
    return sendJson(res, 200, { url: `/api/subs/file/${body.kind}/${encodeURIComponent(body.id)}/${lang}${dubSrt ? '.dub' : ''}.vtt`, stamp, dub: Boolean(dubSrt) });
  }
  // Subtitles turned Off in a player: the account starts the next episode without them. Its own path (not /api/me)
  // so the TV gateway can allow just this, not every account setting.
  if (p === '/api/subs/off' && req.method === 'POST') {
    if (user?.id && user.settings?.subLang) accounts.updateMe(user, { subLang: '' });
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/subs/sync') {
    // Timing of a saved subtitle: GET for its state, POST { action: 'sync' | 'undo' | 'shift', seconds }.
    const body = req.method === 'POST' ? await readJson(req) : null;
    const kind = body ? body.kind : url.searchParams.get('kind');
    const id = body ? body.id : url.searchParams.get('id');
    const lang = String((body ? body.lang : url.searchParams.get('lang')) || '').toLowerCase();
    if (!subtitles.validLang(lang)) throw new HttpError(400, 'Unknown language.');
    const { file: video, info, partial } = await subsTarget(user, kind, String(id || ''));
    const srt = subtitles.findSidecar(video, lang);
    if (!srt) throw new HttpError(404, 'Those subtitles aren’t on the server.');
    // The video's own track is being read and takes this file's place in a moment: the player keeps asking until then.
    if (subtitles.readingOwn(video, lang)) {
      if (body) throw new HttpError(409, 'The timing is being checked right now. Try again in a moment.');
      return sendJson(res, 200, { ...subsync.stateOf(srt), state: 'syncing', canSync: false, canUndo: false });
    }
    if (!body) await subsync.refreshOwnTrack(srt, partial ? info.hashFile : video, partial).catch(() => {});
    if (!body) {
      const st = subsync.stateOf(srt);
      // The complete stand-in that fills a growing track arriving changes what's served: the player reloads on a new stamp.
      if (st.growing && st.stamp && subtitles.hasStandIn(srt)) st.stamp += ':full';
      return sendJson(res, 200, partial ? { ...st, canSync: false } : st);
    }
    if (partial && body.action === 'sync') throw new HttpError(409, 'The timing check works once the download has finished.');
    if (body.action === 'undo') return sendJson(res, 200, subsync.undoSync(srt));
    if (body.action === 'sync') return sendJson(res, 200, subsync.queueSync(srt, video));
    if (body.action === 'shift') {
      const seconds = Number(body.seconds);
      if (!Number.isFinite(seconds) || seconds === 0 || Math.abs(seconds) > 60) throw new HttpError(400, 'Adjustment must be between -60 and 60 seconds.');
      return sendJson(res, 200, subsync.nudge(srt, seconds));
    }
    throw new HttpError(400, 'Unknown action.');
  }
  if ((m = p.match(/^\/api\/subs\/file\/(lib|dl|part)\/([A-Za-z0-9_-]+)\/([a-z]{2,3}(?:-[a-z]{2})?)(\.forced|\.dub)?\.(vtt|srt)$/))) {
    const { file } = await subsTarget(user, m[1], m[2]);
    const text = await subtitles.readSubtitle(file, m[3], { forced: m[4] === '.forced', dub: m[4] === '.dub' });
    const vtt = m[5] === 'vtt';
    // Only TVs ask for .srt (browsers get .vtt): shows whether a TV really picked the subtitles up.
    if (!vtt && req.method === 'GET') console.log(`[cast] TV fetched ${m[3]} subtitles for ${path.basename(file)} (${String(req.headers['user-agent'] || 'no user agent').slice(0, 60)})`);
    // ?save=<name>: a download (Download to phone's .srt for players that can't read the copy's own track, ebi 2026-12-14).
    const save = new URL(req.url, 'http://lilin').searchParams.get('save');
    res.writeHead(200, {
      'Content-Type': vtt ? 'text/vtt; charset=utf-8' : 'text/srt; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
      ...(save ? { 'Content-Disposition': attachment(path.basename(save).slice(0, 200)) } : {}),
    });
    return res.end(req.method === 'HEAD' ? undefined : vtt ? subtitles.srtToVtt(text) : text);
  }

  // Chapters belong to the original release, even when its browser copy lost chapter tags.
  // Without a credits chapter, the closing-credits music is found by comparing the ending with
  // other episodes of the season (see credits.js). The next episode gets its own lookup ready meanwhile.
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/credits$/))) {
    const listed = await sourceFile(m[1], m[2]);
    const file = converter.originalFor(listed) || listed;
    const peers = m[1] === 'lib' ? await creditPeers(file) : { siblings: [] };
    // The picture check (credits.js checkRoll) holds the answer at most CREDITS_WAIT; it finishes for the next play.
    const found = await creditsFor(file, peers.siblings, { wait: CREDITS_WAIT });
    // AniSkip also says where an anime's ending stops (creditsEnd, for the player's seek bar): asked briefly when Lilin found the start itself.
    const ani = await aniskipTimes(file, found == null ? {} : { wait: 1500 });
    const creditsAt = found ?? ani?.credits ?? null;
    if (peers.next) creditPeers(peers.next).then((n) => creditsFor(peers.next, n.siblings)).catch(() => {});
    // No credits start found: where the dialogue ends, for a Next episode button without the countdown.
    const sidecar = creditsAt == null ? englishSidecar(file) : null;
    // Hard-of-hearing subtitles beside it say where the credits music starts ("[closing theme music]"): asked first.
    const sdh = sidecar && `${file.slice(0, file.length - path.extname(file).length)}.en.sdh.srt`;
    const guess = sidecar ? (sdh !== sidecar && fs.existsSync(sdh) ? await creditsGuessFor(file, sdh) : null) ?? await creditsGuessFor(file, sidecar) : null;
    // The guess counts as the credits start (card, 10 s countdown); creditsGuess says it was guessed.
    const creditsEnd = creditsAt != null && ani?.creditsEnd > creditsAt + 20 ? ani.creditsEnd : null;
    return sendJson(res, 200, { creditsAt: creditsAt ?? guess, creditsGuess: guess, creditsEnd });
  }
  // The opening titles to offer Skip intro for: an opening chapter, or the theme song this episode
  // shares with its season neighbours (credits.js). The next episode's is found meanwhile.
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/intro$/))) {
    const listed = await sourceFile(m[1], m[2]);
    const file = converter.originalFor(listed) || listed;
    const peers = m[1] === 'lib' ? await creditPeers(file) : { siblings: [] };
    const intro = (peers.film ? await filmIntroFor(file, subtitles.findSidecar(file, 'en') || subtitles.findSidecar(listed, 'en')) : await introFor(file, peers.siblings, { season: peers.season })) || (await aniskipTimes(file))?.intro || null;
    if (peers.next) creditPeers(peers.next).then((n) => introFor(peers.next, n.siblings, { season: n.season })).catch(() => {});
    return sendJson(res, 200, { intro });
  }
  // Skip recap: a "Previously on…" recap chapter, or the opening minutes matching scenes of the episode or two
  // before (credits.js). The first look decodes the whole earlier episode, so the answer waits at most
  // RECAP_WAIT and the search carries on for the next play; the next episode's is found meanwhile.
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/recap$/))) {
    const listed = await sourceFile(m[1], m[2]);
    const file = converter.originalFor(listed) || listed;
    if (m[1] !== 'lib') return sendJson(res, 200, { recap: null });
    const peers = await creditPeers(file);
    const task = recapOf(file, peers.siblings).catch(() => null);
    task.then(() => { if (peers.next) creditPeers(peers.next).then((n) => recapOf(peers.next, n.siblings)).catch(() => {}); });
    const recap = await Promise.race([task, new Promise((resolve) => { setTimeout(resolve, RECAP_WAIT, null).unref?.(); })]);
    return sendJson(res, 200, { recap: recap || (await aniskipTimes(file))?.recap || null });
  }
  // theme: a show page's theme music (theme-music.js), from the opening its episodes share. 204 = none (yet).
  if ((m = p.match(/^\/api\/media\/lib\/([A-Za-z0-9_-]+)\/theme$/))) {
    const listed = await sourceFile('lib', m[1]);
    const show = await themeEpisodes(converter.originalFor(listed) || listed);
    const theme = show && await themeMusic.themeFor(show.key, show.episodes);
    if (!theme) { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'audio/mp4', 'Cache-Control': 'private, max-age=86400' });
    return res.end(req.method === 'HEAD' ? undefined : await fs.promises.readFile(theme));
  }

  // Continue watching: a sharp frame where you stopped (?t=seconds), from the copy the browser plays.
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/still$/))) {
    const t = Number(url.searchParams.get('t'));
    if (!Number.isFinite(t) || t < 0 || t > 1e6) throw new HttpError(400, 'Invalid time.');
    const jpg = await previews.still(await streamFile(m[1], m[2], 'browser'), t);
    if (!jpg) throw new HttpError(404, 'No frame there.');
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=2592000, immutable' });
    return res.end(req.method === 'HEAD' ? undefined : await fs.promises.readFile(jpg));
  }

  // Timeline previews of the copy the browser plays (its timeline is the one the seek bar shows).
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/preview(?:\/(\d{1,4})\.jpg)?$/))) {
    return sendPreview(res, await streamFile(m[1], m[2], 'browser'), m[3], { peek: url.searchParams.get('peek') === '1' });
  }

  if (p === '/api/stream-info') {
    const src = String(url.searchParams.get('src') || '');
    if (src.length > 1000) throw new HttpError(400, 'Invalid stream.');
    return sendJson(res, 200, await streamInfo(req, src));
  }

  // ---- browser audio compatibility ----
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/audio$/))) {
    const source = await sourceFile(m[1], m[2]);
    // Extra codecs the client reports it can decode (e.g. Edge with Dolby, Chrome with HEVC).
    const plays = new Set((url.searchParams.get('plays') || '').split(',').filter(Boolean));
    // "phone": the player streams the phone version, which is made from the HEVC-capable pick and always
    // plays (H.264 + AAC, timed by ffmpeg), so nothing needs converting; track indexes refer to that file.
    const phone = plays.has('phone');
    const served = converter.preferConverted(source, { browser: true, hevc: phone || plays.has('hevc') });
    let tracks = null;
    let vid = null;
    try { [tracks, vid] = await Promise.all([converter.probeAudio(served), converter.probeVideo(served)]); } catch { /* unreadable: say nothing */ }
    if (!tracks) return sendJson(res, 200, { known: false });
    // They asked for this anime dubbed: the player starts on the English track. Otherwise their Audio language,
    // else the language it was made in when a dub comes first (audio-pref.js).
    const dubbed = (hasDubAudio(source) || tracks.some((t) => /^(en|eng|english)$/i.test(t.language || ''))) && wantsDub(user, infoFor(source)?.title);
    const preferAudio = dubbed ? 'en' : trackLanguage(await audioPreference(user, source, tracks).catch(() => null));
    if (phone) {
      return sendJson(res, 200, {
        preferAudio, known: true, codec: 'aac', tracks, browserSafe: true, aligned: true, phone: true,
        audioSource: converter.audioSourceKey(served), defaultAudio: tracks[0]?.index ?? null,
        videoSafe: true, videoCodec: 'H.264', fixable: false, job: null, percent: null, error: null,
        sync: { shift: 0, applied: 0 },
      });
    }
    const videoSafe = converter.videoBrowserSafe(vid, { hevc: plays.has('hevc'), plays });
    const main = tracks[0]?.codec || null;
    const browserSafe = !main || converter.BROWSER_AUDIO.has(main) || plays.has(main);
    const aligned = converter.isAligned(tracks);
    // LIVE_BROWSER_STREAMS: nothing is converted for this browser; `live` tells the player to move to the live stream
    // (a play link asked with ?plays= gives it), e.g. after a version switch that landed on a file it can't play.
    const live = converter.liveBrowserStreams() && Boolean(converter.liveNeed(vid, tracks, { hevc: plays.has('hevc'), plays }));
    // Unplayable video or audio, or out-of-sync audio: move this file to the front of the conversion queue.
    // HEVC in a browser without HEVC (Firefox) needs an H.264 copy; everything else goes through the usual browser copy.
    const fix = (browserSafe && aligned && videoSafe) || live ? {}
      : !videoSafe && vid?.codec === 'hevc' && !plays.has('hevc') ? converter.requestBrowserVideo(source)
        : converter.requestBrowserAudio(source);
    // Get the next episodes ready for this browser now: picture and sound (see prepareNextEpisodes).
    if (m[1] === 'lib') prepareNextEpisodes(source, plays).catch(() => {});
    const sync = converter.syncState(source);
    return sendJson(res, 200, {
      preferAudio, known: true, codec: main, tracks, browserSafe, aligned,
      audioSource: converter.audioSourceKey(served), defaultAudio: tracks[0]?.index ?? null,
      videoSafe, videoCodec: vid ? (vid.codec === 'hevc' ? (/^(hvc1|hev1)$/.test(vid.tag || '') ? `HEVC (${vid.tag})` : 'HEVC (H.265)') : `${converter.VIDEO_NAMES[vid.codec] || vid.codec}${vid.tenBit ? ' 10-bit' : ''}`) : null,
      fixable: Boolean(fix.fixable), job: fix.state || sync.state || null, live,
      percent: fix.percent ?? (sync.state === 'converting' ? converter.converterStatus().current?.percent ?? 0 : null),
      error: fix.error || null,
      sync: { shift: sync.shift, applied: sync.applied },
    });
  }
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/sync$/)) && req.method === 'POST') {
    const shift = Number((await readJson(req)).shift);
    if (!Number.isFinite(shift) || Math.abs(shift) > 10) throw new HttpError(400, 'Correction must be between -10 and 10 seconds.');
    const result = converter.setSync(await sourceFile(m[1], m[2]), shift);
    if (!result.fixable) throw new HttpError(409, result.error || 'This file can’t be corrected.');
    return sendJson(res, 200, result);
  }

  // ---- library deletion ----
  // Deleting takes a video out of your library. The file itself is only deleted when nobody else has
  // it in theirs (the owner can also delete it for everyone).
  if (p === '/api/library/delete-info') {
    const id = String(url.searchParams.get('id') || '');
    const key = accounts.mediaKey(librarySource(id));
    const others = accounts.holders(key).filter((u) => !accounts.sameLibrary(u, user.id)).length;
    const sharedWith = accounts.libraryMates(user.id).length - 1;
    return sendJson(res, 200, { ...(await deleteInfo(id)), others, sharedWith, canDeleteForEveryone: user.isOwner && others > 0 });
  }
  if (p === '/api/library/delete' && req.method === 'POST') {
    const body = await readJson(req);
    const id = String(body.id || '');
    const key = accounts.mediaKey(librarySource(id));
    const everyone = Boolean(body.everyone) && user.isOwner;
    if (!everyone && !accounts.hasEntry(user.id, key) && !user.isOwner) throw new HttpError(403, 'That isn’t in your library.');
    let what = id;
    try { what = titleOf((await deletePlan(id)).original); } catch { /* named by id */ }
    const heldByOthers = (k) => accounts.heldOutside(k, user.id);
    if (!everyone && heldByOthers(key)) {
      accounts.removeEntry(user.id, key);
      activity.record(req, 'remove', what);
      return sendJson(res, 200, { ok: true, kept: true });
    }
    let scope = body.scope === 'torrent' ? 'torrent' : 'file';
    // A whole season pack only goes if none of its other episodes are in someone else's library.
    if (scope === 'torrent' && !everyone) {
      const { torrent } = await deletePlan(id);
      if (torrent?.videos.some((v) => heldByOthers(accounts.mediaKey(v.full)))) scope = 'file';
    }
    for (const file of await deleteMedia(id, scope, { user, everyone })) {
      const k = accounts.mediaKey(file);
      if (k) { accounts.removeAll(k); accounts.markGone(k); }
    }
    activity.record(req, 'delete', `${what}${scope === 'torrent' ? ' (whole download)' : ''}${everyone ? ' for everyone' : ''}`);
    return sendJson(res, 200, { ok: true });
  }
  // A whole season or show in one go (see deleteMany).
  if (p === '/api/library/delete-many-info' && req.method === 'POST') {
    return sendJson(res, 200, await deleteManyInfo(deleteIds(await readJson(req)), user));
  }
  if (p === '/api/library/delete-many' && req.method === 'POST') {
    const body = await readJson(req);
    const everyone = Boolean(body.everyone) && user.isOwner;
    const result = await deleteMany(deleteIds(body), user, everyone);
    if (result.deleted || result.removed) {
      activity.record(req, result.deleted ? 'delete' : 'remove', `${result.what} (${result.deleted + result.removed} videos)${everyone ? ' for everyone' : ''}`);
    }
    if (!result.deleted && !result.removed && result.failed) throw new HttpError(409, result.error);
    return sendJson(res, 200, { ok: true, deleted: result.deleted, removed: result.removed, failed: result.failed, error: result.error });
  }

  // ---- Download to phone (travel.js) ----
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/travel$/))) {
    const served = converter.preferConverted(await sourceFile(m[1], m[2]));
    const subLangs = [...new Set(((await travelSource(m[1], m[2]).catch(() => null))?.subs || []).map((x) => x.lang))];
    const subsOutside = subLangs.length > 0 && !(await hasTextSubs(served));
    // Dub or sub: asked for in the sheet (?audio=), else what they picked for this anime before.
    const asked = url.searchParams.get('audio');
    const opts = await travel.options(m[1], m[2], { subsOutside, dub: asked === 'dub' || (asked !== 'sub' && wantsDub(user, infoFor(served)?.title)) });
    let size = null;
    try { size = (await fs.promises.stat(served)).size; } catch { /* gone */ }
    return sendJson(res, 200, {
      duration: opts.duration,
      qualities: opts.qualities.map(({ key, ...q }) => {
        const row = travel.row(user.id, m[1], m[2], q.quality);
        const mine = Boolean(row) && Boolean(row.dub) === opts.dub;
        return { ...q, mine, url: mine && q.state === 'ready' ? travelUrl(row) : null };
      }),
      audio: { available: opts.dubAvailable, choice: opts.dub ? 'dub' : 'sub' },
      // The file itself has no subtitles inside when they're saved beside it (anime MP4 copies): the sheet says so.
      original: { size, name: path.basename(served), subsOutside, url: `/api/media/${m[1]}/${m[2]}/original/${encodeURIComponent(path.basename(served))}`,
        saveUrl: saveLink(user.id, `${m[1]}-${m[2]}`, path.basename(served)) },
      // The subtitles as .srt files, for a player that can't show the copy's own track (Windows Media Player).
      subs: subLangs.map((lang) => ({ lang, url: `/api/subs/file/${m[1]}/${m[2]}/${lang}.srt?save=${encodeURIComponent(`${path.basename(served, path.extname(served))}.${lang}.srt`)}` })),
    });
  }
  // The file as it is (the MP4 copy when there is one), for keeping at full quality.
  if ((m = p.match(/^\/api\/media\/(lib|dl)\/([A-Za-z0-9_-]+)\/original(?:\/[^/]*)?$/))) {
    const served = converter.preferConverted(await sourceFile(m[1], m[2]));
    if (fileExists(served)) logSaving(req, res, activityName(served), served, { mode: 'file', size: 'Full quality' });
    return sendVideo(req, res, served, { headers: { 'Content-Disposition': attachment(path.basename(served)) }, label: `Download · ${path.basename(served)}` });
  }
  if (p === '/api/travel') {
    if (req.method === 'POST') {
      const body = await readJson(req);
      const quality = String(body.quality || '');
      if (!validQuality(quality)) throw new HttpError(400, 'Choose a size.');
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 200).map((it) => ({
        kind: String(it?.kind || ''), id: String(it?.id || ''), title: String(it?.title || '').slice(0, 160) }));
      if (!items.length) throw new HttpError(400, 'Nothing to copy.');
      for (const it of items) if (!['lib', 'dl'].includes(it.kind) || !/^[A-Za-z0-9_-]{1,1000}$/.test(it.id)) throw new HttpError(400, 'Invalid video.');
      // Dub or sub picked in the sheet (and remembered for the anime, like the player's Audio menu), else what they
      // picked before: a dub copy starts on English (travel.js pickAudio), a sub copy has the subtitles drawn in.
      const audio = ['dub', 'sub'].includes(body.audio) ? body.audio : null;
      for (const it of items) {
        const title = infoFor(await sourceFile(it.kind, it.id).catch(() => ''))?.title;
        it.dub = audio ? audio === 'dub' : wantsDub(user, title);
        const ctx = audio && title ? anime.contextForTitle(title) : null;
        if (ctx && wantsDub(user, title) !== it.dub) rememberDub(user, ctx.type, ctx.id, it.dub);
      }
      try { await travel.request(user.id, items, quality); } catch (e) { throw e instanceof HttpError ? e : new HttpError(e.status || 500, e.message); }
      activity.record(req, 'travel', `${items.length === 1 ? items[0].title || 'a video' : `${items.length} videos`} for a phone (${TRAVEL_QUALITIES[quality].label})`, { quietMs: 60000 });
    }
    return sendJson(res, 200, { items: await travelItems(user.id) });
  }
  // The poster and wide picture of a video saved on a phone, kept with it for the offline page (keep.js).
  if (p === '/api/travel/art') return sendJson(res, 200, { art: shows.artForTitle(String(url.searchParams.get('title') || '').slice(0, 200)) });
  // A phone copy of an episode that's still downloading: made as soon as it lands.
  if (p === '/api/travel/wait' && req.method === 'POST') {
    const body = await readJson(req);
    const quality = String(body.quality || '');
    const film = body.film === true, tmdbId = Number(body.tmdbId) || null;
    // A film waits as show "film:<TMDB id>", season and episode -1 (David 2026-12-16).
    const seasonNo = film ? -1 : Number(body.season), episode = film ? -1 : Number(body.episode);
    const show = film ? (Number.isSafeInteger(tmdbId) && tmdbId > 0 ? `film:${tmdbId}` : '') : shows.showKey(String(body.show || ''));
    if (film && !show) throw new HttpError(400, 'Which film or show?');
    if (!show || !Number.isInteger(seasonNo) || seasonNo < (film ? -1 : 0) || !Number.isInteger(episode) || episode < (film ? -1 : 0)) throw new HttpError(400, 'Invalid episode.');
    const title = String(body.title || '').slice(0, 160);
    // Asked for something that isn't here, for the phone and nothing else (body.phoneOnly): it won't stay on the server.
    const phoneOnly = DELETE_AFTER_PHONE && body.phoneOnly === true && Boolean(tmdbId)
      && (travel.phoneOnlyWait({ tmdbId, season: seasonNo, episode }) || !await hereOrComing({ film, tmdb_id: tmdbId, show, season: seasonNo, episode, title }));
    try { travel.wait(user.id, { tmdbId, show, season: seasonNo, episode, title, phoneOnly }, quality); }
    catch (e) { throw new HttpError(e.status || 500, e.message); }
    activity.record(req, 'travel', `${body.title || (film ? 'a film' : 'an episode')} for a phone when it’s downloaded (${TRAVEL_QUALITIES[quality].label})`, { quietMs: 60000 });
    kickTravelWaits(2000); // already there: no need to wait for the next check
    return sendJson(res, 200, { items: await travelItems(user.id), waitId: TravelStore.waitId({ show, season: seasonNo, episode }) });
  }
  // Make a copy again: it failed, or was cleared away to make room (same size, same Dub/Sub).
  if (p === '/api/travel/again' && req.method === 'POST') {
    const body = await readJson(req);
    try { await travel.again(user.id, String(body.kind || ''), String(body.id || ''), String(body.quality || '')); }
    catch (e) { throw e instanceof HttpError ? e : new HttpError(e.status || 500, e.message); }
    return sendJson(res, 200, { items: await travelItems(user.id) });
  }
  // Asked for on a computer, downloaded on the phone: a QR code of the copy's signed link (no sign-in needed there).
  if ((m = p.match(/^\/api\/travel\/qr\/([a-f0-9]{24})$/))) {
    const row = travel.rowByKey(user.id, m[1]);
    if (!row || !travel.ready(m[1])) throw new HttpError(404, 'That phone copy isn’t ready, or has been cleared away. Ask for it again.');
    // Without the file name at the end: shorter, so the code stays easy to scan (the download is still named).
    const link = clips.baseUrl(req) + saveLink(user.id, `t-${m[1]}`, '').replace(/\/$/, '');
    return sendJson(res, 200, { link, svg: qrSvg(link, { ecc: 'M', label: 'QR code to download on your phone' }), hours: PLAY_LINK_HOURS });
  }
  if (p === '/api/travel/remove' && req.method === 'POST') {
    const body = await readJson(req);
    travel.remove(user.id, String(body.kind || ''), String(body.id || ''), String(body.quality || ''));
    return sendJson(res, 200, { items: await travelItems(user.id) });
  }
  if ((m = p.match(/^\/api\/travel\/file\/([a-f0-9]{24})(?:\/[^/]*)?$/))) {
    const row = travel.rowByKey(user.id, m[1]);
    if (!row || !travel.ready(m[1])) throw new HttpError(404, 'That phone copy isn’t ready, or has been cleared away. Ask for it again.');
    // Counted once per download, not per range request.
    if (req.method === 'GET' && !/^bytes=(?!0-)/.test(String(req.headers.range || ''))) {
      travel.markDownloaded(user.id, m[1]);
    }
    const inLilin = req.headers['x-lilin-keep'] !== undefined || TRAVEL_QUALITIES[row.quality]?.keepOnly; // Activity: saved in Lilin, or as a file
    logSaving(req, res, row.title, travel.filePath(m[1]), { mode: inLilin ? 'lilin' : 'file', size: TRAVEL_QUALITIES[row.quality]?.label || row.quality, saved: () => travel.markSaved(user.id, row.copy_key) });
    const name = travelName(row.title, row.quality);
    return sendVideo(req, res, travel.filePath(m[1]), { headers: { 'Content-Type': 'video/mp4', 'Content-Disposition': attachment(name) }, label: `Phone copy · ${row.title}` });
  }

  // A /sub-<lang>/ segment means the TV was sent subtitles; advertise them via CaptionInfo.sec.
  const caption = (kind, id, lang) => (lang && !req.auth.remote ? { captionUrl: `http://${LAN_IP}:${PORT}/api/subs/file/${kind}/${id}/${lang}.srt` } : {});
  if ((m = p.match(/^\/api\/stream\/lib\/([A-Za-z0-9_-]+)(?:\/sub-([a-z-]+))?(?:\/[^/]*)?$/))) {
    const file = url.searchParams.has('browser') ? converter.preferConverted(librarySource(m[1]), { browser: true, hevc: url.searchParams.has('hevc') }) : castFile('lib', m[1]) || libraryPath(m[1]);
    return sendVideo(req, res, file, caption('lib', m[1], m[2]));
  }
  if ((m = p.match(/^\/api\/stream\/dl\/([A-Fa-f0-9]+)(?:\/sub-([a-z-]+))?(?:\/[^/]*)?$/))) {
    const file = url.searchParams.has('browser') ? converter.preferConverted(await downloadSource(m[1]), { browser: true, hevc: url.searchParams.has('hevc') }) : castFile('dl', m[1]) || await downloadPath(m[1]);
    return sendVideo(req, res, file, caption('dl', m[1], m[2]));
  }
  throw new HttpError(404, 'Unknown API route.');
}

// ---------- static files ----------
const staticFiles = createStaticFiles();
// With the preview switched on (preview.js), PREVIEW_DIR is tried first and public/ fills the gaps.
// staticFiles (static-files.js) adds the ETag (a 304 when nothing changed) and brotli/gzip for text. `no-cache` means
// the browser always asks, so a deploy shows up on the next load; the ETag makes asking cheap.
// The live index.html points at versioned asset URLs (asset-versions.js), so a deploy can't leave a browser with
// new scripts and old stylesheets; a ?v that matches the file is cached for good. Preview browsers get plain URLs.
const indexHtml = createAssetVersions(PUBLIC_DIR);
// The small (brotli) copies are made ahead of the first visitor: at start, and again when a file in public/ changed.
let warmedFor = null;
function warmStatic(index = indexHtml()) {
  if (index === warmedFor) return;
  warmedFor = index;
  setTimeout(() => {
    try { staticFiles.warm(fs.readdirSync(PUBLIC_DIR).filter((n) => /\.(css|js)$/.test(n)).map((n) => [path.join(PUBLIC_DIR, n), MIME[path.extname(n)]])); } catch { /* made on demand */ }
  }, 300).unref();
}
setTimeout(() => warmStatic(), 1200).unref();
async function serveStatic(req, res, pathname, query = null) {
  // The player for saved videos asks for the app's files under /kept/, where sw.js answers with its stored set. A browser
  // without sw.js yet gets them here.
  if (/^\/kept\/[\w-]+\.(?:js|css)$/.test(pathname)) pathname = pathname.slice('/kept'.length);
  const preview_ = preview.inPreview(req, PREVIEW_DIR);
  const v = query?.get('v');
  for (const root of preview.staticRoots(req, PUBLIC_DIR, PREVIEW_DIR, pathname)) {
    const full = preview.staticFile(root, pathname);
    if (!full) throw new HttpError(400, 'Bad path.');
    const body = !preview_ && root === PUBLIC_DIR && full === path.join(PUBLIC_DIR, 'index.html') ? indexHtml() : null;
    if (body) warmStatic(body);
    // A typeface never changes under its name (a new one gets a new name): no asking about it on every visit.
    const font = !preview_ && full.endsWith('.woff2');
    if (await staticFiles.send(req, res, full, MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', {
      'Cache-Control': font ? 'public, max-age=2592000' : 'no-cache',
      'CDN-Cache-Control': 'no-store', // keeps Cloudflare from serving an old copy after an update
      ...(PREVIEW_DIR && { Vary: 'Cookie' }),
    }, { body, immutableIf: !preview_ && v?.length === VERSION_LENGTH ? v : null })) return;
  }
  throw new HttpError(404, 'Not found.');
}

// Index (no sheet): frame times and sheet layout, made in the background on first ask (previews.js).
// Sheet URLs carry the storyboard key, so a sheet can be cached for good.
async function sendPreview(res, file, sheet, opts = {}) {
  if (sheet == null) return sendJson(res, 200, await previews.index(file, opts));
  const jpg = await previews.sheet(file, Number(sheet));
  if (!jpg) throw new HttpError(404, 'That preview isn’t ready yet.');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=2592000, immutable' });
  res.end(await fs.promises.readFile(jpg));
}

// Messages meant to be read, on their way out in the viewer's language.
const SPOKEN_FIELDS = ['error', 'message', 'note', 'hint', 'reason', 'warning', 'step'];
function spoken(body) {
  if (currentLanguage() === 'en' || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  const out = { ...body };
  for (const f of SPOKEN_FIELDS) if (typeof out[f] === 'string') out[f] = translate(out[f]);
  if (out.job && typeof out.job === 'object') out.job = spoken(out.job);
  return out;
}
function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(spoken(body)));
}

// ---------- sign-in (auth.js) ----------
// Reachable without an identity: the sign-in page and API, health, public share links (/c),
// signed video links (/play), the token-protected House/Screen Time agents, subtitles for TVs at
// home, and the app's static files (code and styles only; the page itself needs an identity).
// While closed (owners-only gate): what a request without a session may still reach because it proves itself another
// way, the same rules publicPath applies when Lilin is open. Never pages, media lists or anyone's data.
function closedMachinePath(req, p) {
  if (p.startsWith('/api/subs/file/')) return !req.auth.remote;
  if (isAndroidPath(p)) return !req.auth.remote || Boolean(req.tvGateway);
  if (/^\/api\/(house\/(report|summary|load|boot)|screentime|agent\/notify)$/.test(p)) return true; // token routes
  return /^\/api\/scout\/ideas(?:\/[a-f0-9]{8})?$/.test(p);
}

function publicPath(req, url) {
  const p = url.pathname;
  if (p.startsWith('/api/auth/') || p === '/c' || p.startsWith('/c/') || p.startsWith('/play/')) return true;
  if (/^\/api\/(house\/(report|summary|load|boot)|screentime|agent\/notify)$/.test(p)) return true;
  if (/^\/api\/scout\/ideas(?:\/[a-f0-9]{8})?$/.test(p)) return true; // scout: the runner's token routes
  if (/^\/api\/tv\/pair\/(start|poll)$/.test(p)) return true; // home network only (checked in the route)
  if (p === '/api/tv/version') return true; // a running TV app asks whether there's a newer one (tv-version.js)
  if (p === '/api/tv/profiles/inbox') return true; // the TV's device key (checked in the route)
  if (isAndroidPath(p)) return !req.auth.remote || Boolean(req.tvGateway); // the Android TV app's steps and file (android-tv.js)
  if (p.startsWith('/api/subs/file/') && !req.auth.remote) return true;
  if (p.startsWith('/api/')) return false;
  const ext = path.extname(p).toLowerCase();
  return Boolean(ext) && ext !== '.html';
}

// Scan to sign in (signin-link.js), for the sign-in page on a computer. Public: whoever shows the code is signed
// out by definition. The code only becomes a session once a signed-in person approves it on their phone, and
// the session is handed to the page holding the secret poll id, once.
function handleQrSignIn(req, res, url) {
  const p = url.pathname;
  if (p === '/c/qr/start' && req.method === 'POST') {
    if (!auth.hasLogins()) throw new HttpError(404, 'Not found.');
    if (!webPairLimit(addressBucket(clientAddress(req)))) throw Object.assign(new HttpError(429, 'Too many sign-in codes. Wait a few minutes and try again.'), { retryAfter: 600 });
    sendJson(res, 200, startWebSignIn(webPairing, req, clips.baseUrl(req)));
    return true;
  }
  if (p === '/c/qr/poll' && req.method === 'GET') {
    // The answer signs this browser in, so only the sign-in page's own script may ask: a link or picture on another
    // site pointing here would sign a visitor in to the account of whoever made it.
    if (!['same-origin', undefined].includes(req.headers['sec-fetch-site'])) throw new HttpError(403, 'This request came from another website, so Lilin refused it.');
    const r = webPairing.poll(url.searchParams.get('id'));
    if (r.state !== 'approved') { sendJson(res, 200, { state: r.state }); return true; }
    const { setCookie, email } = auth.startSession(req, r.grant.email);
    activity.record(req, 'signin', 'Signed in to Lilin by scanning a code', { user: email });
    console.log(`[signin] ${email} signed in a computer by QR from ${clientAddress(req)}`);
    res.setHeader('Set-Cookie', setCookie);
    sendJson(res, 200, { state: 'approved', name: r.grant.name });
    return true;
  }
  return false;
}

function refuseSignedOut(req, res, url) {
  if (url.pathname.startsWith('/api/') || req.method !== 'GET') return sendJson(res, 401, { error: 'Sign in to use Lilin.', signin: true });
  res.writeHead(303, { Location: `/signin?next=${encodeURIComponent(url.pathname + url.search)}`, 'Cache-Control': 'no-store' });
  res.end();
}

function sendSignIn(req, res, url) {
  const asked = url.searchParams.get('lang');
  if (['en', 'sv'].includes(asked)) res.setHeader('Set-Cookie', `lilin_lang=${asked}; Path=/; Max-Age=31536000; SameSite=Lax`);
  return inLanguage(['en', 'sv'].includes(asked) ? asked : currentLanguage(), () => drawSignIn(req, res, url));
}
function drawSignIn(req, res, url) {
  const next = safeNext(url.searchParams.get('next'));
  // The shared home account may still ask for the page (Account → Sign in as yourself): ?own=1.
  const switching = req.auth.via === 'home' && url.searchParams.has('own');
  if (req.auth.via && !switching) { res.writeHead(303, { Location: next, 'Cache-Control': 'no-store' }); return res.end(); }
  const byEmail = String(url.searchParams.get('email') || '').includes('@');
  const errors = { wrong: byEmail ? 'That email didn’t work. Lilin uses usernames now: sign in with your username and the same password.' : 'That username and password don’t match.', wait: 'Too many tries. Wait a few minutes and try again.', missing: 'Enter your username and password.' };
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : signInPage({ next, error: errors[url.searchParams.get('error')] || '', hasLogins: auth.hasLogins(), remote: req.auth.remote, email: url.searchParams.get('email') || '', qr: auth.hasLogins() }));
}

// JSON from the app, or a plain form post from /signin.
async function readCredentials(req) {
  if (/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 4096) throw new HttpError(413, 'Request too large.'); chunks.push(c); }
    return { form: true, ...Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString())) };
  }
  return { form: false, ...(await readJson(req, 4096)) };
}

// Ends someone's Cloudflare Access sign-ins on every device (their own request: password change, sign out
// everywhere else). True when this browser came in through Cloudflare and should reload to sign back in.
// You, for the app: plus how you sign in ("@ebi", or your email until you switch to a username).
function meOut(user, req) {
  const out = { ...accounts.publicUser(user), via: req.auth.via };
  out.canAskInvite = user.canAskInvite; // false: no Invite someone to Lilin page (unless they have Can invite)
  out.titleActivityFriends = true; // You → Privacy offers Friends for title pages (an older server only knew on and off)
  const clean = cleanup.rules();
  out.cleanup = { days: Math.max(clean.minAgeDays, clean.idleDays), ahead: clean.ahead != null }; // what the pages say about the clean-up
  if (out.email) Object.assign(out, { handle: profiles.profileOf(user).handle, signIn: usernames.signInName(out.email), usernameSignIn: isAccountId(out.email), canSwitchToUsername: !USERNAMES_PAUSED && Boolean(oidc.configured) && !isAccountId(out.email) && auth.hasPassword(out.email) });
  if (tvProfiles.uses(user.email, tvKind) || (!req.auth.remote && tvProfiles.uses('home', tvKind))) out.tv = true; // Open on TV shows on title pages
  // Medialog (medialog.js): the player's Medialog button and the rating popup need to know it's connected.
  if (!req.viewAs && nightfall.armedFor(user.id)) out.fx = { nightfall: true }; // nightfall (src/nightfall.js)
  if (medialog.configured() && profiles.canHaveProfile(user)) out.medialog = { linked: medialog.isLinked(user.id), origin: medialog.origin() };
  return out;
}

async function revokeCloudflare(req) {
  if (!invites.invitesConfigured() || !req.auth?.email) return false;
  try { await invites.revokeAccess(req.auth.email); } catch (e) { console.warn('[auth] revoke:', e.message); return false; }
  return req.auth.via === 'proxy';
}

async function handleAuth(req, res, p) {
  if (p === '/api/auth/status') {
    return sendJson(res, 200, { via: req.auth.via, email: req.auth.email, remote: req.auth.remote, homeNetwork: auth.mode, localLogins: auth.hasLogins(), hasPassword: auth.hasPassword(req.auth.email), needsPassword: needsPassword(req) });
  }
  if (p === '/api/auth/first-password' && req.method === 'POST') {
    const body = await readJson(req, 4096);
    const { email, setCookie } = await auth.setFirstPassword(req, body.password);
    activity.record(req, 'signin', 'Set a Lilin password', { user: email });
    res.setHeader('Set-Cookie', setCookie);
    return sendJson(res, 200, { ok: true });
  }
  if (p === '/api/auth/login' && req.method === 'POST') {
    const body = await readCredentials(req);
    const next = safeNext(body.next);
    try {
      if (!body.email || !body.password) throw new HttpError(400, 'Enter your username and password.');
      const { email, setCookie } = await auth.signIn(req, body.email, body.password);
      activity.record(req, 'signin', 'Signed in to Lilin', { user: email });
      res.setHeader('Set-Cookie', setCookie);
      if (body.form) { res.writeHead(303, { Location: next, 'Cache-Control': 'no-store' }); return res.end(); }
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      if (!body.form || !err.status) throw err;
      const code = err.status === 429 ? 'wait' : err.status === 400 ? 'missing' : 'wrong';
      res.writeHead(303, { Location: `/signin?error=${code}&next=${encodeURIComponent(next)}${body.email ? `&email=${encodeURIComponent(String(body.email).slice(0, 254))}` : ''}`, 'Cache-Control': 'no-store' });
      return res.end();
    }
  }
  if (p === '/api/auth/logout' && req.method === 'POST') {
    res.setHeader('Set-Cookie', auth.signOut(req));
    return sendJson(res, 200, { ok: true, signin: auth.mode === 'signin' || req.auth.remote });
  }
  if (p === '/api/auth/password' && req.method === 'POST') {
    const body = await readJson(req, 4096);
    const { setCookie } = await auth.changePassword(req, body.current, body.next);
    res.setHeader('Set-Cookie', setCookie);
    // Through Cloudflare the other devices still hold an Access sign-in (weeks long): end those too, or
    // "other devices were signed out" isn't true. This browser has its new Lilin session and walks back in.
    const cloudflare = await revokeCloudflare(req);
    activity.record(req, 'signin', 'Changed their Lilin password');
    return sendJson(res, 200, { ok: true, reload: cloudflare });
  }
  // Account → Signed in on: your own browsers and TVs.
  if (p === '/api/auth/devices' && req.method === 'GET') {
    return sendJson(res, 200, { devices: auth.devices(req) });
  }
  if (p === '/api/auth/devices/sign-out' && req.method === 'POST') {
    const body = await readJson(req, 4096);
    if (body.others) {
      const { setCookie, kept } = auth.endOtherDevices(req);
      if (setCookie) res.setHeader('Set-Cookie', setCookie);
      const cloudflare = kept && await revokeCloudflare(req);
      activity.record(req, 'signin', 'Signed out their other devices');
      return sendJson(res, 200, { ok: true, devices: auth.devices(req), reload: Boolean(cloudflare) });
    }
    auth.endDevice(req, body.id);
    return sendJson(res, 200, { ok: true, devices: auth.devices(req) });
  }
  throw new HttpError(404, 'Not found.');
}

const closedNotify = createClosedNotify({
  file: path.join(DATA_DIR, 'closed-notify.json'),
  backupRoots: String(process.env.CLOSED_NOTIFY_BACKUPS || '').split(',').map((d) => d.trim()).filter(Boolean),
});
const ownersOnly = createOwnersOnly({ file: path.join(DATA_DIR, 'owners-only.json'), publicDir: PUBLIC_DIR, notify: closedNotify });
// One-time sign-in links (once-link.js): GET shows a Sign in button, only the POST spends the link, so a chat
// app's link preview can't use it up. While Lilin is closed only accounts on the allow list can use one.
const onceLinks = createOnceLinks(path.join(DATA_DIR, 'once-links.json'));
function handleOnceLink(req, res, token) {
  const page = (status, opts, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers });
    res.end(req.method === 'HEAD' ? undefined : oncePage(opts));
  };
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) return page(405, { title: 'Sign-in link', body: 'Open the link in a browser.' }, { Allow: 'GET, POST' });
  const why = { used: 'This link has already been used.', expired: 'This link has expired.', unknown: 'This link doesn’t work.' };
  const look = onceLinks.check(token);
  const user = look.ok ? accounts.userById(look.userId) : null;
  if (!look.ok || !user?.email) return page(410, { title: 'Sign-in link', body: `${why[look.why] || why.unknown} Ask for a new one.` });
  if (ownersOnly.active() && (ownersOnly.everyone() ? !ownersOnly.allow().includes(Number(user.id)) : !user.isOwner)) {
    return page(403, { title: 'Lilin is closed', body: 'This account can’t sign in right now.' });
  }
  if (req.method !== 'POST') return page(200, { title: `Sign in as ${user.name || 'you'}`, body: 'This link works once. Press the button to sign in on this device.', button: 'Sign in' });
  if (!onceLinks.check(token, { spend: true }).ok) return page(410, { title: 'Sign-in link', body: `${why.used} Ask for a new one.` });
  const { setCookie } = auth.startSession(req, user.email);
  res.writeHead(303, { Location: '/', 'Set-Cookie': setCookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}
var privateMode = createPrivateMode({ // var: notify() may run before this line is reached
  ownersOnly,
  queueFile: path.join(DATA_DIR, 'private-mode-deletes.json'),
  rewatching: (userId, ref) => Boolean(accounts.progressOf(userId)?.[ref]),
  everyone: () => DELETE_FINISHED,
  remove: async (userId, ids, { open = false } = {}) => {
    const user = accounts.userById(userId);
    if (!user) throw new Error('no such account');
    if (open) await scanLibrary();
    let gone = 0;
    for (const id of ids) {
      if (open && !finishDeletes(user, id)) continue;
      if (mediaFreeTarget()) {
        const key = accounts.mediaKey(librarySource(id));
        if (!key || accounts.playedWithin(key, 7 * 86400e3)
            || accounts.database().prepare("SELECT 1 FROM library WHERE media_key = ? AND source = 'existing'").get(key)) continue;
      }
      for (const file of await deleteMedia(id, 'file', { user, everyone: open })) {
        gone += 1;
        const k = accounts.mediaKey(file);
        if (k) { accounts.removeAll(k); accounts.markGone(k); }
      }
    }
    return gone;
  },
});
activity.setQuiet((email) => { const id = email ? accounts.idForEmail(email) : null; return id != null && privateMode.allowed(id); });
activity.restoreSeen(accounts.lastVisits()); // after setQuiet: private mode's visits stay out
profiles.setQuietSince((userId) => privateMode.quietSince(userId)); // Friends tab + profiles: their private-mode watching stays hidden
setInterval(() => privateMode.tick().catch((e) => console.warn(`[private-mode] ${e.message}`)), 60 * 1000).unref();
// DELETE_FINISHED (Lilin open): what someone finishes leaves the disk when they downloaded it themselves. Kept when it
// was copied in by hand, or while someone else is partway through it (then the film rule, movie-park.js, or the
// clean-up takes it later). Someone who only added it and never started it loses it with the file.
const DELETE_FINISHED = /^(1|true|yes|on)$/i.test(String(process.env.DELETE_FINISHED || ''));
function finishDeletes(user, id) {
  const item = [...(libraryCache.items || []), ...(libraryCache.all || [])].find((i) => i.id === id);
  const key = item && accounts.mediaKey(item.full);
  if (!key) return false;
  const rows = accounts.database().prepare('SELECT user_id, source FROM library WHERE media_key = ?').all(key);
  if (rows.some((r) => r.source === 'existing')) return false;
  if (!rows.some((r) => r.source === 'download' && accounts.sameLibrary(r.user_id, user.id))) return false;
  const partway = accounts.database().prepare('SELECT user_id, position, duration FROM progress WHERE ref = ?').all(`m:${key}`)
    .some((p) => !accounts.sameLibrary(p.user_id, user.id) && p.duration > 0 && p.position >= 60 && p.position / p.duration < 0.9);
  return !partway;
}
// ---------- fetched for a phone only ----------
// DELETE_AFTER_PHONE (Oliver 2026-12-27): Download to phone on something Lilin doesn't have fetches it first. Once every
// phone copy of it is on its phone, the video leaves the server; the small copy stays TRAVEL_KEEP_DAYS, to save again.
var DELETE_AFTER_PHONE = /^(1|true|yes|on)$/i.test(String(process.env.DELETE_AFTER_PHONE || ''));
// Is this film or episode on the server, in anyone's library, or on its way? Can't tell = yes: then nothing is deleted.
async function hereOrComing(want) {
  try {
    const items = (await scanLibrary()) || [];
    if (want.film) {
      const films = items.filter((i) => i.season == null);
      const ids = films.length ? await shows.filmInfo(films.map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) })), null) : new Map();
      if (films.some((i) => Number(ids.get(i.id)?.tmdbId) === want.tmdb_id)) return true;
    } else if (items.some((i) => i.season === want.season && i.episode === want.episode && ofShowItem(i, want.show, want.tmdb_id))) return true;
    return (await waitDownloads(want, await qbit('/api/v2/torrents/info'))).length > 0;
  } catch { return true; }
}
// Why a video fetched for a phone stays after all, or null: it was here before, someone else has it, or someone started it here.
function phoneOnlyKept(key, { users, askedAt }) {
  const db = accounts.database();
  if (db.prepare("SELECT 1 FROM library WHERE media_key = ? AND source = 'existing'").get(key) || accounts.inLibraryBefore(key, askedAt)) return 'it was here before';
  if (accounts.holders(key).some((id) => !users.some((u) => accounts.sameLibrary(id, u)))) return 'someone else has it';
  const started = db.prepare('SELECT position, duration FROM progress WHERE ref = ?').all(`m:${key}`).some((p) => p.position >= 60 && !(p.position / p.duration >= 0.9));
  return started || accounts.playedWithin(key, 30 * 60_000) ? 'someone is watching it' : null;
}
let phoneOnlyBusy = false;
async function dropPhoneOnly() {
  if (!DELETE_AFTER_PHONE || !MEDIA_DIR || phoneOnlyBusy) return;
  phoneOnlyBusy = true;
  try {
    for (const done of travel.phoneOnlyDone()) {
      try {
        if (done.kind !== 'lib') { travel.settlePhoneOnly(done.kind, done.id); continue; }
        const key = accounts.mediaKey(librarySource(done.id)), plan = await deletePlan(done.id);
        const why = !fs.existsSync(plan.original) ? 'it’s gone already' : phoneOnlyKept(key, done);
        if (!why) {
          // Someone else is still waiting for this download: when it's theirs too, the next look keeps it.
          if (plan.torrent && accounts.torrentClaimants(plan.torrent.hash).some((id) => !done.users.some((u) => accounts.sameLibrary(id, u)))) continue;
          for (const file of await deleteMedia(done.id, 'file', { everyone: true, checkedPlan: plan })) {
            const k = accounts.mediaKey(file);
            if (k) { accounts.removeAll(k); accounts.markGone(k); }
          }
        }
        travel.settlePhoneOnly(done.kind, done.id);
        console.log(`[travel] ${done.title}: ${why ? `kept on the server, ${why}` : 'on the phone, deleted from the server'}`);
      } catch (e) { console.warn(`[travel] ${done.title}: not deleted yet (${e.message})`); }
    }
  } finally { phoneOnlyBusy = false; }
}
setInterval(() => dropPhoneOnly().catch((e) => console.warn(`[travel] ${e.message}`)), 60_000).unref();
// The library ids (every version) of what a finish or a "Mark as watched" points at, for private-mode.js.
async function finishedIds(user, { id = null, ref = null, show = null, season = null, episodes = [] } = {}) {
  const { items } = await libraryView(user);
  const key = /^m:(.+)$/.exec(String(ref || ''))?.[1] || null;
  const showId = show ? String(show).replace(/^tv:/, 'tv-') : null;
  const hits = items.filter((i) => (id && i.id === id) || (key && i.mediaKey === key)
    || (showId && i.show === showId && Number(i.season) === Number(season) && episodes.map(Number).includes(Number(i.episode))));
  return hits.flatMap((i) => [i.id, ...(Array.isArray(i.versions) ? i.versions.map((v) => v?.id) : [])]).filter(Boolean);
}
const server = http.createServer(lifecycle.handler((req, res) => inLanguage(languageOf(req), () => handleRequest(req, res))));
lifecycle.attach(server);
// Behind a reverse proxy (Cloudflare Tunnel keeps idle origin connections for 90 s), Node's default 5 s keep-alive
// closes connections the proxy still means to reuse: a request sent on one as it closes comes back as a 502.
// Idle connections are kept longer than the proxy keeps them instead.
server.keepAliveTimeout = Math.max(5, Number(process.env.KEEP_ALIVE_SECONDS) || 120) * 1000;
server.headersTimeout = server.keepAliveTimeout + 5000;
// One way to write each address. "//c/api/me", "/c/..\\api/me" and "/c/%2e%2e/api/me" are all read as /api/me here, but a
// proxy that opens /c to everyone can take them for something under /c. Browsers and the apps never send these.
function plainPath(target) {
  const p = String(target || '').split(/[?#]/)[0];
  return p.startsWith('/') && !p.startsWith('//') && !unresolved(p);
}
// Which release runs here is for this machine's own tools (doctor, the installers, CI) and the home network. A visitor from
// the internet only learns that Lilin is up: the exact version tells a stranger which known faults to try.
const healthOf = (req) => (['cf-ray', 'cf-connecting-ip', 'x-forwarded-for'].some((h) => req.headers[h]) ? { status: 'ok' } : { status: 'ok', version: VERSION });

async function handleRequest(req, res) {
  try {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { throw new HttpError(400, 'Bad path.'); } // "//": not an address
    if (!plainPath(req.url)) throw new HttpError(404, 'Not found.');
    // TV apps from outside the home network come in under /c/tv (tv-gateway.js): served as the path behind it.
    const tvInner = tvGatewayPath(url.pathname);
    if (tvInner !== null) {
      if (!tvGatewayAllows(tvInner)) throw new HttpError(404, 'Not found.');
      req.url = tvInner + url.search;
      url = new URL(req.url, 'http://localhost');
      req.tvGateway = true;
      delete req.headers.cookie; // only the TV's own session counts here
    }
    nameIpad(req); // an iPad says it's a Mac (device.js)
    // Liveness for Docker, service managers and setup.js doctor. Says nothing about the library.
    if (url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD') && !ownersOnly.active()) return sendJson(res, 200, healthOf(req));
    // Through the TV gateway only the TV's own session says who it is, and Cloudflare signs nobody in under /c.
    await trust.sanitize(req, { open: Boolean(req.tvGateway) || (Boolean(req.headers['cf-ray']) && /^\/c(\/|$)/.test(url.pathname)) });
    auth.guard(req, res);       // DNS rebinding, cross-site requests, security headers (auth.js)
    auth.identify(req);         // proxy identity, Lilin sign-in, or the shared home account
    { const once = ONCE_PATH.exec(url.pathname); if (once) return handleOnceLink(req, res, once[1]); } // one-time sign-in link
    // Owners-only mode (owners-only.js): everyone but the owners gets the maintenance page; signing in stays open.
    if (ownersOnly.active()) {
      const everyone = ownersOnly.everyone(); // closed for owners too: nobody gets in…
      const allow = ownersOnly.allow();       // …except the accounts listed in owners-only.json "allow"
      let owner = false;
      try {
        const user = req.auth.via ? accounts.userFor(req) : null;
        owner = everyone ? Boolean(user && allow.includes(Number(user.id))) : Boolean(user?.isOwner);
      } catch { owner = false; }
      // An owner's signed download link opened in Safari (no sign-in there): theirs, so it's let through.
      // Closed with an allow list: the same goes for an allowed account's link (Oliver 2026-12-18, clip download on iPhone).
      if (!owner && url.pathname.startsWith('/play/save/')) {
        const linkUser = accounts.userById(verifiedSaveLink(url.pathname)?.userId ?? -1);
        owner = Boolean(linkUser && (everyone ? allow.includes(Number(linkUser.id)) : linkUser.isOwner));
      }
      // Signed play links (/play/lib|dl|part/…, 12 h): a TV's player (Fire TV, Samsung AVPlay) fetches the video without
      // the TV's session, so it got the closed 503 (ebi 2026-12-18). Only someone let in can get a link while closed, and
      // every link from before closing has long expired, so a valid, unexpired signature is enough.
      if (!owner && url.pathname.startsWith('/play/') && !url.pathname.startsWith('/play/save/')) {
        try { owner = verifiedPlayPath(url.pathname).exp * 1000 > Date.now(); } catch { owner = false; }
      }
      // What players and home machines fetch without anyone's session, each with its own check, same as when open:
      // subtitles for TVs/cast on the home network, the Android TV app's update (home or /c/tv), and the token routes.
      if (!owner && closedMachinePath(req, url.pathname)) owner = true;
      if (owner && url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) return sendJson(res, 200, healthOf(req));
      // With an allow list, signing in stays possible from the home network only; from outside it stays shut.
      const homeSignIn = everyone && allow.length > 0 && !isRemote(req);
      // Shared clips stay watchable while Lilin is closed (Oliver 2026-12-17): the clip pages (/c/<token>), their
      // video, thumbnail and seek previews, and the player's own files. Nothing else under /c/ (notes, lists, invites).
      if (!owner && (req.method === 'GET' || req.method === 'HEAD') && closedClipPath(url.pathname)
        && await clips.handlePublic(req, res, url, { sendVideo, previews })) return;
      // Signing in a TV while closed with an allow list (ebi 2026-12-18): the TV app asks /api/status first; a 401 makes
      // it show its sign-in code instead of "can't reach Lilin". The code (pair/start, pair/poll) keeps its own
      // home-network-or-TV-gateway check, and only a signed-in phone can approve it, so only allowed accounts get in.
      if (!owner && everyone && allow.length > 0) {
        if (url.pathname === '/api/status' && req.method === 'GET') return sendJson(res, 401, { error: 'Sign in first.' });
        if (closedTvSignIn(url.pathname)) { /* through to the pairing routes */ }
        else if (!ownersOnlyOpen(url.pathname, !homeSignIn) && ownersOnly.refuse(req, res, url)) return;
      } else if (!owner && !ownersOnlyOpen(url.pathname, everyone && !homeSignIn) && ownersOnly.refuse(req, res, url)) return;
    }
    if (url.pathname === '/signin' || url.pathname.startsWith('/c/')) preview.previewPageStyles(req, res, PREVIEW_DIR);
    if (url.pathname === '/signin' && (req.method === 'GET' || req.method === 'HEAD')) return sendSignIn(req, res, url);
    if (!req.auth.via && !publicPath(req, url)) return refuseSignedOut(req, res, url);
    // The app shows a password step it can't be closed past; the API holds the same line.
    if (needsPassword(req) && url.pathname.startsWith('/api/') && !/^\/api\/(status$|auth\/)/.test(url.pathname)) {
      return sendJson(res, 403, { error: 'Pick a Lilin password first.', setPassword: true });
    }
    // View as (view-as.js): while an owner looks at Lilin as someone else, reads are served as that person and
    // everything else is refused, here, before any route runs. It also answers its own /api/view-as routes.
    if (await viewAs.apply(req, res, url)) return;
    const allowed = req.method === 'GET' || req.method === 'HEAD'
      || (req.method === 'POST' && (url.pathname.startsWith('/api/cast/') || url.pathname === '/api/downloads/add' || url.pathname === '/api/downloads/smart' || url.pathname === '/api/svt/add' || url.pathname === '/api/subs/fetch' || url.pathname === '/api/subs/sync' || url.pathname === '/api/subs/off' || url.pathname === '/api/library/delete' || url.pathname === '/api/library/delete-many' || url.pathname === '/api/library/delete-many-info' || /^\/api\/downloads\/\w+\/(pause|resume|retry|delete|leave)$/.test(url.pathname) || /^\/api\/media\/\w+\/[\w-]+\/sync$/.test(url.pathname)
        || /^\/api\/(house\/(report|boot|power|checkup|restore-continue)|screentime|agent\/notify)$/.test(url.pathname) || /^\/api\/clips\/[\w-]+\/(share|unshare|delete|trim|rename|favorite)$/.test(url.pathname)
        || /^\/api\/editor\/(projects(?:\/[a-f0-9]{12}(?:\/(?:delete|render|render\/cancel))?)?|audio(?:\/[a-f0-9]{12}\/delete)?|uploads(?:\/[a-f0-9]{32}(?:\/(?:finish|cancel))?)?)$/.test(url.pathname) // editor
        || /^\/api\/scout\/ideas(?:\/[a-f0-9]{8})?$/.test(url.pathname) // scout: the idea scout runner (token)
        || /^\/api\/waits(?:\/[a-f0-9]{10}\/cancel)?$/.test(url.pathname) // Get it when it's out (waits.js)
        || url.pathname === '/api/tv/send' // Open on TV
        || url.pathname === '/api/tv/type' // the phone keyboard for the TV's Search
        || url.pathname === '/api/tv/settings' // the TV app's Settings
        || url.pathname === '/api/downloads/pause-all' || url.pathname === '/api/downloads/start-all'
        || url.pathname === '/api/tv/update' // House → Server rules → Update the TVs
        || url.pathname === '/api/me/username' // Account → Switch to a username
        || url.pathname === '/api/me/fx' // nightfall (src/nightfall.js)
        || url.pathname === '/api/activity/exit' // the player, on close: where someone left a video (Activity)
        || url.pathname === '/api/admin/watch'
        || url.pathname === '/api/pulse/beacon' // pulse: the player's playback health beacons
        || /^\/api\/exitwhy\/(ask|answer|handled)$/.test(url.pathname) // exitwhy: Something off? after an early close
        || /^\/api\/access\/(invite|remove|rename|password-link|invite\/\w+\/revoke|requests\/[a-f0-9]{8}\/(?:accept|decline))$/.test(url.pathname) || /^\/api\/invites(?:\/[a-f0-9]{8}\/revoke)?$/.test(url.pathname) || /^\/api\/invite-requests(?:\/[a-f0-9]{8}\/cancel)?$/.test(url.pathname) || /^\/api\/ideas(?:\/[a-f0-9]{8}(?:\/delete)?)?$/.test(url.pathname) || /^\/api\/notices(?:\/[a-f0-9]{8}\/(seen|stop|delete))?$/.test(url.pathname) || /^\/api\/friends\/(request|accept|remove)$/.test(url.pathname) || url.pathname === '/api/feed/heart' || url.pathname === '/api/profiles/me' || /^\/api\/profiles\/me\/(?:hidden|diary\/(?:move|delete)|banner|letterboxd(?:\/sync|\/import)?|anime(?:\/sync|\/full|\/parts)?)$/.test(url.pathname) || /^\/api\/profiles\/\d{1,9}\/comments(?:\/\d{1,12}\/(?:delete|like|report))?$/.test(url.pathname) || /^\/api\/moments(?:\/[a-f0-9]{12}\/(send|delete|seen))?$/.test(url.pathname) || /^\/api\/match(?:\/[A-Za-z0-9_-]{22}\/(join|vote|more|invite|leave|watch))?$/.test(url.pathname) || /^\/c\/i\/[\w-]+\/?$/.test(url.pathname)
        || /^\/api\/auth\/(login|logout|password|first-password|devices\/sign-out)$/.test(url.pathname) || /^\/c\/oidc\/(login|token|userinfo)$/.test(url.pathname) || url.pathname === '/c/qr/start'
        || /^\/api\/(me|me\/progress(?:\/offline)?|me\/seen|me\/history-cleanup|me\/fits\/forget|me\/queue|me\/continue\/hide|me\/recent-search|me\/avatar|library\/add|library\/identify|admin\/settings|admin\/users\/\d+|admin\/users\/\d+\/avatar|push\/subscribe|push\/unsubscribe|push\/test)$/.test(url.pathname)
        || /^\/api\/title\/(movie|tv)\/\d+\/dub$/.test(url.pathname) || /^\/api\/media\/(lib|dl|part)\/[A-Za-z0-9_-]+\/audio-language$/.test(url.pathname) || /^\/api\/watchlist(?:\/seen)?$/.test(url.pathname) || /^\/api\/travel(?:\/remove|\/wait|\/again)?$/.test(url.pathname)
        || /^\/api\/admin\/notes(?:\/import|\/\d+(?:\/(?:trash|restore|share|unshare))?)?$/.test(url.pathname)
        || /^\/api\/admin\/notes\/uploads(?:\/[a-f0-9]{32}(?:\/(?:finish|cancel))?)?$/.test(url.pathname)
        || /^\/api\/live\/(?:channels|[\w-]{1,40}\/(?:tune|chat\/delete))$/.test(url.pathname)
        || /^\/api\/watch(?:\/plan|\/[A-Za-z0-9_-]{24}\/(join|heartbeat|control|leave|switch|invite|chat|react|schedule|cancel|listed))?$/.test(url.pathname)
        || url.pathname === '/api/social/rate' || /^\/api\/reviews(?:\/delete)?$/.test(url.pathname) || /^\/api\/ghosts(?:\/delete)?$/.test(url.pathname) || /^\/api\/lists(?:\/[a-z0-9]{10}(?:\/(?:add|remove|delete))?)?$/.test(url.pathname) || url.pathname === '/api/client/report' || /^\/api\/tv\/pair\/(start|approve)$/.test(url.pathname) || url.pathname === '/api/tv/play'
        || /^\/api\/manga\/(progress|mark|follow|shelf-hide|import)$/.test(url.pathname) // read: the Read tab
        || /^\/api\/books\/(upload|scan|discover\/add|catalogue\/add|\d{1,9}\/(?:progress|delete|marks|share|unfinish|bookmarks))$/.test(url.pathname) // books: the Books tab
        || url.pathname === '/api/reading/time' || url.pathname === '/api/reading/left' // reading: time spent reading (streaks), reader closed/hidden
        || url.pathname === '/api/me/wrap/seen' // finish cards (wrap.js)
        || /^\/api\/pacts(?:\/(?:room|seen|\d{1,12}\/(?:accept|end|ahead)))?$/.test(url.pathname) // together: watch-along pacts
        || url.pathname === '/api/me/doze' // doze: Go back / I watched them
        || /^\/api\/medialog\/(sync|unlink|settle|review|embed|reload)$/.test(url.pathname) // medialog
        || /^\/c\/jf\/v1\/(pair\/start|progress|disconnect)$/.test(url.pathname) || /^\/api\/jellyfin\/(approve|[\w-]+\/remove)$/.test(url.pathname)));
    if (!allowed) throw new HttpError(405, 'Method not allowed.');
    if (url.pathname === '/watch' || url.pathname === '/api/admin/watch') {
      return await ownerWatch(req, res, url, { accounts, readJson, sendJson });
    }
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (url.pathname.startsWith('/play/')) await handlePlay(req, res, url);
    // Public: shared clips, shared note previews and the Lilin invite card (bypassed in Cloudflare Access; see docs/remote-access.md)
    else if (url.pathname === '/c' || url.pathname.startsWith('/c/')) {
      if (url.pathname.startsWith('/c/jf/')) { if (!(await jellyfin.handlePublic(req, res, url))) throw new HttpError(404, 'Not found.'); }
      // Home-screen icons: some browsers (Firefox on iOS) fetch them without the sign-in cookie, so the
      // copies under the public /c/ path are what index.html and the manifest point at.
      else if (/^\/c\/icons\/(apple-touch-icon|icon-192|icon-512|maskable-192|maskable-512)\.png$/.test(url.pathname) && req.method === 'GET') {
        await serveStatic(req, res, url.pathname.slice('/c/icons'.length));
      }
      else if (handleQrSignIn(req, res, url)) { /* scan to sign in: the sign-in page's QR code (signin-link.js) */ }
      else if (await oidc.handle(req, res, url)) { /* sign-in provider for Cloudflare Access */ }
      else if (!handleWatchPage(req, res, url, { rooms: watchRooms, artwork: watchArtwork })
        && !(await invites.handlePublic(req, res, url, { auth: oidc.configured ? auth : null, usernames: oidc.configured && !USERNAMES_PAUSED ? usernames : null }))
        && !(await moments.handlePublic(req, res, url, { sendVideo })) // friends: shared moments, /c/m/<token>
        && !(await listShare.handlePublic(req, res, url, { cacheDir: path.join(CACHE_DIR, 'list-cards'), nameOf: (id) => accounts.userById(id)?.name || '' }))
        && !(await noteShare.handlePublic(req, res, url, { notes, media: sharedMedia, sendVideo, nameFor: (email) => accounts.displayNameFor(email) })) && !(await clips.handlePublic(req, res, url, { sendVideo, previews }))
        && !(['GET', 'HEAD'].includes(req.method) && clips.sendDeadLink(req, res))) throw new HttpError(404, 'Not found.');
    }
    else if (isAndroidPath(url.pathname)) androidTv.handle(req, res, url, { home: !req.auth.remote, gateway: Boolean(req.tvGateway) });
    else if (!(req.method === 'GET' && preview.previewRoute(req, res, url.pathname, PREVIEW_DIR))) await serveStatic(req, res, url.pathname, url.searchParams);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    // TV players (ExoPlayer, AVPlay) only show "bad HTTP status", so the server says which one and why.
    // (499 = the player dropped the request itself, on every seek: nothing to tell anyone.)
    else if (status !== 499 && String(req.url || '').startsWith('/play/')) {
      const parts = String(req.url).split('?')[0].split('/');
      let name = '';
      try { if (parts[2] === 'lib') name = path.basename(Buffer.from(parts[3] || '', 'base64url').toString()); } catch { /* not a library id */ }
      console.log(`[play] ${status} ${err.message}${name ? ` (${name.slice(0, 80)})` : ''} · ${(req.headers['user-agent'] || '').slice(0, 60)}`);
    }
    if (!res.headersSent && err.retryAfter) res.setHeader('Retry-After', String(err.retryAfter));
    // A mistyped or cut-off address typed or tapped in a browser gets the "This link doesn’t work" card, never raw JSON.
    if (!res.headersSent && status === 404 && req.method === 'GET' && !/^\/(api|play)\//.test(String(req.url || '')) && clips.sendDeadLink(req, res)) return;
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Something broke on the server. Check the console.' : withoutPaths(err.message) });
    else res.destroy();
  }
}

// Video files for the converter: the library plus finished downloads.
// Files owned by qBittorrent are never deleted after conversion, since they may still be seeding.
// Only finished files are converted: a torrent that's still downloading (or paused, checking or
// being moved) is skipped entirely, including when qBittorrent saves into the library folder.
const BUSY_STATES = /^(checking|moving|metaDL|forcedMetaDL|allocating)/;
async function conversionCandidates() {
  const torrentFiles = [];   // finished video files owned by qBittorrent
  const unfinished = [];     // every file of a torrent that isn't complete yet
  let qbitReachable = !QBIT_URL;
  if (QBIT_URL) {
    try {
      for (const t of await qbit('/api/v2/torrents/info')) {
        const files = await torrentFileMetadata(t, { fresh: true });
        const complete = t.progress >= 1 && !BUSY_STATES.test(t.state || '');
        for (const f of files) {
          const full = torrentFilePath(t, f);
          // A finished episode of a pack that's still downloading converts now, not when the pack ends.
          const fileDone = f.progress >= 1 && f.priority !== 0 && !BUSY_STATES.test(t.state || '')
            && (complete || await downloadAvailable(t, f, { fresh: true }));
          if (!fileDone) { unfinished.push(full); continue; }
          if (/\bsample\b/i.test(f.name) || !VIDEO_EXT.has(path.extname(f.name).toLowerCase())) continue;
          torrentFiles.push(full);
        }
      }
      qbitReachable = true;
    } catch {
      // An incomplete inventory cannot distinguish hand-copied videos from partial torrent files.
      // null means "inventory unavailable", not "there are no candidates": the converter must skip
      // this scan entirely so cache cleanup cannot delete valid browser copies and trigger re-encodes.
      return null;
    }
  }
  const isTorrentFile = (file) => torrentFiles.some((t) => samePath(t, file));
  const isUnfinished = (file) => unfinished.some((t) => samePath(t, file));

  const list = torrentFiles.filter((file) => !dubPending.has(file)).map((file) => ({ file, deleteOriginal: false }));
  if (MEDIA_DIR) {
    invalidateLibrary();
    await scanLibrary();
    // Without qBittorrent's file list there is no way to tell what it owns, so nothing is deleted.
    const deleteOriginal = qbitReachable && (process.env.CONVERT_DELETE_ORIGINAL || 'off').toLowerCase() === 'on';
    for (const i of libraryCache.all || []) {
      if (isTorrentFile(i.full) || isUnfinished(i.full)) continue;
      if (dubPending.has(i.full)) continue; // only here for its dub (dub-graft.js)
      // Also skip anything still being written (copied in, or downloaded by another program).
      if (recentlyChanged(i.full)) continue;
      list.push({ file: i.full, deleteOriginal });
    }
  }
  return list;
}
function recentlyChanged(file) {
  try { return Date.now() - fs.statSync(file).mtimeMs < 2 * 60 * 1000; } catch { return true; }
}

// ---------- deletion ----------
// Case-insensitive path comparison (Windows; qBittorrent may use forward slashes).
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const isInside = (p, dir) => {
  const a = path.resolve(p).toLowerCase();
  const b = path.resolve(dir).toLowerCase();
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};
const isVideo = (f) => VIDEO_EXT.has(path.extname(f).toLowerCase()) && !/\bsample\b/i.test(f);

// Finds the torrent that owns a file, matched on its exact path.
async function torrentFor(file) {
  if (!QBIT_URL) return null;
  let list;
  try { list = await qbit('/api/v2/torrents/info'); } catch (e) {
    // Refuse rather than delete files qBittorrent may still own.
    throw new HttpError(503, `${e.message} Lilin needs it to check whether this file belongs to a torrent.`);
  }
  for (const t of list) {
    const content = t.content_path || path.join(t.save_path, t.name);
    if (!isInside(file, content) && !isInside(file, t.save_path)) continue;
    const files = await torrentFileMetadata(t, { fresh: true });
    const all = files.map((f, i) => ({ index: f.index ?? i, full: torrentFilePath(t, f), size: f.size, priority: f.priority }));
    const me = all.find((f) => samePath(f.full, file));
    if (!me) continue;
    // Deselected videos may still exist and belong to another viewer; deleting a torrent removes
    // those bytes too, so include them in sharing/conversion/room safety checks.
    const videos = all.filter((f) => isVideo(f.full) && fs.existsSync(f.full));
    return { hash: t.hash, name: t.name, size: t.size, fileIndex: me.index, videos, complete: t.progress >= 1 && !BUSY_STATES.test(t.state || '') };
  }
  return null;
}

// Files Lilin created alongside a video: MP4 copy and subtitles.
function extrasFor(file) {
  const out = [];
  if (converter.needsConversion(file)) {
    const twin = converter.twinPath(file);
    if (fs.existsSync(twin)) out.push(twin);
  }
  const stem = `${path.basename(file, path.extname(file)).toLowerCase()}.`;
  try {
    for (const e of fs.readdirSync(path.dirname(file))) {
      const l = e.toLowerCase();
      if (l.startsWith(stem) && /\.(srt|mks)$/.test(l)) out.push(path.join(path.dirname(file), e)); // .mks: subtitles kept from a deleted original
    }
  } catch { /* folder gone */ }
  return out;
}

function removeFile(file) {
  try {
    fs.rmSync(file, { force: true });
    if (file.toLowerCase().endsWith('.srt')) subsync.forget(file);
  } catch (e) {
    if (/EBUSY|EPERM|EACCES/.test(e.code || '')) {
      throw new HttpError(409, `Windows says ${path.basename(file)} is in use. Stop playing it (here or on a TV) and try again.`);
    }
    throw e;
  }
}

// Removes empty parent folders up to (not including) MEDIA_DIR.
function removeEmptyFolders(dir) {
  const root = [MEDIA_DIR, SCRATCH_DIR].find((r) => r && isInside(dir, r));
  while (root && isInside(dir, root) && !samePath(dir, root)) {
    try { fs.rmdirSync(dir); } catch { return; } // not empty
    dir = path.dirname(dir);
  }
}

async function deletePlan(id) {
  // An id from before a conversion finished names the MKV; once that's retired, the MP4 copy is the video.
  const source = librarySource(id);
  const listed = fs.existsSync(source) ? source : converter.preferConverted(source);
  // The library lists the MP4 copy; the original is the file that gets deleted.
  const original = converter.originalFor(listed) || listed;
  const torrent = await torrentFor(original);
  return { listed, original, torrent };
}

async function deleteInfo(id) {
  const { listed, original, torrent } = await deletePlan(id);
  const files = [original, ...extrasFor(original)].filter((f) => fs.existsSync(f));
  const size = files.reduce((n, f) => n + (fs.statSync(f).size || 0), 0);
  return {
    name: path.basename(listed),
    ...parseName(path.basename(listed)),
    size,
    torrent: torrent && {
      name: torrent.name,
      videos: torrent.videos.length,
      size: torrent.size,
    },
  };
}

async function deleteMedia(id, scope, context = {}) {
  const plan = context.checkedPlan || await deletePlan(id), hash = plan.torrent?.hash.toLowerCase();
  assertDownloadNotDeleting(hash);
  if (hash) deletingDownloads.add(hash);
  try { return await deleteMediaPlan(plan, scope, context); }
  finally { if (hash) deletingDownloads.delete(hash); }
}
async function deleteMediaPlan({ original, torrent }, scope, { user = null, everyone = false } = {}) {
  const wholeTorrent = torrent && (scope === 'torrent' || torrent.videos.length <= 1);
  const videos = wholeTorrent ? torrent.videos.map((v) => v.full) : [original];
  if (!videos.some((v) => samePath(v, original))) videos.push(original);
  if (!everyone && (videos.some((v) => accounts.heldOutside(accounts.mediaKey(v), user?.id))
    || (torrent && accounts.torrentClaimants(torrent.hash).some((id) => !accounts.sameLibrary(id, user?.id))))) {
    throw new HttpError(409, 'Someone else is using a video from this download. Its files have been kept. Try again after their request finishes.');
  }
  // A conversion still running (e.g. the MP4 copy of a fresh download) is stopped: it's being deleted anyway.
  for (const v of videos) if (converter.isBusy(v) && !(await converter.cancel(v))) {
    throw new HttpError(409, 'A file from this download is busy being converted and couldn’t be stopped. Try again in a minute.');
  }
  if (videos.some((v) => watchRooms.protects(accounts.mediaKey(v)))) throw new HttpError(409, 'A Watch Together room is using this video. End the room before deleting it.');

  const extras = videos.flatMap((v) => extrasFor(v));
  if (wholeTorrent) {
    // qBittorrent removes the torrent and all of its files.
    await qbitRequest('/api/v2/torrents/delete', {
      method: 'POST', body: new URLSearchParams({ hashes: torrent.hash, deleteFiles: 'true' }),
    });
  } else {
    if (torrent) {
      // Single file from a multi-file torrent: set it to "do not download".
      await qbitRequest('/api/v2/torrents/filePrio', {
        method: 'POST', body: new URLSearchParams({ hash: torrent.hash, id: String(torrent.fileIndex), priority: '0' }),
      });
      torrentFilesCache.delete(torrent.hash);
    }
    removeFile(original);
  }
  // Only invalidate derived files after qBittorrent accepted the mutation.
  for (const extra of extras) removeFile(extra);
  for (const v of videos) converter.forget(v);
  if (torrent) {
    torrentFilesCache.delete(torrent.hash);
    if (wholeTorrent) recentlyAddedDownloads.delete(torrent.hash.toLowerCase());
    torrentInventory.at = 0;
  }
  invalidateLibrary();
  // qBittorrent deletes asynchronously; clean up afterwards.
  setTimeout(() => {
    const dir = path.dirname(original);
    if (!videos.some((v) => fs.existsSync(v))) removeOrphanExtras(dir, [...videos, ...videos.map((v) => converter.twinPath(v))]);
    removeEmptyFolders(dir); invalidateLibrary();
  }, 4000);
  console.log(`[library] deleted ${wholeTorrent ? `torrent "${torrent.name}"` : path.basename(original)}`);
  return videos;
}

// ---- deleting a season or a show at once ----
// Each video follows the single-delete rules: one that someone else also has only leaves your library
// (unless the owner deletes for everyone). A download whose videos are all on the list goes as a whole,
// so qBittorrent stops seeding it; from any other download, single files are deselected and deleted.
function deleteIds(body) {
  const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).map(String).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'Nothing to delete.');
  if (ids.length > 2000) throw new HttpError(400, 'Too many videos at once.');
  return ids;
}

async function deleteManyItems(ids, user) {
  const mine = accounts.libraryOf(user.id);
  const items = [];
  for (const id of ids) {
    const key = accounts.mediaKey(librarySource(id));
    if (!mine.has(key) && !user.isOwner) continue; // not yours to delete
    items.push({ id, key, plan: await deletePlan(id), shared: accounts.heldOutside(key, user.id) });
  }
  return items;
}

// Hashes of the downloads that go as a whole. A video of the same season that nobody has in a library
// yet (still downloading, or never finished) doesn't keep its download alive: deleting a season mid-
// download cancels the rest of the pack instead of letting it finish and come back.
function wholeDownloads(items, user, everyone) {
  const whole = new Set();
  for (const { plan: { torrent: t } } of items) {
    if (!t || whole.has(t.hash)) continue;
    const listed = items.filter((i) => i.plan.torrent?.hash === t.hash && (everyone || !i.shared));
    if (!listed.length) continue;
    const seasons = new Set(listed.map((i) => parseName(path.basename(i.plan.original)).season ?? null));
    const unclaimed = (v) => !accounts.holders(accounts.mediaKey(v.full)).length
      && seasons.has(parseName(path.basename(v.full)).season ?? null);
    if (!t.videos.every((v) => listed.some((i) => samePath(i.plan.original, v.full)) || unclaimed(v))) continue;
    if (!everyone && t.videos.some((v) => accounts.heldOutside(accounts.mediaKey(v.full), user.id))) continue;
    if (!everyone && accounts.torrentClaimants(t.hash).some((id) => !accounts.sameLibrary(id, user.id))) continue;
    whole.add(t.hash);
  }
  return whole;
}

function freedBytes(items, whole, everyone) {
  const sizeOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  const downloads = new Map();
  let size = 0;
  for (const { plan, shared } of items) {
    if (shared && !everyone) continue;
    const t = plan.torrent;
    if (t && whole.has(t.hash)) downloads.set(t.hash, t.videos.reduce((n, v) => n + sizeOf(v.full) + extrasFor(v.full).reduce((m, f) => m + sizeOf(f), 0), 0));
    else size += sizeOf(plan.original) + extrasFor(plan.original).reduce((n, f) => n + sizeOf(f), 0);
  }
  return size + [...downloads.values()].reduce((n, s) => n + s, 0);
}

async function deleteManyInfo(ids, user) {
  const items = await deleteManyItems(ids, user);
  if (!items.length) throw new HttpError(403, 'None of these are in your library.');
  const shared = items.filter((i) => i.shared).length;
  const whole = wholeDownloads(items, user, false);
  const info = { videos: items.length, shared, size: freedBytes(items, whole, false), downloads: whole.size, canDeleteForEveryone: user.isOwner && shared > 0 };
  if (info.canDeleteForEveryone) info.sizeForEveryone = freedBytes(items, wholeDownloads(items, user, true), true);
  return info;
}

async function deleteMany(ids, user, everyone) {
  const items = await deleteManyItems(ids, user);
  if (!items.length) throw new HttpError(403, 'None of these are in your library.');
  const names = items.map((i) => parseName(path.basename(i.plan.original)));
  const seasons = new Set(names.map((n) => n.season));
  const what = `${names[0].title}${seasons.size === 1 && names[0].season != null ? ` Season ${names[0].season}` : ''}`;
  const whole = wholeDownloads(items, user, everyone);
  const gone = new Set();
  const out = { what, deleted: 0, removed: 0, failed: 0, error: null };
  for (const i of items) {
    if (i.shared && !everyone) { accounts.removeEntry(user.id, i.key); out.removed++; continue; }
    const hash = i.plan.torrent?.hash;
    if (hash && gone.has(hash)) { out.deleted++; continue; }
    try {
      const scope = hash && whole.has(hash) ? 'torrent' : 'file';
      for (const file of await deleteMedia(i.id, scope, { user, everyone })) {
        const k = accounts.mediaKey(file);
        if (k) { accounts.removeAll(k); accounts.markGone(k); }
      }
      if (scope === 'torrent') gone.add(hash);
      out.deleted++;
    } catch (e) {
      out.failed++;
      out.error ||= e.message;
    }
  }
  // Removed everything of yours from a download that's still running: you've left it, or the next
  // finished episode would put it straight back in your library.
  if (out.removed) {
    const mine = accounts.libraryOf(user.id);
    const left = new Map(items.filter((i) => i.shared && !everyone && i.plan.torrent).map((i) => [i.plan.torrent.hash, i.plan.torrent]));
    for (const [hash, t] of left) if (!t.videos.some((v) => mine.has(accounts.mediaKey(v.full)))) accounts.leaveTorrent(hash, user.id);
  }
  console.log(`[library] bulk delete "${what}": ${out.deleted} deleted, ${out.removed} removed, ${out.failed} failed`);
  return out;
}

// Pause or resume a download. qBittorrent 5 calls these stop/start; older versions pause/resume.
async function setPaused(hash, paused) {
  // Pause all downloads: nothing Lilin does by itself starts one meanwhile; it starts when the pause ends.
  if (!paused && downloadPause.active() && !runsThroughPause(hash)) {
    if (!coldStarts?.isSpare(hash)) downloadPause.hold(hash);
    return;
  }
  const body = () => new URLSearchParams({ hashes: hash });
  try {
    await qbitRequest(`/api/v2/torrents/${paused ? 'stop' : 'start'}`, { method: 'POST', body: body() });
  } catch (e) {
    if (e.status !== 502) throw e;
    await qbitRequest(`/api/v2/torrents/${paused ? 'pause' : 'resume'}`, { method: 'POST', body: body() });
  }
}

// ---- Pause all downloads (download-pause.js) ----
// What keeps coming: what someone is watching (its player is open), what someone just asked for while Lilin is still
// finding a copy that can play (cold-start.js; it's paused after that if nobody opened the player), and downloads an
// owner started anyway.
function runsThroughPause(hash) {
  hash = String(hash || '').toLowerCase();
  return downloadPause.allowed(hash) || partialStreams.entriesOf(hash).some((e) => e.opened)
    || Boolean(coldStarts?.list().some((c) => !c.ended && !c.settled && (c.hash === hash || c.spares.some((s) => s.hash === hash))));
}
const COMING = /^(downloading|forcedDL|stalledDL|queuedDL|metaDL|forcedMetaDL|allocating)$/;
let pauseBusy = false;
async function downloadPauseRound() {
  if (!QBIT_URL || pauseBusy || !downloadPause.active()) return;
  if (downloadPause.over()) { await endDownloadPause('its time is up'); return; }
  pauseBusy = true;
  try {
    const list = await qbit('/api/v2/torrents/info?filter=downloading');
    const stop = list.filter((t) => COMING.test(t.state || '') && !(t.progress >= 1) && !runsThroughPause(t.hash)).map((t) => t.hash.toLowerCase());
    if (!stop.length || !downloadPause.active()) return;
    downloadPause.hold(stop.filter((h) => !coldStarts?.isSpare(h))); // written down first: a restart in between still starts them again
    await setPaused(stop.join('|'), true);
    torrentInventory.at = 0;
    live.publish('library', { audience: 'all' });
  } catch (e) { console.warn(`[pause] ${e.message}`); } finally { pauseBusy = false; }
}
async function endDownloadPause(why) {
  const held = downloadPause.end();
  // Speeds and waits measured across the pause say nothing about a swarm: nothing is judged slow or dead by them.
  swarmClock.down();
  for (const [hash, probe] of swarmProbes) if (probe !== 'done') swarmProbes.delete(hash);
  if (held.length) {
    try {
      const list = await qbit(`/api/v2/torrents/info?hashes=${held.join('|')}`);
      const start = list.filter((t) => t.progress < 1 && /^(paused|stopped)/.test(t.state || '')).map((t) => t.hash);
      if (start.length) await setPaused(start.join('|'), false);
    } catch (e) {
      // qBittorrent didn't answer: they stay on the list and the next round tries again.
      downloadPause.begin('1h');
      downloadPause.hold(held);
      downloadPause.due();
      console.warn(`[pause] couldn’t start the downloads again yet: ${e.message}`);
      return;
    }
  }
  console.log(`[pause] over (${why}): ${held.length} download(s) start again`);
  svtQueue?.pump();
  torrentInventory.at = 0;
  live.publish('library', { audience: 'all' });
}
setInterval(() => { downloadPauseRound().catch((e) => console.warn(`[pause] ${e.message}`)); }, 5000).unref();

// ---- Is everything okay? (checkup.js) ----
async function canWrite(dir) {
  const f = path.join(dir, `.lilin-tmp-check-${process.pid}`);
  try { await fs.promises.writeFile(f, 'ok'); return true; } catch { return false; } finally { await fs.promises.rm(f, { force: true }).catch(() => {}); }
}
// "Server: FlareSolverr: no answer at …" ends in a service's own detail line.
function speakIssue(line) { const whole = translate(line); return whole !== line ? whole : line.replace(/^(.*: )(.*)$/, (m, head, tail) => head + translate(tail)); }
async function runCheckup() {
  const report = house.houseReport();
  const outside = process.env.PUBLIC_URL?.replace(/\/+$/, '');
  return checkup({
    lilin: async () => { auth.store.db.prepare('SELECT 1').get(); return { writable: await canWrite(DATA_DIR), uptime: Math.round(process.uptime()) }; },
    drives: MEDIA_DIR ? async () => Promise.all((await report).server.disks.map(async (d) => ({ label: d.label, size: d.size, used: d.used, writable: d.dir === MEDIA_DIR ? await canWrite(d.dir) : undefined }))) : null,
    downloads: QBIT_URL ? async () => {
      const tunnel = await tunnelState(TORRENT_VPN_STATUS);
      try {
        const [info, list] = await Promise.all([qbit('/api/v2/transfer/info'), qbit('/api/v2/torrents/info')]);
        return { tunnel, answers: true, connection: info?.connection_status, failed: list.filter((t) => /^(error|missingFiles)$/.test(t.state || '')).length,
          active: list.filter((t) => COMING.test(t.state || '')).length, pausedUntil: downloadPause.until() };
      } catch { return { tunnel, answers: false }; }
    } : null,
    subtitles: async () => {
      const r = await checkOpenSubtitles(process.env);
      return r && { ok: r.ok, refused: /rejected/.test(r.detail), left: subtitles.downloadsLeftToday() };
    },
    titles: () => checkTmdb(process.env),
    video: () => new Promise((resolve) => execFile(process.env.FFMPEG || 'ffmpeg', ['-version'], { timeout: 8000, windowsHide: true }, (e) => resolve({ ok: !e }))),
    // The way in from the internet: Lilin's own address, asked for from outside its own network path.
    outside: outside ? async () => ({ ok: (await fetch(`${outside}${TV_GATEWAY}/api/health`, { signal: AbortSignal.timeout(9000), redirect: 'manual' }).catch(() => null))?.ok === true }) : null,
    machines: async () => {
      const r = await report;
      // What House lists under Needs you, minus the drives: they have rows of their own here.
      const issues = r.issues.filter((x) => !/^Server: .* drive is /.test(x)).map(speakIssue);
      return issues.length || r.agents ? { issues, count: r.machines.filter((m) => !m.away).length } : null;
    },
  });
}

// Removes a download from qBittorrent, with its files (and Lilin's copies and subtitles) unless keepFiles.
async function retryDownload(t) {
  await qbitRequest('/api/v2/torrents/recheck', {
    method: 'POST', body: new URLSearchParams({ hashes: t.hash }),
  });
  await setPaused(t.hash, false);
  const owner = torrentOwner(t);
  accounts.recordTorrent(t.hash, owner, t.name);
  for (const userId of new Set([owner, ...accounts.torrentRequesters(t.hash)])) {
    if (userId) accounts.requestTorrent(t.hash, userId, t.name);
  }
  torrentFilesCache.delete(t.hash);
  torrentInventory.at = 0;
  invalidateLibrary();
}

async function deleteDownload(t, withFiles, user = null) {
  const hash = t.hash.toLowerCase();
  assertDownloadNotDeleting(hash);
  deletingDownloads.add(hash);
  try { return await deleteDownloadNow(t, withFiles, user); }
  finally { deletingDownloads.delete(hash); }
}
// Files of a download that were switched off (priority 0: an episode already here, a trimmed season pack) but
// partly written anyway: qBittorrent writes the pieces they share with wanted neighbours, leaving a full-size
// file that is mostly zeros. Removing the download with its files kept left those in the library as
// unplayable copies (South Park S29E05 wouldn't load, 2026-12-05), so they go with it, plus their MP4 copies
// and subtitles. Only files written since the download was added: an older file at that path isn't its own.
async function skippedLeftovers(t) {
  let files;
  try { files = await torrentFileMetadata(t, { fresh: true }); } catch { return []; }
  const addedMs = (t.added_on || 0) * 1000;
  const out = [];
  for (const f of files) {
    if (f.priority !== 0 || !(f.progress < 1)) continue;
    const paths = [];
    for (const where of [torrentFilePath, torrentLivePath]) { try { paths.push(where(t, f)); } catch { /* no such place */ } }
    for (const p of new Set(paths.flatMap((p) => [p, `${p}.!qB`]))) {
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (!st.isFile() || (addedMs && st.mtimeMs < addedMs - 60_000)) continue;
      // In someone's library since before this download was added: a finished episode from an earlier download of
      // the pack. A move (scratch drive and back) gives it a new mtime; Rick and Morty S03E01 was deleted that way
      // on 2026-12-16 when the pack was added again for E05 and E06.
      if (isVideo(p) && addedMs && accounts.inLibraryBefore(accounts.mediaKey(p), addedMs - 60_000)) {
        // The library's entry can be older than the file: the episode went (or is an MP4 now) and this is a hollow
        // scrap in its place (hollow.js). Only the scrap goes: a good MP4 copy and its subtitles beside it stay.
        if (isHollow(st)) {
          console.log(`[downloads] removing ${path.basename(p)}: hardly any of it was ever downloaded`);
          out.push(p);
          continue;
        }
        console.log(`[downloads] kept ${path.basename(p)}: it's in a library from an earlier download, not this download's leftover`);
        continue;
      }
      // Far more on disk than this download ever wrote: the file came whole from an earlier download of the same
      // pack (and maybe its MP4 fix since), not from this one. Atlanta S02E06 was deleted that way on 2026-12-10:
      // the pack was added again for E07 minutes after E06's sound fix rewrote the file.
      const written = (f.progress || 0) * (f.size || 0);
      if (Number.isFinite(st.blocks) && st.blocks * 512 > written + Math.max(64 * 1024 * 1024, 0.05 * (f.size || 0))) {
        console.log(`[downloads] kept ${path.basename(p)}: it's a finished file from before, not this download's leftover`);
        continue;
      }
      out.push(p);
      if (isVideo(p)) out.push(...extrasFor(p));
    }
  }
  return [...new Set(out)];
}
async function deleteDownloadNow(t, withFiles, user = null) {
  let videos = [], extras = [];
  if (withFiles) {
    const files = await torrentFileMetadata(t, { fresh: true });
    videos = files.filter((f) => isVideo(f.name)).map((f) => torrentFilePath(t, f));
    // The server's owner may delete anyone's download with its files (Oliver 2026-11-20); others only their library's.
    if (user && !user.isOwner && (accounts.torrentClaimants(t.hash).some((id) => !accounts.sameLibrary(id, user.id))
      || videos.some((v) => accounts.heldOutside(accounts.mediaKey(v), user.id)))) {
      throw new HttpError(409, 'Someone else has a video from this download in their library. Remove the download with files kept instead.');
    }
    if (videos.some((v) => watchRooms.protects(accounts.mediaKey(v)))) throw new HttpError(409, 'A Watch Together room is using a video from this download.');
    // A conversion still running (e.g. the MP4 copy of a fresh download) is stopped: it's being deleted anyway.
    for (const v of videos) if (converter.isBusy(v) && !(await converter.cancel(v))) {
      throw new HttpError(409, 'A file from this download is busy being converted and couldn’t be stopped. Try again in a minute.');
    }
    extras = videos.flatMap((v) => extrasFor(v));
  }
  const leftovers = withFiles ? [] : await skippedLeftovers(t);
  for (const v of leftovers) if (converter.isBusy(v)) await converter.cancel(v).catch(() => {});
  await qbitRequest('/api/v2/torrents/delete', {
    method: 'POST', body: new URLSearchParams({ hashes: t.hash, deleteFiles: withFiles ? 'true' : 'false' }),
  });
  for (const extra of extras) removeFile(extra);
  for (const v of videos) converter.forget(v);
  for (const file of leftovers) {
    try { removeFile(file); converter.forget(file); } catch (e) { console.warn(`[downloads] couldn't delete leftover ${path.basename(file)}: ${e.message}`); }
  }
  if (leftovers.length) console.log(`[downloads] deleted ${leftovers.length} unfinished skipped file(s) of "${t.name}"`);
  torrentFilesCache.delete(t.hash);
  recentlyAddedDownloads.delete(t.hash.toLowerCase());
  torrentInventory.at = 0;
  invalidateLibrary();
  if (withFiles && t.content_path) setTimeout(() => { removeEmptyFolders(path.dirname(t.content_path)); invalidateLibrary(); }, 4000);
  console.log(`[downloads] removed "${t.name}"${withFiles ? ' and its files' : ''}`);
}

// What subtitles asked for at download time go beside: the film, or every episode of a season pack (not only its
// biggest file). A film's extras and samples get none.
async function subtitleTargets(t, main) {
  const info = infoFor(main);
  if (info.season == null) return [{ file: main, info }];
  const files = await torrentFileMetadata(t, { fresh: false }).catch(() => []);
  const targets = [];
  for (const f of files) {
    if (f.priority === 0 || !isVideo(f.name) || !(f.progress >= 1)) continue;
    let full;
    try { full = torrentFilePath(t, f); if (!fileExists(full)) full = torrentLivePath(t, f); } catch { continue; }
    if (!fileExists(full) || samePath(full, main)) continue;
    const ep = infoFor(full);
    if (ep.season != null && ep.episode != null) targets.push({ file: full, info: ep });
  }
  return [{ file: main, info }, ...targets.sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true }))];
}
// Fetches subtitles requested at download time once each torrent completes.
async function checkSubtitleWants() {
  if (!QBIT_URL) return;
  await subtitles.processWants(async (hash) => {
    const [t] = await qbit(`/api/v2/torrents/info?hashes=${hash}`);
    if (!t) return jumpedMoves.get(hash)?.subtitleTargets || null; // copied out of qBittorrent's move queue by Lilin
    if (t.progress < 1) return null;
    // Still on the scratch drive or being moved off it: subtitles saved now would stay behind there.
    if (BUSY_STATES.test(t.state || '') || (liveRoot(t) && t.save_path && !samePath(liveRoot(t), t.save_path))) return null;
    return subtitleTargets(t, await downloadSource(hash));
  }).catch((e) => console.warn(`[subtitles] ${e.message}`));
}
setTimeout(checkSubtitleWants, 20_000);
setInterval(checkSubtitleWants, 2 * 60 * 1000);

// ---------- subtitle doctor (subdoctor.js) ----------
// Every 30 min a background pass checks the library's English subtitles (missing, unreadable, forced-only,
// stopping early, running past the end) and repairs what it can, newest videos first.
const subDoctor = new SubDoctor({
  dataDir: DATA_DIR,
  videos: async () => { await scanLibrary(); return (libraryCache.items || []).map((i) => i.full); },
  infoFor,
  findSidecar: subtitles.findSidecar,
  ensureSubtitle: subtitles.ensureSubtitle,
  otherUploads: subtitles.otherUploads,
  parseCues: subsync.parseCues,
  duration: (file) => converter.probeDuration(file),
  sync: (srt, file) => subsync.ensureSync(srt, file),
  refresh: (srt, file) => subsync.refreshOwnTrack(srt, file, false),
  quotaLow: () => { const n = subtitles.downloadsLeftToday(); return n != null && n <= 10; }, // leaves room for people pressing play
});
const subDoctorRound = () => { if (MEDIA_DIR && subtitles.subtitlesConfigured()) subDoctor.round().catch((e) => console.warn(`[subdoctor] ${e.message}`)); };
setTimeout(subDoctorRound, 5 * 60_000).unref();
setInterval(subDoctorRound, 30 * 60_000).unref();

// ---------- finished downloads: no seeding ----------
// QBIT_REMOVE_FINISHED=on (default): a finished download is removed from qBittorrent with its files
// kept, so it never seeds and uses no upload bandwidth. New categorized torrents save inside MEDIA_DIR, so the video
// stays in the Library (and gets its MP4 copy as usual). A download still waiting for its automatic
// subtitles is stopped instead and removed once they're fetched (or 2 hours after it finished).
// One saved outside MEDIA_DIR is only stopped, so it stays playable from the Downloads tab.
// To keep seeding a particular torrent, give it the tag "seed" in qBittorrent. A download an Upgrade quality is still
// swapping old episodes for is only stopped until that's done (finished-downloads.js).
const REMOVE_FINISHED = (process.env.QBIT_REMOVE_FINISHED || 'on').toLowerCase() !== 'off';
let stoppingSeeds = false;
// A part of a pack qBittorrent calls finished while episodes switched on in it never came (finished-downloads.js
// LostPriorities): left alone (never removed or paused), and from the second round on its priorities are set again.
const lostPriorities = new LostPriorities();
async function heldForLostPriorities(t) {
  if (!(Number(t.total_size) > Number(t.size))) return false;
  let files;
  try { files = await fetchTorrentFiles(t.hash); } catch { return false; }
  const { gap, fix } = lostPriorities.see(t, files);
  if (!fix.length) return gap.length > 0;
  for (const [priority, ids] of Map.groupBy(fix, (f) => f.priority)) {
    const id = ids.map((f) => f.id).join('|');
    for (const p of [priority === 6 ? 1 : 6, priority]) {
      await qbitRequest('/api/v2/torrents/filePrio', { method: 'POST', body: new URLSearchParams({ hash: t.hash, id, priority: String(p) }) });
    }
  }
  if (/^(pausedUP|stoppedUP)$/.test(t.state || '')) await setPaused(t.hash, false);
  torrentFilesCache.delete(t.hash);
  torrentInventory.at = 0;
  console.warn(`[downloads] "${t.name}" showed finished with ${fix.length} switched-on file(s) never fetched: set them again`);
  return true;
}
async function stopSeeding() {
  if (!QBIT_URL || !REMOVE_FINISHED || stoppingSeeds) return;
  stoppingSeeds = true;
  try {
    for (const t of await qbit('/api/v2/torrents/info?filter=completed')) {
      if (await heldForLostPriorities(t)) continue;
      if (partialStreams.holding(t.hash)) continue; // earlier episodes wait for someone watching a later one
      const content = t.content_path || path.join(t.save_path || '', t.name);
      const inLibrary = Boolean(MEDIA_DIR) && isInside(content, MEDIA_DIR);
      const waitingSubs = (subtitles.subtitleWants(t.hash) || []).some((w) => w.state === 'waiting');
      const upgrading = upgrades.has(t.hash.toLowerCase());
      const action = finishedAction(t, { inLibrary, waitingSubs, upgrading,
        onScratch: Boolean(SCRATCH_DIR) && isInside(content, SCRATCH_DIR), // still being moved off the scratch drive
        claimed: Boolean(accounts.torrentRow(t.hash)?.claimed_at) });
      try {
        if (action === 'remove') {
          await deleteDownload(t, false);
        } else if (action === 'pause') {
          await setPaused(t.hash, true);
          const until = upgrading ? ' (removed once its upgrade is done)' : waitingSubs ? ' (removed once its subtitles are fetched)' : '';
          console.log(`[downloads] stopped seeding "${t.name}"${inLibrary ? until : ''}`);
        }
      } catch (e) { console.warn(`[downloads] couldn't stop "${t.name}" seeding: ${e.message}`); }
    }
  } catch { /* qBittorrent unreachable: next round */ } finally {
    stoppingSeeds = false;
  }
}
// At 100 % with nothing left to download, yet never finishing (finished-downloads.js): qBittorrent checks its files.
const stuckAtEnd = new StuckAtEnd();
async function unstickFinished() {
  if (!QBIT_URL) return;
  let list;
  try { list = await qbit('/api/v2/torrents/info'); } catch { return; }
  for (const t of stuckAtEnd.see(list)) {
    try {
      await qbitRequest('/api/v2/torrents/recheck', { method: 'POST', body: new URLSearchParams({ hashes: t.hash }) });
      torrentInventory.at = 0;
      console.log(`[downloads] "${t.name}" sat at 100 % without finishing: asked qBittorrent to check its files`);
    } catch (e) { console.warn(`[downloads] couldn't check "${t.name}": ${e.message}`); }
  }
}
// Stopped by qBittorrent on a file error (errored-downloads.js): its files are checked and it starts again, as Resume does.
const erroredDownloads = new ErroredDownloads();
let erroredBusy = false;
async function erroredRound() {
  if (!QBIT_URL || erroredBusy) return;
  erroredBusy = true;
  try {
    const list = await qbit('/api/v2/torrents/info?filter=errored');
    for (const { torrent: t, attempt } of erroredDownloads.see(list, Date.now(), (hash) => deletingDownloads.has(hash))) {
      try {
        await retryDownload(t);
        console.warn(`[downloads] "${t.name}" was stopped by a file error in qBittorrent: checking its files and starting it again (try ${attempt})`);
      } catch (e) { console.warn(`[downloads] couldn't restart "${t.name}" after a file error: ${e.message}`); }
    }
  } catch { /* qBittorrent unreachable: next round */ }
  finally { erroredBusy = false; }
}
setInterval(() => erroredRound(), 20e3).unref();
// ---------- whose library each video is in ----------
// Finished downloads go into the library of whoever started them (the torrent's lilin-u<id> tag, or
// the infohash recorded when it was added). Torrents added straight in qBittorrent belong to the owner.
// Videos that turn up in MEDIA_DIR any other way (copied in by hand, or there before accounts
// existed) go into the owner's library as 'existing', so the clean-up never deletes what was already there.
let completedClaims = null;
function claimCompletedTorrents(torrents) {
  if (!MEDIA_DIR) return Promise.resolve();
  // Polling and maintenance can overlap. Keep ownership/claimed_at writes in one sequence.
  const task = (completedClaims || Promise.resolve()).then(async () => {
    const first = !accounts.migrated();
    for (const t of torrents) {
      let row = accounts.torrentRow(t.hash);
      if (deletingDownloads.has(t.hash.toLowerCase())) continue;
      if (t.progress >= 1 && !BUSY_STATES.test(t.state || '')) stories.here(t.hash, { at: Number(t.completion_on) * 1000, size: t.size, name: t.name });
      if (!row) {
        accounts.recordTorrent(t.hash, isPickTorrent(t) || isServerTorrent(t) ? null : accounts.userFromTags(t.tags) ?? accounts.ownerUser()?.id ?? null, t.name);
        row = accounts.torrentRow(t.hash);
      }
      if (tvPicks?.ownsHash(t.hash)) await notePickFiles(t);
      if (!accounts.torrentClaimants(t.hash).length || BUSY_STATES.test(t.state || '')) continue;
      try {
        const files = await torrentFileMetadata(t, { fresh: true });
        const videos = files.filter((f) => f.priority !== 0 && isVideo(f.name));
        if (!videos.length) continue;
        const availability = await Promise.all(videos.map((f) => downloadAvailable(t, f, { fresh: true })));
        if (deletingDownloads.has(t.hash.toLowerCase())) continue;
        const ready = videos.filter((f, i) => availability[i]);
        if (!ready.length) continue;
        const claimants = accounts.torrentClaimants(t.hash);
        let changed = false;
        const arrived = new Map(); // person -> files that just landed in their library (notifications)
        for (const f of ready) {
          const full = torrentFilePath(t, f), key = accounts.mediaKey(full);
          for (const userId of claimants) {
            if (accounts.addEntry(userId, key, first ? 'existing' : 'download')) {
              changed = true;
              if (!first) arrived.set(userId, [...(arrived.get(userId) || []), full]);
            }
          }
          const film = shows.filmDownload(t.hash);
          if (film && parseFile(full).season == null && shows.knownFilm(key, '', null)?.id !== film.id) {
            shows.identifyFilm(key, film); changed = true;
          }
        }
        // A season pack can contribute ready episodes while the rest downloads. Keep claimants
        // pending until the whole selected video set is ready; INSERT OR IGNORE preserves dates.
        if (t.progress >= 1 && availability.every(Boolean)) accounts.markClaimed(t.hash);
        if (changed) invalidateLibrary();
        if (arrived.size) announceArrivals(t.hash, arrived, claimants).catch((e) => console.log(`[push] arrivals: ${e.message}`));
        for (const file of new Set([...arrived.values()].flat())) prepSeasonOf(file);
      } catch {
        // A transient qBittorrent/filesystem failure is retried on the next poll.
      }
    }
  });
  const done = task.finally(() => { if (completedClaims === done) completedClaims = null; });
  completedClaims = done;
  return done;
}

// A Live TV pick's videos as they arrive: Lilin looks after them (so nobody's library adopts them as hand-copied
// files) and, once all are here and nobody asked for them, the download counts as claimed so it stops seeding.
async function notePickFiles(t) {
  if (BUSY_STATES.test(t.state || '')) return;
  try {
    const files = await torrentFileMetadata(t, { fresh: true });
    const videos = files.filter((f) => f.priority !== 0 && isVideo(f.name));
    const ready = [];
    for (const f of videos) if (await downloadAvailable(t, f)) ready.push(f);
    const keys = ready.map((f) => accounts.mediaKey(torrentFilePath(t, f))).filter(Boolean);
    for (const k of keys) accounts.trackMedia(k);
    tvPicks.noteFiles(t.hash, keys);
    const row = accounts.torrentRow(t.hash);
    if (videos.length && ready.length === videos.length && t.progress >= 1 && row && !row.claimed_at && !accounts.torrentClaimants(t.hash).length) {
      accounts.markClaimed(t.hash);
    }
  } catch { /* next round */ }
}

// A Live TV pick's download: the Download command (smart-download.js) with nobody's name on it, the owner's
// subtitle and audio language, Balanced quality and a size limit per film / episode.
function startPickJob(pick, details) {
  const type = pick.type;
  const date = type === 'tv' ? details.first_air_date : details.release_date;
  const year = date ? Number(date.slice(0, 4)) : null;
  const original = String((type === 'tv' ? details.original_name : details.original_title) || '').trim();
  const film = type === 'movie' ? details : null, show = type === 'tv' ? details : null;
  const owner = accounts.ownerUser();
  const subs = subtitles.subtitlesConfigured() && owner?.settings?.subLang ? [owner.settings.subLang] : [];
  const animeCtx = anime.isAnimeDetails(details)
    ? anime.buildContext(type, pick.tmdbId, tmdb, { details }).catch((e) => { console.warn(`[anime] ${pick.title}: ${e.message}`); return null; })
    : null;
  const runtime = Number(type === 'tv' ? details.episode_run_time?.[0] || details.last_episode_to_air?.runtime : details.runtime) || null;
  const documentary = (details.genres || []).some((g) => g.id === 99);
  return smart.startSmartJob({
    type, tmdbId: pick.tmdbId, title: pick.title, year, season: pick.season, episodes: pick.episodes, range: Boolean(pick.episodes), requester: null, subs, anime: animeCtx,
    originalTitle: original && original !== pick.title && /^[\p{Script=Latin}\d\s\p{P}]+$/u.test(original) ? original : null,
    want: { profile: 'balanced', prefer: null, quality: null, maxBytes: PICK_MAX_BYTES[type], audioLang: owner?.settings?.audioLang || '', runtime },
  }, {
    parseName, magnetFor1337x: torrents.magnetFor1337x, titleTwin: () => tvTitleTwin(pick.title, pick.tmdbId),
    searchTorrents: (q, t) => torrents.searchTorrents(q, t, { documentary }).then(withLiveSeeders),
    confirmSeeders,
    alternative: null,
    addDownload: async (opts) => {
      const early = accounts.magnetHash(opts.link);
      if (early) accounts.systemTorrent(early, opts.name);
      const added = await addDownload({ ...opts, user: null, film, show, tags: TV_PICK_TAG });
      if (added?.hash) { accounts.systemTorrent(added.hash, opts.name); tvPicks.noteHash(pick.id, added.hash); }
      return added;
    },
    wantSubtitles: (link, list, name) => { subtitles.wantSubtitles(link, list, name); setTimeout(checkSubtitleWants, 30_000); },
    filmHave: async () => null, freeBytes: freeBytesFor,
    seasonEpisodes: (t, y, n) => shows.seasonEpisodes(t, y, n, tmdb),
    haveEpisodes: (key, n, ctx) => haveEpisodes(key, n, null, ctx, { tmdbId: pick.tmdbId }),
    trimPack: (link, n, owned, ctx, opts = {}) => trimSeasonPack(link, n, owned, { ctx, only: opts.only ?? null }), removePack: removeNewPack,
    reopenPack: (link, n, owned, ctx) => reopenPack(link, n, owned, { ctx, key: shows.showKey(pick.title) }),
    torrentsHere: async () => new Set((await qbit('/api/v2/torrents/info')).map((t) => t.hash.toLowerCase())),
    inOrder: ({ hash, existing }, n) => { if (!existing) orderEpisodes(hash, shows.showKey(pick.title), n); },
    log: (msg) => console.log(msg),
  });
}

let pickSizes = { at: 0, map: new Map() };
function pickSizeOf(key) {
  if (Date.now() - pickSizes.at > 30_000) {
    const map = new Map();
    for (const i of [...(libraryCache.all || []), ...(libraryCache.items || [])]) {
      const k = accounts.mediaKey(i.full);
      if (k && !map.has(k)) map.set(k, i.size || 0);
    }
    pickSizes = { at: Date.now(), map };
  }
  return pickSizes.map.get(key) ?? null;
}
const tvPicks = LIVE_TV_PICKS_GB > 0 && QBIT_URL && MEDIA_DIR && (TMDB_TOKEN || TMDB_KEY) ? createTvPicks({
  file: path.join(DATA_DIR, '.lilin-tv-picks.json'), capBytes: LIVE_TV_PICKS_GB * 1024 ** 3, reserveBytes: PICKS_RESERVE, parked: !LIVE_TV,
  tmdb: (endpoint, params) => tmdb(endpoint, params), filmOut,
  onServer: async () => {
    const out = new Set((await liveTv.items()).map((i) => i.titleKey).filter(Boolean));
    for (const t of await qbit('/api/v2/torrents/info')) {
      const f = shows.filmDownload(t.hash), sh = shows.showDownload(t.hash);
      if (f?.id) out.add(`movie:${f.id}`);
      if (sh?.id) out.add(`tv:${sh.id}`);
    }
    return out;
  },
  channelSizes: () => liveTv.sizes(),
  start: (pick, details) => startPickJob(pick, details),
  job: (id) => smart.smartJob(id),
  torrents: (hashes) => qbit(`/api/v2/torrents/info?hashes=${hashes.join('|')}`),
  sizeOf: pickSizeOf,
  held: (key) => accounts.holders(key).length > 0,
  lastWatched: () => { // once a round: when anyone last watched each video, and each show as a whole (cleanup.js groups)
    const { watched } = accounts.cleanupFacts();
    const byGroup = new Map();
    for (const [key, at] of watched) { const g = cleanup.groupOf(key); if (at > (byGroup.get(g) || 0)) byGroup.set(g, at); }
    return (key) => Math.max(watched.get(key) || 0, byGroup.get(cleanup.groupOf(key)) || 0);
  },
  forget: (key) => accounts.markDeleting(key),
  dropTorrent: async (hash) => {
    if (accounts.torrentClaimants(hash).length) return; // someone asked for it since: theirs
    await qbitRequest('/api/v2/torrents/delete', { method: 'POST', body: new URLSearchParams({ hashes: hash, deleteFiles: 'true' }) });
  },
  freeBytes: (type) => freeBytesFor(type),
  log: (msg) => console.log(msg),
}) : null;
if (tvPicks) {
  console.log(LIVE_TV ? `[tv-picks] on: up to ${LIVE_TV_PICKS_GB} GB of films and shows for the Live TV channels`
    : '[tv-picks] parked: nothing new is downloaded, and picks nobody watches or keeps leave');
  setTimeout(() => tvPicks.round(), 5 * 60 * 1000).unref();
  setInterval(() => tvPicks.round(), 3 * 3600 * 1000).unref();
}

async function claimFiles() {
  if (!MEDIA_DIR) return;
  const first = !accounts.migrated();
  let torrentContent = []; // where torrents still in qBittorrent keep their files
  if (QBIT_URL) {
    try {
      const torrents = await qbit('/api/v2/torrents/info');
      torrentContent = torrents.map((t) => t.content_path || path.join(t.save_path, t.name));
      await claimCompletedTorrents(torrents);
    } catch {
      return; // qBittorrent unreachable: can't tell downloads from hand-copied files, so wait
    }
  }
  const owner = accounts.ownerUser();
  if (!owner) return;
  await scanLibrary();
  const tracked = accounts.trackedKeys();
  let adopted = 0;
  for (const i of libraryCache.all || []) {
    const key = accounts.mediaKey(i.full);
    if (!key || tracked.has(key) || torrentContent.some((c) => isInside(i.full, c))) continue;
    if (!first && Date.now() - i.added < 10 * 60 * 1000) continue; // may still be being copied in
    accounts.addEntry(owner.id, key, 'existing');
    tracked.add(key);
    adopted++;
  }
  if (adopted) console.log(`[accounts] ${adopted} video${adopted === 1 ? '' : 's'} added to ${owner.name}’s library (kept)`);
  if (first) accounts.setMigrated();
}

// ---------- clean-up ----------
// Once an hour cleanup.js picks the downloads nobody has watched in a while (CLEANUP_* in .env, shows as a whole or
// only the episodes people are about to get to) and takes them out of every library; then the files go. A delete that fails (the file is playing) is
// tried again next round. Live TV picks that are done (tv-picks.js forget) go through the same queue.
const SYSTEM = { headers: { 'user-agent': 'Lilin' } }; // stands in for a request in the activity log
const cleanedUp = new Set(); // keys the clean-up took, so the log says why they went
let lastSweep = 0;
async function cleanupLibrary() {
  if (!MEDIA_DIR) return;
  if (Date.now() - lastSweep > 60 * 60 * 1000) {
    lastSweep = Date.now();
    const stale = cleanup.sweep(accounts, { run: true });
    for (const v of stale) cleanedUp.add(v.key);
    if (stale.length) {
      console.log(`[cleanup] ${stale.length} video${stale.length === 1 ? '' : 's'} nobody has watched in ${cleanup.rules().idleDays} days or is about to`);
      invalidateLibrary();
    }
    await parkFilms().catch((e) => console.warn(`[movie-park] ${e.message}`));
  }
  const pending = accounts.pendingDeletes();
  if (!pending.length) return;
  await scanLibrary();
  const byKey = new Map();
  for (const i of [...(libraryCache.all || []), ...(libraryCache.items || [])]) byKey.set(accounts.mediaKey(i.full), i); // the listed copy wins
  for (const key of pending) {
    const item = byKey.get(key);
    if (!item) { accounts.markGone(key); cleanedUp.delete(key); continue; }
    try {
      await deleteMedia(item.id, 'file');
      accounts.markGone(key);
      const swept = cleanedUp.delete(key); // the line says how long nobody watched it, by the rule it went by
      activity.record(SYSTEM, swept ? 'cleanup' : 'expire', titleOf(item.full), { user: 'Lilin', meta: swept ? { days: cleanup.rules().idleDays } : null });
    } catch (e) {
      console.warn(`[library] couldn’t delete ${item.file}: ${e.message} Trying again later.`);
    }
  }
}

// Films started and left for a day (movie-park.js): off the disk, each person's place kept for their Continue
// watching card. A film Lilin can't name (no TMDB id) stays: without one it couldn't be fetched again.
async function parkFilms() {
  const found = moviePark.sweep(accounts, { protects: (key) => watchRooms.protects(key) });
  if (!found.length) return;
  await scanLibrary();
  const byKey = new Map();
  for (const i of [...(libraryCache.all || []), ...(libraryCache.items || [])]) byKey.set(accounts.mediaKey(i.full), i);
  const items = found.map((f) => byKey.get(f.key)).filter(Boolean).map((i) => ({ ...i, mediaKey: accounts.mediaKey(i.full) }));
  const info = items.length ? await shows.filmInfo(items, tmdbOn() ? tmdb : null) : new Map();
  let parked = 0;
  for (const f of found) {
    const item = byKey.get(f.key);
    const film = item && info.get(item.id);
    if (!film?.tmdbId || film.movieAmbiguous) continue;
    if (watchRooms.protects(f.key) || load.watchingFile(item.full) || accounts.playedWithin(f.key, moviePark.rules().idleHours * 3600e3)
        || accounts.database().prepare("SELECT 1 FROM library WHERE media_key = ? AND source = 'existing'").get(f.key)) continue;
    moviePark.park(f, { tmdbId: Number(film.tmdbId), title: film.filmTitle || item.title, poster: film.poster, backdrop: film.backdrop });
    accounts.removeAll(f.key);
    accounts.markDeleting(f.key);
    cleanedUp.add(f.key);
    parked++;
    console.log(`[movie-park] ${film.filmTitle || item.title}: nobody played it for ${moviePark.rules().idleHours} h, off the disk (${f.places.length} place${f.places.length === 1 ? '' : 's'} kept)`);
  }
  if (parked) invalidateLibrary();
}

let libraryBusy = false;
let lastCleanup = 0;
async function libraryRound() {
  if (libraryBusy) return;
  libraryBusy = true;
  try {
    await claimFiles().catch((e) => console.warn(`[accounts] ${e.message}`));
    await stopSeeding();
    await unstickFinished();
    if (Date.now() - lastCleanup > 10 * 60 * 1000) {
      lastCleanup = Date.now();
      await cleanupLibrary().catch((e) => console.warn(`[cleanup] ${e.message}`));
    }
    if (MEDIA_DIR && mediaFreeTarget()) {
      await freeBytesFor('movie');
      const tv = downloadDestination(MEDIA_DIR, { mediaType: 'tv' });
      if (fs.existsSync(tv) && !sameDrive(MEDIA_DIR, tv)) await freeBytesFor('tv');
    }
  } finally {
    libraryBusy = false;
  }
}
setTimeout(libraryRound, 15_000);
setInterval(libraryRound, 60 * 1000);

// ---- scratch drive for unfinished downloads (scratch.js) ----
async function scratchFree(dir = SCRATCH_DIR) {
  await fs.promises.mkdir(dir, { recursive: true });
  const st = await fs.promises.statfs(dir);
  return Number(st.bavail) * Number(st.bsize);
}
// Free room for a conversion's temporary copy: free space minus other conversions' copies and the
// reserve, and minus what downloads still have to write when they share the drive.
const SCRATCH_START_ROOM = 25 * 1024 ** 3; // a new download starts on the scratch drive with this much to spare (after the reserve)
async function scratchRoom({ forDownloads = false } = {}) {
  if (forDownloads) {
    let pending = 0;
    for (const t of await qbit('/api/v2/torrents/info')) {
      if (usesScratch(t, SCRATCH_DIR) && Number(t.progress) < 1) pending += Number(t.amount_left) || 0;
    }
    return (await scratchFree()) - pending - (CONVERT_SHARES_SCRATCH ? converter.scratchReserved() : 0) - SCRATCH_RESERVE;
  }
  if (!CONVERT_SCRATCH_DIR) return 0;
  if (!CONVERT_SHARES_SCRATCH) return (await scratchFree(CONVERT_SCRATCH_DIR)) - converter.scratchReserved() - CONVERT_SCRATCH_RESERVE;
  let pending = 0;
  try {
    for (const t of await qbit('/api/v2/torrents/info')) {
      if (usesScratch(t, SCRATCH_DIR) && Number(t.progress) < 1) pending += Number(t.amount_left) || 0;
    }
  } catch { return 0; } // unknown: keep conversions on the media drive
  return (await scratchFree()) - pending - converter.scratchReserved() - SCRATCH_RESERVE;
}
let scratchBusy = false, scratchWarned = false;
// Moves asked of qBittorrent that it hasn't finished yet: hash -> { toScratch, at } (see scratchPlan).
const scratchMoves = new Map();
// Torrents re-added while their earlier files sit in the library (addDownloadNow): never moved to the scratch drive.
const keepOffScratch = new Set();
async function scratchRound() {
  if (!SCRATCH_DIR || !QBIT_URL || scratchBusy) return;
  scratchBusy = true;
  try {
    await fs.promises.mkdir(SCRATCH_DIR, { recursive: true });
    const torrents = await qbit('/api/v2/torrents/info');
    const byHash = new Map(torrents.map((t) => [t.hash, t]));
    for (const [hash, m] of scratchMoves) {
      const t = byHash.get(hash);
      if (!t || usesScratch(t, SCRATCH_DIR) === m.toScratch || Date.now() - m.at > 30 * 60 * 1000) scratchMoves.delete(hash);
    }
    const queuedTo = (toScratch) => new Set([...scratchMoves].filter(([, m]) => m.toScratch === toScratch).map(([h]) => h));
    const plan = scratchPlan({
      torrents: torrents.filter((t) => !keepOffScratch.has(t.hash)), arriving: queuedTo(true), leaving: queuedTo(false), scratchDir: SCRATCH_DIR, freeBytes: await scratchFree(),
      reserveBytes: SCRATCH_RESERVE, otherReserved: CONVERT_SHARES_SCRATCH ? converter.scratchReserved() : 0,
    });
    const move = async (hash, to) => {
      await qbitRequest('/api/v2/torrents/setDownloadPath', { method: 'POST', body: new URLSearchParams({ id: hash, path: to }) });
      scratchMoves.set(hash, { toScratch: Boolean(to), at: Date.now() });
      console.log(`[scratch] ${hash.slice(0, 8)}: unfinished data ${to ? `kept on ${to}` : 'moved back to the media drive (scratch drive low on space)'}`);
    };
    for (const hash of plan.toScratch) await move(hash, SCRATCH_DIR);
    for (const hash of plan.toMedia) await move(hash, '');
    if (plan.toScratch.length || plan.toMedia.length) torrentInventory.at = 0;
    scratchWarned = false;
  } catch (e) {
    if (!scratchWarned) console.warn(`[scratch] ${e.message}`);
    scratchWarned = true;
  } finally { scratchBusy = false; }
}
if (SCRATCH_DIR) {
  setInterval(scratchRound, 15000).unref();
  setTimeout(scratchRound, 5000).unref();
}

// ---------- finished downloads stuck in qBittorrent's move queue (move-queue.js) ----------
// qBittorrent moves finished downloads off the scratch drive one at a time. A small one stuck in line behind a big
// move is copied to its save path by Lilin, put in its people's libraries, then removed from qBittorrent with its
// scratch copy. hash -> { subtitleTargets, at }: subtitles asked for with it still find their videos afterwards.
const jumpedMoves = new Map();
const movingSince = new Map(), jumpFailed = new Map();
let jumpBusy = false;
async function devOf(p) { try { return (await fs.promises.stat(p)).dev; } catch { return null; } }
async function queueJumpRound() {
  if (!SCRATCH_DIR || !QBIT_URL || !MEDIA_DIR || jumpBusy) return;
  jumpBusy = true;
  let t = null;
  try {
    for (const [hash, j] of jumpedMoves) if (Date.now() - j.at > 6 * 3600_000) jumpedMoves.delete(hash);
    for (const [hash, at] of jumpFailed) if (Date.now() - at > 30 * 60_000) jumpFailed.delete(hash);
    const torrents = await qbit('/api/v2/torrents/info');
    noteMoving(movingSince, torrents);
    const moving = torrents.filter((x) => x.state === 'moving');
    if (moving.length < 2) return;
    // Which move qBittorrent is working on: its files are turning up at the save path.
    const started = new Set();
    for (const m of moving) {
      const files = await torrentFileMetadata(m, { fresh: true }).catch(() => []);
      if (files.some((f) => { try { return fs.existsSync(torrentFilePath(m, f)); } catch { return false; } })) started.add(m.hash);
    }
    t = queueJumpCandidate({ torrents, scratchDir: SCRATCH_DIR, since: movingSince, started,
      skip: new Set([...jumpFailed.keys(), ...[...upgrades.keys()], ...[...deletingDownloads]]) });
    if (!t) return;
    // Same drive: qBittorrent's move is a rename, nothing to gain.
    const [from, to] = await Promise.all([devOf(t.download_path), devOf(t.save_path)]);
    if (from == null || to == null || from === to) { jumpFailed.set(t.hash, Date.now()); return; }
    const files = (await torrentFileMetadata(t, { fresh: true })).filter((f) => f.priority !== 0 && f.progress >= 1);
    const pairs = files.map((f) => ({ f, src: torrentLivePath(t, f), dest: torrentFilePath(t, f) })).filter((p) => fileExists(p.src));
    if (!pairs.length || pairs.some((p) => fs.existsSync(p.dest))) { jumpFailed.set(t.hash, Date.now()); return; }
    console.log(`[move queue] "${t.name}" is waiting behind another move in qBittorrent: copying it to the library`);
    const temps = [];
    jumpCopy = { hash: t.hash, temps, total: pairs.reduce((n, p) => n + (Number(p.f.size) || 0), 0) };
    try {
      for (const p of pairs) {
        await fs.promises.mkdir(path.dirname(p.dest), { recursive: true });
        const tmp = path.join(path.dirname(p.dest), `.${path.basename(p.dest)}.lilin-move`);
        temps.push(tmp);
        await fs.promises.copyFile(p.src, tmp);
        if ((await fs.promises.stat(tmp)).size !== (await fs.promises.stat(p.src)).size) throw new Error(`${p.f.name}: copy came out the wrong size`);
      }
      // qBittorrent got to it after all while Lilin was copying: leave it to finish its own move.
      const [now] = await qbit(`/api/v2/torrents/info?hashes=${t.hash}`);
      if (!now || now.state !== 'moving' || pairs.some((p) => fs.existsSync(p.dest))) throw new Error('qBittorrent started moving it itself');
      for (let i = 0; i < pairs.length; i++) await fs.promises.rename(temps[i], pairs[i].dest);
    } catch (e) {
      for (const tmp of temps) await fs.promises.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
    // As if qBittorrent had moved it: finished, at its save path.
    const moved = { ...t, state: 'stoppedUP', download_path: '', content_path: path.join(t.save_path, path.relative(t.download_path, t.content_path)) };
    torrentFilesCache.delete(t.hash);
    await claimCompletedTorrents([moved]);
    const main = pairs.map((p) => p.dest).filter((d) => isVideo(d)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    const subtitleTargetsFor = main ? await subtitleTargets(moved, main).catch(() => null) : null;
    jumpedMoves.set(t.hash, { subtitleTargets: subtitleTargetsFor, at: Date.now() });
    await deleteDownload(t, false);
    // Its scratch copy: qBittorrent's queued move finds nothing left to move and drops the torrent.
    for (const p of pairs) await fs.promises.rm(p.src, { force: true }).catch(() => {});
    if (t.content_path && isInside(t.content_path, SCRATCH_DIR) && !samePath(t.content_path, SCRATCH_DIR)) {
      await fs.promises.rm(t.content_path, { recursive: true, force: true }).catch(() => {});
    }
    invalidateLibrary();
    console.log(`[move queue] "${t.name}" is in the library (copied ahead of qBittorrent's queue)`);
    setTimeout(checkSubtitleWants, 5000).unref();
  } catch (e) {
    if (t) { jumpFailed.set(t.hash, Date.now()); console.warn(`[move queue] couldn't copy "${t.name}" ahead: ${e.message}`); }
  } finally { jumpBusy = false; jumpCopy = null; }
}
if (SCRATCH_DIR) setInterval(queueJumpRound, 20_000).unref();

// What the move queue is doing, for the Downloads list: which download qBittorrent is copying and how far it is
// (libtorrent copies files in order, so everything before the last file at the save path is done), the ones
// waiting behind it, and how long until each is in the library at the speed the copy has been going.
let jumpCopy = null; // { hash, temps, total }: Lilin's own copy ahead of the queue
let moveCache = { at: 0, map: new Map() }, moveRate = 0;
const moveSamples = new Map(); // hash -> { at, bytes }
async function moveQueueStatus(torrents) {
  if (Date.now() - moveCache.at < 4000) return moveCache.map;
  const moving = torrents.filter((t) => t.state === 'moving');
  const started = new Set(), moved = new Map();
  for (const t of moving) {
    if (jumpCopy?.hash === t.hash) continue;
    const files = await torrentFileMetadata(t).catch(() => []);
    for (let k = files.length - 1; k >= 0; k--) {
      let st = null;
      try { st = await fs.promises.stat(torrentFilePath(t, files[k])); } catch { continue; }
      started.add(t.hash);
      moved.set(t.hash, files.slice(0, k).reduce((n, f) => n + (Number(f.size) || 0), 0) + Math.min(st.size, Number(files[k].size) || 0));
      break;
    }
  }
  const now = Date.now();
  for (const [hash, bytes] of moved) {
    const prev = moveSamples.get(hash);
    if (!prev || bytes < prev.bytes) { moveSamples.set(hash, { at: now, bytes }); continue; }
    if (now - prev.at < 10_000) continue;
    const rate = (bytes - prev.bytes) / ((now - prev.at) / 1000);
    if (rate > 0) moveRate = moveRate ? moveRate * 0.7 + rate * 0.3 : rate;
    moveSamples.set(hash, { at: now, bytes });
  }
  for (const hash of [...moveSamples.keys()]) if (!moved.has(hash)) moveSamples.delete(hash);
  const jumping = new Map();
  if (jumpCopy) {
    let done = 0;
    for (const tmp of jumpCopy.temps) { try { done += (await fs.promises.stat(tmp)).size; } catch { /* not started */ } }
    jumping.set(jumpCopy.hash, { done, total: jumpCopy.total });
  }
  const title = (t) => { const p = torrentIdentity(t.name); return p.title ? (p.season != null ? `${p.title} S${String(p.season).padStart(2, '0')}` : p.title) : t.name; };
  moveCache = { at: now, map: moveStatus({ moving, started, moved, rate: moveRate, jumping, title }) };
  return moveCache.map;
}

converter.startConverter({
  originalLanguage: (file) => originalLanguageOf(file, { wait: 5000 }),
  dataDir: DATA_DIR,
  cacheDir: CACHE_DIR,
  scratchDir: CONVERT_SCRATCH_DIR,
  scratchRoom,
  onSidecar: (srt) => subsync.markTrusted(srt), // extracted from the video: already in sync
  replaceable: (srt, opts) => subsync.replaceable(srt, opts),
  retire: (srt) => subsync.retire(srt),
  listCandidates: conversionCandidates,
  onConverted: () => { invalidateLibrary(); },
  // Originals someone is watching are deleted later (see removeOriginal).
  inUse: (file) => partialStreams.usesFile(file) || phoneStreams.usesFile(file),
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the other program or set PORT in .env.` : err);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  PORT = server.address().port;
  svtQueue?.start();
  console.log(`Lilin is running: http://localhost:${PORT} (version ${VERSION})`);
  console.log(`  Data:      ${DATA_DIR}`);
  // The signing key, the sign-in key, the accounts and what people do here are for Lilin's own account only (paths.js).
  const closed = closeSecrets();
  if (closed.length) console.log(`  Secrets:   ${closed.map((f) => path.basename(f)).join(', ')} could be read by other users of this machine; now only by the account Lilin runs as`);
  console.log(`  Cache:     ${CACHE_DIR}`);
  console.log(`  Accounts:  ${trust.mode === 'access-jwt' ? 'Cloudflare Access tokens verified' : `identity headers trusted from ${process.env.TRUSTED_PROXIES || '127.0.0.1, ::1'}`}; ${auth.store.count()} Lilin sign-in${auth.store.count() === 1 ? '' : 's'}`);
  console.log(`  Sign-in:   ${auth.mode === 'signin' ? 'required for everyone' : 'home network shares one account; visitors from the internet must sign in'}`);
  console.log(`  Search:    ${TMDB_TOKEN || TMDB_KEY ? 'ready' : 'off (add TMDB_TOKEN to .env)'}`);
  console.log(`  Library:   ${MEDIA_DIR || 'off (add MEDIA_DIR to .env)'}`);
  if (PREVIEW_DIR) console.log(`  Preview:   ${PREVIEW_DIR} (open /preview to try it, /preview/off to leave)`);
  else if (preview.previewProblem()) console.log(`  ! ${preview.previewProblem()}`);
  console.log(`  Downloads: ${QBIT_URL ? `${QBIT_URL}${REMOVE_FINISHED ? ', finished downloads removed (no seeding)' : ''}` : 'off (add QBIT_URL to .env)'}`);
  console.log(`  Torrents:  ${torrents.torrentsEnabled() ? 'search on (1337x + The Pirate Bay)' : 'off (TORRENTS=off)'}`);
  console.log(`  Subtitles: ${subtitles.subtitlesConfigured() ? 'OpenSubtitles on' : 'off (add OPENSUBTITLES_API_KEY to .env)'}${subsync.autoSyncEnabled() ? ', timing auto-fix on' : ''}`);
  console.log(`  TVs will stream from: http://${LAN_IP}:${PORT} (set SERVER_IP in .env if this is wrong)`);
  for (const w of checkConfig(process.env).filter((c) => c.level !== 'info')) console.warn(`  ! ${w.message}. ${w.fix}`);
});

// Docker and service managers stop Lilin with SIGTERM. Open live-update streams would keep
// server.close() waiting forever, so connections are closed too. qBittorrent keeps downloading;
// an interrupted conversion starts over on the next run.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    console.log(`Lilin stopping (${signal})`);
    server.close();
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 300).unref();
  });
}
