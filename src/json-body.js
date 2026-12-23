// Reading JSON someone else sent. No request Lilin takes is nested more than a few levels, so a body of hundreds of
// brackets is refused before JSON.parse sees it: malformed, deeply nested JSON corrupts memory in Node 26 before
// 26.15.1 (CVE-2026-143945; updating Node is the real fix), and there is no reason to parse one on any version.
export const MAX_DEPTH = 32;

// True when `text` opens more than `max` objects and arrays inside each other. Strings are skipped the way JSON reads
// them, so up to the first mistake in the text this counts exactly what the parser would.
export function tooDeep(text, max = MAX_DEPTH) {
  let depth = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 92) i++;                             // a backslash: the next character is part of the string
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 91 || c === 123) { if (++depth > max) return true; } // [ {
    else if (c === 93 || c === 125) depth--;                            // ] }
  }
  return false;
}

// JSON.parse for text from outside: throws SyntaxError for bad JSON and for JSON nested too deep.
export function parseOutsideJson(text) {
  const s = String(text);
  if (tooDeep(s)) throw new SyntaxError('JSON nested too deep');
  return JSON.parse(s);
}
