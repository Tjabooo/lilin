// The billboard at the top of Discover: the week's trending titles, edge to edge, one at a time.
// Phones swipe between them (a scroll-snap row, so it's native and cheap). Wide screens advance every
// 9 s, paused while you point at it, focus it or the page is hidden. On a desktop on an unmetered
// connection the slide you're looking at plays its trailer muted after a few seconds (never on phones,
// with Save-Data or with reduced motion). The slides are listed as a row of lilin bulbs.
import { T } from './i18n.js';
import { fitTrailer, HD_HINT } from './trailer-size.js';

const ADVANCE_MS = 9000;
const TRAILER_AFTER_MS = 4500;
// title → TMDB logo (or null when it has none), kept for the page's life so going back to Discover
// shows the logo at once instead of the text title first.
const logoCache = new Map();

export function createBillboard({ h, icon, cachedFor, pageInfo, openDetails, quickAction, ownershipBadge, metaFor, bigArt }) {
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wide = () => matchMedia('(min-width: 900px)').matches;
  // Trailers only where they can't cost anyone: a big screen with a mouse, no data saving, not on cellular.
  const trailersOk = () => {
    const c = navigator.connection;
    return wide() && matchMedia('(pointer: fine)').matches && !reduced()
      && !(c && (c.saveData || /(^|-)(2g|3g)$/.test(c.effectiveType || '') || c.type === 'cellular'));
  };

  return function billboard(items, { signal, label }) {
    const slides = items.slice(0, 6);
    const track = h('ul', { class: 'bb-track', 'aria-label': label });
    const bulbs = h('div', { class: 'bb-bulbs', role: 'group', 'aria-label': T('Choose a title') });
    const sound = h('button', { type: 'button', class: 'bb-sound', hidden: true, 'aria-pressed': 'false', 'aria-label': T('Sound on') }, icon('muted'));
    const root = h('section', { class: 'billboard', 'aria-roledescription': T('carousel'), 'aria-label': label }, track, h('div', { class: 'bb-foot' }, bulbs, sound));
    // The first slide's picture has the line to itself; the other slides' logos are asked for once it's in (or it took
    // too long), or when their slide comes up.
    let pictureIn; const firstIn = new Promise((ok) => { pictureIn = ok; });
    setTimeout(pictureIn, 5000);
    let index = 0, timer = null, trailerTimer = null, frame = null, unfit = null, paused = false;

    const slideEls = slides.map((t, i) => {
      const quick = quickAction(t);
      const primary = quick && h('button', { type: 'button', class: quick.icon === 'plus' ? 'btn-primary stroke-icon' : 'btn-primary', onclick: (e) => quick.run(e.currentTarget) }, icon(quick.icon), h('span', {}, quick.label));
      quick?.stale?.().then((gone) => { if (gone && slide._primary === primary) { primary.remove(); slide._primary = null; } });
      const more = h('button', { type: 'button', class: 'btn-glass', onclick: (e) => { stopTrailer(); openDetails(t, e.currentTarget); } },
        icon('info'), h('span', {}, T('More info')));
      const logoKey = t.id && ['movie', 'tv'].includes(t.type) ? `${t.type}:${t.id}` : null;
      const known = logoKey && logoCache.get(logoKey);
      const logoImg = (logo) => h('img', { class: `bb-logo${logo.aspect > 3.2 ? ' is-wide' : ''}`, src: logo.url, alt: t.title, decoding: 'async', fetchpriority: i === 0 ? 'high' : null });
      // A logo we've already seen goes straight in; otherwise the text stays invisible (space kept) until we
      // know whether there's a logo, so the display-font title doesn't flash for a frame before the art.
      const title = h('h3', { class: known ? 'bb-title' : (logoKey && !logoCache.has(logoKey) ? 'bb-title is-pending' : 'bb-title') },
        known ? logoImg(known) : t.title);
      const art = bigArt(t.backdrop);
      const img = h('img', { class: 'bb-img', src: art, alt: '', decoding: 'async', ...(i === 0 ? { fetchpriority: 'high' } : { loading: 'lazy' }) });
      if (i === 0) { if (img.complete) pictureIn(); else ['load', 'error'].forEach((e) => img.addEventListener(e, pictureIn, { once: true })); }
      img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
      if (img.complete) img.classList.add('is-loaded');
      const slide = h('li', { class: 'bb-slide', 'aria-roledescription': T('slide'), 'aria-label': T('{0} of {1}: {2}', i + 1, slides.length, t.title) },
        h('div', { class: 'bb-art' }, img),
        h('div', { class: 'bb-copy' },
          h('p', { class: 'kicker bb-rank' }, h('span', { class: 'bb-rank-bulb', 'aria-hidden': 'true' }), T('Trending · #{0}', i + 1)),
          title,
          h('p', { class: 'bb-meta' }, ownershipBadge(t), h('span', {}, metaFor(t))),
          t.overview && h('p', { class: 'bb-overview' }, t.overview),
          h('div', { class: 'bb-actions' }, primary, more)));
      slide._title = t;
      slide._quick = quick;
      slide._primary = primary;
      // Logo art in place of the title text, when TMDB has one (the heading keeps the name as alt text).
      if (logoKey && !logoCache.has(logoKey)) slide._logo = () => {
        slide._logo = null;
        const reveal = () => title.classList.remove('is-pending');
        const giveUp = setTimeout(reveal, 1200);
        pageInfo(t.type, t.id).then((page) => {
          logoCache.set(logoKey, page?.logo || null);
          if (!page?.logo) { clearTimeout(giveUp); reveal(); return; }
          const logo = logoImg(page.logo);
          logo.addEventListener('load', () => { clearTimeout(giveUp); title.replaceChildren(logo); reveal(); }, { once: true });
          logo.addEventListener('error', () => { clearTimeout(giveUp); logoCache.set(logoKey, null); reveal(); }, { once: true });
        }).catch(() => { clearTimeout(giveUp); reveal(); });
      };
      if (i === 0) slide._logo?.(); else firstIn.then(() => slide._logo?.());
      return slide;
    });
    track.append(...slideEls);
    const bulbBtns = slides.map((t, i) => h('button', { type: 'button', class: 'bb-bulb', 'aria-label': T('Show {0}', t.title), onclick: () => { go(i); restart(); } }));
    bulbs.append(...bulbBtns);
    if (slides.length < 2) bulbs.hidden = true;

    function mark(i) {
      index = i;
      bulbBtns.forEach((b, n) => b.setAttribute('aria-current', String(n === i)));
      slideEls.forEach((s, n) => { s.classList.toggle('is-active', n === i); s.inert = n !== i && wide(); });
      slideEls[i]._logo?.();
    }
    function go(i, smooth = true) {
      const n = (i + slides.length) % slides.length;
      stopTrailer();
      track.scrollTo({ left: n * track.clientWidth * (document.dir === 'rtl' ? -1 : 1), behavior: smooth && !reduced() ? 'smooth' : 'instant' });
      mark(n);
      scheduleTrailer();
    }
    // Swiping (phones) or the trackpad: the slide that's mostly in view is the current one.
    let scrollFrame = 0;
    track.addEventListener('scroll', () => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        const i = Math.round(Math.abs(track.scrollLeft) / Math.max(1, track.clientWidth));
        if (i !== index && i < slides.length) { stopTrailer(); mark(i); scheduleTrailer(); }
      });
    }, { passive: true });

    const advancing = () => wide() && !reduced() && slides.length > 1 && !paused && !document.hidden && !frame?.classList.contains('is-playing');
    function restart() {
      clearInterval(timer);
      timer = setInterval(() => { if (!root.isConnected) return stop(); if (advancing()) go(index + 1); }, ADVANCE_MS);
    }
    root.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') paused = true; });
    root.addEventListener('pointerleave', () => { paused = false; });
    root.addEventListener('focusin', () => { paused = true; });
    root.addEventListener('focusout', () => { if (!root.contains(document.activeElement)) paused = false; });
    root.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' && e.target.closest('.bb-bulbs')) { go(index + 1); bulbBtns[index].focus(); }
      if (e.key === 'ArrowLeft' && e.target.closest('.bb-bulbs')) { go(index - 1); bulbBtns[index].focus(); }
    });

    // ---- the muted trailer ----
    function onMessage(e) {
      if (!frame || e.source !== frame.contentWindow) return;
      let data; try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
      const stateNow = data?.event === 'onStateChange' ? data.info : data?.info?.playerState;
      if (stateNow === 1) { frame.classList.add('is-playing'); sound.hidden = false; document.body.classList.add('bb-trailer-live'); }
      if (stateNow === 0) { stopTrailer(); if (advancing()) go(index + 1); }
    }
    function scheduleTrailer() {
      clearTimeout(trailerTimer);
      if (!trailersOk() || hiddenAway()) return;
      const t = slides[index];
      if (!t?.id || !['movie', 'tv'].includes(t.type)) return;
      trailerTimer = setTimeout(async () => {
        let trailer = null;
        try { trailer = (await cachedFor(`/api/title/${t.type}/${t.id}/trailer`, 60 * 60 * 1000)).trailer; } catch { return; }
        if (!trailer || !root.isConnected || slides[index] !== t || document.hidden || hiddenAway() || signal?.aborted) return;
        const key = encodeURIComponent(trailer.key);
        frame = h('iframe', {
          class: 'bb-trailer', title: `${t.title}: ${trailer.name}`, tabindex: '-1', 'aria-hidden': 'true',
          allow: 'autoplay; encrypted-media', referrerpolicy: 'strict-origin-when-cross-origin',
          src: `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&modestbranding=1&playsinline=1&rel=0&${HD_HINT}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`,
        });
        frame.addEventListener('load', () => {
          // Ask the player to report its state, so the video only shows once it's really playing.
          frame?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
        });
        const art = slideEls[index].querySelector('.bb-art');
        if (shiftLast) frame.style.translate = `0 ${shiftLast}px`;
        art.append(frame);
        unfit = fitTrailer(frame, art, { cover: true, zoom: 1.32 }); // zoomed past the letterbox bars and YouTube's corners
      }, TRAILER_AFTER_MS);
    }
    function stopTrailer() {
      clearTimeout(trailerTimer);
      unfit?.(); unfit = null;
      frame?.remove(); frame = null;
      document.body.classList.remove('bb-trailer-live');
      sound.hidden = true; sound.setAttribute('aria-pressed', 'false'); sound.replaceChildren(icon('muted')); sound.setAttribute('aria-label', T('Sound on'));
    }
    sound.addEventListener('click', () => {
      if (!frame) return;
      const on = sound.getAttribute('aria-pressed') !== 'true';
      frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: on ? 'unMute' : 'mute', args: [] }), '*');
      sound.setAttribute('aria-pressed', String(on));
      sound.setAttribute('aria-label', on ? T('Sound off') : T('Sound on'));
      sound.replaceChildren(icon(on ? 'volumeHigh' : 'muted'));
    });
    const onVisibility = () => { if (document.hidden) stopTrailer(); else scheduleTrailer(); };
    // Only play while the banner can be seen: scrolled away or under a title page it kept decoding a second
    // video (a title page's own trailer then played next to it, and both stuttered).
    let onScreen = true;
    const sheetEl = document.getElementById('sheet');
    const hiddenAway = () => !onScreen || !!sheetEl?.classList.contains('open');
    const onSeen = () => { if (hiddenAway()) stopTrailer(); else if (!frame) scheduleTrailer(); };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; onSeen(); }, { threshold: 0.35 });
    io.observe(root);
    const mo = sheetEl && new MutationObserver(onSeen);
    mo?.observe(sheetEl, { attributes: true, attributeFilter: ['class'] });
    // Depth while the page scrolls: the picture (and trailer) sinks at 30 % of the scroll speed, so the rows slide
    // over the banner instead of the whole page moving as one sheet. One rAF per frame, written straight onto the
    // pictures (a CSS variable on the banner restyled all of it every frame); style.css gives them their own layer.
    // Phones too (Oliver 2026-11-18): the art clips the shifted picture, so the gap it leaves stays above the screen.
    let shiftFrame = 0, shiftLast = 0;
    const shift = () => {
      shiftFrame = 0;
      const r = root.getBoundingClientRect();
      const y = Math.round(Math.min(Math.max(0, -r.top), r.height) * 3) / 10;
      if (y === shiftLast) return;
      shiftLast = y;
      const t = y ? `0 ${y}px` : '';
      for (const p of root.querySelectorAll('.bb-img, .ph-behind')) p.style.translate = t; // .ph-behind: the wave behind the people (phase.js)
      if (frame) frame.style.translate = t;
    };
    const onPageScroll = () => { if (!shiftFrame && !reduced()) shiftFrame = requestAnimationFrame(shift); };
    // style.css does it on the compositor where it can; touch screens without that get no sink (the rAF copy lags).
    const cssSink = window.CSS?.supports?.('(view-timeline: --bb block) and (animation-range: exit-crossing)');
    if (!cssSink && !matchMedia('(pointer: coarse)').matches) window.addEventListener('scroll', onPageScroll, { passive: true });
    function stop() {
      clearInterval(timer); stopTrailer();
      io.disconnect(); mo?.disconnect();
      window.removeEventListener('scroll', onPageScroll); cancelAnimationFrame(shiftFrame);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibility);
    }
    window.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onVisibility);
    signal?.addEventListener('abort', stop, { once: true });
    root._stop = stop;
    root._firstIn = firstIn;
    root._refresh = () => { // ownership changed (added, finished): redraw the buttons
      for (const s of slideEls) {
        const q = quickAction(s._title);
        const actions = s.querySelector('.bb-actions');
        const btn = q && h('button', { type: 'button', class: q.icon === 'plus' ? 'btn-primary stroke-icon' : 'btn-primary', onclick: (e) => q.run(e.currentTarget) }, icon(q.icon), h('span', {}, q.label));
        q?.stale?.().then((gone) => { if (gone && s._primary === btn) { btn.remove(); s._primary = null; } });
        if (s._primary) s._primary.replaceWith(btn || ''); else if (btn) actions.prepend(btn);
        s._primary = btn;
      }
    };
    mark(0);
    restart();
    scheduleTrailer();
    return root;
  };
}
