import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startStudioServer } from '../src/studio.mjs';
import { JobManager } from '../src/studio-jobs.mjs';

// Use real UI, HTTP routes and events without a subscription, credentials or uploads.
class DemoJobs extends JobManager {
  start(opts) {
    this.assertIdle();
    this.active = { ...opts, id: String(this.history.length + 1), status: 'running', logs: [], pct: 10 };
    this.emit('job-started', this.serializeJob(this.active));
    return this.serializeJob(this.active);
  }
  sendInput(id, data) {
    assert.equal(id, this.active.id);
    assert.equal(data, '\n');
    this.finish('login');
    return true;
  }
  finish(type) {
    assert.equal(this.active?.type, type);
    const job = { ...this.active, status: 'succeeded', pct: 100 };
    this.active = null;
    this.history.unshift(job);
    this.emit('job-finished', this.serializeJob(job));
  }
}

const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ui-'));
process.env.FOUNDRY_DATA_DIR = rootDir;
const jobs = new DemoJobs();
const games = ['Reapers', 'Whalers', 'Flamingos', 'Kodiaks', 'Yellow Jackets', 'Sk8Balls'].map((away, i) => ({
  away, home: i === 1 ? 'Reapers' : 'UnDucks', num: 60 - i, date: '2026-12-0' + (9 - i), blackbearId: 700 + i,
}));
let revealed, finishSync;
let syncCount = 0;
const syncGate = new Promise(resolve => { finishSync = resolve; });
const studio = await startStudioServer({
  port: 0, rootDir, downloadsDir: path.join(rootDir, "downloads"),
  revealFileImpl: async file => { revealed = file; return { fallback: true }; },
  syncBlackBearImpl: async () => {
    syncCount++;
    await syncGate;
    if (syncCount === 1) return [games[1]];
    return [games[1], { away: 'Black Squadron', home: 'Reapers', date: '2026-12-07', blackbearId: 800, watchUrl: 'https://blackbearsports.tv/watch/800' }];
  }, openInBrowser: false, jobManager: jobs,
  fetchImpl: async () => Response.json({ schema: 'games-v1', season: 1, games }),
});
let browser;
try {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const interruptEvents = process.argv.includes('--interrupt-events');
  // Drop individual events or disconnect the stream to exercise completion recovery.
  if (interruptEvents) await page.addInitScript(() => {
    const NativeSource = window.EventSource;
    window.EventSource = class extends NativeSource {
      constructor(...args) { super(...args); window.testStream = this; }
      addEventListener(type, listener, options) {
        super.addEventListener(type, event => {
          if (type === 'job-finished' && window.dropFinish) return;
          listener(event);
        }, options);
      }
    };
  });
  const errors = [];
  const regressions = [];
  page.on('pageerror', err => errors.push(err.message));
  await context.route('**/*', route => {
    const request = route.request();
    if (request.resourceType() === 'media' || !request.url().startsWith(studio.url)) return route.abort();
    return route.continue();
  });
  const click = text => page.getByText(text, { exact: true }).first().click();
  const screen = async name => {
    if (process.argv.includes('--screenshots')) await page.screenshot({ path: '.tmp-' + name + '.png' });
  };
  await page.goto(studio.url);
  await page.waitForSelector('#quickStartTeamSel');
  if (process.argv.includes('--screenshots')) {
    await page.locator('#navSetup').click();
    await page.waitForSelector('#setupVideosDir');
    // Use example paths in documentation instead of the tester's profile and temp directory.
    await page.evaluate(() => {
      document.querySelectorAll('.meta-line code').forEach((el, i) => el.textContent = i ? 'Studio data' : 'D:/Hockey');
      document.querySelector('#setupVideosDir').placeholder = 'D:/Hockey';
    });
    await screen('settings');
    await page.locator('#navGames').click();
    await page.waitForSelector('#quickStartTeamSel');
  }
  await screen('welcome');
  await page.selectOption('#quickStartTeamSel', 'Whalers');
  await click('Continue');
  await click('Sign in to BlackBear TV');
  await page.waitForSelector('#setupJobHost .progress-wrap');
  const profile = path.join(rootDir, '.auth', 'browser-profile');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'fixture'), '');
  await click('Signed in — save session');
  await page.waitForSelector('#setupVideosDir');
  await click('Show my games');
  await page.waitForSelector('[data-watch]');
  assert.match(await page.locator('.game-row').first().innerText(), /Whalers/);
  assert.equal(await page.locator('[data-watch]').count(), 1);
  await page.locator('#activeJobPill').filter({ hasText: 'Syncing BlackBear TV' }).waitFor();
  await page.locator('#navSetup').click();
  await page.waitForSelector('#pickVideosFolderBtn:disabled');
  assert.equal(await page.locator('#btnShutdown').isEnabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Sign in again' }).isEnabled(), true);
  await page.locator('#activeJobPill').click();
  await page.waitForSelector('#newGameInput');
  assert.equal(syncCount, 1);
  await page.locator('#navSetup').click();
  await page.fill('#setupVideosDir', 'unsaved folder choice');
  await page.selectOption('#setupTeamSel', 'Reapers');
  finishSync();
  await page.waitForSelector('#activeJobPill', { state: 'hidden' });
  await page.waitForSelector('#pickVideosFolderBtn:enabled');
  if (await page.inputValue('#setupVideosDir') !== 'unsaved folder choice') regressions.push('sync reset folder');
  if (await page.inputValue('#setupTeamSel') !== 'Reapers') regressions.push('sync reset team');
  await page.locator('#navGames').click();
  await click('Sync BlackBear TV');
  await page.getByText(/BlackBear TV found/).waitFor();
  await click('Show all games');
  assert.equal(await page.locator('[data-watch]').count(), 7);
  assert.equal(await page.locator('.new-badge').count(), 1);
  const search = page.locator('#librarySearch');
  await search.pressSequentially('squadron');
  await page.waitForFunction(() => document.querySelectorAll('[data-watch]').length === 1);
  assert.equal(await page.locator('[data-watch]').count(), 1);
  assert.match(await page.locator('.game-row').innerText(), /Black Squadron/);
  await search.fill('December 07');
  await page.waitForFunction(() => document.querySelectorAll('[data-watch]').length === 2);
  assert.equal(await page.locator('[data-watch]').count(), 2);
  const previousSearch = await search.elementHandle();
  await search.fill('');
  await previousSearch.waitForElementState('hidden');
  await click('Show my team');
  await page.fill('#newGameInput', '710');
  await click('Download options');
  await page.uncheck('#prepareGame');
  await page.check('#chkNewHeaded');
  const blockDetail = route => route.abort();
  await page.route('**/api/games/701', blockDetail);
  await page.getByRole('link', { name: 'Whalers vs. Reapers' }).click();
  await page.waitForURL('**/#/game/701/download');
  await page.waitForSelector('#dlUrlInput');
  assert.equal(await page.inputValue('#dlUrlInput'), 'https://blackbearsports.tv/watch/701');
  await page.unroute('**/api/games/701', blockDetail);
  assert.equal(jobs.active, null);
  await click('All games');
  await page.waitForSelector('[data-watch]');
  assert.equal(await page.inputValue('#newGameInput'), '710');
  if (await page.isChecked('#prepareGame') || !await page.isChecked('#chkNewHeaded')) regressions.push('return reset download choices');
  await page.evaluate(() => localStorage.setItem('foundry-edit', JSON.stringify({
    postGameSec: '', endBlurSec: null, transitionSec: ' ', chapterLeadSec: '0',
  })));
  const download = page.waitForRequest(req => req.url().endsWith('/api/games/download'));
  await page.locator('[data-watch]').first().click();
  const options = (await download).postDataJSON();
  assert.equal(options.chapterLeadSec, '0');
  for (const key of ['transitionSec', 'endBlurSec', 'postGameSec']) assert.equal(key in options, false);
  await page.waitForURL('**/#/game/701/download');
  await page.waitForSelector('#wizardJobHost .progress-wrap');
  const base = path.join(rootDir, 'downloads', '701');
  fs.writeFileSync(base + '.mp4', '');
  jobs.finish('download');
  await page.waitForURL('**/#/game/701/process');
  await page.waitForSelector('#wizardJobHost .progress-wrap');
  assert.equal(await page.locator('.step-tab').count(), 3);
  assert.equal(await page.locator('#procTransition').isVisible(), false);
  fs.writeFileSync(base + '.plan.json', JSON.stringify({
    duration: 3000, transitionSec: 1, goals: [{ rawTime: 310, team: 'Whalers', reviewed: false }, { rawTime: 315, team: 'Reapers', reviewed: false }], segments: [{ start: 80, end: 950 }, { start: 1030, end: 1850 }, { start: 2010, end: 2910 }],
  }));
  if (interruptEvents) await page.evaluate(() => { window.dropFinish = true; });
  jobs.finish('analyze');
  await page.getByText('Re-analyze video').waitFor();
  await screen('review');
  const secondTab = await page.context().newPage();
  await secondTab.goto(studio.url + '#/game/701/process');
  await secondTab.getByText('Review cuts and goals', { exact: true }).waitFor();
  await click('Review cuts and goals');
  await page.waitForSelector('#goalCount');
  if (process.argv.includes('--screenshots')) {
    // Use illustrative rink artwork for the sample recording, never a user's video.
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.evaluate(() => {
      document.querySelector('#filePath').textContent = '701.mp4';
      const sample = document.querySelector('#vid');
      const rink = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">' +
        '<rect width="640" height="360" fill="#142c45"/><g fill="none" stroke="#568aaa" stroke-width="3">' +
        '<rect x="32" y="36" width="576" height="288" rx="86"/><path d="M216 36V324M424 36V324M320 36V324"/>' +
        '<circle cx="320" cy="180" r="50"/><circle cx="136" cy="110" r="40"/><circle cx="136" cy="250" r="40"/>' +
        '<circle cx="504" cy="110" r="40"/><circle cx="504" cy="250" r="40"/></g>' +
        '<text x="320" y="188" text-anchor="middle" fill="white" font-family="Segoe UI" font-size="22">Demo</text></svg>';
      sample.poster = 'data:image/svg+xml,' + encodeURIComponent(rink);
      const strip = document.querySelector('#filmstrip');
      strip.style.cssText = 'display:flex; gap:2px; margin-top:16px; overflow:hidden; border-radius:6px';
      for (let i = 0; i < 10; i++) {
        const frame = new Image();
        frame.src = sample.poster;
        frame.style.width = '10%';
        strip.appendChild(frame);
      }
    });
    await page.waitForFunction(() => document.querySelector('#vid').offsetHeight > 300);
    await screen('cuts');
    await page.setViewportSize({ width: 1200, height: 860 });
  }
  const markers = page.locator('.tl-goal');
  assert.equal(await markers.count(), 2);
  assert.notEqual((await markers.first().boundingBox()).y, (await markers.last().boundingBox()).y);
  await markers.first().click();
  assert.equal(await page.locator('#vid').evaluate(video => video.currentTime), 305);
  await page.locator('#check_0').click();
  await page.fill('#seg_start_0', '01:24');
  await page.locator('#undoEdit').click();
  assert.equal(await page.inputValue('#seg_start_0'), '01:20');
  await page.locator('#redoEdit').click();
  await page.getByText('Draft saved', { exact: true }).waitFor();
  assert.equal(JSON.parse(fs.readFileSync(base + '.plan.json')).segments[0].start, 80);
  await secondTab.getByText('Resume review').waitFor({ timeout: 2000 }).catch(() => regressions.push('second tab missed draft'));
  await page.reload();
  await page.getByText('Draft restored', { exact: true }).waitFor();
  assert.equal(await page.inputValue('#seg_start_0'), '01:24');
  assert.equal(await page.locator('#goalCount').innerText(), '1 to review');
  await click('Back to Studio');
  await click('Resume review');
  const rejectDraft = route => route.fulfill({ status: 409, body: '{}' });
  await page.route('**/api/games/701/plan', rejectDraft);
  await page.locator('#check_1').click();
  await click('Save edits & return');
  await page.locator('#errBanner').filter({ hasText: 'Game changed in another window' }).waitFor();
  await page.unroute('**/api/games/701/plan', rejectDraft);
  await click('Save edits & return');
  await page.waitForURL('**/#/game/701/process');
  assert.equal(fs.existsSync(base + '.review-draft.json'), false);
  await secondTab.getByText('Review cuts and goals', { exact: true }).waitFor();
  if (await secondTab.getByText('2 goals need review.', { exact: false }).count()) regressions.push('second tab missed saved review');
  await secondTab.close();
  const confirmed = JSON.parse(fs.readFileSync(base + '.plan.json'));
  assert.equal(confirmed.segments[0].start, 84);
  assert.ok(confirmed.goals.every(goal => goal.reviewed));
  await click('Advanced editing options');
  await page.check('#rememberEdit');
  await page.fill('#procTransition', '0.75');
  await page.fill('#procEndBlur', '');
  const render = page.waitForRequest(req => req.url().endsWith('/701/render'));
  await click('Create final video');
  assert.equal('endBlurSec' in (await render).postDataJSON(), false);
  assert.equal(await page.evaluate(() => 'endBlurSec' in JSON.parse(localStorage.getItem('foundry-edit'))), false);
  await page.waitForFunction(() => document.querySelector('#btnShutdown').disabled);
  fs.writeFileSync(base + '.edited.mp4', '');
  if (interruptEvents) await page.evaluate(() => window.testStream.close());
  jobs.finish('render');
  await page.waitForURL('**/#/game/701/upload', { timeout: 8000 });
  await page.getByText('Your game is ready').waitFor();
  assert.equal(await page.locator('#wizardJobHost .progress-wrap').count(), 0);
  assert.equal(await page.locator('#btnShutdown').isDisabled(), false);
  assert.equal(jobs.active, null);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('foundry-edit')).transitionSec), '0.75');
  const response = page.waitForResponse(r => r.url().endsWith('/reveal-video'));
  await click('Show in folder');
  assert.equal((await response).status(), 200);
  assert.equal(revealed, base + '.edited.mp4');
  await page.locator('#globalAlert').filter({ hasText: '701.edited.mp4' }).waitFor();
  await click('Goal analytics');
  await page.waitForURL('**/#/game/701/analytics');
  await click('Export game data');
  await page.waitForSelector('#expTeam');
  await click('All games');
  await page.waitForSelector('.featured');
  assert.equal(await page.locator('.featured .game-progress .complete').count(), 2);
  let calls = 0;
  await page.route('**/api/games/701', route => ++calls === 1 ? undefined : route.continue());
  fs.writeFileSync(path.join(rootDir, 'downloads', '899.mp4'), '');
  fs.writeFileSync(path.join(rootDir, 'downloads', '899.meta.json'), JSON.stringify({
    date: '2026-11-18', leftTeam: 'Whalers', rightTeam: 'Kodiaks', youtubeVideoId: 'zYXWvuTsRqP',
  }));
  await page.reload();
  assert.equal(await page.getByText('Watch on YouTube', { exact: false }).getAttribute('href'), 'https://www.youtube.com/watch?v=zYXWvuTsRqP');
  await page.getByText('November 2026', { exact: true }).waitFor();
  assert.equal(syncCount, 2);
  assert.equal(await page.locator('#myGames .game-row').count(), 2);
  assert.equal(await page.locator('#myGames a[href="#/game/701/download"]').count(), 1);
  assert.equal(await page.locator('#myGames a[href="#/game/899/download"]').count(), 1);
  await page.locator('.featured h2 a').click();
  await page.waitForURL('**/#/game/701/download');
  await page.waitForSelector('#dlUrlInput', { timeout: 1000 });
  assert.equal(calls, 0, 'Titles should open Download without fetching details');
  await page.locator('.step-tab[href$="/process"]').click();
  await page.getByText('Review cuts and goals', { exact: true }).waitFor({ timeout: 11000 });
  assert.equal(calls, 2, 'Retry a stalled Edit request');
  await click('All games');
  await click('Show all games');
  if (process.argv.includes('--screenshots')) await page.setViewportSize({ width: 1200, height: 1160 });
  await screen('library');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  await screen('phone');

  // Older plans have no per-goal review flags. An incompatible draft must be visible but not applied.
  const legacy = path.join(rootDir, 'downloads', '898');
  fs.writeFileSync(legacy + '.mp4', '');
  fs.writeFileSync(legacy + '.plan.json', JSON.stringify({
    duration: 600, goals: [{ rawTime: 100 }], segments: [{ start: 0, end: 590 }],
  }));
  fs.writeFileSync(legacy + '.review-draft.json', JSON.stringify({ base: 'previous', goals: [], segments: [] }));
  const oldTab = await context.newPage();
  await oldTab.goto(studio.url + 'game/898/review-cuts');
  await oldTab.locator('#draftWarning').filter({ hasText: 'skipped the old draft' }).waitFor();
  assert.equal(await oldTab.locator('#goalCount').innerText(), 'Review status unknown');
  await oldTab.close();

  // The same watch ID in a different folder must not reuse the previous video or edit status.
  const other = path.join(rootDir, 'second folder');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, '701.mp4'), '');
  await page.locator('#navSetup').click();
  await page.fill('#setupVideosDir', other);
  await click('Save changes');
  await page.getByText('Settings saved', { exact: true }).waitFor();
  await page.locator('#navGames').click();
  await page.locator('#myGames a[href="#/game/701/download"]').click();
  await page.waitForSelector('#dlUrlInput');
  assert.equal(await page.locator('.step-tab.done').count(), 1);
  await page.locator('#navSetup').click();
  await page.getByRole('heading', { name: 'YouTube OAuth (optional)' }).waitFor();
  const [guide] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'How to set up a YouTube app' }).click(),
  ]);
  await guide.waitForSelector('#youtube-oauth:target');
  await guide.waitForFunction(() => {
    const top = document.querySelector('#youtube-oauth').getBoundingClientRect().top;
    return top >= 0 && top < innerHeight / 2;
  }, null, { timeout: 5000 });
  await guide.close();
  await page.waitForSelector('#ytAuthBtn:disabled');
  const chooseJson = data => page.setInputFiles('#ytClientFile', {
    name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  // Deliver the previous SSE snapshot while an explicit state refresh is in flight.
  assert.equal(await page.evaluate(async () => {
    const old = await apiGet('/api/state');
    const pending = fetchState();
    applyState(old);
    await pending;
    const latest = appState.snapshotId;
    applyState(old);
    return latest > old.snapshotId && appState.snapshotId === latest;
  }), true);
  await chooseJson({});
  await page.getByText(/missing client_id/).waitFor();
  await chooseJson({ installed: { client_id: 'demo', client_secret: 'dummy' } });
  await page.waitForSelector('#ytAuthBtn:enabled');
  await page.getByText(/Ready to authorize/).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(regressions, []);
  console.log('Guided Studio browser smoke test passed');
} finally {
  finishSync();
  await browser?.close();
  await studio.close();
  fs.rmSync(rootDir, { recursive: true, force: true });
}
