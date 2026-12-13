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
const syncGate = new Promise(resolve => { finishSync = resolve; });
const studio = await startStudioServer({
  port: 0, rootDir, downloadsDir: path.join(rootDir, "downloads"),
  revealFileImpl: async file => { revealed = file; return { fallback: true }; },
  syncBlackBearImpl: async () => {
    await syncGate;
    return [games[1], { away: 'Black Squadron', home: 'Reapers', date: '2026-12-07', blackbearId: 800, watchUrl: 'https://blackbearsports.tv/watch/800' }];
  }, openInBrowser: false, jobManager: jobs,
  fetchImpl: async () => Response.json({ schema: 'games-v1', season: 1, games }),
});
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => {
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
  jobs.finish('login');
  await page.waitForSelector('#setupVideosDir');
  await click('Show my games');
  await page.waitForSelector('[data-watch]');
  assert.match(await page.locator('.game-row').first().innerText(), /Whalers/);
  assert.equal(await page.locator('[data-watch]').count(), 1);
  await click('Sync BlackBear TV');
  await page.locator('#activeJobPill').filter({ hasText: 'Syncing BlackBear TV' }).waitFor();
  await page.locator('#navSetup').click();
  await page.waitForSelector('#pickVideosFolderBtn:disabled');
  await page.locator('#activeJobPill').click();
  await page.waitForSelector('#newGameInput');
  finishSync();
  await page.getByText(/BlackBear TV found/).waitFor();
  await click('Show all games');
  assert.equal(await page.locator('[data-watch]').count(), 7);
  await click('Show my team');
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
    duration: 3000, transitionSec: 1, goals: [{ rawTime: 310, team: 'Whalers' }, { rawTime: 315, team: 'Reapers' }], segments: [{ start: 80, end: 950 }, { start: 1030, end: 1850 }, { start: 2010, end: 2910 }],
  }));
  jobs.finish('analyze');
  await page.getByText('Re-analyze video').waitFor();
  await screen('review');
  await click('Review cuts and goals');
  await page.waitForSelector('#goalCount');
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
  await page.reload();
  await page.getByText('Draft restored', { exact: true }).waitFor();
  assert.equal(await page.inputValue('#seg_start_0'), '01:24');
  assert.equal(await page.locator('#goalCount').innerText(), '1 to review');
  await click('Back to Studio');
  await click('Resume review');
  await page.locator('#check_1').click();
  await click('Save edits & return');
  await page.waitForURL('**/#/game/701/process');
  assert.equal(fs.existsSync(base + '.review-draft.json'), false);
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
  jobs.finish('render');
  await page.waitForURL('**/#/game/701/upload');
  await page.getByText('Your game is ready').waitFor();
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
  await page.reload();
  await page.locator('.featured h2 a').click();
  await page.waitForURL('**/#/game/701/download');
  await page.waitForSelector('#dlUrlInput', { timeout: 11000 });
  assert.equal(calls, 2);
  await click('All games');
  await click('Show all games');
  if (process.argv.includes('--screenshots')) await page.setViewportSize({ width: 1200, height: 1080 });
  await screen('library');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  await screen('phone');
  assert.deepEqual(errors, []);
  console.log('Guided Studio browser smoke test passed');
} finally {
  finishSync();
  await browser?.close();
  await studio.close();
  fs.rmSync(rootDir, { recursive: true, force: true });
}
