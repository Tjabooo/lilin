// PHASE LOCK dropdowns: every <select> in the app gets Lilin's own picker instead of the device's built-in menu.
// The native <select> stays in the page (hidden), so the code that builds it keeps working untouched: it still reads
// .value, listens for change, sets .value. This file only draws a themed button next to it and a listbox on open,
// writes the pick back into the <select> and fires input + change like a real pick.
// Skipped: <select multiple>, list boxes (size > 1) and anything marked data-native.

const TAG = 'phSel';
const opened = { sel: null, pop: null, trig: null, active: -1, items: [], typed: '', typedAt: 0, cleanup: null };
let uid = 0;

const chevron = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 12 8'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'ph-sel-chev');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M1 1.5 6 6.5 11 1.5');
  svg.append(p);
  return svg;
};

const nameOf = (sel) => {
  const own = sel.getAttribute('aria-label');
  if (own) return own.trim();
  const label = sel.labels?.[0];
  if (!label) return '';
  // a <label> that wraps the select also holds its options' text: only take the label's own words
  let text = '';
  for (const n of label.childNodes) if (n !== sel && !(n.nodeType === 1 && (n.matches('select, .ph-sel') || n.contains(sel)))) text += n.textContent;
  return text.replace(/\s+/g, ' ').trim();
};

const skip = (sel) => sel.multiple || sel.size > 1 || sel.hasAttribute('data-native') || sel.closest('[data-native]');

function sync(sel) {
  const trig = sel[TAG];
  if (!trig) return;
  const opt = sel.selectedOptions?.[0];
  const text = opt ? opt.textContent.replace(/\s+/g, ' ').trim() : '';
  trig.querySelector('.ph-sel-val').textContent = text;
  trig.disabled = sel.disabled;
  trig.hidden = sel.hidden;
  trig.title = sel.title || '';
  const name = nameOf(sel);
  if (name) trig.setAttribute('aria-label', text ? `${name}: ${text}` : name); else trig.removeAttribute('aria-label');
  if (sel.required) trig.setAttribute('aria-required', 'true');
  if (sel.isConnected && sel.nextSibling !== trig) sel.after(trig);
  if (opened.sel === sel) render();
}
const queued = new Set();
const queueSync = (sel) => {
  if (!sel?.[TAG]) return;
  if (!queued.size) queueMicrotask(() => { const list = [...queued]; queued.clear(); list.forEach(sync); });
  queued.add(sel);
};

function enhance(sel) {
  if (sel[TAG] || skip(sel)) return;
  const trig = document.createElement('button');
  trig.type = 'button';
  trig.className = 'ph-sel';
  trig.setAttribute('aria-haspopup', 'listbox');
  trig.setAttribute('aria-expanded', 'false');
  const val = document.createElement('span'); val.className = 'ph-sel-val';
  trig.append(val, chevron());
  trig.addEventListener('click', (e) => { e.preventDefault(); if (opened.sel === sel) close(true); else open(sel); });
  trig.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Spacebar'].includes(e.key) && opened.sel !== sel) { e.preventDefault(); open(sel); }
  });
  sel[TAG] = trig;
  trig[TAG] = sel;
  sel.classList.add('ph-sel-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  sel.after(trig);
  new MutationObserver(() => queueSync(sel)).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
  sync(sel);
}

// ---------- the listbox ----------
function render() {
  const { sel, pop } = opened;
  const list = pop.querySelector('.ph-sel-list');
  list.textContent = '';
  opened.items = [];
  let n = 0;
  for (const node of sel.children) {
    const opts = node.tagName === 'OPTGROUP' ? [...node.children].filter((c) => c.tagName === 'OPTION') : node.tagName === 'OPTION' ? [node] : [];
    if (node.tagName === 'OPTGROUP') {
      const g = document.createElement('div'); g.className = 'ph-sel-group'; g.setAttribute('role', 'presentation');
      g.textContent = node.label || '';
      list.append(g);
    }
    for (const o of opts) {
      if (o.hidden) continue;
      n += 1;
      const row = document.createElement('div');
      row.className = 'ph-sel-opt';
      row.id = `ph-sel-o${++uid}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(o.selected));
      const off = o.disabled || node.disabled;
      if (off) row.setAttribute('aria-disabled', 'true');
      const idx = document.createElement('span'); idx.className = 'ph-sel-n'; idx.textContent = String(n).padStart(2, '0');
      const t = document.createElement('span'); t.className = 'ph-sel-t'; t.textContent = o.textContent.replace(/\s+/g, ' ').trim();
      row.append(idx, t);
      row.addEventListener('pointermove', () => { if (!off) setActive(opened.items.indexOf(row), false); });
      row.addEventListener('click', (e) => { e.stopPropagation(); if (!off) choose(o); });
      row._opt = o; row._off = off;
      list.append(row);
      opened.items.push(row);
    }
  }
  const count = pop.querySelector('.ph-sel-count');
  if (count) count.textContent = String(n).padStart(2, '0');
  const cur = opened.items.findIndex((r) => r._opt.selected);
  setActive(cur >= 0 ? cur : opened.items.findIndex((r) => !r._off), true);
}

function setActive(i, scroll) {
  const { items, pop } = opened;
  items.forEach((r, k) => r.classList.toggle('is-active', k === i));
  opened.active = i;
  const row = items[i];
  if (row) {
    pop.setAttribute('aria-activedescendant', row.id);
    if (scroll) { // by hand: scrollIntoView could also scroll the page under the list
      const box = pop.firstChild, head = box.querySelector('.ph-sel-head')?.offsetHeight || 0;
      const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      if (top - head < box.scrollTop) box.scrollTop = top - head;
      else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight;
    }
  } else pop.removeAttribute('aria-activedescendant');
}

function move(step) {
  const { items } = opened;
  if (!items.length) return;
  const on = items.map((r, k) => (r._off ? -1 : k)).filter((k) => k >= 0);
  if (!on.length) return;
  let i;
  if (step === 'first') i = on[0];
  else if (step === 'last') i = on[on.length - 1];
  else if (opened.active < 0) i = step > 0 ? on[0] : on[on.length - 1];
  else i = (step > 0 ? on.find((k) => k > opened.active) : on.filter((k) => k < opened.active).pop()) ?? opened.active;
  setActive(i, true);
}

function choose(o) {
  const sel = opened.sel;
  close(true);
  if (!sel || o.selected) return;
  o.selected = true;
  sync(sel);
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function place() {
  const { trig, pop } = opened;
  const r = trig.getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = window.innerHeight, gap = 6, edge = 10;
  const width = Math.min(Math.max(r.width, 200), vw - edge * 2);
  pop.style.width = `${width}px`;
  // a button on the right half opens its list leftwards (right edges line up), one on the left half rightwards
  const x = r.left + r.width / 2 > vw / 2 ? r.right - width : r.left;
  pop.style.left = `${Math.min(Math.max(edge, x), vw - edge - width)}px`;
  pop.style.maxHeight = '';
  const want = pop.scrollHeight;
  const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
  const up = want > below && above > below;
  const room = Math.max(120, up ? above : below);
  pop.style.maxHeight = `${Math.min(want, room)}px`;
  pop.style.top = up ? `${Math.max(edge, r.top - gap - Math.min(want, room))}px` : `${r.bottom + gap}px`;
  pop.classList.toggle('is-up', up);
}

function open(sel) {
  if (opened.sel) close(false);
  const trig = sel[TAG];
  if (!trig || trig.disabled) return;
  const pop = document.createElement('div');
  pop.className = 'ph-sel-pop';
  pop.setAttribute('role', 'listbox');
  pop.tabIndex = -1;
  const box = document.createElement('div'); box.className = 'ph-sel-scroll';
  pop.append(box);
  const name = nameOf(sel);
  if (name) {
    pop.setAttribute('aria-label', name);
    const head = document.createElement('div'); head.className = 'ph-sel-head'; head.setAttribute('aria-hidden', 'true');
    const k = document.createElement('span'); k.className = 'ph-sel-kick'; k.textContent = name;
    const c = document.createElement('span'); c.className = 'ph-sel-count';
    head.append(k, c);
    box.append(head);
  }
  const list = document.createElement('div'); list.className = 'ph-sel-list';
  box.append(list);
  // inside an element in fullscreen (the player) the list has to live there too, or it opens behind the picture
  const fs = document.fullscreenElement || document.webkitFullscreenElement;
  (fs && fs.contains(trig) ? fs : document.body).append(pop);
  Object.assign(opened, { sel, pop, trig, active: -1, typed: '' });
  render();
  place();
  trig.setAttribute('aria-expanded', 'true');
  trig.classList.add('is-open');
  pop.addEventListener('keydown', onKey);
  requestAnimationFrame(() => pop.classList.add('is-in'));
  pop.focus({ preventScroll: true });
  const outside = (e) => { if (!pop.contains(e.target) && !trig.contains(e.target)) close(false); };
  const scrolled = (e) => { if (e.target.nodeType !== 1 || !pop.contains(e.target)) close(false); };
  const resized = () => close(false);
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('scroll', scrolled, true);
  window.addEventListener('resize', resized);
  window.addEventListener('blur', resized);
  opened.cleanup = () => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('scroll', scrolled, true);
    window.removeEventListener('resize', resized);
    window.removeEventListener('blur', resized);
  };
}

function close(refocus) {
  const { pop, trig, cleanup } = opened;
  if (!pop) return;
  cleanup?.();
  pop.remove();
  trig.setAttribute('aria-expanded', 'false');
  trig.classList.remove('is-open');
  Object.assign(opened, { sel: null, pop: null, trig: null, active: -1, items: [], cleanup: null });
  if (refocus && trig.isConnected) trig.focus({ preventScroll: true });
}

function onKey(e) {
  const k = e.key;
  if (k === 'ArrowDown') move(1);
  else if (k === 'ArrowUp') move(-1);
  else if (k === 'Home' || k === 'PageUp') move('first');
  else if (k === 'End' || k === 'PageDown') move('last');
  else if (k === 'Enter' || k === ' ' || k === 'Spacebar') { const row = opened.items[opened.active]; if (row && !row._off) choose(row._opt); }
  else if (k === 'Escape') close(true);
  else if (k === 'Tab') { close(true); return; }
  else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    // type-ahead: jump to the first option starting with what was typed
    const now = Date.now();
    opened.typed = (now - opened.typedAt < 700 ? opened.typed : '') + k.toLowerCase();
    opened.typedAt = now;
    const hit = opened.items.findIndex((r) => !r._off && r._opt.textContent.trim().toLowerCase().startsWith(opened.typed));
    if (hit >= 0) setActive(hit, true);
  } else return;
  e.preventDefault();
  e.stopPropagation(); // Escape here closes the list, not the sheet behind it
}

// ---------- keep the button in step with the <select> ----------
// Code that sets .value / .selectedIndex / option.selected fires no event, so those setters nudge a sync.
const hook = (proto, prop, toSel) => {
  const d = Object.getOwnPropertyDescriptor(proto, prop);
  if (!d?.set) return;
  Object.defineProperty(proto, prop, { ...d, set(v) { d.set.call(this, v); queueSync(toSel(this)); } });
};
hook(HTMLSelectElement.prototype, 'value', (s) => s);
hook(HTMLSelectElement.prototype, 'selectedIndex', (s) => s);
hook(HTMLOptionElement.prototype, 'selected', (o) => o.parentElement?.closest('select'));

// a label pointing at a hidden <select> focuses (and on click opens) its button instead
document.addEventListener('click', (e) => {
  const label = e.target.closest?.('label');
  const sel = label?.control;
  if (!sel?.[TAG] || e.target.closest('.ph-sel')) return;
  e.preventDefault();
  sel[TAG].focus();
});

const scan = (root) => {
  if (root.nodeType !== 1) return;
  if (root.tagName === 'SELECT') enhance(root);
  else root.querySelectorAll?.('select').forEach(enhance);
};
new MutationObserver((records) => {
  for (const r of records) {
    for (const n of r.addedNodes) {
      scan(n);
      if (n.nodeType === 1) (n.tagName === 'SELECT' ? [n] : n.querySelectorAll('select')).forEach((s) => { if (s[TAG] && s.nextSibling !== s[TAG]) s.after(s[TAG]); });
    }
    for (const n of r.removedNodes) {
      if (n.nodeType !== 1) continue;
      for (const s of n.tagName === 'SELECT' ? [n] : n.querySelectorAll('select')) {
        if (!s[TAG]) continue;
        if (opened.sel === s) close(false);
        if (!s.isConnected && s[TAG].isConnected) s[TAG].remove();
      }
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true });
scan(document.body);

export { enhance, sync };
