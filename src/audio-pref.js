// Which audio track a video starts on when nobody has picked one. Releases often put a dub first (Russian
// and Ukrainian voice-overs on WEB-DLs, Italian on some 4K remuxes), and players start on the first track,
// so a film made in English would start in Russian. Order: an anime they asked for dubbed (English), their
// Audio language setting, then the language the title was made in (TMDB). With no original language known,
// a Russian/Ukrainian voice-over first still gives way to an English track.

import { trackTitle } from '../public/player-audio.js';

const ISO3 = {
  eng: 'en', swe: 'sv', dan: 'da', nor: 'no', nob: 'no', nno: 'no', fin: 'fi', ice: 'is', isl: 'is',
  ger: 'de', deu: 'de', dut: 'nl', nld: 'nl', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', pol: 'pl',
  cze: 'cs', ces: 'cs', slo: 'sk', slk: 'sk', hun: 'hu', rum: 'ro', ron: 'ro', gre: 'el', ell: 'el',
  tur: 'tr', rus: 'ru', ukr: 'uk', bul: 'bg', hrv: 'hr', srp: 'sr', slv: 'sl', est: 'et', lav: 'lv',
  lit: 'lt', ara: 'ar', heb: 'he', per: 'fa', fas: 'fa', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id',
  may: 'ms', msa: 'ms', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', cmn: 'zh', yue: 'zh', por: 'pt',
  geo: 'ka', kat: 'ka', tgl: 'tl', fil: 'tl', english: 'en', russian: 'ru', japanese: 'ja',
};
const NONE = new Set(['', 'und', 'mul', 'zxx', 'mis', 'unknown']);
// Voice-over dubs that releases put first: worth leaving for English even when the original isn't known.
const VOICE_OVER = new Set(['ru', 'uk', 'be', 'kk']);

// 'eng' / 'en' / 'English' -> 'en'; '' when the track says nothing.
export function audioCode(tag) {
  const c = String(tag || '').trim().toLowerCase();
  if (NONE.has(c)) return '';
  return ISO3[c] || (/^[a-z]{2}$/.test(c) ? c : /^[a-z]{2}-[a-z]{2,4}$/.test(c) ? c.slice(0, 2) : c);
}

// tracks: [{ index, language, default? }] (ffprobe streams work too: tags.language, disposition.default).
// Returns the track to start on, or null when the default one is right (or nothing better exists).
export function preferredAudio(tracks, { setting = '', original = null, dub = false } = {}) {
  const list = (tracks || []).filter(Boolean);
  if (list.length < 2) return null;
  const lang = (t) => audioCode(t.language ?? t.tags?.language);
  const isDefault = (t) => Boolean(t.default ?? t.disposition?.default);
  const first = list.find(isDefault) || list[0];
  const find = (code) => (code ? list.find((t) => lang(t) === code) || null : null);
  const better = (t) => (t && t !== first && lang(t) !== lang(first) ? t : null);
  const want = audioCode(setting);
  const orig = audioCode(original);
  if (dub) { const t = find('en'); if (t) return better(t); }
  if (want) { const t = find(want); if (t) return better(t); }
  if (orig) { const t = find(orig); if (t) return better(t); }
  if (!orig && VOICE_OVER.has(lang(first))) return better(find('en'));
  return null;
}

// The file's audio tracks in file order, for the TV app's Audio menu: a TV's own player may only give a language
// (LG says nothing about channels), and two English tracks then look the same. tracks: converter.probeAudio.
const ENGLISH = new Intl.DisplayNames(['en'], { type: 'language' });
export function trackDetails(tracks) {
  return [...(tracks || [])].sort((a, b) => a.audioIndex - b.audioIndex).map((t) => {
    const code = audioCode(t.language);
    let name = '';
    try { name = (code && ENGLISH.of(code)) || ''; } catch { /* not a language code */ }
    const title = trackTitle(t, name);
    return { language: code, channels: t.channels || 0, title: /^soundhandler$/i.test(title) ? '' : title };
  });
}
