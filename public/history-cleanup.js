// You → Clean up history (owners): everything you've played, read in Comics or opened in Books, one line per title,
// newest first, each with Remove (tap twice: Remove, then Sure?). The server side is src/history-cleanup.js: Remove
// takes the title out of your history, Continue watching/reading, "Got some time?", For you, your profile and
// Wrapped. Ratings, likes, follows, highlights and My list stay.
import { T } from './i18n.js';

const KINDS = () => [['all', T('All')], ['watch', T('Watched')], ['comic', T('Comics')], ['book', T('Books')]];

// deps: h, icon, api, toast, ago(ms) → "3 days ago", onChange() (redraw the You page's numbers)
export function createHistoryCleanup({ h, icon, api, toast, ago, onChange = () => {} }) {
  const view = { items: null, error: null, kind: 'all', q: '', loading: false, asked: 0, shown: 60 };
  const root = h('div', { class: 'hc' });
  const filters = h('div', { class: 'segmented hc-kinds', role: 'group', 'aria-label': T('Show') });
  const search = h('input', { type: 'search', class: 'hc-search', placeholder: T('Find a title'), 'aria-label': T('Find a title'),
    oninput: () => { view.q = search.value; view.shown = 60; paint(); } });
  const list = h('ul', { class: 'hc-list' });
  const status = h('p', { class: 'set-hint hc-status', role: 'status' });
  root.append(
    h('p', { class: 'set-hint hc-intro' }, T('Everything you’ve played or read, newest first. Remove what you only opened to test: it leaves your history, Continue watching and reading, Got some time?, For you, your profile and Wrapped. Ratings, likes and follows stay.')),
    h('div', { class: 'hc-tools' }, filters, search), status, list);

  function load(force = false) {
    if (view.loading || (!force && Date.now() - view.asked < 30_000)) return;
    view.loading = true; view.asked = Date.now();
    api('/api/me/history-cleanup').then((d) => { view.items = d.items || []; view.error = null; },
      (err) => { view.error = err?.message || T('Couldn’t load this'); })
      .finally(() => { view.loading = false; paint(); });
  }

  function what(item) {
    if (item.kind === 'comic') return [T('Comic'), item.done ? (item.done === 1 ? T('1 chapter read') : T('{0} chapters read', item.done)) : T('Opened')];
    if (item.kind === 'book') return [T('Book'), item.finished ? T('Finished') : T('{0}% read', item.percent || 0)];
    const mins = Math.round((item.seconds || 0) / 60);
    const time = mins < 1 ? T('under a minute') : mins < 60 ? T('{0} min', mins) : T('{0} h {1} min', Math.floor(mins / 60), mins % 60);
    if (item.show) return [T('TV show'), item.episodes === 1 ? T('1 episode') : T('{0} episodes', item.episodes), time];
    return [item.key.startsWith('file:') ? T('Video') : T('Film'), item.finished ? T('Watched') : time];
  }

  function row(item) {
    const art = item.cover ? h('img', { class: 'hc-art', src: item.cover, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.currentTarget.replaceWith(glyph(item)) }) : glyph(item);
    let armed = null;
    const btn = h('button', { type: 'button', class: 'chip hc-remove', 'aria-label': T('Remove {0} from history', item.title || T('this')) }, T('Remove'));
    btn.onclick = async () => {
      if (!armed) { // first tap arms it for a few seconds
        btn.textContent = T('Sure?'); btn.classList.add('is-armed');
        armed = setTimeout(() => { armed = null; btn.textContent = T('Remove'); btn.classList.remove('is-armed'); }, 3500);
        return;
      }
      clearTimeout(armed); armed = null;
      btn.disabled = true; li.classList.add('is-going');
      try {
        await api('/api/me/history-cleanup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: item.key }) });
        view.items = view.items.filter((x) => x.key !== item.key);
        li.remove();
        paintStatus();
        onChange(item);
      } catch (err) {
        btn.disabled = false; btn.textContent = T('Remove'); btn.classList.remove('is-armed'); li.classList.remove('is-going');
        toast(err?.message || T('Couldn’t save that. Try again.'));
      }
    };
    const li = h('li', { class: `hc-item is-${item.kind}` }, art,
      h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, item.title || T('Untitled')),
        h('span', { class: 'set-hint' }, [...what(item), item.at && ago(item.at)].filter(Boolean).join(' · '))),
      btn);
    return li;
  }
  const glyph = (item) => h('span', { class: 'hc-art hc-glyph', 'aria-hidden': 'true' }, icon(item.kind === 'comic' ? 'book' : item.kind === 'book' ? 'book' : item.show ? 'tv' : 'play'));

  const matches = () => {
    const q = view.q.trim().toLowerCase();
    return (view.items || []).filter((i) => (view.kind === 'all' || i.kind === view.kind) && (!q || String(i.title).toLowerCase().includes(q)));
  };
  function paintStatus() {
    const n = matches().length;
    status.textContent = view.error ? view.error : view.items == null ? T('Loading…') : !n ? (view.q ? T('Nothing matches that.') : T('Nothing here.'))
      : n === 1 ? T('1 title') : T('{0} titles', n);
  }
  function paint() {
    filters.replaceChildren(...KINDS().map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(view.kind === k),
      onclick: () => { view.kind = k; view.shown = 60; paint(); } }, label)));
    const all = matches();
    const rows = all.slice(0, view.shown).map(row);
    if (all.length > view.shown) {
      rows.push(h('li', { class: 'hc-more' }, h('button', { type: 'button', class: 'chip', onclick: () => { view.shown += 120; paint(); } },
        T('Show {0} more', Math.min(120, all.length - view.shown)))));
    }
    list.replaceChildren(...rows);
    paintStatus();
  }

  // The page (redraws keep the same element, so the search box keeps what's typed and its focus).
  function page() {
    load();
    if (!root.dataset.painted) { root.dataset.painted = '1'; paint(); }
    return [root];
  }
  return { page };
}
