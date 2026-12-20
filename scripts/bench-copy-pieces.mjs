// Run from the checkout with node scripts/bench-copy-pieces.mjs. Synthetic 128 MiB batches,
// four simultaneous copy streams. Measures event loop delay, not end-to-end video start time.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { PhoneStreams, gopName } from '../src/phone-stream.js';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-join-'));
const streams = new PhoneStreams({ dir: path.join(base, 'phone'), caps: {} });
const blob = Buffer.alloc(4 * 1024 ** 2, 1);
blob.writeUInt32BE(blob.length);
blob.write('mdat', 4);
try {
  for (let run = 0; run < 3; run++) {
    const sessions = Array.from({ length: 4 }, (_, i) => {
      const dir = path.join(base, run + '-' + i);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'init.mp4'), 'init');
      for (let g = 0; g < 8; g++) fs.writeFileSync(path.join(dir, gopName(g)), blob);
      return { dir, next: 0, want: 0, start: 0, copy: true, keyframes: Array.from({ length: 8 }, (_, j) => j * 2),
        pieces: [0, 2, 4, 6].map((gop) => ({ gop, start: gop * 2 })) };
    });
    let tick = performance.now(), max = 0;
    const measure = () => { const now = performance.now(); max = Math.max(max, now - tick); tick = now; };
    const timer = setInterval(measure, 1);
    const start = performance.now();
    try { await Promise.all(sessions.map((s) => streams.advance(s))); } finally { clearInterval(timer); }
    measure();
    if (sessions.some((s) => s.next !== 4)) throw new Error('Incomplete batch');
    console.log({ pieces: 16, ms: Math.round(tick - start), maxGapMs: Math.round(max) });
  }
} finally {
  streams.close();
  fs.rmSync(base, { recursive: true, force: true });
}
