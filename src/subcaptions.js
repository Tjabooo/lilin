// TV closed captions saved as subtitles (US broadcast/streaming CC, "CC" WEB-DL tracks).
//
// Roll-up captions scroll: every cue repeats the last line or two of the cue before it and adds one new
// line at the bottom, so played as subtitles each line shows up two or three times, stacked, for a second
// at a time (reported on The Amazing World of Gumball). unrollCaptions() finds that pattern and rebuilds
// ordinary two-line subtitles from the new lines only. Captions also come in ALL CAPS with ">>" marking a
// new speaker; unshout() lowers the case so the English fixer (subfix.js) can put sentence capitals and
// names back.

const TIME = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;
const secs = (m) => +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000;
// [{ start, end, lines }] in file order.
export function parseCues(srt) {
  const out = [];
  for (const block of String(srt).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const rows = block.split('\n');
    const t = rows.findIndex((r) => r.includes('-->'));
    if (t < 0) continue;
    const [a, b] = rows[t].split('-->');
    const ma = TIME.exec(a);
    const mb = TIME.exec(b || '');
    if (!ma || !mb) continue;
    out.push({ start: secs(ma), end: secs(mb), lines: rows.slice(t + 1).filter((l) => l.trim()) });
  }
  return out;
}

const plain = (s) => String(s).replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/\s+/g, ' ').trim();

function stamp(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}
const toSrt = (cues) => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.lines.join('\n')}`).join('\n\n') + '\n';

// How many lines at the top of `lines` repeat the bottom of `prev`.
function carried(prev, lines) {
  for (let k = Math.min(prev.length, lines.length - 1); k > 0; k--) {
    let same = true;
    for (let i = 0; i < k && same; i++) same = plain(prev[prev.length - k + i]) === plain(lines[i]);
    if (same) return k;
  }
  return 0;
}

// Roll-up: most cues (that follow another within a few seconds) start with the previous cue's last line(s).
export function isRollUp(cues) {
  let pairs = 0;
  let rolled = 0;
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].lines.length < 2 || cues[i].start - cues[i - 1].end > 5) continue;
    pairs++;
    if (carried(cues[i - 1].lines.map(plain), cues[i].lines.map(plain)) > 0) rolled++;
  }
  return pairs >= 12 && rolled >= 0.5 * pairs;
}

const CUE_LINES = 2;
const NEW_SPEAKER = /^\s*(<[^>]*>\s*)*(>>|-)\s*/;
const shownFor = (text) => Math.min(7, 1.2 + 0.07 * plain(text).length);

export function unrollCaptions(srt) {
  const cues = parseCues(srt);
  if (!isRollUp(cues)) return srt;
  // Every line once, with the time it first appeared and the time it scrolled away.
  const events = [];
  let screen = []; // event indexes on screen, top to bottom
  let prev = [];
  for (const c of cues) {
    const lines = c.lines.map((l) => l.trim()).filter((l) => plain(l));
    if (!lines.length) continue;
    const gapped = events.length && c.start - events[screen.at(-1)]?.end > 5;
    const k = gapped ? 0 : carried(prev.map(plain), lines.map(plain));
    screen = k ? screen.slice(-k) : [];
    for (const line of lines.slice(k)) {
      events.push({ text: line, start: c.start, end: c.end });
      screen.push(events.length - 1);
    }
    for (const i of screen) events[i].end = Math.max(events[i].end, c.end);
    prev = lines;
  }
  // Two lines to a cue; a long pause starts a new one.
  const groups = [];
  for (const e of events) {
    const g = groups.at(-1);
    if (g && e.start - g.last < 3 && (g.lines.length < CUE_LINES || (e.start === g.last && g.lines.length < 3))) { g.lines.push(e.text); g.last = e.start; g.end = Math.max(g.end, e.end); g.speakers += NEW_SPEAKER.test(e.text); }
    else groups.push({ start: e.start, last: e.start, end: e.end, lines: [e.text], speakers: NEW_SPEAKER.test(e.text) ? 1 : 0 });
  }
  const out = groups.map((g, i) => {
    const next = groups[i + 1]?.start ?? Infinity;
    const text = g.lines.join(' ');
    const end = Math.min(g.end, next - 0.001, g.start + shownFor(text) + (g.last - g.start));
    // ">>" marks a new speaker: two people in one cue get a dash each, as subtitles do.
    const two = g.lines.length > 1 && NEW_SPEAKER.test(g.lines[1]);
    const lines = g.lines.map((l) => (two ? `- ${l.replace(NEW_SPEAKER, (m) => m.replace(/(>>|-)\s*$/, ''))}` : l.replace(/^(\s*(?:<[^>]*>\s*)*)>>\s*/, '$1')));
    return { start: g.start, end: Math.max(end, Math.min(next - 0.001, g.start + 0.8)), lines };
  });
  return toSrt(out);
}

// ALL CAPS: almost every letter (outside [sound tags]) is a capital.
export function allCaps(srt) {
  let up = 0;
  let low = 0;
  for (const c of parseCues(srt)) {
    for (const line of c.lines) {
      const t = plain(line).replace(/\[[^\]]*\]|\([^)]*\)/g, '');
      up += (t.match(/[A-Z]/g) || []).length;
      low += (t.match(/[a-z]/g) || []).length;
    }
  }
  return up >= 300 && up >= 0.9 * (up + low);
}

// Lower-cases an ALL CAPS subtitle, keeping markup and "I". Speaker labels ("MOM:", ">> GUMBALL:") are
// returned as names so the English fixer capitalises them wherever they're said.
export function unshout(srt) {
  if (!allCaps(srt)) return { text: srt, names: [] };
  const names = new Set();
  const label = /^(\s*(?:<[^>]*>\s*)*(?:>>|-)?\s*)([A-Z][A-Za-z' .]{1,24}):\s*/;
  const lower = (s) => s.split(/(<[^>]*>|\{[^}]*\})/).map((part, i) => (i % 2 ? part : part.toLowerCase().replace(/i/g, 'I'))).join('');
  const cues = parseCues(srt);
  for (const c of cues) {
    c.lines = c.lines.map((line) => {
      const m = line.match(label);
      if (!m) return lower(line);
      const who = m[2].split(/\s+/).map((w) => (w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
      for (const w of who.split(' ')) if (w.length > 1) names.add(w);
      // What a speaker says after "MOM:" starts a sentence.
      const rest = lower(line.slice(m[0].length)).replace(/^((?:<[^>]*>|\W)*)([a-z])/, (x, a, b) => a + b.toUpperCase());
      return `${m[1]}${who}: ${rest}`;
    });
  }
  return { text: toSrt(cues), names: [...names] };
}

// A cue that only names the language ("NURIA, IN SPANISH:", "[SPEAKING SPANISH]") says nothing readable.
const LANGUAGE_NOTE = /^[\s\-–]*[[(]?[^\]\n)]{0,40}\b(in|speaking|speaks|speak)\s+[A-Za-z]+(?:\s+[A-Za-z]+)?[\]):]*\s*$/i;
const sayable = (lines) => {
  const t = plain(lines.join(' '));
  return Boolean(t) && !LANGUAGE_NOTE.test(t) && !/^([[(][^\])]*[\])]\s*)+$/.test(t) && !/^[A-Z][A-Z .,'-]*:$/.test(t);
};

// Adds the forced track's lines (translations of foreign speech, signs) wherever the full subtitles have
// nothing readable at that moment. Returns the full subtitles unchanged when they already cover it all.
export function fillForeignParts(srt, forcedSrt) {
  const main = parseCues(srt);
  const forced = parseCues(forcedSrt).filter((c) => c.end > c.start && sayable(c.lines));
  if (!main.length || !forced.length) return srt;
  const spoken = main.filter((c) => sayable(c.lines));
  const add = forced.filter((f) => !spoken.some((m) => Math.min(m.end, f.end) - Math.max(m.start, f.start) > 0.3 * (f.end - f.start)));
  if (!add.length) return srt;
  // Language notes that a translation now follows go; the translation says it.
  const kept = main.filter((m) => sayable(m.lines) || !add.some((f) => f.start < m.end + 10 && f.end > m.start));
  return toSrt([...kept, ...add].sort((a, b) => a.start - b.start));
}

// Cues that introduce a speaker's foreign line and then give none ("ÁLVARO [IN SPANISH]:"). Described sound
// ("(NEWS REPORT IN SPANISH)") isn't a gap: nobody is meant to follow it.
export const languageGaps = (srt) => parseCues(srt).filter((c) => { const t = plain(c.lines.join(' ')); return LANGUAGE_NOTE.test(t) && /:\s*$/.test(t); }).length;
