import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function findWingetBinary(exeName, pkgHint = 'ffmpeg') {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (!fs.existsSync(packagesDir)) return null;

  try {
    for (const pkg of fs.readdirSync(packagesDir)) {
      if (!pkg.toLowerCase().includes(pkgHint.toLowerCase())) continue;
      const pkgPath = path.join(packagesDir, pkg);
      const stack = [pkgPath];
      while (stack.length > 0) {
        const dir = stack.pop();
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (entry.name.toLowerCase() === exeName.toLowerCase()) return full;
        }
      }
    }
  } catch {}
  return null;
}

const resolvedBinaryCache = new Map();
const hardwareEncoderCache = new Map();
let cachedDrawtextFontOpt = null;

export function getInstallHint(toolName, platform = process.platform) {
  if (toolName === 'yt-dlp') {
    if (platform === 'win32') return 'winget install yt-dlp.yt-dlp';
    if (platform === 'darwin') return 'brew install yt-dlp';
    return 'pip install yt-dlp';
  }
  if (platform === 'win32') return 'winget install Gyan.FFmpeg';
  if (platform === 'darwin') return 'brew install ffmpeg';
  return 'sudo apt install ffmpeg';
}

export function tryResolveBinary(name, { platform = process.platform } = {}) {
  const useCache = platform === process.platform;
  if (useCache && resolvedBinaryCache.has(name)) {
    return resolvedBinaryCache.get(name);
  }
  let binPath = null;
  if (platform === 'win32') {
    const where = spawnSync('where.exe', [name], { encoding: 'utf8' });
    if (where.status === 0 && where.stdout && where.stdout.trim()) {
      binPath = where.stdout.trim().split(/\r?\n/)[0].trim();
    } else {
      const pkgHint = name === 'yt-dlp' ? 'yt-dlp' : 'ffmpeg';
      binPath = findWingetBinary(`${name}.exe`, pkgHint);
    }
  } else {
    const which = spawnSync('which', [name], { encoding: 'utf8' });
    if (which.status === 0 && which.stdout && which.stdout.trim()) {
      binPath = which.stdout.trim().split(/\r?\n/)[0].trim();
    } else {
      for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) {
          binPath = candidate;
          break;
        }
      }
    }
  }
  if (binPath && useCache) {
    resolvedBinaryCache.set(name, binPath);
  }
  return binPath || null;
}

export function resolveBinary(name) {
  const binPath = tryResolveBinary(name);
  if (!binPath) {
    throw new Error(`Could not find ${name}. Install ${name} with: ${getInstallHint(name)}`);
  }
  return binPath;
}

export function resolveDrawtextFontOption({ platform = process.platform, existsSync = fs.existsSync } = {}) {
  const useCache = platform === process.platform && existsSync === fs.existsSync;
  if (useCache && cachedDrawtextFontOpt !== null) {
    return cachedDrawtextFontOpt;
  }
  const candidates =
    platform === 'win32'
      ? ['C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/arial.ttf']
      : platform === 'darwin'
        ? [
            '/System/Library/Fonts/Supplemental/Arial.ttf',
            '/System/Library/Fonts/Helvetica.ttc',
            '/System/Library/Fonts/SFNS.ttf',
            '/Library/Fonts/Arial.ttf',
          ]
        : [
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
          ];

  let opt = '';
  for (const fontPath of candidates) {
    if (existsSync(fontPath)) {
      const escaped = fontPath.replace(/\\/g, '/').replace(/:/g, '\\:');
      opt = `fontfile='${escaped}':`;
      break;
    }
  }
  if (useCache) {
    cachedDrawtextFontOpt = opt;
  }
  return opt;
}

export function detectHardwareVideoEncoder(ffmpegBin, { platform = process.platform } = {}) {
  const useCache = platform === process.platform;
  if (useCache && hardwareEncoderCache.has(ffmpegBin)) {
    return hardwareEncoderCache.get(ffmpegBin);
  }
  let detected = null;
  const encList = spawnSync(ffmpegBin, ['-v', 'error', '-encoders'], { encoding: 'utf8', timeout: 5000 });
  const stdout = encList.status === 0 ? encList.stdout || '' : '';
  const candidates =
    platform === 'darwin'
      ? ['h264_videotoolbox']
      : platform === 'win32'
        ? ['h264_nvenc', 'h264_qsv', 'h264_amf']
        : ['h264_nvenc', 'h264_qsv'];
  for (const enc of candidates) {
    if (!stdout.includes(enc)) continue;
    const probe = spawnSync(
      ffmpegBin,
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1', '-frames:v', '1', '-c:v', enc, '-f', 'null', '-'],
      { encoding: 'utf8', timeout: 10000 }
    );
    if (probe.status === 0) {
      detected = enc;
      break;
    }
  }
  if (useCache) {
    hardwareEncoderCache.set(ffmpegBin, detected);
  }
  return detected;
}

export async function runWithConcurrency(items, concurrency, workerFn) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, items.length));
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

export function probeVideo(ffprobeBin, videoPath) {
  const res = spawnSync(
    ffprobeBin,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-show_entries',
      'stream=codec_type,width,height,r_frame_rate',
      '-of',
      'json',
      videoPath,
    ],
    { encoding: 'utf8' }
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed: ${res.stderr}`);
  }
  const data = JSON.parse(res.stdout);
  const videoStream = data.streams.find((s) => s.codec_type === 'video');
  return {
    duration: Number(data.format.duration),
    width: videoStream?.width || 1280,
    height: videoStream?.height || 720,
  };
}

export function runCommand(bin, args, { inheritStdio = false } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, {
      stdio: inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    if (!inheritStdio) {
      proc.stderr.on('data', (d) => {
        stderr += d.toString();
      });
    }
    proc.on('exit', (code) => {
      if (code === 0) resolve(stderr);
      else reject(new Error(`${path.basename(bin)} exited with code ${code}\n${stderr.slice(-800)}`));
    });
    proc.on('error', reject);
  });
}
