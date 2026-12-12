import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkRunningStudio, startStudioServer } from '../src/studio.mjs';
import {
  checkForUpdates,
  compareSemver,
  downloadAndVerifyUpdate,
  parseSha256Sums,
  selectWindowsInstallerAsset,
} from '../src/updater.mjs';

test('compareSemver handles major/minor/patch, v-prefix, and prerelease tags', () => {
  assert.equal(compareSemver('0.3.0', '0.2.0'), 1);
  assert.equal(compareSemver('v1.0.0', '0.9.9'), 1);
  assert.equal(compareSemver('v0.2.0', '0.2.0'), 0);
  assert.equal(compareSemver('0.2.0', '0.2.1'), -1);
  assert.equal(compareSemver('0.3.0', '0.3.0-beta.1'), 1);
  assert.equal(compareSemver('0.3.0-beta.2', '0.3.0-beta.1'), 1);
});

test('parseSha256Sums and selectWindowsInstallerAsset parse release assets', () => {
  const hash = 'a'.repeat(64);
  const sums = parseSha256Sums(`# comment\n${hash.toUpperCase()}  FoundryHockeyStudio-Setup-0.3.0.exe\n`);
  assert.equal(sums.get('FoundryHockeyStudio-Setup-0.3.0.exe'), hash);

  const selected = selectWindowsInstallerAsset([
    { name: 'notes.txt', browser_download_url: 'https://github.com/o/r/releases/download/v0.3.0/notes.txt', size: 10 },
    {
      name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
      browser_download_url: 'https://github.com/o/r/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
      size: 1024,
    },
    {
      name: 'SHA256SUMS.txt',
      browser_download_url: 'https://github.com/o/r/releases/download/v0.3.0/SHA256SUMS.txt',
      size: 100,
    },
  ]);

  assert.equal(selected.installerAsset?.name, 'FoundryHockeyStudio-Setup-0.3.0.exe');
  assert.equal(selected.checksumAsset?.name, 'SHA256SUMS.txt');
});

test('checkForUpdates handles newer release, up-to-date, 404, and network errors', async () => {
  const releasePayload = {
    tag_name: 'v0.3.0',
    name: 'v0.3.0',
    html_url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/tag/v0.3.0',
    body: 'Release notes',
    published_at: '2026-12-12T00:00:00Z',
    assets: [
      {
        name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
        browser_download_url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
        size: 5000,
      },
    ],
  };

  const newerPackagedWin = await checkForUpdates({
    currentVersion: '0.2.0',
    platform: 'win32',
    packaged: true,
    fetchImpl: async () => new Response(JSON.stringify(releasePayload), { status: 200 }),
  });
  assert.equal(newerPackagedWin.ok, true);
  assert.equal(newerPackagedWin.available, true);
  assert.equal(newerPackagedWin.latestVersion, '0.3.0');
  assert.equal(newerPackagedWin.canAutoInstall, true);

  const newerDev = await checkForUpdates({
    currentVersion: '0.2.0',
    platform: 'win32',
    packaged: false,
    fetchImpl: async () => new Response(JSON.stringify(releasePayload), { status: 200 }),
  });
  assert.equal(newerDev.available, true);
  assert.equal(newerDev.canAutoInstall, false);

  const upToDate = await checkForUpdates({
    currentVersion: '0.3.0',
    platform: 'win32',
    packaged: true,
    fetchImpl: async () => new Response(JSON.stringify(releasePayload), { status: 200 }),
  });
  assert.equal(upToDate.ok, true);
  assert.equal(upToDate.available, false);
  assert.equal(upToDate.canAutoInstall, false);

  const noReleases = await checkForUpdates({
    currentVersion: '0.2.0',
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(noReleases.ok, true);
  assert.equal(noReleases.available, false);
  assert.equal(noReleases.noReleasesYet, true);

  const offline = await checkForUpdates({
    currentVersion: '0.2.0',
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.available, false);
  assert.match(offline.error, /ECONNREFUSED/);
});

test('downloadAndVerifyUpdate validates checksum, rejects mismatch, and blocks untrusted URLs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-updater-'));
  const payload = Buffer.from('fake-inno-installer-bytes');
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

  const installerAsset = {
    name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
    url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
    size: payload.length,
  };
  const checksumAsset = {
    name: 'SHA256SUMS.txt',
    url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/SHA256SUMS.txt',
  };

  const progressEvents = [];
  const okResult = await downloadAndVerifyUpdate({
    installerAsset,
    checksumAsset,
    destDir: tmpDir,
    fetchImpl: async (url) => {
      if (url.endsWith('SHA256SUMS.txt')) {
        return new Response(`${expectedSha}  ${installerAsset.name}\n`, { status: 200 });
      }
      return new Response(payload, {
        status: 200,
        headers: { 'content-length': String(payload.length) },
      });
    },
    onProgress: (p) => progressEvents.push(p),
  });

  assert.equal(okResult.verified, true);
  assert.equal(okResult.sha256, expectedSha);
  assert.equal(fs.existsSync(okResult.installerPath), true);
  assert.equal(progressEvents.at(-1)?.pct, 100);
  fs.rmSync(okResult.installerPath, { force: true });

  await assert.rejects(
    () =>
      downloadAndVerifyUpdate({
        installerAsset,
        checksumAsset,
        destDir: tmpDir,
        fetchImpl: async (url) => {
          if (url.endsWith('SHA256SUMS.txt')) {
            return new Response(`${'0'.repeat(64)}  ${installerAsset.name}\n`, { status: 200 });
          }
          return new Response(payload, { status: 200 });
        },
      }),
    /checksum verification failed/i
  );
  assert.equal(fs.existsSync(path.join(tmpDir, installerAsset.name)), false);

  await assert.rejects(
    () =>
      downloadAndVerifyUpdate({
        installerAsset: { ...installerAsset, url: 'https://evil.example.com/setup.exe' },
        destDir: tmpDir,
      }),
    /untrusted installer URL/i
  );
});

test('Studio update endpoints, open-folder endpoint, and FOUNDRY_RUNTIME_FILE lifecycle work', async (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-studio-upd-'));
  const downloadsDir = path.join(rootDir, 'downloads');
  const runtimeFile = path.join(rootDir, 'runtime.json');
  const openedFolders = [];
  const launchedInstallers = [];
  const statuses = [];
  let shutdownCalled = 0;

  let activeJob = null;
  const mockJobManager = {
    assertIdle() {
      if (activeJob && activeJob.status === 'running') {
        const err = new Error('Busy');
        err.statusCode = 409;
        throw err;
      }
    },
    subscribe() { return () => {}; },
    getSnapshot() { return { activeJob, recentJobs: [] }; },
    disposeAll() {},
  };

  let mockAvailable = false;
  const studio = await startStudioServer({
    port: 0,
    explicitPort: true,
    openInBrowser: false,
    rootDir,
    downloadsDir,
    runtimeFilePath: runtimeFile,
    jobManager: mockJobManager,
    onStatus: (st) => statuses.push(st),
    openFolderImpl: (dir) => openedFolders.push(dir),
    fetchImpl: async () => new Response(JSON.stringify({ games: [] }), { status: 200 }),
    updateChecker: async () => ({
      ok: true,
      available: mockAvailable,
      currentVersion: '0.2.0',
      latestVersion: mockAvailable ? '0.3.0' : '0.2.0',
      canAutoInstall: mockAvailable,
      installerAsset: mockAvailable
        ? {
            name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
            url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
            size: 123,
          }
        : null,
      checksumAsset: null,
    }),
    updateDownloader: async ({ installerAsset }) => ({
      installerPath: path.join(rootDir, installerAsset.name),
      sha256: 'a'.repeat(64),
      verified: true,
    }),
    updateLauncher: (p) => launchedInstallers.push(p),
    onUpdateShutdown: () => {
      shutdownCalled += 1;
    },
  });

  let closed = false;
  const safeClose = async () => {
    if (closed) return;
    closed = true;
    await studio.close();
  };
  t.after(safeClose);

  // Runtime file exists with matching port & token, and checkRunningStudio detects it
  assert.equal(fs.existsSync(runtimeFile), true);
  assert.equal(studio.isBusy(), false);
  assert.deepEqual(statuses[0], { busy: false, label: 'Ready' });
  const rt = JSON.parse(fs.readFileSync(runtimeFile, 'utf8'));
  assert.equal(rt.port, studio.port);
  assert.equal(rt.token, studio.token);
  const runningCheck = await checkRunningStudio(runtimeFile);
  assert.equal(runningCheck.running, true);
  assert.equal(runningCheck.url, studio.url);

  const headers = { 'Content-Type': 'application/json', 'x-studio-token': studio.token };

  // Open videos folder
  const openRes = await fetch(`${studio.url}api/setup/open-folder`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ target: 'downloads' }),
  });
  assert.equal(openRes.status, 200);
  assert.equal(fs.existsSync(downloadsDir), true);
  assert.deepEqual(openedFolders, [downloadsDir]);

  // Install before update is available -> 400
  const badInstall = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(badInstall.status, 400);

  // Check updates when available
  mockAvailable = true;
  const chkRes = await fetch(`${studio.url}api/updates/check`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(chkRes.status, 200);
  const chkJson = await chkRes.json();
  assert.equal(chkJson.info.available, true);
  assert.equal(chkJson.info.latestVersion, '0.3.0');

  // GET /api/updates returns cached state
  const getUpd = await fetch(`${studio.url}api/updates`);
  assert.equal(getUpd.status, 200);
  const getUpdJson = await getUpd.json();
  assert.equal(getUpdJson.info.latestVersion, '0.3.0');

  // Install blocked with 409 while job is running
  activeJob = { id: 'j1', status: 'running', label: 'Render' };
  assert.equal(studio.isBusy(), true);
  const busyRes = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(busyRes.status, 409);
  activeJob = null;
  assert.equal(studio.isBusy(), false);

  // Install succeeds when idle
  const instRes = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(instRes.status, 200);
  const instJson = await instRes.json();
  assert.equal(instJson.ok, true);
  assert.equal(instJson.installing, true);
  assert.equal(instJson.version, '0.3.0');
  assert.equal(launchedInstallers.length, 1);

  // Wait briefly for scheduled closeAll + onUpdateShutdown
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(shutdownCalled, 1);
  assert.equal(fs.existsSync(runtimeFile), false);
  const stoppedCheck = await checkRunningStudio(runtimeFile);
  assert.equal(stoppedCheck.running, false);
  assert.equal(stoppedCheck.url, null);
});
