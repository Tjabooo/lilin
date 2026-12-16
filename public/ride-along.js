// Side columns taller than the screen ride along with the page instead of scrolling on their own (ebi 2026-12-16:
// two scrolls on the You page fought each other). One scroll, the page's: scrolling down, the column moves up with
// the page until its bottom is in view, then stays; scrolling back up, it moves down until its top sits under the
// header again. A column that fits is plain sticky. Wide screens only; phones stack the column and scroll normally.
const GAP = 24; // px kept free under the column's bottom

function rideAlong(el) {
  const wide = matchMedia(el.dataset.rideAlong || '(min-width: 900px)');
  let base = 0, top = null, lastY = scrollY;
  const measure = () => { el.style.top = ''; base = parseFloat(getComputedStyle(el).top) || 0; if (top != null) el.style.top = `${top}px`; };
  const update = () => {
    const dy = scrollY - lastY;
    lastY = scrollY;
    if (!wide.matches || !el.offsetParent) { if (top != null) { top = null; el.style.top = ''; } return; }
    if (top == null) measure();
    const lowest = Math.min(base, innerHeight - GAP - el.offsetHeight);
    const next = Math.max(lowest, Math.min(base, (top ?? base) - dy));
    if (next !== top) { top = next; el.style.top = `${top}px`; }
  };
  addEventListener('scroll', update, { passive: true });
  addEventListener('resize', () => { measure(); update(); });
  wide.addEventListener('change', () => { top = null; update(); });
  new ResizeObserver(update).observe(el);
  update();
}

for (const el of document.querySelectorAll('[data-ride-along]')) rideAlong(el);
