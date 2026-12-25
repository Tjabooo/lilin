// Open on TV (src/tv-open.js): a title page's ⋯ opens the same page in the Lilin app on a TV you're signed in on.
// One TV with Lilin open: it goes straight there. Several: pick one. None: what to do about it.
import { T } from './i18n.js';

export function createOpenOnTv({ h, icon, api, jsonPost, toast, sheet }) {
  const nameOf = (tv) => (tv.home ? T('{0} (Home network)', tv.name) : tv.name);
  const onIt = async (tv, t) => {
    const { opened } = await api('/api/tv/send', jsonPost({ tv: tv.id, title: { type: t.type, id: t.id, title: t.title, year: t.year, poster: t.poster, backdrop: t.backdrop, overview: t.overview } }));
    return opened;
  };
  const missed = () => T('The TV didn’t answer. Is a menu in Lilin showing on it?');
  async function open(t, opener) {
    let tvs;
    try { ({ tvs } = await api('/api/tv/reach')); } catch (err) { toast(err.message); return; }
    if (tvs.length === 1) {
      toast(T('Opening on the TV…'), 12_000);
      try { toast(await onIt(tvs[0], t) ? T('Opened on {0}', nameOf(tvs[0])) : missed(), 4000); } catch (err) { toast(err.message); }
      return;
    }
    pick(t, tvs, opener);
  }
  function pick(t, tvs, opener) {
    const status = h('p', { class: 'device-status', role: 'status' });
    const list = h('ul', { class: 'rows device-list' });
    const again = h('button', { type: 'button', class: 'retry', onclick: async () => {
      again.disabled = true;
      try { fill((await api('/api/tv/reach')).tvs); } catch (err) { status.textContent = err.message; }
      again.disabled = false;
    } }, T('Look again'));
    const seen = new Map();
    const fill = (found) => {
      seen.clear();
      list.replaceChildren(...(found.length ? found.map((tv) => {
        const n = (seen.get(nameOf(tv)) || 0) + 1;
        seen.set(nameOf(tv), n);
        const name = n > 1 ? `${nameOf(tv)} ${n}` : nameOf(tv); // two of the same kind
        const b = h('button', { type: 'button', class: 'device', onclick: async () => {
          b.disabled = true;
          status.className = 'device-status';
          status.textContent = T('Opening on the TV…');
          try {
            if (await onIt(tv, t)) { sheet.close(); toast(T('Opened on {0}', name)); return; }
            status.textContent = missed();
          } catch (err) { status.textContent = err.message; }
          status.className = 'device-status is-error';
          b.disabled = false;
        } }, h('span', { class: 'device-icon' }, icon('tv')), h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, name),
          h('span', { class: 'row-meta' }, h('span', {}, T('Lilin is open')))));
        return h('li', {}, b);
      }) : [h('li', { class: 'open-tv-none' }, h('strong', {}, T('No TV has Lilin open right now')),
        h('p', { class: 'muted' }, T('Open the Lilin app on the TV, pick yourself, and stay on a menu. Then look again.')))]));
    };
    fill(tvs);
    sheet.open([h('h2', { id: 'picker-title' }, T('Open on TV')), h('p', { class: 'muted picker-sub' }, t.title), list, status, again], opener);
  }
  return { open };
}
