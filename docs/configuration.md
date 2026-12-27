# Configuration

Lilin reads its settings from `.env` in the Lilin folder. `node setup.js` creates and edits that
file for you; you can also edit it by hand. Restart Lilin after a change. Variables set in the real
environment (Docker, systemd, CI) override `.env`.

Every setting is optional. A feature whose settings are blank is off, and Lilin says so at startup.
`node setup.js doctor` checks the whole file.

Settings marked 🔒 are secrets: keep `.env` readable only by the account that runs Lilin
(`setup.js` creates it with mode `600` on Linux and macOS) and never commit it.

## Server

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | Port for the web app. |
| `HOST` | `0.0.0.0` | Address to listen on. `0.0.0.0` serves your home network; `127.0.0.1` only this computer, for use behind a reverse proxy or tunnel on the same machine. |
| `SERVER_IP` | detected | LAN address TVs stream from. Set it if the address printed at startup is wrong (several network cards, VPN). |
| `PUBLIC_URL` | from the request | Public address used in share links and link previews, e.g. `https://lilin.example.com`. |
| `DESKTOP_APP_URL` | | Where the [desktop app](https://github.com/Tjabooo/lilin-desktop)'s installers are, e.g. `https://github.com/Tjabooo/lilin-desktop/releases/latest/download` (a mirror needs the same file names: `Lilin-Setup.exe`, `Lilin.AppImage`). Set, Windows and Linux computers get a download button next to the search box, with the right installer for their system; phones, tablets, Macs, TVs and the app itself don't. The app plays more files as they are than most browsers (HEVC, AV1, VP9 where the computer decodes them), so fewer need a live stream (`LIVE_BROWSER_STREAMS`). Blank = no button. Must be `https://`. |
| `DATA_DIR` | the Lilin folder | Where the database, state files, Notes attachments and `cache/` live. Lilin refuses to start if `DATA_DIR` points at an empty folder while the Lilin folder still has a database; move it with `node setup.js migrate-data --to <folder>`. |
| `CACHE_DIR` | `cache` in `DATA_DIR` | Where copies Lilin can always make again are kept: browser copies, timeline previews, share copies. They can take hundreds of GB, so put this on a big drive rather than a small system disk. To move it, stop Lilin and move the folder's contents. |
| `PREVIEW_DIR` | off | Absolute path to a second copy of the web app (another `public/` folder, e.g. a git worktree of a redesign branch). Opening `/preview` sets a `lilin_preview` cookie that makes this browser get its files (anything missing comes from `public/`); `/preview/off` clears it. Everything else stays the same: the API, sign-in and permissions. Server-drawn pages (sign-in, share pages) also get the folder's `pages.css`. Updating the preview's files needs no restart. See [Previewing a redesign](#previewing-a-redesign). |
| `STREAM_SECRET` 🔒 | generated | Key that signs stream links. Blank: generated once and stored in `.lilin-secret`. Changing it invalidates links that are already open on TVs. |
| `LILIN_WATCH_DIR` | `~/.local/state/watch` | Directory shared with an optional local Watch service. The primary owner's `/watch` page reads `status.json` and queues approved actions here. Keep this directory private to the service account. Without a reporter the page shows no data. |
| `LILIN_ENV_FILE` | `.env` in the Lilin folder | Environment only (not read from `.env`): load settings from another file. |
| `WRAPPED_FROM` | `12-01` | Month and day (`MM-DD`) Lilin Wrapped comes out each year: it shows at the top of everyone's Discover until the end of January, with one notification at 18:00 on that day (under Settings → Notifications → Lilin updates). |

## Accounts and remote access

See [remote-access.md](remote-access.md) for how accounts work and how to publish Lilin safely.

| Setting | Default | Purpose |
| --- | --- | --- |
| `ADMIN_EMAILS` | | Owner accounts, as they sign in (Lilin's own sign-in or Cloudflare Access), comma-separated. The first is the owner: files added outside Lilin go to their library. Owners see Activity, House, Clips, Notes and the server settings. |
| `CLIPS_EMAILS` | | Owners who get the Clips tab, comma-separated. Blank = every owner. Owners not listed see no Clips tab, and the clips API answers 403 for them. Links already shared keep working for anyone. |
| `NOTES_EMAILS` | | Owners who get the Notes tab, comma-separated. Blank = every owner. Owners not listed see no Notes tab, and the Notes API answers 404 for them. |
| `HOME_NETWORK_ACCESS` | `shared` | `shared`: visitors directly on the home network (private, loopback and Tailscale addresses) use the shared Home network account without signing in. `signin`: everyone signs in. Visitors from the internet must sign in either way. |
| `SESSION_DAYS` | `30` | How long a Lilin sign-in lasts unused. Renewed while in use, never longer than a year from signing in. |
| `ALLOWED_HOSTS` | | Extra host names Lilin answers to, comma-separated (`*.example.com` allowed). IP addresses, `localhost`, single-label names, home-network suffixes (`.local`, `.lan`, `.home.arpa`, `.internal`, `.ts.net`) and `PUBLIC_URL`'s host always work; any other name is refused (DNS-rebinding protection). |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` | Addresses or CIDR ranges whose identity headers (`Cf-Access-Authenticated-User-Email`, `Cf-Connecting-IP`, `X-Forwarded-*`) are believed. Headers from anywhere else are removed. Set it to the address of a proxy on another machine; an empty value trusts nobody. |
| `CF_ACCESS_TEAM_DOMAIN` | | Your Cloudflare Access team domain, e.g. `myteam.cloudflareaccess.com`. With `CF_ACCESS_AUD`, Lilin verifies each request's Access token and takes the account from it, wherever the connection comes from. |
| `CF_ACCESS_AUD` 🔒 | | The Access application's Audience (AUD) tag. |

## Metadata

| Setting | Default | Purpose |
| --- | --- | --- |
| `TMDB_TOKEN` 🔒 | | TMDB "API Read Access Token" (themoviedb.org → Settings → API). Enables Discover, search, posters and episode details. |
| `TMDB_API_KEY` 🔒 | | The short TMDB v3 key; used when `TMDB_TOKEN` is blank. |
| `TMDB_LANG` | `en-US` | Language for titles, and for descriptions when the viewer's language has none. People who use Lilin in Swedish get TMDB's Swedish descriptions and genre names on top of this. |
| `TMDB_REGION` | country in `TMDB_LANG` | Two-letter country whose cinema dates Discover's Coming soon shows first (`SE` = Swedish premieres). Streaming and disc dates come from anywhere. |
| `HERO_CUTOUT_PYTHON` | | Path to a Python with `numpy`, `pillow`, `onnxruntime` and `opencv-python-headless`. With it the wave on Discover's big pictures passes behind the people in them: each picture is cut out once on the CPU (about 10 seconds and 7 GB of memory for that moment; it waits while less than 9 GB is free). Tries up to twelve of a title's pictures and uses the first that works. Blank = the pictures without a wave. |
| `HERO_CUTOUT_MODELS` | `CACHE_DIR/hero-models` | Folder with the two models it needs: `birefnet.onnx` ([BiRefNet general lite](https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx), 224 MB) and `yunet.onnx` ([YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet), finds faces the cut-out missed). |
| `TITLE_MUSIC` | `on` | A title page's **More details** lists its soundtrack albums and their songs, looked up on Wikidata and MusicBrainz (free open data, no key) the first time someone opens it, then kept for 30 days in `CACHE_DIR/title-music.json`. Also adds the Wikipedia link. `off` = no requests to those sites; crew, facts and links from TMDB still show. |
| `FILLER_GUIDE` | `on` | The filler guide for long anime (Naruto, Bleach, One Piece, Black Clover…): episode lists tag filler and mixed canon/filler episodes and **Skip filler** lets Up next pass over filler. The guide comes from [Anime Filler List](https://www.animefillerlist.com) (free, no key), read one page at a time for anime in someone's library or opened, and kept in `CACHE_DIR/filler.json` (airing shows re-read weekly, finished ones every two months). Needs TMDB. `off` = no lookups, no tags, Skip filler does nothing. |
| `IMDB_RATINGS` | `on` | Episode ratings fill TMDB's blanks (most anime have none there) from [IMDb's free datasets](https://datasets.imdbws.com), downloaded once a week (~300 MB) into `CACHE_DIR`. `off` = TMDB ratings only. |
| `IMDB_DATASETS_URL` | `https://datasets.imdbws.com` | Where those datasets are downloaded from (a mirror, or a local server in tests). |

## Medialog

Lets everyone connect their [Medialog](https://github.com/dinkelspiel/medialog) account (Edit profile → Medialog): their
Medialog library counts as watched here, and what they watch here updates Medialog. Setup: [integrations](integrations.md#medialog).

| Setting | Default | Purpose |
| --- | --- | --- |
| `MEDIALOG_URL` | `https://medialog.keii.dev` | The Medialog server's address. Set it only for another Medialog, e.g. your own. |
| `MEDIALOG_CLIENT_ID` | | The client id Medialog's `oauth:client:create` printed for Lilin. Blank = Medialog is off. |
| `MEDIALOG_CLIENT_SECRET` 🔒 | | Its client secret (shown once, when the client was created). |

## Library

| Setting | Default | Purpose |
| --- | --- | --- |
| `MEDIA_DIR` | | Folder with films and shows. Lilin needs read access to play and write access to convert, fetch subtitles, download and delete. Put qBittorrent's save path inside it. |

## qBittorrent

| Setting | Default | Purpose |
| --- | --- | --- |
| `QBIT_URL` | | qBittorrent Web UI address, e.g. `http://localhost:8081`. Enables downloads. |
| `QBIT_USER` | | Web UI user. |
| `QBIT_PASS` 🔒 | | Web UI password. |
| `QBIT_REMOVE_FINISHED` | `on` | Remove finished torrents from qBittorrent (files are kept) so nothing seeds. Tag a torrent `seed` to keep it. |
| `SCRATCH_DIR` | | Folder on a faster drive (an SSD) for unfinished downloads and conversions' temporary copies, when the library is on a hard disk. Torrents write pieces in random order, which stalls playback from the same disk. A download goes there only if it fits; qBittorrent moves it to the library when it completes, in one sequential copy. Play now keeps working during the move. |
| `SCRATCH_RESERVE_GB` | `40` | Space on the `SCRATCH_DIR` drive that downloads and conversions never use. If the drive runs low anyway, the largest unfinished download is moved back to the library drive. |
| `CONVERT_SCRATCH_DIR` | `SCRATCH_DIR\convert` | Where conversions write their temporary MP4 before it's copied next to the original. Point it at a second SSD so downloads and conversions don't share one drive. Used only when the copy fits. |
| `CONVERT_SCRATCH_RESERVE_GB` | `40` | Space on the `CONVERT_SCRATCH_DIR` drive that conversions never use, when it's not the `SCRATCH_DIR` drive. |

## Torrent search

| Setting | Default | Purpose |
| --- | --- | --- |
| `TORRENTS` | `on` | `off` hides torrent search. |
| `TV_REPORTS` | `off` | `on`: the TV apps report how each video played there (start time, stalls, errors) to House → Pulse, like the website’s player, and why a TV’s player stopped to the server’s log. |
| `LIVE_TV` | `on` | `off` parks Live TV: no Live tab, channels or TV-app entry, and picks stop downloading. See [live-tv.md](live-tv.md). |
| `LIVE_TV_NAME` | `Lilin TV` | What Live TV (always-on channels from the library) is called in the app and on the TV. The owner can override it in Settings → Live TV. |
| `LIVE_TV_PICKS_GB` | `0` (off) | Live TV picks: every 3 hours the server downloads a few popular films and shows by itself for the automatic channels (Anime, Sitcoms, Films, Documentaries, Drama, Sci-Fi & Fantasy, Action & Adventure), mostly for the channel with the fewest titles. A show gets its first season (at most 12 episodes); Balanced quality, ≤16 GB a film, ≤4 GB an episode. Picks sit in nobody's library (Add to library keeps one) and the oldest nobody kept are deleted once the picks pass this many GB or are 60 days old. The media drive always keeps 300 GB free. The owner sees the picks in Live → Your channels. |
| `CONTENT_FILTER` | `on` | Keeps adult content off the server: porn is left out of torrent search, adult release names, `.torrent` files and TMDB titles are refused before they reach qBittorrent, and a download whose files turn out to be adult is removed with its files (logged under What happened). `members` exempts the owner, `off` turns it off. |
| `CONTENT_FILTER_WORDS` | | Extra words or phrases the filter blocks, comma-separated. |
| `TPB_API` | `https://apibay.org` | The Pirate Bay API base. |
| `BOOK_ART_API` | `https://itunes.apple.com/search` | The Apple Books store search (iTunes Search API, no key) used to look up better book covers. Change it only to point at a mirror or a test server. |
| `GOOGLE_BOOKS_KEY` 🔒 | | A Google Books API key (free: a Google Cloud project with the Books API on, then Credentials → Create API key). Book blurbs then also ask Google Books, after Apple Books. Blank = Google Books is not asked. |
| `BOOK_BLURBS` | | `off` = book pages show only the file's own description (no Standard Ebooks, Wikipedia, Apple Books or Google Books lookups). |
| `BOOK_BLURB_WIKI` | `https://en.wikipedia.org/w/api.php` | The Wikipedia API book blurbs ask. |
| `TZ` | `Europe/Stockholm` | The time zone reading days are counted in (streaks, the year in books) when the reader doesn't send its own date. |
| `GOOGLE_BOOKS_API` | `https://www.googleapis.com/books/v1/volumes` | The Google Books volumes search used for blurbs. Change it only to point at a mirror or a test server. |
| `BOOK_ART_ISBN_URL` | `https://images-na.ssl-images-amazon.com/images/P/{isbn}.01._SCLZZZZZZZ_.jpg` | Where Lilin fetches a book cover by ISBN when the store search finds none. `{isbn}` is replaced. Change it only to point at a mirror or a test server. |
| `BOOK_ART_ISBN` | `on` | `off` skips the by-ISBN cover lookup (and with it the originals for film covers). |
| `BOOK_ART_OCR` | `on` | Reads book covers with Tesseract (when it's installed) and swaps film and series covers for the book's original one. `off` keeps whatever the store has. |
| `X1337_URL` | built-in list | 1337x mirrors, comma-separated, tried in order. |
| `NYAA_URL` | `https://nyaa.si` | Nyaa, searched alongside the others for anime. `off` leaves it out. |
| `KNABEN_URL` | `https://api.knaben.org/v1` | Knaben, an index over many torrent sites with live seeder counts, searched alongside the others. The best at Swedish and documentary releases. `off` leaves it out. |
| `SVT_PLAY` | on | SVT Play in Discover → Documentaries, search and as a source when no torrent can be found. Works only from a Swedish address. `off` leaves it out. See [Integrations](integrations.md#svt-play). |
| `ANILIST_URL` | `https://graphql.anilist.co` | AniList API: anime names and how their seasons line up with TMDB's. |
| `ANISKIP_URL` | `https://api.aniskip.com/v2` | AniSkip API: anime intro, credits and recap times when Lilin can't find them itself. |
| `MAL_URL` | `https://myanimelist.net` | MyAnimeList, read for a linked MAL profile's anime list and favourites. |
| `FLARESOLVERR_URL` | | FlareSolverr address, e.g. `http://localhost:8191`, for when every 1337x mirror is behind a Cloudflare check. |

## Subtitles

| Setting | Default | Purpose |
| --- | --- | --- |
| `OPENSUBTITLES_API_KEY` 🔒 | | OpenSubtitles API key (opensubtitles.com → Profile → API consumers). Enables subtitle downloads. |
| `OPENSUBTITLES_USER` | | Optional account; raises the daily download limit. |
| `OPENSUBTITLES_PASS` 🔒 | | Its password. |
| `SUB_LANGS` | `en,sv,da,no,fi,de,nl,fr,es,pt-pt,pt-br,it,pl,ar,tr,ka,tl` | Languages offered, in order. |
| `SUBSYNC` | `on` | Fix the timing of downloaded subtitles automatically (needs ffmpeg). |
| `SUBTITLE_FIX` | `on` | Fix OCR mistakes in English subtitles as they're served: lowercase names and acronyms ("cuddy", "nicu"), I/l mix-ups ("l'm", "wiIl", "ls") and lowercase sentence starts. Uses the title's TMDB cast list and learns how names are written from the library's other English subtitles (kept in `CACHE_DIR/subtitle-words.json`, refreshed daily). Files on disk are never changed. `off` serves them as they are. |
| `SUBTITLE_REFERENCE` | `on` | When an English subtitle's casing looks broken, fetch the most downloaded human-made English subtitle of the same episode or film from OpenSubtitles (kept in `CACHE_DIR/subtitle-references`) and copy how it capitalises words ("Shyamalan", "a large Coke"): only words it always capitalises, or capitalises in the same company, and never words the library writes in lowercase. Its text and timing aren't used. The next episode's is fetched ahead. `off` never fetches one. |
| `SUBTITLE_REFERENCE_RESERVE` | `10` | OpenSubtitles downloads per day kept for subtitles people ask for: references are only fetched while more than this many are left. |
| `SUBTITLE_STANDIN` | `on` | Play now: while a video's own English subtitle track is still being read from the part that has arrived, the most fitting complete English subtitle of the same episode or film (the upload named most like the file first) is fetched once from OpenSubtitles (kept in `CACHE_DIR/subtitle-references`) and fills every stretch the own track doesn't cover yet, moved onto its timing. Only used when 3 or more lines of both agree on one offset; the own track takes over as the video arrives. Stays within `SUBTITLE_REFERENCE_RESERVE`. `off` never fetches one. |
| `MAGIC_SEARCH` | `on` | MAGIc search (Search → "MAGIc search" on a description of three words or more, or when no title matches): finds films and shows from what someone remembers by searching Wikipedia's film and TV articles, scoring their opening sections against the description and matching them to TMDB through their Wikidata IDs. No language model, nothing to install; needs TMDB. A few seconds a search, one at a time, cached for a day. `off` hides it. |
| `SEARCH_INDEX` | `on` | Forgiving search: when TMDB finds nothing that fits a typed title ("mikey17", "pinochio", "onepiece"), Lilin searches for the title it most likely meant and says so ("Showing results for Mickey 17"), using an index of titles it knows: the library, what earlier searches found, and TMDB's daily title exports plus its popular lists (downloaded in the background once a week, ~35 MB, kept as a few MB in `.lilin-title-index.json`). `local` skips the downloads (library and earlier searches only); `off` turns corrections off. Episode jumps ("bleach season 2, episode 45") work either way. |
| `QUOTE_SEARCH` | `on` | Quote search (Search → **Lines**): every subtitle line saved beside the videos (English, Swedish and each person's default subtitle and app language) is indexed in `CACHE_DIR/lines.db`, so a line someone half remembers finds the films and episodes where it's said and plays from just before it. The index fills in the background (only changed subtitle files are read again, every 15 minutes) and can be deleted at any time; it is rebuilt. `off` hides it and stops the indexing. |

## Casting

| Setting | Default | Purpose |
| --- | --- | --- |
| `DLNA_DEVICES` | | DLNA description URLs for TVs that aren't discovered, comma-separated. |
| `CAST_APPLETV` | `on` | Apple TV support (needs pyatv). |
| `ATVSCRIPT` | `atvscript` on PATH | Full path to pyatv's `atvscript`. |
| `ATV_HOSTS` | | Apple TV addresses to query directly if discovery fails, comma-separated. |
| `CAST_WHEN_AWAY` | `off` | Offer TVs to visitors who aren't on the home network. |
| `ANDROID_APP_DIR` | `tv/android/dist` | Folder holding the Android TV app (`Lilin.apk` + `Lilin.json`, made by `tv/android/build.sh`), offered at `/android` on the home network. See [Android TV](android-tv.md). |

## Playback first

Streams always come before background work. These are the knobs; the defaults suit a media drive
that is a hard disk shared with downloads and conversions.

| Setting | Default | Purpose |
| --- | --- | --- |
| `STREAM_READ_KB` | `4096` | How much of a file a stream reads at a time (64–65536). Large reads keep a busy hard drive from making a player wait in its queue once per 64 KB. |
| `KEEP_ALIVE_SECONDS` | `120` | How long an idle connection stays open. Keep it longer than your reverse proxy keeps idle connections (Cloudflare Tunnel: 90 s), or the proxy sometimes reuses one just as it closes and shows a 502. |
| `LILIN_DRAIN_MAX_MINUTES` | `180` | Live updates (`supervisor.js`, see [Upgrading](upgrading-and-backups.md#live-updates)): how long the old server process may keep serving streams that started on it before it exits and players continue from the new one. `LILIN_READY_TIMEOUT_SECONDS` (180) is how long a new process may take to start before the update is called off; `LILIN_SETTLE_SECONDS` (5) is how long it must stay up before the old one steps back.
| `UV_THREADPOOL_SIZE` | `16` | Threads Node reads files with (Node's own default is 4). `start-lilin.cmd` and the Docker image set 16; with many streams from a hard drive, 4 makes players wait on each other. Must be set before Node starts. |
| `PHONE_STREAMS_MAX` | `3` | Phone-quality streams (a live 1080p or 720p version of a big file, for phones) that may run at once. Each uses one GPU encoder session; a new one stops one nobody has asked anything of for a minute, else the one idle longest. Live browser streams that make a new picture (`LIVE_BROWSER_STREAMS`) count too; ones that copy the picture don't (no encoder session). |
| `PLAY_NOW_ENGINE` | `auto` | Play now's helper, [playhead](https://github.com/Tjabooo/playhead). It runs next to qBittorrent (which still downloads, seeds and files the video) and fetches what the player needs next first: the start, the spot you seek to, and pieces stuck on a slow peer. Lilin downloads its pinned release (checksum checked) into `DATA_DIR/bin`, and binds it to qBittorrent's interface address. If that binding can't be mirrored, it stays off. `qbit` turns it off. |
| `PLAYHEAD_BIND_ADDRESS` / `PLAYHEAD_BIND_INTERFACE` / `PLAYHEAD_UNBOUND` | from qBittorrent | Where playhead may connect, when qBittorrent's binding can't be mirrored (Windows interface IDs). playhead refuses to start when that address is missing, and closes every connection when it goes away. |
| `PLAYHEAD_DNS` | `1.1.1.1, 9.9.9.9` | Resolvers playhead uses through the tunnel for tracker names. |
| `PLAYHEAD_BIN` | | Your own playhead build instead of the download. |
| `PARTIAL_STREAMS` | `on` | Play now: watch a video while qBittorrent is still downloading it, as a live stream of up to 1080p. Each stream counts towards `PHONE_STREAMS_MAX`. `off` plays finished files only. |
| `LILIN_PRIORITY` | `above_normal` | CPU priority of the Lilin process: `above_normal`, `normal` or `high`. On Windows its I/O and memory priority are always set to normal, also when it runs as a scheduled task (whose default is low I/O priority, which made streams stall behind downloads). |
| `BACKGROUND_PRIORITY` | `below_normal` | CPU priority of background jobs (conversions, browser copies, timeline previews, credits, subtitle sync, clip and note copies, OCR): `below_normal`, `idle` or `normal`. |
| `BACKGROUND_IO` | `normal` | Windows: I/O and memory priority of those jobs: `normal`, `low` or `very_low`. `low` makes their disk reads wait for a stream's and their cached pages leave RAM first, but slows a conversion 3–4x while anyone watches; try it only if streams still stall during background work. |
| `BACKGROUND_SERIAL_DRIVES` | empty (off) | Hard drives where conversions take turns instead of all reading at once: drive letters on Windows (e.g. `E` or `E,F`), the folders the drives are mounted at on Linux and macOS (e.g. `/mnt/media` or `/mnt/hdd1,/mnt/hdd2`). Several conversions on one hard drive spend their time seeking between files (5 readers together got ~70 MB/s from a disk that streams 200+ MB/s to one). A copy someone is waiting to play skips the queue; players, timeline previews and credits never wait. Leave SSDs out. |
| `BACKGROUND_READS_PER_DRIVE` | `1` | How many conversions may read one of those drives at once. |
| `LIVE_SEEDERS` | `on` | Before a Download picks a release, Lilin asks five public trackers (UDP) how many are really sharing each one, since the torrent sites' own counts can be years old. Asked from the address qBittorrent is bound to, so through the same VPN; when that address is missing, or qBittorrent is bound to something Lilin can't use, nothing is asked. `off` goes by the sites' numbers. |
| `TORRENT_LINE_CHECK` | `on` | Before a download counts as dead (no seeders, no data) or too slow and is replaced, Lilin checks that qBittorrent's connection passes traffic at all: a TCP connection to 1.1.1.1, 8.8.8.8 and 9.9.9.9 (port 443, nothing sent) from the address qBittorrent is bound to, at most once a minute while something downloads. While it fails (a VPN tunnel that is down, the router restarting) nothing is removed, and waiting times start over when it works again. `off` skips the check. |
| `QBIT_PLAYBACK_LIMITS` | `on` | While anyone is streaming, switch qBittorrent to its alternative speed limits (set them in qBittorrent: Options → Speed). Lilin turns them off again afterwards, unless they were already on. |
| `PLAYBACK_IDLE_SECONDS` | `60` | How long after the last stream downloads go back to full speed. |

## Conversion

| Setting | Default | Purpose |
| --- | --- | --- |
| `CONVERT` | `on` | Make MP4 copies of MKV, AVI, WebM and similar files so they play on iPhone and Apple TV (needs ffmpeg). |
| `CONVERT_DELETE_ORIGINAL` | `off` | Delete originals after conversion, including ones converted while qBittorrent still had them once it no longer does. Never applies to files qBittorrent owns. All subtitle tracks are first copied unchanged into `<name>.subtitles.mks` (MP4 can't hold Blu-ray/DVD image subtitles); if that fails, or the MP4 copy's length doesn't match, the original is kept. |
| `CONVERT_DETACHED` | `on` | Run each conversion in a process of its own (`src/convert-runner.js`), so restarting or updating Lilin doesn't throw away a half-done copy: the next start picks the running conversion up again and finishes it. `off` runs ffmpeg inside the server, so a restart starts the conversion over. Under systemd the conversion runs as a transient unit of its own (`lilin-convert-…`), because stopping a service stops everything in it; that works for a user service and for a system service running as root. A system service with `User=` can't start units, so there a restart still starts running conversions over. |
| `LIVE_BROWSER_STREAMS` | `0` | `1` = no browser copies at all. A browser that can't play a file as it is gets a live stream of it instead, made while it watches (the same engine as the phone streams): when only the sound won't play (AC-3, E-AC-3, DTS, TrueHD in Chrome or Firefox) or is out of step, the picture is copied as it is and the sound made live as stereo AAC (MP4/MOV files; starts in a fraction of a second, no GPU); when the picture won't play (HEVC without HEVC support, AV1 or VP9 the browser doesn't decode smoothly, 10-bit H.264), H.264 is made live at the file's size up to 1080p, HDR tone-mapped. Those count towards `PHONE_STREAMS_MAX` and fall back to the CPU like phone streams. A language picked in the Audio menu plays from the live stream too (no single-language copies). Nothing is prepared ahead (`BROWSER_H264_DAYS`, `PREPARE_NEXT_EPISODES` are ignored) and the copies already in `AUDIO_FIX_DIR` are deleted by the next scan. MKV files still get their MP4 copy. A Samsung TV can't get a relabelled copy of HEVC marked `hev1`, and manual audio corrections of downloaded MP4s can't be made. `0` = browser copies as below. |
| `BROWSER_H264_DAYS` | `14` | HEVC files added within this many days get an H.264 copy for browsers without HEVC right away; older ones when first played. `0` = off. |
| `PREPARE_NEXT_EPISODES` | `2` | Browser copies prepared ahead for the next episodes. `0` = off. |
| `KEEP_AHEAD_EPISODES` | `2` | Episodes downloaded ahead of the one being watched (two minutes in, into the next season too; anime follow the dub choice, or get the usual copy when there is no dub). What isn't found is searched for again, and an episode that isn't out yet comes when it airs, for 21 days after they last watched the show. `0` = off, max `5`. |
| `TIGHT_DISK_GB` | `500` | Episodes download on Best Quality until the media drive has less than this many GB free; below it, shows take Balanced (smaller) copies. Films are not affected. `0` = always Best. |
| `SEASON_WINDOW_EPISODES` | `0` | Download season asks for this many episodes (the one the person is up to and the next ones, switched on inside the season pack); Keep ahead brings the rest as they watch. `0` = the whole season. |
| `FFMPEG`, `FFPROBE` | on PATH | Full paths to ffmpeg and ffprobe. |
| `AUDIO_FIX_DIR` | `audio` in `CACHE_DIR` | Where browser copies (audio-fixed and H.264) are kept. |
| `BROWSER_COPIES_MAX_GB` | `150` | Size cap for browser copies. When a new one needs room, the ones watched longest ago are deleted (none watched in the last 3 hours). Copies made in the background never push others out; they wait. `0` = no cap. |
| `MIN_FREE_GB` | `20` | Free space conversions leave on every drive they write to. Browser copies on that drive are deleted first if that helps; otherwise the conversion waits. `0` = off. |

Video is encoded with NVIDIA NVENC when ffmpeg has a working `h264_nvenc`, otherwise with libx264 on
the CPU. See [hardware-acceleration.md](hardware-acceleration.md).

## Clean-up

| Setting | Default | Purpose |
| --- | --- | --- |
| `MEDIA_FREE_GB` | `0` | Free space to keep on the media drive, in GiB. Set a positive target to enable disk-pressure eviction. `0` disables it. |
| `CLEANUP_MIN_AGE_DAYS` | `30` | Minimum age for ordinary clean-up. Disk pressure can remove younger downloads. |
| `CLEANUP_IDLE_DAYS` | `30` | ...and only when nobody has watched it (or, for a show, any of its episodes) in this many days. `node src/cleanup.js` lists what would go; `--run` deletes it now. With `MEDIA_FREE_GB` on, 3 is the least. |
| `CLEANUP_UNOPENED_EPISODES` | `0` | `1`: a show someone watches only holds on to the episodes that have been opened and the next few after each viewer's place (as many as `KEEP_AHEAD_EPISODES`, at least 3). Unopened ones past that go once they're older than `CLEANUP_MIN_AGE_DAYS`; keep-ahead fetches them again as people get there. |
| `MOVIE_PARK_HOURS` | `0` | A film someone started that nobody has played for this many hours leaves the disk; each person's place is kept, their Continue watching card stays, and Play now fetches it again from that place. `0` = off. |
| `DELETE_FINISHED` | `0` | `1`: a film or episode leaves the disk 10 minutes after the person who downloaded it finishes it (or marks it watched), unless someone else is partway through it or it was copied in by hand. |
| `DELETE_AFTER_PHONE` | `0` | `1`: a film or episode that wasn't on the server when someone pressed **Download to phone** is fetched for the phone only. It is deleted from the server 10 minutes after every phone copy of it has been saved, unless someone else has it, someone started watching it, or it was downloaded the usual way as well. The phone copy itself stays for `TRAVEL_KEEP_DAYS`. |

### Making room for downloads

On a 916 GiB drive, `MEDIA_FREE_GB=100` aims to keep usage below 90%. Lilin checks the drive every minute and before choosing a download. It counts queued writes and checks the chosen size again before adding a smart download. For a season pack this estimate covers only the requested episodes (`SEASON_WINDOW_EPISODES`). `TIGHT_DISK_GB` still controls quality independently.

Lilin removes unopened downloads oldest first, leaving unopened episodes of recently watched shows until other unopened titles run out. Next come videos watched longest ago. It checks free space after each removal and stops at the target. Only downloads on the affected drive qualify. A manual copy (`existing` in any library), a saved place, playback in the past seven days, an active stream, a Watch Together room or a busy conversion rules a file out. Removing a shared download takes it out of every library. Watch history and progress stay in place.

While enabled, ordinary clean-up waits at least seven idle days and film parking, if enabled, waits at least 168 hours. Paused films keep their Continue watching cards through parking. `DELETE_FINISHED` can still remove a finished download when nobody else is partway through it. If safe files run out, a download may still have to wait. The target is a reserve, not a hard quota. Actual file sizes, outside writes and downloads with unknown sizes can change free space between checks.

## Nightly janitor

`node tools/janitor.mjs` does the routine housekeeping and writes a report to `<CACHE_DIR>/janitor/reports`.
Run it nightly: on Windows `scripts\windows\install-janitor-task.ps1` registers the "Lilin janitor" task (05:00),
elsewhere use cron. `--dry-run` shows what it would do and changes nothing. It frees Cloudflare Access seats
when they run low, deletes old folders in the quarantine folder that carry a `MANIFEST.tsv` and a date in
their name (`broken-downloads-20261205`), lists broken videos in the library (zero-filled downloads; report
only, nothing is moved), checks the subtitle doctor still runs, and reads how playback went since the last
run (House → Pulse): when someone had a rough session (3 or more stalls, more than 30 s to start, an error) the
summary gets a "Rough nights" part with the counts and the three worst. The summary goes to `JANITOR_NOTIFY_CMD`
only when something happened or needs you.

| Setting | Default | Purpose |
| --- | --- | --- |
| `JANITOR_SEATS_MAX` | `45` | Above this many taken Access seats, free the seats of addresses without a Lilin account and of people idle for `JANITOR_SEAT_IDLE_DAYS`. Owners keep theirs. |
| `JANITOR_SEAT_IDLE_DAYS` | `15` | Days since the last Cloudflare sign-in. A freed person just takes a seat again when they next sign in. |
| `JANITOR_QUARANTINE_DIR` | | Folder where files set aside by hand wait. Sizes are reported; nothing without a manifest and a date is deleted. |
| `JANITOR_QUARANTINE_DAYS` | `14` | Age at which a dated folder with a `MANIFEST.tsv` is deleted. Older leftovers without one are mentioned once a week. |
| `JANITOR_SWEEP` | `on` | `off` skips the broken-video check. |
| `JANITOR_SWEEP_DIRS` | `MEDIA_DIR` | Folders to check, separated by `;` or `,`. Each video is read again only when its size or time changes (17 small reads). |
| `JANITOR_SWEEP_MAX_FILES` | `1500` | Videos checked per night; the rest wait for the next nights, newest first. |
| `JANITOR_SWEEP_MINUTES` | `15` | The check stops after this long. |
| `JANITOR_STATE_DIR` | `<CACHE_DIR>/janitor` | State, reports and the Access user list backups. |
| `JANITOR_NOTIFY_CMD` | | Command that gets the summary on standard input, e.g. a chat bot's post command or `mail -s Lilin you@example.com`. |

## Download to phone

| Setting | Default | Purpose |
| --- | --- | --- |
| `TRAVEL_DIR` | `travel` in `CACHE_DIR` | Where phone copies (Small 480p and Standard 720p MP4s) are kept. |
| `TRAVEL_KEEP_DAYS` | `7` | A phone copy is deleted this many days after anyone last asked for or downloaded it. |
| `TRAVEL_MAX_GB` | `50` | Size cap for phone copies. When a new one doesn't fit, copies everyone has already downloaded go first, oldest first. |

## Notes

| Setting | Default | Purpose |
| --- | --- | --- |
| `NOTES_FILES_DIR` | `.lilin-notes-files` in `DATA_DIR` | Where Notes attachments are stored. Copy existing files before changing it. |
| `NOTES_OCR` | on | Text in Notes images becomes searchable: Windows OCR on Windows, Tesseract elsewhere when installed. `off` disables it. |
| `TESSERACT` | `tesseract` on PATH | Full path to Tesseract. |

## Closed page

While Lilin is closed (`node maintenance.js owners --closed --everyone`), the page can take email addresses from people
who want to hear when it is back.

| Setting | Default | What it does |
| --- | --- | --- |
| `CLOSED_NOTIFY_BACKUPS` | | Comma-separated mount points. Each sign-up is saved in `<DATA_DIR>/closed-notify.json` and copied to `<mount>/lilin-backup/` on every one of these that is mounted (unmounted ones are skipped). |

## House

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOUSE_TOKEN` 🔒 | generated by setup | Shared secret for `agents/lilin-house` on your Linux machines. Reports are only accepted from the home network. |
| `SCREENTIME_TOKEN` 🔒 | generated by setup | Bearer token for `POST /api/screentime` from the [screentime](https://github.com/Tjabooo/screentime) daemon. |
| `SCOUT_TOKEN` 🔒 | generated by setup | Bearer token for the idea scout runner ([agents/lilin-scout](integrations.md#idea-scout)), which posts ideas to the owner's idea inbox and reports on builds through `/api/scout/ideas`. Blank = the scout is off. |
| `ADGUARD_URL` | | AdGuard Home web UI, e.g. `http://localhost:3000`. |
| `ADGUARD_USER` | | AdGuard Home user. |
| `ADGUARD_PASS` 🔒 | | AdGuard Home password. |
| `WOL_BROADCAST` | | Extra Wake-on-LAN broadcast addresses, comma-separated. |
| `UPLOAD_MBPS` | | Your internet upload speed in Mbit/s, for the Sharing meter. |
| `NVENC_SESSION_LIMIT` | `8` | Hardware encodes the GPU runs at once. |
| `LOAD_SAMPLER` | on (Windows, Linux) | `off` stops sampling the machine (Windows performance counters, Linux `/proc`) and `nvidia-smi` every 5 seconds. Not available on other systems. |
| `NVIDIA_SMI` | `nvidia-smi` on PATH | Full path to `nvidia-smi`. |
| `TORRENT_VPN_STATUS` | `%ProgramData%\TorrentVpn-Status\status.json` on Windows | Status file written by [tools/torrent-vpn](../tools/torrent-vpn/README.md). On Linux set it to `/var/lib/torrent-vpn/status.json` ([tools/torrent-vpn/linux](../tools/torrent-vpn/linux/README.md)). |

## Clips

| Setting | Default | Purpose |
| --- | --- | --- |
| `CLIPS_DIR` | | Folder game clips are synced to (`Kept/<game>/`, `Trimmed Clips/`). Blank hides the Clips tab. |

## Moments

Moments are short pieces (2 s to 3 min) of a film or episode that people cut in the player (⋯ → Clip a moment) and send to friends or share by link. See [architecture.md](architecture.md#moments).

| Setting | Default | Purpose |
| --- | --- | --- |
| `MOMENTS_DIR` | `moments` in `CACHE_DIR` | Folder for the cut moments (small H.264 MP4s, a thumbnail and subtitles each). |
| `MOMENTS_DAYS` | `30` | Days a moment, and its link, is kept. The person who made it can delete it sooner. |
| `MOMENTS_MAX_GB` | `20` | Space all moments together may use. Past it the oldest are deleted first. |

## Read (manga, manhwa and manhua)
A Read tab with Latest updates from every source, Popular, Continue reading, Following and search, a series page with every chapter, and a reader (a long strip for webtoons, pages right to left for manga). The fetching is done by [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server); see [manga.md](manga.md) for setting it up.

| Setting | Default | Purpose |
| --- | --- | --- |
| `MANGA_URL` | | Address of Suwayomi-Server, e.g. `http://127.0.0.1:4567`. Blank = no Read tab. |
| `MANGA` | `on` | `off` hides the Read tab for everyone, even with `MANGA_URL` set. |
| `MANGA_EMAILS` | | Limits the Read tab to these people, comma-separated. Blank = everyone signed in. |
| `MANGA_SOURCES` | | Sources to show, in this order, by name (`Asura Scans,MangaDex`). Blank = every installed source in `MANGA_LANGS`, by name. |
| `MANGA_LANGS` | `en` | Source languages to show, comma-separated (`en,all`). |
| `MANGA_ASURA_API` | `https://api.asurascans.com/api` | Asura Scans' public API, for the manhwa chart on the Read front page (popularity, rating, genres). AniList's charts need nothing. |
| `MANGA_AHEAD` | `3` | Chapters downloaded ahead of each follower's place in a series they follow. `0` = only Suwayomi's own new-chapter downloads. |
| `MANGA_USER` | | Suwayomi's basic-auth user, if it has one. |
| `MANGA_PASSWORD` | | Suwayomi's basic-auth password. |


## Books
The Books tab: a watched folder of EPUB, PDF and TXT files, uploads, Discover (a book source) and a reader. On by default. More in [books.md](books.md).

| Setting | Default | Purpose |
| --- | --- | --- |
| `BOOKS` | `on` | `off` hides the Books tab for everyone. |
| `BOOKS_EMAILS` | | Limits the Books tab to these people, comma-separated. Blank = everyone signed in. |
| `BOOKS_DIR` | `./Books` | The watched folder; relative paths are from `DATA_DIR`. |
| `BOOKS_UPLOAD` | `everyone` | Who may upload and add from Discover: `everyone`, `owners` or `off`. Restricted people never can. |
| `BOOKS_MAX_MB` | `100` | Largest upload or download, in MB. |
| `BOOKS_LOOKUP` | `on` | Find missing covers and blurbs on Open Library. |
| `BOOKS_WARM` | `on` | `off` skips filling Discover's shelves and blurbs ahead at start-up (a test server, or Open Library refusing this address). |
| `BOOK_ART` | `on` | Book covers from the Apple Books store first (publisher artwork); `off` keeps Open Library's. |
| `BOOKS_LANGS` | `en` | Languages Discover asks Gutendex for, comma-separated. |
| `BOOK_PROVIDER` | `gutendex` | Discover's source: `gutendex`, `openlibrary` or `custom`. |
| `GUTENDEX_URL` | `https://gutendex.com` | Gutendex (Project Gutenberg's catalogue API) or a mirror. |
| `BOOKS_CLASSICS` | `on` | Pre-1930 books in Discover come from Project Gutenberg first. |
| `GUTENBERG_URL` | `https://www.gutenberg.org` | Project Gutenberg itself (OPDS search + EPUBs). |
| `OPENLIBRARY_URL` | `https://openlibrary.org` | Open Library. |
| `OPENLIBRARY_COVERS_URL` | `https://covers.openlibrary.org` | Open Library's covers. |
| `ARCHIVE_URL` | `https://archive.org` | Where Open Library's public-domain scans download from. |
| `CUSTOM_PROVIDER_BASE_URL` | | Your own catalogue that answers in the standard book JSON (also `CUSTOM_BOOK_PROVIDER_URL`). |
| `CUSTOM_PROVIDER_API_KEY` | | Optional Bearer token, sent only to that catalogue. |

## Invites

Invites add people to the email list your Cloudflare Access policy allows. See
[remote-access.md](remote-access.md#invites).

| Setting | Default | Purpose |
| --- | --- | --- |
| `CF_API_TOKEN` 🔒 | | Cloudflare API token with "Zero Trust: Edit" on the account. |
| `CF_ACCOUNT_ID` | | Cloudflare account ID. |
| `CF_ACCESS_LIST_ID` | | ID of the email list (Zero Trust → Reusable components → Lists). |
| `INVITE_DAYS` | `7` | How long an invite link stays valid. |
| `OIDC_CLIENT_ID` | | With the two below: Lilin becomes Cloudflare Access's login method, so people sign in with a Lilin password and invites sign people straight in ([remote-access.md](remote-access.md#lilin-as-the-sign-in-for-access-no-email-codes)). |
| `OIDC_CLIENT_SECRET` | | Long random string, also entered in the Access login method. |
| `OIDC_REDIRECT_URIS` | | Comma-separated; for Access `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`. |
| `ACCOUNT_ID_DOMAIN` | `accounts.<PUBLIC_URL host>` | Username accounts (people who sign in with @username, not an email) are known inside Lilin and on the Access email list as `<uuid>@<this>`. Never shown; changing it later strands existing username accounts. |

## Previewing a redesign

`PREVIEW_DIR` lets you try a new web app on the real server, with the real library, before anyone else
sees it:

1. Check the branch out next to the live copy, e.g. `git worktree add ../lilin-preview redesign`.
2. Set `PREVIEW_DIR` to its `public` folder (absolute path) and restart Lilin once.
3. Open `https://your-lilin/preview` in the browser that should see it. `/preview/off` goes back.

Pull new commits into the worktree to update the preview; static files are read on every request, so
no restart is needed, and open preview pages offer a reload like after a normal update. The preview
uses the live API, so a server change it relies on has to be live first.

