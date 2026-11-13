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

export function resolveBinary(name) {
  const where = spawnSync('where.exe', [name], { encoding: 'utf8' });
  if (where.status === 0 && where.stdout.trim()) {
    return where.stdout.trim().split(/\r?\n/)[0];
  }
  const wingetPath = findWingetBinary(`${name}.exe`);
  if (wingetPath) return wingetPath;
  throw new Error(`Could not find ${name}. Install FFmpeg with: winget install Gyan.FFmpeg`);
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
