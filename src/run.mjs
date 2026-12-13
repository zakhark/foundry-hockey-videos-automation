import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnvFile } from './ai-providers.mjs';
import { APP_ROOT_DIR, getDataDir, getVideosDir } from './paths.mjs';

const DATA_DIR = getDataDir();
loadEnvFile(DATA_DIR);
const DOWNLOADS_DIR = getVideosDir(DATA_DIR);

function extractWatchId(target) {
  if (/^\d+$/.test(target)) return target;
  const match = target.match(/\/watch\/(\d+)/);
  return match ? match[1] : null;
}

function parseArgs(argv) {
  const args = {
    target: null,
    skipDownload: false,
    skipUpload: false,
    processFlags: [],
    uploadFlags: [],
    downloadFlags: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--skip-download') args.skipDownload = true;
    else if (a === '--skip-upload') args.skipUpload = true;
    else if (a === '--review') args.processFlags.push(a);
    else if (a === '--upscale') {
      args.processFlags.push(a);
      const next = argv[i + 1]?.toLowerCase();
      if (next && ['1080p', '1440p', '2160p', '4k'].includes(next)) {
        args.processFlags.push(argv[++i]);
      }
    }
    else if (a === '--manual') {
      args.uploadFlags.push(a);
    }
    else if (a === '--no-ui' || a === '--yes' || a === '-y') {
      args.processFlags.push(a);
      args.uploadFlags.push(a);
    } else if (a === '--headed' || a === '--timeout') {
      args.downloadFlags.push(a);
      if (a === '--timeout' && argv[i + 1]) args.downloadFlags.push(argv[++i]);
    } else if (
      ['--date', '--teams', '--left-team', '--right-team', '--transition', '--post-game', '--end-blur', '--chapter-lead', '--goal-lead'].includes(a) &&
      argv[i + 1]
    ) {
      args.processFlags.push(a, argv[++i]);
    } else if (['--privacy', '--title', '--description'].includes(a) && argv[i + 1]) {
      args.uploadFlags.push(a, argv[++i]);
    } else if (!a.startsWith('-')) {
      if (!args.target) args.target = a;
      else {
        console.error(`Unexpected argument: "${a}". If specifying --upscale, use 1080p, 1440p, or 4k.`);
        process.exit(1);
      }
    }
  }
  return args;
}

function runStep(label, scriptRelPath, stepArgs, allowedExitCodes = [0]) {
  console.log(`\n=== ${label} ===`);
  const res = spawnSync(process.execPath, [path.join(APP_ROOT_DIR, scriptRelPath), ...stepArgs], {
    stdio: 'inherit',
  });
  if (!allowedExitCodes.includes(res.status)) {
    process.exit(res.status || 1);
  }
  return res.status;
}

const args = parseArgs(process.argv.slice(2));
if (!args.target) {
  console.error(
    'Usage: npm run game -- <watch-url-or-id> [--privacy unlisted|private|public] [--manual] [--skip-download] [--skip-upload]'
  );
  process.exit(1);
}

const watchId = extractWatchId(args.target);
if (!watchId) {
  console.error(`Could not determine watch ID from: ${args.target}`);
  process.exit(1);
}

const rawVideo = path.join(DOWNLOADS_DIR, `${watchId}.mp4`);
const editedVideo = path.join(DOWNLOADS_DIR, `${watchId}.edited.mp4`);

if (!args.skipDownload) {
  runStep('Step 1/3: Download', 'src/download.mjs', [args.target, '--out', rawVideo, ...args.downloadFlags]);
}

const processStatus = runStep('Step 2/3: Process & Edit', 'src/process.mjs', [rawVideo, '--out', editedVideo, ...args.processFlags], [0, 2]);
const uploadTarget = processStatus === 2 ? rawVideo : editedVideo;
if (processStatus === 2) {
  console.log('\nSkipping editing; proceeding to upload raw video as-is.');
}

if (!args.skipUpload) {
  runStep('Step 3/3: Upload to YouTube', 'src/upload.mjs', [uploadTarget, ...args.uploadFlags]);
}
