// Play now in the player: a video that is still downloading, streamed live by the server (partial-stream.js
// there). The stream is HLS: Safari plays it itself, other browsers through hls.js, loaded only when needed.
// When the video has to stop and wait for the download, a popup says why and what to do about it.
import { T } from './i18n.js';

// When the buffering popup may show. No DOM here, so it can be tested on its own.
export class BufferNotice {
  constructor({ delay = 2500, startDelay = 8000, snooze = 5 * 60_000 } = {}) {
    Object.assign(this, { delay, startDelay, snooze, started: false, snoozedUntil: 0 });
  }
  // The first pieces take a few seconds on any video, so the wait before the first frame gets longer.
  wait() { return this.started ? this.delay : this.startDelay; }
  allowed(now = Date.now()) { return now >= this.snoozedUntil; }
  playing() { this.started = true; }
  dismiss(now = Date.now()) { this.snoozedUntil = now + this.snooze; }
}

// A stall in the middle of a video: hold the picture until there's a useful amount buffered, instead of playing
// each piece the moment it arrives and stopping again (4 s of video, a freeze, 4 s of video...). Stalls close
// together mean the download is behind, so each one waits for more. No DOM here either.
export class RebufferHold {
  constructor({ goals = [8, 16, 32], floor = 4, maxHoldMs = 30_000, memoryMs = 90_000 } = {}) {
    Object.assign(this, { goals, floor, maxHoldMs, memoryMs, step: -1, since: null, lastEnd: -Infinity });
  }
  get holding() { return this.since != null; }
  get goal() { return this.goals[Math.max(0, this.step)]; }
  begin(now = Date.now()) {
    this.step = now - this.lastEnd < this.memoryMs ? Math.min(this.step + 1, this.goals.length - 1) : 0;
    this.since = now;
  }
  // `ahead` = seconds buffered past the playhead, `left` = seconds until the end of the video.
  ready(ahead, left = Infinity, now = Date.now()) {
    if (ahead >= this.goal || ahead + 0.5 >= left) return true;
    return now - this.since >= this.maxHoldMs && ahead >= this.floor;
  }
  end(now = Date.now()) { this.since = null; this.lastEnd = now; }
}

export function fmtEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return T('{0} min', minutes);
  return T('{0} h {1} min', Math.floor(minutes / 60), minutes % 60);
}

export function progressLine(status) {
  const pct = Math.floor((status?.progress || 0) * 100);
  if (status?.paused) return T('{0}% downloaded · paused', pct);
  if (Number.isFinite(status?.eta) && status.eta < 60) return T('{0}% downloaded · less than a minute left', pct);
  const eta = fmtEta(status?.eta);
  return eta ? T('{0}% downloaded · about {1} left', pct, eta) : T('{0}% downloaded · waiting for sources', pct);
}

// Just the time left, for the buffering popup's readout (its percentage is shown beside it).
export function etaLine(status) {
  if (status?.paused) return T('Paused');
  if (Number.isFinite(status?.eta) && status.eta < 60) return T('{0} left', T('{0} s', Math.max(1, Math.round(status.eta))));
  const eta = fmtEta(status?.eta);
  return eta ? T('{0} left', eta) : progressLine(status);
}

// Before playback starts: progress toward the start it needs (not the whole file).
export function startLine(status) {
  if (status?.paused) return T('download paused');
  if (!Number.isFinite(status?.startProgress)) return progressLine(status);
  const pct = Math.min(99, Math.floor(status.startProgress * 100));
  const eta = status.startEta;
  if (!Number.isFinite(eta)) return T('{0}% · waiting for sources', pct);
  return eta < 5 ? T('{0}% · almost there', pct) : T('{0}% · about {1} to go', pct, eta < 60 ? T('{0} s', eta) : fmtEta(eta));
}

// Past the download's reach? Then the wait lasts until the download gets there.
export const pastDownloaded = (time, status) => Boolean(status?.duration) && time > (status.inOrder || 0) * status.duration + 5;

// The buffering popup's readout: a clock for "you" (where the picture waits) and two signal lines (PHASE LOCK draws them;
// other skins hide the block).
export function clock(seconds) {
  const t = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
// A smooth sine trace one period wider on each side than the 600-wide box, so sliding it by one period loops.
export function wavePath(period, amp, mid = 60, width = 600) {
  const pts = [];
  for (let x = -period; x <= width + period; x += 5) pts.push(`${x} ${(mid - amp * Math.sin((x / period) * Math.PI * 2)).toFixed(1)}`);
  return `M${pts.join(' L')}`;
}

let hlsLoading = null;
export function loadHls() {
  hlsLoading ||= new Promise((resolve, reject) => {
    if (window.Hls) { resolve(window.Hls); return; }
    const script = document.createElement('script');
    script.src = '/vendor/hls.light.min.js';
    script.onload = () => resolve(window.Hls);
    script.onerror = () => { hlsLoading = null; reject(new Error('hls.js')); };
    document.head.append(script);
  });
  return hlsLoading;
}

// A piece can be minutes away when the download has to catch up, so nothing here may count that as a failure.
const HLS_CONFIG = {
  maxBufferLength: 30, maxMaxBufferLength: 120, backBufferLength: 60, startFragPrefetch: false,
  fragLoadPolicy: { default: { maxTimeToFirstByteMs: 30 * 60_000, maxLoadTimeMs: 60 * 60_000,
    timeoutRetry: { maxNumRetry: 20, retryDelayMs: 1000, maxRetryDelayMs: 5000 },
    errorRetry: { maxNumRetry: 60, retryDelayMs: 2000, maxRetryDelayMs: 8000 } } },
  manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 60_000, maxLoadTimeMs: 90_000,
    timeoutRetry: { maxNumRetry: 5, retryDelayMs: 1000, maxRetryDelayMs: 5000 },
    errorRetry: { maxNumRetry: 10, retryDelayMs: 2000, maxRetryDelayMs: 8000 } } },
};
const NATIVE_RETRIES = 40;
// What to do when hls.js has given up on a piece (each round already retried for minutes): a link older than its
// 12 hours (a tab left paused overnight) gets a fresh one, a download that's gone or refused ends playback, and
// anything else is tried a few more rounds. Retrying all of these forever only kept the spinner up.
export const NETWORK_ROUNDS = 5;
export function networkVerdict(code, rounds) {
  if (code === 410) return 'relink';
  if (code === 403 || code === 404) return 'stop';
  return rounds < NETWORK_ROUNDS ? 'retry' : 'stop';
}
// What to do about an hls.js error: 'ignore' (hls.js is still on it), 'retry', 'relink', 'stop' or 'media'.
// An answer that can't change by asking again (expired link, download gone, refused) is acted on the first time:
// with one quality and nothing to fall back on, hls.js keeps asking for such a piece for the whole retry policy
// (61 requests over 8 minutes here) before it calls the error fatal, and the viewer sat on a spinner that long.
export function hlsErrorVerdict({ fatal, network, media, code }, rounds) {
  if (network && (code === 410 || code === 403 || code === 404)) return networkVerdict(code, rounds);
  if (!fatal) return 'ignore';
  if (network) return networkVerdict(code, rounds);
  return media ? 'media' : 'stop';
}
const STATUS_MS = 3000;
const OPEN_MS = 1500;
const HOLD_TICK_MS = 500;
const HOLD_POPUP_MS = 10_000; // a short hold is explained well enough by the spinner

const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

// ctx: video, playerEl, seekEl, api, $, isCurrent(session), setSource(url, session, onMetadata),
// setHlsSource(hls, url, session, onMetadata), onMetadata(session), setSpinner(on), showNote(text), hideNote(),
// casting() (optional): a TV plays the picture. showError(text, { gone }), fullItem(libraryId), switchToFull(item, { audioLanguage }), leave(), toast(text), starting(status, ready) (optional),
// fullPlays(libraryId) (optional): resolves true once the finished file plays here as it is (its sound converted).
// In Watch Together: room() = the WatchSession (or null); the room starts playback, not this.
// The room then decides when everyone plays and waits (the server holds it for the download), so the hold and
// the buffering popup here stay out of it, and only the host is offered full quality: it switches the whole room.
export async function playPartial(session, ctx) {
  const { video, playerEl, seekEl, api, $ } = ctx;
  const signal = session.abort.signal;
  const query = `id=${encodeURIComponent(session.key)}`;
  const room = () => ctx.room?.() || null;
  const popup = $('#part-popup');
  const notice = new BufferNotice();
  const hold = new RebufferHold();
  let holdTimer = null, holdRate = 1;
  let popupKind = null, bufferTimer = null, buffering = false, statusTimer = null, fullOffered = false;
  let finishedId = null; // the finished file in this person's library, once the download is done
  let fullReady = null; // ...once it also plays here as it is (offered in the popup)
  session.part = null;

  const hidePopup = () => {
    popup.hidden = true;
    popupKind = null;
    playerEl.classList.remove('has-part-popup');
  };
  const paintStatus = (status) => {
    session.part = status;
    seekEl.style.setProperty('--dl', `${Math.max(0, Math.min(1, status.inOrder || 0)) * 100}%`);
    $('#seek-downloaded').hidden = false;
    if (popupKind === 'buffer') paintSync(status);
  };
  // Where the picture waits against how much has downloaded (the bar's fill and its marker).
  const paintSync = (status) => {
    const pct = Math.floor((status?.progress || 0) * 100);
    const duration = Number(status?.duration) || (Number.isFinite(video.duration) ? video.duration : 0);
    const at = duration ? Math.max(0, Math.min(1, video.currentTime / duration)) : 0;
    const bar = $('#part-popup-bar');
    bar.style.setProperty('--p', `${pct}%`);
    bar.style.setProperty('--at', `${(at * 100).toFixed(2)}%`);
    $('#part-popup-progress').textContent = progressLine(status);
    $('#pps-at').textContent = clock(video.currentTime);
    $('#pps-pct').textContent = `${pct}%`;
    $('#pps-eta').textContent = etaLine(status);
  };
  const showBufferPopup = () => {
    if (!ctx.isCurrent(session) || popupKind || room()) return;
    popupKind = 'buffer';
    const ahead = pastDownloaded(video.currentTime, session.part);
    // With playhead helping (src/playhead.js), a part past the download is fetched first, not waited for.
    const fetching = ahead && session.part?.assisted;
    $('#part-popup-label').textContent = T('Buffering');
    $('#part-popup-title').textContent = fetching ? T('Fetching this part') : ahead ? T('This part hasn’t downloaded yet') : T('This video is still downloading');
    $('#part-popup-body').textContent = fetching
      ? T('This part is being fetched first, so it plays in a moment. The rest keeps downloading in the background.')
      : ahead
        ? T('It will play when the download gets here. If you want it to stop buffering and play in full quality, wait for the download to finish.')
        : T('It’s playing while it downloads, so it has to stop now and then to catch up. If you want it to stop buffering and play in full quality, wait for the download to finish.');
    $('#part-popup-bar').hidden = false;
    $('#part-popup-progress').hidden = false;
    $('#part-popup-sync').hidden = false;
    $('#pps-you-label').textContent = T('You');
    $('#pps-dl-label').textContent = T('Downloaded');
    const waves = popup.querySelectorAll('.pps-w');
    if (waves.length === 2 && !waves[0].getAttribute('d')) { waves[0].setAttribute('d', wavePath(150, 34)); waves[1].setAttribute('d', wavePath(96, 24)); }
    paintSync(session.part);
    const primary = $('#part-popup-primary'), secondary = $('#part-popup-secondary');
    primary.textContent = T('Keep waiting');
    secondary.textContent = T('Watch it later');
    primary.onclick = () => { notice.dismiss(); hidePopup(); };
    secondary.onclick = () => { hidePopup(); ctx.leave(); ctx.toast(T('It keeps getting ready. Press Play again any time.')); };
    popup.hidden = false;
    playerEl.classList.add('has-part-popup');
  };
  const showFullPopup = (item) => {
    if (!ctx.isCurrent(session)) return;
    hidePopup();
    popupKind = 'full';
    $('#part-popup-label').textContent = T('Download finished');
    $('#part-popup-title').textContent = T('Full quality is ready');
    $('#part-popup-body').textContent = T('Switch now to carry on from this spot in full quality, with subtitles and every audio track.');
    $('#part-popup-bar').hidden = true;
    $('#part-popup-progress').hidden = true;
    $('#part-popup-sync').hidden = true;
    const primary = $('#part-popup-primary'), secondary = $('#part-popup-secondary');
    primary.textContent = T('Switch now');
    secondary.textContent = T('Keep watching');
    primary.onclick = () => {
      hidePopup();
      const party = room();
      if (party) party.switchToFull().catch((e) => ctx.toast(e.message));
      else ctx.switchToFull(item);
    };
    secondary.onclick = hidePopup;
    popup.hidden = false;
    playerEl.classList.add('has-part-popup');
  };

  const bufferedAhead = () => {
    const at = video.currentTime, ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= at + 0.3 && at < ranges.end(i)) return ranges.end(i) - at;
    return 0;
  };
  // Playback rate 0 stops the picture without counting as paused to the controls, and hls.js leaves it alone.
  const releaseHold = () => {
    if (!hold.holding) return;
    clearInterval(holdTimer);
    hold.end();
    if (video.playbackRate === 0) video.playbackRate = holdRate;
    ctx.setSpinner(false);
  };
  const beginHold = () => {
    // Safari's own HLS keeps its behaviour; the first frame and seeks have their own waits.
    if (hold.holding || room() || !session.hlsPlayer || !notice.started || video.seeking || video.paused || video.ended) return;
    holdRate = video.playbackRate || 1;
    hold.begin();
    video.playbackRate = 0;
    holdTimer = setInterval(() => {
      if (!ctx.isCurrent(session) || room()) { releaseHold(); return; }
      const left = Number.isFinite(video.duration) ? video.duration - video.currentTime : Infinity;
      if (!hold.ready(bufferedAhead(), left)) { ctx.setSpinner(true); return; }
      buffering = false;
      clearTimeout(bufferTimer);
      releaseHold();
      if (popupKind === 'buffer') hidePopup();
    }, HOLD_TICK_MS);
  };

  const stalled = () => hold.holding || (!video.paused && !video.ended && (video.seeking || video.readyState < 3));
  const onStalled = () => {
    buffering = true;
    clearTimeout(bufferTimer);
    bufferTimer = setTimeout(() => { if (buffering && stalled() && notice.allowed() && !session.part?.done) showBufferPopup(); }, hold.holding ? HOLD_POPUP_MS : notice.wait());
  };
  const onWaiting = () => {
    // The download has finished and its file plays here: a stall on the live stream switches to that file at the same
    // spot instead of holding. steake 12-13 (Samsung TV): 30 s frozen behind the "Full quality is ready" popup until
    // she pressed Switch now; the finished file then played without a stall.
    // Not while a TV plays it: loading another file drops AirPlay (ebi 12-25).
    if (fullReady && !ctx.casting?.() && !room() && notice.started && ctx.isCurrent(session) && !signal.aborted) {
      const item = fullReady;
      fullReady = null;
      hidePopup();
      ctx.switchToFull(item);
      return;
    }
    if (bufferedAhead() < 1) beginHold();
    onStalled();
  };
  const onPlaying = () => {
    if (hold.holding) return; // data arrived, but the hold decides when the picture moves again
    buffering = false;
    notice.playing();
    clearTimeout(bufferTimer);
    if (popupKind === 'buffer') hidePopup();
  };
  const onPause = () => { buffering = false; clearTimeout(bufferTimer); releaseHold(); };
  const events = [['waiting', onWaiting], ['stalled', onStalled], ['playing', onPlaying], ['pause', onPause], ['seeking', releaseHold]];

  const pollStatus = async () => {
    if (signal.aborted) return;
    try {
      const party = room();
      const status = party ? await party.partStatus(signal) : await api(`/api/part/status?${query}`, { signal });
      if (!ctx.isCurrent(session)) return;
      paintStatus(status);
      if (status.done && status.libraryId && !party) finishedId = status.libraryId;
      // On a TV the offer waits until the picture is back here: switching would drop the TV.
      if (status.done && status.libraryId && !fullOffered && !ctx.casting?.() && (!party || party.isHost)) {
        // A guest may not have it in their library: the room's switch doesn't need that.
        const item = party ? { id: status.libraryId } : ctx.fullItem(status.libraryId);
        // Not before the file plays here as it is: a sound track this browser can't play (Dolby Digital Plus) gets a
        // stereo copy first, and switching before that only trades a playing stream for a wait.
        if (item && (!ctx.fullPlays || await ctx.fullPlays(status.libraryId)) && ctx.isCurrent(session) && !signal.aborted) {
          fullOffered = true; fullReady = item; showFullPopup(item);
        }
      }
    } catch { /* the next round asks again */ }
    if (!signal.aborted) statusTimer = setTimeout(pollStatus, STATUS_MS);
  };

  signal.addEventListener('abort', () => {
    releaseHold();
    clearTimeout(bufferTimer);
    clearTimeout(statusTimer);
    for (const [name, fn] of events) video.removeEventListener(name, fn);
    video.removeEventListener('error', onNativeError);
    session.hlsPlayer?.destroy();
    hidePopup();
    $('#seek-downloaded').hidden = true;
    seekEl.style.setProperty('--dl', '0%');
    ctx.hideNote();
  }, { once: true });

  // gone: the download itself was removed (404/410); the app then looks for another copy of the same title first.
  const cantKeepPlaying = (message = T('This video can’t keep playing right now. Press Play again in a few minutes.'), { gone = false } = {}) => {
    ctx.setSpinner(false);
    ctx.showError(message, { gone: gone && !room() });
  };
  // A new signed link for the stream being played (same audio track); null when it isn't ready. Throws when the
  // download is gone.
  let currentAudio = null, burned = null; // burned: the subtitles drawn into the picture for a TV (partLink)
  const burnQuery = (lang = burned) => (lang ? `&sub=${encodeURIComponent(lang)}` : '');
  const freshLink = async () => {
    const party = room();
    const link = await api(party ? `${party.base}/play-link?clientId=${encodeURIComponent(party.clientId)}`
      : `/api/part/open?${query}${currentAudio != null ? `&audio=${currentAudio}` : ''}${burnQuery()}`, { signal });
    return link?.ready ? link.url : null;
  };

  // Safari gives up on a piece that takes too long: start that spot again until the download has it. The count
  // starts over once playback has got on (a slow download stalls now and then across a whole film), and each try
  // asks for a fresh link, so one that expired or a download that's gone doesn't keep failing.
  let nativeRetries = 0, sourceUrl = null, nativeLastTime = 0;
  function onNativeError() {
    if (!ctx.isCurrent(session) || session.hlsPlayer || !sourceUrl) return;
    if ((video.currentTime || 0) > nativeLastTime + 30) nativeRetries = 0;
    if (++nativeRetries > NATIVE_RETRIES) { cantKeepPlaying(); return; }
    nativeLastTime = video.currentTime || nativeLastTime;
    setTimeout(async () => {
      if (!ctx.isCurrent(session)) return;
      let url = sourceUrl;
      try { url = (await freshLink()) || sourceUrl; } catch (error) {
        if (signal.aborted || !ctx.isCurrent(session)) return;
        if (error.status === 403 || error.status === 404) { cantKeepPlaying(error.message, { gone: error.status === 404 }); return; }
      }
      if (signal.aborted || !ctx.isCurrent(session)) return;
      sourceUrl = url;
      ctx.setSource(url, session, () => { video.currentTime = nativeLastTime; video.play().catch(() => {}); });
    }, 3000);
  }

  // The download has to bring the start (and end) of the file first.
  let opened;
  ctx.milestone?.('open');
  ctx.showNote(T('Getting the start of the video from the download…'));
  try {
    for (;;) {
      const party = room();
      opened = await api(party ? `${party.base}/play-link?clientId=${encodeURIComponent(party.clientId)}` : `/api/part/open?${query}`, { signal });
      if (!ctx.isCurrent(session)) return;
      if (opened.status?.inOrder > 0) ctx.milestone?.('bytes');
      if (opened.status?.probed) ctx.milestone?.('probe');
      if (opened.ready) ctx.milestone?.('lead');
      paintStatus(opened.status);
      ctx.starting?.(opened.status, opened.ready); // Getting it ready (getting-ready.js) words it while it's up
      if (opened.ready) break;
      ctx.showNote(`${T('Getting the start of the video from the download…')} ${startLine(opened.status)}`);
      await sleep(OPEN_MS, signal);
      if (signal.aborted) return;
    }
  } catch (error) {
    if (signal.aborted || !ctx.isCurrent(session)) return;
    ctx.hideNote();
    ctx.setSpinner(false);
    ctx.showError(error.message, { gone: (error.status === 404 || error.status === 410) && !room() });
    return;
  }
  ctx.hideNote();
  session.sourceHeight = opened.sourceHeight;
  for (const [name, fn] of events) video.addEventListener(name, fn);
  statusTimer = setTimeout(pollStatus, STATUS_MS);
  const onMetadata = () => ctx.onMetadata(session);
  const appleHls = Boolean(video.canPlayType('application/vnd.apple.mpegurl')) && 'webkitShowPlaybackTargetPicker' in video;
  let Hls = null;
  if (!appleHls) Hls = await loadHls().catch(() => null);
  if (signal.aborted || !ctx.isCurrent(session)) return;
  if (!Hls?.isSupported() && !video.canPlayType('application/vnd.apple.mpegurl')) {
    ctx.setSpinner(false);
    ctx.showError(T('This browser can’t play a video that’s still on its way. Try again in a while, or in another browser.'));
    return;
  }
  // (Re)starts the stream: first with the link from open, then again on another audio track, from where it was.
  const attach = (url, after) => {
    sourceUrl = url;
    if (Hls?.isSupported()) {
      session.hlsPlayer?.destroy();
      const hls = new Hls(HLS_CONFIG);
      session.hlsPlayer = hls;
      let rounds = 0, settled = false;
      hls.on(Hls.Events.FRAG_LOADED, (_, data) => {
        rounds = 0;
        if (session.hlsPlayer === hls && Number.isInteger(data?.frag?.sn)) ctx.milestone?.('fragment');
      });
      hls.on(Hls.Events.ERROR, async (_, data) => {
        if (settled || !ctx.isCurrent(session) || session.hlsPlayer !== hls) return;
        const network = data.type === Hls.ErrorTypes.NETWORK_ERROR;
        const verdict = hlsErrorVerdict({ fatal: data.fatal, network, media: data.type === Hls.ErrorTypes.MEDIA_ERROR, code: data.response?.code }, network && data.fatal ? rounds++ : rounds);
        if (verdict === 'ignore') return;
        if (verdict === 'retry') { hls.startLoad(); return; }
        if (verdict === 'media') { hls.recoverMediaError(); return; }
        settled = true; // one answer per stream: the pieces being fetched side by side fail together
        hls.stopLoad();
        if (verdict === 'stop') {
          // The download finished and left while this played (and the server no longer has the stream): its
          // finished file is in the library, so that carries on from the same spot.
          // One last look first: the status poll may not have heard yet (it runs every few seconds).
          if (network && !room() && !finishedId) {
            try {
              const status = await api(`/api/part/status?${query}`, { signal });
              if (status?.done && status.libraryId) finishedId = status.libraryId;
            } catch { /* gone for good: the card below */ }
            if (signal.aborted || !ctx.isCurrent(session) || session.hlsPlayer !== hls) return;
          }
          const full = network && !room() && finishedId ? ctx.fullItem(finishedId) : null;
          if (full) { hidePopup(); ctx.switchToFull(full); return; }
          cantKeepPlaying();
          return;
        }
        let fresh = null;
        try { fresh = await freshLink(); } catch { /* gone: said below */ }
        if (signal.aborted || !ctx.isCurrent(session) || session.hlsPlayer !== hls) return;
        if (!fresh) { cantKeepPlaying(); return; }
        const at = video.currentTime || 0, playing = !video.paused;
        attach(fresh, () => { if (at > 1) video.currentTime = at; if (playing) video.play().catch(() => {}); });
      });
      ctx.setHlsSource(hls, url, session, after);
    } else {
      video.removeEventListener('error', onNativeError);
      video.addEventListener('error', onNativeError);
      ctx.setSource(url, session, after);
    }
  };
  currentAudio = opened.audio ?? null;
  // AirPlay can't show the page's own subtitles: the same stream with that language drawn in, or without again (null).
  // The app swaps the source itself, so the spot is kept like for a finished video.
  session.partLink = async (lang = null) => {
    const link = await api(`/api/part/open?${query}${currentAudio != null ? `&audio=${currentAudio}` : ''}${burnQuery(lang)}`, { signal });
    if (!link?.ready || (link.burned || null) !== lang) throw new Error(T('The subtitles can’t be sent to the TV right now.'));
    burned = lang;
    sourceUrl = link.url;
    return link;
  };
  attach(opened.url, onMetadata);
  // Several audio tracks (a dual-audio anime): the player's Audio menu. Picking one makes the live stream again with
  // that track and carries on at the same spot.
  // The download finished and left qBittorrent while it played: the live stream can't be made again, so the pick
  // goes to the finished file instead, from the same spot and on that language. false when there's none to go to.
  const toFull = (index) => {
    const item = finishedId && ctx.fullItem(finishedId);
    if (!item || room() || signal.aborted || !ctx.isCurrent(session)) return false;
    const language = opened.tracks.find((t) => t.index === index)?.language || null;
    hidePopup();
    ctx.switchToFull(item, { audioLanguage: language });
    return true;
  };
  if (!room() && opened.tracks?.length > 1) {
    ctx.partAudio?.(session, opened.tracks, opened.audio, async (index) => {
      let link;
      try {
        for (let tries = 0; ; tries++) {
          link = await api(`/api/part/open?${query}&audio=${index}${burnQuery()}`, { signal });
          if (link.ready || tries >= 10 || signal.aborted) break;
          await sleep(OPEN_MS, signal);
        }
      } catch { return toFull(index); }
      if (signal.aborted || !ctx.isCurrent(session)) return false;
      if (!link?.ready || link.audio !== index) return toFull(index);
      const at = video.currentTime || 0, playing = !video.paused;
      currentAudio = index;
      attach(link.url, () => { if (at > 1) video.currentTime = at; if (playing) video.play().catch(() => {}); });
      return true;
    });
  }
  if (!room()) video.play().catch(() => { /* autoplay blocked: the controls are there */ });
}
