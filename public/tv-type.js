// Phone keyboard (src/tv-type.js): Search is open in the Lilin app on a TV you're signed in on, so a text box shows up
// here; what you type goes straight into the TV's search field. Only on phones and tablets, never over the player.
// Put away with ×, it stays away until Search is opened on the TV again.
import { T } from './i18n.js';

const SEND_MS = 160;

export function createTvType({ h, icon, api, jsonPost, touch = () => matchMedia('(pointer: coarse)').matches }) {
  let bar = null, tv = null, timer = null, sending = false, unsent = null;
  const away = new Set();
  function hide() {
    clearTimeout(timer);
    bar?.remove();
    bar = tv = unsent = null;
  }
  // One at a time, so an older text can't land after a newer one; what's typed meanwhile goes as one.
  async function send() {
    if (sending || unsent == null || !tv) return;
    const text = unsent, to = tv;
    unsent = null;
    sending = true;
    try { await api('/api/tv/type', jsonPost({ tv: to, text })); } catch { if (tv === to) refresh(); }
    sending = false;
    if (unsent != null) send();
  }
  function show(t) {
    hide();
    tv = t.id;
    const input = h('input', { type: 'text', value: t.q, maxlength: '60', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
      placeholder: T('Films and shows'), 'aria-label': T('Search on {0}', t.name),
      oninput: () => { unsent = input.value; clearTimeout(timer); timer = setTimeout(send, SEND_MS); },
      onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); input.blur(); } } });
    bar = h('div', { class: 'tv-type', role: 'group', 'aria-label': T('Search on {0}', t.name) },
      h('span', { class: 'tv-type-icon' }, icon('tv')),
      h('label', {}, h('span', {}, T('Search on {0}', t.name)), input),
      h('button', { type: 'button', class: 'tv-type-x', 'aria-label': T('Close'), onclick: () => { away.add(t.id); hide(); } }, icon('close')));
    document.body.append(bar);
  }
  // The server says a TV opened or closed its search (or this page came back): which one is it now?
  async function refresh() {
    if (!touch()) return;
    let tvs = [];
    try { ({ tvs } = await api('/api/tv/typing')); } catch { if (!bar) return; }
    const t = tvs.find((x) => !away.has(x.id));
    if (!t) hide();
    else if (t.id !== tv) show(t);
  }
  return { refresh };
}
