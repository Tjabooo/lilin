# Read: manga, manhwa and manhua

The Read tab is a reader for comics: Japanese manga, Korean manhwa and Chinese manhua. It shows Latest updates
from every source (each series with its newest chapters), Popular per source, your Continue reading and
Following shelves, and searches every source at once. A series page has its details, Follow and every chapter;
the reader shows webtoons as one long strip and manga as pages, right to left. Both can be changed per series
(the cog in the reader). Everyone has their own place in every chapter, and Activity shows who started reading what.

Lilin doesn't fetch anything itself. [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) does: it runs
the same source extensions as Mihon/Tachiyomi, so whatever sources it has are what the Read tab shows. Lilin talks
to its API, passes page images through, and keeps who read what and who follows what in its own database.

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
