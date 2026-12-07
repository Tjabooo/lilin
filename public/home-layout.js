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

export function createHomeLayout(ui) {
  const { h, icon } = ui;
  const prefOf = (tab) => ui.me()?.settings?.home?.[tab] || null;

  // blocks: [{ id, el }] in Lilin's order. Returns the elements to show.
  function apply(tab, blocks) {
    const byId = new Map(blocks.map((b) => [b.id, b.el]));
    return arrange(blocks.map((b) => b.id), prefOf(tab)).map((id) => byId.get(id)).filter(Boolean);
  }

  // The sheet: one line per block with Show/Hide and Up/Down; Save keeps it on the account.
  // list: [{ id, title }] in Lilin's order; tabName: "Anime".
  function open({ tab, tabName, list, opener }) {
    const ids = list.map((x) => x.id);
    const titles = new Map(list.map((x) => [x.id, x.title]));
    const pref = prefOf(tab);
    let order = arrange(ids, { order: pref?.order });
    const hidden = new Set((pref?.hidden || []).filter((id) => ids.includes(id)));
    const items = h('ol', { class: 'hl-list' });
    const status = h('p', { class: 'muted hl-status', role: 'status' });
    const move = (id, by) => {
      const i = order.indexOf(id), j = i + by;
      if (j < 0 || j >= order.length) return;
      order = order.slice(); [order[i], order[j]] = [order[j], order[i]];
      draw(id, by < 0 ? 'up' : 'down');
    };
    function draw(focusId = null, focusWhich = null) {
      items.replaceChildren(...order.map((id, i) => {
        const off = hidden.has(id);
        return h('li', { class: `hl-item${off ? ' off' : ''}`, 'data-id': id },
          h('button', { type: 'button', class: 'hl-eye', 'aria-pressed': String(!off), title: off ? T('Show') : T('Hide'),
            'aria-label': off ? T('Show {0}', titles.get(id)) : T('Hide {0}', titles.get(id)),
            onclick: () => { if (off) hidden.delete(id); else hidden.add(id); draw(id, 'eye'); } }, icon(off ? 'eyeOff' : 'eye')),
          h('span', { class: 'hl-name' }, titles.get(id)),
          h('button', { type: 'button', class: 'hl-move', 'data-which': 'up', disabled: i === 0, 'aria-label': T('Move {0} up', titles.get(id)), onclick: () => move(id, -1) }, icon('up')),
          h('button', { type: 'button', class: 'hl-move', 'data-which': 'down', disabled: i === order.length - 1, 'aria-label': T('Move {0} down', titles.get(id)), onclick: () => move(id, 1) }, icon('down')));
      }));
      if (focusId) {
        const li = items.querySelector(`[data-id="${focusId}"]`);
        const btn = focusWhich === 'eye' ? li?.querySelector('.hl-eye') : li?.querySelector(`[data-which="${focusWhich}"]`);
        (btn && !btn.disabled ? btn : li?.querySelector('.hl-eye'))?.focus({ preventScroll: true });
        li?.scrollIntoView({ block: 'nearest' });
      }
    }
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
    draw();
    ui.sheet([h('div', { class: 'hl' },
      h('p', { class: 'ph-kick' }, T('Customize home')),
      h('h2', { id: 'picker-title', class: 'hl-title' }, tabName),
      h('p', { class: 'muted hl-lead' }, T('Hide rows you never use and move the ones you love up. Only you see it, on every device.')),
      items, status,
      h('div', { class: 'hl-actions' },
        h('button', { type: 'button', class: 'play-btn', onclick: () => save(layoutOf(ids, order, [...hidden])) }, T('Save')),
        h('button', { type: 'button', class: 'chip', onclick: () => save(null) }, T('Reset to default'))))], opener);
  }

  return { apply, open };
}
