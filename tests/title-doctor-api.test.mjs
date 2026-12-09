// Title doctor against the real server: the owner's alone, and it only reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

test('the title doctor tells the owner about a film’s files, and nobody else', { timeout: 60000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-title-doctor-api-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const folder = path.join(app, 'media', 'Dune (2021)');
  await fs.mkdir(folder, { recursive: true });
  const video = path.join(folder, 'Dune.2021.1080p.WEB-DL.mp4');
  await fs.writeFile(video, Buffer.alloc(4096, 1)); // a stand-in: nothing here plays it
  await fs.utimes(video, new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
  await fs.writeFile(path.join(folder, 'Dune.2021.1080p.WEB-DL.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n');
  await fs.writeFile(path.join(folder, 'Dune.2021.1080p.WEB-DL.sv.ai.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHej\n');
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@doc.test', MEDIA_DIR: path.join(app, 'media'), CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const get = async (route, email = 'owner@doc.test', status = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email } });
    const data = await response.json(); assert.equal(response.status, status, `${route}: ${JSON.stringify(data)}`); return data;
  };
  try {
    const lib = await get('/api/library');
    const film = [...lib.items, ...lib.server].find((f) => /Dune/.test(f.file));
    assert.ok(film, 'the film is in the library scan');
    const before = (await fs.readdir(folder)).sort();

    const report = await get(`/api/admin/title-doctor?file=${encodeURIComponent(film.id)}`);
    assert.equal(report.kind, 'movie');
    assert.equal(report.copies.length, 1);
    const copy = report.copies[0];
    assert.equal(copy.id, film.id); assert.equal(copy.path, video); assert.equal(copy.size, 4096); assert.equal(copy.quality, '1080p');
    assert.deepEqual(copy.files.map((f) => [f.role, f.name]), [['file', 'Dune.2021.1080p.WEB-DL.mp4']]);
    assert.deepEqual(copy.plays, { tv: 'file', browser: 'file', noHevc: 'file' });
    assert.deepEqual(copy.subtitles.map((s) => [s.lang, s.main, s.ai, s.timing.state]), [['en', true, false, null], ['sv', false, true, null]]);
    assert.equal(copy.conversion.error, null); assert.equal(copy.markers, null); assert.equal(copy.subDoctor, null);
    assert.equal(report.converter.enabled, false, 'CONVERT=off, and the sheet says so');
    assert.deepEqual((await get('/api/admin/title-doctor?type=movie&tmdbId=438631')).copies, [], 'nothing matched: an empty sheet, not an error');
    assert.deepEqual((await get('/api/admin/title-doctor')).copies, []);

    const details = await get(`/api/admin/title-doctor/file?id=${encodeURIComponent(film.id)}`);
    assert.equal(details.id, film.id);
    assert.equal(details.file, null, 'a file ffprobe can’t read is reported as such');
    await get(`/api/admin/title-doctor/file?id=${Buffer.from('../../etc/passwd').toString('base64url')}`, undefined, 400);
    await get(`/api/admin/title-doctor/file?id=${Buffer.from('Dune (2021)/nope.mp4').toString('base64url')}`, undefined, 404);

    // not for members, not for the shared home account
    await get(`/api/admin/title-doctor?file=${encodeURIComponent(film.id)}`, 'member@doc.test', 403);
    await get(`/api/admin/title-doctor/file?id=${encodeURIComponent(film.id)}`, 'member@doc.test', 403);
    const home = await fetch(`http://127.0.0.1:${port}/api/admin/title-doctor?file=${encodeURIComponent(film.id)}`);
    assert.equal(home.status, 403);
    // and it changed nothing beside the film
    assert.deepEqual((await fs.readdir(folder)).sort(), before);
  } finally {
    killTree(child);
    await exited;
    await fs.rm(app, { recursive: true, force: true }).catch(() => {});
  }
});
