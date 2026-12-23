// Room for what arrives after the page is drawn (Discover's rows, You's cards): each device remembers how much space
// a block took last time, so the page keeps that space free while it loads and nothing below it jumps.
// Kept in localStorage: only sizes, for the person, width and design they were measured at.
const KEY = 'lilin:heights';

// The window's width, kept: reading innerWidth in the middle of drawing makes the browser lay the page out on the spot.
let wide = 0;
const windowWidth = () => {
  if (!wide) { wide = innerWidth; addEventListener('resize', () => { wide = innerWidth; }, { passive: true }); }
  return wide;
};

export function createHeld({ user, skin, width = windowWidth, storage = () => localStorage }) {
  const read = () => { try { return JSON.parse(storage().getItem(KEY)) || {}; } catch { return {}; } };
  // undefined: never seen · 0: there was nothing · -1: it was there, but measured at another width or design · else px
  function get(name) {
    const m = read();
    if (m.user !== user()) return undefined;
    const px = m.px?.[name];
    if (!px) return px;
    return Math.abs(m.width - width()) <= 8 && m.skin === skin() ? px : -1;
  }
  function set(sizes) {
    const m = read();
    const same = m.user === user() && Math.abs(m.width - width()) <= 8 && m.skin === skin();
    // Another width or design: what was there still counts, its size doesn't.
    const px = same ? m.px : m.user === user() ? Object.fromEntries(Object.entries(m.px || {}).filter(([, v]) => !v)) : {};
    const next = { user: user(), width: width(), skin: skin(), px: { ...px } };
    for (const [name, v] of Object.entries(sizes)) next.px[name] = Math.max(0, Math.round(v));
    try { storage().setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked: rows just arrive as before */ }
  }
  return { get, set };
}
