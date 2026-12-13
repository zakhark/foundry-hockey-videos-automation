import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { startStudioServer } from '../src/studio.mjs';

function createMockJobManager() {
  const started = [];
  let active = null;
  let seq = 0;
  return {
    started,
    setActive(job) {
      active = job;
    },
    assertIdle() {
      if (active && (active.status === 'running' || active.status === 'cancelling')) {
        const err = new Error(`Another task (${active.label}) is already running.`);
        err.statusCode = 409;
        throw err;
      }
    },
    subscribe() {
      return () => {};
    },
    getSnapshot() {
      return { activeJob: active, recentJobs: [] };
    },
    start(opts) {
      this.assertIdle();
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

function decodeHtml(str) {
  return String(str ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseFormControls(html) {
  const controls = new Map();
  const getAttr = (attrs, name) => {
    const m = attrs.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
    return m ? decodeHtml(m[1]) : null;
  };

  for (const m of html.matchAll(/<input\b([^>]*)>/gi)) {
    const attrs = m[1];
    const id = getAttr(attrs, 'id');
    if (!id) continue;
    controls.set(id, {
      id,
      value: getAttr(attrs, 'value') ?? '',
      checked: /\bchecked\b/i.test(attrs),
      style: {},
    });
  }

  for (const m of html.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
    const id = getAttr(m[1], 'id');
    if (!id) continue;
    controls.set(id, {
      id,
      value: decodeHtml(m[2]),
      style: {},
    });
  }

  for (const m of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const id = getAttr(m[1], 'id');
    if (!id) continue;
    const options = [...m[2].matchAll(/<option\b([^>]*)>/gi)].map((om) => ({
      value: getAttr(om[1], 'value') ?? '',
      selected: /\bselected\b/i.test(om[1]),
    }));
    const selectedOpt = options.find((o) => o.selected) || options[0];
    controls.set(id, {
      id,
      value: selectedOpt ? selectedOpt.value : '',
      style: {},
    });
  }

  return controls;
}

function createDomSandbox(studioUrl, initialHash) {
  const makeStaticEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = this.listeners[type] || [];
      this.listeners[type].push(fn);
    },
    getAttribute() {
      return null;
    },
    setAttribute() {},
  });

  const staticIds = [
    'btnTheme',
    'btnRefreshAll',
    'btnShutdown',
    'updateBanner',
    'updateOverlay',
    'updateOverlayMsg',
    'globalAlert',
    'mainView',
    'doneOverlay',
    'navGames',
    'navSetup',
    'ssePill',
    'activeJobPill',
  ];
  const staticEls = new Map(staticIds.map((id) => [id, makeStaticEl(id)]));
  let dynamicEls = new Map();

  const mainView = staticEls.get('mainView');
  let mainHtml = '';
  let renderSeq = 0;
  Object.defineProperty(mainView, 'innerHTML', {
    get() {
      return mainHtml;
    },
    set(val) {
      mainHtml = String(val ?? '');
      dynamicEls = parseFormControls(mainHtml);
      renderSeq += 1;
    },
  });

  const eventSources = [];
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      eventSources.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, payload) {
      const fns = this.listeners.get(type) || [];
      const event = { data: JSON.stringify(payload) };
      return Promise.all(fns.map((fn) => fn(event)));
    }
  }

  const sandbox = {
    URL,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    Error,
    RegExp,
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    location: { hash: initialHash },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    EventSource: MockEventSource,
    addEventListener() {},
    document: {
      documentElement: makeStaticEl('html'),
      getElementById(id) {
        return staticEls.get(id) || dynamicEls.get(id) || null;
      },
    },
    fetch: (input, init) => fetch(new URL(String(input), studioUrl).href, init),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return {
    sandbox,
    getEventSource: () => eventSources[0],
    getRenderSeq: () => renderSeq,
  };
}

async function waitForCondition(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for Studio UI state update');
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
    body: JSON.stringify({ upscale: null, transitionSec: '', endBlurSec: null, chapterLeadSec: '  ' }),
  });
  assert.equal(resetRes.status, 200);
  const resetJson = await resetRes.json();
  assert.equal(resetJson.plan.upscale, null);
  assert.equal(resetJson.plan.transitionSec, 0.5);
  assert.equal(resetJson.plan.endBlurSec, 2);
  assert.equal(resetJson.plan.chapterLeadSec, 7);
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

test('POST render and upload reject 409 Conflict before writing any files when a job is active', async (t) => {
  const { studio, id, downloadsDir, jobManager } = await createStudioTestHarness(t);

  const planPath = path.join(downloadsDir, `${id}.plan.json`);
  const metaPath = path.join(downloadsDir, `${id}.meta.json`);
  const chaptersPath = path.join(downloadsDir, `${id}.chapters.txt`);

  const planBefore = fs.readFileSync(planPath, 'utf8');
  const metaBefore = fs.readFileSync(metaPath, 'utf8');
  const chaptersBefore = fs.readFileSync(chaptersPath, 'utf8');

  jobManager.setActive({
    id: 'busy-1',
    type: 'render',
    gameId: id,
    label: `Render Watch #${id}`,
    status: 'running',
  });

  const renderRes = await fetch(`${studio.url}api/games/${id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      upscale: '4k',
      transitionSec: 3,
      endBlurSec: 4,
      chapterLeadSec: 12,
    }),
  });
  assert.equal(renderRes.status, 409);
  assert.equal(fs.readFileSync(planPath, 'utf8'), planBefore);
  assert.equal(fs.readFileSync(chaptersPath, 'utf8'), chaptersBefore);

  const uploadRes = await fetch(`${studio.url}api/games/${id}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      title: 'Should Not Write',
      privacy: 'private',
      extraDescription: 'Conflict note',
      chaptersText: '00:00 Overwritten\n',
    }),
  });
  assert.equal(uploadRes.status, 409);
  assert.equal(fs.readFileSync(metaPath, 'utf8'), metaBefore);
  assert.equal(fs.readFileSync(chaptersPath, 'utf8'), chaptersBefore);
  assert.equal(jobManager.started.length, 0);
});

test('Open Upload page refreshes regenerated chapters on Analyze/Render completion without losing edits', async (t) => {
  const { studio, id, downloadsDir, jobManager } = await createStudioTestHarness(t);
  const res = await fetch(studio.url);
  assert.equal(res.status, 200);
  const html = await res.text();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> in Studio HTML');

  const { sandbox, getEventSource, getRenderSeq } = createDomSandbox(studio.url, `#/game/${id}/upload`);
  vm.runInNewContext(scriptMatch[1], sandbox);

  await waitForCondition(() => Boolean(sandbox.document.getElementById('ytChaptersText')));
  assert.equal(
    sandbox.document.getElementById('ytChaptersText').value,
    '00:00 Game Start\n03:55 Goal - Sk8Balls (1-0)\n'
  );

  // User leaves Upload open and edits visibility + description note while another job finishes
  sandbox.document.getElementById('ytPrivacy').value = 'public';
  sandbox.document.getElementById('ytExtraDesc').value = 'Playoff note';

  const renderRegenerated = '00:00 Game Start\n04:10 Regenerated After Render\n';
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), renderRegenerated, 'utf8');

  const seqBeforeRenderFinish = getRenderSeq();
  await getEventSource().emit('job-finished', {
    id: 'job-render-1',
    type: 'render',
    gameId: id,
    label: `Render Watch #${id}`,
    status: 'succeeded',
  });
  await waitForCondition(
    () =>
      getRenderSeq() > seqBeforeRenderFinish &&
      sandbox.document.getElementById('ytChaptersText')?.value === renderRegenerated
  );

  assert.equal(sandbox.document.getElementById('ytPrivacy').value, 'public');
  assert.equal(sandbox.document.getElementById('ytExtraDesc').value, 'Playoff note');

  // Verify analyze completion also updates the open Upload textarea with newly generated chapters
  const analyzeRegenerated = '00:00 Game Start\n05:20 Regenerated After Analyze\n';
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), analyzeRegenerated, 'utf8');

  const seqBeforeAnalyzeFinish = getRenderSeq();
  await getEventSource().emit('job-finished', {
    id: 'job-analyze-1',
    type: 'analyze',
    gameId: id,
    label: `Analyze Watch #${id}`,
    status: 'succeeded',
  });
  await waitForCondition(
    () =>
      getRenderSeq() > seqBeforeAnalyzeFinish &&
      sandbox.document.getElementById('ytChaptersText')?.value === analyzeRegenerated
  );

  assert.equal(sandbox.document.getElementById('ytPrivacy').value, 'public');
  assert.equal(sandbox.document.getElementById('ytExtraDesc').value, 'Playoff note');

  // Triggering Upload now sends the regenerated chapters and preserved user selections
  await sandbox.runUploadStep(id);
  assert.equal(jobManager.started.length, 1);
  assert.ok(jobManager.started[0].opts.args.includes('public'));
  assert.ok(jobManager.started[0].opts.args.includes('Playoff note'));
  assert.equal(
    fs.readFileSync(path.join(downloadsDir, `${id}.chapters.txt`), 'utf8'),
    analyzeRegenerated
  );
});

test('Open Upload page preserves unsaved chapter edits when Analyze fails or is cancelled without changing chapters', async (t) => {
  const { studio, id, downloadsDir } = await createStudioTestHarness(t);
  const res = await fetch(studio.url);
  assert.equal(res.status, 200);
  const html = await res.text();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> in Studio HTML');

  const { sandbox, getEventSource, getRenderSeq } = createDomSandbox(studio.url, `#/game/${id}/upload`);
  vm.runInNewContext(scriptMatch[1], sandbox);

  await waitForCondition(() => Boolean(sandbox.document.getElementById('ytChaptersText')));

  const draftChapters = '00:00 Game Start\n03:55 Unsaved Draft Goal\n';
  sandbox.document.getElementById('ytPrivacy').value = 'public';
  sandbox.document.getElementById('ytExtraDesc').value = 'Draft note';
  sandbox.document.getElementById('ytChaptersText').value = draftChapters;

  const seqBeforeFail = getRenderSeq();
  await getEventSource().emit('job-finished', {
    id: 'job-analyze-fail',
    type: 'analyze',
    gameId: id,
    label: `Analyze Watch #${id}`,
    status: 'failed',
    error: 'FFmpeg error',
  });
  await waitForCondition(() => getRenderSeq() > seqBeforeFail);

  assert.equal(sandbox.document.getElementById('ytChaptersText').value, draftChapters);
  assert.equal(sandbox.document.getElementById('ytPrivacy').value, 'public');
  assert.equal(sandbox.document.getElementById('ytExtraDesc').value, 'Draft note');

  const seqBeforeCancel = getRenderSeq();
  await getEventSource().emit('job-finished', {
    id: 'job-analyze-cancel',
    type: 'analyze',
    gameId: id,
    label: `Analyze Watch #${id}`,
    status: 'cancelled',
  });
  await waitForCondition(() => getRenderSeq() > seqBeforeCancel);

  assert.equal(sandbox.document.getElementById('ytChaptersText').value, draftChapters);
  assert.equal(sandbox.document.getElementById('ytPrivacy').value, 'public');
  assert.equal(sandbox.document.getElementById('ytExtraDesc').value, 'Draft note');

  // When Analyze succeeds and writes new chapters on disk, the open Upload textarea updates
  const newlyGenerated = '00:00 Game Start\n04:45 Fresh Analyze Goal\n';
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), newlyGenerated, 'utf8');

  const seqBeforeSuccess = getRenderSeq();
  await getEventSource().emit('job-finished', {
    id: 'job-analyze-ok',
    type: 'analyze',
    gameId: id,
    label: `Analyze Watch #${id}`,
    status: 'succeeded',
  });
  await waitForCondition(
    () =>
      getRenderSeq() > seqBeforeSuccess &&
      sandbox.document.getElementById('ytChaptersText')?.value === newlyGenerated
  );
  assert.equal(sandbox.document.getElementById('ytPrivacy').value, 'public');
  assert.equal(sandbox.document.getElementById('ytExtraDesc').value, 'Draft note');
});

test('Close Studio button disables while busy and keeps overlay hidden when shutdown returns 409', async (t) => {
  const { studio, id, jobManager } = await createStudioTestHarness(t);
  const res = await fetch(studio.url);
  assert.equal(res.status, 200);
  const html = await res.text();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> in Studio HTML');

  const { sandbox, getEventSource } = createDomSandbox(studio.url, `#/game/${id}/upload`);
  vm.runInNewContext(scriptMatch[1], sandbox);

  const btnShutdown = sandbox.document.getElementById('btnShutdown');
  const doneOverlay = sandbox.document.getElementById('doneOverlay');
  const globalAlert = sandbox.document.getElementById('globalAlert');

  await waitForCondition(() => Boolean(getEventSource()) && Boolean(sandbox.document.getElementById('ytChaptersText')));
  assert.equal(btnShutdown.disabled, false);

  // Active job via SSE disables Close Studio button, and job-finished re-enables it
  await getEventSource().emit('job-started', {
    id: 'job-dl-1',
    type: 'download',
    gameId: id,
    label: `Download Watch #${id}`,
    status: 'running',
  });
  assert.equal(btnShutdown.disabled, true);
  assert.match(btnShutdown.title, /Wait for the current task/i);

  await getEventSource().emit('job-finished', {
    id: 'job-dl-1',
    type: 'download',
    gameId: id,
    label: `Download Watch #${id}`,
    status: 'succeeded',
  });
  await waitForCondition(() => btnShutdown.disabled === false);

  // Active update progress via SSE disables Close Studio, and idle state re-enables it
  await getEventSource().emit('update-progress', { status: 'downloading', pct: 25 });
  assert.equal(btnShutdown.disabled, true);
  await getEventSource().emit('state', {
    update: { status: 'idle', info: null, progress: null, error: '' },
    busy: { busy: false, kind: null, label: 'Ready' },
  });
  assert.equal(btnShutdown.disabled, false);

  // Race: server starts a job before the UI tab knows; clicking Close Studio hits 409
  const raceJob = {
    id: 'job-race-1',
    type: 'download',
    gameId: id,
    label: 'Race Download',
    status: 'running',
  };
  jobManager.setActive(raceJob);
  const clickHandlers = btnShutdown.listeners.click || [];
  assert.equal(clickHandlers.length, 1);
  await clickHandlers[0]();

  assert.notEqual(doneOverlay.style.display, 'grid');
  assert.match(globalAlert.innerHTML, /Race Download/i);
  await waitForCondition(() => btnShutdown.disabled === true);

  // After job finishes, clicking Close Studio succeeds and displays doneOverlay
  jobManager.setActive(null);
  await getEventSource().emit('job-finished', {
    ...raceJob,
    status: 'succeeded',
  });
  await waitForCondition(() => btnShutdown.disabled === false);
  await clickHandlers[0]();
  assert.equal(doneOverlay.style.display, 'grid');
});
