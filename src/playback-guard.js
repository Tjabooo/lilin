// While someone is watching, downloads make room for them. A torrent writing at full speed to the
// media drive scatters small writes all over it and a player's reads queue up behind them (on a
// hard drive one 4 MB read can then take seconds). So when the first stream starts, Lilin
// switches qBittorrent to its alternative speed limits (set them in qBittorrent: Options → Speed →
// Alternative rate limits), and switches back once nobody has streamed for a while. If the
// alternative limits were already on (turned on by hand or by qBittorrent's scheduler), Lilin
// leaves them alone and never turns them off.
//
//   QBIT_PLAYBACK_LIMITS        on (default) | off
//   PLAYBACK_IDLE_SECONDS       how long after the last stream to restore full speed (default 60)
//
// A live update (supervisor.js) boots a new worker while the old one still serves the open streams, so the new
// worker sees nobody streaming at first. It used to switch downloads back to full speed one second after it booted,
// in the middle of someone's episode, and keep them there for minutes (willem 2026-12-16: four reloads in 15 min,
// full speed 00:49-00:53 while he watched from away, 3 stalls). So a worker that finds the limits on (ours) keeps
// them for startGraceMs before it may decide nobody is watching; `watching` also counts players that report a
// playhead (activity.js), which reach the new worker even while the old one still serves the video.
//
// The alternative limits are global, so they also cap a torrent someone is watching while it downloads (Play now).
// While `streamingDownload()` says so, Lilin leaves them off (ours) or never turns them on; Play now already holds
// other downloads back per torrent (cold-start.js). floreo 2026-12-20: a 5 MB/s alt limit left over from a manual
// throttle capped her Dune download (3.4 MB/s, shared with another) → 57 s start and two stalls.
import fs from 'node:fs';

export function startPlaybackGuard({ watching, streamingDownload = () => false, qbit, stateFile = null, intervalMs = 5000, startGraceMs = 120000, log = console.log } = {}) {
  const enabled = Boolean(qbit) && String(process.env.QBIT_PLAYBACK_LIMITS || 'on').toLowerCase() !== 'off';
  const idleMs = Math.max(0, Number(process.env.PLAYBACK_IDLE_SECONDS ?? 60)) * 1000;
  // `ours` = Lilin turned the alternative limits on and must turn them off again. Saved, so a
  // restart in the middle of a film doesn't leave qBittorrent slow forever.
  let ours = false;
  try { ours = JSON.parse(fs.readFileSync(stateFile, 'utf8')).qbitAlt === true; } catch { /* none */ }
  let lastWatched = 0;
  const graceUntil = ours ? Date.now() + startGraceMs : 0; // limits on at boot: a live update mid-film, keep them a while
  let busy = false;
  const save = () => { if (stateFile) { try { fs.writeFileSync(stateFile, JSON.stringify({ qbitAlt: ours })); } catch { /* kept in memory */ } } };

  const altOn = async () => String(await (await qbit('/api/v2/transfer/speedLimitsMode')).text()).trim() === '1';
  const toggle = () => qbit('/api/v2/transfer/toggleSpeedLimitsMode', { method: 'POST' });

  async function round() {
    if (busy || !enabled) return;
    busy = true;
    try {
      const now = Date.now();
      if (watching()) lastWatched = now;
      let stream = false;
      try { stream = Boolean(streamingDownload()); } catch { /* unknown: as before */ }
      const want = ((lastWatched > 0 && now - lastWatched < idleMs + 1) || now < graceUntil) && !stream;
      if (want && !ours) {
        if (!(await altOn())) { await toggle(); ours = true; save(); log('[playback] someone is watching: downloads switched to qBittorrent’s alternative speed limits'); }
      } else if (!want && ours) {
        if (await altOn()) await toggle();
        ours = false; save();
        log(stream ? '[playback] someone is watching a download as it comes in: alternative speed limits off so they don’t cap it'
          : '[playback] nobody is watching: downloads back to full speed');
      }
    } catch { /* qBittorrent unreachable: try again next round */ }
    finally { busy = false; }
  }
  const timer = setInterval(round, intervalMs);
  timer.unref();
  setTimeout(round, 1000).unref(); // after start-up
  return { round, state: () => ({ enabled, limited: ours, lastWatched }), stop: () => clearInterval(timer) };
}
