import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startStudioServer } from '../src/studio.mjs';

function createMockJobManager() {
  const started = [];
  let seq = 0;
  return {
    started,
    subscribe() {
      return () => {};
    },
    getSnapshot() {
      return { activeJob: null, recentJobs: [] };
    },
    start(opts) {
      seq += 1;
      const job = {
        id: `mock-job-${seq}`,
        type: opts.type,
        gameId: opts.gameId || null,
        label: opts.label || opts.type,
        status: 'running',
        pct: null,
        phase: 'Running',
        detail: '',
        error: null,
        logs: [],
      };
      started.push({ opts, job });
      return job;
    },
    disposeAll() {},
  };
}

async function createStudioTestHarness(t) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-studio-form-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const id = '999001';
  fs.writeFileSync(path.join(downloadsDir, `${id}.mp4`), 'dummy-video');
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.meta.json`),
    JSON.stringify({
      watchId: id,
      date: '2026-11-29',
      teams: 'Sk8Balls vs Whalers',
      away: 'Sk8Balls',
      home: 'Whalers',
    })
  );
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.plan.json`),
    JSON.stringify({
      input: path.join(downloadsDir, `${id}.mp4`),
      duration: 3600,
      transitionSec: 1,
      endBlurSec: 1.5,
      date: '2026-11-29',
      teams: 'Sk8Balls vs Whalers',
      segments: [{ period: 1, start: 60, end: 1200 }],
      goals: [{ period: 1, rawTime: 300, editedTime: 240, score: '1-0', scoringTeam: 'Sk8Balls' }],
    })
  );
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), '00:00 Game Start\n03:55 Goal - Sk8Balls (1-0)\n');

  const jobManager = createMockJobManager();
  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ schema: 'games-v1', season: 1, games: [] }),
    }),
    jobManager,
  });

  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  return { studio, id, downloadsDir, jobManager };
}

test('Studio HTML script compiles cleanly and includes form-state preservation helpers', async (t) => {
  const { studio } = await createStudioTestHarness(t);
  const res = await fetch(studio.url);
  assert.equal(res.status, 200);
  const html = await res.text();
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(match, 'Expected inline <script> in Studio HTML');
  assert.doesNotThrow(() => new Function(match[1]));
  assert.match(match[1], /snapshotCurrentStepForm/);
  assert.match(match[1], /gameFormState/);
});

test('POST /api/games/:id/render persists upscale and render settings into plan.json and GET detail', async (t) => {
  const { studio, id, jobManager } = await createStudioTestHarness(t);

  const renderRes = await fetch(`${studio.url}api/games/${id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      upscale: '1440p',
      transitionSec: 0.5,
      endBlurSec: 2,
      chapterLeadSec: 7,
    }),
  });
  assert.equal(renderRes.status, 200);
  const renderJson = await renderRes.json();
  assert.equal(renderJson.plan.upscale, '1440p');
  assert.equal(renderJson.plan.transitionSec, 0.5);
  assert.equal(renderJson.plan.endBlurSec, 2);
  assert.equal(renderJson.plan.chapterLeadSec, 7);
  assert.ok(jobManager.started[0].opts.args.includes('--upscale'));
  assert.ok(jobManager.started[0].opts.args.includes('1440p'));

  const detailRes = await fetch(`${studio.url}api/games/${id}`);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.plan.upscale, '1440p');
  assert.equal(detail.plan.transitionSec, 0.5);
  assert.equal(detail.plan.endBlurSec, 2);
  assert.equal(detail.plan.chapterLeadSec, 7);

  // Switching back to original resolution clears persisted upscale
  const resetRes = await fetch(`${studio.url}api/games/${id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({ upscale: null }),
  });
  assert.equal(resetRes.status, 200);
  const resetJson = await resetRes.json();
  assert.equal(resetJson.plan.upscale, null);
});

test('POST /api/games/:id/upload persists visibility, title, description note, and chapters', async (t) => {
  const { studio, id, downloadsDir, jobManager } = await createStudioTestHarness(t);

  const customChapters = '00:00 Game Start\n01:23 Goal - Sk8Balls\n';
  const uploadRes = await fetch(`${studio.url}api/games/${id}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      title: 'Custom Game Title',
      privacy: 'public',
      extraDescription: 'Playoff quarterfinal',
      chaptersText: customChapters,
    }),
  });
  assert.equal(uploadRes.status, 200);
  const uploadJson = await uploadRes.json();
  assert.deepEqual(uploadJson.uploadSettings, {
    title: 'Custom Game Title',
    privacy: 'public',
    extraDescription: 'Playoff quarterfinal',
  });
  assert.equal(uploadJson.chaptersText, customChapters);
  assert.equal(uploadJson.chapters.length, 2);
  assert.ok(jobManager.started[0].opts.args.includes('public'));
  assert.ok(jobManager.started[0].opts.args.includes('Playoff quarterfinal'));

  const detailRes = await fetch(`${studio.url}api/games/${id}`);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.deepEqual(detail.uploadSettings, {
    title: 'Custom Game Title',
    privacy: 'public',
    extraDescription: 'Playoff quarterfinal',
  });
  assert.equal(detail.chaptersText, customChapters);

  const savedMeta = JSON.parse(fs.readFileSync(path.join(downloadsDir, `${id}.meta.json`), 'utf8'));
  assert.equal(savedMeta.date, '2026-11-29');
  assert.equal(savedMeta.teams, 'Sk8Balls vs Whalers');
  assert.deepEqual(savedMeta.uploadSettings, {
    title: 'Custom Game Title',
    privacy: 'public',
    extraDescription: 'Playoff quarterfinal',
  });

  // Invalid chapters must fail validation before overwriting saved settings or chapters
  const badRes = await fetch(`${studio.url}api/games/${id}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      title: 'Should Not Persist',
      privacy: 'private',
      extraDescription: 'Should Not Persist',
      chaptersText: '05:00 Out of order\n01:00 Earlier\n',
    }),
  });
  assert.equal(badRes.status, 400);
  const afterBadDetail = await (await fetch(`${studio.url}api/games/${id}`)).json();
  assert.equal(afterBadDetail.uploadSettings.privacy, 'public');
  assert.equal(afterBadDetail.chaptersText, customChapters);
});
