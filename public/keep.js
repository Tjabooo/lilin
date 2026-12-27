// Keep in Lilin: a phone copy saved inside the browser and watched in Lilin's own offline player (kept.html), with no
// connection at all. HEVC where the device decodes it in hardware (about 60% of the size), else H.264.
// In beta: for everyone, except accounts with "keepInLilin": false in their settings.
// The copy is one of Download to phone's (src/travel.js: any size); keep-worker.js saves it and sw.js opens kept.html offline.
// Its own words in both languages, like offline.html: only the Download to phone sheet uses them.
import { episodeLines } from './kept-next.js';

const STORE = 'lilin:offline:videos'; // { [copy key]: { kind, id, title, name (the episode's), size, have, done, at, duration, codec, dub, subs, sub } }
const PENDING = 'lilin:offline:pending'; // copy key -> title and request time on this device
const DIR = 'kept-videos';
const NO_HEVC = 'lilin:offline:nohevc'; // kept.html sets it when a saved HEVC copy wouldn't play here
const KBPS = { small: 1000, standard: 2320, hevc: 3160, full: 5160 }, CODEC = { small: 'H.264', standard: 'H.264', hevc: 'HEVC', full: 'H.264' };

const EN = {
  fold: 'Save it as a file instead', best: 'The sharpest picture', whenReady: 'Save in Lilin when it’s ready', onDevice: 'On this device', removeOf: (t) => `Remove ${t} from this device`,
  bar: (n) => (n === 1 ? 'No connection. 1 video is saved on this device.' : `No connection. ${n} videos are saved on this device.`),
  waitHint: 'The server downloads it first, which can take minutes or hours. You can close Lilin: with notifications on, you’ll hear when it’s ready. Then open Lilin on Wi-Fi so it can save. It’s on your phone once it says Watch.',
  notKept: 'It’s only for your phone: once it’s saved there, Lilin deletes the video from the server.',
  file: 'For your phone’s own player or VLC. It won’t be in Lilin.',
  list: 'Tap Save in Lilin to watch it in airplane mode, and keep Lilin open until it says Watch. The menu next to it has the rest.',
  stay: 'Still saving. Keep Lilin open and the screen on until it says Watch.', stayList: 'Saving now. Keep Lilin open and the screen on until it says Watch. If you leave, it pauses: come back here and go on.',
  nSaved: (n) => `${n} on this device`, nReady: (n) => `${n} ready to save`, none: 'Films and episodes for when you have no internet',
  season: (n) => `Save in Lilin · ${n} ${n === 1 ? 'episode' : 'episodes'}`,
  later: 'Will save in Lilin when ready', stop: 'Cancel offline save', queued: 'Waiting to save in Lilin', after: (t) => `Next up, after ${t}`, ahead: (n) => `Waiting its turn · ${n} before it`,
  title: 'Saved inside Lilin, so it plays in airplane mode.', beta: 'Beta',
  makeHint: 'The server makes your copy first, then it saves by itself. Keep Lilin open until it says Watch.',
  makingHint: 'Keep Lilin open and it saves by itself when the copy is made. If you close it, open Lilin again later and tap Save.',
  savingNow: 'Saving in Lilin', saveShort: 'Save in Lilin', goShort: (p) => `Go on saving · ${p}%`, watchShort: 'Watch', savedTitle: 'Saved in Lilin on this device', savedShort: 'Saved in Lilin',
  offer: (t) => `${t} is ready to save in Lilin.`, offerMore: (n) => `${n} videos are ready to save in Lilin.`, offerGo: (t) => `${t} isn’t fully saved yet.`, offerSave: 'Save', offerOn: 'Go on',
  iosTab: 'You’re in Safari, and what you save here isn’t in the Lilin app on your Home Screen. Open Lilin from there and save it there instead.',
  saveHint: 'Keep Lilin open and the screen on until it says Watch. If it’s interrupted, it goes on from where it was.',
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
  fold: 'Spara som en fil i stället', best: 'Den skarpaste bilden', whenReady: 'Spara i Lilin när den är klar', onDevice: 'På den här enheten', removeOf: (t) => `Ta bort ${t} från den här enheten`,
  bar: (n) => (n === 1 ? 'Ingen anslutning. 1 video är sparad på enheten.' : `Ingen anslutning. ${n} videor är sparade på enheten.`),
  waitHint: 'Servern laddar ner den först, vilket kan ta minuter eller timmar. Du kan stänga Lilin: med aviseringar på får du veta när den är klar. Öppna sedan Lilin på wifi så att den kan sparas. Den finns på telefonen när det står Titta.',
  notKept: 'Den är bara till telefonen: när den är sparad där tar Lilin bort videon från servern.',
  file: 'För telefonens egen spelare eller VLC. Den hamnar inte i Lilin.',
  list: 'Tryck på Spara i Lilin för att titta i flygplansläge, och ha Lilin öppet tills det står Titta. Resten finns i menyn bredvid.',
  stay: 'Sparar fortfarande. Ha Lilin öppet och skärmen på tills det står Titta.', stayList: 'Sparar nu. Ha Lilin öppet och skärmen på tills det står Titta. Lämnar du Lilin pausas det: kom tillbaka hit och fortsätt.',
  nSaved: (n) => `${n} på den här enheten`, nReady: (n) => `${n} ${n === 1 ? 'klar' : 'klara'} att spara`, none: 'Filmer och avsnitt för när du inte har internet',
  season: (n) => `Spara i Lilin · ${n} avsnitt`,
  later: 'Sparas i Lilin när kopian är klar', stop: 'Avbryt offlinesparandet', queued: 'Väntar på att sparas i Lilin', after: (t) => `Näst på tur, efter ${t}`, ahead: (n) => `Väntar på sin tur · ${n} före`,
  title: 'Sparas inne i Lilin, så den spelar i flygplansläge.', beta: 'Beta',
  makeHint: 'Servern gör din kopia först, sedan sparas den av sig själv. Ha Lilin öppet tills det står Titta.',
  makingHint: 'Ha Lilin öppet så sparas den av sig själv när kopian är klar. Stänger du Lilin öppnar du det igen senare och trycker på Spara.',
  savingNow: 'Sparar i Lilin', saveShort: 'Spara i Lilin', goShort: (p) => `Fortsätt spara · ${p} %`, watchShort: 'Titta', savedTitle: 'Sparat i Lilin på den här enheten', savedShort: 'Sparat i Lilin',
  offer: (t) => `${t} är klar att spara i Lilin.`, offerMore: (n) => `${n} videor är klara att spara i Lilin.`, offerGo: (t) => `${t} är inte helt sparad än.`, offerSave: 'Spara', offerOn: 'Fortsätt',
  iosTab: 'Du är i Safari, och det du sparar här finns inte i Lilin-appen på hemskärmen. Öppna Lilin därifrån och spara den där i stället.',
  saveHint: 'Ha Lilin öppet och skärmen på tills det står Titta. Blir det avbrott fortsätter den där den var.',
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

export function createKeep({ h, icon, toast, actionToast, fmtBytes, api, jsonPost, me, redraw, languageName, onRequest = () => {}, onResume = () => {}, about = () => null, episodeName = () => '', self = () => true, onSent = () => {}, env = window }) {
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
      nav.serviceWorker.register?.('/sw.js', { scope: '/' }).catch(() => {}); // on a first visit it may not be there yet
      await nav.serviceWorker.ready;
      if (await env.caches.match('/kept.html') && await env.caches.match('/offline.html')) return true;
      const sw = nav.serviceWorker.controller || (await nav.serviceWorker.ready).active, talk = new env.MessageChannel();
      return await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 20000);
        talk.port1.onmessage = (e) => { clearTimeout(timer); resolve(Boolean(e.data)); };
        sw.postMessage({ type: 'lilin:keep-player' }, [talk.port2]); // sw.js stores the page with everything it uses
      });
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

  // Where the intro, recap and credits are, for Skip intro and the next episode without the server (kept.js). Written with
  // the video, and later for one saved before this. The server can need a while to find the credits: asked again in a few minutes, then another day.
  const PREFS = 'lilin:offline:prefs';
  let cueing = false;
  async function saveCues() {
    try { env.localStorage.setItem(PREFS, JSON.stringify({ skipIntro: me()?.settings?.skipIntro, stillWatching: me()?.settings?.stillWatching })); } catch { /* storage blocked */ }
    if (cueing) return;
    cueing = true;
    try {
      for (const [key, v] of Object.entries(all())) {
        const known = v.cues, ep = / S\d+ ?E\d+/.test(v.title || '');
        if (!ep || !v.id || known?.creditsAt || (known && (known.tries >= 3 || Date.now() - known.at < (known.tries < 2 ? 5 * 60000 : 20 * 3600000)))) continue;
        const ask = (what) => api(`/api/media/${v.kind}/${encodeURIComponent(v.id)}/${what}`).catch((err) => (err?.status === 404 ? {} : null)); // 404: gone from the server, so there's nothing more to learn
        const [intro, recap, credits] = await Promise.all([ask('intro'), ask('recap'), ask('credits')]);
        if (!intro && !recap && !credits) return; // no connection: next time
        const span = (x) => (Number.isFinite(x?.start) && x.end - x.start >= 5 ? { start: x.start, end: x.end } : null), num = (n) => (n > 0 ? n : null);
        if (all()[key]) patch(key, { cues: { intro: span(intro?.intro) || known?.intro || null, recap: span(recap?.recap) || known?.recap || null, creditsAt: num(credits?.creditsAt),
          creditsEnd: num(credits?.creditsEnd), at: Date.now(), tries: (known?.tries || 0) + 1 } });
      }
    } finally { cueing = false; }
  }

  // The poster and a wide picture of each saved video, for the page that opens without a connection (offline.html). Kept
  // here in the browser: written with the video, and later for one saved before this. Pictures nothing uses any more go.
  const ART = 'lilin-kept-art-v1';
  let arting = false;
  async function saveArt() {
    if (arting || !env.caches?.open) return;
    arting = true;
    try {
      const cache = await env.caches.open(ART), used = new Set();
      for (const [key, v] of Object.entries(all())) {
        let { art } = v;
        if (!art || (!art.poster && !art.wide && Date.now() - art.at > 20 * 3600000)) {
          const got = await api(`/api/travel/art?title=${encodeURIComponent(v.title || '')}`);
          if (!got?.art) return;
          art = { ...got.art, at: Date.now() };
          if (all()[key]) patch(key, { art });
        }
        for (const path of [art.poster, art.wide].filter(Boolean)) {
          const url = `/api/art?path=${encodeURIComponent(path)}`;
          used.add(url);
          if (await cache.match(url)) continue;
          const res = await env.fetch(url, { credentials: 'same-origin' });
          if (res.ok && !res.redirected) await cache.put(url, res);
        }
      }
      for (const req of await cache.keys()) { const { pathname, search } = new URL(req.url); if (!used.has(pathname + search)) await cache.delete(req); }
    } catch { /* no connection or no room: next time */ } finally { arting = false; }
  }

  // The small pictures over the seek bar (the server's storyboard, about 3 MB for a film), so dragging the bar shows them on a
  // plane too (kept.js). One video at a time: the server may have to make them first, so it's asked again in a while.
  // entry.pics: how many sheets are here; 0 = there are none to get (the video has left the server).
  const PICS = 'lilin-kept-previews-v1', picUrl = (key, name) => `/kept/previews/${key}/${name}`;
  let picturing = false, picTimer = 0, picTries = 0;
  async function savePictures() {
    if (picturing || !env.caches?.open) return;
    picturing = true; clearTimeout(picTimer);
    try {
      const cache = await env.caches.open(PICS), kept = all();
      for (const req of await cache.keys()) if (!kept[new URL(req.url).pathname.split('/')[3]]) await cache.delete(req);
      for (const [key, v] of Object.entries(kept)) {
        if (v.pics != null || !v.id) continue;
        const base = `/api/media/${v.kind}/${encodeURIComponent(v.id)}/preview`;
        const index = await api(base).catch((err) => { if (err?.status === 404) return { failed: true }; throw err; });
        if (index.failed) { patch(key, { pics: 0 }); continue; }
        if (!index.done) { if (index.state && picTries++ < 20) picTimer = setTimeout(savePictures, 15000); return; }
        for (let n = 0; n < index.sheets; n++) {
          const res = await env.fetch(`${base}/${n}.jpg?k=${index.key}`, { credentials: 'same-origin' });
          if (!res.ok || res.redirected) return;
          await cache.put(picUrl(key, `${n}.jpg`), res);
        }
        const { cols, rows, w, h: high, times, sheets } = index;
        await cache.put(picUrl(key, 'index.json'), new Response(JSON.stringify({ key, done: true, cols, rows, w, h: high, times, sheets }), { headers: { 'Content-Type': 'application/json' } }));
        if (all()[key]) patch(key, { pics: sheets });
        picTries = 0;
      }
    } catch { /* no connection or no room: next time */ } finally { picturing = false; }
  }

  // What they watched without a connection goes back to Lilin: Continue watching, watched episodes, watch time. What Lilin
  // knows the video by is kept with it while the library has it, and whose it is: a shared tablet can have two accounts.
  const PLACES = 'lilin:offline:places';
  let mine = new Set(), sending = false, again = false; // mine: the copies this account asked for
  const theirs = (key, v) => (v.who == null ? mine.has(key) : v.who === me()?.id);
  function name() {
    if (!self()) return;
    for (const [key, v] of Object.entries(all())) {
      if (!theirs(key, v) || (v.ref && v.who != null)) continue;
      const known = v.ref ? null : about(v.kind, v.id);
      if (v.who == null || known) patch(key, { who: me().id, ...known });
    }
  }
  async function sendPlaces() {
    if (sending) { again = true; return; }
    if (!on() || !self()) return;
    sending = true;
    const sent = [], places = () => { try { return JSON.parse(env.localStorage.getItem(PLACES)) || {}; } catch { return {}; } };
    try {
      name();
      const todo = [], kept = all();
      for (const [key, p] of Object.entries(places())) {
        const v = kept[key] || p.of, since = p.sent || 0, done = p.done ?? (p.seen && !p.t ? p.at : 0); // of: removed from the device since
        if (!v || !theirs(key, v) || !(p.d > 0) || !(p.at > since)) continue;
        const known = v.ref ? v : about(v.kind, v.id);
        if (!known) continue;
        const video = { ref: known.ref, about: known.about, kind: v.kind, id: v.id, duration: p.d };
        if (done > since) todo.push({ key, video, at: done, time: null });
        if (p.t > 0 && p.at > done) todo.push({ key, video, at: p.at, time: p.t });
      }
      // In the order they were watched, so the last one is where the show goes on.
      for (const { key, video, at, time } of todo.sort((a, b) => a.at - b.at)) {
        const watched = places()[key]?.watched || 0;
        try { await api('/api/me/progress/offline', jsonPost({ ...video, time, watched, at })); }
        catch (err) { if (err?.status !== 400) break; } // no connection, or signed out: next time
        const now = places(), p = now[key];
        if (p) {
          now[key] = { ...p, sent: at, watched: Math.max(0, (p.watched || 0) - watched) };
          if (!all()[key] && !(p.at > at)) delete now[key];
          try { env.localStorage.setItem(PLACES, JSON.stringify(now)); } catch { /* sent again next time: the server knows it by its time */ }
        }
        sent.push({ id: video.id, finished: time == null });
      }
    } finally { sending = false; }
    if (sent.length) onSent(sent);
    if (again) { again = false; sendPlaces(); }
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
    patch(key, { who: me()?.id, ...about(item.kind, item.id) });
    nameEpisode(key, item);
    stayAwake(); redraw();
    getWorker().postMessage({ cmd: 'save', key, url: item.url, size: item.size });
    saveSubs(key, { kind: item.kind, id: item.id, subs });
    saveCues(); saveArt(); savePictures();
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
    if (complete) mine = new Set(items.map((i) => i.key));
    if (Object.keys(saved).length) { saveCues(); saveArt(); savePictures(); }
    for (const item of items) if (saved[item.key]) nameEpisode(item.key, item);
    sendPlaces();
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
      begun ? l.offerOn : l.offerSave, () => { offers.forEach((item) => start(item)); onResume(); }, 15000);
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
  // Ready, but one video is saved at a time: say which one it's behind, or how many.
  function turn(key) {
    const ahead = live.size + [...queue.keys()].indexOf(key), title = all()[live.keys().next().value]?.title;
    return ahead > 1 ? L().ahead(ahead) : live.size && title ? L().after(title) : L().queued;
  }
  const status = (item) => {
    if (!on() || item.state === 'failed') return '';
    if (asked.has(requestKey(item))) return queue.has(item.key) ? turn(item.key) : L().later;
    const entry = all()[item.key];
    return entry?.done ? L().savedShort : live.has(item.key) ? L().savingNow : '';
  };
  const pause = (key) => { patch(key, { paused: true }); getWorker().postMessage({ cmd: 'stop', key }); };

  // The episode's name goes with the video, for the list without a connection. episodeName: '' = not known (what's written
  // down stays), null = a spoiler they asked to have hidden.
  function nameEpisode(key, item) {
    const entry = all()[key], name = entry && episodeName(item);
    if (entry && name !== '' && (name || null) !== (entry.name || null)) patch(key, { name: name || undefined });
  }
  // A row's title: a film's on its own, an episode's show with its number and name under it.
  function titleLines(item) {
    const name = episodeName(item), ep = episodeLines(item.title, name === '' ? all()[item.key]?.name : name);
    return ep ? [h('div', { class: 'row-title' }, ep.show), h('div', { class: 'travel-ep' }, h('b', {}, ep.number), ep.name && ` · ${ep.name}`)]
      : [h('div', { class: 'row-title' }, item.title || '')];
  }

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

  const usable = () => on() && supported();
  // The copy of one size on this device: the server's own, else the same video saved before (that copy may be gone there).
  function local({ item, kind, id, dub = false, quality: q }) {
    const saved = Object.entries(all());
    return saved.find(([k]) => k === item?.key)
      || saved.find(([, e]) => e.done && e.kind === kind && e.id === id && Boolean(e.dub) === dub && (e.quality === q || (['hevc', 'full'].includes(q) && (!e.quality || ['hevc', 'full'].includes(e.quality)))))
      || [item?.key || null, null];
  }
  const badge = ([key, entry]) => (entry?.done ? L().onDevice : live.has(key) ? L().savingNow : '');

  // The one button of the sheet: saves the picked size (made first when it isn't on the server), and turns into how far
  // that is and then Watch. A copy still being made has its progress above this (app.js travelAction).
  function choice({ item, local: mine, height, count, make, options, away = false }) {
    if (!usable()) return '';
    const l = L(), [key, entry] = mine || [requestKey(item), all()[requestKey(item)]];
    const box = (...content) => h('div', { class: 'travel-action travel-keep' }, ...content.filter(Boolean));
    if (entry?.done) return box(h('a', { class: 'btn-primary stroke-icon travel-primary', href: `/kept.html#${key}` }, icon('play'), l.watchShort), quiet(l.remove, () => remove(key)), hint(l.done));
    if (key && live.has(key)) return box(savingBar(key, entry || {}), quiet(l.pause, () => pause(key)), hint(l.saveHint));
    const safari = iosTab() && warn(l.iosTab);
    if (item?.state === 'failed') return '';
    if (['making', 'queued', 'waiting'].includes(item?.state)) {
      return asked.has(key) ? safari || '' : box(primary('download', l.whenReady, () => { request(item, options); redraw(); }), safari);
    }
    if (queue.has(key)) return box(bar(0, turn(key)), quiet(l.stop, () => { forget(key); redraw(); }), hint(l.saveHint));
    const ready = item?.state === 'ready' && item.key;
    const label = ready && entry?.have ? l.goShort(percent(entry)) : count ? l.season(count) : `${l.saveShort} · ${height}p`;
    return box(primary('download', label, (e) => { e.currentTarget.disabled = true; if (ready) start(item, options); else make(); }),
      entry && quiet(l.remove, () => remove(key)), hint(ready ? l.saveHint : away ? l.waitHint : l.makeHint), safari);
  }
  // Under the progress of a copy that will be saved by itself.
  const progressHint = (item) => (usable() && asked.has(requestKey(item)) ? (item.kind === 'wait' ? L().waitHint : L().makingHint) : '');
  // Under the title: what this is for. Without the storage it needs (a private window), why there's only the file.
  const lead = () => (!on() ? '' : usable() ? h('p', { class: 'travel-lead' }, L().title, ' ', h('span', { class: 'travel-size-rec' }, L().beta)) : hint(L().unsupported));
  const words = () => L();
  const listHint = (items = []) => (!usable() ? '' : iosTab() ? warn(L().iosTab) : saving() ? warn(L().stayList) : hint(items.length && items.every((i) => all()[i.key]?.done) ? L().done : L().list));
  const saving = () => live.size + queue.size > 0;
  // The line under Offline downloads in You.
  function summary(items) {
    const l = L(), saved = all(), ready = usable() ? items.filter((i) => i.state === 'ready' && i.key && !saved[i.key]?.done).length : 0;
    return saving() ? l.savingNow : [count() && l.nSaved(count()), ready && l.nReady(ready)].filter(Boolean).join(' · ') || l.none;
  }
  const watchLink = (key) => h('a', { class: 'chip travel-get travel-save', href: `/kept.html#${key}` }, icon('play'), L().watchShort);
  const savingBar = (key, entry) => { const p = percent(entry); return bar(p, live.get(key).waiting ? L().waiting(p) : L().saving(p, timeLeft(key, entry)), key); };
  // Saved on this device while the server has no copy of it any more (they go after a week): watch it, or free the space.
  function savedList(items) {
    if (!on() || !supported()) return '';
    const listed = new Set(items.map((i) => i.key)), list = Object.entries(all()).filter(([key, e]) => e.done && !listed.has(key));
    if (!list.length) return '';
    return h('section', { class: 'travel-saved' }, h('h3', {}, L().savedTitle), h('ul', { class: 'rows travel-list' }, list.map(([key, e]) => h('li', { class: 'row travel-row' },
      h('div', { class: 'row-text' }, titleLines({ ...e, key }), h('div', { class: 'row-meta' }, h('span', {}, fmtBytes(e.size || 0)))),
      h('div', { class: 'row-actions' }, watchLink(key), h('button', { type: 'button', class: 'cast-btn del-btn', title: L().remove, 'aria-label': L().removeOf(e.title || ''), onclick: () => remove(key) }, icon('trash')))))));
  }
  // The line across the app when the connection goes while Lilin is open (app.js): the way to what's saved.
  const count = () => Object.values(all()).filter((e) => e.done).length;
  const offlineLine = () => h('a', { class: 'offline-line', href: '/kept.html', role: 'status' }, h('span', {}, L().bar(count())), h('b', {}, L().watchShort));
  // iPhone keeps Safari's storage apart from the Home Screen app's: saved in the wrong one, it's nowhere to be found.
  const iosTab = () => (/iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.maxTouchPoints > 1 && /Macintosh/.test(nav.userAgent || '')))
    && !nav.standalone && !env.matchMedia?.('(display-mode: standalone)').matches;

  return { on, usable, quality, local, badge, choice, progressHint, lead, words, listHint, savedList, count, offlineLine, wanted, requestKey, titleLines, start, remove, sync, sendPlaces, row, request, waiting, saving, summary, forget, status };
}
