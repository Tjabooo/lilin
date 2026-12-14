// Lilin skin: CINEMA ("Bio"). The motion layer for skins/cinema.css. It never changes what anything does and adds no
// text: it only plays fades (Web Animations, opacity only) on the app's own elements and their pseudo-elements.
//  - opening a title "dims the house lights": the backdrop starts black and fades up (the black is .sheet-hero::before,
//    masked like the picture, so it blends into any theme); the page behind is already dimmed by cinema.css
//  - tab changes fade through black (cinema.css: the view transition, or .view's own fade where there is none)
// Reduced motion: nothing plays. One MutationObserver on #sheet's class, plus a short-lived one while a page draws.

const D = document, root = D.documentElement;
const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
const CAN = typeof Element.prototype.animate === 'function';
const quiet = () => !CAN || mqReduce.matches || D.hidden;
root.classList.add('cn');

/* ---------- house lights: the title page's backdrop fades up from black ---------- */
const sheet = D.getElementById('sheet');
let wasOpen = Boolean(sheet?.classList.contains('open'));
let waiting = null;

function lightsUp(hero) {
  if (!hero || hero.classList.contains('no-image') || hero.classList.contains('is-playing')) return;
  try {
    hero.animate([{ opacity: 1 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }],
      { duration: 2000, easing: 'cubic-bezier(.45, 0, .25, 1)', pseudoElement: '::before' });
  } catch { /* no pseudo-element animation here: the picture's own slow fade-in still plays */ }
}

function onOpen() {
  if (quiet()) return;
  const hero = sheet.querySelector('.sheet-hero');
  if (hero) { lightsUp(hero); return; }
  // the page draws a moment after the sheet opens: wait (briefly) for its backdrop
  waiting?.disconnect();
  const body = D.getElementById('sheet-body') || sheet;
  waiting = new MutationObserver(() => {
    const h = sheet.querySelector('.sheet-hero');
    if (!h) return;
    waiting.disconnect(); waiting = null;
    lightsUp(h);
  });
  waiting.observe(body, { childList: true, subtree: true });
  setTimeout(() => { waiting?.disconnect(); waiting = null; }, 1200);
}

if (sheet) {
  new MutationObserver(() => {
    const open = sheet.classList.contains('open');
    if (open && !wasOpen) onOpen();
    if (!open) { waiting?.disconnect(); waiting = null; }
    wasOpen = open;
  }).observe(sheet, { attributes: true, attributeFilter: ['class'] });
}
