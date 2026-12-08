import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  getInstallHint,
  hasDrawtextFilter,
  probeVideo,
  resolveBinary,
  resolveDrawtextFontOption,
  tryResolveBinary,
} from '../src/ffmpeg.mjs';
import { renderEditedVideo } from '../src/process.mjs';
import { buildRevealCommand } from '../src/review-ui.mjs';
import { collectSetupStatus, resolveUserPath } from '../src/setup.mjs';

test('getInstallHint returns platform-appropriate install commands', () => {
  assert.equal(getInstallHint('ffmpeg', 'win32'), 'winget install Gyan.FFmpeg');
  assert.equal(getInstallHint('ffmpeg', 'darwin'), 'brew install ffmpeg-full');
  assert.equal(getInstallHint('ffmpeg', 'linux'), 'sudo apt install ffmpeg');

  assert.equal(getInstallHint('yt-dlp', 'win32'), 'winget install yt-dlp.yt-dlp');
  assert.equal(getInstallHint('yt-dlp', 'darwin'), 'brew install yt-dlp');
  assert.equal(getInstallHint('yt-dlp', 'linux'), 'pip install yt-dlp');
});

test('hasDrawtextFilter parses ffmpeg -filters output accurately', () => {
  assert.equal(hasDrawtextFilter(''), false);

  const withDrawtext = hasDrawtextFilter('/fake/ffmpeg', {
    spawnSyncFn: () => ({
      status: 0,
      stdout: 'Filters:\n  T.. = Timeline support\n  T.C drawtext          V->V       Draw text on top of video frames.\n',
    }),
  });
  assert.equal(withDrawtext, true);

  const withoutDrawtext = hasDrawtextFilter('/fake/ffmpeg', {
    spawnSyncFn: () => ({
      status: 0,
      stdout: 'Filters:\n  T.. scale             V->V       Scale the input video.\n',
    }),
  });
  assert.equal(withoutDrawtext, false);

  const failedProbe = hasDrawtextFilter('/fake/ffmpeg', {
    spawnSyncFn: () => ({ status: 1, stdout: 'drawtext' }),
  });
  assert.equal(failedProbe, false);
});

test('tryResolveBinary on darwin auto-detects keg-only ffmpeg-full and matching ffprobe', () => {
  const existing = new Set([
    '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg',
    '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe',
  ]);
  const whichMiss = () => ({ status: 1, stdout: '' });

  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: whichMiss,
      checkDrawtext: (p) => p.includes('ffmpeg-full'),
    }),
    '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg'
  );

  assert.equal(
    tryResolveBinary('ffprobe', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: whichMiss,
    }),
    '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe'
  );
});

test('tryResolveBinary on darwin detects Intel /usr/local/opt/ffmpeg-full when Apple Silicon path is absent', () => {
  const existing = new Set(['/usr/local/opt/ffmpeg-full/bin/ffmpeg']);
  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
      checkDrawtext: (p) => p.includes('ffmpeg-full'),
    }),
    '/usr/local/opt/ffmpeg-full/bin/ffmpeg'
  );
});

test('tryResolveBinary on darwin upgrades slim PATH ffmpeg to keg-only ffmpeg-full', () => {
  const existing = new Set([
    '/opt/homebrew/bin/ffmpeg',
    '/opt/homebrew/bin/ffprobe',
    '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg',
    '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe',
  ]);
  const whichSlim = (_cmd, args) => ({ status: 0, stdout: `/opt/homebrew/bin/${args[0]}\n` });

  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: whichSlim,
      checkDrawtext: (p) => p.includes('ffmpeg-full'),
    }),
    '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg'
  );

  assert.equal(
    tryResolveBinary('ffprobe', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: whichSlim,
    }),
    '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe'
  );
});

test('tryResolveBinary on darwin keeps PATH ffmpeg when it already supports drawtext', () => {
  const existing = new Set([
    '/opt/homebrew/bin/ffmpeg',
    '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg',
  ]);

  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: () => ({ status: 0, stdout: '/opt/homebrew/bin/ffmpeg\n' }),
      checkDrawtext: () => true,
    }),
    '/opt/homebrew/bin/ffmpeg'
  );
});

test('tryResolveBinary on darwin falls back to slim ffmpeg when ffmpeg-full is absent', () => {
  const existing = new Set(['/opt/homebrew/bin/ffmpeg']);

  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'darwin',
      env: {},
      existsSync: (p) => existing.has(p),
      spawnSyncFn: () => ({ status: 0, stdout: '/opt/homebrew/bin/ffmpeg\n' }),
      checkDrawtext: () => false,
    }),
    '/opt/homebrew/bin/ffmpeg'
  );
});

test('tryResolveBinary respects FFMPEG_PATH and FFPROBE_PATH env overrides', () => {
  const existing = new Set([
    '/custom/bin/ffmpeg',
    '/custom/bin/ffprobe',
    '/other/bin/ffprobe',
  ]);

  assert.equal(
    tryResolveBinary('ffmpeg', {
      platform: 'darwin',
      env: { FFMPEG_PATH: '"/custom/bin/ffmpeg"' },
      existsSync: (p) => existing.has(p),
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
    }),
    '/custom/bin/ffmpeg'
  );

  assert.equal(
    tryResolveBinary('ffprobe', {
      platform: 'darwin',
      env: { FFMPEG_PATH: '/custom/bin/ffmpeg' },
      existsSync: (p) => existing.has(p),
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
    }),
    '/custom/bin/ffprobe'
  );

  assert.equal(
    tryResolveBinary('ffprobe', {
      platform: 'darwin',
      env: { FFMPEG_PATH: '/custom/bin/ffmpeg', FFPROBE_PATH: '/other/bin/ffprobe' },
      existsSync: (p) => existing.has(p),
      spawnSyncFn: () => ({ status: 1, stdout: '' }),
    }),
    '/other/bin/ffprobe'
  );
});

test('resolveDrawtextFontOption selects platform fonts and handles missing fonts gracefully', () => {
  assert.equal(
    resolveDrawtextFontOption({
      platform: 'win32',
      existsSync: (p) => p === 'C:/Windows/Fonts/segoeui.ttf',
    }),
    "fontfile='C\\:/Windows/Fonts/segoeui.ttf':"
  );
  assert.equal(
    resolveDrawtextFontOption({
      platform: 'darwin',
      existsSync: (p) => p === '/System/Library/Fonts/Helvetica.ttc',
    }),
    "fontfile='/System/Library/Fonts/Helvetica.ttc':"
  );
  assert.equal(
    resolveDrawtextFontOption({
      platform: 'linux',
      existsSync: (p) => p === '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    }),
    "fontfile='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf':"
  );
  assert.equal(
    resolveDrawtextFontOption({
      platform: 'darwin',
      existsSync: () => false,
    }),
    ''
  );
});

test('resolveUserPath expands leading tilde paths and strips quotes', () => {
  const home = os.homedir();
  assert.equal(resolveUserPath('~'), home);
  assert.equal(resolveUserPath('~/Downloads/client.json'), path.resolve(home, 'Downloads', 'client.json'));
  if (process.platform === 'win32') {
    assert.equal(resolveUserPath('~\\Downloads\\client.json'), path.resolve(home, 'Downloads', 'client.json'));
  }
  assert.equal(resolveUserPath('"~/Downloads/client.json"'), path.resolve(home, 'Downloads', 'client.json'));
  assert.equal(resolveUserPath("'~/Downloads/client.json'"), path.resolve(home, 'Downloads', 'client.json'));
  assert.equal(resolveUserPath('~//Downloads/client.json'), path.resolve(home, 'Downloads', 'client.json'));
  assert.equal(resolveUserPath('   '), '');
  assert.equal(resolveUserPath('foo/bar.json'), path.resolve('foo/bar.json'));
});

test('buildRevealCommand formats platform-specific folder reveal commands', () => {
  const win = buildRevealCommand('C:\\videos\\110421.edited.mp4', 'win32');
  assert.equal(win.cmd, 'explorer.exe');
  assert.equal(win.args[0], '/select,');
  assert.ok(win.args[1].endsWith('110421.edited.mp4'));

  const mac = buildRevealCommand('/Users/alex/videos/110421.edited.mp4', 'darwin');
  assert.equal(mac.cmd, 'open');
  assert.equal(mac.args[0], '-R');
  assert.ok(mac.args[1].endsWith('110421.edited.mp4'));

  const lin = buildRevealCommand('/home/alex/videos/110421.edited.mp4', 'linux');
  assert.equal(lin.cmd, 'xdg-open');
  assert.ok(lin.args[0].endsWith('videos'));
});

test('titled render smoke test verifies drawtext support and renders intro title overlay', async () => {
  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');

  assert.equal(hasDrawtextFilter(ffmpegBin), true);
  const setupStatus = collectSetupStatus(undefined, { refreshDependencies: true });
  assert.equal(setupStatus.dependencies.ffmpeg.ok, true);
  assert.equal(setupStatus.dependencies.ffmpeg.hasDrawtext, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hockey-render-smoke-'));
  try {
    const inputPath = path.join(tmpDir, 'synthetic.mp4');
    const outPath = path.join(tmpDir, 'edited.mp4');

    const gen = spawnSync(
      ffmpegBin,
      [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=640x360:d=2:r=30',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=44100:cl=stereo',
        '-t',
        '2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        inputPath,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(gen.status, 0, `Synthetic clip generation failed: ${gen.stderr}`);

    await renderEditedVideo(
      ffmpegBin,
      {
        input: inputPath,
        segments: [{ period: 1, start: 0, end: 2 }],
        date: 'Nov 26, 2026',
        teams: 'Sk8Balls vs Whalers',
        transitionSec: 0,
        endBlurSec: 0.5,
      },
      outPath
    );

    assert.equal(fs.existsSync(outPath), true);
    assert.ok(fs.statSync(outPath).size > 0);
    const meta = probeVideo(ffprobeBin, outPath);
    assert.equal(meta.width, 640);
    assert.equal(meta.height, 360);
    assert.ok(meta.duration >= 1.5 && meta.duration <= 2.5, `Unexpected duration: ${meta.duration}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
