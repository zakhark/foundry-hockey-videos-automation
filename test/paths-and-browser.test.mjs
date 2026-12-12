import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { detectBrowserOption } from '../src/browser.mjs';
import { tryResolveBinary } from '../src/ffmpeg.mjs';
import { APP_ROOT_DIR, getAppVersion, getBundledBinDir, getDataDir, getRuntimeFilePath, isPackagedApp } from '../src/paths.mjs';

test('paths helpers resolve app root, FOUNDRY_DATA_DIR, packaged.json marker, runtime file, and version', () => {
  assert.equal(getDataDir({}), APP_ROOT_DIR);
  assert.equal(getDataDir({ FOUNDRY_DATA_DIR: '  ' }), APP_ROOT_DIR);

  const customData = path.resolve(APP_ROOT_DIR, '..', 'custom-foundry-data');
  assert.equal(getDataDir({ FOUNDRY_DATA_DIR: customData }), customData);

  assert.equal(getBundledBinDir('C:\\FoundryApp'), path.join(path.resolve('C:\\FoundryApp'), 'bin'));
  assert.equal(isPackagedApp({}), false);
  assert.equal(isPackagedApp({ FOUNDRY_PACKAGED: '1' }), true);
  assert.equal(isPackagedApp({ FOUNDRY_PACKAGED: 'true' }), true);
  assert.equal(
    isPackagedApp({}, 'C:\\FoundryApp', (p) => p === path.join(path.resolve('C:\\FoundryApp'), 'packaged.json')),
    true
  );

  // Packaged Windows defaults to %LOCALAPPDATA%\FoundryHockeyStudio\data & runtime.json
  const winEnv = { LOCALAPPDATA: 'C:\\Users\\Skater\\AppData\\Local' };
  assert.equal(
    getDataDir(winEnv, 'C:\\FoundryApp', {
      platform: 'win32',
      existsSync: (p) => p === path.join(path.resolve('C:\\FoundryApp'), 'packaged.json'),
    }),
    'C:\\Users\\Skater\\AppData\\Local\\FoundryHockeyStudio\\data'
  );
  assert.equal(
    getRuntimeFilePath(winEnv, 'C:\\FoundryApp', {
      platform: 'win32',
      existsSync: (p) => p === path.join(path.resolve('C:\\FoundryApp'), 'packaged.json'),
    }),
    'C:\\Users\\Skater\\AppData\\Local\\FoundryHockeyStudio\\runtime.json'
  );
  assert.equal(getRuntimeFilePath({}, APP_ROOT_DIR, { platform: 'win32', existsSync: () => false }), null);

  const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(getAppVersion(), pkg.version);
});

test('tryResolveBinary prefers bundled bin/ over PATH and supports YTDLP_PATH override', () => {
  const bundledWin = 'C:\\FoundryApp\\bin';
  const existingWin = new Set([
    'C:\\FoundryApp\\bin\\ffmpeg.exe',
    'C:\\FoundryApp\\bin\\ffprobe.exe',
    'C:\\FoundryApp\\bin\\yt-dlp.exe',
    'C:\\Windows\\System32\\ffmpeg.exe',
  ]);

  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'win32',
      env: {},
      bundledBinDir: bundledWin,
      existsSync: (p) => existingWin.has(p),
      spawnSyncFn: () => ({ status: 0, stdout: 'C:\\Windows\\System32\\ffmpeg.exe\n' }),
      checkDrawtext: () => true,
    }),
    'C:\\FoundryApp\\bin\\ffmpeg.exe'
  );

  assert.equal(
    tryResolveBinary('yt-dlp', {
      platform: 'win32',
      env: {},
      bundledBinDir: bundledWin,
      existsSync: (p) => existingWin.has(p),
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
    }),
    'C:\\FoundryApp\\bin\\yt-dlp.exe'
  );

  const customYtDlp = 'C:\\Tools\\yt-dlp.exe';
  assert.equal(
    tryResolveBinary('yt-dlp', {
      platform: 'win32',
      env: { YTDLP_PATH: customYtDlp },
      bundledBinDir: bundledWin,
      existsSync: (p) => p === customYtDlp || existingWin.has(p),
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
    }),
    customYtDlp
  );

  // If bundled ffmpeg lacks drawtext, it falls back to PATH ffmpeg
  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'win32',
      env: {},
      bundledBinDir: bundledWin,
      existsSync: (p) => existingWin.has(p),
      spawnSyncFn: () => ({ status: 0, stdout: 'C:\\Windows\\System32\\ffmpeg.exe\n' }),
      checkDrawtext: (p) => p !== 'C:\\FoundryApp\\bin\\ffmpeg.exe',
    }),
    'C:\\Windows\\System32\\ffmpeg.exe'
  );
});

test('detectBrowserOption follows Playwright Chromium -> Edge -> Chrome -> Linux Chromium -> missing', () => {
  const pwExe = 'C:\\pw\\chromium\\chrome.exe';
  const pwFound = detectBrowserOption({
    platform: 'win32',
    env: {},
    chromiumExecutablePath: () => pwExe,
    existsSync: (p) => p === pwExe,
  });
  assert.equal(pwFound.ok, true);
  assert.equal(pwFound.kind, 'playwright');
  assert.deepEqual(pwFound.launchOptions, {});

  const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const edgeFound = detectBrowserOption({
    platform: 'win32',
    env: { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
    chromiumExecutablePath: () => 'C:\\missing\\chrome.exe',
    existsSync: (p) => p === edgePath,
  });
  assert.equal(edgeFound.ok, true);
  assert.equal(edgeFound.kind, 'msedge');
  assert.equal(edgeFound.path, edgePath);
  assert.deepEqual(edgeFound.launchOptions, { channel: 'msedge' });

  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const chromeFound = detectBrowserOption({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files' },
    chromiumExecutablePath: () => 'C:\\missing\\chrome.exe',
    existsSync: (p) => p === chromePath,
  });
  assert.equal(chromeFound.ok, true);
  assert.equal(chromeFound.kind, 'chrome');
  assert.deepEqual(chromeFound.launchOptions, { channel: 'chrome' });

  const linuxFound = detectBrowserOption({
    platform: 'linux',
    env: {},
    chromiumExecutablePath: () => '/missing/chrome',
    existsSync: (p) => p === '/usr/bin/chromium',
  });
  assert.equal(linuxFound.ok, true);
  assert.equal(linuxFound.kind, 'chromium');
  assert.deepEqual(linuxFound.launchOptions, { executablePath: '/usr/bin/chromium' });

  const missing = detectBrowserOption({
    platform: 'win32',
    env: {},
    chromiumExecutablePath: () => 'C:\\missing\\chrome.exe',
    existsSync: () => false,
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.kind, null);
});
