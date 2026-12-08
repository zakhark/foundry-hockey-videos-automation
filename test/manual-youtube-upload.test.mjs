import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { extractYoutubeVideoId, normalizeYoutubeUrl } from '../src/analytics.mjs';
import { buildReviewHtml } from '../src/review-ui.mjs';
import { startStudioServer } from '../src/studio.mjs';
import { buildFullDescription, hasYoutubeOAuth, parseArgs, saveYoutubeMetadata } from '../src/upload.mjs';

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

function createStudioDomSandbox(studioUrl, initialHash) {
  const makeStaticEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {},
    getAttribute() {
      return null;
    },
    setAttribute() {},
  });

  const staticIds = [
    'btnTheme',
    'btnRefreshAll',
    'btnShutdown',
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

  class MockEventSource {
    addEventListener() {}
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
    getMainHtml: () => mainHtml,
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

async function createStudioHarness(t, { withYoutubeOAuth = false, withEditedVideo = true } = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-manual-yt-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  if (withYoutubeOAuth) {
    const authDir = path.join(rootDir, '.auth');
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(
      path.join(authDir, 'youtube-client.json'),
      JSON.stringify({ installed: { client_id: 'cid', client_secret: 'csec' } })
    );
    fs.writeFileSync(path.join(authDir, 'youtube-token.json'), JSON.stringify({ refresh_token: 'rtok' }));
  }

  const id = '998877';
  fs.writeFileSync(path.join(downloadsDir, `${id}.mp4`), 'raw-video');
  if (withEditedVideo) {
    fs.writeFileSync(path.join(downloadsDir, `${id}.edited.mp4`), 'edited-video');
  }
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.meta.json`),
    JSON.stringify({
      watchId: id,
      date: '2026-12-06',
      teams: 'Sk8Balls vs Clockwork Orange',
      away: 'Sk8Balls',
      home: 'Clockwork Orange',
    })
  );
  fs.writeFileSync(
    path.join(downloadsDir, `${id}.plan.json`),
    JSON.stringify({
      input: path.join(downloadsDir, `${id}.mp4`),
      duration: 3600,
      date: '2026-12-06',
      teams: 'Sk8Balls vs Clockwork Orange',
      segments: [{ period: 1, start: 60, end: 1200 }],
      goals: [{ period: 1, rawTime: 300, editedTime: 240, score: '1-0', scoringTeam: 'Sk8Balls' }],
    })
  );
  fs.writeFileSync(path.join(downloadsDir, `${id}.chapters.txt`), '00:00 Game Start\n03:55 Goal - Sk8Balls (1-0)\n');

  const revealedPaths = [];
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
    revealFileImpl: (p) => {
      revealedPaths.push(p);
    },
  });

  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  return { studio, id, rootDir, downloadsDir, revealedPaths };
}

test('extractYoutubeVideoId and normalizeYoutubeUrl handle YouTube and Studio URLs', () => {
  const sampleId = 'dQw4w9WgXcQ';
  assert.equal(extractYoutubeVideoId(sampleId), sampleId);
  assert.equal(extractYoutubeVideoId(`https://youtu.be/${sampleId}?si=abc`), sampleId);
  assert.equal(extractYoutubeVideoId(`https://www.youtube.com/watch?v=${sampleId}&t=42s`), sampleId);
  assert.equal(extractYoutubeVideoId(`https://m.youtube.com/watch?v=${sampleId}`), sampleId);
  assert.equal(extractYoutubeVideoId(`https://www.youtube.com/shorts/${sampleId}`), sampleId);
  assert.equal(extractYoutubeVideoId(`https://www.youtube.com/live/${sampleId}?feature=share`), sampleId);
  assert.equal(extractYoutubeVideoId(`https://studio.youtube.com/video/${sampleId}/edit`), sampleId);

  assert.equal(extractYoutubeVideoId('not-a-url'), '');
  assert.equal(extractYoutubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), '');
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/upload'), '');

  assert.equal(
    normalizeYoutubeUrl(`https://studio.youtube.com/video/${sampleId}/edit`),
    `https://www.youtube.com/watch?v=${sampleId}`
  );
  assert.equal(normalizeYoutubeUrl(`https://youtu.be/${sampleId}`), `https://www.youtube.com/watch?v=${sampleId}`);
});

test('upload CLI helpers handle --manual flag, OAuth checks, combined description, and meta persistence', (t) => {
  const parsed = parseArgs(['downloads/110421.edited.mp4', '--manual', '--no-ui', '--privacy', 'public']);
  assert.equal(parsed.manual, true);
  assert.equal(parsed.useUi, false);
  assert.equal(parsed.privacy, 'public');
  assert.equal(parsed.video, 'downloads/110421.edited.mp4');

  assert.equal(buildFullDescription('Playoff game', '00:00 Game Start\n05:10 Goal'), 'Playoff game\n\n00:00 Game Start\n05:10 Goal');
  assert.equal(buildFullDescription('', '00:00 Game Start\n'), '00:00 Game Start');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-upload-helpers-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const clientPath = path.join(tmpDir, 'youtube-client.json');
  const tokenPath = path.join(tmpDir, 'youtube-token.json');
  assert.equal(hasYoutubeOAuth(clientPath, tokenPath), false);
  fs.writeFileSync(clientPath, JSON.stringify({ installed: { client_id: 'a', client_secret: 'b' } }));
  assert.equal(hasYoutubeOAuth(clientPath, tokenPath), false);
  fs.writeFileSync(tokenPath, JSON.stringify({ refresh_token: 'r' }));
  assert.equal(hasYoutubeOAuth(clientPath, tokenPath), true);

  const metaPath = path.join(tmpDir, '110421.meta.json');
  fs.writeFileSync(metaPath, JSON.stringify({ watchId: '110421', date: '2026-12-06' }));
  const saved = saveYoutubeMetadata(metaPath, {
    youtubeUrl: 'https://studio.youtube.com/video/AbCdEf12345/edit',
    uploadSettings: { title: 'Game Title', privacy: 'unlisted', extraDescription: 'Note' },
  });
  assert.equal(saved.watchId, '110421');
  assert.equal(saved.youtubeVideoId, 'AbCdEf12345');
  assert.equal(saved.youtubeUrl, 'https://www.youtube.com/watch?v=AbCdEf12345');
  assert.deepEqual(saved.uploadSettings, { title: 'Game Title', privacy: 'unlisted', extraDescription: 'Note' });
});

test('buildReviewHtml upload mode compiles cleanly and renders manual browser upload controls when OAuth is absent', () => {
  const html = buildReviewHtml({
    mode: 'upload',
    oauthReady: false,
    videoPath: 'downloads/110421.edited.mp4',
    title: '2026-12-06 Sk8Balls vs Clockwork Orange',
    privacy: 'unlisted',
    extraDescription: 'Playoff note',
    chapters: [{ time: '00:00', label: 'Game Start' }],
  });
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(match, 'Expected inline <script> in review-ui HTML');
  assert.doesNotThrow(() => new Function(match[1]));
  assert.match(html, /https:\/\/www\.youtube\.com\/upload/);
  assert.match(html, /Copy full description/);
  assert.match(html, /ytManualUrl/);
});

test('Studio manual upload endpoints persist YouTube URL, reveal file, validate inputs, and allow clearing', async (t) => {
  const { studio, id, downloadsDir, revealedPaths } = await createStudioHarness(t, { withYoutubeOAuth: false });

  const detailBefore = await (await fetch(`${studio.url}api/games/${id}`)).json();
  assert.equal(detailBefore.uploadVideoKind, 'edited');
  assert.equal(detailBefore.uploadVideoPath, path.join(downloadsDir, `${id}.edited.mp4`));
  assert.equal(detailBefore.summary.steps.upload, false);

  const revealRes = await fetch(`${studio.url}api/games/${id}/reveal-video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({}),
  });
  assert.equal(revealRes.status, 200);
  assert.deepEqual(revealedPaths, [path.join(downloadsDir, `${id}.edited.mp4`)]);

  // Invalid YouTube URL rejected cleanly without mutating meta/chapters
  const chaptersBefore = fs.readFileSync(path.join(downloadsDir, `${id}.chapters.txt`), 'utf8');
  const badUrlRes = await fetch(`${studio.url}api/games/${id}/youtube-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      youtubeUrl: 'https://example.com/not-youtube',
      chaptersText: '00:00 Should not save\n',
    }),
  });
  assert.equal(badUrlRes.status, 400);
  assert.equal(fs.readFileSync(path.join(downloadsDir, `${id}.chapters.txt`), 'utf8'), chaptersBefore);

  // Out-of-order chapters rejected cleanly
  const badChapRes = await fetch(`${studio.url}api/games/${id}/youtube-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      youtubeUrl: 'https://youtu.be/XyZ12345678',
      chaptersText: '05:00 Late\n01:00 Early\n',
    }),
  });
  assert.equal(badChapRes.status, 400);

  // Valid Studio URL saved and normalized
  const okRes = await fetch(`${studio.url}api/games/${id}/youtube-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({
      youtubeUrl: 'https://studio.youtube.com/video/XyZ12345678/edit',
      title: 'Manual Upload Title',
      privacy: 'public',
      extraDescription: 'Manual note',
      chaptersText: '00:00 Game Start\n04:00 Goal - Sk8Balls\n',
    }),
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.youtubeVideoId, 'XyZ12345678');
  assert.equal(okJson.youtubeUrl, 'https://www.youtube.com/watch?v=XyZ12345678');

  const detailAfter = await (await fetch(`${studio.url}api/games/${id}`)).json();
  assert.equal(detailAfter.summary.steps.upload, true);
  assert.equal(detailAfter.summary.youtubeUrl, 'https://www.youtube.com/watch?v=XyZ12345678');
  assert.deepEqual(detailAfter.uploadSettings, {
    title: 'Manual Upload Title',
    privacy: 'public',
    extraDescription: 'Manual note',
  });

  // Clearing URL removes youtubeUrl/youtubeVideoId while keeping meta/uploadSettings
  const clearRes = await fetch(`${studio.url}api/games/${id}/youtube-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({ clear: true }),
  });
  assert.equal(clearRes.status, 200);
  const detailCleared = await (await fetch(`${studio.url}api/games/${id}`)).json();
  assert.equal(detailCleared.summary.steps.upload, false);
  assert.equal(detailCleared.summary.youtubeUrl, '');
  assert.equal(detailCleared.uploadSettings.title, 'Manual Upload Title');
});

test('Studio reveal-video returns 404 when neither edited nor raw video exists', async (t) => {
  const { studio, id, downloadsDir } = await createStudioHarness(t, { withEditedVideo: false });
  fs.rmSync(path.join(downloadsDir, `${id}.mp4`));

  const res = await fetch(`${studio.url}api/games/${id}/reveal-video`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': studio.token },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 404);
});

test('Studio Upload UI defaults to manual when OAuth is absent, defaults to API when configured, and preserves form state across mode switches', async (t) => {
  const noAuth = await createStudioHarness(t, { withYoutubeOAuth: false });
  const htmlNoAuth = await (await fetch(noAuth.studio.url)).text();
  const scriptNoAuth = htmlNoAuth.match(/<script>([\s\S]*)<\/script>/)[1];

  const domNoAuth = createStudioDomSandbox(noAuth.studio.url, `#/game/${noAuth.id}/upload`);
  vm.runInNewContext(scriptNoAuth, domNoAuth.sandbox);

  await waitForCondition(() => Boolean(domNoAuth.sandbox.document.getElementById('ytManualUrl')));
  assert.match(domNoAuth.getMainHtml(), /Open YouTube Upload/);

  domNoAuth.sandbox.document.getElementById('ytTitle').value = 'Edited Draft Title';
  domNoAuth.sandbox.document.getElementById('ytManualUrl').value = 'https://youtu.be/AbCdEf12345';

  const seqBeforeApiSwitch = domNoAuth.getRenderSeq();
  domNoAuth.sandbox.setUploadMode(noAuth.id, 'api');
  await waitForCondition(() => domNoAuth.getRenderSeq() > seqBeforeApiSwitch);
  assert.equal(domNoAuth.sandbox.document.getElementById('ytTitle').value, 'Edited Draft Title');
  assert.equal(domNoAuth.sandbox.document.getElementById('ytManualUrl'), null);

  const seqBeforeManualSwitch = domNoAuth.getRenderSeq();
  domNoAuth.sandbox.setUploadMode(noAuth.id, 'manual');
  await waitForCondition(() => domNoAuth.getRenderSeq() > seqBeforeManualSwitch);
  assert.equal(domNoAuth.sandbox.document.getElementById('ytTitle').value, 'Edited Draft Title');
  assert.equal(domNoAuth.sandbox.document.getElementById('ytManualUrl').value, 'https://youtu.be/AbCdEf12345');

  // With OAuth configured, Upload defaults to API mode until user switches to manual
  const withAuth = await createStudioHarness(t, { withYoutubeOAuth: true });
  const htmlWithAuth = await (await fetch(withAuth.studio.url)).text();
  const scriptWithAuth = htmlWithAuth.match(/<script>([\s\S]*)<\/script>/)[1];
  const domWithAuth = createStudioDomSandbox(withAuth.studio.url, `#/game/${withAuth.id}/upload`);
  vm.runInNewContext(scriptWithAuth, domWithAuth.sandbox);

  await waitForCondition(() => Boolean(domWithAuth.sandbox.document.getElementById('ytTitle')));
  assert.equal(domWithAuth.sandbox.document.getElementById('ytManualUrl'), null);
  domWithAuth.sandbox.setUploadMode(withAuth.id, 'manual');
  await waitForCondition(() => Boolean(domWithAuth.sandbox.document.getElementById('ytManualUrl')));
});

test('Studio serves workflow guide HTML and screenshots under /guide/ with top-bar Guide link', async (t) => {
  const { studio } = await createStudioHarness(t);

  const rootRes = await fetch(studio.url);
  assert.equal(rootRes.status, 200);
  const rootHtml = await rootRes.text();
  assert.match(rootHtml, /<a href="\/guide\/"[^>]*id="navGuide"[^>]*>Guide<\/a>/);

  const redirRes = await fetch(`${studio.url}guide`, { redirect: 'manual' });
  assert.equal(redirRes.status, 302);
  assert.equal(redirRes.headers.get('location'), '/guide/');

  const guideRes = await fetch(`${studio.url}guide/`);
  assert.equal(guideRes.status, 200);
  assert.match(guideRes.headers.get('content-type') || '', /^text\/html/i);
  const guideHtml = await guideRes.text();
  assert.match(guideHtml, /BlackBear TV to YouTube/);

  const shotRes = await fetch(`${studio.url}guide/screenshots/studio-upload.png`);
  assert.equal(shotRes.status, 200);
  assert.equal(shotRes.headers.get('content-type'), 'image/png');
  const bytes = new Uint8Array(await shotRes.arrayBuffer());
  assert.ok(bytes.length > 100);
  assert.equal(bytes[0], 0x89);
  assert.equal(bytes[1], 0x50);

  const badRes = await fetch(`${studio.url}guide/screenshots/..%2Fworkflow-guide.html`);
  assert.equal(badRes.status, 400);
});
