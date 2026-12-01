// Medialog (src/medialog.js): a connected Medialog account, on the web app's side.
//   - The player's Medialog button (right end of the control bar) opens Medialog's own entry editor for what's
//     playing, in a frame: Medialog's /embed/user-entry page, which is the same component Medialog shows itself.
//   - When Lilin completes something on Medialog (a film closed in its last 30 minutes or played to the end, a
//     season's last episode finished), a popup in Medialog's look asks for a rating and notes and saves them there.
//   - Settings → Edit profile: Connect / Sync now / Disconnect.
// The popup and the frame open inside the fullscreen element when there is one, so they show over a fullscreen film.
import { T, locale } from './i18n.js';

const LOGO = '<svg class="ml-logo" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="8" fill="#D74323"/><rect width="64" height="60" rx="8" fill="#E05F43"/><path d="M18.2283 40H13L17.8261 20H24.462L28.6848 33.2673L32.9076 20H40.5489V35.6436H50V40H35.5217V25.5446L30.8967 40H25.6685L21.8478 25.5446L18.2283 40Z" fill="#fff"/></svg>';
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const NEUTRAL = '250,250,250 245,245,245 229,229,229 212,212,212 163,163,163 115,115,115 82,82,82 64,64,64 38,38,38 23,23,23 10,10,10';
const icons = {
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.8 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.3l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z"/></svg>',
  notes: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  close: '<svg viewBox="0 0 15 15" aria-hidden="true"><path d="M11.8 3.8a.5.5 0 0 0-.7-.7L7.5 6.8 3.9 3.1a.5.5 0 1 0-.7.7l3.6 3.7-3.6 3.6a.5.5 0 0 0 .7.7l3.6-3.6 3.6 3.6a.5.5 0 0 0 .7-.7L8.2 7.5z" fill="currentColor"/></svg>',
  open: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
};
const svg = (name) => { const t = document.createElement('template'); t.innerHTML = icons[name] || LOGO; return t.content.firstChild; };
export const logo = () => { const t = document.createElement('template'); t.innerHTML = LOGO; return t.content.firstChild; };

// The player's media → the Medialog entry it is ({ key, season }), or null (no TMDB id, a clip, live TV, no season).
export function targetOf(about) {
  const key = String(about?.titleKey || '');
  if (/^movie:\d+$/.test(key)) return { key, season: null };
  if (/^tv:\d+$/.test(key) && Number.isInteger(about?.season) && about.season >= 0) return { key, season: about.season };
  return null;
}

export function createMedialog({ h, api, jsonPost, toast, me, onLinked = () => {} }) {
  const linked = () => Boolean(me()?.medialog?.linked);
  const available = () => Boolean(me()?.medialog);
  const originOf = () => me()?.medialog?.origin || '';

  // ---------- one layer at a time: the frame or the popup ----------
  let open = null; // { layer, close }
  function layer(dialog, { label, onClose, palette } = {}) {
    open?.close();
    const opener = document.activeElement;
    const backdrop = h('div', { class: 'ml-backdrop' });
    const root = h('div', { class: 'ml-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, backdrop, dialog);
    (palette || NEUTRAL).split(' ').forEach((rgb, i) => root.style.setProperty(`--ml-${SHADES[i]}`, rgb));
    const close = () => {
      if (open?.layer !== root) return;
      open = null;
      root.remove();
      document.removeEventListener('keydown', onKey, true);
      onClose?.();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    backdrop.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    (document.fullscreenElement || document.webkitFullscreenElement || document.body).append(root);
    open = { layer: root, close };
    requestAnimationFrame(() => root.classList.add('is-open'));
    return close;
  }

  // ---------- Medialog's entry editor, in a frame ----------
  async function openEditor(target, { title = '', onClose } = {}) {
    if (!target || !linked()) return;
    const frameBox = h('div', { class: 'ml-frame-box' }, h('div', { class: 'ml-spinner', role: 'status', 'aria-label': T('Opening Medialog…') }));
    const dialog = h('div', { class: 'ml-dialog ml-frame' }, frameBox);
    let iframe = null;
    const onMessage = (e) => {
      if (!iframe || e.source !== iframe.contentWindow || e.origin !== originOf()) return;
      const d = e.data;
      if (!d || d.source !== 'medialog') return;
      if (d.type === 'close') close();
      else if (d.type === 'removed') { close(); toast(T('Removed from your Medialog library')); }
    };
    window.addEventListener('message', onMessage);
    const close = layer(dialog, { label: title ? T('{0} on Medialog', title) : T('Medialog'), onClose: () => {
      window.removeEventListener('message', onMessage);
      api('/api/medialog/reload', jsonPost(target)).catch(() => {}); // Lilin's copy follows what was changed there
      onClose?.();
    } });
    try {
      const { url } = await api('/api/medialog/embed', jsonPost(target));
      if (!dialog.isConnected) return;
      iframe = h('iframe', { class: 'ml-iframe', src: url, title: T('Medialog'), referrerpolicy: 'no-referrer',
        sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox' });
      iframe.addEventListener('load', () => frameBox.classList.add('is-loaded'), { once: true });
      frameBox.append(iframe);
    } catch (err) { close(); toast(err.message); }
  }

  // ---------- the rating popup ----------
  // p: { key, season, title, poster, backdrop, rating (0-100 | null), notes, username, palette, ratingStyle }
  function showPrompt(p) {
    let rating = p.rating ?? null;
    let touched = false;
    const value = h('span', { class: 'ml-badge' });
    const slider = h('input', { type: 'range', class: 'ml-slider', min: '0', max: '100', step: '1', value: String(rating ?? 0), 'aria-label': T('Rating') });
    const paint = () => {
      value.textContent = rating === null ? T('Not rated') : (rating / 20).toFixed(1);
      slider.style.setProperty('--p', `${rating ?? 0}%`);
      slider.setAttribute('aria-valuetext', rating === null ? T('Not rated') : T('{0} out of 5', (rating / 20).toFixed(1)));
    };
    slider.addEventListener('input', () => { rating = Number(slider.value); touched = true; paint(); });
    paint();
    const notes = h('textarea', { class: 'ml-textarea', rows: '5', maxlength: '10000', placeholder: T('Write your thoughts about this...'), 'aria-label': T('Notes') });
    notes.value = p.notes || '';
    const save = h('button', { type: 'button', class: 'ml-button ml-primary' }, svg('check'), T('Save Changes'));
    const target = { key: p.key, season: p.season };
    const more = h('button', { type: 'button', class: 'ml-button ml-ghost', onclick: () => { close(); openEditor(target, { title: p.title }); } }, svg('open'), T('All options'));
    const sub = [T('Completed'), p.season != null ? (p.season === 0 ? T('Specials') : T('Season {0}', p.season)) : null].filter(Boolean).join(' · ');
    const dialog = h('div', { class: 'ml-dialog ml-review' },
      h('div', { class: 'ml-hero' },
        p.backdrop && h('img', { class: 'ml-hero-bg', src: p.backdrop, alt: '' }),
        h('div', { class: 'ml-hero-shade' }),
        h('div', { class: 'ml-hero-row' },
          p.poster ? h('img', { class: 'ml-poster', src: p.poster, alt: '' }) : h('span', { class: 'ml-poster ml-poster-logo' }, logo()),
          h('div', { class: 'ml-hero-text' },
            h('h2', { class: 'ml-title', id: 'ml-review-title' }, p.title || T('Medialog')),
            h('p', { class: 'ml-sub' }, sub),
            h('p', { class: 'ml-note' }, logo(), p.username ? T('Saved on Medialog as @{0}', p.username) : T('Saved on Medialog'))))),
      h('button', { type: 'button', class: 'ml-x', 'aria-label': T('Close'), onclick: () => close() }, svg('close')),
      h('div', { class: 'ml-body' },
        h('div', { class: 'ml-field' },
          h('div', { class: 'ml-label-row' }, h('span', { class: 'ml-label' }, h('span', { class: 'ml-star' }, svg('star')), T('Rating')), value),
          h('div', { class: 'ml-slider-row' }, h('span', {}, '0'), slider, h('span', {}, '5'))),
        h('div', { class: 'ml-field ml-grow' },
          h('span', { class: 'ml-label' }, h('span', { class: 'ml-muted-icon' }, svg('notes')), T('Notes')),
          notes),
        save, more));
    dialog.setAttribute('aria-labelledby', 'ml-review-title');
    const close = layer(dialog, { label: T('Rate on Medialog'), palette: p.palette });
    save.addEventListener('click', async () => {
      save.disabled = true;
      save.classList.add('is-busy');
      try {
        await api('/api/medialog/review', jsonPost({ ...target, rating: touched || p.rating != null ? rating ?? 0 : null, notes: notes.value }));
        close();
        toast(T('Saved to Medialog'));
      } catch (err) { toast(err.message); save.disabled = false; save.classList.remove('is-busy'); }
    });
    requestAnimationFrame(() => slider.focus({ preventScroll: true }));
  }

  // After a video ends or the player closes: Medialog gets the final word, and the popup shows when it's due.
  async function settle(about, facts) {
    if (!linked() || !targetOf(about)) return;
    try {
      const { prompt } = await api('/api/medialog/settle', jsonPost({ about, ...facts }));
      if (prompt) showPrompt(prompt);
    } catch (err) { console.warn('[medialog] settle:', err); /* the progress saves carry on, and the next sync catches up */ }
  }

  // ---------- Settings: connect, sync, disconnect ----------
  function settingsBlock() {
    const box = h('div', { class: 'pf-lb ml-settings' }, h('p', { class: 'set-hint' }, T('Loading…')));
    const draw = (s) => {
      if (!s?.linked) {
        box.replaceChildren(
          h('p', { class: 'set-hint' }, T('Connect your Medialog account: the films and episodes you logged there count as watched here, and what you watch here updates Medialog by itself (Watching, progress and Completed). When you finish a film or a season, Lilin asks for your rating and notes and saves them there.')),
          h('div', { class: 'pf-lb-row' }, h('a', { class: 'chip ml-connect', href: '/api/medialog/connect' }, logo(), T('Connect Medialog'))));
        return;
      }
      const when = s.syncedAt ? new Date(s.syncedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : null;
      const counts = T('{0} films · {1} seasons', s.films, s.seasons);
      const run = async (btn, url, ok) => {
        btn.disabled = true;
        try {
          const next = await api(url, jsonPost({}));
          if (ok) toast(typeof ok === 'function' ? ok(next) : ok);
          if (url.endsWith('/unlink')) onLinked(false);
          draw(next);
        } catch (err) { toast(err.message); btn.disabled = false; }
      };
      box.replaceChildren(
        h('p', { class: 'pf-lb-who' }, T('Connected to'), ' ', s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, `@${s.username}`) : `@${s.username}`),
        h('p', { class: 'set-hint' }, s.error ? T('Last sync failed: {0}', s.error) : when ? T('{0} · last synced {1}', counts, when) : T('Reading your Medialog library…')),
        h('div', { class: 'pf-lb-row' },
          /Connect again/.test(s.error || '') && h('a', { class: 'chip ml-connect', href: '/api/medialog/connect' }, logo(), T('Connect again')),
          h('button', { type: 'button', class: 'chip', onclick: (e) => run(e.currentTarget, '/api/medialog/sync',
            (r) => (r.added?.films || r.added?.episodes ? T('Synced: {0} films and {1} episodes added', r.added.films, r.added.episodes) : T('Synced with Medialog'))) }, T('Sync now')),
          h('button', { type: 'button', class: 'chip', onclick: (e) => run(e.currentTarget, '/api/medialog/unlink', T('Medialog disconnected')) }, T('Disconnect'))),
        h('p', { class: 'set-hint' }, T('Disconnecting takes out the films and episodes Medialog brought over. Nothing on Medialog changes.')));
    };
    api('/api/medialog').then(draw).catch((err) => box.replaceChildren(h('p', { class: 'set-hint' }, err.message)));
    return box;
  }

  // Back from Medialog's consent page: /?medialog=linked or /?medialog=failed&why=…
  function fromUrl() {
    const url = new URL(location.href);
    const result = url.searchParams.get('medialog');
    if (!result) return;
    const why = url.searchParams.get('why');
    url.searchParams.delete('medialog'); url.searchParams.delete('why');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    if (result === 'linked') { onLinked(true); toast(T('Medialog connected. Your library is coming over now.')); }
    else toast(why || T('Medialog didn’t connect. Try again.'));
  }

  const isOpen = () => Boolean(open);
  return { available, linked, openEditor, showPrompt, settle, settingsBlock, fromUrl, isOpen, close: () => open?.close() };
}
