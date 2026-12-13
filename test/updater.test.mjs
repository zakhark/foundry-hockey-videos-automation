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

test('checkForUpdates requires SHA256SUMS.txt for auto-install and handles 404/offline states', async () => {
  const installerOnlyPayload = {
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

  const withSumsPayload = {
    ...installerOnlyPayload,
    assets: [
      ...installerOnlyPayload.assets,
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/SHA256SUMS.txt',
        size: 120,
      },
    ],
  };

  const missingSums = await checkForUpdates({
    currentVersion: '0.2.0',
    platform: 'win32',
    packaged: true,
    fetchImpl: async () => new Response(JSON.stringify(installerOnlyPayload), { status: 200 }),
  });
  assert.equal(missingSums.ok, true);
  assert.equal(missingSums.available, true);
  assert.equal(missingSums.canAutoInstall, false);
  assert.equal(missingSums.checksumRequiredMissing, true);

  const newerPackagedWin = await checkForUpdates({
    currentVersion: '0.2.0',
    platform: 'win32',
    packaged: true,
    fetchImpl: async () => new Response(JSON.stringify(withSumsPayload), { status: 200 }),
  });
  assert.equal(newerPackagedWin.ok, true);
  assert.equal(newerPackagedWin.available, true);
  assert.equal(newerPackagedWin.latestVersion, '0.3.0');
  assert.equal(newerPackagedWin.canAutoInstall, true);
  assert.equal(newerPackagedWin.checksumRequiredMissing, false);

  const newerDev = await checkForUpdates({
    currentVersion: '0.2.0',
    platform: 'win32',
    packaged: false,
    fetchImpl: async () => new Response(JSON.stringify(withSumsPayload), { status: 200 }),
  });
  assert.equal(newerDev.available, true);
  assert.equal(newerDev.canAutoInstall, false);

  const upToDate = await checkForUpdates({
    currentVersion: '0.3.0',
    platform: 'win32',
    packaged: true,
    fetchImpl: async () => new Response(JSON.stringify(withSumsPayload), { status: 200 }),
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

test('downloadAndVerifyUpdate requires checksum, rejects mismatch/truncated/interrupted downloads, and blocks untrusted URLs', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-updater-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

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

  // Missing checksumAsset must be rejected
  await assert.rejects(
    () => downloadAndVerifyUpdate({ installerAsset, checksumAsset: null, destDir: tmpDir }),
    /requires SHA256SUMS\.txt/i
  );

  // Valid checksum passes and cleans up .part file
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
  assert.equal(fs.existsSync(`${okResult.installerPath}.part`), false);
  assert.equal(progressEvents.at(-1)?.pct, 100);
  fs.rmSync(okResult.installerPath, { force: true });

  // Checksum mismatch cleans up .part and leaves no .exe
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
  assert.equal(fs.existsSync(path.join(tmpDir, `${installerAsset.name}.part`)), false);

  // Truncated download (Content-Length mismatch) cleans up .part
  await assert.rejects(
    () =>
      downloadAndVerifyUpdate({
        installerAsset,
        checksumAsset,
        destDir: tmpDir,
        fetchImpl: async (url) => {
          if (url.endsWith('SHA256SUMS.txt')) {
            return new Response(`${expectedSha}  ${installerAsset.name}\n`, { status: 200 });
          }
          return new Response(payload.subarray(0, 8), {
            status: 200,
            headers: { 'content-length': String(payload.length) },
          });
        },
      }),
    /interrupted/i
  );
  assert.equal(fs.existsSync(path.join(tmpDir, `${installerAsset.name}.part`)), false);

  // Stream error mid-download cleans up .part
  await assert.rejects(
    () =>
      downloadAndVerifyUpdate({
        installerAsset,
        checksumAsset,
        destDir: tmpDir,
        fetchImpl: async (url) => {
          if (url.endsWith('SHA256SUMS.txt')) {
            return new Response(`${expectedSha}  ${installerAsset.name}\n`, { status: 200 });
          }
          const failingStream = new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]));
              controller.error(new Error('socket reset'));
            },
          });
          return new Response(failingStream, { status: 200 });
        },
      }),
    /socket reset/i
  );
  assert.equal(fs.existsSync(path.join(tmpDir, `${installerAsset.name}.part`)), false);

  // Untrusted URL blocked
  await assert.rejects(
    () =>
      downloadAndVerifyUpdate({
        installerAsset: { ...installerAsset, url: 'https://evil.example.com/setup.exe' },
        checksumAsset,
        destDir: tmpDir,
      }),
    /untrusted installer URL/i
  );
});

test('Studio update endpoints, checksum guard, installer launch failure recovery, and runtime lifecycle work', async (t) => {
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
  let mockIncludeChecksum = true;
  let downloaderBehavior = 'ok';
  let launcherBehavior = 'ok';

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
      canAutoInstall: mockAvailable && mockIncludeChecksum,
      installerAsset: mockAvailable
        ? {
            name: 'FoundryHockeyStudio-Setup-0.3.0.exe',
            url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/FoundryHockeyStudio-Setup-0.3.0.exe',
            size: 123,
          }
        : null,
      checksumAsset: mockAvailable && mockIncludeChecksum
        ? {
            name: 'SHA256SUMS.txt',
            url: 'https://github.com/zakhark/foundry-hockey-videos-automation/releases/download/v0.3.0/SHA256SUMS.txt',
          }
        : null,
    }),
    updateDownloader: async ({ installerAsset }) => {
      if (downloaderBehavior === 'fail') {
        throw new Error('Download checksum mismatch');
      }
      if (downloaderBehavior === 'unverified') {
        return {
          installerPath: path.join(rootDir, installerAsset.name),
          sha256: 'a'.repeat(64),
          verified: false,
        };
      }
      return {
        installerPath: path.join(rootDir, installerAsset.name),
        sha256: 'a'.repeat(64),
        verified: true,
      };
    },
    updateLauncher: (p) => {
      if (launcherBehavior === 'fail') {
        throw new Error('Failed to spawn installer');
      }
      launchedInstallers.push(p);
    },
    onUpdateShutdown: () => {
      shutdownCalled += 1;
    },
  });

  t.after(async () => {
    await studio.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  // Runtime file exists with matching port & token, and checkRunningStudio detects it
  assert.equal(fs.existsSync(runtimeFile), true);
  assert.equal(studio.isBusy(), false);
  assert.equal(statuses[0]?.busy, false);
  assert.equal(statuses[0]?.label, 'Ready');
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
  assert.deepEqual(openedFolders, [downloadsDir]);

  // Install before update is available -> 400
  const badInstall = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(badInstall.status, 400);

  // Missing checksumAsset blocks auto-install (400)
  mockAvailable = true;
  mockIncludeChecksum = false;
  await fetch(`${studio.url}api/updates/check`, { method: 'POST', headers, body: '{}' });
  const missingSumInstall = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(missingSumInstall.status, 400);
  assert.equal(launchedInstallers.length, 0);

  // With checksum present, check returns canAutoInstall = true
  mockIncludeChecksum = true;
  const chkRes = await fetch(`${studio.url}api/updates/check`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(chkRes.status, 200);
  const chkJson = await chkRes.json();
  assert.equal(chkJson.info.canAutoInstall, true);

  // Refuses unverified downloader output (verified: false) and never runs launcher
  downloaderBehavior = 'unverified';
  const unverifiedRes = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(unverifiedRes.status, 500);
  assert.equal(launchedInstallers.length, 0);
  assert.equal(studio.isBusy(), false);
  assert.equal(shutdownCalled, 0);

  // Download failure restores Ready state
  downloaderBehavior = 'fail';
  const dlFailRes = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(dlFailRes.status, 500);
  assert.equal(studio.isBusy(), false);
  assert.equal(statuses.at(-1)?.busy, false);
  assert.equal(statuses.at(-1)?.label, 'Ready');
  assert.equal(shutdownCalled, 0);

  // Failed installer launch returns 500, does not shut down, and restores Ready state
  downloaderBehavior = 'ok';
  launcherBehavior = 'fail';
  const launchFailRes = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(launchFailRes.status, 500);
  assert.equal(studio.isBusy(), false);
  assert.equal(statuses.at(-1)?.busy, false);
  assert.equal(shutdownCalled, 0);

  // Install blocked with 409 while job is running
  launcherBehavior = 'ok';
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

  // Install succeeds when idle and triggers post-response shutdown cleanly
  const instRes = await fetch(`${studio.url}api/updates/install`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(instRes.status, 200);
  const instJson = await instRes.json();
  assert.equal(instJson.ok, true);
  assert.equal(instJson.installing, true);
  assert.equal(instJson.verified, true);
  assert.equal(launchedInstallers.length, 1);

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(shutdownCalled, 1);
  assert.equal(fs.existsSync(runtimeFile), false);
  const stoppedCheck = await checkRunningStudio(runtimeFile);
  assert.equal(stoppedCheck.running, false);
});
