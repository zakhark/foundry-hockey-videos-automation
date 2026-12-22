import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBundledBinDir } from './paths.mjs';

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
const drawtextFilterCache = new Map();
let cachedDrawtextFontOpt = null;

function cleanEnvPath(val) {
  const trimmed = String(val ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getInstallHint(toolName, platform = process.platform) {
  if (toolName === 'yt-dlp') {
    if (platform === 'win32') return 'winget install yt-dlp.yt-dlp';
    if (platform === 'darwin') return 'brew install yt-dlp';
    return 'pip install yt-dlp';
  }
  if (platform === 'win32') return 'winget install Gyan.FFmpeg';
  if (platform === 'darwin') return 'brew install ffmpeg-full';
  return 'sudo apt install ffmpeg';
}

export function hasDrawtextFilter(ffmpegBin, { spawnSyncFn = spawnSync } = {}) {
  if (!ffmpegBin) return false;
  const useCache = spawnSyncFn === spawnSync;
  if (useCache && drawtextFilterCache.has(ffmpegBin)) {
    return drawtextFilterCache.get(ffmpegBin);
  }
  const res = spawnSyncFn(ffmpegBin, ['-v', 'error', '-hide_banner', '-filters'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
  });
  const ok = res.status === 0 && /^\s*\S+\s+drawtext\b/m.test(res.stdout || '');
  if (useCache) {
    drawtextFilterCache.set(ffmpegBin, ok);
  }
  return ok;
}

export function tryResolveBinary(
  name,
  {
    platform = process.platform,
    env = process.env,
    existsSync = fs.existsSync,
    spawnSyncFn = spawnSync,
    checkDrawtext = null,
    bundledBinDir = getBundledBinDir(),
  } = {}
) {
  const defaultBundledDir = getBundledBinDir();
  const useCache =
    platform === process.platform &&
    env === process.env &&
    existsSync === fs.existsSync &&
    spawnSyncFn === spawnSync &&
    checkDrawtext === null &&
    bundledBinDir === defaultBundledDir;
  if (useCache && resolvedBinaryCache.has(name)) {
    return resolvedBinaryCache.get(name);
  }

  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const supportsDrawtext = (bin) =>
    checkDrawtext ? Boolean(checkDrawtext(bin)) : hasDrawtextFilter(bin, { spawnSyncFn });
  let binPath = null;

  if (name === 'ffmpeg') {
    const override = cleanEnvPath(env?.FFMPEG_PATH);
    if (override && existsSync(override)) {
      binPath = override;
    }
  } else if (name === 'ffprobe') {
    const override = cleanEnvPath(env?.FFPROBE_PATH);
    if (override && existsSync(override)) {
      binPath = override;
    } else {
      const ffmpegOverride = cleanEnvPath(env?.FFMPEG_PATH);
      if (ffmpegOverride) {
        const sibling = pathMod.join(
          pathMod.dirname(ffmpegOverride),
          platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
        );
        if (existsSync(sibling)) {
          binPath = sibling;
        }
      }
    }
  } else if (name === 'yt-dlp') {
    const override = cleanEnvPath(env?.YTDLP_PATH);
    if (override && existsSync(override)) {
      binPath = override;
    }
  }

  if (!binPath && bundledBinDir) {
    const bundledName = platform === 'win32' ? `${name}.exe` : name;
    const bundledCandidate = pathMod.join(bundledBinDir, bundledName);
    if (existsSync(bundledCandidate)) {
      if (name !== 'ffmpeg' || supportsDrawtext(bundledCandidate)) {
        binPath = bundledCandidate;
      }
    }
  }

  if (!binPath) {
    if (platform === 'win32') {
      const where = spawnSyncFn('where.exe', [name], { encoding: 'utf8', windowsHide: true });
      if (where.status === 0 && where.stdout && where.stdout.trim()) {
        binPath = where.stdout.trim().split(/\r?\n/)[0].trim();
      } else {
        const pkgHint = name === 'yt-dlp' ? 'yt-dlp' : 'ffmpeg';
        binPath = findWingetBinary(`${name}.exe`, pkgHint);
      }
    } else {
      const which = spawnSyncFn('which', [name], { encoding: 'utf8', windowsHide: true });
      const whichBin =
        which.status === 0 && which.stdout && which.stdout.trim()
          ? which.stdout.trim().split(/\r?\n/)[0].trim()
          : null;

      if (platform === 'darwin' && name === 'ffmpeg') {
        const rawCandidates = [
          whichBin,
          '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg',
          '/usr/local/opt/ffmpeg-full/bin/ffmpeg',
          '/opt/homebrew/bin/ffmpeg',
          '/usr/local/bin/ffmpeg',
          '/usr/bin/ffmpeg',
        ];
        const candidates = [];
        const seen = new Set();
        for (const candidate of rawCandidates) {
          if (!candidate || seen.has(candidate)) continue;
          seen.add(candidate);
          if (existsSync(candidate)) candidates.push(candidate);
        }
        binPath = candidates.find((candidate) => supportsDrawtext(candidate)) || candidates[0] || null;
      } else if (platform === 'darwin' && name === 'ffprobe') {
        const isDefaultHomebrewBin =
          whichBin === '/opt/homebrew/bin/ffprobe' || whichBin === '/usr/local/bin/ffprobe';
        if (whichBin && !isDefaultHomebrewBin) {
          binPath = whichBin;
        } else {
          const probeCandidates = [
            '/opt/homebrew/opt/ffmpeg-full/bin/ffprobe',
            '/usr/local/opt/ffmpeg-full/bin/ffprobe',
            whichBin,
            '/opt/homebrew/bin/ffprobe',
            '/usr/local/bin/ffprobe',
            '/usr/bin/ffprobe',
          ];
          for (const candidate of probeCandidates) {
            if (candidate && existsSync(candidate)) {
              binPath = candidate;
              break;
            }
          }
        }
      } else if (whichBin) {
        binPath = whichBin;
      } else {
        for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
          const candidate = pathMod.join(dir, name);
          if (existsSync(candidate)) {
            binPath = candidate;
            break;
          }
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
  const encList = spawnSync(ffmpegBin, ['-v', 'error', '-encoders'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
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
      { encoding: 'utf8', timeout: 10000, windowsHide: true }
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
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed: ${res.stderr}`);
  }
  const data = JSON.parse(res.stdout);
  const videoStream = data.streams.find((s) => s.codec_type === 'video');
  return {
    duration: Number(data.format.duration),
    hasAudio: data.streams.some((s) => s.codec_type === 'audio'),
    width: videoStream?.width || 1280,
    height: videoStream?.height || 720,
  };
}

export function runCommand(bin, args, { inheritStdio = false } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, {
      stdio: inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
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
