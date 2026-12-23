// The web app's scripts and stylesheets without what only people read: comments, indentation and loose spaces. They're
// about a third of what a phone downloads and reads through before Lilin starts. static-files.js sends this version; the
// files in public/ stay as written (no build step). Nothing is renamed or rewritten, and a script keeps every line break,
// so an error's line number still points at the right line in public/. Anything slimJs can't tell for sure (is this / a
// division or a regular expression?) makes it give up, and the file goes out as it is.

const WORD = /[\p{ID_Continue}$\u200c\u200d#@\\]/u;
// After these words a / starts a regular expression.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof', 'await', 'yield', 'default', 'extends']);
const HEADS = new Set(['if', 'while', 'for', 'with']); // if (…) /regex/
const TIGHT = new Set('{}()[],;:='); // a space beside one of these never means anything

export function slimJs(src) {
  const out = []; // pieces: joining at the end is what keeps a 1 MB file quick
  let end = '', i = 0, space = false; // end: the last character written
  let last = ''; // the last piece of code: a word, 'value' (string, template, regex) or one punctuation character
  let beforeWord = ''; // what came before that word (obj.return / x isn't a regex)
  const parens = []; // for each open (: does a regex follow its )?
  let afterParen = false;
  const braces = []; // true = a template's ${, false = a plain {
  const n = src.length;
  const put = (text) => {
    if (space) {
      if (end && end !== '\n' && !TIGHT.has(end) && !TIGHT.has(text[0])) out.push(' ');
      space = false;
    }
    out.push(text); end = text[text.length - 1];
  };
  const string = (q) => {
    let j = i + 1;
    while (src[j] !== q) { if (j >= n || src[j] === '\n') throw new Error('open string'); j += src[j] === '\\' ? 2 : 1; }
    put(src.slice(i, j + 1)); i = j + 1; last = 'value';
  };
  // From just after ` or after a ${…}'s }: copies text up to the closing ` or the next ${
  const template = (from) => {
    let j = from;
    for (;;) {
      if (j >= n) throw new Error('open template');
      if (src[j] === '\\') j += 2;
      else if (src[j] === '`') { put(src.slice(i, j + 1)); i = j + 1; last = 'value'; return; }
      else if (src[j] === '$' && src[j + 1] === '{') { put(src.slice(i, j + 2)); i = j + 2; braces.push(true); last = '{'; return; }
      else j++;
    }
  };
  const regexHere = () => {
    if (!last) return true;
    if (last === 'value' || last === ']') return false;
    if (last === ')') return afterParen;
    if (last === '}') throw new Error('division or regex');
    if (last === '+' || last === '-') { if (src.slice(Math.max(0, i - 400), i).trimEnd().slice(-2) === last + last) throw new Error('x++ / or ++/regex/'); return true; }
    if (WORD.test(last[0])) return BEFORE_REGEX.has(last) && beforeWord !== '.';
    return true;
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { out.push(end = '\n'); space = false; i++; continue; }
    if (c === '\u2028' || c === '\u2029') throw new Error('odd line break');
    if (/\s/.test(c)) { space = true; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; space = false; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      if (close < 0) throw new Error('open comment');
      const lines = src.slice(i, close).split('\n').length - 1;
      if (lines) { out.push('\n'.repeat(lines)); end = '\n'; space = false; } else space = true;
      i = close + 2; continue;
    }
    if (c === '"' || c === "'") { string(c); continue; }
    if (c === '`') { template(i + 1); continue; }
    if (c === '/' && regexHere()) {
      let j = i + 1, set = false;
      for (; ; j++) {
        if (j >= n || src[j] === '\n') throw new Error('open regex');
        if (src[j] === '\\') j++;
        else if (src[j] === '[') set = true;
        else if (src[j] === ']') set = false;
        else if (src[j] === '/' && !set) break;
      }
      j++;
      while (j < n && /[a-z]/.test(src[j])) j++;
      if (end === '/' || end === '<') space = true;
      put(src.slice(i, j)); i = j; last = 'value'; continue;
    }
    if (WORD.test(c)) {
      let j = i + 1;
      while (j < n && WORD.test(src[j])) j++;
      beforeWord = last; put(src.slice(i, j)); last = src.slice(i, j); i = j; continue;
    }
    if (c === '(') parens.push(HEADS.has(last) && beforeWord !== '.');
    if (c === ')') { if (!parens.length) throw new Error('stray )'); afterParen = parens.pop(); }
    if (c === '{') braces.push(false);
    if (c === '}') {
      if (!braces.length) throw new Error('stray }');
      if (braces.pop()) { template(i + 1); continue; }
    }
    put(c); last = c; i++;
  }
  if (parens.length || braces.length) throw new Error('unbalanced');
  return out.join('');
}

// Comments out, runs of white space down to one space, none around { } and ;
export function slimCss(src) {
  const out = [];
  let last = '', space = false; // last: the last character written
  const n = src.length;
  const put = (text) => {
    // `--x: ;` (an empty value) keeps its space: older browsers drop `--x:;`
    const tight = !last || '{};'.includes(last) || '{};'.includes(text[0]);
    if (space && (!tight || (last === ':' && text[0] !== '{'))) out.push(' ');
    space = false;
    out.push(text); last = text[text.length - 1];
  };
  for (let i = 0; i < n;) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new Error('open comment');
      const next = src[end + 2] || ' ', prev = src[i - 1] || ' ';
      if (!space && !/[\s{};]/.test(prev) && !/[\s{};]/.test(next)) out.push('/**/'); // it separates two tokens
      i = end + 2; continue;
    }
    if (/\s/.test(c)) { space = true; i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (src[j] !== c) { if (j >= n || src[j] === '\n') throw new Error('open string'); j += src[j] === '\\' ? 2 : 1; }
      put(src.slice(i, j + 1)); i = j + 1; continue;
    }
    if (/^url\(\s*[^"'\s]/i.test(src.slice(i, i + 12)) && !/[\w-]/.test(src[i - 1] || ' ')) {
      const end = src.indexOf(')', i);
      if (end < 0) throw new Error('open url');
      put(src.slice(i, end + 1)); i = end + 1; continue;
    }
    if (c === '\\') { put(src.slice(i, i + 2)); i += 2; continue; }
    put(c); i++;
  }
  return out.join('');
}

// A file's slim version as a Buffer, or null when it should go out as it is.
export function slim(raw, contentType) {
  const make = /^text\/css/.test(contentType) ? slimCss : /javascript/.test(contentType) ? slimJs : null;
  if (!make) return null;
  try {
    const out = Buffer.from(make(raw.toString('utf8')));
    return out.length < raw.length ? out : null;
  } catch { return null; }
}
