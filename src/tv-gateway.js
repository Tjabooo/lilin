// The TV apps' way in from anywhere: /c/tv/<path> is <path>, for the few paths a TV app uses.
//
// Behind Cloudflare Access (docs/remote-access.md) only /c/... answers without the Access login, which a
// TV can't do. So an app built with https://<your Lilin>/c/tv as its address (tv/android) sends
// everything here, and Lilin checks it like this instead:
//   * the TV app's own files, the sign-in code (pairing) and the app's update are open;
//   * the API calls the TV app makes need the TV's own session (X-Lilin-Session, from pairing), which
//     the normal sign-in check enforces; anything else is "Not found";
//   * cookies are dropped, so a browser's Lilin session never works through here.
// /play/... links are signed for one video, and already public.
export const TV_GATEWAY = '/c/tv';

const OPEN = [
  /^\/tv\/sv\.js$/, // the Swedish lines the shells use (the Rust app has its own copy compiled in)
  /^\/tv-rs\/[\w.-]+\.(js|wasm|png)$/, // the Rust TV app (host.js, lilin_tv.wasm, wordmark.png)
  /^\/fonts\/[\w.-]+\.woff2$/,
  /^\/api\/(health|status)$/,
  /^\/api\/tv\/pair\/(start|poll)$/,
  /^\/api\/tv\/version$/, // is there a newer TV app? (tv-version.js: two version stamps, nothing private)
  /^\/api\/auth\/logout$/, // removing a profile from a TV ends its session
  /^\/api\/tv\/profiles\/inbox$/, // profiles added for this TV (tv-profiles.js; the device key is the secret)
  /^\/android(\/|\.apk|\.json)?$/,
  /^\/play\//,
];
// What the TV app asks for: tv/rust/src (tests/tv-gateway.test.mjs checks every call).
const SIGNED_IN = [
  /^\/api\/notices\/(pending|[a-f0-9]{8}\/seen)$/, // read and acknowledge only
  /^\/api\/library$/,
  /^\/api\/me\/progress$/,
  /^\/api\/me\/(doze|seen|continue\/hide)$/, // Go back after dozing off; watched marks and Remove from Continue watching (screens/options.rs)
  /^\/api\/downloads$/,
  /^\/api\/downloads\/smart(\/[\w-]+)?$/,
  /^\/api\/discover\/(genres|genre|home|list|aired)$/,
  /^\/api\/docs\/(home|category)$/,
  /^\/api\/svt\/(add|title)$/,
  /^\/api\/search$/,
  /^\/api\/title\/(movie|tv)\/\d+\/(page|cast|song)$/, // song: the credits card
  /^\/api\/person\/\d+$/, // an actor's page (src/person.js)
  /^\/api\/tv\/[^/]+\/seasons$/,
  /^\/api\/tv\/\d+\/season\/\d+$/, // one season's episodes, for a show page's episode row
  /^\/api\/play-link$/,
  /^\/api\/part\/(open|status)$/, // Play now: another audio track or a fresh link (open); the download's state (status), to hand over to the finished file
  /^\/api\/tv\/play$/, // Play first: what to do about a title (src/tv-play.js)
  /^\/api\/title\/movie\/\d+\/copies$/, // only cinema recordings? (src/copy-check.js)
  /^\/api\/vibes(\/[a-z0-9-]{1,40})?$/, // Discover's Moods
  /^\/api\/media\/lib\/[^/]+\/(intro|recap|credits|still)$/, // still = Continue watching's frame where you stopped
  /^\/api\/media\/lib\/[^/]+\/preview(\/\d{1,4}\.jpg)?$/, // the pictures over the bar while you skip through a video
  /^\/api\/subs\/(fetch|langs|sync|off)$/, // sync: Play now subtitles re-read while the video downloads (TV, 7d8d66f); off: Off remembered
  /^\/api\/subs\/file\//,
  // Live TV: the guide, tuning in, and the channel's room (clock, heartbeats, leaving)
  /^\/api\/live$/,
  /^\/api\/live\/[\w-]{1,40}\/tune$/,
  /^\/api\/watch\/clock$/,
  /^\/api\/watch\/[A-Za-z0-9_-]{24}\/(heartbeat|leave|join|control|play-link|part-status)$/,
  /^\/api\/watch\/(open|parties)$/, // Watch Together: rooms this person may join
  /^\/api\/watchlist$/, // My list: the row, and the button on a title page
  /^\/api\/tv\/settings$/, // the few account settings the TV's Settings may change
  /^\/api\/reviews$/, // a film or show's reviews on its title page (59a62ef)
  /^\/api\/tv\/type$/, // what someone types on their phone while Search is open here (src/tv-type.js)
  /^\/api\/tv\/line$/, // One line: a film by one sentence (src/one-line.js)
  /^\/api\/tv\/open$/, // a title page someone sends to this TV from their phone (src/tv-open.js)
  /^\/api\/tv\/for-you$/, // Discover's For you rows (src/tv-for-you.js)
  /^\/api\/tv\/screensaver$/, // the library screensaver's slides (src/screensaver.js)
  /^\/api\/client\/report$/, // public/tv-rs/host.js: why the TV app stopped (only logged)
  /^\/api\/activity\/exit$/, // the player, on close: where someone left a video (Activity)
  /^\/api\/pulse\/beacon$/, // how a video played on this TV (tv/rust/src/health.rs), when TV_REPORTS is on
  /^\/api\/avatar\/\d{1,9}$/, // profile pictures on Who's watching? (screens/profiles.rs); the initial showed instead
];

// The path behind /c/tv, or null when the request isn't for the gateway.
export function innerPath(pathname) {
  if (!pathname.startsWith(TV_GATEWAY + '/')) return null;
  const inner = pathname.slice(TV_GATEWAY.length);
  return inner.includes('/../') || inner.includes('/./') ? null : inner;
}

export const gatewayAllows = (inner) => OPEN.some((r) => r.test(inner)) || SIGNED_IN.some((r) => r.test(inner));

// A few sign-in codes per address: the codes are shared by everyone, so one visitor can't push the rest out.
export function createPairLimit({ max = 12, windowMs = 10 * 60_000, now = () => Date.now() } = {}) {
  const seen = new Map(); // address -> { count, first }
  return function allow(address) {
    const t = now();
    for (const [a, s] of seen) if (t - s.first > windowMs) seen.delete(a);
    const s = seen.get(address) || { count: 0, first: t };
    s.count += 1;
    seen.set(address, s);
    return s.count <= max;
  };
}
