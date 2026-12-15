import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { tryResolveBinary } from '../src/ffmpeg.mjs';
import { BlackBearSyncError } from '../src/blackbear-games.mjs';
import { startStudioServer } from '../src/studio.mjs';

function createControlledJobManager() {
  const listeners = new Set();
  let active = null;
  let seq = 0;
  const started = [];

  const emit = (ev, data) => {
    for (const fn of listeners) fn(ev, data);
  };

  return {
    started,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot() {
      return { activeJob: active, recentJobs: [] };
    },
    assertIdle() {
      if (active && (active.status === 'running' || active.status === 'cancelling')) {
        const err = new Error(`Another task (${active.label}) is already running.`);
        err.statusCode = 409;
        throw err;
      }
    },
    start(opts) {
      this.assertIdle();
      seq += 1;
      const job = {
        id: `ctrl-job-${seq}`,
        type: opts.type,
        gameId: opts.gameId || null,
        label: opts.label || opts.type,
        status: 'running',
        pct: 0,
        phase: 'Running',
        detail: '',
        error: '',
        logs: [],
      };
      active = job;
      started.push({ opts, job });
      emit('job-started', job);
      return job;
    },
    finishActive(status = 'succeeded') {
      if (!active) return null;
      const done = { ...active, status, endedAt: new Date().toISOString() };
      active = null;
      emit('job-finished', done);
      return done;
    },
    disposeAll() {
      active = null;
    },
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createSampleGameFixture(rootDir) {
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const id = '991234';
  const rawPath = path.join(downloadsDir, `${id}.mp4`);
  const editedPath = path.join(downloadsDir, `${id}.edited.mp4`);
  const ffmpegBin = tryResolveBinary('ffmpeg');
  if (ffmpegBin) {
    const gen = spawnSync(
      ffmpegBin,
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:d=0.2', '-c:v', 'libx264', rawPath],
      { encoding: 'utf8', windowsHide: true }
    );
    if (gen.status === 0 && fs.existsSync(rawPath)) {
      fs.copyFileSync(rawPath, editedPath);
    }
  }
  if (!fs.existsSync(rawPath)) {
    fs.writeFileSync(rawPath, 'raw-video');
    fs.writeFileSync(editedPath, 'edited-video');
  }
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.meta.json`),
    JSON.stringify({ watchId: id, date: '2026-12-10', teams: 'Sk8Balls vs Whalers', away: 'Sk8Balls', home: 'Whalers' })
  );
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.plan.json`),
    JSON.stringify({
      input: path.join(downloadsDir, `${id}.mp4`),
      duration: 1800,
      transitionSec: 1,
      endBlurSec: 1,
      date: '2026-12-10',
      teams: 'Sk8Balls vs Whalers',
      segments: [{ period: 1, start: 60, end: 900 }],
      goals: [{ period: 1, rawTime: 300, editedTime: 240, score: '1-0', scoringTeam: 'Sk8Balls' }],
    })
  );
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), '00:00 Game Start\n03:55 Goal - Sk8Balls (1-0)\n');
  fs.writeFileSync(path.join(downloadsDir, `${id}.analytics.html`), '<html><body><h1>Report</h1></body></html>');
  return { id, downloadsDir };
}

test('Starting jobs or concurrent updates while downloading an update returns 409 and active-job recheck aborts shutdown', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-lifecycle-conc-'));
  const { id, downloadsDir } = createSampleGameFixture(rootDir);
  const jobManager = createControlledJobManager();

  let dlGate = createDeferred();
  let launchedCount = 0;
  let updateShutdownCount = 0;
  const statuses = [];

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    jobManager,
    onStatus: (st) => statuses.push(st),
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    updateChecker: async () => ({
      ok: true,
      available: true,
      currentVersion: '0.2.0',
      latestVersion: '0.3.0',
      canAutoInstall: true,
      installerAsset: {
        name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
        url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
        size: 1000,
      },
      checksumAsset: {
        name: 'SHA256SUMS.txt',
        url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/SHA256SUMS.txt',
      },
    }),
    updateDownloader: async ({ installerAsset }) => {
      await dlGate.promise;
      return {
        installerPath: path.join(rootDir, installerAsset.name),
        sha256: 'b'.repeat(64),
        verified: true,
      };
    },
    onUpdateReady: () => {
      launchedCount += 1;
    },
    onUpdateShutdown: () => {
      updateShutdownCount += 1;
    },
  });

  t.after(async () => {
    dlGate.resolve();
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const headers = { 'Content-Type': 'application/json', 'x-studio-token': studio.token };
  await fetch(`${studio.url}api/updates/check`, { method: 'POST', headers, body: '{}' });

  // Start update download (will pause on dlGate)
  const installPromise = fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });

  // Wait until studio transitions to busy update state
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(studio.isBusy(), true);
  assert.equal(statuses.at(-1)?.busy, true);
  assert.equal(statuses.at(-1)?.kind, 'update');

  // Every job-starting endpoint and concurrent update endpoint must reject with 409
  const blockedCalls = [
    fetch(`${studio.url}api/games/download`, { method: 'POST', headers, body: JSON.stringify({ target: '110406' }) }),
    fetch(`${studio.url}api/games/${id}/analyze`, { method: 'POST', headers, body: '{}' }),
    fetch(`${studio.url}api/games/${id}/render`, { method: 'POST', headers, body: '{}' }),
    fetch(`${studio.url}api/games/${id}/upload`, { method: 'POST', headers, body: JSON.stringify({ privacy: 'unlisted' }) }),
    fetch(`${studio.url}api/setup/login`, { method: 'POST', headers, body: '{}' }),
    fetch(`${studio.url}api/setup/yt-auth`, { method: 'POST', headers, body: '{}' }),
    fetch(`${studio.url}api/updates/install`, { method: 'POST', headers, body: '{}' }),
    fetch(`${studio.url}api/updates/check`, { method: 'POST', headers, body: '{}' }),
  ];

  const responses = await Promise.all(blockedCalls);
  for (const res of responses) {
    assert.equal(res.status, 409);
  }
  assert.equal(jobManager.started.length, 0);

  // If a job becomes active right as download finishes, recheck aborts shutdown without terminating job
  jobManager.start({ type: 'render', gameId: id, label: 'Unexpected Job' });
  dlGate.resolve();

  const instRes = await installPromise;
  assert.equal(instRes.status, 409);
  assert.equal(launchedCount, 0);
  assert.equal(updateShutdownCount, 0);

  // Finishing the active job restores Ready state
  jobManager.finishActive('succeeded');
  assert.equal(studio.isBusy(), false);
  assert.equal(statuses.at(-1)?.busy, false);
  assert.equal(statuses.at(-1)?.label, 'Ready');
});

test('Multiple browser tabs and active jobs prevent idle shutdown, and secondary pages include presence tracking', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-lifecycle-idle-'));
  const { id, downloadsDir } = createSampleGameFixture(rootDir);
  const jobManager = createControlledJobManager();

  let shutdownCount = 0;
  const idleTimeoutMs = 300;

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    idleTimeoutMs,
    jobManager,
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    onShutdown: () => {
      shutdownCount += 1;
    },
  });

  const tab1Ctrl = new AbortController();
  const tab2Ctrl = new AbortController();
  const tab3Ctrl = new AbortController();

  t.after(async () => {
    tab1Ctrl.abort();
    tab2Ctrl.abort();
    tab3Ctrl.abort();
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  // Connect main tab first so idle countdown cannot fire while ffprobe/session setup runs on CI
  const tab1Res = await fetch(`${studio.url}api/events`, { signal: tab1Ctrl.signal });
  assert.equal(tab1Res.status, 200);

  // Secondary HTML routes embed /api/presence tracking
  const reviewHtml = await (await fetch(`${studio.url}game/${id}/review-cuts`)).text();
  assert.match(reviewHtml, /\/api\/presence/);
  const reportHtml = await (await fetch(`${studio.url}game/${id}/report`)).text();
  assert.match(reportHtml, /\/api\/presence/);
  const guideHtml = await (await fetch(`${studio.url}guide/`)).text();
  assert.match(guideHtml, /\/api\/presence/);
  const analyticsHtml = await (await fetch(`${studio.url}game/${id}/analytics/`)).text();
  assert.match(analyticsHtml, /\/api\/presence/);

  // Open secondary tab (/api/presence) alongside main tab (/api/events)
  const tab2Res = await fetch(`${studio.url}api/presence`, { signal: tab2Ctrl.signal });
  assert.equal(tab2Res.status, 200);

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(studio.getConnectedTabCount(), 2);

  // Close tab 1 -> tab 2 remains connected, so Studio must stay alive past idleTimeoutMs
  tab1Ctrl.abort();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(studio.getConnectedTabCount(), 1);
  assert.equal(shutdownCount, 0);

  // Close tab 2 -> starts countdown, then reopen tab 3 before idleTimeoutMs to cancel countdown
  tab2Ctrl.abort();
  await new Promise((r) => setTimeout(r, 100));
  const tab3Res = await fetch(`${studio.url}api/presence`, { signal: tab3Ctrl.signal });
  assert.equal(tab3Res.status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(shutdownCount, 0);

  // Start an active job and close tab 3 -> active job must block idle shutdown
  jobManager.start({ type: 'download', gameId: id, label: 'Download Job' });
  tab3Ctrl.abort();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(studio.getConnectedTabCount(), 0);
  assert.equal(shutdownCount, 0);

  // Finish job -> starts a fresh full idleTimeoutMs countdown (should not shut down immediately)
  jobManager.finishActive('succeeded');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(shutdownCount, 0);

  // Wait past the fresh countdown -> Studio shuts down cleanly
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(shutdownCount, 1);
});

test('Non-packaged startStudioServer defaults idleTimeoutMs to 0 and never auto-shuts down', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-lifecycle-noidle-'));
  let shutdownCount = 0;

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    onShutdown: () => {
      shutdownCount += 1;
    },
  });

  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(shutdownCount, 0);
});

test('Setup API configures Videos Folder live, enforces busy/validation guards, and supports folder picker', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-videos-cfg-'));
  const defaultDownloads = path.join(rootDir, 'downloads');
  const oldGameDir = defaultDownloads;
  fs.mkdirSync(oldGameDir, { recursive: true });
  fs.writeFileSync(path.join(oldGameDir, '100001.meta.json'), JSON.stringify({ id: '100001', title: 'Old Game' }), 'utf8');

  const customDir = path.join(rootDir, 'Custom Videos Archive');
  fs.mkdirSync(customDir, { recursive: true });
  fs.writeFileSync(path.join(customDir, '200002.meta.json'), JSON.stringify({ id: '200002', title: 'Moved Game' }), 'utf8');

  const notADirFile = path.join(rootDir, 'not-a-folder.txt');
  fs.writeFileSync(notADirFile, 'hello', 'utf8');

  const jobManager = createControlledJobManager();
  const videosDirEvents = [];
  const openedFolders = [];
  let pickerResult = { canceled: false, path: path.join(rootDir, 'Picked Videos') };
  let pickerLastInitDir = '';

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    jobManager,
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    openFolderImpl: (dir) => {
      openedFolders.push(dir);
    },
    pickFolderImpl: async (initDir) => {
      pickerLastInitDir = initDir;
      return pickerResult;
    },
    onVideosDir: (dir) => {
      videosDirEvents.push(dir);
    },
  });

  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const post = (urlPath, payload = {}) =>
    fetch(`${studio.url}${urlPath.replace(/^\//, '')}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Studio-Token': studio.token,
      },
      body: JSON.stringify(payload),
    });

  // Initial state uses default downloads directory and emits initial onVideosDir
  assert.deepEqual(videosDirEvents, [defaultDownloads]);
  let state = await (await fetch(`${studio.url}api/state`)).json();
  assert.equal(state.downloadsDir, defaultDownloads);
  assert.equal(state.setup.envFile.resolvedVideosDir, defaultDownloads);
  assert.equal(state.games.some((g) => g.id === '100001'), true);

  // Pick folder endpoint forwards initialDir and returns selected / canceled results
  const pickOkRes = await post('/api/setup/pick-folder');
  assert.equal(pickOkRes.status, 200);
  const pickOkBody = await pickOkRes.json();
  assert.equal(pickerLastInitDir, defaultDownloads);
  assert.equal(pickOkBody.canceled, false);
  assert.equal(pickOkBody.path, path.join(rootDir, 'Picked Videos'));

  pickerResult = { canceled: true, path: '' };
  const pickCancelRes = await post('/api/setup/pick-folder');
  assert.equal(pickCancelRes.status, 200);
  assert.equal((await pickCancelRes.json()).canceled, true);

  // Reject pointing VIDEOS_DIR at an existing file
  const badFileRes = await post('/api/setup/env', { videosDir: notADirFile, siteUrl: 'https://other.example.org/' });
  assert.equal(badFileRes.status, 400);
  assert.equal((await (await fetch(studio.url + 'api/state')).json()).siteUrl, state.siteUrl);

  // Live update to custom Videos Folder updates state, .env, games scan, callback, and open-folder target
  const setCustomRes = await post('/api/setup/env', { videosDir: customDir });
  assert.equal(setCustomRes.status, 200);
  const setCustomBody = await setCustomRes.json();
  assert.equal(setCustomBody.downloadsDir, customDir);
  assert.equal(setCustomBody.setup.envFile.resolvedVideosDir, customDir);
  assert.equal(setCustomBody.setup.envFile.videosDir, customDir);
  assert.match(fs.readFileSync(path.join(rootDir, '.env'), 'utf8'), /VIDEOS_DIR=/);
  assert.deepEqual(videosDirEvents, [defaultDownloads, customDir]);

  state = await (await fetch(`${studio.url}api/state`)).json();
  assert.equal(state.downloadsDir, customDir);
  assert.equal(state.games.some((g) => g.id === '200002'), true);
  assert.equal(state.games.some((g) => g.id === '100001'), false);

  const openRes = await post('/api/setup/open-folder', { target: 'downloads' });
  assert.equal(openRes.status, 200);
  assert.equal((await openRes.json()).path, customDir);
  assert.deepEqual(openedFolders, [customDir]);

  // Active job blocks changing Videos Folder
  jobManager.start({ type: 'download', gameId: '200002', label: 'Downloading' });
  const busyRes = await post('/api/setup/env', { videosDir: '' });
  assert.equal(busyRes.status, 409);
  jobManager.finishActive('succeeded');

  // Empty videosDir resets back to default downloads folder
  const resetRes = await post('/api/setup/env', { videosDir: '' });
  assert.equal(resetRes.status, 200);
  const resetBody = await resetRes.json();
  assert.equal(resetBody.downloadsDir, defaultDownloads);
  assert.equal(resetBody.setup.envFile.videosDir, '');
  assert.deepEqual(videosDirEvents, [defaultDownloads, customDir, defaultDownloads]);

  state = await (await fetch(`${studio.url}api/state`)).json();
  assert.equal(state.downloadsDir, defaultDownloads);
  assert.equal(state.games.some((g) => g.id === '100001'), true);
});

test('POST /api/setup/pick-folder rejects concurrent requests with 409 while picker is open', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-picker-lock-'));
  let releasePicker;
  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    pickFolderImpl: () =>
      new Promise((resolve) => {
        releasePicker = resolve;
      }),
  });

  t.after(async () => {
    releasePicker?.({ canceled: true, path: '' });
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const postPick = () =>
    fetch(`${studio.url}api/setup/pick-folder`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Studio-Token': studio.token,
      },
      body: '{}',
    });

  const firstPromise = postPick();
  await new Promise((r) => setTimeout(r, 40));

  const secondRes = await postPick();
  assert.equal(secondRes.status, 409);

  releasePicker({ canceled: false, path: path.join(rootDir, 'Chosen') });
  const firstRes = await firstPromise;
  assert.equal(firstRes.status, 200);
  const firstBody = await firstRes.json();
  assert.equal(firstBody.canceled, false);
  assert.equal(firstBody.path, path.join(rootDir, 'Chosen'));
});

test('POST /api/shutdown returns 409 while a job or update is active, and 200 when idle', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-shutdown-guard-'));
  const { id, downloadsDir } = createSampleGameFixture(rootDir);
  const jobManager = createControlledJobManager();
  const dlGate = createDeferred();
  let shutdownCount = 0;

  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    jobManager,
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    updateChecker: async () => ({
      ok: true,
      available: true,
      canAutoInstall: true,
      currentVersion: '0.2.0',
      latestVersion: '0.3.0',
      installerAsset: {
        name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
        size: 1024,
        url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
      },
      checksumAsset: {
        name: 'SHA256SUMS.txt',
        size: 128,
        url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/SHA256SUMS.txt',
      },
    }),
    updateDownloader: async ({ installerAsset }) => {
      await dlGate.promise;
      return {
        installerPath: path.join(rootDir, installerAsset.name),
        sha256: 'b'.repeat(64),
        verified: true,
      };
    },
    onShutdown: () => {
      shutdownCount += 1;
    },
  });

  t.after(async () => {
    dlGate.resolve();
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const headers = { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token };
  const postShutdown = () => fetch(`${studio.url}api/shutdown`, { method: 'POST', headers, body: '{}' });

  // Active job blocks /api/shutdown with 409
  jobManager.start({ type: 'download', gameId: id, label: 'Downloading game' });
  const jobBusyRes = await postShutdown();
  assert.equal(jobBusyRes.status, 409);
  assert.equal(shutdownCount, 0);
  jobManager.finishActive('succeeded');

  // Active update download blocks /api/shutdown with 409, then restores idle when download fails
  await fetch(`${studio.url}api/updates/check`, { method: 'POST', headers, body: '{}' });
  const installPromise = fetch(`${studio.url}api/updates/install`, { method: 'POST', headers, body: '{}' });
  await new Promise((r) => setTimeout(r, 30));

  const updBusyRes = await postShutdown();
  assert.equal(updBusyRes.status, 409);
  assert.equal(shutdownCount, 0);

  // Simulate post-download job contention so install aborts cleanly without stopping server
  jobManager.start({ type: 'render', gameId: id, label: 'Render' });
  dlGate.resolve();
  const installRes = await installPromise;
  assert.equal(installRes.status, 409);
  jobManager.finishActive('succeeded');

  // Once idle, /api/shutdown returns 200 and shuts down
  const okRes = await postShutdown();
  assert.equal(okRes.status, 200);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shutdownCount, 1);
});

test('In-flight update check finishing or failing during install download does not overwrite busy state', async (t) => {
  for (const mode of ['resolve-error', 'reject']) {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-upd-race-'));
    const { id, downloadsDir } = createSampleGameFixture(rootDir);
    const jobManager = createControlledJobManager();
    const check2Gate = createDeferred();
    const dlGate = createDeferred();
    let checkCalls = 0;
    let launchedCount = 0;

    const verifiedInfo = {
      ok: true,
      available: true,
      canAutoInstall: true,
      currentVersion: '0.2.0',
      latestVersion: '0.3.0',
      installerAsset: {
        name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
        size: 2048,
        url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
      },
      checksumAsset: {
        name: 'SHA256SUMS.txt',
        size: 128,
        url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/SHA256SUMS.txt',
      },
    };

    const studio = await startStudioServer({
      port: 0,
      explicitPort: true,
      openInBrowser: false,
      rootDir,
      downloadsDir,
      jobManager,
      fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
      updateChecker: async () => {
        checkCalls += 1;
        if (checkCalls === 1) return verifiedInfo;
        await check2Gate.promise;
        if (mode === 'reject') {
          throw new Error('stale network failure');
        }
        return {
          ok: false,
          available: false,
          canAutoInstall: false,
          currentVersion: '0.2.0',
          latestVersion: '0.2.0',
          error: 'stale check failure',
        };
      },
      updateDownloader: async ({ installerAsset }) => {
        await dlGate.promise;
        return {
          installerPath: path.join(rootDir, installerAsset.name),
          sha256: 'c'.repeat(64),
          verified: true,
        };
      },
      onUpdateReady: () => {
        launchedCount += 1;
      },
    });

    const cleanup = async () => {
      check2Gate.resolve();
      dlGate.resolve();
      await studio.close();
      fs.rmSync(rootDir, { recursive: true, force: true });
    };

    try {
      const headers = { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token };

      // 1. Populate initial available update
      const c1 = await fetch(`${studio.url}api/updates/check`, { method: 'POST', headers, body: '{}' });
      assert.equal(c1.status, 200);

      // 2. Start a background check that stalls in updateChecker
      const staleCheckPromise = fetch(`${studio.url}api/updates/check`, { method: 'POST', headers, body: '{}' });
      await new Promise((r) => setTimeout(r, 20));

      // 3. Begin update install while the earlier check is still in flight
      const installPromise = fetch(`${studio.url}api/updates/install`, { method: 'POST', headers, body: '{}' });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(studio.isBusy(), true);

      // 4. Complete/fail the earlier update check while downloading — must NOT clobber downloading state
      check2Gate.resolve();
      const staleCheckRes = await staleCheckPromise;
      assert.equal(staleCheckRes.status, 200);

      const stateMid = await (await fetch(`${studio.url}api/state`)).json();
      assert.equal(stateMid.update.status, 'downloading');
      assert.equal(stateMid.update.error, '');
      assert.equal(stateMid.update.info.latestVersion, '0.3.0');
      assert.equal(stateMid.busy.busy, true);
      assert.equal(studio.isBusy(), true);

      // Concurrency guards still hold while downloading
      const blockedJob = await fetch(`${studio.url}api/games/download`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ target: id }),
      });
      assert.equal(blockedJob.status, 409);
      const blockedShutdown = await fetch(`${studio.url}api/shutdown`, { method: 'POST', headers, body: '{}' });
      assert.equal(blockedShutdown.status, 409);

      // 5. Release download and verify installation proceeds cleanly
      dlGate.resolve();
      const instRes = await installPromise;
      assert.equal(instRes.status, 200);
      const instBody = await instRes.json();
      assert.equal(instBody.installing, true);
      assert.equal(instBody.verified, true);
      assert.equal(launchedCount, 1);
    } finally {
      await cleanup();
    }
  }
});

test('Prepare continues without a tab, stops at review and protects previous edits', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-prepare-'));
  const jobManager = createControlledJobManager();
  const notices = [];
  const studio = await startStudioServer({
    rootDir, port: 0, openInBrowser: false, jobManager,
    fetchImpl: async () => Response.json({ games: [] }),
    onNotify: message => notices.push(message),
  });
  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  const start = async (id, prepare = true) => {
    const response = await fetch(studio.url + 'api/games/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
      body: JSON.stringify({ target: id, prepare, transitionSec: 0.75, endBlurSec: '0', postGameSec: '', chapterLeadSec: null }),
    });
    assert.equal(response.status, 200);
    assert.equal(jobManager.started.at(-1).job.type, 'download');
    const raw = path.join(rootDir, 'downloads', id + '.mp4');
    fs.writeFileSync(raw, 'video fixture');
    return raw;
  };
  const raw = await start('710');
  jobManager.finishActive();
  assert.equal(studio.isBusy(), true);
  const analysis = jobManager.started.at(-1).opts;
  assert.equal(analysis.gameId, '710');
  assert.equal(analysis.type, 'analyze');
  assert.deepEqual(analysis.args, [raw, '--analyze-only', '--yes', '--transition', '0.75', '--end-blur', '0']);
  jobManager.finishActive();
  assert.equal(studio.isBusy(), false);
  assert.match(notices[0], /review/);
  for (const status of ['failed', 'cancelled']) {
    await start('711');
    jobManager.finishActive(status);
    assert.equal(studio.isBusy(), false);
  }
  await start('712', false);
  jobManager.finishActive();
  assert.equal(studio.isBusy(), false);
  await start('713');
  const plan = path.join(rootDir, 'downloads', '713.plan.json');
  fs.writeFileSync(plan, '{}');
  jobManager.finishActive();
  assert.equal(studio.isBusy(), false);
  assert.equal(fs.readFileSync(plan, 'utf8'), '{}');
  assert.equal(jobManager.started.filter(({ job }) => job.type === 'analyze').length, 1);
});

test('Automatic sync permits download and prepare while protecting folder and update changes', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-auto-sync-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir);
  const jobManager = createControlledJobManager();
  const started = createDeferred();
  const listings = createDeferred();
  const studio = await startStudioServer({
    rootDir, downloadsDir, jobManager, port: 0, openInBrowser: false,
    fetchImpl: async () => Response.json({ games: [] }),
    syncBlackBearImpl: async () => { started.resolve(); return listings.promise; },
  });
  t.after(async () => {
    listings.resolve([]);
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  const post = (route, body = {}) => fetch(studio.url + 'api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify(body),
  });
  const sync = post('sync-blackbear', { automatic: true });
  await started.promise;
  assert.equal(studio.isBusy(), false);
  assert.equal((await post('setup/env', { videosDir: '' })).status, 409);
  assert.equal((await post('updates/install')).status, 409);
  assert.equal((await post('games/download', { target: '701', prepare: true })).status, 200);
  fs.writeFileSync(path.join(downloadsDir, '701.mp4'), 'video');
  jobManager.finishActive();
  assert.equal(jobManager.started.at(-1).job.type, 'analyze');
  listings.resolve([]);
  assert.equal((await sync).status, 200);
  assert.equal((await (await post('sync-blackbear', { automatic: true })).json()).skipped, true);
  jobManager.finishActive();
});

test('Manual BlackBear sync blocks folder changes and jobs, then exposes only safe errors', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-sync-'));
  let release, started;
  const running = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let failure = new BlackBearSyncError('Install Edge or Chrome to sync BlackBear TV.');
  const studio = await startStudioServer({
    rootDir, port: 0, openInBrowser: false,
    fetchImpl: async () => Response.json({ games: [] }),
    syncBlackBearImpl: async () => { started(); await gate; throw failure; },
  });
  t.after(async () => {
    release();
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
  const post = (route, body = {}) => fetch(studio.url + 'api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify(body),
  });
  const pending = post('sync-blackbear');
  await running;
  assert.equal(studio.isBusy(), true);
  assert.equal((await post('setup/env', { videosDir: '' })).status, 409);
  assert.equal((await post('games/download', { target: '701' })).status, 409);
  assert.equal((await post('sync-blackbear')).status, 409);
  assert.deepEqual(await (await post('sync-blackbear', { automatic: true })).json(), { ok: true, skipped: true });
  release();
  const response = await pending;
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, failure.message);
  assert.equal(studio.isBusy(), false);
  failure = new Error('api_key=secret');
  assert.doesNotMatch(await (await post('sync-blackbear')).text(), /secret/);
});

test('Unified /api/refresh-games handles combined success, partial failure, busy state, and automatic mode', async t => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-refresh-all-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir);
  const jobManager = createControlledJobManager();

  let leagueFail = false;
  let bbMode = 'ok';
  let bbGate = null;
  let autoAborted = false;

  const studio = await startStudioServer({
    rootDir,
    downloadsDir,
    jobManager,
    port: 0,
    openInBrowser: false,
    fetchImpl: async () => {
      if (leagueFail) throw new Error('league down');
      return Response.json({
        schema: 'games-v1',
        season: 4,
        games: [{ away: 'Whalers', home: 'Reapers', date: '2026-12-08', num: 12, blackbearId: 701 }],
      });
    },
    syncBlackBearImpl: async (signal) => {
      signal?.addEventListener('abort', () => { autoAborted = true; }, { once: true });
      if (bbGate) await bbGate.promise;
      if (bbMode === 'safe-err') throw new BlackBearSyncError('Install Edge or Chrome to sync BlackBear TV.');
      if (bbMode === 'secret-err') throw new Error('api_key=top-secret-token');
      return [{ away: 'Black Squadron', home: 'Reapers', date: '2026-12-09', start: Date.now(), blackbearId: 702 }];
    },
  });
  t.after(async () => {
    bbGate?.resolve();
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const post = (route, body = {}) => fetch(studio.url + 'api/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify(body),
  });

  // 1. Combined manual refresh updates both sources.
  const bothRes = await post('refresh-games');
  assert.equal(bothRes.status, 200);
  const both = await bothRes.json();
  assert.equal(both.ok, true);
  assert.equal(both.leagueOk, true);
  assert.equal(both.blackbearOk, true);
  assert.equal(both.count, 1);

  // 2. League offline + BlackBear succeeds -> 200 with blackbearOk=true.
  leagueFail = true;
  const bbOnlyRes = await post('refresh-games');
  assert.equal(bbOnlyRes.status, 200);
  const bbOnly = await bbOnlyRes.json();
  assert.equal(bbOnly.leagueOk, false);
  assert.equal(bbOnly.blackbearOk, true);

  // 3. League succeeds + BlackBear fails -> 200 with safe message (never leaks secret).
  leagueFail = false;
  bbMode = 'safe-err';
  const leagueOnlyRes = await post('refresh-games');
  assert.equal(leagueOnlyRes.status, 200);
  const leagueOnly = await leagueOnlyRes.json();
  assert.equal(leagueOnly.leagueOk, true);
  assert.equal(leagueOnly.blackbearOk, false);
  assert.equal(leagueOnly.blackbearError, 'Install Edge or Chrome to sync BlackBear TV.');

  bbMode = 'secret-err';
  const maskedText = await (await post('refresh-games')).text();
  assert.doesNotMatch(maskedText, /top-secret-token/);

  // 4. Both fail -> 502.
  leagueFail = true;
  bbMode = 'safe-err';
  const bothFailRes = await post('refresh-games');
  assert.equal(bothFailRes.status, 502);

  // 5. Concurrent manual refresh blocks jobs with 409, while automatic mode allows downloads and skips duplicates.
  leagueFail = false;
  bbMode = 'ok';
  bbGate = createDeferred();
  const manualPending = post('refresh-games');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await post('games/download', { target: '701' })).status, 409);
  assert.deepEqual(await (await post('refresh-games', { automatic: true })).json(), { ok: true, skipped: true });
  bbGate.resolve();
  assert.equal((await manualPending).status, 200);

  // 6. Fresh cache skips automatic refresh until server restarts on an empty/stale cache; close aborts background sync.
  assert.deepEqual(await (await post('refresh-games', { automatic: true })).json(), { ok: true, skipped: true });
  // Simulate closing while an automatic refresh is active in a fresh studio instance with stale cache.
  const staleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-refresh-abort-'));
  const abortGate = createDeferred();
  const studio2 = await startStudioServer({
    rootDir: staleRoot,
    port: 0,
    openInBrowser: false,
    fetchImpl: async () => Response.json({ schema: 'games-v1', season: 4, games: [] }),
    syncBlackBearImpl: async (signal) => {
      signal?.addEventListener('abort', () => { autoAborted = true; abortGate.resolve(); }, { once: true });
      await abortGate.promise;
      return [];
    },
  });
  t.after(async () => {
    abortGate.resolve();
    await studio2.close();
    fs.rmSync(staleRoot, { recursive: true, force: true });
  });
  autoAborted = false;
  const bg = fetch(studio2.url + 'api/refresh-games', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio2.token },
    body: JSON.stringify({ automatic: true }),
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(studio2.isBusy(), false);
  await studio2.close();
  assert.equal(autoAborted, true);
  await bg.catch(() => {});
});
