// Subtitle files as text, whatever they were saved in.
// Downloads are UTF-8, but release packs and older uploads come in UTF-16 (Die Hard's "Judas" release, with or
// without a byte-order mark) or in the language's old Windows code page, sometimes mixed with UTF-8 lines (a site's
// credit line added to a cp1252 file). Read as UTF-8 they turned into "unreadable" files (UTF-16: no "-->" left) or
// mojibake that the timing check then wrote back for good.

// The code page a subtitle in this language was saved in before UTF-8 (what Windows editors used).
const LEGACY = {
  pl: 'windows-1250', cs: 'windows-1250', sk: 'windows-1250', hu: 'windows-1250', ro: 'windows-1250',
  hr: 'windows-1250', sl: 'windows-1250', sr: 'windows-1250', bs: 'windows-1250',
  ru: 'windows-1251', uk: 'windows-1251', bg: 'windows-1251', mk: 'windows-1251',
  el: 'windows-1253', tr: 'windows-1254', he: 'windows-1255', ar: 'windows-1256', fa: 'windows-1256',
  et: 'windows-1257', lv: 'windows-1257', lt: 'windows-1257', th: 'windows-874', vi: 'windows-1258',
  ja: 'shift_jis', 'zh-cn': 'gbk', 'zh-tw': 'big5', ko: 'euc-kr',
};
const decoders = new Map();
function decoder(label) {
  if (!decoders.has(label)) {
    let d;
    try { d = new TextDecoder(label); } catch { d = new TextDecoder('windows-1252'); } // a Node without that code page
    decoders.set(label, d);
  }
  return decoders.get(label);
}
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

// The language a sidecar's name gives ("Movie.pl.srt", "Movie.zh-cn.sdh.srt"), or ''.
export function sidecarLanguage(file) {
  return (/\.([a-z]{2,3}(?:-[a-z]{2})?)(?:\.(?:sdh|cc|hi|dub|forced|ai|download|\d+))*\.srt$/i.exec(String(file || ''))?.[1] || '').toLowerCase();
}

// UTF-16 without a byte-order mark: every other byte of Latin text is zero.
function utf16Order(buf) {
  const n = Math.min(buf.length - (buf.length % 2), 4096);
  if (n < 8) return null;
  let even = 0, odd = 0;
  for (let i = 0; i < n; i += 2) { if (buf[i] === 0) even++; if (buf[i + 1] === 0) odd++; }
  const half = n / 2;
  if (odd > half * 0.3 && even < half * 0.05) return 'utf-16le';
  if (even > half * 0.3 && odd < half * 0.05) return 'utf-16be';
  return null;
}

// Bytes → text with "\n" line ends and no byte-order mark. lang picks the old code page for lines that aren't UTF-8.
export function decodeSubtitle(buf, lang = '') {
  buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let text;
  if (buf[0] === 0xff && buf[1] === 0xfe) text = decoder('utf-16le').decode(buf.subarray(2));
  else if (buf[0] === 0xfe && buf[1] === 0xff) text = decoder('utf-16be').decode(buf.subarray(2));
  else {
    const order = utf16Order(buf);
    if (order) text = decoder(order).decode(buf);
    else {
      try { text = strictUtf8.decode(buf); } catch {
        // Line by line, so a file that is UTF-8 apart from one pasted-in line keeps its accents.
        const legacy = decoder(LEGACY[String(lang).toLowerCase()] || 'windows-1252');
        const lines = [];
        let start = 0;
        for (let i = 0; i <= buf.length; i++) {
          if (i < buf.length && buf[i] !== 0x0a) continue;
          const line = buf.subarray(start, i);
          try { lines.push(strictUtf8.decode(line)); } catch { lines.push(legacy.decode(line)); }
          start = i + 1;
        }
        text = lines.join('\n');
      }
    }
  }
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

// SRT as players expect it: numbered cues apart by one blank line, "HH:MM:SS,mmm" times. Hand-made and older files
// leave out the blank line between cues (a cue number and the next timing then showed up as text, and a site's ad
// stuck to the last line took that line with it when the ad was removed), write "00:00:2,00" or no milliseconds at
// all, which WebVTT and browsers throw away. Lines that aren't timings stay text; blank lines inside a cue go.
const TIMING = /^\s*(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?\s*-->\s*(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?(.*)$/;
const CUE_NUMBER = /^\s*\d+(?:\.\d+)?\s*$/;
const two = (n) => String(Number(n)).padStart(2, '0');
const time = (h, m, s, f) => `${two(h)}:${two(m)}:${two(s)},${String(f || '0').padEnd(3, '0')}`;
export function normalizeSrt(text) {
  const lines = String(text).split('\n');
  if (!lines.some((l) => TIMING.test(l))) return String(text); // not SRT: left as it is
  const cues = [];
  let cue = null;
  for (let i = 0; i < lines.length; i++) {
    const m = TIMING.exec(lines[i]);
    if (!m) { if (cue && lines[i].trim()) cue.text.push(lines[i].replace(/\s+$/, '')); continue; }
    // The number of this cue, written right above its timing, belongs to it and not to the cue before.
    if (cue && i > 0 && CUE_NUMBER.test(lines[i - 1]) && cue.text.at(-1) === lines[i - 1].replace(/\s+$/, '')) cue.text.pop();
    cue = { timing: `${time(m[1], m[2], m[3], m[4])} --> ${time(m[5], m[6], m[7], m[8])}${m[9].replace(/\s+$/, '')}`, text: [] };
    cues.push(cue);
  }
  return `${cues.filter((c) => c.text.length).map((c, i) => `${i + 1}\n${c.timing}\n${c.text.join('\n')}`).join('\n\n')}\n`;
}
