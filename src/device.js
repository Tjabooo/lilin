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
