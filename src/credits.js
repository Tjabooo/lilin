// When an episode's closing credits start. Two sources, both conservative: an explicit ending chapter
// label, or the closing-credits music an episode shares with another episode of the same season.
// Anything uncertain gives null, and the player then waits for the real end of the file.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { setImmediate as yieldNow } from 'node:timers/promises';
import { trackChild } from './load.js';
import { background } from './priority.js';
import { decodeSubtitle } from './subtitle-text.js';

const FFPROBE = process.env.FFPROBE || 'ffprobe';
const FFMPEG = process.env.FFMPEG || 'ffmpeg';

// Chapters that run on well past the end of the file were made for a longer cut (Harry Potter S01E02: chapters to
// 64:47, the video ends at 62:45), so their times near the end are late here. The other sources find the credits then.
const CHAPTER_OVERRUN = 10; // seconds; rounding leaves up to a couple
const otherCut = (info, duration) => info.chapters.some((c) => Math.max(Number(c.start_time) || 0, Number(c.end_time) || 0) > duration + CHAPTER_OVERRUN);

export function creditsStart(info) {
  const duration = Number(info?.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(info?.chapters) || otherCut(info, duration)) return null;
  const matches = info.chapters.filter((chapter) => {
    const title = String(chapter.tags?.title || '').trim().replace(/[_–—-]+/g, ' ').replace(/\s+/g, ' ');
    // Anchored labels avoid opening credits, post-credits scenes and titles mentioning credits.
    return /^(?:(?:end|ending|closing)\s+credits?|credits?(?:\s+(?:end|ending|closing))?|outro|ending|ed)(?:\s*\(\d+\))?$/i.test(title);
  }).map((chapter) => Number(chapter.start_time))
    // A label in the first half is likely an opening or malformed metadata.
    .filter((at) => Number.isFinite(at) && at > duration / 2 && at < duration);
  return matches.length ? Math.min(...matches) : null;
}

// A third source, used only when the two above find nothing: the subtitles. Shows whose end-credits music
// changes every episode (Rings of Power) never match, and Up next then only showed at the very end of the
// file. When the subtitles end in a sung credits song (italic or ♪ lines), the credits start with the song;
// otherwise they start a moment after the last spoken line. The player treats it like a real credits start.
const NOT_DIALOGUE = /subtit|opensubtitles|addic7ed|synced|sync and correct|corrected by|ripped by|www\.|\.(?:com|org|net)\b/i;
// The card after the credits ("ALL CHARACTERS, LOCATIONS, ORGANIZATIONS, / AND EVENTS IN THIS SHOW ARE FICTIONAL.",
// one or two cues) isn't the last line of the episode: counted as one, the credits seemed to start minutes late.
const DISCLAIMER = /^all characters\b|\b(?:are|is) (?:entirely |purely )?(?:fictional|fictitious)\.?$|resemblance to (?:any )?(?:actual|real)|no animals? (?:was|were) harmed/i;
// Hard-of-hearing subtitles name the credits music: "[closing theme music]", "[end credits song playing]".
const CREDITS_CUE = /^[[(]\s*(?:closing|end(?:ing)?)\b[^\])]*\b(?:theme|music|song|credits?)\b[^\])]*[\])]$/i;
const SECS = (h, m, s, ms) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(String(ms).padEnd(3, '0')) / 1000;
// Music notes, [sound cues] and credit lines for the subtitle makers are not dialogue.
function isDialogue(text) {
  const words = text.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫#*]/g, '').trim();
  return /\p{L}/u.test(words) && !NOT_DIALOGUE.test(text) && !DISCLAIMER.test(text);
}
export function lastDialogueEnd(srt) {
  let last = null;
  for (const block of String(srt || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    const m = i < 0 ? null : /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(lines[i]);
    if (!m) continue;
    if (!isDialogue(lines.slice(i + 1).join(' ').replace(/<[^>]*>|\{[^}]*\}/g, '').trim())) continue;
    const end = SECS(m[5], m[6], m[7], m[8]);
    if (last == null || end > last) last = end;
  }
  return last;
}

export const GUESS_SLACK = 15; // seconds after the last line: the closing shot usually lingers a moment
const GUESS_MIN_TAIL = 90; // a shorter tail after the dialogue is a closing scene, not the credits
const GUESS_MAX_TAIL = 900;
export function creditsGuess(lastLine, duration) {
  if (!Number.isFinite(lastLine) || !Number.isFinite(duration) || duration < 300 || lastLine <= duration / 2) return null;
  const tail = duration - lastLine;
  if (tail < GUESS_MIN_TAIL || tail > GUESS_MAX_TAIL) return null;
  return Math.ceil(lastLine + GUESS_SLACK);
}

// A credits song in the subtitles: the last cues are all sung (wholly in italics, or with ♪), close together,
// for at least SONG_MIN seconds up to the last cue. Its first line is where the credits start.
const SONG_MIN = 40;
const SONG_GAP = 12; // seconds of silence a verse may leave between sung lines
const SONG_LINES = 4;
export function creditsSongStart(srt) {
  const cues = [];
  for (const block of String(srt || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    const m = i < 0 ? null : /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(lines[i]);
    if (!m) continue;
    const raw = lines.slice(i + 1).join(' ').replace(/\{[^}]*\}/g, '').trim();
    const text = raw.replace(/<[^>]*>/g, '').trim();
    if (!/\p{L}/u.test(text) || NOT_DIALOGUE.test(text)) continue;
    const sung = /[♪♫]/.test(raw) || /^<i>(?:(?!<\/i>)[\s\S])*<\/i>$/i.test(raw);
    cues.push({ start: SECS(m[1], m[2], m[3], m[4]), end: SECS(m[5], m[6], m[7], m[8]), sung });
  }
  cues.sort((a, b) => a.start - b.start);
  let k = cues.length - 1;
  if (k < 0 || !cues[k].sung) return null;
  while (k > 0 && cues[k - 1].sung && cues[k].start - cues[k - 1].end <= SONG_GAP) k--;
  const run = cues.length - k;
  return run >= SONG_LINES && cues[cues.length - 1].end - cues[k].start >= SONG_MIN ? cues[k].start : null;
}

// The last "[closing theme music]"-style cue (CREDITS_CUE), in seconds, or null.
export function creditsCueStart(srt) {
  let at = null;
  for (const block of String(srt || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    const m = i < 0 ? null : /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->/.exec(lines[i]);
    if (!m) continue;
    const text = lines.slice(i + 1).join(' ').replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/^-\s*/, '').trim();
    if (CREDITS_CUE.test(text)) at = Math.max(at ?? 0, SECS(m[1], m[2], m[3], m[4]));
  }
  return at;
}

// marks: chapter starts in the second half (chapterMarks), named or not.
export function creditsGuessFromSrt(srt, duration, marks = []) {
  const cue = creditsCueStart(srt);
  if (cue != null && Number.isFinite(duration) && duration >= 300 && cue > duration / 2) {
    const tail = duration - cue;
    if (tail >= GUESS_MIN_TAIL && tail <= GUESS_MAX_TAIL) return Math.floor(cue);
  }
  const song = creditsSongStart(srt);
  if (song != null && Number.isFinite(duration) && duration >= 300 && song > duration / 2) {
    const tail = duration - song;
    if (tail >= GUESS_MIN_TAIL && tail <= GUESS_MAX_TAIL) return Math.floor(song);
  }
  const last = lastDialogueEnd(srt);
  return creditsGuess(last, duration) ?? longCredits(last, duration, marks);
}

// Some films roll credits for far longer than GUESS_MAX_TAIL (the extended Lord of the Rings: 28 minutes of fan
// club names). A tail that long alone could be subtitles that stop early, so it needs a second witness: a chapter
// (Blu-ray chapters are usually unnamed, "Chapter 20") starting just after the last line. The credits start there.
const LONG_MAX_TAIL = 45 * 60;
const LONG_CHAPTER_AFTER = 90; // seconds from the last line to that chapter
export function longCredits(lastLine, duration, marks = []) {
  if (!Number.isFinite(lastLine) || !Number.isFinite(duration) || lastLine <= duration / 2) return null;
  const tail = duration - lastLine;
  if (tail <= GUESS_MAX_TAIL || tail > LONG_MAX_TAIL) return null;
  const mark = (marks || []).find((at) => at >= lastLine && at <= lastLine + LONG_CHAPTER_AFTER);
  return mark == null ? null : Math.ceil(mark);
}
// Chapter starts in the second half of the file, whatever their titles.
export function chapterMarks(info) {
  const duration = Number(info?.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(info?.chapters) || otherCut(info, duration)) return [];
  return info.chapters.map((c) => Number(c.start_time)).filter((at) => Number.isFinite(at) && at > duration / 2 && at < duration - 1).sort((a, b) => a - b);
}

// The audio match above finds the longest stretch of music two endings share, which is the start of the credits
// only when the whole credits song repeats. Shows that change it every episode and share only its last bars
// (Rings of Power) matched almost a minute into the credits. So the time found is checked against the picture,
// and moved back to where the credits roll starts when it lands inside one. frames: [{ t, y, lo, hi, s }]
// keyframes with average, 10th and 90th percentile luma and average saturation (8-bit).
// A credits page is text on black: nine pixels in ten the same black (hi - lo about 1). Pages with more text,
// or a dark closing scene (Fallout), spread 10 to 40, so the roll has to start with ROLL_PAGES of plain pages and
// only then may carry on through dimmer, busier frames up to the time found. Never moved later: an anime ending
// or credits over footage come before the black pages, and the time found is already the late side.
const ROLL_Y = 40; // average luma, both kinds
const ROLL_SPREAD = 6; // hi - lo of a plain page
const ROLL_DIM_LO = 20, ROLL_DIM_HI = 48; // a busier page: still mostly black
const ROLL_SAT = 5; // average saturation: white or grey text
const ROLL_GAP = 6; // seconds of other frames (a logo, a sting) the credits may break for
const ROLL_PAGES = 10; // seconds of plain pages the roll starts with: a fade to black is shorter
export const ROLL_BACK = 240; // how far before the time found the credits may start
export const creditsPage = (f) => f.y < ROLL_Y && f.hi - f.lo <= ROLL_SPREAD && f.s < ROLL_SAT;
const creditsDim = (f) => f.y < ROLL_Y && f.lo <= ROLL_DIM_LO && f.hi <= ROLL_DIM_HI && f.s < ROLL_SAT;
export function creditsRollStart(frames, at, duration) {
  if (!Array.isArray(frames) || !Number.isFinite(at) || !Number.isFinite(duration)) return null;
  const sorted = frames.filter((f) => f.t <= at + ROLL_GAP).sort((a, b) => a.t - b.t);
  // Back from the time found while the picture stays credits-like (short breaks allowed).
  let i = sorted.length - 1;
  while (i >= 0 && sorted[i].t > at && !creditsDim(sorted[i])) i--;
  if (i < 0 || !creditsDim(sorted[i]) || Math.abs(sorted[i].t - at) > ROLL_GAP) return null;
  let first = i, lastLike = sorted[i].t;
  for (let k = i - 1; k >= 0; k--) {
    if (creditsDim(sorted[k])) { first = k; lastLike = sorted[k].t; } else if (lastLike - sorted[k].t > ROLL_GAP) break;
  }
  // The earliest stretch of plain pages in it, long enough to be the start of a roll.
  let start = null, end = null;
  for (let k = first; k <= i; k++) {
    const f = sorted[k];
    if (!creditsPage(f)) { if (start != null && f.t - end > ROLL_GAP) start = null; continue; }
    if (start == null) start = f.t;
    end = f.t;
    if (end - start >= ROLL_PAGES) break;
  }
  if (start == null || end - start < ROLL_PAGES) return null;
  const t = Math.ceil(start * 10) / 10;
  return t > duration / 2 && t < at && t >= at - ROLL_BACK ? t : null;
}

// The opening titles (Skip intro) are found the same two ways: an opening chapter, or the theme song
// an episode shares with its season neighbours in the first minutes. Uncertain gives null: no button.
export const INTRO_MIN = 10; // seconds: shorter openings are a title card, not worth a button
export const INTRO_MAX = 180;
const chapterTitle = (chapter) => String(chapter.tags?.title || '').trim().replace(/[_–—-]+/g, ' ').replace(/\s+/g, ' ');

// { start, end } of an opening-titles chapter in the first third, or null.
// "Intro" is the weaker label: anime BDs often name the cold open "Intro" and the theme song "OP" right after
// it (Horimiya: Intro 0–177 s, OP 177–267 s), so a chapter named for the opening itself wins over it.
const OPENING_CHAPTER = /^(?:opening(?:\s+(?:credits?|titles?|theme|song|sequence))?|op|title\s+sequence|main\s+titles?|theme\s+song)(?:\s*\(?\d+\)?)?$/i;
const INTRO_CHAPTER = /^intro(?:\s*\(?\d+\)?)?$/i;
export function introChapter(info) {
  const duration = Number(info?.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(info?.chapters)) return null;
  const pick = (label) => info.chapters.filter((chapter) => label.test(chapterTitle(chapter)))
    .map((chapter) => ({ start: Number(chapter.start_time), end: Number(chapter.end_time) }))
    .filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start < duration / 3
      && end - start >= INTRO_MIN && end - start <= INTRO_MAX && end < duration)
    .sort((a, b) => a.start - b.start)[0] || null;
  return pick(OPENING_CHAPTER) || pick(INTRO_CHAPTER);
}

// A film's "Main Titles" chapter is often just its first scene, story and all (The Cat in the Hat: 0-140 s, with the
// narrator from 74 s), so for a film Skip intro stops before the first spoken line. Someone speaking right from the
// start of it, or no subtitles to tell by: no button.
export function filmIntro(intro, srt) {
  if (!intro || lastDialogueEnd(srt) == null) return null;
  let end = intro.end;
  for (const c of cues(srt)) {
    if (c.end > intro.start && c.start < end && !c.sung && isDialogue(c.text)) end = c.start - 1;
  }
  return end - intro.start >= INTRO_MIN ? { start: intro.start, end } : null;
}
export async function filmIntroFor(file, sidecar) {
  const intro = await introFor(file);
  if (!intro || !sidecar) return null;
  try { return filmIntro(intro, decodeSubtitle(await fsp.readFile(sidecar))); } catch { return null; }
}

// The "Previously on…" recap (Skip recap) is found in three ways: a recap chapter, or the opening minutes
// matching scenes from the episode or two before it (recapFor), with a "Previously on" subtitle line to back
// a short one up. Like the intro, anything uncertain gives null: no button rather than skipping new scenes.
export const RECAP_MIN = 15; // seconds: shorter is a sting or a single flashback, not a recap
export const RECAP_MAX = 300;
export function recapChapter(info) {
  const duration = Number(info?.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(info?.chapters)) return null;
  const found = info.chapters.filter((chapter) =>
    /^(?:recap|previously(?:\s+on\b.*)?|last\s+time(?:\s+on\b.*)?|the\s+story\s+so\s+far|story\s+so\s+far)$/i.test(chapterTitle(chapter)))
    .map((chapter) => ({ start: Number(chapter.start_time), end: Number(chapter.end_time) }))
    .filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start < 120
      && end - start >= RECAP_MIN && end - start <= RECAP_MAX && end < duration / 2);
  return found.length ? found.sort((a, b) => a.start - b.start)[0] : null;
}

// A "Previously on" line in the first minutes of the subtitles: the episode opens with a recap.
export function saysPreviously(srt) {
  for (const block of String(srt || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    const m = i < 0 ? null : /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->/.exec(lines[i]);
    if (!m) continue;
    if (SECS(m[1], m[2], m[3], m[4]) > 120) return false;
    if (/\b(?:previously\s+on|last\s+time\s+on|previously\s*(?:\.\.\.|…|:))/i.test(lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, ''))) return true;
  }
  return false;
}

// The recap from the subtitles: its lines are said word for word in earlier episodes. The audio match misses
// recaps played under a music bed (The Day of the Jackal), and many have no "Previously on" line at all.
// A cue counts as earlier dialogue when most of its three-word runs appear in an earlier episode's subtitles;
// three such cues in a row near the start, with nothing new said for long between them, make a recap.
const SUB_RECAP_GAP = 15; // seconds between recap lines (a shot without dialogue, a narrator's pause)
function cues(srt) {
  const out = [];
  for (const block of String(srt || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    const m = i < 0 ? null : /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(lines[i]);
    if (!m) continue;
    const text = lines.slice(i + 1).join('\n');
    // Sung lines (the theme song) are in every episode's subtitles: no sign of a recap.
    out.push({ start: SECS(m[1], m[2], m[3], m[4]), end: SECS(m[5], m[6], m[7], m[8]), text: text.replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim(), words: spokenWords(text), sung: /♪|^\s*#|#\s*$/m.test(text) });
  }
  return out;
}
// Only what is said: no tags, sound notes ([YELLING], ♪), speaker labels (WOMAN:) or punctuation.
function spokenWords(text) {
  return text.replace(/<[^>]+>|\{[^}]*\}|\[[^\]]*\]|\([^)]*\)|♪/g, ' ')
    .split('\n').map((l) => l.replace(/^\s*-?\s*[A-Z][A-Z0-9 .'-]*:\s*/, '')).join(' ')
    .toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
}
const shingles = (w) => { const out = []; for (let i = 0; i + 3 <= w.length; i++) out.push(`${w[i]} ${w[i + 1]} ${w[i + 2]}`); return out; };
export function recapFromSubtitles(srt, earlier = [], { intro = null } = {}) {
  const said = new Set();
  for (const text of earlier) shingles(cues(text).flatMap((c) => c.words)).forEach((s) => said.add(s));
  if (!said.size) return null;
  const limit = Math.min(intro ? intro.start : Infinity, 300);
  const list = cues(srt).filter((c) => c.start < limit && c.words.length >= 3 && !c.sung).map((c) => {
    const own = shingles(c.words);
    return { ...c, old: c.words.length >= 4 && own.filter((s) => said.has(s)).length >= own.length * 0.6 };
  });
  for (let first = 0; first < list.length && list[first].start <= 75; first++) {
    if (!list[first].old) continue;
    const run = [list[first]];
    let misses = 0, last = first;
    for (let i = first + 1; i < list.length; i++) {
      const c = list[i];
      if (c.start - run[run.length - 1].end > SUB_RECAP_GAP) break;
      if (c.old) { run.push(c); misses = 0; last = i; continue; }
      if (++misses > 2) break; // three new lines in a row: the episode itself has begun
    }
    const next = list[last + 1];
    const start = run[0].start, end = run[run.length - 1].end;
    if (run.length < 3 || end - start < RECAP_MIN || end - start > RECAP_MAX) continue;
    // Skips to just past the last recap line, never into the next line; straight to the titles when they follow.
    let to = Math.min(end + 1, next ? next.start - 0.2 : Infinity, intro ? intro.start : Infinity);
    if (intro && intro.start >= end && intro.start - end <= 5) to = intro.start;
    // A recap opens the episode: lines before the first one found (a content warning, a news report
    // subtitled differently last time) are shown from the very start.
    return { start: start <= 30 ? 0 : Math.ceil(start * 10) / 10, end: Math.floor(to * 10) / 10 };
  }
  return null;
}

function probe(file) {
  return new Promise((resolve) => {
    execFile(FFPROBE, ['-v', 'error', '-show_chapters', '-show_entries',
      'format=duration:chapter=start_time,end_time:chapter_tags=title', '-of', 'json', file],
    { timeout: 6000, maxBuffer: 512 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) { resolve(null); return; }
      try {
        const info = JSON.parse(stdout);
        const duration = Number(info?.format?.duration);
        resolve({ duration: Number.isFinite(duration) && duration > 0 ? duration : null, chapter: creditsStart(info), intro: introChapter(info), recap: recapChapter(info),
          marks: chapterMarks(info) });
      } catch { resolve(null); }
    });
  });
}

// ---- audio fingerprints ----
// Philips-style (Haitsma & Kalker): 33 log-spaced bands between 300 and 2000 Hz, one 32-bit code per
// 46 ms frame from the sign of the energy difference between neighbouring bands and frames. The same
// music gives (nearly) the same codes in every episode, even from a different encode.
export const RATE = 5512;
const N = 2048; // 0.37 s analysis frame
export const HOP = 256; // 46 ms between codes
const SECONDS = (frames) => (frames * HOP) / RATE;
const FRAMES = (seconds) => Math.round((seconds * RATE) / HOP);
const QUIET_RMS = 100; // about -50 dBFS: silence carries no evidence either way

const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const bitrev = new Uint32Array(N);
for (let i = 0, bits = Math.log2(N); i < N; i++) {
  let r = 0;
  for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
  bitrev[i] = r;
}
const cosT = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / N));
const sinT = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / N));
const bandEdges = Array.from({ length: 34 }, (_, i) => Math.round((300 * (2000 / 300) ** (i / 33) * N) / RATE));

function fft(re, im) {
  for (let i = 0; i < N; i++) {
    const j = bitrev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k, b = a + half, c = cosT[k * step], s = sinT[k * step];
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}

// samples: Int16Array of mono audio at RATE. Yields to the event loop now and then so a long ending
// never stalls the streams the server is sending meanwhile.
export async function fingerprint(samples) {
  const count = samples.length >= N ? Math.floor((samples.length - N) / HOP) + 1 : 0;
  const codes = new Uint32Array(count), quiet = new Uint8Array(count);
  const re = new Float64Array(N), im = new Float64Array(N);
  let prev = null;
  for (let f = 0; f < count; f++) {
    if (f % 512 === 511) await yieldNow();
    let power = 0;
    for (let i = 0, o = f * HOP; i < N; i++) { const v = samples[o + i]; power += v * v; re[i] = v * hann[i]; im[i] = 0; }
    quiet[f] = Math.sqrt(power / N) < QUIET_RMS ? 1 : 0;
    fft(re, im);
    const next = new Float64Array(33);
    for (let m = 0; m < 33; m++) {
      let e = 0;
      for (let k = bandEdges[m]; k < bandEdges[m + 1]; k++) e += re[k] * re[k] + im[k] * im[k];
      next[m] = e;
    }
    if (prev) {
      let code = 0;
      for (let m = 0; m < 32; m++) if (next[m] - next[m + 1] - (prev[m] - prev[m + 1]) > 0) code |= 1 << m;
      codes[f] = code >>> 0;
    } else quiet[f] = 1; // the first frame has no predecessor: no code
    prev = next;
  }
  return { codes, quiet };
}

const popcount = (x) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

// Shortest shared stretch that counts, and how much of it must be actual sound rather than shared silence.
const ENDING = { minMatch: FRAMES(20), minSound: FRAMES(15) }; // shorter ones are logos and stings, not credits
const OPENING = { minMatch: FRAMES(INTRO_MIN), minSound: FRAMES(8) };
const SMOOTH = FRAMES(1); // judge one second at a time
const GAP = FRAMES(2); // a brief dropout doesn't split the credits in two
const MATCH_BITS = 10; // average differing bits per code below this = same audio (unrelated ≈ 16)

// The longest stretch of the same audio in a and b, as frame indexes { a, b, frames }, or null.
export function matchEndings(a, b) { return matchAudio(a, b, ENDING); }
export function matchOpenings(a, b) { return matchAudio(a, b, OPENING); }

function matchAudio(a, b, limits) {
  const index = new Map();
  for (let j = 0; j < b.codes.length; j++) {
    if (b.quiet[j]) continue;
    const list = index.get(b.codes[j]);
    if (!list) index.set(b.codes[j], [j]); else if (list.length <= 8) list.push(j);
  }
  const votes = new Map();
  for (let i = 0; i < a.codes.length; i++) {
    if (a.quiet[i]) continue;
    const list = index.get(a.codes[i]);
    if (!list || list.length > 8) continue; // a code this common says nothing about alignment
    for (const j of list) votes.set(j - i, (votes.get(j - i) || 0) + 1);
  }
  const near = (d) => (votes.get(d - 1) || 0) + (votes.get(d) || 0) + (votes.get(d + 1) || 0);
  const offsets = [];
  for (const d of [...votes.keys()].sort((x, y) => near(y) - near(x))) {
    if (offsets.length >= 4 || near(d) < 6) break;
    if (!offsets.some((o) => Math.abs(o - d) <= 2)) offsets.push(d);
  }
  let best = null;
  for (const centre of offsets) {
    for (const d of [centre - 1, centre, centre + 1]) {
      const run = longestRun(a, b, d, limits);
      if (run && (!best || run.sound > best.sound)) best = run;
    }
  }
  return best && { a: best.start, b: best.start + best.d, frames: best.frames };
}

function longestRun(a, b, d, { minMatch, minSound }) {
  const from = Math.max(0, -d), to = Math.min(a.codes.length, b.codes.length - d);
  if (to - from < minMatch) return null;
  const len = to - from;
  // Per frame: differing bits, or -1 when both are silent (no evidence). One-sided silence is a mismatch.
  const bits = new Int8Array(len);
  for (let k = 0; k < len; k++) {
    const i = from + k, j = i + d;
    bits[k] = a.quiet[i] && b.quiet[j] ? -1 : a.quiet[i] || b.quiet[j] ? 16 : popcount(a.codes[i] ^ b.codes[j]);
  }
  // state: 1 matched, 0 different, -1 neutral (mostly silence)
  const state = new Int8Array(len), half = SMOOTH >> 1;
  let sum = 0, n = 0;
  const add = (k, sign) => { if (k >= 0 && k < len && bits[k] >= 0) { sum += sign * bits[k]; n += sign; } };
  for (let k = -half; k < half; k++) add(k, 1);
  for (let k = 0; k < len; k++) {
    add(k + half, 1); add(k - half - 1, -1);
    state[k] = n < SMOOTH / 4 ? -1 : sum / n < MATCH_BITS ? 1 : 0;
  }
  let best = null, start = -1, sound = 0, lastMatch = -1;
  const close = () => {
    if (start < 0) return;
    const frames = lastMatch - start + 1;
    if (frames >= minMatch && sound >= minSound && (!best || sound > best.sound)) best = { start: from + start, frames, sound, d };
    start = -1; sound = 0;
  };
  for (let k = 0; k < len; k++) {
    if (state[k] === 1) {
      if (start < 0) start = k;
      sound++; lastMatch = k;
    } else if (state[k] === 0 && start >= 0 && k - lastMatch > GAP) close();
  }
  close();
  return best;
}

// A recap is a montage of short clips taken from anywhere in earlier episodes, so unlike the theme song
// there's no single alignment to find. Each second of the opening (a) is looked for everywhere in the
// earlier episode (b): the best spot by average differing bits, giving up on a spot after a few frames
// that are clearly different. allowed(j) leaves out parts of b that would match for another reason
// (its logos, theme song and credits). Gives the clips as { s, e, j } frame indexes: a's stretch s..e
// heard at b's frame j, consecutive seconds joined when b runs on with them.
const CLIP_BLOCK = FRAMES(1);
export async function matchClips(a, b, allowed = () => true) {
  const B = CLIP_BLOCK, len = b.codes.length;
  const ok = new Uint8Array(len);
  for (let j = 0; j < len; j++) ok[j] = !b.quiet[j] && allowed(j) ? 1 : 0;
  const blocks = [];
  for (let s = 0; s + B <= a.codes.length; s += B) {
    await yieldNow();
    const frames = [];
    for (let k = s; k < s + B; k++) if (!a.quiet[k]) frames.push(k);
    if (frames.length < B / 2) continue; // mostly silence: no evidence either way
    let best = MATCH_BITS, bestJ = -1;
    for (let j0 = 0; j0 + B <= len; j0++) {
      let sum = 0, n = 0, bad = false;
      for (let f = 0; f < frames.length; f++) {
        const k = frames[f], j = j0 + (k - s);
        if (!ok[j]) { sum += 16; n++; } else { sum += popcount(a.codes[k] ^ b.codes[j]); n++; }
        if (n >= 4 && sum > 13 * n) { bad = true; break; } // unrelated audio averages 16
      }
      if (!bad && sum / n < best) { best = sum / n; bestJ = j0; }
    }
    if (bestJ >= 0) blocks.push({ s, j: bestJ });
  }
  const clips = [];
  for (const block of blocks) {
    const last = clips[clips.length - 1];
    if (last && block.s === last.e && Math.abs(block.j - (last.j + (block.s - last.s))) <= 2) last.e = block.s + B;
    else clips.push({ s: block.s, e: block.s + B, j: block.j });
  }
  return clips;
}

// The recap among an episode's opening clips (seconds, { s, e } from every earlier episode compared), or null.
// It starts in the first RECAP_LEAD seconds, ends before the opening titles, is several separate clips with
// short gaps between them (cuts, a narrator's "Previously on…"), and is mostly matched audio. A long unbroken
// match is a scene played again, not a montage, and ends the search. said: the subtitles say "Previously on",
// which lets a recap of two clips count.
const RECAP_LEAD = 75;
const RECAP_GAP = 10;
const RECAP_CLIP_MAX = 30;
export function recapSpan(clips, { intro = null, said = false } = {}) {
  const limit = intro ? intro.start : Infinity;
  const list = clips.filter((c) => c.s < limit).map((c) => ({ s: c.s, e: Math.min(c.e, limit) })).sort((x, y) => x.s - y.s);
  // A run may begin at any clip in the first RECAP_LEAD seconds: a recap's first lines are often from an
  // episode older than the two compared, which leaves a hole that splits it from the rest.
  for (let i = 0; i < list.length && list[i].s <= RECAP_LEAD; i++) {
    const found = recapRun(list, i, intro, said);
    if (found) return found;
    if (list[i].e - list[i].s > RECAP_CLIP_MAX) break;
  }
  return null;
}
function recapRun(list, first, intro, said) {
  const run = [];
  let end = -Infinity;
  for (let i = first; i < list.length; i++) {
    const c = list[i];
    if (c.e - c.s > RECAP_CLIP_MAX) break;
    if (run.length && c.s - end > RECAP_GAP) break;
    run.push(c);
    end = Math.max(end, c.e);
  }
  if (!run.length) return null;
  // Overlapping clips (the same moment found in two episodes) count once.
  let matched = 0, pieces = 0, reach = -Infinity;
  for (const c of run) {
    if (c.s >= reach) { pieces++; matched += c.e - c.s; } else if (c.e > reach) matched += c.e - reach;
    reach = Math.max(reach, c.e);
  }
  if (end - run[0].s < RECAP_MIN || end - run[0].s > RECAP_MAX || matched < 10 || matched < (end - run[0].s) * 0.25 || pieces < (said ? 2 : 3)) return null;
  // The clips just before a recap that qualifies belong to it across a longer hole (lines from older episodes).
  let start = run[0].s;
  for (let i = first - 1; i >= 0 && start - list[i].e <= RECAP_GAP * 2 && list[i].e - list[i].s <= RECAP_CLIP_MAX; i--) start = Math.min(start, list[i].s);
  if (end - start > RECAP_MAX) return null;
  // Shown from the very start when only a logo or "Previously on" comes before it; skips to the end of the last
  // clip, or straight to the opening titles when they follow within seconds (the tail of the last clip).
  const to = intro && intro.start - end <= 5 ? intro.start : end - 0.5; // a second judged as matched may run a moment past the clip
  return { start: start <= 15 ? 0 : Math.ceil(start * 10) / 10, end: Math.floor(to * 10) / 10 };
}

// ---- decoding ----
const WINDOW = 360; // seconds of each ending to compare
const INTRO_WINDOW = 480; // seconds from the start where the opening titles are looked for, past long cold opens
const INTRO_PEERS = 4; // siblings introFor may compare with, two at a time
const INTRO_FAR_WINDOW = 900; // searched only when that finds nothing, with stricter rules (see introFor)
let busy = Promise.resolve(); // one decode at a time: it reads hundreds of MB from the media drive

function decodeAudio(file, start, seconds, limit = 120000) {
  const task = busy.then(() => new Promise((resolve) => {
    const args = ['-v', 'error', '-nostdin', '-ss', start.toFixed(3), '-i', file, '-t', seconds.toFixed(3),
      '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'];
    let child;
    try { child = spawn(FFMPEG, args, { windowsHide: true }); } catch { resolve(null); return; }
    trackChild(child, FFMPEG, args, 'credits');
    background(child);
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => child.kill(), limit);
    child.stdout.on('data', (d) => { chunks.push(d); size += d.length; });
    child.stderr.resume();
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || size < N * 2) { resolve(null); return; }
      const buf = Buffer.concat(chunks, size - (size % 2));
      const samples = new Int16Array(buf.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(i * 2);
      resolve(samples);
    });
  }));
  busy = task.catch(() => {});
  return task;
}

// Average luma and saturation of the keyframes between start and start + seconds, normalised to 8 bits. Only
// keyframes are decoded, so even a 4K remux takes seconds.
function decodeLooks(file, start, seconds, limit = 120000) {
  const task = busy.then(() => new Promise((resolve) => {
    const args = ['-v', 'error', '-nostdin', '-skip_frame', 'nokey', '-ss', start.toFixed(3), '-i', file, '-t', seconds.toFixed(3),
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', 'scale=160:-2,format=yuv420p,signalstats,metadata=print:file=-', '-f', 'null', '-'];
    let child;
    try { child = spawn(FFMPEG, args, { windowsHide: true }); } catch { resolve(null); return; }
    trackChild(child, FFMPEG, args, 'credits');
    background(child);
    let out = '';
    const timer = setTimeout(() => child.kill(), limit);
    child.stdout.on('data', (d) => { if (out.length < 4e6) out += d; });
    child.stderr.resume();
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) { resolve(null); return; }
      resolve(parseLooks(out, start));
    });
  }));
  busy = task.catch(() => {});
  return task;
}
// ffmpeg's metadata print: "frame:N pts:P pts_time:T" then "lavfi.signalstats.YAVG=…" lines. Timestamps restart
// at 0 after -ss on most files; ones that keep the original times are recognised by being past the start.
export function parseLooks(out, start) {
  const frames = [];
  for (const block of String(out).split(/(?=frame:\s*\d+)/)) {
    const num = (name) => { const m = new RegExp(`\\.${name}=(-?[\\d.]+)`).exec(block); return m ? Number(m[1]) : NaN; };
    const t = /pts_time:\s*(-?[\d.]+)/.exec(block);
    const f = { t: t ? Number(t[1]) : NaN, y: num('YAVG'), lo: num('YLOW'), hi: num('YHIGH'), s: num('SATAVG') };
    if (Object.values(f).every(Number.isFinite)) frames.push(f);
  }
  const shift = frames.length && start > 60 && frames[0].t >= start - 30 ? 0 : start;
  return frames.map((f) => ({ ...f, t: f.t + shift }));
}

// ---- per-file facts, cached on disk ----
// files[path] = { key, duration, chapter, intro, recap, vs: { siblingKey: creditsStart | null },
//   ivs: { siblingKey: { start, end } | null }, ifar: the same, from the longer search,
//   rvs: { siblingKey: [{ s, e }] clips of the opening heard in that earlier episode (seconds) },
//   roll: { time found: where the credits roll in the picture starts | null (creditsRollStart) } }  (v: what the probe recorded; older entries are probed again)
// siblingKey = the sibling's tok and its path without the extension. tok is the file's identity: its key
// when first seen, and kept by the MP4 copy that takes over from its original (see twinOf), so neither the
// episode nor its neighbours have to compare their audio again when originals are removed.
let stateFile = null;
let state = { files: {} };
let saveTimer = null;
// Room for every episode in a big library: evicted entries had to be worked out again on the next play, which
// was often too late for the Skip intro button (3000 was full by 2026-12).
const LIMIT = 20000;

export function initCredits({ dataDir } = {}) {
  stateFile = dataDir ? path.join(dataDir, '.lilin-credits.json') : null;
  state = { files: {} };
  if (!stateFile) return;
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (saved && typeof saved.files === 'object') state = { files: saved.files };
  } catch { /* first run */ }
  for (const entry of Object.values(state.files)) { addIdentity(entry); entry.ifar ||= {}; entry.itpl ||= {}; entry.rvs ||= {}; entry.roll ||= {}; }
}

const stem = (file) => file.slice(0, file.length - path.extname(file).length);
const siblingKey = (file, entry) => `${entry.tok}|${stem(file)}`;

// Entries saved before tok existed stored comparisons under "key|full path".
function addIdentity(entry) {
  if (entry.tok) return;
  entry.tok = entry.key;
  for (const part of ['vs', 'ivs']) {
    const moved = {};
    for (const [id, value] of Object.entries(entry[part] || {})) {
      const at = id.lastIndexOf('|');
      moved[`${id.slice(0, at)}|${stem(id.slice(at + 1))}`] = value;
    }
    entry[part] = moved;
  }
}

// What's known about the same episode under another extension: normally the original of an MP4 copy,
// which is the file looked at until it's removed. A copy can end a few seconds earlier than its original
// (seen: up to 3 s), so the length only has to be close. Its chapters are worth keeping too, since a
// browser copy can lose them.
const TWIN_SLACK = 5;
function twinOf(file, duration) {
  const own = stem(file);
  for (const [other, entry] of Object.entries(state.files)) {
    if (other !== file && stem(other) === own && entry.probed && Math.abs(entry.duration - duration) <= TWIN_SLACK) return { file: other, entry };
  }
  return null;
}

function save() {
  if (!stateFile || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const names = Object.keys(state.files);
    if (names.length > LIMIT) {
      // Files that are gone go first, then the ones looked at longest ago.
      const gone = new Set(names.filter((name) => !fs.existsSync(name)));
      names.sort((x, y) => (gone.has(y) - gone.has(x)) || (state.files[x].at || 0) - (state.files[y].at || 0));
      for (const name of names.slice(0, names.length - LIMIT)) delete state.files[name];
    }
    const tmp = `${stateFile}.tmp`;
    try { fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, stateFile); } catch { /* next save */ }
  }, 1000);
  saveTimer.unref?.();
}

const FACTS = 6; // 2: opening chapters, 3: recap chapters, 4: chapter marks (long film credits), 5: OP beats Intro, 6: chapters of a longer cut
const probing = new Map();
async function facts(file) {
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile()) return null;
  const key = `${stat.size}|${Math.round(stat.mtimeMs)}`;
  const hit = state.files[file];
  if (hit?.key === key && hit.probed && hit.v === FACTS) { hit.at = Date.now(); return hit; }
  if (probing.has(file)) return probing.get(file);
  const task = probe(file).then((info) => {
    if (!info) return { key, tok: key, duration: null, chapter: null, intro: null, recap: null, marks: [], vs: {}, ivs: {}, ifar: {}, itpl: {}, rvs: {}, roll: {} }; // not cached: retried next time
    const same = hit?.key === key; // only the probe got older: keep the comparisons already made
    const twin = !same && info.duration ? twinOf(file, info.duration) : null;
    const entry = { key, tok: same && hit.tok || twin?.entry.tok || key, duration: info.duration,
      chapter: info.chapter ?? twin?.entry.chapter ?? null, marks: info.marks?.length ? info.marks : twin?.entry.marks || [], intro: info.intro ?? twin?.entry.intro ?? null, recap: info.recap ?? twin?.entry.recap ?? null,
      vs: same && hit.vs || { ...twin?.entry.vs }, ivs: same && hit.ivs || { ...twin?.entry.ivs }, ifar: same && hit.ifar || { ...twin?.entry.ifar }, itpl: same && hit.itpl || { ...twin?.entry.itpl },
      rvs: same && hit.rvs || { ...twin?.entry.rvs }, roll: same && hit.roll || { ...twin?.entry.roll }, probed: true, v: FACTS, at: Date.now() };
    state.files[file] = entry;
    if (twin && !fs.existsSync(twin.file)) delete state.files[twin.file];
    save();
    return entry;
  }).finally(() => probing.delete(file));
  probing.set(file, task);
  return task;
}

// Fingerprints of recently compared endings, so neighbouring episodes reuse each other's.
const prints = new Map();
async function audioPrint(file, entry, part) {
  const id = `${file}|${entry.key}|${part}`;
  if (prints.has(id)) { const p = prints.get(id); prints.delete(id); prints.set(id, p); return p; }
  const start = part === 'ending' ? Math.max(entry.duration / 2, entry.duration - WINDOW) : 0;
  const end = part === 'ending' ? entry.duration : Math.min(part === 'far' ? INTRO_FAR_WINDOW : INTRO_WINDOW, entry.duration / 3);
  const task = decodeAudio(file, start, end - start)
    .then(async (samples) => (samples ? { start, ...(await fingerprint(samples)) } : null));
  prints.set(id, task);
  while (prints.size > 6) prints.delete(prints.keys().next().value);
  const value = await task;
  if (!value) prints.delete(id);
  return value;
}

const comparing = new Map();
async function compare(fileA, a, fileB, b) {
  const pair = [fileA, fileB].sort().join('\n') + '\nending';
  if (comparing.has(pair)) return comparing.get(pair);
  const task = (async () => {
    const pa = await audioPrint(fileA, a, 'ending');
    const pb = pa && await audioPrint(fileB, b, 'ending');
    if (!pa || !pb) return false; // couldn't decode: try again another time
    const m = matchEndings(pa, pb);
    // Rounded up: the countdown may start a moment late, never early.
    const at = (p, frame, entry) => {
      const t = Math.ceil((p.start + SECONDS(frame) + 0.5) * 10) / 10;
      return t > entry.duration / 2 && t < entry.duration - 1 ? t : null;
    };
    a.vs[siblingKey(fileB, b)] = m ? at(pa, m.a, a) : null;
    b.vs[siblingKey(fileA, a)] = m ? at(pb, m.b, b) : null;
    save();
    return true;
  })().finally(() => comparing.delete(pair));
  comparing.set(pair, task);
  return task;
}

// file: the episode. siblings: other episodes of the same season, nearest first (at most two are used).
export async function creditsFor(file, siblings = [], { wait = Infinity } = {}) {
  const entry = await facts(file);
  if (!entry) return null;
  if (entry.chapter != null || !entry.duration || entry.duration < 300) return entry.chapter ?? null;
  const found = [];
  for (const other of siblings.slice(0, 2)) {
    if (path.resolve(other) === path.resolve(file)) continue;
    const peer = await facts(other);
    if (!peer?.duration || peer.duration < 300) continue;
    const id = siblingKey(other, peer);
    if (!(id in entry.vs)) await compare(file, entry, other, peer);
    if (entry.vs[id] != null) found.push(entry.vs[id]);
  }
  // Two siblings that disagree: the later start is the safe one.
  return found.length ? checkRoll(file, entry, Math.max(...found), wait) : null;
}

// The time found, moved to where the credits roll starts in the picture (creditsRollStart); looked at once per
// file and time. wait: how long a caller holds on for the first look, which carries on and counts next time.
const rolling = new Map();
async function checkRoll(file, entry, at, wait = Infinity) {
  const id = at.toFixed(1);
  entry.roll ||= {};
  if (id in entry.roll) return entry.roll[id] ?? at;
  const job = `${file}|${id}`;
  let task = rolling.get(job);
  if (!task) {
    const from = Math.max(entry.duration / 2, at - ROLL_BACK - 10), to = Math.min(entry.duration, at + 10);
    task = decodeLooks(file, from, to - from).then((frames) => {
      if (!frames) return at; // couldn't decode: try again another time
      entry.roll[id] = creditsRollStart(frames, at, entry.duration);
      save();
      return entry.roll[id] ?? at;
    }).catch(() => at).finally(() => rolling.delete(job));
    rolling.set(job, task);
  }
  if (!Number.isFinite(wait)) return task;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(at), wait); });
  return Promise.race([task, late]).finally(() => clearTimeout(timer));
}

// The guess above for one episode, from its English subtitles beside it (or any other language there).
export async function creditsGuessFor(file, sidecar) {
  const entry = await facts(file);
  if (!entry?.duration || !sidecar) return null;
  try { return creditsGuessFromSrt(decodeSubtitle(await fsp.readFile(sidecar)), entry.duration, entry.marks); } catch { return null; }
}

// What's already known about a video for Live TV: its length, the opening titles and where the credits start.
// Only the file is read (once, cached); nothing is decoded or compared here, so a channel costs nothing to plan.
export async function knownTimes(file, siblings = []) {
  const entry = await facts(file);
  if (!entry?.duration) return null;
  const stored = (part, n = siblings.length) => siblings.slice(0, n).map((other) => {
    const peer = state.files[other];
    return peer?.tok ? entry[part]?.[siblingKey(other, peer)] : undefined;
  }).filter((v) => v != null);
  const ends = stored('vs', 2);
  const found = ends.length ? Math.max(...ends) : null;
  const creditsAt = entry.chapter ?? (found != null ? entry.roll?.[found.toFixed(1)] ?? found : null);
  const far = stored('ifar');
  const intro = entry.intro || agreeIntro(stored('ivs')) || (far.length >= 2 ? agreeIntro(far) : null) || themeFound(entry);
  return { duration: entry.duration, intro, creditsAt };
}

// The opening titles already known for a file, from the cache alone (nothing is read or decoded): theme music on
// show pages (theme-music.js). Every neighbour it was compared with counts, and they must agree, as in introFor.
export function storedIntro(file) {
  const entry = state.files[file];
  if (!entry) return null;
  if (entry.intro) return entry.intro;
  return pairIntro(entry) || themeFound(entry);
}

// The opening a file's neighbours agreed on by comparing the two of them (not one found with a theme from
// elsewhere, below, so a theme is only ever looked for with a copy that was matched directly).
function pairIntro(entry) {
  const near = Object.values(entry.ivs || {}).filter(Boolean);
  if (near.length) return agreeIntro(near);
  const far = Object.values(entry.ifar || {}).filter(Boolean);
  return far.length >= 2 ? agreeIntro(far) : null;
}
const themeFound = (entry) => Object.values(entry.itpl || {}).find(Boolean) || null;

// ---- the theme found elsewhere ----
// Theme music with sound over it (a zombie show's growls: All of Us Are Dead) doesn't match between two episodes
// that both have something on top, but the copy a clean pair of neighbours agreed on finds it in each episode
// on its own. Measured on that show: 12 of 12 found at 5-12 differing bits per code; nothing else in the first
// 15 minutes came below 15 (unrelated audio is about 16).
const THEME_BITS = 12.5; // average over the whole theme
const THEME_MARGIN = 2.5; // and this much better than the best spot anywhere else

// Where the theme (a fingerprint stretch) sits in print, as { at, frames } frame indexes, or null.
export function findTheme(theme, print) {
  const L = theme.codes.length, n = print.codes.length - L + 1;
  let heard = 0;
  for (let k = 0; k < L; k++) if (!theme.quiet[k]) heard++;
  if (L < FRAMES(INTRO_MIN) || n <= 0 || heard < L / 2) return null;
  const scores = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    let sum = 0;
    for (let k = 0; k < L; k++) if (!theme.quiet[k]) sum += print.quiet[j + k] ? 16 : popcount(theme.codes[k] ^ print.codes[j + k]);
    scores[j] = sum / heard;
  }
  let best = 0;
  for (let j = 1; j < n; j++) if (scores[j] < scores[best]) best = j;
  let other = Infinity;
  for (let j = 0; j < n; j++) if (Math.abs(j - best) > L && scores[j] < other) other = scores[j];
  return scores[best] <= THEME_BITS && other - scores[best] >= THEME_MARGIN ? { at: best, frames: L } : null;
}

// The opening titles found with a season neighbour's theme (sources: any episodes of the season, nearest first).
async function themeIntro(file, entry, sources) {
  entry.itpl ||= {};
  let tried = 0;
  for (const other of sources) {
    if (tried >= 2) break;
    if (path.resolve(other) === path.resolve(file)) continue;
    const peer = await facts(other);
    const theme = peer?.duration >= 300 && pairIntro(peer);
    if (!theme) continue;
    tried++;
    const id = siblingKey(other, peer);
    if (!(id in entry.itpl)) {
      const tp = await audioPrint(other, peer, theme.end <= Math.min(INTRO_WINDOW, peer.duration / 3) ? 'opening' : 'far');
      if (!tp) continue; // couldn't decode: another time
      const from = FRAMES(theme.start - tp.start), to = FRAMES(theme.end - tp.start);
      const clip = { codes: tp.codes.slice(from, to), quiet: tp.quiet.slice(from, to) };
      let span = null;
      for (const part of entry.duration / 3 > INTRO_WINDOW ? ['opening', 'far'] : ['opening']) {
        const print = await audioPrint(file, entry, part);
        if (!print) return null;
        const m = findTheme(clip, print);
        if (!m) continue;
        const start = Math.ceil((print.start + SECONDS(m.at)) * 10) / 10, end = Math.floor((print.start + SECONDS(m.at + m.frames) - 0.5) * 10) / 10;
        if (end - start >= INTRO_MIN && end < entry.duration / 2) span = { start, end };
        break;
      }
      entry.itpl[id] = span;
      save();
    }
    if (entry.itpl[id]) return entry.itpl[id];
  }
  entry.themeChecked = true;
  return null;
}

// The theme song both episodes open with, in each one's own time. Rounded inwards: the button may
// appear a moment late and skip a moment short, never past the start of the episode itself.
async function compareOpenings(fileA, a, fileB, b, far = false) {
  const part = far ? 'far' : 'opening', store = far ? 'ifar' : 'ivs';
  const pair = [fileA, fileB].sort().join('\n') + `\n${part}`;
  if (comparing.has(pair)) return comparing.get(pair);
  const task = (async () => {
    const pa = await audioPrint(fileA, a, part);
    const pb = pa && await audioPrint(fileB, b, part);
    if (!pa || !pb) return false;
    const m = matchOpenings(pa, pb);
    const span = (frame, entry) => {
      if (!m) return null;
      const start = Math.ceil(SECONDS(frame) * 10) / 10, end = Math.floor((SECONDS(frame + m.frames) - 0.5) * 10) / 10;
      return end - start >= INTRO_MIN && end - start <= INTRO_MAX && end < entry.duration / 2 ? { start, end } : null;
    };
    a[store][siblingKey(fileB, b)] = span(m?.a, a);
    b[store][siblingKey(fileA, a)] = span(m?.b, b);
    save();
    return true;
  })().finally(() => comparing.delete(pair));
  comparing.set(pair, task);
  return task;
}

// Where two siblings put the opening differently, only the part they agree on is skipped;
// if they don't overlap at all one of them matched something else, so nothing is offered.
export function agreeIntro(found) {
  if (!found.length) return null;
  const start = Math.max(...found.map((f) => f.start)), end = Math.min(...found.map((f) => f.end));
  return end - start >= INTRO_MIN ? { start, end } : null;
}

// { start, end } in seconds of the episode's opening titles, or null. Same siblings as creditsFor.
// Some cold opens run past INTRO_WINDOW. Further in, shared audio is more likely to be something else (a scene
// repeated from the last episode), so the longer search only runs when the normal one finds nothing, which
// keeps it from replacing real titles, and both siblings must then agree.
export async function introFor(file, siblings = [], { season = [] } = {}) {
  const entry = await facts(file);
  if (!entry) return null;
  if (entry.intro) return entry.intro;
  if (!entry.duration || entry.duration < 300) return null;
  const peers = [];
  for (const other of siblings.slice(0, INTRO_PEERS)) {
    if (path.resolve(other) === path.resolve(file)) continue;
    const peer = await facts(other);
    if (peer?.duration >= 300) peers.push([other, peer]);
  }
  // Two siblings at a time, nearest first: the next two are only decoded when the nearest find nothing (a
  // premiere without the usual titles, a neighbour whose titles start past the far window).
  const far = [];
  for (let i = 0; i < peers.length; i += 2) {
    const round = peers.slice(i, i + 2), found = [];
    for (const [other, peer] of round) {
      const id = siblingKey(other, peer);
      if (!(id in entry.ivs)) await compareOpenings(file, entry, other, peer);
      if (entry.ivs[id]) found.push(entry.ivs[id]);
    }
    if (found.length) return agreeIntro(found);
    if (peers.length < 2 || entry.duration / 3 <= INTRO_WINDOW) continue;
    for (const [other, peer] of round) {
      const id = siblingKey(other, peer);
      if (!(id in entry.ifar)) await compareOpenings(file, entry, other, peer, true);
      if (entry.ifar[id]) far.push(entry.ifar[id]);
    }
    if (far.length >= 2) return agreeIntro(far);
  }
  return themeIntro(file, entry, [...new Set([...siblings, ...season])]);
}

// ---- recaps ----
const RECAP_WINDOW = 300; // seconds from the start where a recap is looked for
const EPISODE_MAX = 2 * 3600; // a longer "episode" is a film or a special: not decoded whole
const wholePrints = new Map(); // whole earlier episodes, kept while the next one or two are compared with them
async function wholePrint(file, entry) {
  const id = `${file}|${entry.key}`;
  if (wholePrints.has(id)) { const p = wholePrints.get(id); wholePrints.delete(id); wholePrints.set(id, p); return p; }
  const task = decodeAudio(file, 0, entry.duration, 15 * 60e3)
    .then(async (samples) => (samples ? fingerprint(samples) : null));
  wholePrints.set(id, task);
  while (wholePrints.size > 3) wholePrints.delete(wholePrints.keys().next().value);
  const value = await task;
  if (!value) wholePrints.delete(id);
  return value;
}

// The parts of an earlier episode its opening may share for reasons other than a recap: logos at the very
// start, its own recap and theme song, and the closing credits.
function recapSources(entry, file) {
  const intro = entry.intro || storedIntro(file);
  const skip = [[0, 20]];
  if (intro) skip.push([intro.start - 2, intro.end + 2]);
  if (entry.recapAt) skip.push([0, entry.recapAt.end + 2]);
  const credits = entry.chapter ?? (Object.values(entry.vs || {}).filter((v) => v != null).sort((x, y) => x - y)[0] ?? null);
  skip.push([credits ?? Math.max(entry.duration / 2, entry.duration - 120), Infinity]);
  return (frame) => { const t = SECONDS(frame); return !skip.some(([a, b]) => t >= a && t < b); };
}

const recapping = new Map();
async function compareRecap(file, entry, other, peer) {
  const pair = `${file}\n${other}\nrecap`;
  if (recapping.has(pair)) return recapping.get(pair);
  const task = (async () => {
    const opening = await audioPrint(file, entry, 'opening'); // the intro's print covers the recap's minutes too
    const pb = opening && await wholePrint(other, peer);
    if (!opening || !pb) return false;
    const n = Math.min(opening.codes.length, FRAMES(RECAP_WINDOW));
    const pa = { codes: opening.codes.subarray(0, n), quiet: opening.quiet.subarray(0, n) };
    const clips = await matchClips(pa, pb, recapSources(peer, other));
    entry.rvs[siblingKey(other, peer)] = clips.map((c) => ({ s: Math.round(SECONDS(c.s) * 10) / 10, e: Math.round(SECONDS(c.e) * 10) / 10 }));
    save();
    return true;
  })().finally(() => recapping.delete(pair));
  recapping.set(pair, task);
  return task;
}

// { start, end } in seconds of the episode's "Previously on…" recap, or null. earlier: the one or two episodes
// before it, nearest first (the last of the previous season for a premiere). sidecar: its subtitles, if any.
// The opening titles are found first: the recap ends where they start.
// audio: false looks at the subtitles only (the library sweep: decoding whole earlier episodes for every
// season in the library would read terabytes; a play still runs the audio match).
export async function recapFor(file, earlier = [], siblings = [], sidecar = null, earlierSubs = [], { audio = true } = {}) {
  const entry = await facts(file);
  if (!entry) return null;
  if (entry.recap) return entry.recap;
  if (!entry.duration || entry.duration < 300) return null;
  const intro = await introFor(file, siblings);
  // The subtitles first: nothing to decode, and they find recaps the audio misses (recapFromSubtitles).
  // earlierSubs: subtitle files of earlier episodes, nearest first.
  const own = sidecar ? await fsp.readFile(sidecar).then(decodeSubtitle, () => '') : '';
  if (own && earlierSubs.length) {
    const texts = (await Promise.all(earlierSubs.map((f) => fsp.readFile(f).then(decodeSubtitle, () => '')))).filter(Boolean);
    const fromSubs = recapFromSubtitles(own, texts, { intro });
    if (fromSubs) { entry.recapAt = fromSubs; return fromSubs; }
  }
  if (!audio) return entry.recapAt || null;
  const clips = [];
  let compared = 0;
  for (const other of earlier.slice(0, 2)) {
    if (path.resolve(other) === path.resolve(file)) continue;
    const peer = await facts(other);
    if (!peer?.duration || peer.duration < 300 || peer.duration > EPISODE_MAX) continue;
    const id = siblingKey(other, peer);
    if (!(id in entry.rvs)) await compareRecap(file, entry, other, peer);
    if (entry.rvs[id]) { compared++; clips.push(...entry.rvs[id]); }
  }
  if (!compared) return null;
  const said = saysPreviously(own);
  const found = recapSpan(clips, { intro, said });
  entry.recapAt = found;
  return found;
}

// Skip intro was never worked out for a file: no facts yet, or no neighbour compared with it. The library
// sweep in server.js (prepUncheckedSeasons) queues its season.
export function introUnchecked(file) {
  const entry = state.files[file];
  if (!entry) return true;
  if (entry.intro || (entry.duration && entry.duration < 300)) return false;
  // Shows checked before the theme search (credits.js themeIntro) existed get one more look.
  return !Object.keys(entry.ivs || {}).length || (!entry.themeChecked && !pairIntro(entry) && !themeFound(entry));
}

// The recap already worked out for a file, from the cache alone (nothing is read or decoded).
export function storedRecap(file) {
  const entry = state.files[file];
  return entry ? entry.recap || entry.recapAt || null : null;
}

// Title doctor (title-doctor.js): what is stored about one file's opening, recap and credits, and where each came
// from: a chapter in the file ('chapter'), matching it against its neighbours ('episodes'), the season's theme found
// in it ('theme'), the picture check on the credits roll ('picture'). The cache alone: nothing is read or decoded,
// and null means nobody has looked at the file yet.
export function storedMarkers(file) {
  const entry = state.files[file];
  if (!entry) return null;
  const pair = pairIntro(entry), theme = themeFound(entry);
  const intro = entry.intro ? { start: entry.intro.start, end: entry.intro.end, from: 'chapter' }
    : pair ? { start: pair.start, end: pair.end, from: 'episodes' } : theme ? { start: theme.start, end: theme.end, from: 'theme' } : null;
  const ends = Object.values(entry.vs || {}).filter((v) => v != null);
  const matched = ends.length ? Math.max(...ends) : null;
  const rolled = matched != null ? entry.roll?.[matched.toFixed(1)] ?? null : null;
  const credits = entry.chapter != null ? { at: entry.chapter, from: 'chapter' }
    : matched != null ? { at: rolled ?? matched, from: rolled != null ? 'picture' : 'episodes' } : null;
  const known = entry.recap || entry.recapAt || null;
  const recap = known ? { start: known.start, end: known.end, from: entry.recap ? 'chapter' : 'episodes' } : null;
  return { duration: entry.duration ?? null, intro, credits, recap,
    compared: { intro: Object.keys(entry.ivs || {}).length + Object.keys(entry.ifar || {}).length, credits: Object.keys(entry.vs || {}).length } };
}
