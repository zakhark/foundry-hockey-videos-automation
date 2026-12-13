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
const jobs = new DemoJobs();
const games = ['Reapers', 'Whalers', 'Flamingos', 'Kodiaks', 'Yellow Jackets', 'Sk8Balls'].map((away, i) => ({
  away, home: i === 1 ? 'Reapers' : 'UnDucks', num: 60 - i, date: '2026-12-0' + (9 - i), blackbearId: 700 + i,
}));
const studio = await startStudioServer({
  port: 0, rootDir, openInBrowser: false, jobManager: jobs,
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
  await page.locator('[data-watch]').first().click();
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
    duration: 3000, transitionSec: 1, goals: [], segments: [{ start: 80, end: 950 }, { start: 1030, end: 1850 }, { start: 2010, end: 2910 }],
  }));
  jobs.finish('analyze');
  await page.getByText('Re-analyze video').waitFor();
  await screen('review');
  await click('Customize editing options');
  await page.check('#rememberEdit');
  await page.fill('#procTransition', '0.75');
  await click('Create final video');
  await page.waitForFunction(() => document.querySelector('#btnShutdown').disabled);
  fs.writeFileSync(base + '.edited.mp4', '');
  jobs.finish('render');
  await page.waitForURL('**/#/game/701/upload');
  await page.getByText('Your game is ready').waitFor();
  assert.equal(jobs.active, null);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('foundry-edit')).transitionSec), '0.75');
  await click('Goal analytics');
  await page.waitForURL('**/#/game/701/analytics');
  await click('Export game data');
  await page.waitForSelector('#expTeam');
  await click('All games');
  await page.waitForSelector('.featured');
  await page.locator('.manual summary').click();
  if (process.argv.includes('--screenshots')) await page.setViewportSize({ width: 1200, height: 1080 });
  await screen('library');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  await screen('phone');
  assert.deepEqual(errors, []);
  console.log('Guided Studio browser smoke test passed');
} finally {
  await browser?.close();
  await studio.close();
  fs.rmSync(rootDir, { recursive: true, force: true });
}
