// Keep in Lilin: a phone copy saved inside the browser and watched in Lilin's own offline player (kept.html), with no
// connection at all. HEVC where the device decodes it in hardware (about 60% of the size), else H.264.
// In beta: for everyone, except accounts with "keepInLilin": false in their settings.
// The copy is one of Download to phone's (src/travel.js: any size); keep-worker.js saves it and sw.js opens kept.html offline.
// Its own words in both languages, like offline.html: only the Download to phone sheet uses them.
const STORE = 'lilin:offline:videos'; // { [copy key]: { kind, id, title, size, have, done, at, duration, codec, dub, subs, sub } }
const PENDING = 'lilin:offline:pending'; // copy key -> title and request time on this device
const DIR = 'kept-videos';
const NO_HEVC = 'lilin:offline:nohevc'; // kept.html sets it when a saved HEVC copy wouldn't play here
const KBPS = { small: 1000, standard: 2320, hevc: 3160, full: 5160 }, CODEC = { small: 'H.264', standard: 'H.264', hevc: 'HEVC', full: 'H.264' };

const EN = {
  prepare: 'Prepare a file', fileTitle: 'Or as a file, for your phone’s own player', removeOf: (t) => `Remove ${t} from this device`,
  bar: (n) => (n === 1 ? 'No connection. 1 video is saved on this device.' : `No connection. ${n} videos are saved on this device.`),
  waitHint: 'The server downloads it first, which can take minutes or hours. You can close Lilin: with notifications on, you’ll hear when it’s ready. Then open Lilin on Wi-Fi so it can save. It’s on your phone once it says Watch.',
  file: 'Download saves a separate file. Choose Save in Lilin to watch here in airplane mode.',
  season: (n) => `Save in Lilin · ${n} ${n === 1 ? 'episode' : 'episodes'}`,
  later: 'Will save in Lilin when ready', stop: 'Cancel offline save', queued: 'Waiting to save in Lilin',
  title: 'Watch in Lilin without internet', beta: 'Beta',
  make: 'Make a 1080p copy', makeHint: (codec, size) => `1080p, ${codec}${size ? `, about ${size}` : ''}. Saved inside Lilin, so it plays in airplane mode.`,
  making: (p) => (p == null ? 'Making the 1080p copy…' : `Making the 1080p copy… ${p}%`), line: 'Waiting its turn',
  makingHint: 'Keep Lilin open and it saves by itself when the copy is made. If you close it, open Lilin again later and tap Save.',
  savingNow: 'Saving in Lilin', saveShort: 'Save in Lilin', goShort: (p) => `Go on saving · ${p}%`, watchShort: 'Watch', savedTitle: 'Saved in Lilin on this device',
  offer: (t) => `${t} is ready to save in Lilin.`, offerMore: (n) => `${n} videos are ready to save in Lilin.`, offerGo: (t) => `${t} isn’t fully saved yet.`, offerSave: 'Save', offerOn: 'Go on',
  iosTab: 'You’re in Safari, and what you save here isn’t in the Lilin app on your Home Screen. Open Lilin from there and save it there instead.',
  save: (size) => `Save in Lilin · ${size}`, go: (p) => `Go on saving · ${p}% done`,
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
  prepare: 'Förbered en fil', fileTitle: 'Eller som en fil, för telefonens egen spelare', removeOf: (t) => `Ta bort ${t} från den här enheten`,
  bar: (n) => (n === 1 ? 'Ingen anslutning. 1 video är sparad på enheten.' : `Ingen anslutning. ${n} videor är sparade på enheten.`),
  waitHint: 'Servern laddar ner den först, vilket kan ta minuter eller timmar. Du kan stänga Lilin: med aviseringar på får du veta när den är klar. Öppna sedan Lilin på wifi så att den kan sparas. Den finns på telefonen när det står Titta.',
  file: 'Ladda ner sparar en separat fil. Välj Spara i Lilin för att titta här i flygplansläge.',
  season: (n) => `Spara i Lilin · ${n} avsnitt`,
  later: 'Sparas i Lilin när kopian är klar', stop: 'Avbryt offlinesparandet', queued: 'Väntar på att sparas i Lilin',
  title: 'Titta i Lilin utan internet', beta: 'Beta',
  make: 'Gör en kopia i 1080p', makeHint: (codec, size) => `1080p, ${codec}${size ? `, ungefär ${size}` : ''}. Sparas inne i Lilin, så den spelar i flygplansläge.`,
  making: (p) => (p == null ? 'Gör kopian i 1080p…' : `Gör kopian i 1080p… ${p} %`), line: 'Väntar på sin tur',
  makingHint: 'Ha Lilin öppet så sparas den av sig själv när kopian är klar. Stänger du Lilin öppnar du det igen senare och trycker på Spara.',
  savingNow: 'Sparar i Lilin', saveShort: 'Spara i Lilin', goShort: (p) => `Fortsätt spara · ${p} %`, watchShort: 'Titta', savedTitle: 'Sparat i Lilin på den här enheten',
  offer: (t) => `${t} är klar att spara i Lilin.`, offerMore: (n) => `${n} videor är klara att spara i Lilin.`, offerGo: (t) => `${t} är inte helt sparad än.`, offerSave: 'Spara', offerOn: 'Fortsätt',
  iosTab: 'Du är i Safari, och det du sparar här finns inte i Lilin-appen på hemskärmen. Öppna Lilin därifrån och spara den där i stället.',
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

export function createKeep({ h, icon, toast, actionToast, fmtBytes, api, jsonPost, me, redraw, languageName, onRequest = () => {}, env = window }) {
  const L = () => (env.document.documentElement.lang === 'sv' ? SV : EN);
  const nav = env.navigator;
  const live = new Map(); // key -> { waiting, from, since }: being saved right now
  const asked = new Map(); // copy key -> subtitle options for requests from this visit
  const queue = new Map(); // ready videos, one transfer at a time even for a whole season
  const waitKey = (item) => item?.fromWait && `wait:${item.quality}:${item.fromWait.id}:${item.fromWait.at}`;
  const requestKey = (item) => item?.key || waitKey(item);
  let offered = false;
  let worker = null, lock = null, hevc = false;
  hevcWorks(nav).then((yes) => { hevc = yes; });
  const quality = () => { try { if (env.localStorage.getItem(NO_HEVC)) return 'full'; } catch { /* storage blocked */ } return hevc ? 'hevc' : 'full'; };

  const all = () => { try { return JSON.parse(env.localStorage.getItem(STORE)) || {}; } catch { return {}; } };
  const patch = (key, change) => {
    const list = all();
    if (change) list[key] = { ...list[key], ...change }; else delete list[key];
    try { env.localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* storage blocked */ }
  };
  const pending = () => {
    try { return Object.fromEntries(Object.entries(JSON.parse(env.localStorage.getItem(PENDING)) || {})
      .filter(([, v]) => Date.now() - v.at < 7 * 86400000)); } catch { return {}; }
  };
  function remember(key, item) {
    const list = pending();
    if (item) list[key] = { title: item.title, at: Date.now() }; else delete list[key];
    try { env.localStorage.setItem(PENDING, JSON.stringify(list)); } catch { /* still saved in this visit */ }
  }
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
    const p = percent(entry), run = live.get(key);
    for (const bar of env.document.querySelectorAll(`[data-keep="${key}"]`)) {
      bar.setAttribute('aria-valuenow', String(p));
      bar.querySelector('i').style.width = `${Math.max(2, p)}%`;
      bar.querySelector('span').textContent = run?.waiting ? L().waiting(p) : L().saving(p, timeLeft(key, entry));
    }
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
      advance();
      redraw();
    };
    worker.onerror = () => { live.clear(); queue.clear(); asked.clear(); worker = null; stayAwake(); toast(L().errors.write); redraw(); };
    return worker;
  }

  async function finished(key, entry) {
    patch(key, { done: true, at: Date.now() });
    if (!all()[key]?.done) { toast(L().errors.write, 7000); return; }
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
    if (!subs) { try { ({ subs } = await api(`/api/media/${kind}/${encodeURIComponent(id)}/travel`)); } catch { /* try the preferred language */ } }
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

  // Said when they ask, not after an hour of downloading and making it.
  async function room(need) {
    try {
      const { quota, usage } = await nav.storage.estimate();
      const free = Math.max(0, quota - usage);
      if (quota && need > free) { toast(L().room(fmtBytes(need), fmtBytes(free)), 8000); return false; }
    } catch { /* no numbers from this browser: a full device says so itself */ }
    return true;
  }

  function advance() {
    if (live.size || !queue.size || !on()) return;
    const [key, item] = queue.entries().next().value;
    queue.delete(key);
    return transfer(item, asked.get(key)).finally(() => { if (!live.size) advance(); });
  }
  function start(item, options) {
    if (live.has(item.key) || all()[item.key]?.done) return;
    if (!asked.has(item.key)) { asked.set(item.key, options); remember(item.key, item); }
    queue.set(item.key, item);
    return advance();
  }
  async function transfer(item, { subs, duration } = {}) {
    const { key } = item;
    asked.delete(key);
    if (live.has(key) || all()[key]?.done) return;
    if (!supported()) { toast(L().unsupported, 6000); return; }
    live.set(key, { waiting: false, from: all()[key]?.have || 0, since: Date.now() });
    const have = all()[key]?.have || 0;
    if (!(await room((item.size - have) * 1.02))) { live.delete(key); redraw(); return; }
    nav.storage.persist?.().catch(() => {});
    patch(key, { paused: false, quality: item.quality, kind: item.kind, id: item.id, title: item.title, size: item.size, have, done: false, codec: CODEC[item.quality] || '', dub: Boolean(item.dub), duration: duration || item.duration || null, at: Date.now() });
    if (!all()[key]) { live.delete(key); toast(L().errors.write, 7000); redraw(); return; }
    remember(key, null);
    stayAwake(); redraw();
    getWorker().postMessage({ cmd: 'save', key, url: item.url, size: item.size });
    saveSubs(key, { kind: item.kind, id: item.id, subs });
  }

  async function remove(key) {
    worker?.postMessage({ cmd: 'stop', key });
    const entry = all()[key];
    patch(key, null); live.delete(key); stayAwake(); advance();
    try {
      const dir = await (await nav.storage.getDirectory()).getDirectoryHandle(DIR);
      for (const name of [`${key}.mp4`, ...(entry?.subs || []).map((s) => `${key}.${s.lang}.vtt`)]) await dir.removeEntry(name).catch(() => {});
    } catch { /* nothing kept */ }
    redraw();
  }

  const primary = (glyph, text, onclick) => h('button', { type: 'button', class: 'btn-primary stroke-icon travel-primary', onclick }, icon(glyph), text);
  const quiet = (text, onclick) => h('button', { type: 'button', class: 'travel-cancel', onclick }, text);
  const hint = (text) => h('p', { class: 'travel-hint' }, text);
  const warn = (text) => h('p', { class: 'travel-hint is-warn' }, text);
  const bar = (p, text, key) => h('div', { class: 'travel-progress', role: 'progressbar', 'aria-valuenow': p, 'aria-valuemin': 0, 'aria-valuemax': 100, ...(key ? { 'data-keep': key } : {}) },
    h('i', { style: `width:${Math.max(2, p)}%` }), h('span', {}, text));

  // The server can finish after the sheet has closed. Only start transfers requested in this
  // visit. After a reload, offer to resume so a phone never silently spends gigabytes on mobile data.
  function sync(items, complete = true) {
    if (!on() || !supported()) return;
    const saved = all(), list = pending(), offers = [];
    // The server carries the exact reservation into the real copy. A title can refer to several films.
    for (const item of items) {
      const ref = waitKey(item);
      if (!item.key || !ref || (!asked.has(ref) && !list[ref])) continue;
      if (asked.has(ref)) asked.set(item.key, asked.get(ref));
      forget(ref);
      if (!saved[item.key]?.done && !live.has(item.key)) {
        remember(item.key, item);
        list[item.key] = item;
      } else asked.delete(item.key);
    }
    // Only reconcile missing rows against a complete server response, never a single POST result.
    if (complete) {
      const keys = new Set(items.map(requestKey));
      for (const key of new Set([...asked.keys(), ...Object.keys(list)])) if (!keys.has(key)) forget(key);
    }
    for (const item of items) {
      const { key } = item;
      if (!key || live.has(key) || saved[key]?.done) continue;
      if (item.state === 'failed' || item.state === 'none') { if (list[key] || asked.has(key)) forget(key); continue; }
      if (item.state !== 'ready') continue;
      if (asked.has(key)) start(item, asked.get(key));
      else if (list[key] || (saved[key] && !saved[key].paused)) offers.push(item);
    }
    if (!offers.length || offered || !actionToast) return;
    offered = true;
    const l = L(), one = offers.length === 1 && offers[0], begun = one && saved[one.key]?.have > 0;
    actionToast(!one ? l.offerMore(offers.length) : begun ? l.offerGo(one.title) : l.offer(one.title),
      begun ? l.offerOn : l.offerSave, () => offers.forEach((item) => start(item)), 15000);
  }
  function forget(key) {
    if (!key) return;
    asked.delete(key); queue.delete(key);
    if (pending()[key]) remember(key, null);
  }
  function request(item, options) {
    const key = requestKey(item);
    if (!on() || !supported() || !key || live.has(key) || all()[key]?.done || !['waiting', 'queued', 'making', 'ready'].includes(item.state)) return;
    asked.set(key, options);
    remember(key, item);
    const need = item.state !== 'ready' && (item.estimate || keepEstimate(item.quality, item.duration || options?.duration));
    if (need) room(need);
    sync([item], false);
    onRequest();
  }
  const waiting = () => asked.size > 0;
  // Asked for on this device, in this visit or an earlier one, and not saved yet.
  const wanted = (item) => { const key = requestKey(item); return Boolean(key) && (asked.has(key) || Boolean(pending()[key])); };
  const status = (item) => {
    if (!on() || item.state === 'failed') return '';
    if (asked.has(requestKey(item))) return queue.has(item.key) ? L().queued : L().later;
    const entry = all()[item.key];
    return entry?.done ? L().savedTitle : live.has(item.key) ? L().savingNow : '';
  };
  const pause = (key) => { patch(key, { paused: true }); getWorker().postMessage({ cmd: 'stop', key }); };

  // One copy in the phone list: save it, how far that is, or watch it.
  function row(item) {
    const key = requestKey(item);
    if (!on() || !supported() || !key || !Object.hasOwn(CODEC, item.quality)) return null;
    const l = L(), entry = all()[key];
    if (entry?.done) return watchLink(key);
    if (live.has(key)) return savingBar(key, entry || {});
    if (item.state === 'failed') return null;
    if (asked.has(key)) return quiet(l.stop, () => { forget(key); redraw(); });
    if (!['ready', 'waiting', 'making', 'queued'].includes(item.state)) return null;
    return h('button', { type: 'button', class: 'chip travel-get travel-save', onclick: () => {
      request(item);
      redraw();
    } }, icon('download'), entry?.have ? l.goShort(percent(entry)) : l.saveShort);
  }

  // Save the selected size directly, whether it exists already or needs making first.
  function choice({ item, height, count, make, away = false, inline = false }) {
    if (!on() || !supported()) return '';
    const l = L(), key = requestKey(item), entry = all()[key];
    const busy = asked.has(key) && item?.state !== 'ready'; // its progress, with Cancel, stands above this
    const btn = busy ? '' : (item && row(item)) || primary('download', count ? l.season(count) : `${l.saveShort} · ${height}p`, (e) => {
      e.currentTarget.disabled = true;
      make();
    });
    const extra = entry?.done ? quiet(l.remove, () => remove(key)) : live.has(key) ? quiet(l.pause, () => pause(key)) : '';
    const msg = entry?.done ? l.done : asked.has(key) ? `${status(item)}. ${item.kind === 'wait' ? l.waitHint : l.makingHint}` : item?.state === 'ready' ? l.saveHint : item?.kind === 'wait' || away ? l.waitHint : l.makingHint;
    const controls = h('div', { class: 'travel-action travel-offline' }, btn, extra, hint(msg), !inline && iosTab() && !entry?.done ? warn(l.iosTab) : '');
    return inline ? controls : panel(controls);
  }
  const panel = (...content) => h('section', { class: 'travel-keep' },
    h('h3', {}, L().title, h('span', { class: 'travel-size-rec' }, L().beta)), ...content);
  const prepareLabel = () => on() && supported() ? L().prepare : '';
  const fileHint = () => on() && supported() ? L().file : '';
  const listHint = () => (!fileHint() ? '' : iosTab() ? warn(L().iosTab) : hint(L().file));
  const fileTitle = () => (fileHint() ? h('h3', { class: 'travel-file-title' }, L().fileTitle) : '');
  const watchLink = (key) => h('a', { class: 'chip travel-get travel-save', href: `/kept.html#${key}` }, icon('play'), L().watchShort);
  const savingBar = (key, entry) => { const p = percent(entry); return bar(p, live.get(key).waiting ? L().waiting(p) : L().saving(p, timeLeft(key, entry)), key); };
  // Saved on this device while the server has no copy of it any more (they go after a week): watch it, or free the space.
  function savedList(items) {
    if (!on() || !supported()) return '';
    const listed = new Set(items.map((i) => i.key)), list = Object.entries(all()).filter(([key, e]) => e.done && !listed.has(key));
    if (!list.length) return '';
    return h('section', { class: 'travel-saved' }, h('h3', {}, L().savedTitle), h('ul', { class: 'rows travel-list' }, list.map(([key, e]) => h('li', { class: 'row travel-row' },
      h('div', { class: 'row-text' }, h('div', { class: 'row-title' }, e.title || ''), h('div', { class: 'row-meta' }, h('span', {}, fmtBytes(e.size || 0)))),
      h('div', { class: 'row-actions' }, watchLink(key), h('button', { type: 'button', class: 'cast-btn del-btn', title: L().remove, 'aria-label': L().removeOf(e.title || ''), onclick: () => remove(key) }, icon('trash')))))));
  }
  // The line across the app when the connection goes while Lilin is open (app.js): the way to what's saved.
  const count = () => Object.values(all()).filter((e) => e.done).length;
  const offlineLine = () => h('a', { class: 'offline-line', href: '/kept.html', role: 'status' }, h('span', {}, L().bar(count())), h('b', {}, L().watchShort));
  // iPhone keeps Safari's storage apart from the Home Screen app's: saved in the wrong one, it's nowhere to be found.
  const iosTab = () => (/iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.maxTouchPoints > 1 && /Macintosh/.test(nav.userAgent || '')))
    && !nav.standalone && !env.matchMedia?.('(display-mode: standalone)').matches;

  // The part of the Download to phone sheet. item: their Full copy on the server, if they asked for one.
  function section({ kind, id, item, dub = false, subs, duration, make, selected }) {
    if (!on()) return '';
    const l = L(), saved = Object.entries(all());
    // This copy, else another one of the same video already saved here (H.264 from before, or gone from the server).
    const [key, entry] = saved.find(([k]) => k === item?.key) || saved.find(([, e]) => (!e.quality || ['hevc', 'full'].includes(e.quality)) && e.kind === kind && e.id === id && Boolean(e.dub) === dub && (e.done || !item)) || [];
    let body;
    if (!supported()) body = [hint(l.unsupported)];
    else if (entry?.done) {
      body = [h('a', { class: 'btn-primary stroke-icon travel-primary', href: `/kept.html#${key}` }, icon('play'), l.watch), quiet(l.remove, () => remove(key)), hint(l.done)];
    } else if (entry && live.has(key)) {
      const p = percent(entry);
      body = [bar(p, live.get(key).waiting ? l.waiting(p) : l.saving(p, timeLeft(key, entry)), key), quiet(l.pause, () => pause(key)), hint(l.saveHint)];
    } else if (item?.key && asked.has(item.key)) {
      body = [bar(item.percent ?? 0, queue.has(item.key) ? l.queued : item.state === 'making' ? l.making(item.percent) : l.line),
        quiet(l.stop, () => { forget(item.key); redraw(); }), hint(l.makingHint)];
    } else if (item?.state === 'ready' && (!entry || key === item.key)) {
      body = [primary('download', entry?.have ? l.go(percent(entry)) : l.save(fmtBytes(item.size)), () => start(item, { subs, duration })), entry && quiet(l.remove, () => remove(key)), hint(l.saveHint)];
    } else if (item && ['making', 'queued'].includes(item.state)) {
      body = [bar(item.percent ?? 0, item.state === 'making' ? l.making(item.percent) : l.line), row(item), hint(l.makingHint)];
    } else {
      const size = keepEstimate(quality(), duration);
      const onclick = (e) => { e.currentTarget.disabled = true; make(); };
      body = [item?.state === 'failed' && h('p', { class: 'travel-error', role: 'alert' }, item.error || ''),
        selected ? h('button', { type: 'button', class: 'chip travel-get', onclick }, icon('download'), l.make) : primary('download', l.make, onclick),
        hint(l.makeHint(CODEC[quality()], size && fmtBytes(size)))];
    }
    if (iosTab() && (selected || !entry?.done)) body.push(warn(l.iosTab));
    return panel(selected ? choice({ ...selected, inline: true }) : '', h('div', { class: 'travel-action travel-hd' }, ...body.filter(Boolean)));
  }
  return { on, quality, section, choice, prepareLabel, fileHint, fileTitle, listHint, savedList, count, offlineLine, wanted, requestKey, start, remove, sync, row, request, waiting, forget, status };
}
