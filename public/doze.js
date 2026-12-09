// "Still watching?" and "You dozed off" (the server's part: src/doze.js).
//
// Still watching?  After N episodes in a row that the Next episode countdown started with nobody pressing, tapping
// or moving anything (N: Settings → Watching, per account; Never = no question), the next countdown waits behind a
// calm card over the whole player: Keep watching / Stop for now. Nobody answers for a minute: the player pauses,
// leaves fullscreen and dims, and the card offers going back to where they last pressed something. Never in Watch
// Together (Up next doesn't count down there at all).
//
// You dozed off  The server keeps where the last real input was and which episodes autoplay chained after it.
// Coming back to the show, its Continue watching card, its page and the player's first half minute offer: "You may
// have fallen asleep in S01 E05 around 23:40. Go back to there?" Go back un-watches the chained episodes and plays
// from just before that input; I watched them counts them as finished.
//
// What the player tells the server with each progress save (facts): touch { pos, ago } while a person started or
// touched this episode (the video position at their last input, and how long ago that was), rest 'asked' | 'timer'
// once nobody answered the card or the sleep timer paused it. A page that said goodbye (pagehide) but lives on
// with nobody touching it is a ghost: nothing it plays is saved.
import { T } from './i18n.js';

export const ASK_SECONDS = 60;     // unanswered this long: pause
export const PROMPT_SECONDS = 30;  // the player's own offer stays this long
export const ASK_AFTER = [2, 3, 4, 0];
// How many autoplayed episodes in a row before the question (Infinity: never ask).
export function askLimit(prefs) {
  const n = Number(prefs?.stillWatching ?? 3);
  return n === 0 ? Infinity : ASK_AFTER.includes(n) ? n : 3;
}
// Did the countdown start this episode with nobody touching anything since? chain: countdown starts in a row since
// the last input; left: this episode's own countdown has fired already (the chain then counts the next one too).
export const autoFlag = (chain, left = false) => (left ? chain - 1 : chain) > 0;
const ord = (a, b) => (a.season - b.season) || (a.episode - b.episode);
// Is this episode part of what the offer is about (from the episode they dozed off in to the last chained one)?
export function inOffer(offer, f) {
  if (!offer || f?.season == null || f.episode == null) return false;
  const last = offer.episodes?.[offer.episodes.length - 1];
  return ord(f, offer) >= 0 && (!last || ord(f, { season: last[0], episode: last[1] }) <= 0);
}
// "You may have fallen asleep in S01 E05 around 23:40." (the moment unknown: "around S01 E05").
export function offerLine(offer, { episodeLabel, fmtTime }) {
  const ep = episodeLabel({ season: offer.season, episode: offer.episode });
  return offer.time != null && offer.time >= 1 ? T('You may have fallen asleep in {0} around {1}.', ep, fmtTime(offer.time))
    : T('You may have fallen asleep around {0}.', ep);
}
export const askChoiceLabel = (n) => (Number(n) === 0 ? T('Never') : T('After {0} episodes', n));

const EYE = '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 14.6A7.5 7.5 0 0 1 9.4 4.5a7.5 7.5 0 1 0 10.1 10.1z"/></svg>';

// deps: h, api, jsonPost, toast, video, playerEl, prefs(), saveMe(patch), fmtTime(s), episodeLabel({ season, episode }),
// current() (the player's session), inParty(), keyOf(f) ("tv:ID" or null), fileFor(key, season, episode) (a library
// file or null), play(file) (opens it in the player), save() (a progress save now), changed() (Up next looks again),
// applied(data, refs) (the server's new progress / finished / seen; refs: local resume points to forget),
// leaveFullscreen(), autoplayOn() / setAutoplay(on) (the per-device Autoplay next episode switch).
export function createDoze(d) {
  const { h, api, jsonPost, toast, video, playerEl } = d;
  let touchWall = 0;      // when someone last pressed, tapped or moved something (this device's clock)
  let touchPos = null;    // the video position then, once read (in the episode that's playing)
  let sample = false;     // an input whose position hasn't been read yet
  let resting = null;     // 'asked' | 'timer': nobody is there, until the next input
  let leftAt = 0;         // the page said goodbye at (pagehide)
  let left = null;        // the session Go back is leaving: nothing more of it is saved
  let lastXY = null;
  let openedId = null;    // the episode the player last opened
  let landing = false;    // Go back is opening the episode it goes back to
  let ask = null;         // the Still watching? card: { session, key, phase: 'asking' | 'paused' | 'stopped', timer, el }
  let prompt = null;      // the player's own offer: { key, el, timer }
  let offers = {};        // the server's: "tv:ID" → { season, episode, time, episodes, by, at }
  const prompted = new Set();
  const svg = (markup, cls) => { const s = h('span', { class: cls, 'aria-hidden': 'true' }); s.innerHTML = markup; return s; };
  const keyOf = (f) => { const k = f && f.season != null && f.episode != null ? d.keyOf(f) : null; return /^tv:\d+$/.test(k || '') ? k : null; };
  const epLabel = (o) => d.episodeLabel({ season: o.season, episode: o.episode });
  const line = (offer) => offerLine(offer, d);

  // ---- inputs ----
  // Any key, click or tap (app.js listens on the document), or the mouse really moving over the player.
  function touched() {
    touchWall = Date.now();
    sample = true;
    resting = null;
    if (leftAt) { leftAt = 0; const s = d.current(); if (s) s.exitReported = false; } // back on a page that had said goodbye
  }
  // True when the mouse moved for real: browsers also send a move when the page shifts under a still mouse.
  function moved(e) {
    if (e.pointerType !== 'mouse') return false;
    const xy = `${e.screenX},${e.screenY}`;
    const was = lastXY;
    lastXY = xy;
    if (was == null || was === xy) return false;
    touched();
    return true;
  }
  // The position of the last input, read once the video is somewhere definite (after the seek that input made).
  function read() {
    if (!sample) return;
    const s = d.current();
    if (!s?.ready || s === left || video.seeking || !Number.isFinite(video.currentTime)) return;
    sample = false;
    touchPos = video.currentTime;
  }
  for (const event of ['timeupdate', 'pause', 'seeked']) video.addEventListener(event, read);

  // A new video in the player. auto: the countdown started it and nobody has touched anything since; room: it
  // opens in a Watch Together room (nothing is offered there).
  function opened(session, auto, room = false) {
    closeAsk();
    closePrompt();
    // The same episode again (another version of it, or the finished file taking over from Play now): where the
    // last input was hasn't changed.
    const id = [d.keyOf(session) || session.id || session.key, session.season, session.episode].join('|');
    const again = id === openedId && !landing && Date.now() - touchWall > 3000; // (picked by hand just now: read where they are)
    openedId = id;
    landing = false;
    if (again) return;
    touchPos = null;
    sample = !auto;
    if (!auto) {
      if (!touchWall) touchWall = Date.now();
      if (!room) offerAtStart(session);
    }
  }
  // The player closed (or is moving on): nothing of ours stays over it.
  function closed() { closeAsk(); closePrompt(); }

  // What a progress save says about who is there. auto: autoFlag() for this episode.
  function facts(auto) {
    read();
    if (auto || resting) return resting ? { rest: resting } : {};
    if (!touchWall) return {};
    return { touch: { pos: touchPos == null ? null : Math.round(touchPos * 10) / 10, ago: Math.max(0, Math.round((Date.now() - touchWall) / 100) / 10) } };
  }
  const isResting = () => Boolean(resting);
  // The sleep timer paused it: no countdown, and what's saved from here says so, until someone is back.
  function rest() { resting = 'timer'; }
  // pagehide: the page says goodbye. If it lives on (the browser kept it) with nobody touching it, it's a ghost.
  function leftPage() { leftAt = Date.now(); }
  // Nothing is saved for a ghost, nor for the video Go back has just left (its last save would bring its place back).
  const ghost = () => (leftAt > 0 && touchWall < leftAt) || (left != null && d.current() === left);

  // ---- Still watching? ----
  const limit = () => askLimit(d.prefs());
  // Should the countdown wait? Opens the card when the chain has reached the limit. Called while Up next is due.
  function holds(session, chain) {
    if (ask) return true;
    if (resting) return true;
    if (chain < limit() || d.inParty()) return false;
    openAsk(session, chain);
    return true;
  }
  function openAsk(session, chain) {
    const card = h('div', { class: 'doze-card', tabindex: '-1' });
    const el = h('div', { class: 'doze-ask', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'doze-title', 'aria-describedby': 'doze-text' }, card);
    ask = { session, key: keyOf(session), phase: 'asking', chain, el, card, timer: setTimeout(unanswered, ASK_SECONDS * 1000), focusWas: document.activeElement };
    playerEl.append(el);
    playerEl.classList.add('has-doze');
    document.addEventListener('keydown', askKey, true);
    document.addEventListener('keyup', askKeyUp, true);
    renderAsk();
    // the line that empties while the minute runs (one transition, nothing ticking)
    requestAnimationFrame(() => requestAnimationFrame(() => { if (ask?.el === el) el.classList.add('is-running'); }));
  }
  function closeAsk() {
    if (!ask) return;
    clearTimeout(ask.timer);
    clearTimeout(ask.retry);
    document.removeEventListener('keydown', askKey, true);
    document.removeEventListener('keyup', askKeyUp, true);
    const { el, focusWas } = ask;
    ask = null;
    el.remove();
    playerEl.classList.remove('has-doze', 'is-dozing');
    if (focusWas?.isConnected && !playerEl.hidden) focusWas.focus?.({ preventScroll: true });
  }
  // The card is the only thing that takes keys while it's up: Tab stays inside, Escape is the quiet answer.
  function askKey(e) {
    if (!ask) return;
    e.stopPropagation();
    const buttons = [...ask.card.querySelectorAll('button')];
    if (e.key === 'Tab') {
      e.preventDefault();
      const i = buttons.indexOf(document.activeElement);
      buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (ask.phase === 'asking') stopForNow(); else closeAsk();
    } else if (!ask.card.contains(e.target) && (e.key === ' ' || e.key === 'Enter')) e.preventDefault(); // nothing under the card gets pressed
  }
  function askKeyUp(e) { if (ask) e.stopPropagation(); }

  function renderAsk() {
    if (!ask) return;
    const { phase, card } = ask;
    const offer = ask.key ? offers[ask.key] : null;
    const btn = (cls, text, run) => h('button', { type: 'button', class: cls, onclick: (e) => { e.stopPropagation(); run(e.currentTarget); } }, text);
    const back = offer && btn('up-next-play', T('Go back'), goBackFromCard);
    let kicker, title, text, actions, foot = null;
    if (phase === 'asking') {
      kicker = T('Autoplay'); title = T('Still watching?');
      text = ask.chain === 1 ? T('An episode has played on its own.') : T('{0} episodes have played on their own.', ask.chain);
      actions = [btn('up-next-play', T('Keep watching'), keepWatching), btn('up-next-dismiss', T('Stop for now'), stopForNow)];
      foot = h('div', { class: 'doze-foot' }, h('span', { class: 'doze-meter', 'aria-hidden': 'true' }, h('i', {})), h('p', {}, T('Pauses on its own in a minute')));
    } else if (phase === 'paused') {
      kicker = T('Paused'); title = T('Still watching?');
      text = T('Nobody answered, so Lilin paused here.');
      actions = [back, btn(back ? 'up-next-dismiss' : 'up-next-play', T('Keep watching'), keepWatching)];
    } else {
      kicker = T('Paused'); title = T('Stopped for now');
      text = T('Your place is saved.');
      actions = back ? [back, btn('up-next-dismiss', T('I watched them'), watchedThem)] : [btn('up-next-play', T('OK'), () => closeAsk())];
    }
    card.replaceChildren(
      h('p', { class: 'up-next-label doze-kicker' }, svg(MOON, 'doze-moon'), kicker),
      h('h2', { id: 'doze-title' }, title),
      h('p', { class: 'doze-text', id: 'doze-text' }, text),
      phase !== 'asking' && offer && h('p', { class: 'doze-line' }, line(offer)),
      h('div', { class: 'up-next-actions doze-actions' }, actions.filter(Boolean)),
      foot);
    ask.el.classList.toggle('is-paused', phase !== 'asking');
    playerEl.classList.toggle('is-dozing', phase !== 'asking');
    // Someone who is there answers with one key (Keep watching has the focus). Once it has paused, the first key of
    // whoever comes back does nothing by itself: the focus is on the card, Tab reaches its buttons.
    (phase === 'asking' ? card.querySelector('button') : card).focus({ preventScroll: true });
  }
  // A minute with no answer: pause, leave fullscreen, dim. What's saved from here on says nobody answered.
  function unanswered() {
    if (!ask || ask.phase !== 'asking') return;
    ask.phase = 'paused';
    resting = 'asked';
    if (video.paused || video.ended) d.save(); else video.pause(); // the pause saves by itself
    d.leaveFullscreen();
    renderAsk();
    askForOffer();
  }
  // The server's offer for this show, once the pause has been saved (asked twice: the save may still be on its way).
  function askForOffer(tries = 0) {
    if (!ask?.key) return;
    const mine = ask;
    mine.retry = setTimeout(async () => {
      try { load(await api('/api/me/doze')); } catch { /* offline: the card stays as it is */ }
      if (ask !== mine) return;
      if (!offers[mine.key] && tries < 2) askForOffer(tries + 1);
      else renderAsk();
    }, tries ? 5000 : 1500);
  }
  function keepWatching() {
    if (!ask) return;
    const { key, phase } = ask;
    closeAsk();
    resting = null;
    if (key) answer(key, 'keep', { quiet: true }); // someone is here and says they watched: the chain counts
    if (phase !== 'asking' && !video.ended) video.play().catch(() => {});
    d.changed();
  }
  function stopForNow() {
    if (!ask) return;
    clearTimeout(ask.timer);
    ask.phase = 'stopped';
    if (video.paused || video.ended) d.save(); else video.pause(); // the pause saves by itself
    if (!ask.key) { closeAsk(); return; } // a show the server can't tell apart: nothing to offer
    renderAsk();
    askForOffer();
  }
  function watchedThem() {
    if (!ask) return;
    const { key } = ask;
    closeAsk();
    if (key) answer(key, 'keep', { quiet: true });
  }
  async function goBackFromCard(button) {
    if (!ask?.key) return;
    button.disabled = true;
    const ok = await goBack(ask.key);
    if (!ok && ask) { button.disabled = false; return; }
    closeAsk();
  }

  // ---- the offers ----
  // From GET /api/me/progress (its doze field) or /api/me/doze: { offers, undone }.
  function load(data) {
    offers = data?.offers && typeof data.offers === 'object' ? data.offers : {};
    return data?.undone || [];
  }
  const offerFor = (f) => { const k = keyOf(f); return k ? offers[k] || null : null; };

  // Tells the server. Returns its answer ({ answered, resume, progress, … }) or null when it couldn't be saved.
  async function answer(key, what, { quiet = false } = {}) {
    try {
      const r = await api('/api/me/doze', jsonPost({ key, answer: what }));
      const undone = load(r.doze);
      d.applied(r, undone);
      return r;
    } catch (err) {
      if (!quiet) toast(err.message || T('Couldn’t save that. Try again.'));
      return null;
    }
  }
  // Go back: un-watch the chained episodes, then play from just before the last input.
  async function goBack(key) {
    const s = d.current();
    const mine = s && keyOf(s) === key ? s : null; // the player is on this show: what it plays now is being left
    if (mine) left = mine;
    const r = await answer(key, 'back');
    const file = r?.resume && d.fileFor(key, r.resume.season, r.resume.episode);
    if (!file && left === mine) left = null; // staying on this video after all
    if (!r) return false;
    closePrompt();
    if (!r.resume) return true; // answered on another device meanwhile: the page shows how things stand now
    if (file) { landing = true; d.play(file); } // they are there now: the next video reads its own spot
    else toast(T('Went back to {0}. Press Play to carry on from there.', epLabel(r.resume)));
    return true;
  }
  async function watched(key) {
    const r = await answer(key, 'keep');
    if (r) closePrompt();
    return Boolean(r);
  }
  // The two buttons, for the card note, the show page and the player's offer.
  function buttons(key, cls) {
    const run = (fn) => async (e) => {
      e.stopPropagation();
      const row = e.currentTarget.parentElement;
      for (const b of row.querySelectorAll('button')) b.disabled = true;
      if (!(await fn(key))) for (const b of row.querySelectorAll('button')) b.disabled = false;
    };
    return h('div', { class: `doze-buttons ${cls}`.trim() },
      h('button', { type: 'button', class: cls.includes('up-next-actions') ? 'up-next-play' : 'chip doze-go', onclick: run(goBack) }, T('Go back')),
      h('button', { type: 'button', class: cls.includes('up-next-actions') ? 'up-next-dismiss' : 'chip', onclick: run(watched) }, T('I watched them')));
  }
  const question = (offer) => `${line(offer)} ${T('Go back to there?')}`;

  // Under a Continue watching card of that show.
  function note(li, f) {
    const key = keyOf(f), offer = key && offers[key];
    if (!offer) return li;
    li.classList.add('has-doze-note');
    li.append(h('div', { class: 'doze-note', role: 'group', 'aria-label': T('You may have fallen asleep') },
      h('p', {}, svg(MOON, 'doze-moon'), question(offer)), buttons(key, '')));
    return li;
  }
  // On the show's page, under its Play button. t: the page's title ({ type, id }).
  function banner(t) {
    const key = t?.type === 'tv' && t.id != null ? `tv:${t.id}` : null;
    const offer = key && offers[key];
    if (!offer) return null;
    return h('div', { class: 'doze-banner', role: 'group', 'aria-label': T('You may have fallen asleep') },
      svg(MOON, 'doze-moon'), h('p', {}, question(offer)), buttons(key, ''));
  }
  // In the player, when a person starts an episode the offer is about: a small card for half a minute.
  function offerAtStart(session) {
    const key = keyOf(session), offer = key && offers[key];
    if (!offer || d.inParty() || !inOffer(offer, session)) return;
    const id = `${key}|${offer.at}`;
    if (prompted.has(id)) return;
    prompted.add(id);
    const el = h('aside', { class: 'doze-prompt', 'aria-label': T('You may have fallen asleep') },
      h('button', { type: 'button', class: 'doze-prompt-close', 'aria-label': T('Close'), onclick: (e) => { e.stopPropagation(); closePrompt(); } }, '×'),
      h('p', { class: 'up-next-label doze-kicker' }, svg(MOON, 'doze-moon'), T('Dozed off?')),
      h('p', { class: 'doze-text' }, question(offer)),
      buttons(key, 'up-next-actions doze-actions'));
    el.addEventListener('click', (e) => e.stopPropagation());
    playerEl.append(el);
    prompt = { key, el, timer: setTimeout(closePrompt, PROMPT_SECONDS * 1000) };
  }
  function closePrompt() {
    if (!prompt) return;
    clearTimeout(prompt.timer);
    prompt.el.remove();
    prompt = null;
  }

  // ---- settings ----
  // Settings → Watching: the per-device Autoplay switch and, beside it, when to ask (per account).
  function settings(settingsRow, toggle, select, rerender) {
    const on = d.autoplayOn();
    const after = Number(d.prefs().stillWatching ?? 3);
    return [
      settingsRow(T('Autoplay next episode'), on ? T('The next episode starts by itself after a short countdown. Only on this device.') : T('The next episode waits for you to press play. Only on this device.'),
        toggle(on, (v) => { d.setAutoplay(v); rerender(); }, T('Autoplay next episode'))),
      settingsRow(T('Ask if I’m still watching'), after === 0 ? T('Episodes keep playing on their own until the show runs out.')
        : T('In case you fall asleep: after this many episodes in a row with nobody pressing anything, Lilin asks before the next one and pauses if nobody answers.'),
      select(ASK_AFTER.map((n) => [n, askChoiceLabel(n)]), ASK_AFTER.includes(after) ? after : 3, (v) => d.saveMe({ stillWatching: Number(v) }).then(rerender, rerender), T('Ask if I’m still watching'))),
    ];
  }
  // The player's cog, under Autoplay next episode: a row that steps through the choices.
  function cogRow(rerender) {
    const after = Number(d.prefs().stillWatching ?? 3);
    const now = ASK_AFTER.includes(after) ? after : 3;
    const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    art.setAttribute('viewBox', '0 0 24 24'); art.setAttribute('aria-hidden', 'true');
    art.innerHTML = EYE;
    return h('button', { type: 'button', role: 'menuitem', class: 'cc-item settings-item doze-cog', 'aria-label': `${T('Ask if I’m still watching')}: ${askChoiceLabel(now)}`,
      onclick: async (e) => {
        e.stopPropagation();
        await d.saveMe({ stillWatching: ASK_AFTER[(ASK_AFTER.indexOf(now) + 1) % ASK_AFTER.length] });
        rerender();
        d.changed();
      } },
    art, h('span', { class: 'settings-label' }, T('Still watching?')), h('span', { class: 'settings-value' }, askChoiceLabel(now)));
  }

  return { touched, moved, opened, closed, facts, rest, isResting, leftPage, ghost, holds, limit, load, offerFor, note, banner, settings, cogRow,
    get asking() { return Boolean(ask); } };
}
