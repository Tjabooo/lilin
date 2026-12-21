// Keep in Lilin: a 1080p copy saved inside the browser and watched in Lilin's own offline player (kept.html), with no
// connection at all. HEVC where the device decodes it in hardware (about 60% of the size), else H.264.
// In beta: for everyone, except accounts with "keepInLilin": false in their settings.
// The copy is one of Download to phone's (src/travel.js: hevc or full); keep-worker.js saves it and sw.js opens kept.html offline.
// Its own words in both languages, like offline.html: only the Download to phone sheet uses them.
const STORE = 'lilin:offline:videos'; // { [copy key]: { kind, id, title, size, have, done, at, duration, codec, dub, subs, sub } }
const DIR = 'kept-videos';
const NO_HEVC = 'lilin:offline:nohevc'; // kept.html sets it when a saved HEVC copy wouldn't play here
const KBPS = { hevc: 3160, full: 5160 }, CODEC = { hevc: 'HEVC', full: 'H.264' };

const EN = {
  title: 'Watch in Lilin without internet', beta: 'Beta',
  make: 'Make a 1080p copy', makeHint: (codec, size) => `1080p, ${codec}${size ? `, about ${size}` : ''}. Saved inside Lilin, so it plays in airplane mode.`,
  making: (p) => (p == null ? 'Making the 1080p copy…' : `Making the 1080p copy… ${p}%`), line: 'Waiting its turn',
  makingHint: 'Leave this open and it starts saving by itself when the copy is made.',
  save: (size) => `Keep in Lilin · ${size}`, go: (p) => `Go on saving · ${p}% done`,
  saveHint: 'Keep Lilin open and the screen on while it saves. If it’s interrupted, it goes on from where it was.',
  saving: (p, left) => `Saving ${p}%${left ? ` · ${left}` : ''}`, waiting: (p) => `Waiting for a connection · ${p}%`,
  under: 'under a minute left', mins: (n) => `about ${n} min left`,
  pause: 'Pause', watch: 'Watch the saved copy', remove: 'Remove from this device',
  done: 'Saved. In airplane mode, open Lilin and it’s right there.', doneToast: (t) => `${t} is saved in Lilin`,
  unsupported: 'This browser can’t keep videos (a private window can’t either).',
  room: (need, free) => `It needs ${need} and there’s ${free} free for Lilin on this device.`,
  notCached: 'Saved, but the offline player isn’t yet. Open Lilin once more while you have internet.',
  errors: { gone: 'The copy is no longer on the server. Make it again.', signin: 'Sign in again, then go on saving.', full: 'The device is full. What was saved is kept.',
    busy: 'It’s already being saved in another Lilin window.', unsupported: 'This browser can’t keep videos (a private window can’t either).', write: 'Couldn’t write to this device.' },
};
const SV = {
  title: 'Titta i Lilin utan internet', beta: 'Beta',
  make: 'Gör en kopia i 1080p', makeHint: (codec, size) => `1080p, ${codec}${size ? `, ungefär ${size}` : ''}. Sparas inne i Lilin, så den spelar i flygplansläge.`,
  making: (p) => (p == null ? 'Gör kopian i 1080p…' : `Gör kopian i 1080p… ${p} %`), line: 'Väntar på sin tur',
  makingHint: 'Låt det här vara öppet så börjar den sparas av sig själv när kopian är klar.',
  save: (size) => `Spara i Lilin · ${size}`, go: (p) => `Fortsätt spara · ${p} % klart`,
  saveHint: 'Ha Lilin öppet och skärmen på medan den sparas. Blir det avbrott fortsätter den där den var.',
  saving: (p, left) => `Sparar ${p} %${left ? ` · ${left}` : ''}`, waiting: (p) => `Väntar på anslutning · ${p} %`,
  under: 'under en minut kvar', mins: (n) => `ungefär ${n} min kvar`,
  pause: 'Pausa', watch: 'Titta på den sparade kopian', remove: 'Ta bort från den här enheten',
  done: 'Sparad. Öppna Lilin i flygplansläge så ligger den där.', doneToast: (t) => `${t} är sparad i Lilin`,
  unsupported: 'Den här webbläsaren kan inte spara videor (inte ett privat fönster heller).',
  room: (need, free) => `Den behöver ${need} och Lilin har ${free} ledigt på den här enheten.`,
  notCached: 'Sparad, men inte offlinespelaren än. Öppna Lilin en gång till medan du har internet.',
  errors: { gone: 'Kopian finns inte kvar på servern. Gör den igen.', signin: 'Logga in igen och fortsätt sedan spara.', full: 'Enheten är full. Det som hann sparas är kvar.',
    busy: 'Den sparas redan i ett annat Lilin-fönster.', unsupported: 'Den här webbläsaren kan inte spara videor (inte ett privat fönster heller).', write: 'Det gick inte att skriva till enheten.' },
};

const percent = (e) => (e.size ? Math.min(100, Math.floor((e.have || 0) / e.size * 100)) : 0);
export const keepEstimate = (quality, seconds) => (seconds > 0 ? Math.round(KBPS[quality] * 125 * seconds * 1.02) : null);

// HEVC only where it's decoded in hardware: in software a phone stutters and drains its battery through a film.
export async function hevcWorks(nav) {
  try {
    const r = await nav.mediaCapabilities.decodingInfo({ type: 'file',
      video: { contentType: 'video/mp4; codecs="hvc1.1.6.L120.B0"', width: 1920, height: 1080, bitrate: 3_000_000, framerate: 24 } });
    return Boolean(r.supported && r.powerEfficient);
  } catch { return false; }
}

export function createKeep({ h, icon, toast, fmtBytes, api, jsonPost, me, redraw, languageName, env = window }) {
  const L = () => (env.document.documentElement.lang === 'sv' ? SV : EN);
  const nav = env.navigator;
  const live = new Map(); // key -> { waiting, from, since }: being saved right now
  const wanted = new Set(); // "kind:id" asked for in this visit: saved as soon as the server has made it
  let worker = null, lock = null, hevc = false;
  hevcWorks(nav).then((yes) => { hevc = yes; });
  const quality = () => { try { if (env.localStorage.getItem(NO_HEVC)) return 'full'; } catch { /* storage blocked */ } return hevc ? 'hevc' : 'full'; };

  const all = () => { try { return JSON.parse(env.localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const patch = (key, change) => {
    const list = all();
    if (change) list[key] = { ...list[key], ...change }; else delete list[key];
    try { env.localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* storage blocked */ }
  };
  const on = () => Boolean(me()) && me().settings?.keepInLilin !== false;
  const supported = () => Boolean(nav.storage?.getDirectory && env.Worker && env.caches && nav.serviceWorker);

  // The screen stays on while something is being saved: a locked phone stops the page, and the saving with it.
  async function stayAwake() {
    if (!live.size) { lock?.release().catch(() => {}); lock = null; return; }
    if ((lock && !lock.released) || env.document.hidden) return;
    try { lock = await nav.wakeLock?.request('screen'); } catch { lock = null; }
  }
  env.document.addEventListener('visibilitychange', stayAwake);

  function timeLeft(key, entry) {
    const run = live.get(key), secs = run && (Date.now() - run.since) / 1000, got = run && entry.have - run.from;
    if (!run || secs < 4 || got <= 0) return '';
    const left = (entry.size - entry.have) / (got / secs);
    return left < 60 ? L().under : L().mins(Math.round(left / 60));
  }
  // Progress is painted into the open sheet; drawing the whole sheet four times a second would eat taps.
  function paint(key, entry) {
    const bar = env.document.querySelector(`[data-keep="${key}"]`);
    if (!bar) return;
    const p = percent(entry), run = live.get(key);
    bar.setAttribute('aria-valuenow', String(p));
    bar.querySelector('i').style.width = `${Math.max(2, p)}%`;
    bar.querySelector('span').textContent = run?.waiting ? L().waiting(p) : L().saving(p, timeLeft(key, entry));
  }

  function getWorker() {
    if (worker) return worker;
    worker = new env.Worker('/keep-worker.js');
    worker.onmessage = ({ data }) => {
      const { key, type } = data;
      if (type === 'text') return;
      const known = all()[key];
      if (!known) return; // removed meanwhile
      const entry = { ...known, have: data.have, size: data.size };
      patch(key, { have: data.have, size: data.size });
      if (type === 'progress' || type === 'waiting') {
        const run = live.get(key);
        if (run && (run.waiting !== (type === 'waiting'))) Object.assign(run, { waiting: type === 'waiting', from: data.have, since: Date.now() });
        paint(key, entry);
        return;
      }
      live.delete(key); stayAwake();
      if (type === 'error') toast(L().errors[data.code] || L().errors.write, 7000);
      if (type === 'done') finished(key, entry);
      redraw();
    };
    worker.onerror = () => { live.clear(); worker = null; stayAwake(); toast(L().errors.write); redraw(); };
    return worker;
  }

  async function finished(key, entry) {
    patch(key, { done: true, at: Date.now() });
    toast(await playerCached() ? L().doneToast(entry.title) : L().notCached, 6000);
    redraw();
  }
  // The video is no use on a plane without the page that plays it: make sure sw.js's copy is there.
  async function playerCached() {
    try {
      await nav.serviceWorker.ready;
      if (await env.caches.match('/kept.html') && await env.caches.match('/offline.html')) return true;
      const name = (await env.caches.keys()).filter((n) => n.startsWith('lilin-offline-')).pop();
      if (!name) return false;
      await (await env.caches.open(name)).addAll(['/offline.html', '/kept.html']);
      return true;
    } catch { return false; }
  }

  // Subtitles beside the video, else the ones the player would have picked.
  async function saveSubs(key, { kind, id, subs }) {
    const own = me()?.settings?.subLang || '';
    let langs = (subs || []).map((s) => s.lang), anime = false;
    try { anime = Boolean((await api(`/api/subs/langs?kind=${kind}&id=${encodeURIComponent(id)}`)).anime); } catch { /* fine */ }
    if (!langs.length) {
      try { const lang = own || 'en'; await api('/api/subs/fetch', jsonPost({ kind, id, lang, remember: false })); langs = [lang]; } catch { return; }
    }
    const kept = [];
    for (const lang of langs.slice(0, 8)) {
      try {
        const res = await env.fetch(`/api/subs/file/${kind}/${encodeURIComponent(id)}/${lang}.vtt`, { credentials: 'same-origin' });
        if (!res.ok || res.redirected) continue;
        getWorker().postMessage({ cmd: 'text', name: `${key}.${lang}.vtt`, text: await res.text() });
        kept.push({ lang, label: languageName(lang) });
      } catch { /* the next one */ }
    }
    // Japanese audio has the English ones in the picture already (src/travel.js): showing them again would double them.
    if (all()[key]) patch(key, { subs: kept, sub: !anime && kept.some((s) => s.lang === own) ? own : '' });
  }

  async function start(item, { subs, duration }) {
    const { key } = item;
    if (live.has(key)) return;
    if (!supported()) { toast(L().unsupported, 6000); return; }
    live.set(key, { waiting: false, from: all()[key]?.have || 0, since: Date.now() });
    const have = all()[key]?.have || 0;
    try {
      const { quota, usage } = await nav.storage.estimate();
      const need = (item.size - have) * 1.02, free = Math.max(0, quota - usage);
      if (quota && need > free) { live.delete(key); toast(L().room(fmtBytes(need), fmtBytes(free)), 8000); redraw(); return; }
    } catch { /* no numbers from this browser: a full device says so itself */ }
    nav.storage.persist?.().catch(() => {});
    patch(key, { kind: item.kind, id: item.id, title: item.title, size: item.size, have, done: false, codec: CODEC[item.quality] || '', dub: Boolean(item.dub), duration: duration || item.duration || null, at: Date.now() });
    stayAwake(); redraw();
    getWorker().postMessage({ cmd: 'save', key, url: item.url, size: item.size });
    saveSubs(key, { kind: item.kind, id: item.id, subs });
  }

  async function remove(key) {
    worker?.postMessage({ cmd: 'stop', key });
    const entry = all()[key];
    patch(key, null); live.delete(key); stayAwake();
    try {
      const dir = await (await nav.storage.getDirectory()).getDirectoryHandle(DIR);
      for (const name of [`${key}.mp4`, ...(entry?.subs || []).map((s) => `${key}.${s.lang}.vtt`)]) await dir.removeEntry(name).catch(() => {});
    } catch { /* nothing kept */ }
    redraw();
  }

  const primary = (glyph, text, onclick) => h('button', { type: 'button', class: 'btn-primary stroke-icon travel-primary', onclick }, icon(glyph), text);
  const quiet = (text, onclick) => h('button', { type: 'button', class: 'travel-cancel', onclick }, text);
  const hint = (text) => h('p', { class: 'travel-hint' }, text);
  const bar = (p, text, key) => h('div', { class: 'travel-progress', role: 'progressbar', 'aria-valuenow': p, 'aria-valuemin': 0, 'aria-valuemax': 100, ...(key ? { 'data-keep': key } : {}) },
    h('i', { style: `width:${Math.max(2, p)}%` }), h('span', {}, text));

  // The part of the Download to phone sheet. item: their Full copy on the server, if they asked for one.
  function section({ kind, id, item, dub = false, subs, duration, make }) {
    if (!on()) return '';
    const l = L(), want = `${kind}:${id}`, saved = Object.entries(all());
    // This copy, else another one of the same video already saved here (H.264 from before, or gone from the server).
    const [key, entry] = saved.find(([k]) => k === item?.key) || saved.find(([, e]) => e.kind === kind && e.id === id && Boolean(e.dub) === dub) || [];
    if (item?.state === 'ready' && wanted.delete(want) && !entry) queueMicrotask(() => start(item, { subs, duration }));
    let body;
    if (!supported()) body = [hint(l.unsupported)];
    else if (entry?.done) {
      body = [h('a', { class: 'btn-primary stroke-icon travel-primary', href: `/kept.html#${key}` }, icon('play'), l.watch), quiet(l.remove, () => remove(key)), hint(l.done)];
    } else if (entry && live.has(key)) {
      const p = percent(entry);
      body = [bar(p, live.get(key).waiting ? l.waiting(p) : l.saving(p, timeLeft(key, entry)), key), quiet(l.pause, () => getWorker().postMessage({ cmd: 'stop', key })), hint(l.saveHint)];
    } else if (item?.state === 'ready' && (!entry || key === item.key)) {
      body = [primary('download', entry?.have ? l.go(percent(entry)) : l.save(fmtBytes(item.size)), () => start(item, { subs, duration })), entry && quiet(l.remove, () => remove(key)), hint(l.saveHint)];
    } else if (item && ['making', 'queued'].includes(item.state)) {
      body = [bar(item.percent ?? 0, item.state === 'making' ? l.making(item.percent) : l.line), hint(l.makingHint)];
    } else {
      const size = keepEstimate(quality(), duration);
      body = [item?.state === 'failed' && h('p', { class: 'travel-error', role: 'alert' }, item.error || ''),
        primary('download', l.make, (e) => { e.currentTarget.disabled = true; wanted.add(want); make(); }), hint(l.makeHint(CODEC[quality()], size && fmtBytes(size)))];
    }
    return h('section', { class: 'travel-keep' }, h('h3', {}, l.title, h('span', { class: 'travel-size-rec' }, l.beta)), h('div', { class: 'travel-action' }, ...body.filter(Boolean)));
  }
  return { on, quality, section, start, remove };
}
