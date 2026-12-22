#!/usr/bin/env node
// Why did it stutter? Every freeze and choppy stretch of someone's recent videos: when, where in the film, what the
// player had ready, what the server was doing and the likely cause. Reads the database only.
//   node tools/why-lag.mjs <name | user id | sitting id> [--days 2] [--all]     (--all: smooth sittings too)
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { sessionFromRow } from '../src/pulse-rules.js';
import { trailLines, othersAt } from '../src/playback-trail.js';

const args = process.argv.slice(2);
const at = args.indexOf('--days');
const days = at >= 0 ? Number(args.splice(at, 2)[1]) || 2 : 2;
const all = args.includes('--all');
const who = args.filter((a) => a !== '--all').join(' ').trim();
if (!who) { console.error('usage: why-lag <name | user id | sitting id> [--days 2] [--all]'); process.exit(2); }
const root = process.env.DATA_DIR || fileURLToPath(new URL('../', import.meta.url));
const db = new DatabaseSync(path.join(root, '.lilin.db'), { readOnly: true });

const rows = db.prepare('SELECT * FROM playback_health WHERE started >= ? ORDER BY started').all(Date.now() - days * 86_400_000).map(sessionFromRow);
let mine = rows.filter((s) => s.sid === who);
if (!mine.length) {
  const people = db.prepare('SELECT u.id, u.email, u.name, p.handle AS profile FROM users u LEFT JOIN profiles p ON p.user_id = u.id').all();
  const q = who.toLowerCase();
  const names = (u) => [String(u.id), u.email, u.name, u.profile].filter(Boolean).map((x) => String(x).toLowerCase());
  const found = people.filter((u) => names(u).includes(q));
  const hits = found.length ? found : people.filter((u) => names(u).slice(1).some((n) => n.includes(q)));
  if (!hits.length) { console.error(`Nobody called "${who}", and no such sitting in ${days} days.`); process.exit(1); }
  if (hits.length > 1) { console.error(`More than one: ${hits.map((u) => `${u.id} ${u.profile || u.name || ''}`).join(', ')}`); process.exit(1); }
  mine = rows.filter((s) => s.userId === hits[0].id);
}
const troubled = (s) => s.stalls || s.errors || s.fatal || s.startMs == null || s.trail.some((e) => ['stall', 'chop', 'crawl', 'error', 'reconnect'].includes(e.k));
const shown = mine.filter((s) => all || troubled(s));
console.log(`${mine.length} sittings in ${days} days, ${mine.filter(troubled).length} with trouble`);
for (const s of shown) {
  console.log(`\n${new Date(s.at).toLocaleString('sv-SE')}  ${s.title}  [${s.sid}]`);
  console.log(`  ${s.device}${s.browser ? `/${s.browser}` : ''} · ${s.source}${s.height ? ` ${s.height}p` : ''}${s.away ? ' · away' : ''}${s.room ? ' · Watch Together' : ''} · played ${Math.round((s.played || 0) / 60)} min · ${s.stalls} freezes, ${Math.round(s.stallMs / 1000)} s${s.served ? ` · ${s.served}` : ''}`);
  if (!s.trail.length) { console.log('  (no trail: from before it was recorded, or the page still ran the old player)'); continue; }
  for (const line of trailLines(s.trail, { startedAt: s.at, others: (t) => othersAt(t, s.user, rows) })) console.log(`  ${line.replace(/\n/g, '\n  ')}`);
}
