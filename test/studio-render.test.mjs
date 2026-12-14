import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tryResolveBinary } from '../src/ffmpeg.mjs';
import { startStudioServer } from '../src/studio.mjs';
import { JobManager } from '../src/studio-jobs.mjs';

test('Startup removes abandoned Studio renders but preserves recent files, live owners and unrelated videos', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-cleanup-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir);
  const suffix = '712-982ede18-4c8d-4ea4-93b2-21d3c8895fc9.mp4';
  const stale = '.tmp-render-' + suffix;
  const recent = '.tmp-render-' + suffix.replace('712', '713');
  const live = '.tmp-render-pid' + process.pid + '.' + suffix;
  const keep = [recent, live, '.tmp-render-family.mp4', '712.edited.mp4'];
  const old = new Date(Date.now() - 48 * 3600000);
  for (const name of [stale, ...keep]) {
    const file = path.join(downloadsDir, name);
    fs.writeFileSync(file, 'fixture');
    if (name !== recent) fs.utimesSync(file, old, old);
  }
  const studio = await startStudioServer({
    rootDir, downloadsDir, port: 0, openInBrowser: false,
    fetchImpl: async () => Response.json({ games: [] }),
  });
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  assert.deepEqual(fs.readdirSync(downloadsDir).sort(), keep.sort());
});

test('Real render keeps chapter timing and only replaces the final video on success', { timeout: 60000 }, async t => {
  const ffmpeg = tryResolveBinary('ffmpeg');
  const probe = tryResolveBinary('ffprobe');
  if (!ffmpeg || !probe) return t.skip('Requires FFmpeg and ffprobe');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-render-'));
  const downloadsDir = path.join(rootDir, 'video folder');
  fs.mkdirSync(downloadsDir);
  const stem = path.join(downloadsDir, '712');
  const raw = stem + '.mp4';
  const output = stem + '.edited.mp4';
  const jobs = new JobManager();
  const studio = await startStudioServer({
    rootDir, downloadsDir, jobManager: jobs, port: 0, openInBrowser: false,
    fetchImpl: async () => Response.json({ games: [] }),
  });
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=10',
    '-f', 'lavfi', '-i', 'anullsrc', '-t', '8', '-c:v', 'libx264', '-c:a', 'aac', raw]);
  const plan = {
    duration: 8, input: path.join(rootDir, 'previous folder', '712.mp4'), transitionSec: 0, endBlurSec: 0,
    segments: [{ start: 0, end: 8 }], goals: [{ rawTime: 6, team: 'Whalers', score: '1-0' }],
  };
  async function render() {
    fs.writeFileSync(stem + '.plan.json', JSON.stringify(plan));
    const done = new Promise(resolve => {
      const unsubscribe = jobs.subscribe((event, job) => {
        if (event === 'job-finished') { unsubscribe(); resolve(job); }
      });
    });
    const res = await fetch(studio.url + 'api/games/712/render', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
      body: JSON.stringify({ chapterLeadSec: 0 }),
    });
    assert.equal(res.status, 200);
    return done;
  }
  const rename = fs.promises.rename;
  let attempts = 0;
  const lock = t.mock.method(fs.promises, 'rename', async (src, dest) => {
    if (dest === output && ++attempts !== 2) {
      throw Object.assign(new Error('file locked'), { code: attempts === 1 ? 'EBUSY' : 'EPERM' });
    }
    return rename(src, dest);
  });
  const job = await render();
  assert.equal(attempts, 2);
  assert.equal(job.status, 'succeeded', job.error);
  const length = execFileSync(probe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output]);
  assert.ok(Math.abs(Number(length) - 8) < 0.2);
  assert.match(fs.readFileSync(stem + '.chapters.txt', 'utf8'), /00:06 Goal/);
  const previous = fs.readFileSync(output);
  const locked = await render();
  assert.equal(locked.status, 'failed');
  assert.match(locked.error, /file locked/);
  assert.equal(attempts, 7);
  assert.deepEqual(fs.readFileSync(output), previous);
  assert.ok(!fs.readdirSync(downloadsDir).some(file => file.startsWith('.tmp-render-')));
  lock.mock.restore();
  fs.writeFileSync(raw, 'invalid video');
  assert.equal((await render()).status, 'failed');
  assert.deepEqual(fs.readFileSync(output), previous);
  assert.ok(!fs.readdirSync(downloadsDir).some(file => file.startsWith('.tmp-render-')));
});
