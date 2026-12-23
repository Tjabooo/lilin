// Discover's home, your way: every block on it (Continue watching, For you, Moods, each TMDB row …) has an id, and a
// person can hide blocks and move them, separately on each tab (All, Films, Shows, Anime, Asian drama). Saved on
// the account as settings.home = { [tab]: { hidden: [id], order: [id] } } (accounts.js cleanHome), so every device
// gets the same home. The pencil on Discover and the button under the last row open the sheet.
import { T } from './i18n.js';

// The block ids in the order this person wants, without the hidden ones. The ids they moved take the places those
// ids had among the defaults, in their order; anything new (a row Lilin added later) keeps its own place. Pure.
export function arrange(ids, pref = null) {
  const hidden = new Set(pref?.hidden || []);
  const order = (pref?.order || []).filter((id, i, all) => ids.includes(id) && all.indexOf(id) === i);
  const placed = new Set(order);
  let k = 0;
  return ids.map((id) => (placed.has(id) ? order[k++] : id)).filter((id) => !hidden.has(id));
}

// A tab's saved layout with one change, null when it's back to Lilin's own. Pure.
export function layoutOf(ids, order, hidden) {
  const shown = order.filter((id) => ids.includes(id));
  const moved = shown.some((id, i) => id !== ids[i]);
  const off = hidden.filter((id) => ids.includes(id));
  return moved || off.length ? { order: moved ? shown : [], hidden: off } : null;
}

// A list whose lines move by a grip: drag it up or down (touch or mouse), or use the arrow keys on it. Shared by
// Customize home and the play queue (play-queue.js). items: the <ol>/<ul>; onMove(): the order changed (read it from
// the DOM); say(li): tell screen readers where a line moved by keyboard; scroller(li): what scrolls (default: the sheet).
// Returns grip(li, label): the grip button for one line.
export function sortable(items, { h, onMove = () => {}, say = () => {}, scroller: scrollerOf = null }) {
  // Neighbours slide into their new place instead of jumping (FLIP).
  const slide = (el, from) => {
    const by = from - el.getBoundingClientRect().top;
    if (by) el.animate?.([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  function keyMove(li, by) {
    const other = by < 0 ? li.previousElementSibling : li.nextElementSibling;
    if (!other) return;
    const top = other.getBoundingClientRect().top;
    if (by < 0) items.insertBefore(li, other); else items.insertBefore(other, li);
    slide(other, top);
    onMove();
    say(li);
    li.querySelector('.hl-grip').focus({ preventScroll: true });
    li.scrollIntoView({ block: 'nearest' });
  }
  function drag(e, li) {
    if (e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const grip = e.currentTarget;
    grip.setPointerCapture?.(e.pointerId);
    const scroller = scrollerOf?.(li) || li.closest('.sheet') || document.scrollingElement;
    let clientY = e.clientY, base = e.clientY + scroller.scrollTop, raf = 0;
    li.classList.add('dragging'); items.classList.add('sorting');
    const place = () => {
      let dy = clientY + scroller.scrollTop - base;
      for (;;) { // past half of a neighbour: swap with it
        const prev = li.previousElementSibling, next = li.nextElementSibling;
        if (next && dy > next.offsetHeight / 2) {
          const top = next.getBoundingClientRect().top;
          items.insertBefore(next, li); base += next.offsetHeight; dy -= next.offsetHeight; slide(next, top);
        } else if (prev && dy < -prev.offsetHeight / 2) {
          const top = prev.getBoundingClientRect().top;
          items.insertBefore(li, prev); base -= prev.offsetHeight; dy += prev.offsetHeight; slide(prev, top);
        } else break;
      }
      li.style.transform = `translateY(${dy}px)`;
    };
    const edge = () => { // near the top or bottom edge of what scrolls: scroll it along
      const box = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
      const v = clientY < box.top + 70 ? -10 : clientY > box.bottom - 110 ? 10 : 0;
      if (v) { scroller.scrollTop += v; place(); }
      raf = requestAnimationFrame(edge);
    };
    raf = requestAnimationFrame(edge);
    const move = (ev) => { clientY = ev.clientY; place(); };
    const end = () => {
      cancelAnimationFrame(raf);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      const from = li.getBoundingClientRect().top;
      li.style.transform = '';
      li.classList.remove('dragging'); items.classList.remove('sorting');
      slide(li, from);
      onMove();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }
  return (li, label) => {
    const grip = h('button', { type: 'button', class: 'hl-grip', 'aria-label': label,
      onkeydown: (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); keyMove(li, e.key === 'ArrowUp' ? -1 : 1); } } },
    h('span', { class: 'hl-dots', 'aria-hidden': 'true' }));
    grip.addEventListener('pointerdown', (e) => drag(e, li));
    grip.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true }); // not the sheet's swipe-to-close
    return grip;
  };
}

export function createHomeLayout(ui) {
  const { h, icon } = ui;
  const prefOf = (tab) => ui.me()?.settings?.home?.[tab] || null;

  // blocks: [{ id, el }] in Lilin's order. Returns the elements to show.
  function apply(tab, blocks) {
    const byId = new Map(blocks.map((b) => [b.id, b.el]));
    return arrange(blocks.map((b) => b.id), prefOf(tab)).map((id) => byId.get(id)).filter(Boolean);
  }

  // The sheet: one line per block with Show/Hide and a grip to drag it up or down (touch or mouse; on a keyboard
  // the grip moves with the arrow keys). Save keeps it on the account. list: [{ id, title }] in Lilin's order.
  function open({ tab, tabName, list, opener }) {
    const ids = list.map((x) => x.id);
    const titles = new Map(list.map((x) => [x.id, x.title]));
    const pref = prefOf(tab);
    let order = arrange(ids, { order: pref?.order });
    const hidden = new Set((pref?.hidden || []).filter((id) => ids.includes(id)));
    const items = h('ol', { class: 'hl-list' });
    const status = h('p', { class: 'muted hl-status', role: 'status' });
    const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
    const readOrder = () => { order = [...items.children].map((li) => li.dataset.id); };

    // The grip that drags a line up or down (sortable, above).
    const gripFor = sortable(items, { h, onMove: readOrder,
      say: (li) => { live.textContent = T('{0}: place {1} of {2}', titles.get(li.dataset.id), order.indexOf(li.dataset.id) + 1, order.length); } });
    function line(id) {
      const name = titles.get(id);
      const li = h('li', { class: `hl-item${hidden.has(id) ? ' off' : ''}`, 'data-id': id });
      const eye = h('button', { type: 'button', class: 'hl-eye', onclick: () => {
        if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
        paintEye();
      } });
      const paintEye = () => {
        const off = hidden.has(id);
        li.classList.toggle('off', off);
        eye.setAttribute('aria-pressed', String(!off));
        eye.title = off ? T('Show') : T('Hide');
        eye.setAttribute('aria-label', off ? T('Show {0}', name) : T('Hide {0}', name));
        eye.replaceChildren(icon(off ? 'eyeOff' : 'eye'));
      };
      paintEye();
      const grip = gripFor(li, T('Move {0}: drag, or use the arrow keys', name));
      li.append(eye, h('span', { class: 'hl-name' }, name), grip);
      return li;
    }
    items.replaceChildren(...order.map(line));
    const save = async (layout) => {
      status.textContent = '';
      try {
        const home = { ...(ui.me()?.settings?.home || {}) };
        if (layout) home[tab] = layout; else delete home[tab];
        await ui.saveHome(home);
        ui.close();
        ui.rerender();
      } catch (err) { status.textContent = err.message; }
    };
    ui.sheet([h('div', { class: 'cm hl' },
      h('p', { class: 'ph-kick cm-kick' }, `${T('Discover')} · ${tabName}`),
      h('h2', { id: 'picker-title', class: 'cm-title hl-title' }, T('Customize home')),
      h('p', { class: 'muted hl-lead' }, T('Hide rows you never use and drag the ones you love up. Only you see it, on every device.')),
      items, live, status,
      h('div', { class: 'hl-actions' },
        h('button', { type: 'button', class: 'play-btn', onclick: () => save(layoutOf(ids, order, [...hidden])) }, T('Save')),
        h('button', { type: 'button', class: 'chip', onclick: () => save(null) }, T('Reset to default'))))], opener);
  }

  return { apply, open };
}
