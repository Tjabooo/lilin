# How Lilin works

## Playback

The Library refreshes automatically while open and after downloads complete or leave the download list. Returning to the page on a phone refreshes it too; unchanged responses preserve the current cards, focus and scroll position.

Videos are streamed with HTTP range requests, so seeking works in every browser and on iOS. Watch progress is stored in the browser, and playback resumes where you left off.

## Conversion

The converter scans the library and finished downloads every two minutes. Any MKV, AVI, WebM, WMV, FLV, TS or MPEG file gets an MP4 copy next to it; once that exists, the library lists the copy instead. H.264 and HEVC video are copied without re-encoding; other codecs are re-encoded. Text subtitles are saved beside the copy as `.srt` files (some TVs refuse MP4s with many subtitle tracks) and image-based subtitles are dropped.

## Browser audio

The player’s **Audio** menu uses the tracks from the browser version actually being played, including any stereo copy conversion added. Browsers that expose a verifiable native audio-track mapping switch directly. Other browsers prepare a separate copy with the chosen audio in AAC and copied video, then switch at the current position while preserving pause, subtitles, volume and fullscreen. Failed preparation keeps the current audio available and offers **Retry**. Audio choices reset for each video. Automatic audio compatibility and timing fixes continue to work; the old manual **Audio out of sync** menu has been replaced.

Output files start with a stereo AAC track, followed by the original tracks, so browsers play them with sound and receivers still get surround. MP4 files downloaded as-is are never modified because qBittorrent may be seeding them; if their audio isn't browser-compatible, a fixed copy is written to `AUDIO_FIX_DIR` and served only to browsers. When you open such a file, it moves to the front of the queue and the player switches to the fixed copy when it's ready.

## Subtitle timing

Subtitles from OpenSubtitles are often made for a different release of the same film, so they can start a few seconds early or late, slowly drift when the release runs at a different frame rate (23.976 vs 25 fps), or be right only in parts because the other release is cut differently (a recap, a longer intro, ad breaks, an extra or missing scene). After a download, Lilin lines the file up in the background against the first of these it finds:

1. a subtitle track inside the video (or the MKV it was converted from), including the display/clear timings of PGS/DVD bitmap captions,
2. a subtitle file Lilin extracted from such a track,
3. subtitles that came with the release (`Subs/<video name>/*.srt`, or `Subs/*.srt` next to a single film),
4. the film's audio, by finding where people are talking.

For the audio, every 10 ms of the main track (the centre channel of a surround mix) is scored for how speech-like it is: loudness inside and outside the voice band, how much it flickers at syllable rate, how strongly it has a voice pitch, and how these change. The weights were fitted to when subtitles are on screen in English and Japanese films and series, and each measure is standardised within the film, so the language, the mix and the loudness don't matter.

The alignment then works in three steps:

1. **Overall match.** The subtitle lines and the reference become on/off signals and are compared at every offset up to ten minutes, for each common frame-rate ratio.
2. **Parts.** Every line picks its own shift from a 0.1 s grid within five minutes of that match. Consecutive lines keep the same shift unless switching gains clearly more than it costs (about ten well-placed lines' worth). The best choice for all lines together is found exactly by dynamic programming, and lines stay in their original order. A part must have at least eight lines and its shift must stand out on its own, otherwise it joins a neighbour. Each part is then refined to 5 ms. The likeliest frame rates are each tried, and they compete on the same measure, so a slow drift isn't mistaken for a staircase of splits.
3. **Check.** The re-timed file is compared with the reference at every other offset again. The fix is applied only when it clearly beats every alternative, otherwise the file is left alone.

Checking against a subtitle track takes about a second. Against the audio it takes roughly 10–20 seconds for a feature film. Hash matches from OpenSubtitles are checked as well, because uploads are often tagged with the wrong release.

The subtitle menu in the player shows the result and has **Undo timing fix**; the original is kept in `cache/subsync/`. **Fix timing** runs the check on demand for subtitles that weren't checked automatically. The **Subtitle offset** buttons (−1 s, −¼ s, +¼ s, +1 s) in the player's subtitle menu and in the TV remote move every line by hand; on a TV the new timing is sent over a moment after the last tap, restarting at the same spot. **Reset offset** puts the lines back. When a file is fixed in parts, the menu says how many. Lines that exist only in the other cut stay near the part they belong to.

Subtitle selection uses the original release's file hash when a converted copy is being played, prefers the matching BluRay/WEB/TV source, and checks episode numbers when choosing a file from a multi-file upload. Identified films are searched by TMDB ID. Existing automatic results (and earlier hash matches) are revisited once with the current engine when subtitles are opened; manual offsets and undone fixes are preserved. **Check timing again** is also available after an uncertain result. Bitmap timing requires the original file to still exist; it aligns text subtitles but does not turn subtitle pictures into text. A weak match is left unchanged.

## Browser copies of MP4s

Downloaded MP4s are never modified, since qBittorrent may still be seeding them. When one won't play in browsers, a browser copy is made in `cache/audio/` and played instead; TVs still get the original. That happens when the audio isn't AAC or MP3 or starts out of sync, and when the video won't play in Safari: HEVC labelled `hev1` (relabelled to `hvc1`, which is quick and keeps the quality), 10-bit H.264, AV1 or other codecs (re-encoded to H.264). Opening such a file in the player moves it to the front of the queue, and playback switches to the copy by itself when it's ready.

With `LIVE_BROWSER_STREAMS=1` no browser copies are made. A browser that says what it decodes gets a live HLS stream of such a file instead, from the same engine as the phone streams (`src/phone-stream.js`): when only the sound (or its timing) is the problem, the picture is copied as it is and the sound made live as stereo AAC, in fMP4 pieces cut at the MP4's own keyframes (read from its index, `src/mp4-keyframes.js`); when the picture won't play, H.264 is made live at up to 1080p on the GPU encoder. Watch Together members each get the stream their own browser needs, on the file's timeline.

HEVC episodes keep their HEVC video in the MP4 copy: that's lossless and quick, and TVs, iPhones, Safari and Chrome play it. Firefox (and browsers built on it, like Zen) can't, so those get an H.264 copy, which takes a minute or two per episode. When that happens, the next episodes of the show (`PREPARE_NEXT_EPISODES`, default 2) get their copies made in the background, so the next one starts right away.

## Download: what, not how

The details sheet of a film or show has one Download (smart-download.js, ranking in recommend.js). Preferences are set once in **Settings → Downloads**: a quality profile (Save Space: compact 1080p or 720p; Balanced, the default: good 1080p at sensible sizes; Best Quality: 4K when there is one), the largest download per film or episode, and an audio language. A fixed resolution chosen before profiles existed keeps working until a profile is picked.

- **Films**: already in your library, on the server (it joins your library) or downloading? Nothing new is queued. Otherwise the best match for the title and year is downloaded: 5+ seeders first, remuxes, burned-in subtitles, Dolby Vision without HDR10 and dubs in another language count against, and a release larger than your limit or the free space on the media disk (minus what queued downloads still need, minus 5 GB) is never chosen. Its extras (featurettes, interviews, trailers: folders the Library never lists) are switched off once its file list arrives. No suitable release: the sheet says why, with Try again.
- **Seasons**: TMDB's aired episodes minus what's already in the library, on the server or in qBittorrent. With three or more missing, a pack of exactly that season (never a multi-season or complete-series bundle) is added; once its file list arrives the episodes you already have are switched off (priority 0), as is everything that isn't an episode of that season (extras, creditless openings, other seasons, a spin-off or films in a complete collection), and episodes the pack turns out not to contain are fetched one by one. A pack with nothing new in it is removed again. Fewer missing, or no suitable pack: episode by episode (`SxxExx`, then `1x05` and known aliases like House / House MD, TV category then everywhere). A failed search is retried once; a release qBittorrent rejected isn't picked again for six hours. Episodes that can't be found are listed with **Retry unavailable**.
- **Episodes in order** (episode-order.js): for a season Lilin downloads, the next unfinished episode in a pack gets qBittorrent's top file priority, and separate episode torrents run one at a time (the rest show as Queued). A stalled episode lets the next one run alongside it (up to three). A finished episode is converted to MP4 straight away, even while the rest of its pack downloads. Pausing, resuming or removing one yourself takes it out of the order.
- **Advanced options** on a title: an exact resolution (finds nothing rather than another one) and the release list to pick from yourself.

## Save for later and Follow

Every title sheet has **Save** (films and shows) and **Follow** (shows) (watchlist.js on the server, public/watchlist.js on the page; tables `watchlist` and `follow_episodes` in `.lilin.db`). Saved titles are a row at the top of Discover. A background round every 10 minutes checks what's due, one title at a time, and downloads with the same Download command as the button, as that person and with their quality settings. Automatic downloads need download rights.

- **Films**: a film that's already out when it's added downloads right away. A saved film that isn't out yet waits for its release. The expected date is the earliest digital or disc release on TMDB, else the first release date. Before that it's checked once a day; afterwards the Download command runs (it never takes a cam), and when nothing suitable is out yet it tries again after 1, 2, 4, 8 and 12 hours, then daily. Once a download starts (or the film is already here) it's done.
- **Shows**: following starts after the last episode that had aired when you followed (or switched automatic downloads on), so nothing older downloads by itself. Every 3 hours the show's newest aired episodes are added to a per-episode list and fetched with the Download command for exactly those episodes (it skips episodes in your library, on the server or already downloading). A missing episode is retried with the same pauses and reported as not found 14 days after it aired. Episodes that downloaded this way show a **New** badge on the show's Library card until you open the show.
- **Coming up** (Library): the next episode of each followed show and the release date of each saved film that isn't out yet, soonest first.

## Coming soon

Discover's **Coming soon** (src/coming-soon.js on the server, public/coming-soon.js on the page) lists films and shows that come out in the next 120 days: one row on the All tab right after *New episodes this week* (films only on the Films tab, shows only on the Shows tab) and a full page behind *See all*, grouped by this week, next week and month, with All / Films / Shows.

- **Films**: the cinema date in `TMDB_REGION` (else the country in `TMDB_LANG`) while it's ahead, else the earliest cinema date anywhere; once the cinema run has started, the digital or disc date. A film Lilin can already get (`filmOut` in watchlist.js) or one in cinemas with no home release date yet isn't listed. Candidates come from TMDB's `/discover/movie` (cinema in the region, cinema anywhere, digital/disc anywhere), each checked against its own `release_dates`.
- **Shows**: new series from `/discover/tv` by first air date, and new seasons of running shows (shows with an episode in the window whose `next_episode_to_air` is an episode 1, or with a dated season that hasn't started). News, reality, soap and talk shows are left out.
- **Ranking**: `hype = ln(1 + popularity) / ln(1 + reference)` with a reference per kind (films 60, new series 8, new seasons 80: TMDB popularity runs on very different scales), `closeness = 0.5 ^ (days / 30)`, score `hype³ × closeness`. Hype under 0.5 is demoted (×0.2), under 0.35 left out, as are titles without a poster. Tests: tests/coming-soon.test.mjs.
- The lists are built in the background (first ~20 s after start, then every 3 hours; ~200 TMDB calls, release dates cached 12 hours) and the home row is skipped while the first build is still running. Thumbs-down titles are hidden like on the rest of Discover. Each card has one-tap **Save** (films; with automatic downloads on when you may download) or **Follow** (shows) through `/api/watchlist`. The TV apps get the row through `/api/discover/home` and its pages through `/api/discover/list?key=coming-soon`; every item carries `soon: { date, kind: cinema|digital|disc|premiere|season, season?, local? }`.

## Download to phone

**To phone** on a film, the phone button on an episode row and **Season to phone** open a sheet with three choices (src/travel.js on the server, public/travel.js on the page; table `travel` in `.lilin.db`): **Small** (480p, H.264 ~900 kbps, AAC 96k), **Standard** (720p, ~2.2 Mbps, AAC 128k) and **Full quality** (the file as it is, or its MP4 copy, downloaded straight away). Small and Standard are made on request: one ffmpeg at a time below normal priority, NVENC with hardware decoding when the GPU has it, then NVENC alone, then x264. The copy never upscales, has square pixels, carries the default audio track plus up to two other languages (no commentaries) as stereo AAC, and every subtitle saved beside the video as a `mov_text` track (rewritten as UTF-8 first), with the index at the front (`+faststart`). HDR (PQ or HLG) is tone-mapped to SDR BT.709 (zscale + Hable) when the ffmpeg build has zscale.

Copies live in `cache/travel/<key>.mp4`, where the key covers the source path, size and modification time, the size choice and an encode version, so a replaced file gets a fresh copy and two people asking for the same thing share one file. Each person's list remembers what they asked for and when they last downloaded it; a request untouched for `TRAVEL_KEEP_DAYS` (7) is dropped, and a copy nobody's list points at is deleted. `TRAVEL_MAX_GB` (50) caps the folder: before a copy is made, copies everyone already downloaded go first, oldest request first; if it still doesn't fit, the copy fails with a message. Downloads are served with `Content-Disposition: attachment` and range support, only to people whose list holds that copy. Unfinished copies are queued again after a restart. Finished copies notify the people waiting for them (*Downloads ready*), and the notification opens **For your phone** in the Library.

## Moods

Discover's **Moods** row (`src/vibes.js` on the server, `public/vibes.js` + `vibes.css` on the page) lists about 28 hand-made moods. Each is data: English and Swedish names and a one-line blurb, two colours and a glyph for its tile, and a few TMDB `/discover` queries (keyword IDs, genres to want and to leave out, release years, original language) with a rating and vote-count floor, plus 6 to 17 hand-picked anchor titles. A query marked `boost` only lifts titles the other queries found (tone keywords like *suspenseful* are too broad to find titles on their own), and `skip` leaves out titles that match the filters but not the feeling. `months` limits a mood to part of the year.

A mood's titles are pooled once per language and kept for 6 hours: two pages of each query (sorted by vote count, adult titles excluded, nothing unreleased), the anchors, scored by a vote-weighted rating plus a little for being well known, more for being found by several queries, most for being an anchor; the best 120 are kept. The page orders that pool itself with a seeded shake of the scores (the seed is the day, or a new one on **Shuffle**), titles in your library first, and filters films and shows without asking the server again. Titles you gave a thumbs down are left out, as everywhere on Discover.

The IDs are checked against TMDB by `TMDB_TOKEN=… node tools/vibes-check.mjs [mood …]`, which also lists what a mood finds, so a change can be judged by eye before it ships.

## Quote search

Search's **Lines** group (src/quote-search.js on the server, public/quote-search.js + quote-search.css on the page) finds the films and episodes on the server where a line is said.

- **The index** is its own SQLite file, `CACHE_DIR/lines.db` (FTS5, `unicode61 remove_diacritics 2`): a `sources` row per video and language (which `.srt`, its size and modification time) and a `cues` row per subtitle line (start, end, text), with an external-content FTS table over the text. It's a cache: deleting it (or a new `VERSION` in the code) rebuilds it from the files. Languages: English, Swedish and every person's default subtitle and app language (a remux can carry twenty subtitle tracks). Per video and language it reads `<name>.<lang>.srt` (what the player shows, so the timing is the corrected one), else a full one like `.en.sdh.srt`, a forced or AI-made one only when that's all there is. English goes through the same OCR clean-up as the player's subtitles. Lines that are only a sound (`[door slams]`, `♪`) are left out; a two-line subtitle split into two cues with the same timing is one line.
- **Keeping up**: a background round 90 s after start and then every 15 minutes walks the server's library (one version per title), reads only subtitle files whose path, size or modification time changed, one at a time with 100 ms in between, and forgets videos and subtitles that are gone. A library that shrank to under half of what's indexed (a drive or qBittorrent away) forgets nothing that round.
- **A search** reads up to 800 matching lines for the phrase (the last word as a prefix, so it finds while you type), then, when that found fewer than 20 videos, for all the words in any order. Each line is scored in JS: the exact phrase 3, the phrase with a half-typed last word 2.6, all the words 1.5, plus up to 0.6 for how much of the line the quote is, plus 0.4 / 0.2 for the viewer's subtitle language / app language. Each video keeps its best language; its score is its best line plus a little for saying it several times. Up to 20 videos, each with its best line, the lines just before and after (within 8 s), and up to 8 times it's said.
- **On the page** the group sits above the titles when what's typed reads like a quote (two words or more and no title on the server by that name), below them otherwise, and isn't there when nothing matches. Three rows show; **Show N more** adds the rest. Each row has the frame (the Continue watching still, `/api/media/lib/<id>/still`, asked for once the row is on screen; the title's picture when there's none), the line with its neighbours, and **Also at** chips for the other times. A tap adds the video to your library if it isn't there and opens the player 3 s before the line; search stays open underneath.

## Stay for the credits

Films with a scene during or after the closing credits say so (src/stinger.js on the server, public/stinger.js + stinger.css on the page, tv/rust/src/stinger.rs in the TV apps).

- **Where it comes from**: TMDB tags those films with two keywords, `duringcreditsstinger` (179431) and `aftercreditsstinger` (179430). The title page's TMDB call (`/api/title/movie/<id>/page`, cached 12 h) asks for the film's keywords too and answers `stinger: 'during' | 'after' | 'both' | null`. Shows always get `null`: their keywords describe the whole show, not the episode that has a scene. No keyword means nobody tagged the film, so nothing is said at all (never "no scene").
- **Film page**: one quiet line under the description ("Scene after the credits"). The TV apps' film page puts it under the facts line.
- **Pause screen**: the same line under the synopsis (web and TV).
- **Credits card**: "Stay: there's a scene after the credits" above the song, and the card now shows for a film with a scene even when no song was found. 20 seconds into the credits the picture comes back full size by itself (worked out from the playback time, so seeking back to the credits start shows the card again), so the scene isn't watched in a corner. The card still needs a credits start (a chapter or the subtitle guess); without one nothing shows at the end.
- **Watch Together**: there's no credits card in a room, so the room panel shows the stay line under its status, and when the credits start a banner over the picture says it for 15 seconds. Each member's own player works it out from the same title page answer and credits start, so everyone sees it at the same moment without anything new in the room's messages.

## Filler guide

Long anime's filler, mixed canon/filler and canon episodes come from [Anime Filler List](https://www.animefillerlist.com) (src/filler.js on the server, public/filler.js + filler.css on the page, `CACHE_DIR/filler.json`; `FILLER_GUIDE=off` turns it off).

- **Matching**: an anime's names (TMDB's and AniList's, from its anime context in anime.js) are matched against the site's show index (`/shows`, read weekly): the name, the Japanese name in brackets, and a year in brackets only for the show from that year. At most three pages are read, and a page only counts when its heading names the same show (the index has a few links to the wrong page) and its list isn't far longer than TMDB's episode count.
- **Reading**: the page's episode table gives one kind per episode, counted from the very first (`manga_canon` and `anime_canon` are canon, `mixed_canon/filler` mixed, `filler` filler). That's anime.js's absolute count, so the spans land on TMDB's seasons and episode numbers, including shows that number on across seasons (One Piece). Episodes the list doesn't have yet carry nothing. One request at a time, 1.5 s apart, only for anime in someone's library (in the background, from the library listing) or a title page someone opens. Airing shows are read again weekly, finished ones every 60 days; a show the site doesn't have is asked about again after a week, and when the site doesn't answer nothing is stored and it waits an hour.
- **Where it shows**: library shows carry `fillerGuide: { filler: [[season, from, to]], mixed: [[season, from, to]], url }`. Episode rows get a quiet **Filler** or **Mixed** tag (web and TV), and the web's season line says how many it has ("Filler guide · 5 filler · 2 mixed", the words linking to the source page) with the **Skip filler** switch.
- **Skip filler** (`skipFiller: 'play' | 'skip'` in `/api/me`, per person): Up next (player, Play on TV remote, TV apps) passes over filler episodes, whether they're here or not, and the first one after them has to be here (a missing canon episode is still never skipped). It moves into the next season only where TMDB says the season ends. The card's line says "Skipping 3 filler episodes". Continue watching's next card does the same. Mixed episodes always play.

## Still watching? and You dozed off

People fall asleep with Next episode autoplay on. Two things look after that (src/doze.js on the server, public/doze.js + doze.css on the page).

- **Who is there**: the web player counts the episodes its countdown started since the last key, click, tap or mouse move over the player. An episode started that way with nothing touched since is saved with `auto: true`, and the server doesn't mark it finished (that rule is older; 90 % in still finishes everything else). The episode a person started stays theirs when its own countdown fires. Every save also says where the last input was: `touch: { pos, ago }` (the video position then, and how many seconds ago).
- **Still watching?**: after 2, 3 (the default) or 4 episodes in a row started that way (`stillWatching` in each person's settings; `0` = never ask), the next countdown waits behind a card over the whole player: Keep watching / Stop for now. Nobody answers for a minute: the player pauses, leaves fullscreen and dims, and what it saves from then on carries `rest: 'asked'` (`rest: 'timer'` when the sleep timer paused it). Never in Watch Together, where Up next doesn't count down.
- **The chain**: per person and show the server keeps where they last pressed something (`touch`) and, once autoplay takes over, a frozen copy of it (`anchor`) with the episodes chained after it (`chain`, each with the watch time it logged). A touch ends the chain; playing an episode outside it by hand, watching one of its episodes through in a later sitting, or ticking its episodes by hand drops it. One JSON row per person and show in table `doze`; rows without a chain go after two days, unanswered offers after two weeks.
- **The offer** (`GET /api/me/progress` → `doze.offers`): only when it looks like sleep: nobody answered the card, the sleep timer paused long after the last input, or at least one whole episode played with nothing touched. Not while the chain still plays somewhere. The Continue watching card, the show page and the first half minute in the player say "You may have fallen asleep in S01 E05 around 23:40. Go back to there?".
- **Go back** (`POST /api/me/doze { key, answer: 'back' }`): the chained episodes' resume points go (every version), the watch time they logged is taken back out of `watch_log` (rows left with nothing are deleted, so the diary and Wrapped don't keep them), finishes since the last input are undone (the dozed-off episode too), and the show's resume point is set 15 s before that input. Activity gets a `rewind` line. Other devices drop their own local resume points for those videos (`doze.undone`). **I watched them** (`answer: 'keep'`): the chained episodes that played through are marked finished at the time they ended.
- **The TV apps** send only `auto`: their chains are kept the same way, but without a position going back lands on the first chained episode.
- **Ghost pages**: a page that said goodbye (`pagehide`) but lives on and keeps playing with nobody touching it saves nothing more, so an episode can't get finished by a tab that was left.

## Episode ratings

A show's page has an **Episode ratings** fold just above More details (src/episode-ratings.js on the server, public/episode-ratings.js + episode-ratings.css on the page): seasons as rows, episodes as columns, each cell TMDB's average score for that episode.

- **Data**: `GET /api/tv/<id>/ratings` reads the show (`/tv/<id>`) and each numbered season's details (`/tv/<id>/season/<n>`, four at a time) through `cachedTmdb` with the same 6-hour lifetime and keys as the episode list, so it adds no store of its own and opening the grid after browsing the episodes costs no new TMDB requests. Specials are left out. An episode needs 5 votes (`MIN_VOTES`) before its score counts (small shows often have 0 or 1; anime around 6 to 14; big shows hundreds); fewer, or not aired yet, gives `rating: null`. Scores are rounded to one decimal on the server, so a cell's colour always matches its number. At most 60 seasons and 2000 cells (daily soaps stop there, with `partial: true`); a season TMDB fails on is left out the same way, and only all of them failing is an error.
- **Fold**: closed, and nothing is fetched until someone opens it, since a standout score can give something away. Like More details, opening it on three shows makes it start open on that device (its own count, `lilin:ratings-opens:<user>`), and closing one that opened by itself sets the count back. Shows with fewer than 3 or more than 2000 episodes (from the season list the episode list already has) get no fold.
- **Cells**: a diverging scale, pink below and green above a neutral 7.5–7.9 (where most good episodes on TMDB sit): <6, 6, 7, 7.5, 8, 8.5, 9+. Each arm is one hue with lightness stepping away from the middle (checked for colour-blind separation and contrast), with its own steps for dark and light themes, and the score is always written in the cell. A corner dot marks episodes on the server (anyone's copy), a bar along the bottom episodes you've watched. Blank cells have too few votes; dashed ones haven't aired. Row labels show the season and its average over rated episodes; the episode-number header is left out when a season doesn't start at 1 (anime numbered across seasons).
- **Pressing a cell** switches the episode list to that season (`showEpisode` on its section), scrolls the episode into view and lights it for a moment, waiting for the row when the season's episodes are still loading. Arrow keys move between cells (one Tab stop for the grid), Home and End go to a season's ends.

## Spoiler shield

In a show you've started, episodes past your next one keep their picture and description hidden until you get there (public/spoilers.js + spoilers.css; no server part beyond the setting). Everything is decided on the page from what it already has: your finished episodes (`seen`, `finished` from `GET /api/me/progress`), the episodes you're partway through and the seasons' lengths.

- **The line** (`shieldFor`): everything up to the furthest regular-season episode you've finished shows; the one after it (`nextAfter`: the next number, or the next season's first after a finale, passing over filler when Skip filler is on) is your next episode and stays fully visible; an episode you're partway through shows too; everything later is hidden. A show with nothing watched hides nothing, and specials never are. A file holding two episodes counts both. When a season's length isn't known yet, the next season's first episode stays hidden until it is.
- **Where**: the episode list (picture blurred from TMDB's smallest size so the sharp one isn't fetched, a "Hidden until you get there" note in the description's place with the same height, guest credits left out), the Episode ratings grid's labels (names only, and only at the "names too" level), quote-search results (the line, the frame and the other times), and Continue watching / Up next when they'd show an episode past your next one (a gap in what's on the server).
- **Showing one**: the first press on a hidden picture or note shows that episode instead of playing it; the next press plays. Kept for the visit in `sessionStorage` (`lilin:spoilers-shown`).
- **Setting** (Settings → Watching, per account, `spoilers`): `off` (the default since 2026-12-25), `on` pictures and descriptions, `titles` episode names too. Reviews' own "Contains spoilers" mark is separate and untouched.

## Last time

Coming back to a show or a half-watched film after 10 days or more, a card says where you were before it plays (src/previously.js on the server, public/previously.js + spoilers.css on the page): the last episode you watched, TMDB's description of it and the last lines you heard.

- **`GET /api/me/previously?key=tv:<id>`** (a show) or **`?ref=m:<media key>`** (a film by its resume point), for the signed-in person only. A show's answer comes from their own watch log: the episode touched last that they're partway through (a resume point at least a minute in) or finished; a few seconds of the next one don't count.
- **Lines**: read from the subtitle file saved beside the video (their subtitle language, the app's, English, then whatever is there), cleaned like the player's, with songs, signs in the picture, sounds and subtitle makers' credits left out. Up to four lines that had come up before the stop, oldest first, all within one scene (120 s apart at most). Never one from after the stop: partway through, the stop is the resume point; a finished video's resume point is deleted, so the progress save that ends it first keeps where they were (`watch_stops` in `.lilin.db`, one row per person and video); finished before that table existed, the limit is the smaller of 90 % of the subtitles' length and the time they really spent on it; marked as watched by hand and never played, there are no lines.
- **On the page**: pressing Play / Continue (`openPlayer` with no options) on the episode a show's Play would start, or on a film left partway, asks first (at most 2.5 s, else it just plays) and opens the card as a sheet with Continue and Not now; a title page shows the same as a card under its buttons with Continue and Skip. Once per title and visit. Settings → Watching turns it off (`recap`).

## Library screensaver

The TV apps (Samsung and Android TV) turn into a slow slideshow when a menu sits idle (src/screensaver.js on the server, tv/rust/src/screens/screensaver.rs in the app).

- **When**: every key press, and every change of the screen on top, starts the wait over (`cx.idle.from`; one app timer checks, so keys cost nothing). When the wait is up and the screen on top is a menu (`idle_ok`: Discover, Documentaries, grids, Search, title and show pages, SVT Play, the Live TV guide), the screensaver is pushed. The player, its pause screen, the Live TV channel player, Getting ready, sign-in and Who's watching? never get it. The wait is per TV (localStorage `lilin:tv-screensaver`: `off`, `5` or `15` minutes, 5 when unset), set under **Who's watching? → Settings**, which also has **Try it now**.
- **Deck**: `GET /api/tv/screensaver` gives up to 40 slides `{ key, type, tmdbId, title, year, backdrop, poster, line? }` from the person's library and the rest of the server (never whose copy it is). Only titles with a TMDB id and a backdrop. `line` is `{ kind: 'pick', name }` (the most recent thumbs up from someone else), `{ kind: 'added', at }` (came into your library in the last 6 days) or `{ kind: 'episode', at }` (a show you already had got an episode in that time). Picks follow the title page's Liked by: restricted people see none, nobody sees a restricted person's, and someone who hides the title from their profile isn't named. Titles you gave a thumbs down are left out. Slides with a line and plain ones take turns (newest arrivals first); plain ones are two of yours for each one only on the server.
- **Slides**: each title's logo and textless backdrop come from the title page call (`/api/title/<type>/<id>/page`, cached 12 h), asked one slide ahead; the library's backdrop stands in when there is none. A slide goes up only once its picture (and logo) is in, then stays 20 s and crossfades over 2.4 s; a still slide draws nothing, and the clock asks for a frame once a minute. The TV writes the line in its own time zone and language ("Added yesterday", "ebi's pick"); without a line it shows the year. The logo block (bottom left) and the clock (bottom right) sit at a different spot within about ±56 × ±30 px on every slide, so nothing stays put on an OLED. With nothing to show, the clock alone wanders over a black screen.
- **Keys**: OK opens the title's page in place of the screensaver; any other key closes it, and the screen under it is left as it was (`passive`: no reload). It also closes when the app goes to the background.

## Shows in the library

Films and shows appear as poster cards, separated into Films and Shows inside each library section. Film posters, backdrops and descriptions come from TMDB, matched by title and year and cached in `.lilin-shows.json` (30 days for matches, one day for misses); unavailable artwork falls back to the title.

Episodes are recognised from `S01E05`, `S01E01E02`, `1x05` and `Season 1 Episode 5` in the file name. A file named only `S02E05.mkv` takes the show's name from its folder (`The Bear (2022)/Season 2/`). Episodes are grouped into one show when their names match loosely (case, punctuation and a leading "The" are ignored) or when TMDB resolves them to the same show, so episodes from different releases end up together. TMDB supplies the show's and each season's poster and the episode names; lookups are cached in `.lilin-shows.json` (found shows for 30 days, refreshed weekly for new seasons; unknown names are retried daily). Without TMDB, shows are still grouped by name.

## Finished downloads

With `QBIT_REMOVE_FINISHED=on` (the default), a finished download is removed from qBittorrent within a minute, with its files kept, so it never seeds. Categorized downloads go into `MEDIA_DIR/Movies` or `MEDIA_DIR/TV` (unclassified ones use qBittorrent's default, ideally `MEDIA_DIR/Downloads`), so the video stays in the Library and gets its MP4 copy as usual. A download still waiting for subtitles requested with it is stopped first and removed once they're fetched (at most 2 hours later). Downloads saved outside `MEDIA_DIR` are only stopped, so they stay accessible from Library transfer details. A download that **Upgrade quality** is still swapping old episodes for is stopped and removed once every old episode is replaced. A download that sits at 100 % for 15 minutes without finishing (its last piece never verified) has its files checked by qBittorrent, at most every 6 hours. Give a torrent the tag `seed` in qBittorrent to keep it seeding. Once a download is removed, its files count as ordinary library files, so `CONVERT_DELETE_ORIGINAL=on` applies to them.

## Accounts

There's no separate login. Cloudflare Access adds the signed-in email to every request (`Cf-Access-Authenticated-User-Email`) and that email is the account; one is created the first time someone opens Lilin. The header is only believed from a trusted proxy or with a verified Access token (see [remote-access.md](remote-access.md#how-accounts-work)). Visits on the home network carry no email and share a "Home network" account. Accounts live in `.lilin.db`, a SQLite database (Node's built-in `node:sqlite`, so still no dependencies): people and their settings, what's in each library, who started each download, and watch progress.

- **One file, many libraries.** A video exists once on disk. "Add to my library" adds it to your list; nothing is copied or downloaded again. A video's identity is its path in `MEDIA_DIR` without the extension, so the MP4 copy and the original count as the same video.
- **Whose download.** Torrents added through Lilin get the qBittorrent tag `lilin-u<id>` (and a magnet's infohash is recorded). When one finishes, its videos go into that person's library, before the no-seeding cleanup removes the torrent. Torrents added straight in qBittorrent count as the owner's (the first address in `ADMIN_EMAILS`). A whole-season download puts episodes that are already on the server into your library instead of downloading them again.
- **Already there.** On the first start with accounts, every video already on the server goes into the owner's library as `existing`, so the clean-up never deletes what was there. Videos copied into `MEDIA_DIR` by hand later are treated the same way.
- **Clean-up.** Once an hour Lilin deletes downloads that are over a month old and that nobody has watched in the last 30 days (`src/cleanup.js`). "Watched" means anyone saved a position in it or had watch time on it; a show counts as one, so its episodes stay while anyone watches any episode. The video leaves every library and the file goes (with its MP4 copy and subtitles); a file that's playing is retried later. Videos that were already on the server (above) are never cleaned up. `node src/cleanup.js` lists what would go now; `--run` does it straight away. `CLEANUP_MIN_AGE_DAYS` and `CLEANUP_IDLE_DAYS` change the two 30s, and `CLEANUP_UNOPENED_EPISODES=1` lets a watched show's unopened episodes go when they're beyond every viewer's next few.
- **Deleting** takes a video out of your library; the file is only deleted when nobody else has it. The owner can also delete it for everyone.
- **Privacy.** People only see their own library and downloads. Search tells them a title is on the server, not whose it is. The owner's Settings tab lists everyone with how much they have.
- **Restrict.** The owner can mark a person **Restrict** in Settings → People (`users.restricted`; never the owner). A restricted person keeps Watch Together (rooms, Live TV and room chat) but no other social features: they don't see who else liked a title and nobody sees their likes (counts stay), they have no friends list and can't be found in it, they aren't offered as a Watch Together invitee and can't send notification invites, and nobody can send them a moment. They share and receive by copying links only. Code reads it through `isRestricted(user)` and `restrictedIds()` in `src/accounts.js`.
- **Staying signed in.** How long a sign-in lasts is Cloudflare's setting: Zero Trust → Access → Applications → your Lilin app → **Session duration** (24 hours by default; up to a month). If a sign-in runs out while Lilin is open, it says so and signs back in with one tap.

## Activity

The name chosen in **Settings → Profile** is the default person label in Activity, the access list, download ownership and Watch Together. Activity resolves names when read, so a profile rename also updates older events; email addresses remain searchable and are shown secondarily in the owner's People/access lists. Active watch rooms receive profile-name changes immediately and refresh them on heartbeat/rejoin.

City and country appear beside the OS/browser for people and events, using Cloudflare's `CF-IPCity` and `CF-IPCountry` headers. In the domain's Cloudflare dashboard, go to **Rules → Settings → Managed Transforms** and enable **Add visitor location headers**. Location is approximate (VPNs and mobile carriers can change it), not GPS. No external IP lookup service is called. Old events and direct LAN visits have no inferred location; country-only headers still show the country.

The **Activity** tab shows who has been using Lilin and what they did: downloads started, films watched in the browser, casts to TVs, subtitles fetched and deletions. People are identified by the email they log in to Cloudflare Access with, plus the device and browser; visits through the server's local address show up as "Home network". The tab is only shown to the emails listed in `ADMIN_EMAILS`, and only through the Cloudflare address, since local visits have no email. The last 2,000 entries are kept in `.lilin-activity.jsonl`. Logins themselves (who signed in, when, from where) are in the Cloudflare Zero Trust dashboard under **Logs → Access**.

## Deletion

Deleting a video that belongs to a torrent removes it through qBittorrent, so the torrent stops seeding and no "missing files" errors appear. For multi-file torrents you can delete a single episode (qBittorrent is told not to download it again) or the whole torrent. The MP4 copy, subtitles and audio-fixed copy are deleted too, as are any empty folders left behind.

## What's new

After an update, everyone sees a short **What's new** sheet once, the next time they open Lilin or come back to an open page. The notes are written by hand in `whats-new.json` at the app root, newest first, in plain language for the people who use Lilin (CHANGELOG.md stays the technical record for whoever runs the server):

```json
[{ "id": "2026-11-05", "date": "2026-11-05", "title": "Fresh this week",
   "items": [{ "title": "Skip intro", "text": "A button skips the opening titles." },
             { "title": "Server tool", "text": "Only the owner sees this one.", "audience": "owner" }] }]
```

Each person's settings remember the newest update they've closed (`seenUpdate`). Someone who has never closed one sees only the updates dated on or after the day they joined, so newcomers aren't shown the whole history. At most the three newest unseen updates are shown. The sheet waits while a video is playing or another sheet is open. A page that was left open through an update (the web app's files changed since it loaded) offers **Reload to update**. Settings → What's new lists every update. The file is re-read when it changes, so a note can be fixed without a restart. Each new update is also sent once as a notification (*Lilin updates*, see Notifications).

## Notifications

Lilin can notify people's phones and computers through **Web Push**, with no dependencies and no third-party account: the server signs each message with its own VAPID key (ES256, RFC 8292) and encrypts it for the device (aes128gcm, RFC 8291), all with `node:crypto`. The key pair is made on first start and kept with the devices in `.lilin-push.json` (mode 600) in `DATA_DIR`; deleting that file means everyone turns notifications on again. `public/sw.js` is a service worker that only shows notifications and opens Lilin when one is tapped (an open Lilin handles the link without reloading); it caches nothing. `manifest.webmanifest` and the icons let phones install Lilin to the Home Screen.

People turn it on per device in **Settings → Notifications** and switch each kind on or off for all their devices:

| Kind | Setting | Sent when |
| --- | --- | --- |
| Downloads ready | `pushDownload` | Something you downloaded (or asked for) landed in your library; a season pack's episodes replace each other's notification |
| New episodes | `pushEpisode` | A show you follow got an episode downloaded for you, or an episode of a show in your library was downloaded by someone else; once per episode. Nothing about shows or films that aren't in your library |
| Watch Together invites | `pushWatch` | Someone in a room taps **Invite** and picks you; opens the room's join screen. Also Pick together: an invite to a pick (`/?pick=<id>`), a match while you're away from it, and a room someone started from a match. Off: you aren't offered as an invitee |
| Moments | `pushShare` | A friend sent you a moment and it's ready to watch; opens and plays it (`/?moment=<id>`) |
| Friends | `pushFriend` | Someone asks to be your friend, or says yes to your request; opens Settings → Friends (`/?friends=1`) |
| Watching with a friend | `pushPact` | A friend asks to watch a show with you, says yes to your ask, or finished an episode you haven't seen yet ("is waiting for you": once a day per show and friend, never between 23:00 and 09:00); opens the show's page (`/?pact=<id>`) |
| Lilin updates | `pushUpdate` | A new update in `whats-new.json` that you haven't read yet: its title, a short summary and *Tap to read more*, which opens its notes (`/?update=<id>`). Sent once per update (`.lilin-update-pushes.json` in `DATA_DIR`), only for updates dated today or yesterday, after the file has sat unchanged for 90 s; several at once become one notification |

Push endpoints must belong to a known push service (Google FCM, Mozilla, Apple, Windows), so a subscription can't make the server POST to an address on your network. A device the push service reports as gone (404/410) is removed. On iPhone and iPad, Apple allows web notifications only for Home Screen apps (iOS 16.4+), which Settings explains. A server reached only over plain `http://` (not localhost) can't use notifications: browsers require https.

## Friends

Settings → **Friends** (src/friends.js, public/friends.js; table `friend_links` in `.lilin.db`). People find each other by name (two letters or more), send a request, and become friends once the other person accepts; asking someone who already asked you accepts theirs. Declining, taking back a request and removing a friend are quiet (no notification). Restricted people (see Accounts) can't be found, can't ask or be asked, and their friendships are hidden while they're restricted (kept, so lifting it brings them back). The shared Home network account has no friends. Other code uses `areFriends(a, b)` and `friendIds(userId)`; Watch Together lists friends first among invitees.

## Watching with a friend

Two friends can agree to watch a show together without being in the same room, and that no one goes ahead (src/pacts.js and src/pacts-api.js on the server, public/together.js + together.css on the page; tables `pacts` and `pact_notes` in `.lilin.db`).

- **Asking**: a show page's ⋯ menu has **Watch with a friend…**, which lists your friends. The friend gets a notification and an ask in the app (on the show's page, in Discover's row and under Waiting for you on You); asking someone who already asked you the same is a yes. One pact per pair of people and show; only friends, never restricted people or the Home network account, and a pact is hidden (not ended) while one of the two is restricted. Not now and taking an ask back are quiet; the same ask after a Not now waits a day.
- **Where each one is**: the furthest numbered episode a person has finished (`watch_log`; specials don't count). The show page's strip puts both faces on one track (TMDB's seasons, with anime's running episode numbers) and says whose turn it is; nobody's place shows before the yes.
- **The gate**: pressing Play on an episode your partner hasn't finished asks first, from the page, from Up next in the player (which doesn't count down into such an episode) and for an episode that still has to be fetched. **Watch together now** plays it in a Watch Together room and sends the partner the room's own invite plus an in-app note that lasts while the room does; **Watch anyway** plays it and leaves the partner one quiet note (no notification), and isn't asked again for that episode; **Not now** closes it. The page decides from the pacts the server last sent (`gateFor`, the same rule on both sides); `PACE` in pacts.js can loosen it to "one episode ahead is fine" (`'turns'`). The TV apps and Play on TV don't ask.
- **Is waiting for you**: when someone finishes an episode and their partner is behind, the partner gets one notification, at most one a day per pact and none between 23:00 and 09:00 by the server's clock (one that falls in the night goes out after 09:00 if it still holds). Marking episodes watched by hand moves your place but nudges nobody.
- **Ending**: either of them can end it (the other gets a note); it ends by itself when both have finished the last episode of a show TMDB says is over, and when the two stop being friends.
- **Discover's Watching with friends** (a block like any other: Customize home moves and hides it, id `with-friends`; not on Films): asks to answer, then your pacts (your turn, the next one for you both, waiting for them), then friends who are part-way through a show you've started too, one card per show, 8 at most. That last part and the show page's "also on this episode: watch it together?" line only use what a friend already shares: their page is one friends may see (not Only me) with Recently watched on, and never a title they keep off their profile. The server's owners see no more than anyone here.


## Taste match

A friend's profile has a **Taste match** section (src/taste-match.js, public/taste-match.js; profile section `match`, after Ratings). It compares the stars and thumbs both people gave the same films and shows (`reviews` and `ratings`, Letterboxd imports included). Every opinion becomes stars: stars as given, a like next to stars lifts them to at least 4, a like without stars counts as 4½ and a thumbs down without stars as 1½. The gaps between the two people's stars are averaged, leaning toward an ordinary gap of 1¼ stars as if four more titles were in common (so ten lucky likes don't make Super on their own), and the average becomes a word: up to ½ star apart Super, then Very high (0.7), High (0.95), Medium (1.3), else Low. Under 10 titles in common there's no level, only how many there are so far. Never a percentage.

Under it: **You both loved** (both 4 stars or more, the highest first, up to 10), **Where you split** (2 stars or more apart, widest first, up to 6) and **<name> loved, you haven't seen** (their 4 stars or more that you haven't rated, started or logged on Letterboxd, up to 8). A thumbs down on its own is private in Lilin, so a split is only listed when the other person's side is stars or a like; the level counts those thumbs too (a word over ten or more titles, like the title averages). It's only there for friends who can see the profile in full: not for restricted people or the Home network account, not on your own page, and each person can switch the section off on their own profile, which hides their side from everyone else.

## Moments

A moment is a piece of a film or episode (2 s to 3 min) someone cut in the player (src/moments.js, public/moments.js; tables `moments` and `moment_shares` in `.lilin.db`, files in `MOMENTS_DIR`). Not the owner's game Clips. In the player, **⋯ → Clip a moment** pauses and shows a zoomed strip of about six minutes around the current spot, with two handles (drag, or arrow keys; the picture follows), **Start here** / **End here** for the playhead, and **Preview**. In a Watch Together room the picture isn't moved; only the handles are. **Next** takes a note, whether to keep the subtitles that were on (the cues the player showed, saved as WebVTT beside the moment, not burned in), and which friends to send it to; **Copy link** makes the link only. You can clip what's in your library (the owner anything, room members the room's video).

The server cuts it in the background, one at a time: when the source is browser-safe H.264 (8-bit, SDR, up to 1080p) and a keyframe lies within 0.25 s of the start, the video is copied unchanged; otherwise it is encoded to H.264 (NVENC when available, else x264 veryfast; at most 1080p, HDR tone-mapped). The audio is the person's audio language (or the default track), as stereo AAC. Each moment gets an unguessable 22-character link, `/c/m/<token>`: a public page like a shared game clip (Lilin's player with only that piece, the note, a thumbnail for chat previews). Friends it was sent to get it in Settings → **Moments** (Shared with you) and a notification once it's ready (`pushShare`); opening the notification plays it. The maker sees their moments there too, with Copy link and Delete (the link stops working at once). Moments are deleted after `MOMENTS_DAYS` and the oldest go first past `MOMENTS_MAX_GB`. Restricted people can make links but can't send moments to anyone directly, and nobody can send them one.

## Watch Together

Rooms work in the browser player, including fullscreen. Invite URLs are `/?watch=<random token>` and stay behind the existing Cloudflare sign-in. The room grants access to that title without adding it to each guest's library. Up to 12 viewers can join. Casting is outside synchronized playback: leave the room before using a TV receiver.

The server publishes a shared timeline over Server-Sent Events, with heartbeats to keep Cloudflare Tunnel from buffering or closing the connection. Each browser estimates clock offset from low-round-trip-time samples, starts at a shared future time and compensates for message arrival delay. Small drift is corrected with a bounded playback-rate adjustment; larger drift seeks to the shared position. The group pauses when a member buffers or needs an autoplay gesture and resumes when everyone is ready. This reduces skew but does not promise frame-perfect playback on every device or connection. Each viewer streams separately, so server upload bandwidth must cover all viewers.

Only play/pause/seek and readiness enter room state. Caption tracks and manual offsets remain in each viewer's player; party offset buttons do not edit the shared SRT file. The host's departure pauses playback and hands control to a remaining viewer. Dropped viewers have a 20-second reconnect grace period. Rooms are in memory, expire within 24 hours and end when Lilin restarts. Active rooms protect their media against file deletion; normal retention cleanup retries later.

## Pick together

Swipe to match (src/match.js, public/match.js + match.css; tables `match_picks`, `match_members`, `match_cards`, `match_votes` and `match_hits` in `.lilin.db`). One person starts a pick with filters (films or shows, a genre, a longest running time for films, leave out what anyone in it has seen, server only) and invites people: the same people Watch Together offers (invites on, a device with notifications, not restricted; friends first), notified as *Watch Together invites* (`pushWatch`) with `/?pick=<id>`, or anyone with the link. The id is 22 random characters. Restricted people can start a pick and join by link, but aren’t offered as invitees and can’t invite.

**The stack.** Cards are dealt 20 at a time, and everyone gets the same cards in the same order. Each person’s taste comes from their own history: `watch_log` titles of the pick’s type watched for a while or finished and thumbs-up titles in `ratings` (a thumbs up counts most, recent counts more), up to six seeds each, whose TMDB recommendations become candidates credited to that person. Invited people count from the start; people who join by link count from the next hand. Someone with fewer than three seeds borrows the household’s Popular on Lilin as seeds. Every pick also brings in TMDB `/discover` crowd-pleasers (by vote count, and popular from the last twelve years; rating and vote floors, the genre and running-time filters), the week’s trending titles and up to 40 titles from the server. A candidate’s score: the group’s average taste for it, the least keen person’s again, a lift when it was recommended from two or more people’s histories, each person’s genre leaning (the genres recommended for them, then what they said yes and no to in this pick), a vote-weighted rating, and a little for being on the server or popular in the house. Unreleased, obscure (under 80 votes for films, 30 for shows, unless on the server), disliked and (with the filter) seen titles are left out; news, reality, soap and talk shows too. The order avoids two cards of the same main genre in a row where it can. A new hand is dealt when someone has fewer than 8 cards left: it is scored again with everyone’s swipes so far and adds TMDB recommendations for titles that got a yes. Card details (running time, seasons, genres, the description in each member’s language) come from TMDB and are cached for six hours; films over the longest running time are dropped there. A pick deals at most 300 cards.

**Swipes and matches.** A swipe is `1`, `-1`, or `0` to undo; only the person who swiped sees it, and swipes never become thumbs. When everyone in the pick (two or more) has said yes to the same card it’s a match, recorded once; someone leaving can complete one. Each person sees only their own reason on a card (*Because you watched …*). A match on a film that’s on the server offers **Watch together** (a room on the server’s copy, added to that person’s library, then the player opens in the room) or **Plan for later** (a planned party); the others in the pick see who started it and **Join**, and get a notification. Others in the pick hear about joins, new hands, finished stacks and matches on the live topic `match`; whoever hasn’t swiped in the last minute also gets a notification for a match. A pick is deleted 12 hours after its last swipe. One person can start 20 picks a day and have three going.

# Project layout

```text
server.js            entry point (node server.js); the app is in src/
setup.js             setup wizard, doctor, backups, service management (src/setup/)
src/
  server.js          HTTP server, routes and the library
  env.js, paths.js   .env loading, APP_DIR/DATA_DIR and the list of state files
  trust.js           which proxy/identity headers are believed
  config-check.js    setting checks shared by startup and doctor
  accounts.js        people, libraries, progress (SQLite)
  convert.js         MP4 conversion, browser audio, browser copies (or none: LIVE_BROWSER_STREAMS)
  torrents.js, smart-download.js, season.js, release-match.js, recommend.js, download-paths.js, torrent-fetch.js, finished-downloads.js
  documentaries.js (Discover's documentary categories), vibes.js (Discover's Moods), svtplay.js + svt-queue.js (SVT Play catalogue, saved copies)
  subtitles.js, subsync.js
  cast.js            DLNA and Apple TV
  watch.js, watch-page.js   Watch Together
  shows.js, episode-order.js, credits.js, previews.js, theme-music.js
  anime.js, anime-map.js, filler.js   anime numbering, MAL/AniList ids, the filler guide (Anime Filler List)
  doze.js            autoplay chains nobody touched, and going back ("You dozed off")
  notes*.js, note-share.js  Notes, attachments, OCR, shared previews
  house.js, load.js, screentime.js, clips.js, invites.js, activity.js, live.js, network.js
  pulse.js, pulse-rules.js, disk-forecast.js   playback health (House → Pulse, the janitor's Rough nights); when a drive fills
  social.js, reviews.js thumbs, Popular, Wrapped, watch parties; stars + written reviews
  profiles.js, taste-match.js  profile pages; Taste match on a friend's profile
  air-dates.js       an episode days away on TMDB: TVmaze's date when it came out earlier
  time-plan.js       what fits in the time you have, a show's time to finish (sums shared with the page: public/time-plan.js)
  match.js           Pick together (swipe to match)
  quote-search.js    Quote search: the subtitle line index (CACHE_DIR/lines.db) and Search's Lines group
  setup/             wizard, detection, integrations, services, packages, backups
public/              the web app (plain JavaScript and CSS, no build step)
agents/              lilin-house reporter for Linux machines (bash + systemd units), lilin-scout idea scout (Python + Claude Code)
scripts/windows/     Task Scheduler service and restart scripts; setup-wizard.ps1 (WPF setup wizard,
                     drives setup.js through `setup.js wizard` JSON) and LilinSetup.cs (its .exe launcher)
start-lilin.cmd    Windows launcher the scheduled task runs
tools/               optional extras: torrent-vpn (Windows), Discord notes import
docker/, Dockerfile, docker-compose.yml
tests/               node --test suites
```

State lives in `DATA_DIR` (the Lilin folder unless set): `.lilin.db` (SQLite: accounts, libraries,
progress, Notes), `.lilin-*.json` (caches and small registries; `.lilin-push.json` holds the
notification key), `.lilin-secret`,
`.lilin-notes-files/`, `.lilin-avatars/` (profile pictures) and `cache/` (rebuildable copies and previews).

# API

The web client uses a JSON API that can also be scripted. `<kind>` is `lib` for library files or `dl` for downloads.

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Enabled features |
| `GET` | `/api/activity` | Recent activity and people (`ADMIN_EMAILS`, plus people with Can see activity) |
| `POST` | `/api/pulse/beacon` | The web player's playback health (pulse.js): `{ sessions: [{ sid, seq, age, kind, id, about, start, waited, stalls, stallMs, errors, code, fatal, recovered, src, served, h, played, fit, mbps, … }] }`, one record per sitting on a film or episode, sent with `navigator.sendBeacon` on pause, at the end, when the page is hidden and when the player closes. Kept 30 days in table `playback_health` |
| `GET` | `/api/pulse` | House → Pulse: the health score for the last 24 hours and 7 days (`day`, `week`: sessions, smooth/bumpy/rough, score, breakdowns by device, by what was sent and by place, the worst mix) and the week's `sessions` with their verdict and `problems`. Same people as `/api/activity`. The rules are in `src/pulse-rules.js` |
| `POST` | `/api/watch` | Host a library title (`{ id, clientId, position }`), returns a private room token |
| `GET` | `/api/watch/clock` | Server clock sample for latency compensation |
| `GET` | `/api/watch/<token>/preview` | Title and host for the join screen (normal sign-in required) |
| `POST` | `/api/watch/<token>/join`, `/heartbeat`, `/control`, `/leave` | Room membership and playback; all use `clientId`, control adds `{ action, position }`, heartbeat adds `{ ready, buffering, blocked, rtt }`. The TV app has no event stream, so its heartbeats add `polls: true` (that counts as connected) and `chatAfter` (new chat comes back with the answer) |
| `GET` | `/api/watch/<token>/events?clientId=` | Immediate timeline updates over SSE (joined viewers only) |
| `GET` | `/api/watch/<token>/play-link?clientId=` | Browser stream for the room's title (joined viewers only) |
| `GET` | `/api/watch/<token>/invitees?clientId=` | People you can invite with a notification (`people: [{ id, name }]`; joined viewers only) |
| `POST` | `/api/watch/<token>/invite` | Notify people about the room (`{ clientId, userIds }`; each person once every two minutes) |
| `GET` | `/api/push` | The server's VAPID public key and your devices with notifications on |
| `POST` | `/api/push/subscribe` | Turn notifications on for a device (`{ subscription, label?, replaces? }`, the browser's `PushSubscription.toJSON()`) |
| `POST` | `/api/push/unsubscribe` | Turn them off (`{ endpoint }` for this device or `{ id }` from the list) |
| `POST` | `/api/push/test` | Send a test notification to your devices |
| `GET` | `/api/ideas` | The idea box: your own ideas (`mine`); for the owner also everyone's (`all`) and the idea scout's (`scout`) |
| `POST` | `/api/ideas`, `/api/ideas/<id>`, `/api/ideas/<id>/delete` | Send an idea (`{ text, kind }`); owner: answer a member's idea (`{ status, reply }`) or decide on a scout idea (`{ action: accept\|comment\|notnow, comment }`); take back or delete |
| `GET` | `/api/scout/ideas` | The idea scout runner (`Authorization: Bearer SCOUT_TOKEN`): its ideas with status, thread and build, plus the members' ideas (text and status only) for de-duplication |
| `POST` | `/api/scout/ideas` | Runner: post an idea `{ title, pitch, evidence: [{ text, url, where, year }], fit, size: small\|medium\|large }`; same title twice → 409, 12 a day |
| `POST` | `/api/scout/ideas/<id>` | Runner: answer a comment (`{ comment, status: "new", pitch?, … }`) or report a build (`status: building\|added\|failed\|approved`, `build: { branch, commit, note }`); other moves → 409 |
| `POST` | `/api/agent/notify` | An agent on the home network (`X-Lilin-Token: HOUSE_TOKEN`) sends the owner a notification `{title, body, url}`; 1 per 20 s, 30 a day |
| `POST` | `/api/watch/<token>/chat`, `/react` | Room chat (`{ text }`, last 50 kept for late joiners) and emoji reactions (`{ emoji }`); both arrive on the room's event stream |
| `POST` | `/api/watch/<token>/chat` on a Live TV channel | Channel chat (src/live-chat.js): the same route and stream, but the last 50 messages (14 days at most) belong to the channel and are kept in `.lilin-live-chat.json`, so they outlive the room; messages carry `uid`; 8 per 15 s per person across devices, no repeats within 30 s. Restricted people get 403 and the stream sends them no messages, history or reactions |
| `POST` | `/api/live/<channel>/chat/delete` | Owner only: `{ id }` removes a channel chat message; everyone tuned in gets the new `chatLog` on the room's stream |
| `POST` | `/api/watch/<token>/schedule` | Host only: `{ startsAt }` (ms) starts playback by itself at that time, `null` clears it |
| `POST` | `/api/watch/plan` | Plan a party for later (`{ id, startsAt }`, up to two weeks ahead); saved in `watch_parties` so it survives a restart |
| `GET` | `/api/friends` | Your friends, requests you got (`incoming`) and sent (`outgoing`) |
| `GET` | `/api/friends/search?q=` | People to add by name (not restricted people), with `state`: `friend`, `sent`, `received` or `null` |
| `POST` | `/api/friends/request`, `/api/friends/accept`, `/api/friends/remove` | `{ id }`: ask, accept, or decline / take back / remove |
| `GET` | `/api/profiles/<id>`, `/api/profiles/@<handle>` | A profile (profiles.js). For a friend it also carries `match` (taste-match.js): `{ level: "low" \| "medium" \| "high" \| "veryHigh" \| "super" \| null, common, need, both, split, theirs }`, the lists `[{ key, title, card }]`, `split` with `mine` / `theirs` `{ stars, liked }` (`mine.disliked` too), `theirs` with `{ stars, liked }`; `null` when there's nothing to compare or it isn't shown |
| `GET` | `/api/moments` | Moments you made (`mine`) and that friends sent you (`shared`, with `seen`) |
| `POST` | `/api/moments` | `{ kind: "lib" \| "dl", id, start, end, note?, title?, label?, subtitles?: [{ start, end, text }], to?: [userId] }`: cut a moment (and send it); returns `{ moment, link, sent }` |
| `POST` | `/api/moments/<id>/send`, `/delete`, `/seen` | Send to friends (`{ userIds }`), delete (yours: for everyone; sent to you: off your list), mark as watched |
| `GET` | `/c/m/<token>` | Public moment page; `/video.mp4`, `/thumb.jpg`, `/subs.vtt` |
| `GET` | `/api/match` | Pick together: your picks still going and the ones you were invited to (`picks`), and who you can invite (`people`) |
| `POST` | `/api/match` | Start a pick `{ type: "movie" \| "tv", genre?, maxMinutes?: 0 \| 100 \| 120 \| 150, unseen?, serverOnly?, invite?: [userId] }`; deals the first hand and returns the pick |
| `GET` | `/api/match/<id>?from=` | The pick: `members` (with `swiped`, `done`), `invited`, `cards` from `from` on (`key`, `title`, `poster`, `runtime`, `seasons`, `genreNames`, `overview`, `onServer`, your own `why`), your swipes (`mine`), `matches`, `room`, `more`; before joining only who’s in it |
| `GET` | `/api/match/<id>/invitees` | People you can invite to it |
| `POST` | `/api/match/<id>/join`, `/vote`, `/more`, `/invite`, `/leave`, `/watch` | Join; swipe `{ key, vote: 1 \| -1 \| 0 }` (returns `match` and how many cards are `left`); deal the next hand when you have fewer than 8 left; invite `{ userIds }`; leave; Watch Together on a match `{ key, clientId }` or plan it `{ key, startsAt }` (returns `room`) |
| `GET` | `/api/watch/parties` | Planned parties you made or joined |
| `POST` | `/api/watch/<token>/cancel` | Whoever planned a party ends it |
| `GET` | `/api/trending`, `/api/search?q=` | TMDB titles |
| `GET` | `/api/title/<movie\|tv>/<id>/details` | A title page's **More details** (src/details.js), asked only when someone opens it: crew groups (`people: [{ key, people: [{ id, name, jobs?, episodes? }] }]`), `facts` (studios, countries, languages, dates, money), `keywords`, `links`, and `music.albums` (soundtrack albums with tracks from Wikidata + MusicBrainz, cached in `CACHE_DIR/title-music.json`; `musicPending: true` while still being looked up). Season answers (`/api/tv/<id>/season/<n>`) give episodes a `credits` field (director, writers, guest stars) when TMDB has them |
| `POST` | `/api/tv/settings` | The few account settings the TV app's Settings may change: `{ skipIntro?, skipFiller?, stillWatching?, tvAnime? }`; returns `me`. `tvAnime`: `auto` (the Anime tab is there once they watch anime), `on`, or `off` (no tab, and no anime in the TV's Discover rows; search still finds it). The owner can set it for someone with `node tools/tv-profiles.mjs anime PERSON off` |
| `GET` | `/api/person/<id>` | An actor's page in the TV app (src/person.js), opened from a title page's cast: `person: { id, name, photo, work, age, from, bio, credits }`. `bio` is the first sentences of TMDB's biography (English when the language has none); `credits` are titles with the actor's `role`, best known first, without talk shows. TMDB answers are kept 24 h |
| `GET` | `/api/tv/<id>/ratings` | A show's **Episode ratings** grid (episode-ratings.js), asked only when someone opens it: `{ ratings: { minVotes, seasons: [{ number, name, episodes: [{ n, name, rating, votes, airDate, upcoming? }] }], partial? } \| null }`; `rating` is null under `minVotes` votes or before the episode airs |
| `GET` | `/api/filler/tv/<id>` | A long anime's filler guide for its title page (filler.js): `{ guide: { filler: [[season, from, to]], mixed: [[season, from, to]], url } \| null }`, `pending: true` while the page is still being read |
| `GET` | `/api/title/<movie\|tv>/<id>/page` | A title page's extras beyond the card (one TMDB call, cached 12 h): `logo`, `backdrop`, `tagline`, `rating`, `runtime`, `genres`, `certification`, `seasons`, `episodes`, `status`, `release`, `cast`, `similar`, and `stinger` (`during \| after \| both \| null`: a film's scene during or after the credits, see [Stay for the credits](#stay-for-the-credits)) |
| `GET` | `/api/lines?q=` | Quote search (quote-search.js): films and episodes on the server where the line is said, best first: `results: [{ id, mediaKey, kind: film \| episode, title, show, showTitle, season, episode, episodeName, art, titleKey, lang, count, line: { at, end, text, before, after }, times }]` (seconds), and `indexing`. `/api/status` carries `lines: true` once the index has something in it; 404 with `QUOTE_SEARCH=off` |
| `GET` | `/api/vibes` | Discover's moods (`vibes: [{ id, name, blurb, colors, glyph, types, seasonal }]`, in the viewer's language; empty without TMDB) |
| `GET` | `/api/vibes/<id>` | One mood with its titles (`results`: TMDB cards with a `score`, best first; the page shuffles them) |
| `GET` | `/api/library` | Your library (`items`, with `addedAt`), and what else is on the server (`server`) |
| `GET` | `/api/tv/screensaver` | The TV apps' [library screensaver](#library-screensaver) deck: `{ slides: [{ key, type, tmdbId, title, year, backdrop, poster, line?: { kind: pick \| added \| episode, name?, at? } }], at }` |
| `POST` | `/api/library/add` | Add videos already on the server to your library (`{ ids }`) |
| `POST` | `/api/library/extend` | Keep videos longer (`{ ids }`) |
| `GET`, `POST` | `/api/library/identify` | Owner only: search film candidates (`?id=&q=`) or assign a TMDB identity to one file (`{ id, tmdbId }`) |
| `GET` | `/api/library/delete-info?id=` | What deleting an item would remove, and how many others have it |
| `POST` | `/api/library/delete` | Remove from your library; deletes the file or torrent when nobody else has it (`{ id, scope: "file" \| "torrent", everyone? }`) |
| `GET` | `/signin` | Sign-in page (public; redirects home when already signed in) |
| `POST` | `/api/auth/login` | `{ email, password }` as JSON, or the sign-in form; sets the session cookie. Public |
| `POST` | `/api/auth/logout` | Ends this browser's session. Public |
| `POST` | `/api/auth/password` | `{ current, next }`: change your Lilin password (signs out other sessions) |
| `GET` | `/api/auth/status` | How this request is identified (`via`: proxy, session, home or null). Public |
| `GET`, `POST` | `/api/me` | You and your settings (`{ name?, theme?, subLang?, quality?, startView?, librarySort?, seenUpdate?, skipIntro?, skipFiller?, pushDownload?, pushEpisode?, pushWatch? }`); `skipIntro`: `button` or `auto`; `skipFiller`: `play` or `skip` (filler.js) |
| `GET` | `/api/media/<lib\|dl>/<id>/credits` | When the closing credits start (`{ creditsAt }`, seconds or `null`); `creditsEnd` where an anime's ending stops (AniSkip), for the seek bar's map (player-qol.js) |
| `GET` | `/api/media/<lib\|dl>/<id>/intro` | The opening titles to skip (`{ intro: { start, end } }` in seconds, or `intro: null`) |
| `GET` | `/api/media/lib/<id>/theme` | A show page's theme music (src/theme-music.js): up to 30 s of the opening Skip intro found in any episode of the show `<id>` belongs to (the earliest season first), as `audio/mp4` (AAC, cached in `CACHE_DIR/theme-music`). Only what's already known is used: `204` when no opening is known yet, and one episode is then looked at in the background while nobody is watching |
| `GET` | `/api/whats-new` | Every update's notes (`updates`, newest first) and the newest one you've seen (`seen`); `/api/status` carries `whatsNew: { latest, unseen, build }` |
| `GET`, `POST` | `/api/me/progress` | Where you stopped watching (`{ ref, time, duration }`; `time: null` = finished). The player adds `{ watched, about: { titleKey, title, season, episode }, room }`: seconds really played since the last save, logged per day in `watch_log` (capped at ~2x the time that passed) |
| `GET`, `POST` | `/api/me/doze` | "You dozed off" (doze.js). `GET`: `{ offers: { "tv:<id>": { season, episode, time, episodes: [[season, episode]], by, at } }, undone: [ref] }` (also `doze` in `GET /api/me/progress`). `POST { key, answer: 'back' \| 'keep' }`: Go back or I watched them → `{ answered, resume: { season, episode, time, ref } \| null, progress, finished, seen, doze }`. Progress saves feed it with `{ auto, touch: { pos, ago }, rest: 'asked' \| 'timer' }`; `stillWatching` (`2`, `3`, `4` or `0` = never) in `/api/me` is when the player asks Still watching? |
| `GET` | `/api/me/wrapped?year=` | Lilin Wrapped: your year from `watch_log`, `watch_company` and `ratings` |
| `GET` | `/api/me/fits?min=&or=&tz=&type=` | "Got 45 minutes?" on Discover (src/time-plan.js): what fits in the time you have. `min`: `20`, `45`, `90`, `150` (open-ended), `bed` (until your usual bedtime) or `auto` (bedtime when it's late and known, else `or`); `tz`: the browser's `getTimezoneOffset()`; `type`: the Discover tab. → `{ budget: { choice, minutes, open, bedMinutes }, total, items: [{ kind: finish\|next\|list\|pick, type, id, title, poster, backdrop, season, episode, episodes, minutes, instant, percent }] }` |
| `GET` | `/api/me/time-left?id=&tz=` | A show's page: `{ started, left, minutes, coming, days }`: episodes still ahead of you, how long they take, episodes scheduled but not out, and days until you'd finish at your pace (last three weeks; `null` without one) |
| `GET` | `/api/me/wrap?key=tv:<tmdb id>` | Your finish card for a show (wrap.js): `{ finished: false }` until you've finished it (the last episode of the newest season that has aired in full, and at least half of that season), else `{ title, logo, backdrop, season, ended, stats: { seconds, days, episodes, seasons, span: { first, last, days }, binge: { day, episodes, seconds } }, top: { kind: "rewatched" \| "rated", season, episode, name, times, rating, still }, mine, friends, match, next }`. Friends are friends whose profile you can see, who keep their Finished section on and don't hide the show. `&just=<season>:<episode>` (the player, after an episode ends) adds `fresh`: this was the finale and the card hasn't been shown |
| `POST`, `GET` | `/api/me/wrap/seen`, `/api/me/wrap/unseen` | `{ key }` marks a card as shown; `unseen` is the newest finish of the last 3 days whose card wasn't (finished on a TV, app closed at the credits) |
| `GET` | `/api/wraps/<user id>` | That person's Finished shelf as their profile shows it (`?offset=` for more; 404 when the page is locked or the section is off); `?key=tv:<id>` is one of its cards: their numbers and stars, nothing about the viewer |
| `POST` | `/api/social/rate` | Thumbs `{ key: "movie:<tmdb id>" \| "tv:<tmdb id>", value: 1 \| -1 \| 0, title }` |
| `GET` | `/api/social/title?key=`, `/api/social/ratings?keys=` | Your thumb and who else liked a title (dislikes are never shown to others); bulk `{ mine, likes }` |
| `GET` | `/api/social/popular?type=` | Popular on Lilin: last 60 days of likes, viewers and hours, as TMDB cards |
| `GET` | `/api/reviews?key=[&all=1]` | A title's reviews (reviews.js): `{ average, ratings, count, thumb, mine, reviews: [{ userId, name, avatar, stars, text, spoiler, created, edited, mine, friend, canRemove }] }`; two reviews without `all`. Average only from 2 people's stars. Restricted people get `{ restricted: true }` and nobody sees theirs |
| `POST` | `/api/reviews` | Your review `{ key, title, stars: 1-5 \| null, text (plain, ≤ 2000), spoiler, thumb? }`; stars set your thumb (4-5 up, 1-2 down, 3 none). 403 for restricted people, 429 past 20 writes in 10 min. Live topic `reviews` |
| `POST` | `/api/reviews/delete` | `{ key, userId? }`: your own review, or anyone's for the owner (the thumb stays) |
| `GET` | `/api/lists[?key=]` | Your lists (lists.js), newest change first, each `{ id, name, about, ranked, private, count, preview }`; `key` adds `has` (holds that title). Restricted / Home network: `{ lists: [], off: true }` |
| `POST` | `/api/lists` | New list `{ name (≤ 80), about (≤ 600), ranked, private, key? \| keys? }` → `{ list }`. 100 lists per person, 500 titles per list |
| `GET` | `/api/lists/<id>` | One list with `items` (title snapshots) and its maker; 404 unless you can see the maker's profile (and it isn't private) |
| `POST` | `/api/lists/<id>` | Change `{ name, about, ranked, private, order: [keys] }` (maker only) |
| `POST` | `/api/lists/<id>/add`, `/remove`, `/delete` | `{ key }` puts a title at the end / takes it off; `delete` removes the list |
| `GET` | `/api/ghosts?key=[&season=&episode=]` | Ghost reactions on a film or episode (ghosts.js): yours and friends', `{ reactions: [{ id, userId, name, avatar, at, emoji, mine }], emoji }`. Restricted people's are hidden; they get `off: true` |
| `POST` | `/api/ghosts` | Leave one `{ key, season?, episode?, at (seconds), emoji }` (one of `emoji`); the same emoji within 2 s is the same reaction. 30 a minute, 400 per video |
| `POST` | `/api/ghosts/delete` | `{ id }`: take one of yours back |
| `GET` | `/api/me/queue` | Tonight's queue (queue.js, rules in public/queue-model.js): this account's films and episodes to play next, in order, `{ items: [{ key, type: tv/movie/file, id, season?, episode?, title, episodeName?, year?, poster?, backdrop?, still?, addedAt }] }`. Keys: `tv:ID:S:E`, `movie:ID`, `m:<media key>` (a video without a TMDB match) |
| `POST` | `/api/me/queue` | One change, answers the queue after it: `{ op: 'add', item }` (last; already in = nothing moves), `{ op: 'next', item }` (first), `{ op: 'remove' / 'played', key }`, `{ op: 'order', keys }` (those first, the rest keep their order), `{ op: 'clear' }`. At most 50 items (409 when full). A finished progress save or Mark as watched also takes that video out |
| `GET` | `/api/me/shuffle?key=tv:ID` | For Shuffle's weighting: when this person last watched each episode of the show, `{ last: { "3:7": ms } }`. A progress save with `shuffle: true` (the web player, while shuffling) counts as watched as usual, but only ever moves the show's last-finished place forward, and its resume point comes back as `loose: true` |
| `GET`, `POST` | `/api/admin/settings` | Server rules and defaults (`ADMIN_EMAILS` only) |
| `GET` | `/api/admin/users` | Everyone who has used Lilin, with their library size (`ADMIN_EMAILS` only) |
| `POST` | `/api/admin/users/<id>` | `{ canDownload?, canInvite?, restricted?, keep?, libraryWith? }` (`ADMIN_EMAILS` only) |
| `GET` | `/api/view-as` | View as (view-as.js): `{ viewing: { id, name, avatar, startedAt, expiresAt } \| null }` for this browser |
| `POST` | `/api/view-as/start` | `{ userId }`: an owner starts looking at Lilin as that person, read-only, for 30 minutes (`ADMIN_EMAILS` only; not themselves; another owner only when that owner's `allowViewAs` setting is on). Sets the `lilin_view_as` cookie, which only names a record on the server. While it runs, a short list of GETs is served as the person (`X-Lilin-View-As: <id>` on the answers) and every other request is refused with 403; pages send `X-Lilin-View-As: <id>` and get 409 once the view is over |
| `POST` | `/api/view-as/stop` | Ends it (so do signing out and the 30 minutes). Starts and ends are in Activity as `viewas`, under the owner |
| `GET` | `/api/admin/title-doctor?type=movie\|tv&tmdbId=` (or `show=`, `file=`) | Title doctor (title-doctor.js): every copy of a title on the server with its files, which one each screen is sent, conversion state and last failure, subtitle files with their timing checks, the subtitle doctor's note, stored intro / recap / credits marks, who has it (`ADMIN_EMAILS` only; read-only) |
| `GET` | `/api/admin/title-doctor/file?id=` | One copy's streams (one ffprobe, cached) and AniSkip's marks when Lilin has none (`ADMIN_EMAILS` only) |
| `GET` | `/api/downloads` | Your qBittorrent downloads (`?all=1`: everyone's, owner only) |
| `POST` | `/api/downloads/add` | Add a magnet or `.torrent` URL (`{ link, subs?, movieId? }`); `movieId` carries the selected TMDB film identity |
| `POST` | `/api/downloads/smart` | Download a film or season (`{ type: "movie" \| "tv", tmdbId, season?, episodes?, profile?, quality? }`), returns `{ id }` |
| `GET` | `/api/downloads/smart/:id` | That command's state: `running`, then `outcome` (`started`, `partial`, `have`, `queued`, `none`) with a plain `message` and `unavailable` episodes |
| `GET` | `/api/discover/coming-soon?type=all\|movie\|tv` | Everything in Coming soon, ranked (`items` with `soon`), and the region its cinema dates come from (`region`). Rows and TV pages use `/api/discover/list?key=coming-soon` (`-movie`, `-tv`; the old `upcoming` key is the films list) |
| `GET` | `/api/watchlist` | Your saved and followed titles (`items`: `type`, `id`, `title`, `saved`, `follow`, `auto`, `release`, `nextEpisode`, `state`, `note`, `newEpisodes`, `waiting`, `missed`) and whether automatic downloads are open to you (`autoDownload`) |
| `POST` | `/api/watchlist` | Save, follow or switch automatic downloads (`{ type, tmdbId, saved?, follow?, auto? }`); returns the `item`, or `null` once it's neither saved nor followed |
| `POST` | `/api/watchlist/seen` | Clear a followed show's New badge (`{ tmdbId }`) |
| `GET` | `/api/media/<lib\|dl>/<id>/travel` | Download to phone choices: `qualities` (`quality`, `label`, `height`, `estimate` in bytes, `state`: `none`/`queued`/`making`/`ready`/`failed`, `percent`, `size`, `mine`, `url`), `original` (`size`, `name`, `url`) and `duration` |
| `GET` | `/api/media/<lib\|dl>/<id>/original/<name>` | The file at full quality (the MP4 copy when there is one) as a download |
| `GET`, `POST` | `/api/travel` | Your phone copies (`items`: `kind`, `id`, `quality`, `label`, `title`, `state`, `percent`, `size`, `estimate`, `url`, `requestedAt`, `downloadedAt`); POST `{ items: [{ kind, id, title }], quality: "small" \| "standard" }` asks for copies (60 per person) |
| `POST` | `/api/travel/remove` | Take one off your list (`{ kind, id, quality }`); the copy goes once nobody's list has it |
| `GET` | `/api/travel/file/<key>/<name>` | Download a finished phone copy on your list |
| `GET` | `/api/torrents/search?q=&type=` | Torrent search (`type`: `movie`, `tv` or `all`) |
| `GET` | `/api/torrents/magnet?ref=` | Magnet link for a 1337x result |
| `GET` | `/api/convert` | Conversion progress |
| `GET` | `/api/subs/langs` | Subtitle languages for a file (`kind`, `id`) or title (`q`, `type`) |
| `POST` | `/api/subs/fetch` | Download subtitles (`{ kind, id, lang }`) |
| `GET` | `/api/subs/file/<kind>/<id>/<lang>.vtt` | Subtitles as WebVTT (`.srt` also available) |
| `GET` | `/api/subs/sync` | Timing check state for saved subtitles (`kind`, `id`, `lang`) |
| `POST` | `/api/subs/sync` | Fix, undo or shift subtitle timing (`{ kind, id, lang, action: 'sync' \| 'undo' \| 'shift', seconds }`) |
| `GET` | `/api/stream/<kind>/<id>` | Video stream with range support |
| `GET` | `/api/play-link?kind=&id=&variant=` | Signed `/play/` link (`variant`: `browser` or `tv`). Optional `audio` stream index + `audioSource` fingerprint prepares a selected-audio browser variant; 202 while preparing, 200 when ready. |
| `GET` | `/play/...` | Video stream through a signed link; works without signing in |
| `GET` | `/api/cast/devices`, `/api/cast/sessions` | TVs and what's playing |
| `GET` | `/api/network` | Whether the request is from the home network, for troubleshooting (the home's own internet address only for the owner, or at home) |
| `POST` | `/api/cast/play` | Start playback on a TV |
| `GET` | `/api/house` | Server health and home machines (`ADMIN_EMAILS` only). Each of the server's drives carries `forecast` (disk-forecast.js: hourly readings in table `disk_usage`, a straight line through the last week): `{ state: 'learning' }`, `{ state: 'steady' }` or `{ state: 'filling', days, perDay, spanDays }`; `/api/admin/storage` has the Media drive as `disk` |
| `POST` | `/api/house/report` | A machine's report (`X-Lilin-Token`, home network only) |
| `GET` | `/api/house/summary` | Issues, machines at home and the server's uptime, free space and services, for status bars and the MAGI panel (`X-Lilin-Token`, home network only) |
| `POST` | `/api/house/boot` | A dual-boot machine's boot menu and network card; the reply says whether to restart, and into what (`X-Lilin-Token`, home network only) |
| `POST` | `/api/house/power` | `{ host, action: "wake" \| "restart", entry? }`: wake a machine into a boot entry, or restart it (`ADMIN_EMAILS` only) |
| `GET` | `/api/clips` | Clips and their share state (`ADMIN_EMAILS` only) |
| `POST` | `/api/clips/<id>/rename` | Set a display name (`{ title, previousTitle? }`); keeps files and share links unchanged (`ADMIN_EMAILS` only) |
| `GET` | `/api/clips/<id>/thumb.jpg`, `/api/clips/<id>/video` | Thumbnail and video (`ADMIN_EMAILS` only) |
| `POST` | `/api/clips/<id>/share`, `/api/clips/<id>/unshare` | Create or remove a public link (`ADMIN_EMAILS` only) |
| `GET` | `/api/clips/<id>/keyframes` | Duration and keyframe times, for the editor (`ADMIN_EMAILS` only) |
| `POST` | `/api/clips/<id>/trim` | Lossless edit (`{ segments: [{ start, end }, …], deleteOriginal? }`, or a single `start`/`end`) into `Trimmed Clips/<Game>/` (`ADMIN_EMAILS` only) |
| `POST` | `/api/admin/notes/<id>/share`, `/api/admin/notes/<id>/unshare` | Make or remove a note's preview link; returns `{ note, url }` (`ADMIN_EMAILS` only) |
| `POST` | `/api/clips/<id>/delete` | Delete a clip: link and copies removed, file moved to `CLIPS_DIR/.deleted/` for 30 days (`ADMIN_EMAILS` only) |
| `GET` | `/api/access` | Who can sign in + invite links (`ADMIN_EMAILS` only) |
| `POST` | `/api/access/invite`, `/api/access/invite/<id>/revoke`, `/api/access/remove` | Make or cancel an invite, remove someone's access (`ADMIN_EMAILS` only) |
| `GET`, `POST` | `/c/i/<token>` | Public: the invite page and its email form |
| `GET` | `/c/`, `/c/<token>`, `/c/<token>/video.mp4`, `/c/<token>/thumb.jpg`, `/c/player.js`, `/c/style.css` | Public: invite card and shared clips (a player page for one clip), with OpenGraph tags for Discord |
| `GET` | `/c/n/<token>`, `/c/n/<token>/image` | Public: a shared note's preview for link-preview bots; people are redirected to `/?note=<id>` |
