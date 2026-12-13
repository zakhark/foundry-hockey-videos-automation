import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { detectBrowserOption } from '../src/browser.mjs';
import { tryResolveBinary } from '../src/ffmpeg.mjs';
import {
  APP_ROOT_DIR,
  getAppVersion,
  getBundledBinDir,
  getDataDir,
  getDefaultVideosDir,
  getRuntimeFilePath,
  getVideosDir,
  isPackagedApp,
} from '../src/paths.mjs';
import { EventEmitter } from 'node:events';
import { waitForFileSelection, buildWindowsOpenFolderScript, buildWindowsPickFolderScript } from '../src/review-ui.mjs';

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

test('getVideosDir resolves default, quoted/relative .env VIDEOS_DIR, and env fallback', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-videos-dir-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));

  assert.equal(getDefaultVideosDir(rootDir), path.join(rootDir, 'downloads'));
  assert.equal(getVideosDir(rootDir, { env: {} }), path.join(rootDir, 'downloads'));

  const envFallback = path.join(rootDir, 'env-fallback');
  assert.equal(getVideosDir(rootDir, { env: { VIDEOS_DIR: envFallback } }), envFallback);

  const quotedWithSpaces = path.join(rootDir, 'My Videos Folder', 'Season 15');
  fs.writeFileSync(path.join(rootDir, '.env'), `VIDEOS_DIR="${quotedWithSpaces}"\n`, 'utf8');
  assert.equal(getVideosDir(rootDir, { env: { VIDEOS_DIR: envFallback } }), quotedWithSpaces);

  fs.writeFileSync(path.join(rootDir, '.env'), 'VIDEOS_DIR=relative-clips/sub\n', 'utf8');
  assert.equal(getVideosDir(rootDir, { env: {} }), path.resolve(rootDir, 'relative-clips/sub'));
});

test('Windows foreground folder picker and Explorer scripts parse and compile Add-Type cleanly', { skip: process.platform !== 'win32' }, () => {
  for (const script of [buildWindowsOpenFolderScript(), buildWindowsPickFolderScript()]) {
    const check = [
      '$tokens = $null; $errs = $null',
      '[System.Management.Automation.Language.Parser]::ParseInput($env:FOUNDRY_TEST_PS, [ref]$tokens, [ref]$errs) | Out-Null',
      'if ($errs.Count -gt 0) { Write-Error ($errs[0].Message); exit 1 }',
    ].join('\n');
    const parseRes = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-EncodedCommand', Buffer.from(check, 'utf16le').toString('base64')],
      { env: { ...process.env, FOUNDRY_TEST_PS: script }, encoding: 'utf8' }
    );
    assert.equal(parseRes.status, 0, parseRes.stderr || parseRes.stdout);
  }

  // Compile the Add-Type FoundryWin32 P/Invoke block without opening UI
  const addTypeOnly = buildWindowsOpenFolderScript().split('\nfunction norm(')[0];
  const compileCheck = `${addTypeOnly}\nif (-not ([System.Management.Automation.PSTypeName]'FoundryWin32').Type) { exit 1 }`;
  const compileRes = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-EncodedCommand', Buffer.from(compileCheck, 'utf16le').toString('base64')],
    { encoding: 'utf8' }
  );
  assert.equal(compileRes.status, 0, compileRes.stderr || compileRes.stdout);
});

test('Windows reveal falls back exactly once after a COM failure or hang', async () => {
  for (const hangs of [true, false]) {
    const child = new EventEmitter();
    let killed = false;
    child.kill = () => { killed = true; };
    child.unref = () => {};
    let attempts = 0;
    const file = path.win32.resolve('two words.mp4');
    const result = waitForFileSelection(child, file, (cmd, args) => {
      attempts++;
      assert.equal(cmd, 'explorer.exe');
      assert.deepEqual(args, ['/select,', file]);
      const explorer = new EventEmitter();
      explorer.unref = () => {};
      queueMicrotask(() => explorer.emit('spawn'));
      return explorer;
    }, 10);
    if (!hangs) child.emit('close', 1);
    assert.deepEqual(await result, { fallback: true });
    child.emit('close', 1);
    assert.equal(killed, hangs);
    assert.equal(attempts, 1);
  }
});
