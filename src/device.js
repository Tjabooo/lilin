// Short device labels from a user agent: "iPhone · Safari", "Samsung TV · Samsung Internet", ...
// TVs come first: a Samsung or LG TV's own browser says "Linux" and "Chrome", which reads like a bot.

export function osOf(ua = '') {
  ua = String(ua);
  if (/^(Lilin|Marquee) TV app/.test(ua)) return 'Lilin TV app';
  if (/Tizen/.test(ua)) return 'Samsung TV';
  if (/Web0S|webOS|NetCast/.test(ua)) return 'LG TV';
  if (/\bAFT[A-Z]/.test(ua)) return 'Fire TV';
  if (/Android TV|GoogleTV|BRAVIA|SMART-TV|SmartTV|HbbTV|CrKey/.test(ua)) return 'Smart TV';
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
}

export function browserOf(ua = '') {
  ua = String(ua);
  if (/^(Lilin|Marquee) TV app/.test(ua)) return null;
  if (/\bLilinDesktop\//.test(ua)) return 'Lilin app'; // the desktop app (Tjabooo/lilin-desktop): Chromium inside
  return /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
}

// iPadOS browsers ask for desktop pages by default, with a user agent identical to a Mac's. Only the page can tell
// (no Mac has a touch screen), so it leaves a cookie (IPAD_SCRIPT, also inline in public/index.html) and the request's
// user agent is put right here, once, before anything reads it: labels, sessions and Pulse all say iPad.
export const IPAD_COOKIE = 'lilin_ipad';
export const IPAD_SCRIPT = `<script>if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) document.cookie = '${IPAD_COOKIE}=1; Path=/; Max-Age=31536000; SameSite=Lax';</script>`;
export function nameIpad(req) {
  const ua = String(req.headers['user-agent'] || '');
  if (!/\(Macintosh;/.test(ua) || !/(?:^|;\s*)lilin_ipad=1(?:;|$)/.test(String(req.headers.cookie || ''))) return;
  req.headers['user-agent'] = ua.replace('(Macintosh;', '(iPad; Macintosh;');
}

// Lilin opened from its Home Screen icon looks like the phone's ordinary browser to the server. The page knows, and says
// so on every API call (X-Lilin-App: 1 or 0, app.js); what has no such header (the video itself, beacons, signing in)
// goes by the cookie the page left when it opened. Android shares cookies between the icon and Chrome: the header wins.
export const APP_HEADER = 'x-lilin-app';
export const APP_SCRIPT = `<script>document.cookie = 'lilin_app=' + (navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches) ? 1 : 0) + '; Path=/; Max-Age=31536000; SameSite=Lax';</script>`;
export function inPhoneApp(req) {
  if (!['iPhone', 'iPad', 'Android'].includes(osOf(req.headers['user-agent']))) return false;
  const said = req.headers[APP_HEADER];
  return said !== undefined ? said === '1' : /(?:^|;\s*)lilin_app=1(?:;|$)/.test(String(req.headers.cookie || ''));
}
// "iPhone · Safari", "iPhone · Lilin app", "Windows · Firefox", ...; '' when nothing is known.
export const deviceName = (req) => [osOf(req.headers['user-agent']), inPhoneApp(req) ? 'Lilin app' : browserOf(req.headers['user-agent'])].filter(Boolean).join(' · ');
