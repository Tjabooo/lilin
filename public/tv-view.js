// View as TV (House → Machines): the real TV app (public/tv-rs) in a frame, for an owner without a TV at hand. This page
// is the furniture around it: it scales the 1920 × 1080 screen to fit, and passes on the keyboard and the remote's
// buttons. The frame is tv-view-screen.html; what it may ask the server for is in tv-view-guard.js.
import { translatePage } from './i18n.js';

const $ = (id) => document.getElementById(id);
const tv = $('tv'), set = $('set'), full = $('full');
translatePage();

const close = () => location.assign('/#house/machines');
$('close').addEventListener('click', close);
window.tvViewClose = close; // Back twice on the TV's first screen leaves the app

function fit() {
  const w = set.clientWidth, h = set.clientHeight, k = Math.min(w / 1920, h / 1080);
  if (!(k > 0)) return;
  tv.style.transform = `translate(${(w - 1920 * k) / 2}px, ${(h - 1080 * k) / 2}px) scale(${k})`;
  tv.style.visibility = 'visible';
}
new ResizeObserver(fit).observe(set);
fit();

const press = (type, code, key = '', repeat = false) => tv.contentWindow?.tvKey?.(type, code, key, repeat);
const focusTv = () => tv.contentWindow?.focus();
tv.addEventListener('load', focusTv);
tv.src = '/tv-view-screen.html';

// The keyboard works wherever the focus is, except on this page's own buttons.
for (const type of ['keydown', 'keyup']) {
  document.addEventListener(type, (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab' || e.target.closest?.('button')) return;
    if (press(type, e.keyCode, e.key, e.repeat)) e.preventDefault();
  });
}

// The remote: an arrow held down keeps going; OK held down is the TV's menu for what's marked, so it's let through as is.
for (const b of document.querySelectorAll('.key')) {
  const code = Number(b.dataset.key);
  let timer = 0, down = false;
  const up = () => {
    if (!down) return;
    down = false;
    clearTimeout(timer);
    b.classList.remove('is-down');
    press('keyup', code);
  };
  b.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    try { b.setPointerCapture(e.pointerId); } catch { /* it's gone already */ }
    down = true;
    b.classList.add('is-down');
    press('keydown', code);
    const again = () => { press('keydown', code, '', true); timer = setTimeout(again, 120); };
    if (code >= 37 && code <= 40) timer = setTimeout(again, 450);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  // A keyboard or a screen reader on the button itself.
  b.addEventListener('click', (e) => { if (e.detail === 0) { press('keydown', code); press('keyup', code); } });
}

if (set.requestFullscreen && document.fullscreenEnabled) {
  full.hidden = false;
  full.addEventListener('click', () => set.requestFullscreen().then(focusTv, () => {}));
}
