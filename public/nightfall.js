// nightfall: a one-off scene in the player for one account, armed on the server (src/nightfall.js). At a random point
// of a film or episode the picture breaks up, the sound winds down like a dying tape and it all goes black. Something
// laughs, looks in from the edge of the screen, says a line and is gone. Then the film comes back a few seconds before
// where it left off. Plays once: the page reports it to the server as it starts, which disarms it everywhere.
// No fast flashing anywhere: the shake is a slow drift and the grain stays faint.
const WATCH_MIN_S = 6 * 60, WATCH_MAX_S = 20 * 60; // it comes after this much watching in one sitting
const DECAY_MS = 5200;
const GRAIN = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .9 0"/></filter><rect width="240" height="240" filter="url(#n)"/></svg>')}")`;

class Stopped extends Error {}

const CSS = `
.nf { position: absolute; inset: 0; z-index: 2147483000; overflow: hidden; pointer-events: auto; cursor: none; }
.player.is-nightfall .player-controls, .player.is-nightfall .pause-card, .player.is-nightfall .hold-pill { opacity: 0 !important; pointer-events: none !important; }
.player.is-nightfall { cursor: none; }
.nf-pix { position: absolute; inset: 0; width: 100%; height: 100%; image-rendering: pixelated; opacity: 0; background: #000; }
.nf-grain { position: absolute; inset: -10%; opacity: 0; mix-blend-mode: overlay; }
.nf-veil { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity .35s ease-in; }
.nf-veil.is-on { opacity: 1; }
.nf-veil.is-leaving { opacity: 0; transition: opacity 1.3s ease-out; }
.nf-face { position: absolute; right: 0; top: 50%; height: min(82vh, 74vw); width: auto; transform-origin: 100% 50%;
  transform: translate(104%, -50%) rotate(-15deg); filter: brightness(.45) contrast(1.2) blur(.6px);
  transition: transform 3.2s cubic-bezier(.35, 0, .2, 1), filter 3.2s ease; will-change: transform; }
.nf-face.is-in { transform: translate(50%, -50%) rotate(-11deg); filter: brightness(.6) contrast(1.2) blur(.3px); }
.nf-face.is-close { transform: translate(40%, -53%) rotate(-7deg) scale(1.1); filter: brightness(.78) contrast(1.25);
  transition-duration: 3.4s; }
.nf-face.is-out { transform: translate(104%, -50%) rotate(-15deg); transition: transform .2s cubic-bezier(.6, 0, .9, .4); }
`;
let styled = false;
function style(doc = globalThis.document) {
  if (styled) return;
  styled = true;
  const el = doc.createElement('style');
  el.textContent = CSS;
  doc.head.append(el);
}

// deps: host (the player, gets .is-nightfall), video, armed() → the server armed it for this person, can() → nothing
// else owns the player right now (ready, not live, no room, no menu…), played() → tell the server it started.
export function createNightfall({ h, host, video, armed, can, played, who = () => null, assets = '/fx/',
  win = globalThis.window, doc = globalThis.document }) {
  const target = WATCH_MIN_S + Math.random() * (WATCH_MAX_S - WATCH_MIN_S);
  let watched = 0, lastT = null, running = false, done = false, stopped = false;
  let chuckle = null, line = null, face = null, ctx = null, unlocked = false;
  const timers = new Set(), cleanups = [];

  function load() {
    if (chuckle) return;
    chuckle = new Audio();
    line = new Audio();
    // Fetched whole and played from memory: Safari won't play sound from a server that answers without byte ranges.
    // The line can name the person: fx/line-<userId>.mp3 when there is one, else the shared fx/line.mp3.
    const id = who();
    for (const [a, names] of [[chuckle, ['chuckle']], [line, [id != null && `line-${id}`, 'line'].filter(Boolean)]]) {
      a.preload = 'auto';
      a.src = `${assets}${names[names.length - 1]}.mp3`;
      const tryNext = (i) => {
        if (i >= names.length) return;
        fetch(`${assets}${names[i]}.mp3`).then((r) => (r.ok ? r.blob() : null))
          .then((b) => { if (b) { if (a.paused) a.src = URL.createObjectURL(b); } else tryNext(i + 1); }).catch(() => tryNext(i + 1));
      };
      tryNext(0);
    }
    face = new Image();
    face.src = `${assets}peek.webp`;
    const AC = win.AudioContext || win.webkitAudioContext;
    try { ctx = AC ? new AC() : null; } catch { ctx = null; }
  }
  // Phones only let a page start sound inside a tap: the first tap or key in the player unlocks both clips quietly.
  function unlock() {
    if (unlocked || !armed()) return;
    load();
    unlocked = true;
    for (const a of [chuckle, line]) {
      a.muted = true;
      const p = a.play();
      const back = () => { a.pause(); a.currentTime = 0; a.muted = false; };
      if (p?.then) p.then(back, () => { a.muted = false; }); else back();
    }
    ctx?.resume?.()?.catch?.(() => {});
  }
  host.addEventListener('pointerdown', unlock, true);
  host.addEventListener('keydown', unlock, true);

  video.addEventListener('seeking', () => { lastT = null; });
  video.addEventListener('emptied', () => { lastT = null; watched = 0; stop(); });
  video.addEventListener('timeupdate', () => {
    if (done || running || video.paused) return;
    const t = video.currentTime;
    if (lastT != null && t > lastT && t - lastT < 2) watched += t - lastT;
    lastT = t;
    if (!armed()) return;
    if (watched > 60) load(); // fetch the pieces well before they're needed
    const left = Number.isFinite(video.duration) ? video.duration - t : Infinity;
    if (watched >= target && t > 90 && left > 240 && !doc.hidden && can()) run().catch(() => {});
  });

  const wait = (ms) => new Promise((resolve, reject) => {
    if (stopped) return reject(new Stopped());
    const id = setTimeout(() => { timers.delete(id); stopped ? reject(new Stopped()) : resolve(); }, ms);
    timers.add(id);
  });
  const until = (a, maxMs) => new Promise((resolve) => {
    const id = setTimeout(resolve, maxMs);
    a.addEventListener('ended', () => { clearTimeout(id); resolve(); }, { once: true });
  });
  const sound = (a, volume) => {
    if (!a || !volume) return;
    a.currentTime = 0; a.volume = Math.min(1, volume); a.muted = false;
    a.play()?.catch?.(() => {});
  };

  // Crackle and a low hum, made here: no extra files and they follow the player's volume.
  function noise(loud) {
    if (!ctx || !loud) return null;
    ctx.resume?.()?.catch?.(() => {});
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.35 + (Math.random() < 0.0009 ? (Math.random() * 2 - 1) * 3 : 0);
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 2400; band.Q.value = 0.6;
    const crackle = ctx.createGain(); crackle.gain.value = 0;
    src.connect(band).connect(crackle).connect(ctx.destination);
    const hum = ctx.createGain(); hum.gain.value = 0; hum.connect(ctx.destination);
    const oscs = [38, 41.5, 57].map((f) => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(hum); o.start(); return o; });
    src.start();
    const at = (g, v, s) => { const n = ctx.currentTime; g.gain.cancelScheduledValues(n); g.gain.setValueAtTime(g.gain.value, n); g.gain.linearRampToValueAtTime(v, n + s); };
    return {
      crackle: (v, s = 0.05) => at(crackle, v * loud, s),
      hum: (v, s = 0.05) => at(hum, v * loud, s),
      end() { try { src.stop(); oscs.forEach((o) => o.stop()); } catch { /* already stopped */ } crackle.disconnect(); hum.disconnect(); },
    };
  }

  async function run() {
    running = true; done = true; stopped = false;
    played();
    load();
    style();
    const from = video.currentTime, rate = video.playbackRate, volume = video.volume;
    const pitchKeys = ['preservesPitch', 'webkitPreservesPitch', 'mozPreservesPitch'].filter((k) => k in video);
    const loud = video.muted ? 0 : volume;
    const pix = h('canvas', { class: 'nf-pix' });
    const grain = h('div', { class: 'nf-grain' });
    const veil = h('div', { class: 'nf-veil' });
    const peek = h('img', { class: 'nf-face', src: face.src, alt: '', decoding: 'async' });
    const layer = h('div', { class: 'nf', 'aria-hidden': 'true' }, pix, grain, veil, peek);
    grain.style.backgroundImage = GRAIN;
    const eat = (e) => { if (e.key !== 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); } };
    win.addEventListener('keydown', eat, true);
    win.addEventListener('keyup', eat, true);
    let frame = 0, fx = null;
    const restore = () => {
      cancelAnimationFrame(frame);
      for (const id of timers) clearTimeout(id);
      timers.clear();
      fx?.end();
      for (const a of [chuckle, line]) a?.pause();
      win.removeEventListener('keydown', eat, true);
      win.removeEventListener('keyup', eat, true);
      video.style.filter = video.style.translate = '';
      for (const k of pitchKeys) video[k] = true;
      video.playbackRate = rate;
      video.volume = volume;
      host.classList.remove('is-nightfall');
    };
    cleanups.push(() => { restore(); layer.remove(); });
    host.classList.add('is-nightfall');
    host.append(layer);
    try {
      // 1. The picture and sound fall apart.
      fx = noise(loud);
      fx?.crackle(0.22, DECAY_MS / 1000);
      for (const k of pitchKeys) video[k] = false;
      const g = pix.getContext('2d');
      let drawOk = true, lastTick = 0;
      const t0 = performance.now();
      await new Promise((resolve) => {
        const step = (now) => {
          if (stopped) return resolve();
          const p = Math.min(1, (now - t0) / DECAY_MS), e = p * p;
          const look = `blur(${(e * 3).toFixed(2)}px) contrast(${(1 + e * 0.8).toFixed(2)}) saturate(${(1 - e * 0.8).toFixed(2)}) brightness(${(1 - e * 0.55).toFixed(2)}) sepia(${(e * 0.35).toFixed(2)})`;
          video.style.filter = look;
          if (now - lastTick > 110) { // ~9 updates a second: a drift and a warble, never a flash
            lastTick = now;
            const shake = e * 9;
            const nudge = `${((Math.random() - 0.5) * shake).toFixed(1)}px ${((Math.random() - 0.5) * shake * 0.3).toFixed(1)}px`;
            video.style.translate = nudge;
            pix.style.translate = nudge;
            grain.style.backgroundPosition = `${Math.random() * 240 | 0}px ${Math.random() * 240 | 0}px`;
            video.playbackRate = Math.max(0.45, (1 - e * 0.55) * (1 + Math.sin(now / 130) * 0.05 * e));
            video.volume = volume * (1 - e * 0.5);
          }
          grain.style.opacity = (e * 0.22).toFixed(3);
          // Blocks grow from crisp to huge: the picture is drawn small and scaled up without smoothing.
          if (drawOk && p > 0.12) {
            const block = 2 + ((p - 0.12) / 0.88) ** 2 * 44;
            const W = host.clientWidth, H = host.clientHeight, vw = video.videoWidth || 16, vh = video.videoHeight || 9;
            const s = Math.min(W / vw, H / vh), cw = Math.max(1, Math.round(W / block)), ch = Math.max(1, Math.round(H / block));
            if (pix.width !== cw || pix.height !== ch) { pix.width = cw; pix.height = ch; }
            const dw = (vw * s) / block, dh = (vh * s) / block;
            try {
              g.fillStyle = '#000'; g.fillRect(0, 0, cw, ch);
              g.drawImage(video, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
              pix.style.filter = look;
              pix.style.opacity = '1';
            } catch { drawOk = false; pix.style.opacity = '0'; }
          }
          if (p >= 1) return resolve();
          frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      });
      // 2. Black, and silence.
      veil.classList.add('is-on');
      await wait(380);
      fx?.crackle(0, 0.03);
      video.pause();
      video.playbackRate = rate;
      pix.style.opacity = '0';
      await wait(1900);
      fx?.hum(0.16, 2.2);
      await wait(1100);
      // 3. A chuckle, and something looks in from the edge.
      sound(chuckle, loud * 0.95);
      await wait(900);
      peek.classList.add('is-in');
      await Promise.race([until(chuckle, 6500), wait(6500)]);
      // 4. It leans closer and says its line, then it's gone.
      await wait(350);
      sound(line, loud);
      peek.classList.add('is-close');
      await wait(3500);
      peek.classList.add('is-out');
      fx?.hum(0, 0.08);
      await wait(1600);
      // 5. Back to the film, a little before where it stopped.
      restore();
      video.currentTime = Math.max(0, from - 3);
      peek.remove();
      veil.classList.add('is-leaving');
      video.play()?.catch?.(() => {});
      await new Promise((r) => setTimeout(r, 1400));
      layer.remove();
    } catch (e) {
      if (!(e instanceof Stopped)) throw e;
    } finally {
      cleanups.splice(0).forEach((f) => f());
      running = false;
    }
  }

  // The player closed mid-scene: put everything back at once.
  function stop() {
    if (!running) return;
    stopped = true;
    cleanups.splice(0).forEach((f) => f());
    running = false;
  }

  return { active: () => running, stop };
}
