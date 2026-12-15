// Episodes in the player: a button next to the queue/clip buttons opens a panel with the show's seasons and
// episodes (TMDB picture, name, synopsis, runtime; watched marks and how far in you are), so you can jump
// straight to another episode without leaving the player. Oliver 12-15: "like Netflix has".
//
// Playing one goes through app.js playQueued (the queue's play): your copy plays in place, someone else's copy
// is added to your library first, and an episode that isn't on Lilin yet gets fetched (Getting it ready).
// Spoilers: past where you are, pictures and synopses stay veiled like on the title page (spoilers.js).
// Not in Watch Together rooms (a room plays what the room picked), not for films, clips or live TV.
import { T, locale } from './i18n.js';

export function createPlayerEpisodes(ui) {
  const { h, playerEl } = ui;
  const btn = h('button', { type: 'button', class: 'pc-btn cc-btn eps-btn', id: 'eps-btn', 'aria-label': T('Episodes (E)'), title: T('Episodes (E)'),
    'aria-haspopup': 'true', 'aria-expanded': 'false', hidden: true });
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="14" height="12" rx="2"/><path d="M6.5 5h12A2.5 2.5 0 0 1 21 7.5V16"/><path d="m9 11.5 4 2.5-4 2.5z"/></svg>';
  // A drawer over the right side of the picture (a sheet from the bottom on phones). Its colours, type and corners all
  // come from the person's experience and theme (player-episodes.css), never fixed ones.
  const tray = h('aside', { class: 'eps-panel', role: 'dialog', 'aria-label': T('Episodes'), hidden: true });
  (playerEl.querySelector('#queue-btn') || playerEl.querySelector('#clip-btn') || playerEl.querySelector('#settings-btn'))?.before(btn);
  playerEl.append(tray);

  let view = null; // { show, season, seasons, token }
  const usable = (s) => Boolean(s && !ui.inRoom() && !s.live && s.kind === 'lib' && s.show && s.season != null && s.episode != null);
  const showOf = (s) => ui.shows().find((x) => x.id === s.show) || null;

  function sync() {
    const show = usable(ui.current());
    if (btn.hidden === show) btn.hidden = !show;
    if (!show) close();
  }

  // ---------- seasons and episodes ----------
  const filesOf = (show) => ui.library().filter((f) => f.show === show.id && f.season != null && f.episode != null && f.done !== false);
  const holds = (f, season, n) => f.season === season && (f.episode === n || (f.episodeEnd > f.episode && n > f.episode && n <= f.episodeEnd));
  async function seasonsOf(show) {
    const own = new Map();
    for (const f of filesOf(show)) own.set(f.season, true);
    let list = [];
    if (show.tmdbId) list = ((await ui.tvSeasons(show.tmdbId).catch(() => null)) || []).map((x) => ({ number: x.number, name: x.name, count: x.episodes, upcoming: x.upcoming }));
    for (const n of own.keys()) if (!list.some((x) => x.number === n)) list.push({ number: n, name: show.seasons?.find((x) => x.number === n)?.name || null });
    return list.sort((a, b) => (a.number || 99999) - (b.number || 99999));
  }
  async function episodesOf(show, season) {
    const here = filesOf(show).filter((f) => f.season === season);
    let eps = [];
    if (show.tmdbId) eps = (await ui.seasonEpisodes(show.tmdbId, season).catch(() => [])).map((e) => ({ ...e }));
    // Files TMDB doesn't list (or no TMDB at all): from the files themselves.
    for (const f of here) {
      if (!eps.some((e) => holds(f, season, e.number))) eps.push({ number: f.episode, name: f.episodeName || null, overview: '', still: f.still || null, runtime: null, airDate: null });
    }
    eps.sort((a, b) => a.number - b.number);
    return eps.map((e) => {
      const file = here.find((f) => holds(f, season, e.number) && !f.converting) || here.find((f) => holds(f, season, e.number)) || null;
      return { ...e, file, name: e.name || file?.episodeName || null, still: e.still || file?.still || null };
    });
  }

  // ---------- drawing ----------
  const today = () => new Date().toISOString().slice(0, 10);
  const fmtDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });

  function head(show) {
    return h('header', { class: 'eps-head' },
      h('div', { class: 'eps-heading' },
        h('p', { class: 'eps-kick' }, T('Episodes')),
        h('h2', { class: 'eps-show' }, show.title || '')),
      h('button', { type: 'button', class: 'eps-close', 'aria-label': T('Close'), onclick: () => { close(); btn.focus(); } }, ui.icon('close')));
  }
  const seasonName = (s) => (s.number === 0 ? T('Specials') : (s.name && !/^(season|säsong)\s*\d+$/i.test(s.name) ? s.name : T('Season {0}', s.number)));
  function seasonBar() {
    if (view.seasons.length < 2) return null;
    return h('div', { class: 'eps-seasons', role: 'tablist', 'aria-label': T('Seasons') }, view.seasons.map((s) => {
      const on = s.number === view.season;
      return h('button', { type: 'button', role: 'tab', class: 'eps-season', 'aria-selected': String(on),
        onclick: (e) => { if (!on) { view.season = s.number; draw({ scroll: 'top' }); e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } } },
      seasonName(s));
    }));
  }

  function row(show, ep, playing, shield) {
    const season = view.season;
    const isNow = playing.season === season && holds(playing, season, ep.number);
    const aired = !ep.airDate || ep.airDate <= today();
    const r = ui.resolve(show, season, ep);
    const canPlay = !isNow && aired && Boolean(r);
    const hide = !isNow && shield.hides(season, ep.number);
    const p = ep.file ? ui.progressOf(ep.file) : null;
    const frac = p?.duration > 0 ? Math.min(1, p.time / p.duration) : 0;
    const seen = ui.seen(show, season, ep.number);
    const art = ui.wideArt([ep.still, show.backdrop]);
    if (hide) ui.spoilers.veil(art);
    if (!hide && !isNow && canPlay) art.append(h('span', { class: 'play-glyph', 'aria-hidden': 'true' }, ui.icon('play')));
    if (frac > 0.01 && !seen) art.append(h('span', { class: 'eps-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${(frac * 100).toFixed(1)}%` })));
    const named = !hide?.title && ep.name;
    const title = named || T('Episode {0}', ep.number);
    const status = [
      isNow && h('span', { class: 'eps-now' }, T('Now playing')),
      !aired && ep.airDate && h('span', { class: 'eps-soon' }, T('Airs {0}', fmtDate(ep.airDate))),
      seen && !isNow && h('span', { class: 'eps-seen' }, ui.icon('check'), T('Watched')),
      aired && !r && !isNow && h('span', { class: 'eps-off' }, T('Not on Lilin')),
      aired && r === 'fetch' && !isNow && h('span', { class: 'eps-get' }, T('Downloads first')),
      aired && r === 'coming' && !isNow && h('span', { class: 'eps-get' }, T('Downloading')),
    ].filter(Boolean);
    const reveal = () => { shield.reveal(season, ep.number); draw({ keep: true }); };
    // The whole row plays (the button's ::after covers it); the spoiler note sits above that to stay its own button.
    const li = h('li', { class: `eps-row${isNow ? ' is-now' : ''}${!canPlay && !isNow ? ' is-off' : ''}${seen && !isNow ? ' is-seen' : ''}` },
      h('span', { class: 'eps-art', 'aria-hidden': 'true' }, art),
      h('div', { class: 'eps-text' },
        h('p', { class: 'eps-line' },
          h('span', { class: 'eps-num' }, named ? T('Episode {0}', ep.number) : ''),
          ep.runtime && h('span', { class: 'eps-runtime' }, T('{0} min', ep.runtime))),
        h('button', { type: 'button', class: 'eps-main', disabled: !canPlay && !isNow ? true : null, 'aria-current': isNow ? 'true' : null,
          'aria-label': isNow ? T('{0}: now playing', `${ep.number}. ${title}`) : T('Play {0}', `${ep.number}. ${title}`),
          onclick: () => { close(); if (!isNow) ui.play(show, season, ep); } },
        h('span', { class: 'eps-title' }, title)),
        status.length > 0 && h('p', { class: 'eps-status' }, status)),
      hide ? ui.spoilers.note(reveal) : ep.overview && h('p', { class: 'eps-overview' }, ep.overview));
    return li;
  }

  async function draw({ scroll = null, keep = false } = {}) {
    const session = ui.current();
    if (!view || !usable(session)) return;
    const token = ++view.token;
    const list = tray.querySelector('.eps-list');
    const top = keep && list ? list.scrollTop : 0;
    const body = h('div', { class: 'eps-body' }, h('p', { class: 'eps-wait' }, T('Looking up the episodes…')));
    if (!keep) tray.replaceChildren(head(view.show), seasonBar() || '', body);
    const eps = await episodesOf(view.show, view.season);
    if (!view || token !== view.token) return;
    const shield = ui.spoilers.view(ui.titleKey(view.show), { current: { season: session.season, episode: session.episodeEnd ?? session.episode } });
    const ol = h('ol', { class: 'eps-list' }, eps.map((ep) => row(view.show, ep, session, shield)));
    const watched = eps.filter((ep) => ui.seen(view.show, view.season, ep.number)).length;
    const meta = eps.length > 0 && h('p', { class: 'eps-season-meta' },
      h('span', {}, seasonName(view.seasons.find((x) => x.number === view.season) || { number: view.season })),
      h('span', {}, eps.length === 1 ? T('1 episode') : T('{0} episodes', eps.length)),
      watched > 0 && h('span', {}, T('{0} of {1} watched', watched, eps.length)));
    const content = eps.length ? [meta, ol] : [h('p', { class: 'eps-wait' }, T('No episodes found for this season.'))];
    if (keep) tray.querySelector('.eps-body')?.replaceChildren(...content); else body.replaceChildren(...content);
    if (keep) { ol.scrollTop = top; return; }
    const now = ol.querySelector('.eps-row.is-now');
    if (scroll !== 'top' && now) ol.scrollTop = Math.max(0, now.offsetTop - ol.offsetTop - 12);
    (now?.querySelector('.eps-main') || tray.querySelector('.eps-season[aria-selected="true"]') || ol.querySelector('.eps-main:not([disabled])'))?.focus({ preventScroll: true });
  }

  async function open() {
    const session = ui.current();
    if (!usable(session)) return;
    const show = showOf(session);
    if (!show) return;
    ui.closeOthers();
    view = { show, season: session.season, seasons: [], token: 0 };
    tray.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    ui.showUi();
    tray.replaceChildren(head(show), h('div', { class: 'eps-body' }, h('p', { class: 'eps-wait' }, T('Looking up the seasons…'))));
    const seasons = await seasonsOf(show);
    if (!view || view.show !== show) return;
    view.seasons = seasons.length ? seasons : [{ number: session.season }];
    draw();
  }
  function close() {
    if (tray.hidden) return;
    tray.hidden = true;
    view = null;
    btn.setAttribute('aria-expanded', 'false');
  }
  const toggle = () => (tray.hidden ? open() : close());
  btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  tray.addEventListener('click', (e) => e.stopPropagation());
  tray.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...tray.querySelectorAll('.eps-main:not([disabled])')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  });
  document.addEventListener('click', (e) => { if (!tray.hidden && !tray.contains(e.target) && e.target !== btn) close(); });

  return { sync, close, toggle, isOpen: () => !tray.hidden, usable: () => usable(ui.current()) };
}
