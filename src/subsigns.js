// Typeset signs in subtitles that ffmpeg turned from ASS into SRT.
//
// Fansubs translate text in the picture (a letter, a poster, a sign on a door) with "signs": lines in
// their own font, placed on the thing itself with \pos, often one cue per word or even per letter,
// drawn in layers (border + fill) and re-sent every few frames when the camera moves. SRT keeps the
// text but not the positions, so a player stacks every piece at the bottom: a sheet of paper became
// a 54-line column of single letters over the picture (K-ON! episode 1).
//
// tidySigns finds the dialogue font (the one most of the text is in) and treats cues in any other font as
// signs. Signs shown at the same moment become one cue, pieces joined with " · "; letter-by-letter pieces are dropped (their spaces are gone, so they'd read as one long
// word), as are copies from extra layers. A sign repeated frame after frame becomes one cue.
// Files without font tags (OpenSubtitles downloads, OCR) come back unchanged.
// Sign cues are marked {\an8}. With { mark: true } (readSubtitle) they also carry SIGN_TAG, the one mark that survives
// to the served file: signs show at the top of the picture and dialogue at the bottom, always (bottomOnly, srtToVtt).

const TIME = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})/;
const ms = (h, m, s, f) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f);
const stamp = (t) => {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(t / 3600000))}:${p(Math.floor(t / 60000) % 60)}:${p(Math.floor(t / 1000) % 60)},${p(t % 1000, 3)}`;
};
const faceOf = (text) => /<font\b[^>]*\bface="([^"]+)"/i.exec(text)?.[1] || null;
// What a viewer would read: no HTML or ASS tags, no {comments}, tidy spaces.
const visible = (text) => text.replace(/<[^>]*>/g, '').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, ' ')
  .replace(/\s+/g, ' ').trim();

// An ASS vector drawing (\p1): "m 60 0 b 45 21 ...". SRT has no drawing mode, so ffmpeg leaves the shape's
// commands behind as text (song frames in Attack on Titan's opening).
const DRAWING = /^m\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?(?:\s+(?:[mnlbspc]|-?\d+(?:\.\d+)?))*$/i;
export const isDrawing = (text) => DRAWING.test(visible(text));

// Drops drawing lines from every cue (and cues left with nothing to read).
export function dropDrawings(srt) {
  const text = String(srt);
  if (!/\bm\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+[lbsp]\s/i.test(text)) return text;
  const blocks = text.split(/(\n\s*\n)/);
  const out = [];
  for (let i = 0; i < blocks.length; i += 2) {
    const lines = blocks[i].split('\n');
    const at = lines.findIndex((l) => TIME.test(l));
    const kept = lines.filter((l, j) => j <= at || !isDrawing(l));
    // Only the shape was there to read: the whole cue goes.
    if (kept.length < lines.length && !kept.slice(at + 1).some((l) => visible(l))) continue;
    out.push(kept.join('\n'), blocks[i + 1] ?? '');
  }
  return out.join('');
}

// Karaoke and drop caps: a big first letter typeset apart from the rest of its line ("W" + "ir sind die Jäger!").
function joinDropCaps(pieces) {
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    if (/^\p{Lu}$/u.test(pieces[i]) && /^\p{Ll}/u.test(pieces[i + 1] || '')) { out.push(pieces[i] + pieces[i + 1]); i++; }
    else out.push(pieces[i]);
  }
  return out;
}

const SHORT = 2; // a piece this short, in a group with others like it, is one letter of a typeset word
const SHORT_RUN = 3; // ... when the group has at least this many
const KARAOKE_MIN = 8; // a sign font with at least this many syllable-length lines, half or more of its lines
const FRAME_GAP = 60; // ms between two copies of a sign that still count as one (re-sent per frame)

// A cue Lilin knows is on-screen text (a sign, a caption in the picture), whatever file it came from.
export const SIGN_TAG = '{\\lilinsign}';
export function tidySigns(srt, { mark = false } = {}) {
  const text = dropDrawings(srt);
  if (!/<font\b[^>]*\bface=/i.test(text)) return text;
  const blocks = text.replace(/^﻿/, '').replace(/^\s+/, '').split(/\n\s*\n/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => TIME.test(l));
    if (at < 0) {
      // A blank line inside a cue's text (ffmpeg keeps them from ASS): it belongs to the cue before.
      if (block.trim() && cues.length) cues[cues.length - 1].body += `\n${block.trim()}`;
      else if (block.trim()) return text; // not SRT: leave it alone
      continue;
    }
    const m = TIME.exec(lines[at]);
    const body = lines.slice(at + 1).join('\n');
    cues.push({ start: ms(m[1], m[2], m[3], m[4]), end: ms(m[5], m[6], m[7], m[8]), body, face: faceOf(body) });
  }

  // The dialogue font is the one with the most different lines placed where the player puts them anyway
  // (bottom centre, no {\an} tag). Counting characters failed twice: Horimiya's 12k per-frame "Reef"
  // cues outweighed 370 dialogue lines, and Cheat Skill's long status windows ("Skill [Appraisal]
  // acquired", a paragraph about the Door) outweighed 222 lines of dialogue. Either way every line of
  // dialogue was treated as a sign. Signs are typeset in place ({\an7}, {\an8}, {\an5}); dialogue isn't.
  const score = new Map(), seen = new Set();
  for (const c of cues) {
    const line = c.face && visible(c.body).toLowerCase();
    if (!line || seen.has(`${c.face}\n${line}`)) continue;
    seen.add(`${c.face}\n${line}`);
    const s = score.get(c.face) || { lines: 0, plain: 0 };
    s.lines++;
    if (!/\{\\an?[013-9]\}/.test(c.body)) s.plain++;
    score.set(c.face, s);
  }
  if (score.size < 2) return text;
  const dialogue = [...score].sort((a, b) => b[1].plain - a[1].plain || b[1].lines - a[1].lines)[0][0];
  const isSign = (c) => c.face && c.face !== dialogue;
  if (!cues.some(isSign)) return text;

  // Karaoke: songs typed out syllable by syllable ("ki", "zu", "nem", "あん") in their own font. Shown as
  // signs they flicker under the dialogue as noise, so a font whose lines are mostly that short loses its
  // one-word pieces (its full translated lines stay). Pieces with no letter of the dialogue's script
  // (kana karaoke, "!!!!!!" under an English translation) go too.
  const lines = new Map();
  for (const key of seen) {
    const [face, line] = key.split('\n');
    if (!lines.has(face)) lines.set(face, []);
    lines.get(face).push(line);
  }
  const karaoke = new Set([...lines].filter(([face, list]) => {
    const short = list.filter((l) => [...l].length <= SHORT + 1).length;
    return face !== dialogue && short >= KARAOKE_MIN && short * 2 >= list.length;
  }).map(([face]) => face));
  const latin = (lines.get(dialogue) || []).filter((l) => /[a-z]/i.test(l)).length * 2 > (lines.get(dialogue) || []).length;
  const keep = (piece, face) => !(karaoke.has(face) && !/\s/.test(piece) && [...piece].length <= 6)
    && !(latin && !/[\p{Script=Latin}\d]/u.test(piece));

  // Signs on screen at the same moment → one cue.
  const groups = new Map();
  for (const c of cues) {
    if (!isSign(c)) continue;
    const key = `${c.start}-${c.end}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const out = [];
  const placed = new Set();
  for (const c of cues) {
    if (!isSign(c)) { out.push(c); continue; }
    const key = `${c.start}-${c.end}`;
    if (placed.has(key)) continue;
    placed.add(key);
    const group = groups.get(key);
    let pieces = joinDropCaps(group.filter((g) => keep(visible(g.body), g.face)).map((g) => visible(g.body)).filter(Boolean));
    if (pieces.filter((p) => [...p].length <= SHORT).length >= SHORT_RUN) pieces = pieces.filter((p) => [...p].length > SHORT);
    pieces = [...new Set(pieces)];
    if (!pieces.length) continue;
    out.push({ start: c.start, end: c.end, pieces });
  }
  // Karaoke: the whole sung line stays up while each syllable is drawn again on top of it as it's sung
  // ("ir", "sind", "Jä"). A piece already inside a longer sign on screen for its whole time goes.
  const signs = out.filter((c) => c.pieces);
  for (const c of signs) {
    c.pieces = c.pieces.filter((piece) => {
      const low = piece.toLowerCase();
      return !signs.some((o) => o.start <= c.start && o.end >= c.end
        && o.pieces.some((q) => q !== piece && q.length > piece.length && q.toLowerCase().includes(low)));
    });
  }
  for (let i = out.length - 1; i >= 0; i--) {
    if (!out[i].pieces) continue;
    if (out[i].pieces.length) out[i].sign = out[i].pieces.join(' · ');
    else out.splice(i, 1);
  }

  // The same sign re-sent frame after frame (moving camera) → one cue for the whole run.
  const lastOf = new Map();
  const merged = [];
  for (const c of out) {
    if (c.sign) {
      const prev = lastOf.get(c.sign);
      if (prev && c.start <= prev.end + FRAME_GAP) { prev.end = Math.max(prev.end, c.end); continue; }
      lastOf.set(c.sign, c);
    }
    merged.push(c);
  }

  return merged.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.sign ? `{\\an8}${mark ? SIGN_TAG : ''}${c.sign}` : c.body}`).join('\n\n') + '\n';
}
