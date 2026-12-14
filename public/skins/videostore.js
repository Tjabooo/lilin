// Lilin skin: videostore ("Video store"). The decoration layer for skins/videostore.css; it never changes what anything
// does. It only adds small aria-hidden pieces next to the app's own elements (prefixed vs-):
//  - the VCR on-screen mode in the player's top bar (PLAY / PAUSE, following .player.is-paused)
//  - a "Technical info" tab on a title page's facts (the back of the case; a data attribute the CSS draws)
//  - a barcode on the You membership card
//  - the shop's sign-off line under Discover's last shelf (its own words)
// One MutationObserver on <body>, batched to one pass per frame, ignoring everything inside the player.
import { T } from '../i18n.js';

const D = document, root = D.documentElement;
const $ = (s, r = D) => r.querySelector(s);
const $$ = (s, r = D) => [...r.querySelectorAll(s)];

// the skin's own words: Swedish here (the app's catalogue doesn't have them), everything else through the app's T()
const SV = {
  'Technical info': 'Teknisk info',
  'No late fees, nothing to rewind. Enjoy the show.': 'Inga förseningsavgifter, inget att spola tillbaka. Njut av filmen.',
};
const W = (s) => { const t = T(s); return t === s && /^sv\b/.test(root.lang || '') && SV[s] ? SV[s] : t; };
const deco = (tag, cls, text) => {
  const e = D.createElement(tag); e.className = cls; e.setAttribute('aria-hidden', 'true');
  if (text != null) e.textContent = text;
  return e;
};

// ---- player: the OSD mode, next to the title (fades with the top bar, like the rest of the chrome) ----
function osd() {
  const bar = $('#player .player-bar');
  if (!bar || $('.vs-osd', bar)) return;
  const o = deco('span', 'vs-osd');
  const play = deco('span', 'vs-osd-play'); play.append(deco('b', '', T('Play')), deco('i', 'vs-tri'));
  const pause = deco('span', 'vs-osd-pause'); pause.append(deco('b', '', T('Pause')), deco('i', 'vs-bars'));
  o.append(play, pause);
  bar.append(o);
}

// ---- title pages: the spec panel's tab ----
function specs() {
  for (const f of $$('#sheet .facts')) {
    if (!f.dataset.vsLabel) f.dataset.vsLabel = W('Technical info'); // drawn by the CSS (::after), so the list keeps its own items
  }
}

// ---- You: the membership card's barcode ----
function card() {
  for (const hero of $$('.you-hero')) if (!hero.querySelector(':scope > .vs-barcode')) hero.append(deco('span', 'vs-barcode'));
}

// ---- Discover: the sign-off under the last shelf ----
function signoff() {
  const view = $('#view-discover');
  if (!view || $('.vs-signoff', view)) return;
  view.append(deco('p', 'vs-signoff', W('No late fees, nothing to rewind. Enjoy the show.')));
}

let queued = false;
function pass() {
  queued = false;
  osd(); specs(); card(); signoff();
}
const queue = () => { if (!queued) { queued = true; requestAnimationFrame(pass); } };
const player = $('#player');
new MutationObserver((list) => {
  for (const m of list) if (!player || !player.contains(m.target)) { queue(); return; }
}).observe(D.body, { childList: true, subtree: true });
pass();
