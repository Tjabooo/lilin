// codec-trust: codecs a browser said it plays and then didn't.
//
// Chrome on Windows answers canPlayType yes for HEVC whenever the graphics card decodes some HEVC, but a card without
// Main 10 (10-bit x265 packs, most WEB-DL and anime HEVC) still can't show it: the film loads, the sound plays and
// the picture never comes (a27c62's Mr. Robot S01E01, 2026-12-15: eight tries in five minutes, "The video element has
// no video track"), or the file is refused outright. The player notices (no picture once the video's size is known,
// or a decode error after the file opened), remembers it here, and asks for the H.264 version instead; every later
// play in this browser goes straight there. Remembered per browser version, for a while: a browser or driver update
// gets to try again.

export const STORE_KEY = 'lilin:codec-distrust';
export const DISTRUST_MS = 14 * 24 * 3600_000;

// "Chrome/131", "Edg/131", "Firefox/133", "Version/18" (Safari)…: the browser and its major version.
export function browserBuild(ua = '') {
  const s = String(ua);
  // Most specific first: Edge and Opera also say Chrome, Chrome also says Safari.
  for (const name of ['Edg', 'OPR', 'SamsungBrowser', 'Firefox', 'FxiOS', 'CriOS', 'Chrome']) {
    const m = new RegExp(`\\b${name}/(\\d+)`).exec(s);
    if (m) return `${name}/${m[1]}`;
  }
  const safari = /\bVersion\/(\d+)\S* (?:Mobile\/\S+ )?Safari\//.exec(s);
  if (safari) return `Safari/${safari[1]}`;
  return s.slice(0, 40) || 'unknown';
}

export function createCodecTrust({ storage = null, ua = '', now = () => Date.now() } = {}) {
  const build = browserBuild(ua);
  const read = () => {
    try { const v = JSON.parse(storage?.getItem(STORE_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
    catch { return {}; }
  };
  let memory = read(); // storage off (private mode): remembered for this page at least
  return {
    distrusted(codec) {
      const e = memory[codec];
      return Boolean(e && e.build === build && now() - e.at < DISTRUST_MS && now() >= e.at);
    },
    distrust(codec, why = '') {
      memory = { ...read(), ...memory, [codec]: { build, at: now(), why: String(why).slice(0, 40) } };
      try { storage?.setItem(STORE_KEY, JSON.stringify(memory)); } catch { /* storage full or off */ }
    },
    forget(codec) {
      const { [codec]: _gone, ...rest } = memory; // eslint-disable-line no-unused-vars
      memory = rest;
      try { storage?.setItem(STORE_KEY, JSON.stringify(memory)); } catch { /* storage off */ }
    },
  };
}

// The video is open (its size is known by HAVE_METADATA) but has no picture: the browser dropped a video track it
// couldn't decode and plays the sound alone.
export const pictureMissing = ({ readyState = 0, videoWidth = 0, videoHeight = 0 } = {}) => readyState >= 1 && !videoWidth && !videoHeight;

// A media error that says the picture can't be decoded here: MEDIA_ERR_DECODE, or MEDIA_ERR_SRC_NOT_SUPPORTED once the
// file had already opened (before that, a 404 or an expired link reads the same and is the network's doing).
export const decodeRefused = (code, opened) => code === 3 || (code === 4 && Boolean(opened));

// The server's name for the picture's codec (/api/media/…/audio videoCodec: "HEVC (hvc1)", "HEVC (H.265)").
export const isHevcLabel = (label) => /^HEVC\b/i.test(String(label || ''));
