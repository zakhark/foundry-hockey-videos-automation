import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function findWingetBinary(exeName) {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (!fs.existsSync(packagesDir)) return null;

  for (const pkg of fs.readdirSync(packagesDir)) {
    if (!pkg.toLowerCase().includes('ffmpeg')) continue;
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
  return null;
}

const resolvedBinaryCache = new Map();
const hardwareEncoderCache = new Map();

export function resolveBinary(name) {
  if (resolvedBinaryCache.has(name)) {
    return resolvedBinaryCache.get(name);
  }
  let binPath = null;
  const where = spawnSync('where.exe', [name], { encoding: 'utf8' });
  if (where.status === 0 && where.stdout.trim()) {
    binPath = where.stdout.trim().split(/\r?\n/)[0];
  } else {
    binPath = findWingetBinary(`${name}.exe`);
  }
  if (!binPath) {
    throw new Error(`Could not find ${name}. Install FFmpeg with: winget install Gyan.FFmpeg`);
  }
  resolvedBinaryCache.set(name, binPath);
  return binPath;
}

export function detectHardwareVideoEncoder(ffmpegBin) {
  if (hardwareEncoderCache.has(ffmpegBin)) {
    return hardwareEncoderCache.get(ffmpegBin);
  }
  let detected = null;
  const encList = spawnSync(ffmpegBin, ['-v', 'error', '-encoders'], { encoding: 'utf8', timeout: 5000 });
  const stdout = encList.status === 0 ? encList.stdout || '' : '';
  const candidates = ['h264_nvenc', 'h264_qsv', 'h264_amf'];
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
  hardwareEncoderCache.set(ffmpegBin, detected);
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
