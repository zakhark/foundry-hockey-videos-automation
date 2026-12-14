import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { createWorker } from 'tesseract.js';
import { detectHardwareVideoEncoder, getInstallHint, hasDrawtextFilter, probeVideo, resolveBinary, resolveDrawtextFontOption, runCommand } from './ffmpeg.mjs';
import { analyzeWithoutScoreboard, hasVisionKey } from './fallback.mjs';
import { openReviewUI, validateProcessSegments } from './review-ui.mjs';
import { APP_ROOT_DIR, getDataDir } from './paths.mjs';

const SAMPLE_INTERVAL_SEC = 5;
const SKIP_EDIT_EXIT_CODE = 2;

function parseArgs(argv) {
  const args = {
    input: null,
    out: null,
    date: null,
    teams: null,
    leftTeam: null,
    rightTeam: null,
    goalLeadSec: 10,
    chapterLeadSec: 5,
    transitionSec: 1.0,
    postGameSec: 60,
    endBlurSec: 1.5,
    analyzeOnly: false,
    yes: false,
    review: false,
    useUi: true,
    planPath: null,
    keepTemp: false,
    forceFallback: false,
    upscale: null,
    hwaccel: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--date' && argv[i + 1]) args.date = argv[++i];
    else if (a === '--teams' && argv[i + 1]) args.teams = argv[++i];
    else if (a === '--left-team' && argv[i + 1]) args.leftTeam = argv[++i];
    else if (a === '--right-team' && argv[i + 1]) args.rightTeam = argv[++i];
    else if (a === '--goal-lead' && argv[i + 1]) args.goalLeadSec = Number(argv[++i]) || 10;
    else if (a === '--chapter-lead' && argv[i + 1]) args.chapterLeadSec = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--transition' && argv[i + 1]) args.transitionSec = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--post-game' && argv[i + 1]) {
      const seconds = Number(argv[++i]);
      if (Number.isFinite(seconds) && seconds >= 0) args.postGameSec = seconds;
    }
    else if (a === '--end-blur' && argv[i + 1]) args.endBlurSec = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--plan' && argv[i + 1]) args.planPath = argv[++i];
    else if (a === '--upscale') {
      const next = argv[i + 1]?.toLowerCase();
      if (next && Object.hasOwn(UPSCALE_DIMENSIONS, next)) {
        args.upscale = next;
        i++;
      } else {
        args.upscale = '1440p';
      }
    }
    else if (a === '--analyze-only') args.analyzeOnly = true;
    else if (a === '--yes' || a === '-y') args.yes = true;
    else if (a === '--review') args.review = true;
    else if (a === '--no-ui') args.useUi = false;
    else if (a === '--keep-temp') args.keepTemp = true;
    else if (a === '--force-fallback') args.forceFallback = true;
    else if (a === '--no-hwaccel') args.hwaccel = false;
    else if (!a.startsWith('-')) {
      if (!args.input) args.input = a;
      else {
        console.error(`Unexpected argument: "${a}". If specifying --upscale, use 1080p, 1440p, or 4k.`);
        process.exit(1);
      }
    }
  }
  return args;
}

function formatTimestamp(totalSec) {
  const s = Math.max(0, Math.round(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function readPng(filePath) {
  return PNG.sync.read(fs.readFileSync(filePath));
}

function boxStats(png, x0, y0, x1, y1, predicate) {
  let match = 0;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * png.width + x) * 4;
      const r = png.data[idx];
      const g = png.data[idx + 1];
      const b = png.data[idx + 2];
      total++;
      if (predicate(r, g, b)) match++;
    }
  }
  return total > 0 ? match / total : 0;
}

/**
 * Checks whether the Black Bear TV scoreboard overlay is visible in the 280x95 crop.
 */
function hasScoreboardOverlay(png) {
  // Blue period bar at top-center (x: 108..172, y: 6..18)
  const blueRatio = boxStats(png, 108, 6, 172, 18, (r, g, b) => b > 150 && b - r > 70);
  if (blueRatio < 0.55) return false;

  // Black score box in center (x: 102..178, y: 24..54)
  const darkRatio = boxStats(png, 102, 24, 178, 54, (r, g, b) => r < 45 && g < 45 && b < 45);
  if (darkRatio < 0.55) return false;

  // White clock box below score (x: 108..172, y: 60..80)
  const whiteRatio = boxStats(png, 108, 60, 172, 80, (r, g, b) => r > 180 && g > 180 && b > 180);
  return whiteRatio >= 0.5;
}

/**
 * Extracts a binarized, 3x upscaled PNG buffer of the score box (black text on white bg)
 * plus a bit-array for fast pixel-change detection.
 */
function extractScoreBox(png) {
  const x0 = 104;
  const y0 = 24;
  const w = 72;
  const h = 30;
  const scale = 3;
  const pad = 12;

  const bits = new Uint8Array(w * h);
  const out = new PNG({ width: w * scale + pad * 2, height: h * scale + pad * 2 });
  // Fill white background
  out.data.fill(255);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = ((y0 + y) * png.width + (x0 + x)) * 4;
      const lum = (png.data[idx] + png.data[idx + 1] + png.data[idx + 2]) / 3;
      // Score digits are white on black; invert to black text (1) on white (0)
      const isInk = lum > 135 ? 1 : 0;
      bits[y * w + x] = isInk;

      const val = isInk ? 0 : 255;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const ox = pad + x * scale + sx;
          const oy = pad + y * scale + sy;
          const oidx = (oy * out.width + ox) * 4;
          out.data[oidx] = val;
          out.data[oidx + 1] = val;
          out.data[oidx + 2] = val;
          out.data[oidx + 3] = 255;
        }
      }
    }
  }

  return { bits, buffer: PNG.sync.write(out) };
}

function diffRatio(a, b) {
  if (!a || !b || a.length !== b.length) return 1;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff / a.length;
}

function parseScoreText(text) {
  const cleaned = text.replace(/[^\d\-–—: ]/g, '').trim();
  const match = cleaned.match(/(\d{1,2})\s*[-–—:]\s*(\d{1,2})/);
  if (!match) return null;
  const left = Number(match[1]);
  const right = Number(match[2]);
  if (left > 30 || right > 30) return null;
  return { left, right };
}

/**
 * Extracts a binarized bit-array of both team-name boxes for cross-period game matching.
 */
function extractTeamBoxesBits(png) {
  const boxes = [
    [20, 26, 78, 26],
    [182, 26, 78, 26],
  ];
  const bits = new Uint8Array(78 * 26 * 2);
  let k = 0;
  for (const [x0, y0, w, h] of boxes) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = ((y0 + y) * png.width + (x0 + x)) * 4;
        const lum = (png.data[idx] + png.data[idx + 1] + png.data[idx + 2]) / 3;
        bits[k++] = lum < 140 ? 1 : 0;
      }
    }
  }
  return bits;
}

/**
 * Extracts a binarized bit-array of the clock box for fast frozen-clock detection.
 */
function extractClockBits(png) {
  const x0 = 112;
  const y0 = 61;
  const w = 56;
  const h = 18;
  const bits = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = ((y0 + y) * png.width + (x0 + x)) * 4;
      const lum = (png.data[idx] + png.data[idx + 1] + png.data[idx + 2]) / 3;
      bits[y * w + x] = lum < 125 ? 1 : 0;
    }
  }

  return bits;
}

/**
 * Extracts a binarized, 3x upscaled PNG buffer of the clock box for OCR.
 */
function extractClockBoxBuffer(png) {
  const x0 = 108;
  const y0 = 60;
  const w = 64;
  const h = 20;
  const scale = 3;
  const pad = 10;

  const out = new PNG({ width: w * scale + pad * 2, height: h * scale + pad * 2 });
  out.data.fill(255);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = ((y0 + y) * png.width + (x0 + x)) * 4;
      const lum = (png.data[idx] + png.data[idx + 1] + png.data[idx + 2]) / 3;
      const val = lum < 125 ? 0 : 255;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const ox = pad + x * scale + sx;
          const oy = pad + y * scale + sy;
          const oidx = (oy * out.width + ox) * 4;
          out.data[oidx] = val;
          out.data[oidx + 1] = val;
          out.data[oidx + 2] = val;
          out.data[oidx + 3] = 255;
        }
      }
    }
  }

  return PNG.sync.write(out);
}

function extractSegments(frames, intervalSec, duration) {
  // Bridge tiny 1-frame (5s) glitches inside an active period; refineSegmentsWithClock splits any period resets
  const smoothed = frames.map((f) => f.hasScoreboard);
  for (let i = 1; i < smoothed.length - 1; i++) {
    if (!smoothed[i] && smoothed[i - 1] && smoothed[i + 1]) {
      smoothed[i] = true;
    }
  }

  const rawSegments = [];
  let startIdx = null;
  for (let i = 0; i < smoothed.length; i++) {
    if (smoothed[i] && startIdx === null) startIdx = i;
    else if (!smoothed[i] && startIdx !== null) {
      rawSegments.push([startIdx * intervalSec, i * intervalSec]);
      startIdx = null;
    }
  }
  if (startIdx !== null) {
    rawSegments.push([startIdx * intervalSec, duration]);
  }

  // Filter out accidental blips shorter than 45 seconds and pad by 2s/3s
  return rawSegments
    .filter(([s, e]) => e - s >= 45)
    .map(([s, e]) => ({
      start: Math.max(0, Number((s - 2).toFixed(2))),
      end: Math.min(duration, Number((e + 3).toFixed(2))),
    }));
}

const PRE_CLOCK_START_LEAD_SEC = 12;

/**
 * Splits merged back-to-back periods where the clock transitions from near-00:00 to frozen 15:00/20:00/12:00,
 * and trims each period start to PRE_CLOCK_START_LEAD_SEC (12s) before that initial clock starts ticking down.
 */
async function refineSegmentsWithClock(segments, frames, worker, duration) {
  await worker.setParameters({
    tessedit_char_whitelist: '0123456789:.',
    tessedit_pageseg_mode: '7',
  });

  // Step 1: Split merged segments when the clock transitions from near 00:00 to a frozen 15:00 / 20:00 / 12:00
  const splitSegments = [];
  for (const seg of segments) {
    const segFrames = frames.filter((f) => f.hasScoreboard && f.time >= seg.start && f.time <= seg.end);
    let curStart = seg.start;
    let lastSplitTime = seg.start;

    for (let k = 1; k < segFrames.length - 1; k++) {
      if (segFrames[k].time - lastSplitTime < 120) continue;
      const jumpPrev = diffRatio(segFrames[k].clockBits, segFrames[k - 1].clockBits);
      const freezeNext = diffRatio(segFrames[k].clockBits, segFrames[k + 1].clockBits);
      if (jumpPrev > 0.03 && freezeNext <= 0.025) {
        const buf = extractClockBoxBuffer(readPng(segFrames[k].filePath));
        const { data } = await worker.recognize(buf);
        const txt = data.text.trim();
        if (/^(12|15|20):00$/.test(txt)) {
          const prevBuf = extractClockBoxBuffer(readPng(segFrames[k - 1].filePath));
          const { data: prevData } = await worker.recognize(prevBuf);
          const prevTxt = prevData.text.trim();
          // Tesseract occasionally misreads "00:xx" as "40:xx" or "30:xx"
          const isNearZero = /^(0?0|30|40):\d{2}$/.test(prevTxt);
          if (isNearZero) {
            let buzzerIdx = k - 1;
            while (buzzerIdx > 0 && diffRatio(segFrames[buzzerIdx - 1].clockBits, segFrames[k - 1].clockBits) <= 0.025) {
              buzzerIdx--;
            }
            const prevEnd = Math.min(duration, Number((segFrames[buzzerIdx].time + 3).toFixed(2)));
            splitSegments.push({ start: curStart, end: prevEnd });
            curStart = Math.max(prevEnd + 1, Number((segFrames[k].time - 2).toFixed(2)));
            lastSplitTime = segFrames[k].time;
          }
        }
      }
    }
    splitSegments.push({ start: curStart, end: seg.end });
  }

  // Step 2: Only trim seg.start if we observe a frozen P:00 (15:00/20:00/12:00) transitioning to (P-1):40..59
  for (let i = 0; i < splitSegments.length; i++) {
    const seg = splitSegments[i];
    const pFrames = frames.filter((f) => f.hasScoreboard && f.time >= seg.start && f.time <= seg.end);
    const maxScan = Math.min(pFrames.length - 1, 80); // up to ~6.5 minutes of warmup/intermission
    let seenPeriodStartMin = null;

    for (let m = 0; m <= maxScan; m++) {
      if (seenPeriodStartMin === null) {
        const isStaticOrFirst = m === 0 || (m < pFrames.length - 1 && diffRatio(pFrames[m].clockBits, pFrames[m + 1].clockBits) <= 0.025);
        const isMoving = m > 0 && diffRatio(pFrames[m].clockBits, pFrames[m - 1].clockBits) > 0.025;
        if (isStaticOrFirst || isMoving) {
          const initBuf = extractClockBoxBuffer(readPng(pFrames[m].filePath));
          const { data: initData } = await worker.recognize(initBuf);
          const initTxt = initData.text.trim();
          const initMatch = initTxt.match(/^(12|15|20):00$/);
          if (initMatch && isStaticOrFirst) {
            seenPeriodStartMin = Number(initMatch[1]);
          } else if (isMoving) {
            const curClock = initTxt.match(/^(\d{1,2}):(\d{2})$/);
            // If an in-progress period countdown (>= 03:00, not P:00) is already running before any P:00, leave seg.start untouched
            if (curClock && Number(curClock[1]) >= 3 && !initMatch) {
              break;
            }
          }
        }
      }

      if (m === 0 || seenPeriodStartMin === null) continue;
      const ch = diffRatio(pFrames[m].clockBits, pFrames[m - 1].clockBits);
      if (ch <= 0.025) continue;

      const buf = extractClockBoxBuffer(readPng(pFrames[m].filePath));
      const { data } = await worker.recognize(buf);
      const match = data.text.trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!match) continue;

      const mins = Number(match[1]);
      const secs = Number(match[2]);
      if (mins === seenPeriodStartMin - 1 && secs >= 40 && secs <= 59) {
        const elapsedSec = 60 - secs;
        const clockMoveTime = pFrames[m].time - elapsedSec;
        const minAllowedStart = i > 0 ? splitSegments[i - 1].end + 1 : 0;
        seg.start = Math.max(minAllowedStart, Math.round(clockMoveTime - PRE_CLOCK_START_LEAD_SEC));
        break;
      }
    }
  }

  return splitSegments;
}

function mapRawTimeToEdited(rawTime, segments, transitionSec = 0) {
  let offset = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const overlap = i > 0 ? transitionSec : 0;
    if (rawTime < seg.start) return Math.max(0, offset - overlap);
    if (rawTime <= seg.end) return Math.max(0, offset - overlap + (rawTime - seg.start));
    offset += seg.end - seg.start - overlap;
  }
  return offset;
}

/**
 * Searches before scoreboardUpdatedAt for the goal's audio spike (whistle/cheer).
 * Prefers [-18s, -5s] when active; only expands back to [-45s, -18s] if [-18s, -5s]
 * is a quiet stoppage (indicating a slow scoreboard update).
 */
function refineGoalTimeWithAudio(ffmpegBin, inputPath, scoreboardUpdatedAt, defaultLeadSec) {
  const windowStart = Math.max(0, scoreboardUpdatedAt - 45);
  const windowEnd = Math.max(windowStart + 1, scoreboardUpdatedAt - 4);
  const duration = windowEnd - windowStart;

  const res = spawnSync(
    ffmpegBin,
    ['-ss', String(windowStart), '-t', String(duration), '-i', inputPath, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'],
    { maxBuffer: 10 * 1024 * 1024, windowsHide: true }
  );

  if (res.status !== 0 || !res.stdout || res.stdout.length < 16000) {
    return { rawTime: Math.max(0, scoreboardUpdatedAt - defaultLeadSec), method: 'lead-fallback' };
  }

  const buf = res.stdout;
  const step = 8000; // 1.0s @ 8kHz
  const buckets = [];

  for (let i = 0; i < Math.floor(buf.length / (step * 2)); i++) {
    let sumSq = 0;
    for (let j = 0; j < step; j++) {
      const s = buf.readInt16LE((i * step + j) * 2) / 32768;
      sumSq += s * s;
    }
    const time = windowStart + i;
    buckets.push({
      time,
      offset: time - scoreboardUpdatedAt,
      rms: Math.sqrt(sumSq / step),
    });
  }

  if (buckets.length === 0) {
    return { rawTime: Math.max(0, scoreboardUpdatedAt - defaultLeadSec), method: 'lead-fallback' };
  }

  const sortedRms = [...buckets].map((b) => b.rms).sort((a, b) => a - b);
  const baselineRms = sortedRms[Math.floor(sortedRms.length * 0.25)] || 0.003;

  const nearWindow = buckets.filter((b) => b.offset >= -18 && b.offset <= -5);
  const nearMean = nearWindow.reduce((s, b) => s + b.rms, 0) / Math.max(1, nearWindow.length);
  const nearMax = nearWindow.reduce((m, b) => (b.rms > m.rms ? b : m), { rms: 0, time: scoreboardUpdatedAt - defaultLeadSec });

  // Dead-quiet stoppage in [-18s, -5s]: scorekeeper was slow -> find the last active spike in [-45s, -18s]
  if (nearMean < 0.0045 && nearMax.rms < 0.0058) {
    const farWindow = buckets.filter((b) => b.offset >= -45 && b.offset < -18);
    const threshold = Math.max(0.0065, baselineRms * 1.8);
    for (let i = farWindow.length - 1; i >= 0; i--) {
      if (farWindow[i].rms >= threshold) {
        return { rawTime: Math.max(0, Math.round(farWindow[i].time - 1)), method: 'audio-late-board' };
      }
    }
  }

  // Normal case: pick the loudest spike tightly inside [-13s, -7s], or fall back to -defaultLeadSec
  const tightWindow = buckets.filter((b) => b.offset >= -13 && b.offset <= -7);
  const tightMax = tightWindow.reduce((m, b) => (b.rms > m.rms ? b : m), { rms: 0, time: scoreboardUpdatedAt - defaultLeadSec });
  if (tightMax.rms >= Math.max(0.007, baselineRms * 1.6)) {
    return { rawTime: Math.max(0, Math.round(tightMax.time - 1)), method: 'audio-tight' };
  }

  return { rawTime: Math.max(0, scoreboardUpdatedAt - defaultLeadSec), method: 'lead-default' };
}

/**
 * Samples 1fps clock-box frames in [scoreboardUpdatedAt - 55s, scoreboardUpdatedAt]
 * to find the most recent frozen-clock plateau (>= 5s), which marks when play stopped
 * for the goal regardless of how long the scorekeeper took to update the board.
 */
async function refineGoalTimeWithClockFreeze(ffmpegBin, inputPath, scoreboardUpdatedAt, tempDir) {
  const start = Math.max(0, scoreboardUpdatedAt - 55);
  const dur = scoreboardUpdatedAt + 8 - start + 1;
  const clkDir = path.join(tempDir, `clk-${scoreboardUpdatedAt}`);
  fs.mkdirSync(clkDir, { recursive: true });

  try {
    await runCommand(ffmpegBin, [
      '-y',
      '-ss',
      String(start),
      '-t',
      String(dur),
      '-i',
      inputPath,
      '-vf',
      'fps=1,scale=1280:720,crop=280:95:50:12',
      path.join(clkDir, 'c_%03d.png'),
    ]);

    const files = fs
      .readdirSync(clkDir)
      .filter((f) => f.endsWith('.png'))
      .sort();
    if (files.length < 6) return null;

    const bits = files.map((f) => extractClockBits(readPng(path.join(clkDir, f))));
    const plateaus = [];
    let pStart = 0;

    for (let i = 1; i < bits.length; i++) {
      if (diffRatio(bits[i], bits[pStart]) > 0.025) {
        if (i - pStart >= 5) {
          plateaus.push({ startSec: start + pStart, len: i - pStart });
        }
        pStart = i;
      }
    }
    if (bits.length - pStart >= 5) {
      plateaus.push({ startSec: start + pStart, len: bits.length - pStart });
    }

    const validPlateaus = plateaus.filter((p) => p.startSec <= scoreboardUpdatedAt + 2);
    if (validPlateaus.length === 0) return null;
    const latest = validPlateaus[validPlateaus.length - 1];
    return { rawTime: Math.max(0, Math.round(latest.startSec)), method: 'clock-freeze' };
  } finally {
    fs.rmSync(clkDir, { recursive: true, force: true });
  }
}

async function analyzeVideo(ffmpegBin, ffprobeBin, inputPath, args, tempDir) {
  const info = probeVideo(ffprobeBin, inputPath);
  console.log(`Video: ${info.width}x${info.height}, duration ${formatTimestamp(info.duration)} (${info.duration.toFixed(1)}s)`);

  let frames = [];
  let segments = [];
  if (!args.forceFallback) {
    const framesDir = path.join(tempDir, 'crops');
    fs.mkdirSync(framesDir, { recursive: true });

    console.log(`Sampling scoreboard crops every ${SAMPLE_INTERVAL_SEC}s ...`);
    // Scale to 1280x720 first so crop coordinates work for 720p, 1080p, or 540p sources
    await runCommand(ffmpegBin, [
      '-y',
      '-i',
      inputPath,
      '-vf',
      `fps=1/${SAMPLE_INTERVAL_SEC},scale=1280:720,crop=280:95:50:12`,
      path.join(framesDir, 'f_%05d.png'),
    ]);

    const files = fs
      .readdirSync(framesDir)
      .filter((f) => f.endsWith('.png'))
      .sort();

    frames = files.map((file, idx) => {
      const png = readPng(path.join(framesDir, file));
      const hasScoreboard = hasScoreboardOverlay(png);
      return {
        idx,
        time: idx * SAMPLE_INTERVAL_SEC,
        filePath: path.join(framesDir, file),
        hasScoreboard,
        clockBits: hasScoreboard ? extractClockBits(png) : null,
      };
    });

    segments = extractSegments(
      frames,
      SAMPLE_INTERVAL_SEC,
      info.duration
    );
  }

  if (segments.length === 0) {
    console.log('\n============================================================');
    console.log('[NOTIFICATION] No on-screen scoreboard overlay detected!');
    console.log('============================================================');

    const aiAvailable = hasVisionKey();
    if (!aiAvailable) {
      console.log('No AI credentials configured -> running local audio detection (arena horns + whistles)...');
    } else {
      console.log('AI fallback is available -> running AI + audio timestamp detection...');
    }

    const fb = await analyzeWithoutScoreboard(
      ffmpegBin,
      inputPath,
      info.duration,
      args,
      tempDir,
      mapRawTimeToEdited,
      formatTimestamp
    );
    return {
      input: path.resolve(inputPath),
      date: args.date || '',
      teams: args.teams || '',
      transitionSec: args.transitionSec,
      endBlurSec: args.endBlurSec,
      duration: info.duration,
      usedFallback: true,
      ...(fb.detectionMode ? { detectionMode: fb.detectionMode } : {}),
      ...(fb.audioCues ? { audioCues: fb.audioCues } : {}),
      segments: fb.segments,
      goals: fb.goals,
    };
  }

  const bundledTrainedData = path.join(APP_ROOT_DIR, 'eng.traineddata');
  let worker;
  if (fs.existsSync(bundledTrainedData)) {
    worker = await createWorker('eng', 1, { cachePath: APP_ROOT_DIR, cacheMethod: 'readOnly' });
  } else {
    const dataDir = getDataDir();
    fs.mkdirSync(dataDir, { recursive: true });
    worker = await createWorker('eng', 1, { cachePath: dataDir });
  }
  segments = await refineSegmentsWithClock(segments, frames, worker, info.duration);

  // Group contiguous segments by scoreboard team names and keep the main game (drops partial leading/trailing games)
  if (segments.length > 1) {
    const getSegMidBits = (seg) => {
      const segFrames = frames.filter((f) => f.hasScoreboard && f.time >= seg.start && f.time <= seg.end);
      if (segFrames.length === 0) return null;
      const mid = segFrames[Math.floor(segFrames.length / 2)];
      return extractTeamBoxesBits(readPng(mid.filePath));
    };

    const groups = [];
    for (const seg of segments) {
      const bits = getSegMidBits(seg);
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && (!bits || !lastGroup.bits || diffRatio(lastGroup.bits, bits) <= 0.06)) {
        lastGroup.segs.push(seg);
      } else {
        groups.push({ bits, segs: [seg], totalDur: 0 });
      }
    }

    if (groups.length > 1) {
      const targetNames = [args.leftTeam, args.rightTeam]
        .filter(Boolean)
        .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, ''));

      if (targetNames.length > 0) {
        await worker.setParameters({
          tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ',
          tessedit_pageseg_mode: '7',
        });
        for (const g of groups) {
          const midSeg = g.segs[Math.floor(g.segs.length / 2)];
          const segFrames = frames.filter((f) => f.hasScoreboard && f.time >= midSeg.start && f.time <= midSeg.end);
          const midFrame = segFrames[Math.floor(segFrames.length / 2)];
          let teamMatchScore = 0;
          if (midFrame) {
            const png = readPng(midFrame.filePath);
            for (const [x0, y0, w, h] of [[20, 26, 78, 26], [182, 26, 78, 26]]) {
              const out = new PNG({ width: w * 3 + 20, height: h * 3 + 20 });
              out.data.fill(255);
              for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                  const idx = ((y0 + y) * png.width + (x0 + x)) * 4;
                  const val = (png.data[idx] + png.data[idx + 1] + png.data[idx + 2]) / 3 < 140 ? 0 : 255;
                  for (let sy = 0; sy < 3; sy++) {
                    for (let sx = 0; sx < 3; sx++) {
                      const oidx = ((10 + y * 3 + sy) * out.width + (10 + x * 3 + sx)) * 4;
                      out.data[oidx] = val;
                      out.data[oidx + 1] = val;
                      out.data[oidx + 2] = val;
                      out.data[oidx + 3] = 255;
                    }
                  }
                }
              }
              const { data } = await worker.recognize(PNG.sync.write(out));
              const ocrWord = data.text.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
              if (ocrWord.length >= 3 && targetNames.some((t) => t.includes(ocrWord) || ocrWord.includes(t.slice(0, 5)))) {
                teamMatchScore++;
              }
            }
          }
          g.teamMatchScore = teamMatchScore;
        }
      }

      for (const g of groups) {
        g.totalDur = g.segs.reduce((sum, s) => sum + (s.end - s.start), 0);
      }
      const bestGroup = groups.reduce((best, g) => {
        if ((g.teamMatchScore || 0) !== (best.teamMatchScore || 0)) {
          return (g.teamMatchScore || 0) > (best.teamMatchScore || 0) ? g : best;
        }
        return g.totalDur > best.totalDur ? g : best;
      }, groups[0]);
      for (const g of groups) {
        if (g === bestGroup) continue;
        const first = g.segs[0];
        const last = g.segs[g.segs.length - 1];
        console.log(
          `\nScoreboard team names differ for ${formatTimestamp(first.start)} -> ${formatTimestamp(last.end)} (${g.segs.length} segment(s)) -> dropping other game.`
        );
      }
      segments = bestGroup.segs;
    }
  }

  console.log(`\nDetected ${segments.length} active period(s):`);
  segments.forEach((seg, i) => {
    console.log(`  Period ${i + 1}: ${formatTimestamp(seg.start)} -> ${formatTimestamp(seg.end)} (${formatTimestamp(seg.end - seg.start)})`);
  });

  // OCR score changes on active frames belonging to this game
  const gameStartLimit = segments.length > 0 ? segments[0].start : 0;
  const gameEndLimit = segments.length > 0 ? segments[segments.length - 1].end : info.duration;
  console.log('\nScanning scoreboard for goal events ...');
  await worker.setParameters({
    tessedit_char_whitelist: '0123456789-',
    tessedit_pageseg_mode: '7', // Single text line
  });

  let prevBits = null;
  let lastOcrTime = -999;
  const readings = [];

  for (const frame of frames) {
    if (!frame.hasScoreboard || frame.time < gameStartLimit || frame.time > gameEndLimit) {
      prevBits = null;
      continue;
    }

    const png = readPng(frame.filePath);
    const { bits, buffer } = extractScoreBox(png);
    const changed = diffRatio(prevBits, bits);

    // OCR whenever score box pixels shift >= 0.6%, or every 30s as a safety check
    if (changed >= 0.006 || frame.time - lastOcrTime >= 30) {
      const { data } = await worker.recognize(buffer);
      const parsed = parseScoreText(data.text);
      if (parsed) {
        readings.push({ time: frame.time, ...parsed });
      }
      lastOcrTime = frame.time;
    }
    prevBits = bits;
  }

  await worker.terminate();

  // Trim trailing post-game footage after the final buzzer (frozen 00:00 clock) + postGameSec (e.g. handshake line)
  if (segments.length > 0 && args.postGameSec >= 0) {
    const lastSeg = segments[segments.length - 1];
    const activeTailFrames = frames.filter(
      (f) => f.hasScoreboard && f.time >= lastSeg.start && f.time <= lastSeg.end
    );

    if (activeTailFrames.length > 2) {
      const endBits = extractClockBits(readPng(activeTailFrames[activeTailFrames.length - 1].filePath));
      let buzzerTime = activeTailFrames[activeTailFrames.length - 1].time;

      for (let i = activeTailFrames.length - 2; i >= 0; i--) {
        const f = activeTailFrames[i];
        const bits = extractClockBits(readPng(f.filePath));
        if (diffRatio(bits, endBits) <= 0.025) {
          buzzerTime = f.time;
        } else {
          break;
        }
        if (lastSeg.end - f.time > 420) break;
      }

      // Only trim if the clock was frozen for longer than postGameSec
      if (lastSeg.end - buzzerTime > args.postGameSec + 5) {
        const trimmedEnd = Math.min(lastSeg.end, buzzerTime + args.postGameSec);
        console.log(
          `\nFinal buzzer (clock frozen) at ${formatTimestamp(buzzerTime)} -> trimming end to ${formatTimestamp(trimmedEnd)} (+${args.postGameSec}s for handshake line)`
        );
        lastSeg.end = Number(trimmedEnd.toFixed(2));
      }
    }
  }

  // Confirm score changes across consecutive readings to eliminate single-frame OCR noise
  const goals = [];
  let confirmed = readings[0] || { left: 0, right: 0 };

  for (let i = 1; i < readings.length; i++) {
    const cur = readings[i];
    const next = readings[i + 1];

    if (
      cur.left === 0 &&
      cur.right === 0 &&
      next &&
      next.left === 0 &&
      next.right === 0 &&
      (confirmed.left > 0 || confirmed.right > 0) &&
      goals.length === 0
    ) {
      confirmed = { left: 0, right: 0 };
      continue;
    }

    const leftDiff = cur.left - confirmed.left;
    const rightDiff = cur.right - confirmed.right;
    const validStep =
      (leftDiff === 1 && rightDiff === 0) ||
      (rightDiff === 1 && leftDiff === 0) ||
      (leftDiff >= 0 && rightDiff >= 0 && leftDiff + rightDiff === 1);

    if (!validStep) continue;

    // Require next reading (if any) to agree or advance further, not revert
    const nextAgrees = !next || (next.left >= cur.left && next.right >= cur.right);
    if (!nextAgrees) continue;

    const { rawTime: rawGoalTime, method } =
      (await refineGoalTimeWithClockFreeze(ffmpegBin, inputPath, cur.time, tempDir)) ||
      refineGoalTimeWithAudio(ffmpegBin, inputPath, cur.time, args.goalLeadSec);
    const editedTime = mapRawTimeToEdited(rawGoalTime, segments, args.transitionSec);
    const scoringSide = leftDiff > 0 ? 'left' : 'right';
    const teamLabel =
      scoringSide === 'left'
        ? args.leftTeam || 'Home'
        : args.rightTeam || 'Away';

    goals.push({
      score: `${cur.left}-${cur.right}`,
      scoringSide,
      team: teamLabel,
      scoreboardUpdatedAt: cur.time,
      rawTime: rawGoalTime,
      detectionMethod: method,
      editedTime,
      editedTimestamp: formatTimestamp(editedTime),
    });

    confirmed = cur;
  }

  return {
    input: path.resolve(inputPath),
    date: args.date || '',
    teams: args.teams || '',
    transitionSec: args.transitionSec,
    endBlurSec: args.endBlurSec,
    duration: info.duration,
    segments,
    goals: attachScorers(goals, args.scoringSummary),
  };
}

function attachScorers(goals, scoringSummary) {
  if (!Array.isArray(scoringSummary) || scoringSummary.length === 0) return goals;
  const bySide = { left: [], right: [] };
  for (const s of scoringSummary) {
    if (s.scoringSide === 'left' || s.scoringSide === 'right') {
      bySide[s.scoringSide].push(s);
    }
  }
  const idxBySide = { left: 0, right: 0 };
  return goals.map((g) => {
    const list = bySide[g.scoringSide] || [];
    const match = list[idxBySide[g.scoringSide]++];
    if (!match?.scorer) return g;
    return {
      ...g,
      scorer: match.scorer,
      ...(match.goalType && match.goalType !== 'EV' ? { goalType: match.goalType } : {}),
    };
  });
}

function writeChapters(plan, chaptersPath, chapterLeadSec = 5) {
  const lines = ['00:00 Game Start'];
  for (const g of plan.goals) {
    const ts = formatTimestamp(Math.max(0, g.editedTime - chapterLeadSec));
    const scorerSuffix = g.scorer ? ` - ${g.scorer}` : '';
    lines.push(`${ts} Goal - ${g.team} (${g.score})${scorerSuffix}`);
  }
  const content = lines.join('\n') + '\n';
  fs.writeFileSync(chaptersPath, content, 'utf8');
  return content;
}

function escapeDrawtext(text) {
  return text.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

const UPSCALE_DIMENSIONS = {
  '1080p': '1920:1080',
  '1440p': '2560:1440',
  '2160p': '3840:2160',
  '4k': '3840:2160',
};

export function getVideoEncoderArgs(encoderName, upscale = null) {
  const rateCaps =
    upscale === '4k'
      ? { maxrate: '24M', bufsize: '48M', cq: '21' }
      : upscale === '1440p'
        ? { maxrate: '14M', bufsize: '28M', cq: '21' }
        : { maxrate: '8M', bufsize: '16M', cq: '21' };

  if (encoderName === 'h264_nvenc') {
    return [
      '-c:v',
      'h264_nvenc',
      '-preset',
      'p4',
      '-rc',
      'vbr',
      '-cq',
      rateCaps.cq,
      '-b:v',
      '0',
      '-maxrate',
      rateCaps.maxrate,
      '-bufsize',
      rateCaps.bufsize,
      '-pix_fmt',
      'yuv420p',
    ];
  }
  if (encoderName === 'h264_qsv') {
    return [
      '-c:v',
      'h264_qsv',
      '-preset',
      'medium',
      '-global_quality',
      rateCaps.cq,
      '-maxrate',
      rateCaps.maxrate,
      '-bufsize',
      rateCaps.bufsize,
      '-pix_fmt',
      'yuv420p',
    ];
  }
  if (encoderName === 'h264_videotoolbox') {
    const vtBitrate = upscale === '4k' ? '18M' : upscale === '1440p' ? '11M' : '6M';
    return [
      '-c:v',
      'h264_videotoolbox',
      '-b:v',
      vtBitrate,
      '-maxrate',
      rateCaps.maxrate,
      '-bufsize',
      rateCaps.bufsize,
      '-allow_sw',
      '1',
      '-pix_fmt',
      'yuv420p',
    ];
  }
  if (encoderName === 'h264_amf') {
    return [
      '-c:v',
      'h264_amf',
      '-quality',
      'balanced',
      '-rc',
      'vbr_peak',
      '-qp_i',
      rateCaps.cq,
      '-qp_p',
      rateCaps.cq,
      '-maxrate',
      rateCaps.maxrate,
      '-bufsize',
      rateCaps.bufsize,
      '-pix_fmt',
      'yuv420p',
    ];
  }
  return [
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-maxrate',
    rateCaps.maxrate,
    '-bufsize',
    rateCaps.bufsize,
    '-pix_fmt',
    'yuv420p',
  ];
}

export async function renderEditedVideo(ffmpegBin, plan, outPath, upscale = null, options = {}) {
  const { segments, date, teams } = plan;
  const fadeSec = plan.transitionSec ?? 1.0;
  const endBlurSec = plan.endBlurSec ?? 1.5;
  if (segments.length === 0) {
    throw new Error('No active periods found to render.');
  }

  const inputArgs = [];
  const filterParts = [];

  segments.forEach((seg, idx) => {
    const segDur = Math.max(0.05, Number((seg.end - seg.start).toFixed(3)));
    inputArgs.push('-ss', String(seg.start), '-t', String(segDur), '-i', plan.input);
    filterParts.push(
      `[${idx}:v]settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p[v${idx}]`,
      `[${idx}:a]asetpts=PTS-STARTPTS[a${idx}]`
    );
  });

  let joinedVideoLabel = '[v0]';
  let joinedAudioLabel = '[a0]';
  let totalDuration = segments[0].end - segments[0].start;

  if (segments.length > 1 && fadeSec > 0) {
    for (let i = 1; i < segments.length; i++) {
      const offset = Math.max(0, Number((totalDuration - fadeSec).toFixed(3)));
      const nextV = i === segments.length - 1 ? '[vcat]' : `[vx${i}]`;
      const nextA = i === segments.length - 1 ? '[acat]' : `[ax${i}]`;
      filterParts.push(
        `${joinedVideoLabel}[v${i}]xfade=transition=fade:duration=${fadeSec}:offset=${offset}${nextV}`,
        `${joinedAudioLabel}[a${i}]acrossfade=d=${fadeSec}:c1=tri:c2=tri${nextA}`
      );
      joinedVideoLabel = nextV;
      joinedAudioLabel = nextA;
      totalDuration = offset + (segments[i].end - segments[i].start);
    }
  } else if (segments.length > 1) {
    const concatInputs = segments.map((_, idx) => `[v${idx}][a${idx}]`).join('');
    filterParts.push(`${concatInputs}concat=n=${segments.length}:v=1:a=1[vcat][acat]`);
    joinedVideoLabel = '[vcat]';
    joinedAudioLabel = '[acat]';
    totalDuration = segments.reduce((sum, s) => sum + (s.end - s.start), 0);
  } else {
    filterParts.push(`[v0]copy[vcat]`, `[a0]acopy[acat]`);
    joinedVideoLabel = '[vcat]';
    joinedAudioLabel = '[acat]';
  }

  let currentVideoLabel = joinedVideoLabel;
  const fontOpt = resolveDrawtextFontOption();

  if (date || teams) {
    if (!hasDrawtextFilter(ffmpegBin)) {
      throw new Error(
        `FFmpeg at ${ffmpegBin} does not include the required "drawtext" filter. ` +
          `Install a build with drawtext support (${getInstallHint('ffmpeg')}).`
      );
    }
    const drawFilters = [];
    if (date) {
      drawFilters.push(
        `drawtext=${fontOpt}text='${escapeDrawtext(date)}':fontsize=34:fontcolor=white:shadowcolor=black@0.65:shadowx=2:shadowy=2:x=w*0.09:y=h*0.74:enable='between(t,0,8)'`
      );
    }
    if (teams) {
      drawFilters.push(
        `drawtext=${fontOpt}text='${escapeDrawtext(teams)}':fontsize=50:fontcolor=white:shadowcolor=black@0.65:shadowx=2:shadowy=2:x=w*0.09:y=h*0.80:enable='between(t,0,8)'`
      );
    }
    filterParts.push(`${currentVideoLabel}${drawFilters.join(',')}[vtitled]`);
    currentVideoLabel = '[vtitled]';
  }

  let finalAudioLabel = joinedAudioLabel;
  if (endBlurSec > 0 && totalDuration > endBlurSec) {
    const blurStart = Number((totalDuration - endBlurSec).toFixed(3));
    filterParts.push(
      `${currentVideoLabel}split=2[vpre_src][vtail_src]`,
      `[vpre_src]trim=end=${blurStart},setpts=PTS-STARTPTS[vpre]`,
      `[vtail_src]trim=start=${blurStart},setpts=PTS-STARTPTS,split=2[vtail_sharp][vtail_blursrc]`,
      `[vtail_blursrc]gblur=sigma=22,format=yuva420p,fade=t=in:st=0:d=${endBlurSec}:alpha=1[vtail_blur]`,
      `[vtail_sharp][vtail_blur]overlay=0:0:eof_action=pass,format=yuv420p[vtail_out]`,
      `[vpre][vtail_out]concat=n=2:v=1:a=0,format=yuv420p[vout]`,
      `${joinedAudioLabel}afade=t=out:st=${blurStart}:d=${endBlurSec}[aout]`
    );
    currentVideoLabel = '[vout]';
    finalAudioLabel = '[aout]';
  }

  const scaleDims = upscale ? UPSCALE_DIMENSIONS[upscale] : null;
  if (upscale && !scaleDims) {
    throw new Error(`Unsupported --upscale preset "${upscale}". Use 1080p, 1440p, or 4k.`);
  }
  if (scaleDims) {
    filterParts.push(`${currentVideoLabel}scale=${scaleDims}:flags=lanczos[vscaled]`);
    currentVideoLabel = '[vscaled]';
  }

  const useHwaccel = options.hwaccel !== false;
  const hwEncoder = useHwaccel ? detectHardwareVideoEncoder(ffmpegBin) : null;
  const activeEncoder = hwEncoder || 'libx264';

  console.log(
    `\nRendering edited video (${fadeSec > 0 ? `${fadeSec}s cross-dissolve` : 'hard cuts'}, ${endBlurSec}s end blur${scaleDims ? `, upscale ${upscale} (${scaleDims})` : ''}, encoder=${activeEncoder}) -> ${outPath}`
  );

  const buildRenderArgs = (encName) => [
    '-y',
    ...inputArgs,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    currentVideoLabel,
    '-map',
    finalAudioLabel,
    ...getVideoEncoderArgs(encName, upscale),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    outPath,
  ];

  try {
    await runCommand(ffmpegBin, buildRenderArgs(hwEncoder), { inheritStdio: true });
  } catch (err) {
    if (!hwEncoder) throw err;
    console.warn(`\nHardware encoder ${hwEncoder} failed (${err.message}); retrying with libx264...`);
    await runCommand(ffmpegBin, buildRenderArgs(null), { inheritStdio: true });
  }
}

function parseTimestampInput(str) {
  if (!str) return null;
  const trimmed = String(str).trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(':').map(Number);
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

async function reviewAndOverrideFallbackPlan(plan, planFile, chaptersFile, chapterLeadSec, useUi = true) {
  if (useUi) {
    const res = await openReviewUI({
      mode: 'process',
      videoPath: plan.input,
      headerTitle: `${plan.date || ''} ${plan.teams || ''}`.trim() || path.basename(plan.input),
      duration: plan.duration,
      transitionSec: plan.transitionSec ?? 1,
      detectionMode: plan.detectionMode || '',
      audioCues: plan.audioCues || null,
      segments: plan.segments,
      goals: plan.goals || [],
    });
    if (res.action !== 'confirm') {
      throw new Error('Cancelled by user during timestamp review.');
    }
    const candidateSegments = Array.isArray(res.segments)
      ? res.segments.map((s) => ({ start: Number(s.start), end: Number(s.end) }))
      : [];
    const segErr = validateProcessSegments(candidateSegments, plan.duration, plan.transitionSec);
    if (segErr) {
      throw new Error(`Invalid period timestamps: ${segErr}`);
    }
    plan.segments = candidateSegments;
    // The review server validates the complete list, including additions and removals.
    if (Array.isArray(res.goals)) plan.goals = res.goals;
    for (const g of plan.goals || []) {
      g.editedTime = mapRawTimeToEdited(g.rawTime, plan.segments, plan.transitionSec);
      g.editedTimestamp = formatTimestamp(g.editedTime);
    }
    fs.writeFileSync(planFile, JSON.stringify(plan, null, 2), 'utf8');
    writeChapters(plan, chaptersFile, chapterLeadSec);
    console.log(`Confirmed timestamps saved -> ${planFile}`);
    return;
  }

  const fileUri = `file:///${plan.input.replace(/\\/g, '/')}`;
  console.log('\n=== Review Fallback Timestamps (Raw Video Time) ===');
  console.log(`Video: ${plan.input}`);
  console.log(`Link:  ${fileUri}`);
  plan.segments.forEach((s, i) => {
    console.log(`  Period ${i + 1}: ${formatTimestamp(s.start)} -> ${formatTimestamp(s.end)}`);
  });
  if (plan.goals?.length) {
    console.log('Goals (raw video time):');
    plan.goals.forEach((g, i) => {
      const scorer = g.scorer ? ` - ${g.scorer}` : '';
      console.log(`  ${i + 1}. ${g.team} (${g.score})${scorer}: ${formatTimestamp(g.rawTime)}`);
    });
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log(
      '\nNote: Period times are used to crop out warmups and intermissions and are baked into the edited video (changing them later requires re-processing).'
    );
    const choice = (
      await rl.question('Proceed to edit video? [P]roceed / [O]verride timestamps / [C]ancel (P/o/c): ')
    )
      .trim()
      .toLowerCase();

    if (choice === 'c' || choice === 'cancel') {
      throw new Error('Cancelled by user during timestamp review.');
    }

    if (choice === 'o' || choice === 'override') {
      console.log(`\nYou can edit ${planFile} directly and type "reload", or enter overrides below:`);
      const segInput = (
        await rl.question('Period ranges (e.g. "04:05-24:06, 25:39-46:10, 49:40-1:13:05"), "reload", or Enter to keep: ')
      ).trim();

      let reloaded = false;
      if (segInput.toLowerCase() === 'reload') {
        const updated = JSON.parse(fs.readFileSync(planFile, 'utf8'));
        plan.segments = updated.segments || plan.segments;
        plan.goals = updated.goals || plan.goals;
        reloaded = true;
      } else if (segInput) {
        const parsedSegs = segInput
          .split(',')
          .map((part) => part.trim().split('-').map((t) => parseTimestampInput(t)))
          .filter((pair) => pair.length === 2 && pair[0] !== null && pair[1] !== null && pair[1] > pair[0]);
        if (parsedSegs.length > 0) {
          plan.segments = parsedSegs.map(([start, end]) => ({ start, end }));
        } else {
          console.warn('Could not parse period ranges; keeping existing periods.');
        }
      }

      if (!reloaded && plan.goals?.length) {
        const goalInput = (
          await rl.question('Goal raw overrides (e.g. "1=11:55, 8=44:46"), or Enter to keep: ')
        ).trim();
        if (goalInput) {
          for (const entry of goalInput.split(',')) {
            const [idxStr, timeStr] = entry.split('=').map((s) => s.trim());
            const gIdx = Number(idxStr) - 1;
            const rawSec = parseTimestampInput(timeStr);
            if (Number.isInteger(gIdx) && gIdx >= 0 && gIdx < plan.goals.length && rawSec !== null) {
              plan.goals[gIdx].rawTime = rawSec;
              plan.goals[gIdx].detectionMethod = 'manual-override';
            }
          }
        }
      }

      for (const g of plan.goals || []) {
        g.editedTime = mapRawTimeToEdited(g.rawTime, plan.segments, plan.transitionSec);
        g.editedTimestamp = formatTimestamp(g.editedTime);
      }
      fs.writeFileSync(planFile, JSON.stringify(plan, null, 2), 'utf8');
      writeChapters(plan, chaptersFile, chapterLeadSec);
      console.log(`\nUpdated timestamps saved -> ${planFile}`);
    }
  } finally {
    rl.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input && !args.planPath) {
    console.error(
      'Usage: npm run process -- <video.mp4> [--date "2026.11.09"] [--teams "Sk8balls vs Kodiaks"] [--left-team "Kodiaks"] [--right-team "Sk8balls"] [--analyze-only] [--plan plan.json] [--out edited.mp4]'
    );
    process.exit(1);
  }

  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');

  let plan;
  const basePath = args.input ? path.resolve(args.input) : path.resolve(args.planPath);
  const stem = basePath.replace(/(\.plan)?\.[^.]+$/, '');
  const metaFile = `${stem}.meta.json`;
  const planFile = args.planPath ? path.resolve(args.planPath) : `${stem}.plan.json`;
  const chaptersFile = `${stem}.chapters.txt`;
  const outPath = args.out ? path.resolve(args.out) : `${stem}.edited.mp4`;

  if (fs.existsSync(metaFile)) {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (!args.date && meta.date) args.date = meta.date;
    if (!args.teams && meta.teams) args.teams = meta.teams;
    if (!args.leftTeam && meta.leftTeam) args.leftTeam = meta.leftTeam;
    if (!args.rightTeam && meta.rightTeam) args.rightTeam = meta.rightTeam;
    if (Array.isArray(meta.scoringSummary)) args.scoringSummary = meta.scoringSummary;
    console.log(`Loaded game metadata from ${metaFile}`);
  }

  const tempDir = path.join(path.dirname(basePath), `.tmp-process-${Date.now()}`);

  try {
    if (args.planPath && fs.existsSync(planFile)) {
      plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
      if (args.date) plan.date = args.date;
      if (args.teams) plan.teams = args.teams;
      if (plan.transitionSec === undefined) plan.transitionSec = args.transitionSec;
      if (plan.endBlurSec === undefined) plan.endBlurSec = args.endBlurSec;
      for (const g of plan.goals || []) {
        g.editedTime = mapRawTimeToEdited(g.rawTime, plan.segments, plan.transitionSec);
        g.editedTimestamp = formatTimestamp(g.editedTime);
      }
      console.log(`Loaded existing plan from ${planFile}`);
    } else {
      plan = await analyzeVideo(ffmpegBin, ffprobeBin, args.input, args, tempDir);
      if (plan?.skipEdit) {
        process.exitCode = SKIP_EDIT_EXIT_CODE;
        return;
      }
      plan.chapterLeadSec = args.chapterLeadSec;
      for (const goal of plan.goals || []) goal.reviewed ??= false;
      fs.writeFileSync(planFile, JSON.stringify(plan, null, 2), 'utf8');
      console.log(`\nSaved analysis plan -> ${planFile}`);
    }

    const chapters = writeChapters(plan, chaptersFile, args.chapterLeadSec);
    console.log(`Saved YouTube chapters -> ${chaptersFile}\n`);

    if (args.analyzeOnly) {
      console.log('--- YouTube Timestamps ---');
      console.log(chapters.trimEnd());
      console.log('--------------------------');
      return;
    }

    if ((plan.usedFallback || args.review) && !args.yes && process.stdin.isTTY) {
      await reviewAndOverrideFallbackPlan(plan, planFile, chaptersFile, args.chapterLeadSec, args.useUi);
    } else {
      console.log('--- YouTube Timestamps ---');
      console.log(chapters.trimEnd());
      console.log('--------------------------');
    }

    await renderEditedVideo(ffmpegBin, plan, outPath, args.upscale, { hwaccel: args.hwaccel });
    console.log(`\nDone! Edited video saved to: ${outPath}`);
  } finally {
    if (!args.keepTemp && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCliEntry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
