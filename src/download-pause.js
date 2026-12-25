// Pause all downloads (House → Downloads): an owner stops everything that's coming for a while, and it starts again by
// itself. What someone is watching keeps coming, and so does a title someone just pressed Play on (server.js decides
// which those are). Kept in one small file, so an update or a restart in the middle changes nothing.
//   held     what this pause stopped, or kept from starting: started again when it ends. Downloads people paused
//            themselves aren't in it and stay paused.
//   allowed  downloads an owner started anyway while everything else waits.
import fs from 'node:fs';
import { writeStateFile } from './state-file.js';

export const MORNING_HOUR = 7;
export const CHOICES = ['1h', '3h', 'morning'];
export function pauseUntil(choice, now = Date.now()) {
  if (choice === '1h') return now + 3600_000;
  if (choice === '3h') return now + 3 * 3600_000;
  if (choice !== 'morning') return null;
  const d = new Date(now);
  d.setHours(MORNING_HOUR, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

const low = (h) => String(h || '').toLowerCase();

export function createDownloadPause({ file, now = () => Date.now() }) {
  let state = null, stamp = '';
  // During a live update two workers run for a moment: the file is what counts.
  function read() {
    let s;
    try { const st = fs.statSync(file); s = `${st.mtimeMs}:${st.size}`; } catch { s = ''; }
    if (s === stamp) return state;
    stamp = s;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = j?.until ? { until: j.until, held: new Set(j.held || []), allowed: new Set(j.allowed || []) } : null;
    } catch { state = null; }
    return state;
  }
  function save() {
    writeStateFile(file, JSON.stringify(state ? { until: state.until, held: [...state.held], allowed: [...state.allowed] } : {}));
    try { const st = fs.statSync(file); stamp = `${st.mtimeMs}:${st.size}`; } catch { stamp = ''; }
  }
  return {
    until: () => read()?.until || null,
    active: () => Boolean(read()), // until end() is called, also a moment past its time
    over: () => { const s = read(); return Boolean(s) && now() >= s.until; },
    // Pressing it again only moves the time.
    begin(choice) {
      const until = pauseUntil(choice, now());
      if (!until) return null;
      const s = read();
      state = s ? { ...s, until } : { until, held: new Set(), allowed: new Set() };
      save();
      return until;
    },
    hold(hashes) {
      const s = read();
      const add = s ? [hashes].flat().map(low).filter((h) => h && !s.held.has(h)) : [];
      if (!add.length) return;
      for (const h of add) s.held.add(h);
      save();
    },
    // Someone paused it themselves (or removed it): it isn't started when the pause ends.
    forget(hash) { const s = read(); if (s && (s.held.delete(low(hash)) | s.allowed.delete(low(hash)))) save(); },
    allow(hash) { const s = read(); if (!s) return; s.allowed.add(low(hash)); s.held.delete(low(hash)); save(); },
    allowed: (hash) => Boolean(read()?.allowed.has(low(hash))),
    due() { const s = read(); if (s) { s.until = now(); save(); } }, // ends at the next look
    // Over: hands back what to start again.
    end() {
      const s = read();
      if (!s) return [];
      state = null;
      save();
      return [...s.held];
    },
  };
}
