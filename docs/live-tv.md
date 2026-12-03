# Live TV: on, off and back on

`LIVE_TV=off` in `.env` parks Live TV. The code stays in place. Bring it back with `LIVE_TV=on` (or delete the
line) and one restart.

While it's off:

- The Live tab is gone, along with its channels, its search results and House → Your channels.
- `/api/live*` answers 404. The TV app hides its Live TV button the next time it starts.
- Watch with someone (friends' rooms, watch parties, Pick together) moves to You → Watch with someone.
- Picks (`LIVE_TV_PICKS_GB`) start no new downloads. Unfinished ones are stopped and deleted. Finished ones leave
  by the usual rule: nobody has watched or kept them for 7 days. Anything someone kept stays.
- Nothing saved is lost: the owner's channels (`.lilin-channels.json`), channel chat (`.lilin-live-chat.json`)
  and the picks list (`.lilin-tv-picks.json`).

Leave `LIVE_TV_PICKS_GB` set while it's off: the leftover picks are only cleaned up while it's above 0. If Live TV
comes back without automatic downloads, set it to 0 after the leftovers are gone.

Where the switch is read: `LIVE_TV` in `src/server.js`, `liveTv` in `/api/status`, `liveOn` in `public/routes.js` and
`public/app.js`, `parked` in `src/tv-picks.js` and `live_off` in `tv/rust`.
