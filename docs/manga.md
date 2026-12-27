# Read: manga, manhwa and manhua

The Read tab is a reader for comics: Japanese manga, Korean manhwa and Chinese manhua. Its front page, per type
(All, Manga, Manhwa, Manhua), has a Top 10, your Continue reading and Following shelves, genre chips (Isekai,
Romance, Murim & cultivation, Regression, Villainess, …) and rows: what's trending, all-time favourites, top
rated, finished series, a row per genre and New chapters from your sources. Search looks through every source at once. A series page has its details, Follow and every chapter;
the reader shows webtoons as one long strip and manga as pages, right to left. Both can be changed per series
(the cog in the reader). Everyone has their own place in every chapter, and Activity shows who started reading what.

Lilin doesn't fetch anything itself. [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) does: it runs
the same source extensions as Mihon/Tachiyomi, so whatever sources it has are what the Read tab shows. Lilin talks
to its API, passes page images through, and keeps who read what and who follows what in its own database.

## Where the charts come from

The rankings aren't your sources' own lists (those are mostly "recently updated"):

- **Manhwa**: [Asura Scans](https://asurascans.com)' public API: its popularity rank, rating, bookmarks and genres.
  No sign-in. `MANGA_ASURA_API` points elsewhere if it moves.
- **Manga and manhua** (and the cross-type rows): [AniList](https://anilist.co): trending, popularity and score by
  country of origin, with its genres and tags (a tag counts at 60 % or more). One request builds a whole page,
  kept an hour; it shares the anime pages' spaced queue, so it stays inside AniList's rate limit.

A chart entry isn't something to read yet. Opening one finds it on your sources: Asura's own series on its Asura
source by slug, everything else by title (English, romaji and synonyms) on the sources best for that type, Asura
and Flame first for manhwa, Weeb Central and MangaFire first for manga. A match with no chapters (MangaDex often
has licensed manga without them) is only used when nothing else has it. The answer is kept in `manga_link`; the
first few of every row are looked up in the background so most taps open at once. Not found is asked again after
a day. Covers and banners from Asura's and AniList's CDNs go through Lilin (`/api/manga/art`), shrunk and kept a week.

## Following and downloads

Follow on a series adds it to Suwayomi's library. Suwayomi then checks it for new chapters on its own timer
(`UPDATE_INTERVAL`) and downloads them; Lilin also asks it to download the next few chapters after each follower's
place (`MANGA_AHEAD`, 3 by default), so a followed series reads from disk and stays readable if the source takes it
down. Series nobody follows are read live from the source. When the last follower unfollows, the series leaves
Suwayomi's library (downloaded chapters stay until you delete them in Suwayomi).

## Importing from Asura Scans

Import from Asura on the Read tab brings over someone's Asura bookmarks and reading history. It gives them a
bookmark, *Send to Lilin* (or the same code to paste in the browser console), to click on asurascans.com while
signed in. That code reads their bookmarks (`/api/me/bookmarks`) and history (`/api/me/read-chapters`, or the
signed-out `read_chapters_local`) from Asura's own API, using Asura's sign-in in that page (it never reaches Lilin),
and opens Lilin with the list. Lilin asks before importing, then finds each series on the Asura source, marks the
chapters up to the last one read, and (if they tick it) follows their bookmarks. Where someone is already further in
Lilin, that place stays. It needs the Asura Scans source installed in Suwayomi.

## Setting it up

### Docker Compose

The `manga` profile in [docker-compose.yml](../docker-compose.yml) runs Suwayomi next to Lilin:

```sh
docker compose --profile manga up -d
```

and in `lilin.env`:

```sh
MANGA_URL=http://suwayomi:4567
```

Downloads go to `./manga` (or `MANGA_PATH`).

### Lilin installed directly

Run Suwayomi where Lilin can reach it, only on the machine itself:

```sh
docker run -d --name suwayomi --restart unless-stopped -p 127.0.0.1:4567:4567 \
  -e WEB_UI_ENABLED=false -e AUTO_DOWNLOAD_CHAPTERS=true -e AUTO_DOWNLOAD_EXCLUDE_UNREAD=false -e UPDATE_INTERVAL=6 \
  -e EXTENSION_STORES='["https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json"]' \
  -v /srv/suwayomi:/home/suwayomi/.local/share/Tachidesk \
  -v /srv/manga:/home/suwayomi/.local/share/Tachidesk/downloads \
  ghcr.io/suwayomi/suwayomi-server:stable
```

and set `MANGA_URL=http://127.0.0.1:4567` in Lilin's `.env`. Restart Lilin; the Read tab appears for everyone
(or only for `MANGA_EMAILS`).

Keep Suwayomi off the internet: it has no accounts of its own unless you turn on its basic auth (then set
`MANGA_USER` and `MANGA_PASSWORD`). Everyone reaches the comics through Lilin, behind Lilin's sign-in.

### Sources

Install sources with Suwayomi's API (or turn its web UI on for a moment with `WEB_UI_ENABLED=true`). With the
API, from the machine running it:

```sh
gql() { curl -s http://127.0.0.1:4567/api/graphql -H 'content-type: application/json' -d "{\"query\":\"$1\"}"; }
gql 'mutation{fetchExtensions(input:{}){extensions{pkgName name lang}}}'   # what the store has
gql 'mutation{updateExtension(input:{id:\"eu.kanade.tachiyomi.extension.en.asurascans\",patch:{install:true}}){extension{name}}}'
```

Then pick which ones show, and in what order, with `MANGA_SOURCES` (by name, without the language:
`MANGA_SOURCES=Asura Scans,Flame Comics,MangaDex`). Sources whose site sits behind Cloudflare's checks work better
with [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr): set Suwayomi's `FLARESOLVERR_ENABLED=true` and
`FLARESOLVERR_URL`.

The sources you add are yours to answer for: read what you have the right to read.

## Settings

All in [configuration.md](configuration.md#read-manga-manhwa-and-manhua): `MANGA_URL`, `MANGA`, `MANGA_EMAILS`,
`MANGA_SOURCES`, `MANGA_LANGS`, `MANGA_AHEAD`, `MANGA_USER`, `MANGA_PASSWORD`.

## Troubleshooting

- **No Read tab**: `MANGA_URL` isn't set, `MANGA=off`, or you're not in `MANGA_EMAILS`. Lilin needs a restart
  after changing them.
- **"No sources yet"**: Suwayomi has no sources installed in `MANGA_LANGS`, or none named in `MANGA_SOURCES`.
- **One source "not answering"**: the site is down or blocking Suwayomi (Cloudflare). FlareSolverr usually helps;
  otherwise the other sources keep working.
- **"Checking chapters…" on Latest updates**: the newest chapters of each series are fetched a few at a time in
  the background; they fill in within a minute.

## Reading, round 2

- **Endless strip**: in Scroll, the next chapter is fetched and joined on under the current one as you near the end;
  the chapter you leave behind is saved as read. At most four chapters stay in the page.
- **Auto-scroll**: the play button in the strip's bottom bar; speed in the cog. A touch takes over.
- **Flip pages**: two pages side by side on a wide landscape screen (the cover and wide pages alone; right to left for
  manga), pinch and double-tap zoom, and **Panel by panel** (cog): panels found from the page's gutters
  (`panelsFromLum`), each tap zooms to the next.
- **Where you left off**: after three days away, a strip of the last pages read.
- **New chapter alerts**: every 20 minutes the server compares each followed series' chapter list (from Suwayomi's own
  database) with the last one it saw (`manga_seen`) and notifies the followers (push kind `chapter`, switchable).
- **Offline** (series sheet) keeps the chapters' pages in the browser for reading without a connection. `offline.html` lists
  them and `kept-comic.html` opens them in the same reader as always (`public/comic-reader.js`, used by the Comics tab too).
  - `public/comics-offline.js`: the place in a chapter is written to the device before it's sent; what couldn't be sent
    (places, reading time) goes once Lilin answers, with when it was read. If another device read on in the same chapter
    since, that place stays.
  - Changing a file in `COMIC_FILES` (`sw.js`) needs a new `OFFLINE_CACHE` number, or devices keep the old offline reader.
- Time spent reading counts towards the reading streak on the Books tab.
