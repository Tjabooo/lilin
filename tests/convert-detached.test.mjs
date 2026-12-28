import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Conversions run in src/convert-runner.js, outside the server, so a restart doesn't throw away a
// half-done encode: the next server start finds the run folder and finishes the job.
const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';
const RUNNER = fileURLToPath(new URL('../src/convert-runner.js', import.meta.url));
// Test videos are a few KB: the converter's free-space floor (20 GB by default) would make a small /tmp wait forever.
process.env.MIN_FREE_GB = '0';

async function ffmpegReady(t) {
  try { await run(FFMPEG, ['-version']); await run(process.env.FFPROBE || 'ffprobe', ['-version']); return true; }
  catch { t.skip('FFmpeg unavailable'); return false; }
}
const waitFor = async (check, ms) => {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  return check();
};

// A run folder as an earlier server process leaves it: an MKV being repackaged into "<name>.lilin-tmp.mp4".
async function leftRun(dir, { seconds = 4, realtime = false } = {}) {
  const mkv = path.join(dir, 'Film.2026.mkv');
  await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=blue:s=128x128:r=4:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-c:v', 'mpeg4', '-c:a', 'aac', '-y', mkv]);
  const tmp = path.join(dir, 'Film.2026.lilin-tmp.mp4');
  const output = path.join(dir, 'Film.2026.mp4');
  const runDir = path.join(dir, '.lilin-convert-runs', 'left-1');
  await fs.mkdir(runDir, { recursive: true });
  const args = ['-hide_banner', '-nostdin', '-y', ...(realtime ? ['-re'] : []), '-i', mkv, '-map', '0:v', '-map', '0:a', '-c', 'copy',
    '-progress', 'pipe:1', '-nostats', '-f', 'mp4', tmp];
  const spec = { cmd: FFMPEG, args, env: {}, started: Date.now(), meta: {
    job: { file: mkv, fix: false, h264: false, redo: false, force: false, deleteOriginal: false, prepare: false },
    lane: 'copy', output, tmp, localTmp: tmp, sidecars: [], shift: 0, duration: seconds, scratchNeed: 0,
    slot: { mode: 'Repackaging', purpose: 'apple' } } };
  await fs.writeFile(path.join(runDir, 'spec.json'), JSON.stringify(spec));
  return { mkv, tmp, output, runDir };
}

test('a conversion still running from before a restart is picked up and finished', { timeout: 60000 }, async (t) => {
  if (!(await ffmpegReady(t))) return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-detached-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { mkv, output, runDir } = await leftRun(dir, { seconds: 6, realtime: true });
  // The runner the "previous server" started, still going (ffmpeg -re: about six seconds).
  const runner = spawn(process.execPath, [RUNNER, runDir], { stdio: 'ignore' });
  t.after(() => { try { runner.kill(); } catch { /* done */ } });
  assert.ok(await waitFor(() => existsSync(path.join(runDir, 'status.json')), 10000), 'runner started');

  const convert = await import('../src/convert.js?detached-adopt-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => null });
  assert.equal(convert.jobState(mkv), 'converting', 'the picked-up job holds its lane');
  assert.ok(await waitFor(() => existsSync(output), 30000), 'the copy was moved into place');
  assert.ok(await waitFor(() => !existsSync(runDir), 5000), 'the run folder is removed');
  // The lane is released only after the post-copy audio check, a moment after the run folder goes.
  assert.ok(await waitFor(() => convert.jobState(mkv) === null, 10000), 'the lane is released');
  const { stdout } = await run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output]);
  assert.ok(Math.abs(Number(stdout) - 6) < 0.5, `full length (${stdout.trim()} s)`);
});

test('a run that finished while no server ran is completed; a dead one is cleaned up', { timeout: 60000 }, async (t) => {
  if (!(await ffmpegReady(t))) return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-detached-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const done = await leftRun(dir);
  await run(FFMPEG, done.args ?? JSON.parse(await fs.readFile(path.join(done.runDir, 'spec.json'), 'utf8')).args);
  await fs.writeFile(path.join(done.runDir, 'exit.json'), JSON.stringify({ code: 0, stderr: '' }));

  // A second, dead run (no heartbeat for a minute, no exit): its temp file goes, it isn't adopted.
  const deadDir = path.join(dir, '.lilin-convert-runs', 'dead-1');
  const deadTmp = path.join(dir, 'Other.lilin-tmp.mp4');
  await fs.mkdir(deadDir, { recursive: true });
  await fs.writeFile(deadTmp, 'half');
  await fs.writeFile(path.join(deadDir, 'spec.json'), JSON.stringify({ cmd: FFMPEG, args: [], started: Date.now() - 120000,
    meta: { job: { file: done.mkv }, lane: 'encode', output: path.join(dir, 'Other.mp4'), tmp: deadTmp, localTmp: deadTmp, sidecars: [] } }));
  const old = new Date(Date.now() - 120000);
  await fs.utimes(path.join(deadDir, 'spec.json'), old, old);

  const convert = await import('../src/convert.js?detached-finished-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => null });
  assert.ok(await waitFor(() => existsSync(done.output), 10000), 'the finished copy was moved into place');
  assert.ok(!existsSync(deadTmp), 'the dead run’s temp file is removed');
  assert.ok(await waitFor(() => readdirSync(path.join(dir, '.lilin-convert-runs')).length === 0, 5000), 'both run folders are gone');
});

test('a finished run another live worker is finishing is left to it, then taken over if it stops', { timeout: 60000 }, async (t) => {
  if (!(await ffmpegReady(t))) return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-detached-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const done = await leftRun(dir);
  await run(FFMPEG, JSON.parse(await fs.readFile(path.join(done.runDir, 'spec.json'), 'utf8')).args);
  await fs.writeFile(path.join(done.runDir, 'exit.json'), JSON.stringify({ code: 0, stderr: '' }));
  // The old worker of a live update, still saving this run's subtitles.
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* gone */ } });
  await fs.writeFile(path.join(done.runDir, 'owner.json'), JSON.stringify({ pid: other.pid }));

  const convert = await import('../src/convert.js?detached-owned-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => null });
  await new Promise((r) => setTimeout(r, 2000));
  assert.ok(!existsSync(done.output), 'not finished a second time here');
  assert.ok(existsSync(done.runDir), 'its run folder is left alone');
  assert.equal(convert.jobState(done.mkv), 'converting', 'its lane is held meanwhile');
  other.kill();
  assert.ok(await waitFor(() => existsSync(done.output), 30000), 'finished here once its owner is gone');
});

test('new conversions run in their own process and leave nothing behind', { timeout: 60000 }, async (t) => {
  if (!(await ffmpegReady(t))) return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-detached-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const mkv = path.join(dir, 'Show.S01E01.mkv');
  await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=128x128:r=4:d=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'mpeg4', '-c:a', 'aac', '-y', mkv]);
  const convert = await import('../src/convert.js?detached-new-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => [{ file: mkv, deleteOriginal: false }] });
  let sawRun = false;
  const ok = await waitFor(() => {
    try { if (readdirSync(path.join(dir, '.lilin-convert-runs')).length) sawRun = true; } catch { /* not yet */ }
    return existsSync(convert.twinPath(mkv));
  }, 40000);
  assert.ok(ok, 'the MP4 copy was made');
  assert.ok(sawRun, 'through a run folder (a separate process)');
  assert.ok(await waitFor(() => readdirSync(path.join(dir, '.lilin-convert-runs')).length === 0, 5000), 'run folder removed');
});

test('interlaced video is deinterlaced when it is re-encoded', { timeout: 60000 }, async (t) => {
  if (!(await ffmpegReady(t))) return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-interlaced-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const mkv = path.join(dir, 'Old.Show.S01E01.DVD.mkv');
  // An MPEG-2 DVD rip: 50 moving pictures a second woven into 25 interlaced frames, top field first.
  await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=50:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-vf', 'tinterlace=mode=interleave_top,setfield=tff', '-c:v', 'mpeg2video', '-b:v', '4M', '-flags', '+ilme+ildct', '-field_order', 'tt',
    '-c:a', 'mp2', '-y', mkv]);
  const field = async (f) => JSON.parse((await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=field_order', '-of', 'json', f])).stdout).streams[0].field_order;
  if (!['tt', 'bb', 'tb', 'bt'].includes(await field(mkv))) { t.skip('this ffmpeg writes no interlaced MPEG-2'); return; }
  // ffmpeg's interlace detector: how many frames still look like two fields woven together.
  const combed = async (f) => {
    const { stderr } = await run(FFMPEG, ['-hide_banner', '-i', f, '-vf', 'idet', '-an', '-f', 'null', '-']);
    const m = [...stderr.matchAll(/Multi frame detection: TFF:\s*(\d+)\s*BFF:\s*(\d+)\s*Progressive:\s*(\d+)/g)].at(-1);
    return { interlaced: Number(m[1]) + Number(m[2]), progressive: Number(m[3]) };
  };
  const convert = await import('../src/convert.js?interlaced-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => [{ file: mkv, deleteOriginal: false }] });
  assert.ok(await waitFor(() => existsSync(convert.twinPath(mkv)), 40000), 'the MP4 copy was made');
  const out = await combed(convert.twinPath(mkv));
  assert.ok(out.progressive > out.interlaced * 3, `no combing left (${JSON.stringify(out)})`);
});

test('a source that breaks off partway gets no MP4 copy in place of the whole video', { timeout: 60000 }, async (t) => {
  if (!(await ffmpegReady(t))) return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-cut-source-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const full = path.join(dir, 'full.mkv');
  try {
    await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=128x128:r=4:d=10',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:v', 'libx264', '-g', '4', '-c:a', 'aac', '-y', full]);
  } catch { t.skip('FFmpeg without libx264'); return; }
  // Half the file, like a download with its last pieces missing: ffmpeg copies the first 5 s and exits 0.
  const bytes = await fs.readFile(full);
  const mkv = path.join(dir, 'Monster - 16.mkv');
  await fs.writeFile(mkv, bytes.subarray(0, Math.floor(bytes.length / 2)));
  await fs.rm(full);
  const convert = await import('../src/convert.js?cut-source-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => [{ file: mkv, deleteOriginal: true }] });
  assert.ok(await waitFor(() => convert.jobFiles().failures.length > 0, 40000), 'the conversion is recorded as failed');
  assert.match(convert.jobFiles().failures[0].error, /came out \d s long, the original is 10 s/);
  assert.ok(!existsSync(convert.twinPath(mkv)), 'no short MP4 copy hides the original');
  assert.ok(existsSync(mkv), 'the original stays');
  assert.deepEqual(readdirSync(dir).filter((n) => n.includes('.lilin-tmp')), [], 'no temp file left behind');
});

// Under systemd a detached child still sits in the service's control group and is stopped with it, so the
// runner goes into a transient unit of its own wherever Lilin may ask its service manager for one.
test('under systemd the runner is started as its own transient unit', async () => {
  const { systemdRunArgs } = await import('../src/convert.js?systemd-run-test');
  const dir = '/data/.lilin-convert-runs/mwgorn4w-2a2607';
  const userService = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/lilin.service\n';
  const systemService = '0::/system.slice/lilin.service\n';
  const env = { INVOCATION_ID: 'abc' };

  const user = systemdRunArgs(dir, { platform: 'linux', env, cgroup: userService, uid: 1000 });
  assert.equal(user[0], '--user');
  assert.ok(user.includes('--unit=lilin-convert-mwgorn4w-2a2607') && user.includes('--collect'));
  assert.deepEqual(user.slice(-3), [process.execPath, RUNNER, dir]);
  assert.ok(user.includes('--property=MemoryHigh=1536M'), 'its unsaved writes stay small');

  const root = systemdRunArgs(dir, { platform: 'linux', env, cgroup: systemService, uid: 0 });
  assert.ok(!root.includes('--user') && root.includes('--unit=lilin-convert-mwgorn4w-2a2607'));

  // Nowhere to ask: a system service with User= (no rights), a shell or Docker (no service manager), Windows/macOS.
  assert.equal(systemdRunArgs(dir, { platform: 'linux', env, cgroup: systemService, uid: 1000 }), null);
  assert.equal(systemdRunArgs(dir, { platform: 'linux', env: {}, cgroup: userService, uid: 1000 }), null);
  assert.equal(systemdRunArgs(dir, { platform: 'linux', env, cgroup: '0::/user.slice/user-1000.slice/session-3.scope\n', uid: 1000 }), null);
  assert.equal(systemdRunArgs(dir, { platform: 'linux', env, cgroup: '0::/\n', uid: 0 }), null);
  assert.equal(systemdRunArgs(dir, { platform: 'darwin', env, cgroup: userService, uid: 501 }), null);
});
