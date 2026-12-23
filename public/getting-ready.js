// Getting it ready: Play on a title that isn't playable here yet. The player opens at once on a calm screen (the
// title's picture, the title's logo art filling up as the progress, one line of plain words, Cancel; a thin progress
// line instead when TMDB has no logo) while the server finds a copy and
// fetches the start of the video (cold-start.js and partial-stream.js there); the picture takes over by itself.
// readyWords() is pure (tests/getting-ready.test.mjs); createGettingReady() draws the screen inside the player.
// No looping animation: the line moves when the words do (a timer nudges it twice a second while it waits).
import { T } from './i18n.js';
import { waitWords } from './waits.js'; // Get it when it's out

// "30 s", "2 min": rounded so the number doesn't flicker between polls.
export function aboutTime(seconds) {
  if (seconds < 55) return T('{0} s', Math.max(5, Math.ceil(seconds / 5) * 5));
  return T('{0} min', Math.max(1, Math.round(seconds / 60)));
}

// phase: 'finding' (Lilin looks for a copy), 'connecting' (a copy is picked; its file list is on the way),
// 'starting' (the start of the video is downloading: startProgress 0-1, startEta in seconds or null),
// 'opening' (the stream is ready; the first frame is a moment away), 'whole' (SVT Play: the whole video has to
// arrive first; startProgress is how much has), 'failed' (message: what went wrong), 'unavailable' (it can't come now:
// reason 'not-out' with date, 'no-seeders', 'not-found' or 'stalled' (waits.js); waiting: the person waits for it).
// phaseElapsed: seconds in this phase; elapsed: seconds since Play. Returns { line, hint, progress } (progress 0-1).
export function readyWords({ phase, elapsed = 0, phaseElapsed = elapsed, startProgress = null, startEta = null, message = '', reason = null, date = null, waiting = false }) {
  const ease = (from, to, secs) => from + (to - from) * (1 - Math.exp(-Math.max(0, phaseElapsed) / secs));
  const slow = elapsed > 150;
  const hint = slow ? T('This one is taking longer than usual. Lilin keeps trying.') : T('Usually ready in under a minute.');
  if (phase === 'unavailable') {
    const words = waitWords(reason, date);
    return { line: words.head, hint: waiting ? T('Waiting for it. You’ll get a notification the moment it’s here, and it plays from there.') : words.sub, progress: 0 };
  }
  if (phase === 'failed') {
    return { line: message || T('Lilin couldn’t find a copy that plays well.'), hint: T('Try again in a little while, or pick something else.'), progress: 0 };
  }
  if (phase === 'finding') return { line: T('Finding the best copy…'), hint, progress: ease(0.04, 0.3, 12) };
  if (phase === 'connecting') return { line: T('Connecting to it…'), hint, progress: ease(0.3, 0.5, 15) };
  if (phase === 'whole') { // SVT Play: it plays once the whole video is here (progress 0-1)
    const p = Number.isFinite(startProgress) ? Math.max(0, Math.min(1, startProgress)) : 0;
    return { line: T('Fetching it from SVT Play…'), hint: T('It plays as soon as the whole video is here.'), progress: Math.max(0.1 + 0.85 * p, ease(0.04, 0.2, 20)) };
  }
  if (phase === 'starting') {
    const p = Number.isFinite(startProgress) ? Math.max(0, Math.min(1, startProgress)) : 0;
    const line = !Number.isFinite(startEta) || startEta === null ? T('Fetching the start of the video…')
      : startEta <= 5 ? T('Almost there…') : T('Starting in about {0}', aboutTime(startEta));
    return { line, hint: slow ? hint : '', progress: Math.max(0.5 + 0.45 * p, ease(0.5, 0.7, 40)) };
  }
  return { line: T('Starting…'), hint: '', progress: 0.97 };
}

// ui: { h, icon, mount (the player element), onBack(), onCancel(), onRetry(), onReport({ message, title, sub }) → Promise }
// Report (failed only): sends what failed to the owner's Bugs list (House → Ideas); once per run.
export function createGettingReady(ui) {
  const { h, icon } = ui;
  let root = null, parts = null, run = null, timer = 0, runs = 0;

  // The title's logo, drawn three times: a faint grey ghost, the real colours revealed left to right up to the
  // progress (--gr-p, a soft edge), and a bright band on that edge, so the lettering looks like it's being inked in.
  function logoArt(url, title, dark) {
    const layer = (cls, alt = '') => h('img', { class: cls, src: url, alt, decoding: 'async', draggable: 'false' });
    return h('span', { class: `gr-logo${dark ? ' is-dark' : ''}` },
      layer('gr-logo-ghost'), layer('gr-logo-fill', title), layer('gr-logo-edge'));
  }

  function build() {
    parts = {
      art: h('img', { class: 'gr-art', alt: '', decoding: 'async' }),
      title: h('h2', { class: 'gr-title', id: 'gr-title' }),
      sub: h('p', { class: 'gr-sub' }),
      bar: h('i'),
      line: h('p', { class: 'gr-line', role: 'status', 'aria-live': 'polite' }),
      hint: h('p', { class: 'gr-hint' }),
      cancel: h('button', { type: 'button', class: 'gr-cancel', onclick: () => ui.onCancel() }, T('Cancel')),
      retry: h('button', { type: 'button', class: 'play-btn gr-retry', hidden: true, onclick: () => ui.onRetry() }, T('Try again')),
      report: h('button', { type: 'button', class: 'gr-report', hidden: true, onclick: () => report() }, icon('flag'), h('span', {}, T('Report'))),
      // Get it when it's out (unavailable only): the gold button, then "Waiting for it" with a quiet way back.
      wait: h('button', { type: 'button', class: 'play-btn gr-wait', hidden: true, onclick: () => waitPress() }),
      unwait: h('button', { type: 'button', class: 'gr-report gr-unwait', hidden: true, onclick: () => ui.onUnwait?.() }, T('Cancel wait')),
      mark: h('div', { class: 'gr-mark', hidden: true }),
    };
    parts.track = h('div', { class: 'gr-track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-labelledby': 'gr-title' }, parts.bar);
    root = h('section', { class: 'getting-ready', id: 'getting-ready', 'aria-labelledby': 'gr-title', hidden: true },
      parts.art,
      h('button', { type: 'button', class: 'icon-btn gr-back', 'aria-label': T('Back'), onclick: () => ui.onBack() }, icon('back')),
      h('div', { class: 'gr-copy' },
        parts.kicker = h('p', { class: 'gr-kicker' }),
        parts.title, parts.sub, parts.track, parts.mark, parts.line, parts.hint,
        h('div', { class: 'gr-actions' }, parts.wait, parts.retry, parts.cancel), parts.report, parts.unwait));
    ui.mount.append(root);
  }

  async function report() {
    if (!run || run.reported || !ui.onReport) return;
    const id = run.id;
    run.reported = 'sending';
    paint();
    let ok = false;
    try { ok = (await ui.onReport({ message: run.words.message || '', title: run.title, sub: run.sub })) !== false; } catch { ok = false; }
    if (!run || run.id !== id) return;
    run.reported = ok ? 'sent' : null;
    paint();
  }

  async function waitPress() {
    if (!run || run.waitBusy || run.words.waiting) return;
    run.waitBusy = true; paint();
    try { await ui.onWait?.(); } finally { if (run) { run.waitBusy = false; paint(); } }
  }

  function paint() {
    if (!run) return;
    const now = Date.now();
    const words = readyWords({ ...run.words, elapsed: (now - run.since) / 1000, phaseElapsed: (now - run.phaseSince) / 1000 });
    run.progress = ['failed', 'unavailable'].includes(run.words.phase) ? 0 : Math.max(run.progress, words.progress);
    const pct = Math.round(run.progress * 100);
    parts.bar.style.width = `${pct}%`;
    root.style.setProperty('--gr-p', `${(run.progress * 100).toFixed(1)}%`);
    parts.track.setAttribute('aria-valuenow', String(pct));
    if (parts.line.textContent !== words.line) parts.line.textContent = words.line;
    if (parts.hint.textContent !== words.hint) parts.hint.textContent = words.hint;
    parts.hint.hidden = !words.hint;
    const failed = run.words.phase === 'failed';
    const out = run.words.phase === 'unavailable';
    parts.kicker.textContent = failed ? T('Didn’t start') : T('Getting it ready');
    root.classList.toggle('is-failed', failed);
    root.classList.toggle('is-unavailable', out);
    root.classList.toggle('is-waiting', out && Boolean(run.words.waiting));
    parts.retry.hidden = !failed || !run.canRetry;
    parts.cancel.textContent = failed || out ? T('Close') : T('Cancel');
    parts.report.hidden = !failed || !ui.onReport;
    // Unavailable: why, as a picture (waits.js mark), and the wait itself.
    const markKey = out ? `${run.words.reason}|${run.words.date}|${run.words.waiting}` : '';
    if (parts.mark.dataset.key !== markKey) {
      parts.mark.dataset.key = markKey;
      parts.mark.replaceChildren(...(out && ui.mark ? [ui.mark(run.words.reason, run.words.date, run.words.waiting ? 'waiting' : 'none')] : []));
    }
    parts.mark.hidden = !out || !ui.mark;
    parts.wait.hidden = !out || !run.words.canWait;
    if (out) {
      const label = run.words.waiting ? T('Waiting for it') : run.waitBusy ? T('One moment…') : T('Get it when it’s out');
      if (parts.wait.textContent !== label) parts.wait.replaceChildren(icon(run.words.waiting ? 'check' : 'bell'), h('span', {}, label));
      parts.wait.setAttribute('aria-disabled', String(Boolean(run.waitBusy || run.words.waiting)));
      parts.wait.classList.toggle('is-waiting', Boolean(run.words.waiting));
    }
    parts.unwait.hidden = !out || !run.words.waiting;
    parts.report.disabled = Boolean(run.reported);
    parts.report.classList.toggle('is-sent', run.reported === 'sent');
    const label = run.reported === 'sent' ? T('Reported') : run.reported === 'sending' ? T('Reporting…') : T('Report');
    if (parts.report.lastChild.textContent !== label) parts.report.lastChild.textContent = label;
  }

  return {
    // { title, sub, art }: shows the screen over the player, starting at "Finding the best copy…".
    show({ title, sub = '', art = null }) {
      if (!root) build();
      run = { id: ++runs, since: Date.now(), phaseSince: Date.now(), words: { phase: 'finding' }, progress: 0, canRetry: false, title: title || '', sub };
      parts.title.textContent = title || '';
      root.classList.remove('has-logo');
      root.style.setProperty('--gr-p', '0%');
      parts.sub.textContent = sub;
      parts.sub.hidden = !sub;
      if (art) parts.art.src = art; else parts.art.removeAttribute('src');
      parts.art.hidden = !art;
      root.classList.remove('is-leaving', 'is-failed', 'is-unavailable', 'is-waiting');
      root.hidden = false;
      clearInterval(timer);
      timer = setInterval(paint, 500);
      paint();
      parts.cancel.focus({ preventScroll: true });
    },
    // The logo art (TMDB, from the title page's extras): swaps in for the written title once it has loaded, and the
    // progress line goes, since the logo fills up instead. dark: mostly dark lettering, drawn light on the dark picture.
    logo(url, { dark = false } = {}) {
      if (!run || !url) return;
      const id = run.id, title = parts.title.textContent;
      const art = logoArt(url, title, dark);
      const fill = art.querySelector('.gr-logo-fill');
      const place = () => {
        if (!run || run.id !== id) return;
        parts.title.replaceChildren(art);
        root.classList.add('has-logo');
      };
      if (fill.complete && fill.naturalWidth) place();
      else fill.addEventListener('load', place, { once: true });
    },
    // { phase, startProgress, startEta, message, canRetry } (+ unavailable: reason, date, waiting, canWait)
    update(words) {
      if (!run) return;
      if (words.phase !== run.words.phase) run.phaseSince = Date.now();
      if (!['failed', 'unavailable'].includes(words.phase) && ['failed', 'unavailable'].includes(run.words.phase)) run.progress = 0;
      const same = words.phase === run.words.phase && ['reason', 'date', 'waiting', 'canWait', 'message'].every((k) => words[k] === run.words[k]);
      if (same && words.phase === 'unavailable') return; // polled again with nothing new: no repaint, the focus stays
      const arrived = words.phase === 'unavailable' && run.words.phase !== 'unavailable';
      run.words = words;
      run.canRetry = Boolean(words.canRetry);
      paint();
      // Unavailable just now: the keyboard (and a TV remote) lands on the wait, the one thing worth pressing.
      if (arrived) (parts.wait.hidden ? parts.cancel : parts.wait).focus({ preventScroll: true });
    },
    // The picture is moving: fade out (style.css), then gone.
    hide(now = false) {
      clearInterval(timer);
      if (!run) return;
      run = null;
      if (now || !root) { if (root) root.hidden = true; return; }
      parts.bar.style.width = '100%';
      root.style.setProperty('--gr-p', '100%');
      root.classList.add('is-leaving');
      setTimeout(() => { if (!run) root.hidden = true; }, 450);
    },
    active: () => Boolean(run),
    phase: () => run?.words.phase || null,
  };
}
