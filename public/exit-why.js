// Something off? (exitwhy). About one play in four ended within a few minutes and nobody knew why. When someone
// closes the player early, a small calm card on the page underneath asks once, one tap per answer: Stuttered · Subtitles
// wrong · Audio wrong · Wrong episode or film · Picture looks bad · Just looking. Ignoring it is fine: it goes by itself.
// What the player knew goes along without a word (device, where they were, stalls, the stream, subtitle and sound
// track, the network); owners read it in House → Feedback → Early exits (server: src/exit-why.js).
//
// Whether a close is worth asking about is decided here (offerRule): only a film or episode (not live TV, clips, notes
// or anything under 10 minutes, like extras and trailers), not in Watch Together or while casting, not for an episode
// the Next countdown started (closing that is being done for the night), not when it counts
// as finished or was closed near the end (a jump to the credits), not after a blink (under 2 s played, or under 8 s of
// loading) and not after more than 2½ minutes played or a player left open for 20 minutes. Closing to switch episodes
// isn't a close at all (the player stays open). Whether this person may be asked now (once a day, never twice per
// title, not for someone who keeps saying Just looking) is the server's call.
//
// An answer does something at once where it can (followUp): a lighter stream now or for good on this device after
// stutters, back to the same spot with the subtitle or sound menu open, a better version or Original quality for a
// soft picture. "Wrong episode or film" tells the owners straight away (the server sends them a notification).
import { T } from './i18n.js';

export const OFFER = {
  kinds: ['lib', 'dl', 'part'],
  maxPlayed: 150,             // seconds played in this sitting: more is watching, not an early exit
  minPlayed: 2,               // less, with nothing going wrong, is a mis-tap or a peek
  minWaitMs: 8000,            // closed while it was still loading: only after a real wait
  endShare: 0.8,              // closed past this share of the video: they jumped to the end on purpose
  minDuration: 10 * 60,       // shorter videos are extras, trailers and previews
  maxOpenMs: 20 * 60 * 1000,  // the player sat open (paused) this long: whatever made them leave, it wasn't the start
};

// Is this close worth a question? f: what the player knew as it closed (app.js exitFacts). → { offer, why }
export function offerRule(f, rules = OFFER) {
  const no = (why) => ({ offer: false, why });
  if (!f) return no('none');
  if (!rules.kinds.includes(f.kind)) return no('kind');
  if (f.live) return no('live');
  if (f.room) return no('room');
  if (f.cast) return no('cast');
  if (f.auto) return no('autoplay');
  if (f.finished) return no('finished');
  if (f.openMs > rules.maxOpenMs) return no('stale');
  const trouble = f.stalls > 0 || f.errors > 0;
  if (!f.loaded) return f.waitedMs >= rules.minWaitMs || trouble ? { offer: true, why: null } : no('blink');
  if (f.duration > 0 && f.duration < rules.minDuration) return no('short');
  if (f.played > rules.maxPlayed) return no('watched');
  if (f.played < rules.minPlayed && !trouble) return no('blink');
  if (f.duration > 0 && f.position / f.duration >= rules.endShare) return no('end');
  return { offer: true, why: null };
}

export const REASONS = () => [
  ['stutter', T('Stuttered or kept buffering')], ['subs', T('Subtitles wrong')], ['audio', T('Audio wrong')],
  ['wrong', T('Wrong episode or film')], ['picture', T('Picture looks bad')], ['just', T('Just looking')],
];
// The short names owners see (Early exits) and Activity's tags.
export const REASON_SHORT = () => ({ stutter: T('Buffering'), subs: T('Subtitles'), audio: T('Audio'), wrong: T('Wrong file'), picture: T('Picture'), just: T('Just looking') });

// The answer the sitting's own numbers point at, gently marked on its chip (never picked for them).
export const likelyReason = (f) => (f && (f.stalls >= 2 || f.stallMs >= 8000 || f.fatal || (!f.loaded && f.waitedMs >= 15000)) ? 'stutter' : null);

// What an answer offers right away: { line, actions: [{ id, label, primary }] } or null (Just looking: nothing).
// f.lighter: the next lighter stream ('1080' | '720' | '480') this browser can play, f.onLighter: a lighter stream was
// playing, f.better: { label } a sharper version in the library, f.upgradeLabel: "Get a sharper copy" is offered,
// f.otherVersion: another version exists, f.audioN: sound tracks in this copy, f.subName: the subtitles that were on.
export function followUp(reason, f = {}) {
  const resume = f.canResume !== false;
  const act = (id, label, primary = false) => ({ id, label, primary });
  if (reason === 'stutter') {
    if (f.kind === 'part') return { line: T('It was still downloading. Playback gets smoother once the download is done.'), actions: [] };
    if (f.lighter) {
      return { line: T('A lighter stream usually fixes that.'),
        actions: [resume && act('resume-lighter', T('Resume at {0}p', f.lighter), true), act('lighter-here', T('Always {0}p on this device', f.lighter))].filter(Boolean) };
    }
    return { line: T('Thanks. The owners can see where it stalled and why.'), actions: [] };
  }
  if (reason === 'subs') {
    return { line: f.subName ? T('{0} subtitles were on. Pick others, or fix their timing, from the same menu.', f.subName) : T('Subtitles were off. Pick some from the menu.'),
      actions: resume ? [act('subs-menu', T('Pick other subtitles'), true)] : [] };
  }
  if (reason === 'audio') {
    if (f.audioN > 1) return { line: T('This copy has {0} sound tracks.', f.audioN), actions: resume ? [act('audio-menu', T('Pick another sound track'), true)] : [] };
    if (f.otherVersion && resume) return { line: T('This copy has only one sound track. Another version may have the right one.'), actions: [act('other-version', T('Try the other version'), true)] };
    return { line: T('This copy has only one sound track. The owners can see which.'), actions: [] };
  }
  if (reason === 'wrong') return { line: T('Flagged for the owners. They’ll take a look at the file.'), actions: [] };
  if (reason === 'picture') {
    if (f.better && resume) return { line: T('There’s a sharper version here.'), actions: [act('better-version', T('Play the {0} version', f.better.label), true)] };
    if (f.onLighter) return { line: T('A lighter stream was playing to keep it smooth.'), actions: [resume && act('resume-original', T('Resume in Original quality'), true), act('original-here', T('Always Original on this device'))].filter(Boolean) };
    if (f.upgradeLabel) return { line: T('A sharper copy can be downloaded in the background.'), actions: [act('upgrade', f.upgradeLabel, true)] };
    return { line: T('Thanks. The owners can see which copy it was.'), actions: [] };
  }
  return null;
}

const fmtClock = (sec) => {
  const t = Math.max(0, Math.round(sec || 0)), hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60, ss = t % 60;
  return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(ss).padStart(2, '0')}`;
};
const ASK_MS = 30000;      // the question goes by itself after this (paused while a hand or focus is on it)
const AFTER_MS = 20000;    // the follow-up, likewise
const SETTLE_MS = 700;     // a moment after the close: reopening something at once (another episode) skips the question

// The card. act(id, facts) runs a follow-up (app.js knows the player); playerOpen() says the player is up again.
export function createExitWhy({ h, api, jsonPost, icon, toast, act, playerOpen }) {
  let card = null, timer = null, settle = null, keyboard = false;
  document.addEventListener('keydown', () => { keyboard = true; }, true);
  document.addEventListener('pointerdown', () => { keyboard = false; }, true);

  function hide(quiet = true) {
    clearTimeout(timer); clearTimeout(settle); settle = null;
    if (!card) return;
    const old = card; card = null;
    if (old.el.contains(document.activeElement) && !quiet) old.returnTo?.focus?.({ preventScroll: true });
    old.el.classList.add('is-leaving');
    setTimeout(() => old.el.remove(), 220);
  }
  // runs out by itself; a hand or focus on the card holds it
  function runOut(ms) {
    clearTimeout(timer);
    if (!card) return;
    const c = card;
    c.el.style.setProperty('--xw-ms', `${ms}ms`);
    c.el.classList.remove('is-running');
    void c.el.offsetWidth;
    c.el.classList.add('is-running');
    timer = setTimeout(() => { if (card === c) hide(); }, ms);
    c.ms = ms;
  }
  const hold = () => { if (!card) return; clearTimeout(timer); card.el.classList.remove('is-running'); };
  const resume = () => { if (card && !card.el.matches(':hover') && !card.el.contains(document.activeElement)) runOut(card.ms); };

  async function send(c, reason) {
    try {
      await api('/api/exitwhy/answer', jsonPost({ id: c.id, reason, diag: c.f.diag, kind: c.f.kind, mediaId: c.f.id }));
    } catch (err) { if (reason) toast(err.message || T('Couldn’t send that.')); }
  }

  function answered(c, reason) {
    send(c, reason);
    const next = followUp(reason, c.f);
    if (!next) { // Just looking
      hide(false);
      toast(T('Got it. Enjoy browsing.'));
      return;
    }
    const line = h('p', { class: 'xw-line', id: 'xw-desc' }, next.line);
    const buttons = next.actions.map((a) => h('button', { type: 'button', class: `chip xw-act${a.primary ? ' primary' : ''}`,
      onclick: () => { hide(true); act(a.id, c.f); } }, a.label));
    c.body.replaceChildren(line, buttons.length ? h('div', { class: 'xw-acts' }, buttons) : '');
    c.kicker.textContent = reason === 'wrong' ? T('Flagged') : T('Thanks');
    c.el.classList.add('is-answered');
    c.foot.textContent = T('The owners can see what was playing and how it went.');
    if (c.el.contains(document.activeElement) || keyboard) (buttons[0] || c.close).focus({ preventScroll: true });
    runOut(AFTER_MS);
  }

  function show(f, id) {
    hide();
    const returnTo = document.activeElement;
    const likely = likelyReason(f);
    const kicker = h('span', { class: 'xw-kicker', id: 'xw-title' }, T('Something off?'));
    const close = h('button', { type: 'button', class: 'xw-close', 'aria-label': T('Dismiss'), title: T('Dismiss') }, icon('close'));
    const where = f.loaded ? T('You left {0} at {1}.', f.title, fmtClock(f.position)) : T('You left {0} before it started.', f.title);
    const stalls = f.stalls > 0 ? (f.stalls === 1 ? T('It stalled once.') : T('It stalled {0} times.', f.stalls)) : '';
    const chips = REASONS().map(([key, label]) => h('button', { type: 'button', class: `chip xw-chip xw-${key}${key === likely ? ' is-likely' : ''}`,
      'data-reason': key, onclick: () => answered(c, key) }, label));
    const body = h('div', { class: 'xw-body' },
      h('p', { class: 'xw-line', id: 'xw-desc' }, where, stalls && h('span', { class: 'xw-stalls' }, ` ${stalls}`)),
      h('div', { class: 'xw-chips', role: 'group', 'aria-label': T('What happened?') }, chips));
    const foot = h('p', { class: 'xw-foot' }, T('One tap, or let it go. It won’t ask about this title again.'));
    const el = h('section', { class: 'xw', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'xw-title', 'aria-describedby': 'xw-desc' },
      h('div', { class: 'xw-head' }, kicker, close), body, foot, h('span', { class: 'xw-meter', 'aria-hidden': 'true' }, h('i')));
    const c = { el, id, f, body, kicker, foot, close, returnTo, ms: ASK_MS };
    close.addEventListener('click', () => { hide(false); send(c, null); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(false); send(c, null); return; }
      // arrows move between the chips (a group of buttons, Tab still walks them too)
      const list = [...el.querySelectorAll('.xw-chip, .xw-act')];
      const i = list.indexOf(document.activeElement);
      if (i < 0) return;
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (step) { e.preventDefault(); list[(i + step + list.length) % list.length].focus(); }
    });
    el.addEventListener('pointerenter', hold);
    el.addEventListener('pointerleave', resume);
    el.addEventListener('focusin', hold);
    el.addEventListener('focusout', () => setTimeout(resume, 0));
    card = c;
    document.body.append(el);
    requestAnimationFrame(() => el.classList.add('is-in'));
    if (keyboard) chips[0].focus({ preventScroll: true });
    runOut(ASK_MS);
  }

  // The player just closed: f from app.js exitFacts (taken before the video was unloaded).
  function closed(f) {
    hide();
    if (!offerRule(f).offer) return;
    settle = setTimeout(async () => {
      settle = null;
      if (playerOpen()) return; // straight into something else: not a leaving
      let r;
      try { r = await api('/api/exitwhy/ask', jsonPost({ kind: f.kind, id: f.id, about: f.about })); } catch { return; }
      if (!r?.ask || playerOpen()) return;
      show(f, r.id);
    }, SETTLE_MS);
  }

  return { closed, hide, isOpen: () => Boolean(card) };
}
