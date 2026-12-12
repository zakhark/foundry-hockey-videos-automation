import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { resolveDrawtextFontOption, runCommand, runWithConcurrency } from './ffmpeg.mjs';
import { readConfiguredAiProviders } from './ai-providers.mjs';
import { getDataDir } from './paths.mjs';

const FONT_OPT = resolveDrawtextFontOption();

const DEFAULT_GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-4-hydrogen', 'gemini-2.5-pro', 'gemini-flash-latest'];
const DEFAULT_GEMINI_RETRY_MODELS = ['gemini-2.5-pro', 'gemini-4-hydrogen'];
const DEFAULT_OPENROUTER_MODELS = ['google/gemini-2.5-flash', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];

let cachedAiProviders = null;
const tokenTotals = { calls: 0, prompt: 0, output: 0, total: 0 };

function recordTokenUsage(label, model, promptTokens, outputTokens, totalTokens) {
  const p = Number(promptTokens) || 0;
  const o = Number(outputTokens) || 0;
  const t = Number(totalTokens) || p + o;
  tokenTotals.calls++;
  tokenTotals.prompt += p;
  tokenTotals.output += o;
  tokenTotals.total += t;
  if (t > 0) {
    console.log(`  [tokens] ${model} (${label}): in=${p}, out=${o}, total=${t}`);
  }
}

export function loadDotEnv() {
  cachedAiProviders = readConfiguredAiProviders({
    rootDir: getDataDir(),
    includeRetryModels: true,
    envProviderNames: ['google_ai_studio', 'openrouter'],
  });
  return cachedAiProviders;
}

function getAiProviders() {
  return cachedAiProviders ?? loadDotEnv();
}

function parseMmSs(str) {
  if (!str) return null;
  const parts = String(str).trim().split(':').map(Number);
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function parseGoalClockSec(clockStr) {
  if (!clockStr) return null;
  const s = String(clockStr).trim();
  if (s.includes(':')) {
    const [m, sec] = s.split(':').map(Number);
    return Number.isNaN(m) || Number.isNaN(sec) ? null : m * 60 + sec;
  }
  const sec = Number(s);
  return Number.isNaN(sec) ? null : sec;
}

function estimateGoalRawTime(item, seg, periodLenSec) {
  const cs = parseGoalClockSec(item.clockTime);
  const frac = cs !== null ? Math.min(1, Math.max(0, (periodLenSec - cs) / periodLenSec)) : 0.5;
  return seg.start + frac * (seg.end - seg.start);
}

export function hasVisionKey() {
  return getAiProviders().length > 0;
}

async function callVisionModel(prompt, imagePaths, label = 'vision', opts = {}) {
  const providers = getAiProviders();
  if (providers.length === 0) return null;

  const { useRetryModels = false, modelsOverride = null } = typeof opts === 'object' && opts ? opts : {};
  let lastErr = 'No AI providers configured.';

  for (const p of providers) {
    if (p.provider === 'google_ai_studio') {
      const models = process.env.GEMINI_MODEL
        ? [process.env.GEMINI_MODEL]
        : modelsOverride ||
          (useRetryModels ? p.retryModels || DEFAULT_GEMINI_RETRY_MODELS : p.models || DEFAULT_GEMINI_MODELS);

      const parts = [
        { text: prompt },
        ...imagePaths.map((img) => ({
          inline_data: { mime_type: 'image/jpeg', data: fs.readFileSync(img).toString('base64') },
        })),
      ];

      for (const model of models) {
        console.log(`Calling Gemini (${model}) for ${label} (${imagePaths.length} image(s))...`);
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${p.apiKey}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: AbortSignal.timeout(120_000),
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: { temperature: 0 },
              }),
            }
          );

          if (res.ok) {
            const json = await res.json();
            const u = json.usageMetadata;
            recordTokenUsage(label, model, u?.promptTokenCount, u?.candidatesTokenCount, u?.totalTokenCount);
            return json.candidates?.[0]?.content?.parts?.[0]?.text || '';
          }
          lastErr = `Gemini API error ${res.status}: ${await res.text()}`;
          if (res.status !== 404 && res.status !== 429 && res.status !== 503) break;
        } catch (err) {
          lastErr = err.message || String(err);
        }
      }
    } else if (p.provider === 'openrouter') {
      const models = process.env.OPENROUTER_MODEL ? [process.env.OPENROUTER_MODEL] : p.models || DEFAULT_OPENROUTER_MODELS;
      const content = [
        { type: 'text', text: prompt },
        ...imagePaths.map((img) => ({
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(img).toString('base64')}` },
        })),
      ];

      for (const model of models) {
        console.log(`Calling OpenRouter (${model}) for ${label} (${imagePaths.length} image(s))...`);
        try {
          const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${p.apiKey}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(120_000),
            body: JSON.stringify({
              model,
              messages: [{ role: 'user', content }],
              temperature: 0,
            }),
          });

          if (res.ok) {
            const json = await res.json();
            const u = json.usage;
            recordTokenUsage(label, model, u?.prompt_tokens, u?.completion_tokens, u?.total_tokens);
            return json.choices?.[0]?.message?.content || '';
          }
          lastErr = `OpenRouter API error ${res.status}: ${await res.text()}`;
          if (res.status !== 404 && res.status !== 429 && res.status !== 503) break;
        } catch (err) {
          lastErr = err.message || String(err);
        }
      }
    } else {
      lastErr = `Unsupported AI provider "${p.provider}" in .auth/ai.json`;
    }
  }

  throw new Error(lastErr);
}

async function generateContactSheets(ffmpegBin, inputPath, tempDir, intervalSec = 15) {
  const sheetsDir = path.join(tempDir, 'sheets');
  fs.mkdirSync(sheetsDir, { recursive: true });

  const vf = [
    `fps=1/${intervalSec}`,
    'scale=320:180',
    `drawtext=${FONT_OPT}text='%{pts\\:gmtime\\:0\\:%H\\\\\\:%M\\\\\\:%S}':fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.75:x=4:y=4`,
    'tile=5x5',
  ].join(',');

  await runCommand(ffmpegBin, [
    '-y',
    '-i',
    inputPath,
    '-vf',
    vf,
    '-q:v',
    '4',
    path.join(sheetsDir, 'sheet_%03d.jpg'),
  ]);

  return fs
    .readdirSync(sheetsDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort()
    .map((f) => path.join(sheetsDir, f));
}

function parseVisionJson(text, duration) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  const parsed = JSON.parse(match[0]);
  const periods = (parsed.periods || [])
    .map((p) => ({
      start: parseMmSs(p.start),
      end: parseMmSs(p.end),
    }))
    .filter((p) => p.start !== null && p.end !== null && p.end > p.start + 60)
    .map((p) => ({
      start: Math.max(0, p.start - 5),
      end: Math.min(duration, p.end + 5),
    }));

  if (periods.length === 0) return null;

  const handshakeEnd = parseMmSs(parsed.handshakeEnd);
  if (handshakeEnd !== null) {
    const last = periods[periods.length - 1];
    if (handshakeEnd > last.start + 60 && handshakeEnd < last.end) {
      last.end = Math.min(duration, handshakeEnd + 3);
    }
  }
  return { periods, hasHandshakeEnd: handshakeEnd !== null };
}

/**
 * Second-pass 2-second zoom-in around each detected period start to pinpoint opening faceoff.
 */
async function refinePeriodStartsWithVision(ffmpegBin, inputPath, segments, tempDir) {
  const zoomDir = path.join(tempDir, 'zoom-starts');
  fs.mkdirSync(zoomDir, { recursive: true });

  const sheetPaths = [];
  const winBounds = [];
  for (let i = 0; i < segments.length; i++) {
    const lookback = i === 0 ? 150 : 25;
    const dur = i === 0 ? 180 : 60;
    const fps = i === 0 ? 'fps=1/3' : 'fps=1/2';
    const tile = i === 0 ? 'tile=6x10' : 'tile=6x5';
    const winStart = Math.max(0, Math.floor(segments[i].start - lookback));
    winBounds.push({ winStart, winEnd: winStart + dur });
    const outSheet = path.join(zoomDir, `p${i + 1}.jpg`);
    const vf = [
      fps,
      'scale=320:180',
      `drawtext=${FONT_OPT}text='%{pts\\:gmtime\\:${winStart}\\:%H\\\\\\:%M\\\\\\:%S}':fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.75:x=4:y=4`,
      tile,
    ].join(',');
    await runCommand(ffmpegBin, [
      '-y',
      '-ss',
      String(winStart),
      '-t',
      String(dur),
      '-i',
      inputPath,
      '-vf',
      vf,
      '-frames:v',
      '1',
      '-q:v',
      '4',
      outSheet,
    ]);
    if (fs.existsSync(outSheet)) sheetPaths.push(outSheet);
  }

  if (sheetPaths.length !== segments.length) return segments;

  const prompt =
    `Each image is a 2-second-per-tile zoom-in around the start of Period 1..${segments.length}. ` +
    `For each period, find the EARLIEST HH:MM:SS timestamp when warmups/intermission end and the two teams + referees are lined up at the center-ice red dot for the opening faceoff (right before puck drop; do not pick a later faceoff after play has already started).\n` +
    `Return ONLY valid JSON: {"starts":["HH:MM:SS",...]}`;

  try {
    const raw = await callVisionModel(prompt, sheetPaths, 'period-start zoom');
    const match = raw?.match(/\{[\s\S]*\}/);
    if (!match) return segments;
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed.starts)) return segments;

    return segments.map((seg, i) => {
      const refined = parseMmSs(parsed.starts[i]);
      const { winStart, winEnd } = winBounds[i];
      if (refined !== null && refined < seg.end - 60 && refined >= winStart && refined <= winEnd) {
        return { start: Math.max(0, refined - 3), end: seg.end };
      }
      return seg;
    });
  } catch (err) {
    console.warn(`Period-start zoom failed (${err.message}); keeping coarse starts.`);
    return segments;
  }
}

function escapeGridDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:');
}

export async function buildStackedGridSheet(ffmpegBin, inputPath, tiles, cols, outPath, options = {}) {
  if (!Array.isArray(tiles) || tiles.length === 0) return null;
  const width = options.width ?? 320;
  const height = options.height ?? 180;
  const fontSize = options.fontSize ?? 16;
  const safeCols = Math.max(1, Number(cols) || 1);

  const inputArgs = [];
  const filterParts = [];
  const stackInputs = [];
  const layoutParts = [];

  tiles.forEach((tile, i) => {
    inputArgs.push('-ss', String(Math.max(0, tile.t)), '-t', '0.5', '-i', inputPath);
    const escapedLabel = escapeGridDrawtext(tile.label);
    const vf = `trim=end_frame=1,setpts=PTS-STARTPTS,scale=${width}:${height},drawtext=${FONT_OPT}text='${escapedLabel}':fontsize=${fontSize}:fontcolor=yellow:box=1:boxcolor=black@0.75:x=4:y=4`;
    filterParts.push(`[${i}:v]${vf}[t${i}]`);
    stackInputs.push(`[t${i}]`);
    const col = i % safeCols;
    const row = Math.floor(i / safeCols);
    const xExpr = col === 0 ? '0' : Array.from({ length: col }, () => 'w0').join('+');
    const yExpr = row === 0 ? '0' : Array.from({ length: row }, () => 'h0').join('+');
    layoutParts.push(`${xExpr}_${yExpr}`);
  });

  if (tiles.length === 1) {
    await runCommand(ffmpegBin, [
      '-y',
      ...inputArgs,
      '-filter_complex',
      `${filterParts[0]}`,
      '-map',
      '[t0]',
      '-frames:v',
      '1',
      '-q:v',
      '4',
      outPath,
    ]);
  } else {
    filterParts.push(`${stackInputs.join('')}xstack=inputs=${tiles.length}:layout=${layoutParts.join('|')}[grid]`);
    await runCommand(ffmpegBin, [
      '-y',
      ...inputArgs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[grid]',
      '-frames:v',
      '1',
      '-q:v',
      '4',
      outPath,
    ]);
  }

  return fs.existsSync(outPath) ? outPath : null;
}

export async function decodeGameAudioBands(ffmpegBin, inputPath) {
  const sampleRate = 16000;
  const bytesPerFrame = 6; // 3 interleaved s16le channels: broadband + horn (200-900Hz) + whistle (2.2-4.8kHz)
  const framesPerSec = sampleRate;
  const filterComplex =
    '[0:a]aresample=16000:ochl=mono:rematrix_maxval=1.0,asplit=3[ab][ah][aw];' +
    '[ab]aresample=8000,aresample=16000,aformat=sample_fmts=s16:channel_layouts=mono[ab8];' +
    '[ah]highpass=f=200,lowpass=f=900,aformat=sample_fmts=s16:channel_layouts=mono[ahf];' +
    '[aw]highpass=f=2200,lowpass=f=4800,aformat=sample_fmts=s16:channel_layouts=mono[awf];' +
    '[ab8][ahf][awf]amerge=inputs=3[aout]';

  return new Promise((resolve) => {
    const proc = spawn(
      ffmpegBin,
      ['-v', 'error', '-i', inputPath, '-vn', '-filter_complex', filterComplex, '-map', '[aout]', '-f', 's16le', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    proc.stderr?.resume();

    const broadband = [];
    const horn = [];
    const whistle = [];
    let frameCount = 0;
    let sumSq0 = 0;
    let sumSq1 = 0;
    let sumSq2 = 0;
    let leftover = Buffer.alloc(0);

    proc.stdout.on('data', (chunk) => {
      const buf = leftover.length > 0 ? Buffer.concat([leftover, chunk]) : chunk;
      const alignedLen = Math.floor(buf.length / bytesPerFrame) * bytesPerFrame;
      for (let off = 0; off < alignedLen; off += bytesPerFrame) {
        const s0 = buf.readInt16LE(off) / 32768;
        const s1 = buf.readInt16LE(off + 2) / 32768;
        const s2 = buf.readInt16LE(off + 4) / 32768;
        sumSq0 += s0 * s0;
        sumSq1 += s1 * s1;
        sumSq2 += s2 * s2;
        frameCount++;
        if (frameCount === framesPerSec) {
          broadband.push(Math.sqrt(sumSq0 / framesPerSec));
          horn.push(Math.sqrt(sumSq1 / framesPerSec));
          whistle.push(Math.sqrt(sumSq2 / framesPerSec));
          frameCount = 0;
          sumSq0 = 0;
          sumSq1 = 0;
          sumSq2 = 0;
        }
      }
      leftover = alignedLen < buf.length ? Buffer.from(buf.subarray(alignedLen)) : Buffer.alloc(0);
    });

    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      if (broadband.length === 0 || (code !== 0 && broadband.length < 10)) {
        resolve(null);
        return;
      }
      resolve({
        broadband: Float32Array.from(broadband),
        horn: Float32Array.from(horn),
        whistle: Float32Array.from(whistle),
      });
    });
  });
}

export function sliceAudioRms(bandArray, winStart, dur) {
  if (!bandArray || bandArray.length === 0) return [];
  const startIdx = Math.max(0, Math.floor(winStart));
  const endIdx = Math.min(bandArray.length, Math.floor(winStart + dur));
  if (endIdx <= startIdx) return [];
  return Array.from(bandArray.subarray(startIdx, endIdx));
}

function extractAudioRms(ffmpegBin, inputPath, winStart, dur, audioFilter = null) {
  const sampleRate = audioFilter ? 16000 : 8000;
  const args = ['-ss', String(winStart), '-t', String(dur), '-i', inputPath, '-vn'];
  if (audioFilter) args.push('-af', audioFilter);
  args.push('-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-');

  const res = spawnSync(ffmpegBin, args, { maxBuffer: 15 * 1024 * 1024, windowsHide: true });
  if (res.status !== 0 || !res.stdout || res.stdout.length < sampleRate * 2) return [];

  const buf = res.stdout;
  const step = sampleRate;
  const rms = [];
  for (let i = 0; i < Math.floor(buf.length / (step * 2)); i++) {
    let sumSq = 0;
    for (let j = 0; j < step; j++) {
      const s = buf.readInt16LE((i * step + j) * 2) / 32768;
      sumSq += s * s;
    }
    rms.push(Math.sqrt(sumSq / step));
  }
  return rms;
}

function medianNumber(values) {
  if (!values || values.length === 0) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Detects sustained arena horn/buzzer blasts followed by a sustained quiet intermission/stoppage window.
 * Returns chronologically sorted `[{ t, score }]`.
 */
export function detectHornsFromAudio(audioBands, duration = 0, options = {}) {
  const broad = audioBands?.broadband;
  const horn = audioBands?.horn || broad;
  if (!broad || !horn) return [];

  const n = Math.min(horn.length, broad.length, duration > 0 ? Math.floor(duration) : horn.length);
  if (n < 45) return [];

  const topK = options.topK ?? 12;
  const minSepSec = options.minSepSec ?? 45;
  const medianBroad = medianNumber(broad.subarray(0, n));
  const medianHorn = medianNumber(horn.subarray(0, n));
  const minBroadRms = options.minBroadRms ?? Math.max(0.012, medianBroad * 2.1);
  const minHornRms = options.minHornRms ?? Math.max(0.0055, medianHorn * 1.85);

  const raw = [];
  for (let i = 20; i < n - 12; i++) {
    const afterStart = Math.min(n - 1, i + 5);
    const afterEnd = Math.min(n - 1, i + 45);
    if (afterEnd - afterStart < 6) continue;

    const broad2s = (broad[i] + broad[i + 1]) / 2;
    const horn2s = (horn[i] + horn[i + 1]) / 2;
    if (broad2s < minBroadRms || horn2s < minHornRms) continue;

    let beforeSum = 0;
    for (let k = i - 18; k <= i - 3; k++) beforeSum += broad[k];
    const beforeMean = beforeSum / 16;

    // Median over [i+5..i+45] ignores single 1-2s whistles/bangs right after the buzzer
    const afterMedBroad = medianNumber(broad.subarray(afterStart, afterEnd + 1));
    const afterMedHorn = medianNumber(horn.subarray(afterStart, afterEnd + 1));

    if (broad2s < afterMedBroad * 2.1 || horn2s < afterMedHorn * 1.85 || beforeMean < afterMedBroad * 1.2) {
      continue;
    }

    const quietness = broad2s / Math.max(0.0018, afterMedBroad);
    const playDrop = beforeMean / Math.max(0.0018, afterMedBroad);
    const score = broad2s * quietness * Math.min(3.5, playDrop);
    raw.push({ t: i + 2, score: Number(score.toFixed(3)) });
  }

  raw.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const cand of raw) {
    if (picked.every((p) => Math.abs(p.t - cand.t) >= minSepSec)) {
      picked.push(cand);
      if (picked.length >= topK) break;
    }
  }
  return picked.sort((a, b) => a.t - b.t);
}

/**
 * Detects referee whistles (2.2-4.8 kHz spikes) and stoppage/goal audio spikes vs local baseline.
 * Returns chronologically sorted `[{ t, score }]`.
 */
export function detectWhistlesFromAudio(audioBands, duration = 0, horns = [], options = {}) {
  const broad = audioBands?.broadband;
  const whistle = audioBands?.whistle;
  if (!broad || !whistle) return [];

  const n = Math.min(whistle.length, broad.length, duration > 0 ? Math.floor(duration) : whistle.length);
  if (n < 20) return [];

  const topK = options.topK ?? Math.max(48, Math.round(n / 75));
  const minSepSec = options.minSepSec ?? 12;
  const globalMedW = medianNumber(whistle.subarray(0, n));
  const globalMedB = medianNumber(broad.subarray(0, n));
  const minWhistleRms = options.minWhistleRms ?? Math.max(0.003, globalMedW * 1.6);
  const minBroadRms = Math.max(0.0085, globalMedB * 1.65);
  const hornTimes = (Array.isArray(horns) ? horns : []).map((h) => Number(h?.t)).filter(Number.isFinite);

  const raw = [];
  for (let i = 5; i < n - 15; i++) {
    if (hornTimes.some((ht) => Math.abs(ht - i) <= 5)) continue;

    const w = whistle[i];
    const b = broad[i];
    const lo = Math.max(0, i - 10);
    const hi = Math.min(n - 1, i + 10);
    const localMedW = medianNumber(whistle.subarray(lo, hi + 1));
    const localMedB = medianNumber(broad.subarray(lo, hi + 1));

    const hfRatio = w / Math.max(0.002, b);
    const isWhistleSpike = w >= minWhistleRms && w >= localMedW * 1.55 && hfRatio >= 0.14;
    const isStoppageSpike = b >= minBroadRms && b >= localMedB * 1.65 && w >= globalMedW * 1.35;
    if (!isWhistleSpike && !isStoppageSpike) continue;

    let afterSum = 0;
    for (let k = i + 4; k <= i + 13; k++) afterSum += broad[k];
    const afterMean = afterSum / 10;
    const dip = (b + w) / Math.max(0.002, afterMean);
    if (dip < 1.15) continue;

    const score =
      (b + 1.2 * w) *
      Math.max(w / Math.max(0.0008, localMedW), b / Math.max(0.002, localMedB)) *
      Math.min(2.5, dip);
    raw.push({ t: i, score: Number(score.toFixed(4)) });
  }

  raw.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const cand of raw) {
    if (picked.every((p) => Math.abs(p.t - cand.t) >= minSepSec)) {
      picked.push(cand);
      if (picked.length >= topK) break;
    }
  }
  return picked.sort((a, b) => a.t - b.t);
}

function findOpeningFaceoffAfterIntermission(broadband, whistles, prevEnd, curEnd) {
  const defaultStart = prevEnd + 90;
  if (!broadband || broadband.length === 0) return Math.min(curEnd - 60, defaultStart);

  const scanStart = Math.min(broadband.length - 1, Math.max(0, Math.floor(prevEnd + 20)));
  const scanEnd = Math.min(broadband.length - 12, Math.floor(Math.min(curEnd - 480, prevEnd + 360)));
  if (scanEnd <= scanStart + 20) return Math.min(curEnd - 60, Math.max(prevEnd + 10, defaultStart));

  // Locate the quiet intermission floor and pick when sustained play resumes
  let minMean = Infinity;
  for (let i = scanStart; i <= scanEnd - 15; i += 5) {
    let s = 0;
    for (let k = 0; k < 15; k++) s += broadband[i + k];
    minMean = Math.min(minMean, s / 15);
  }
  const threshold = Math.max(0.006, minMean * 1.45);
  let resumeT = null;
  for (let i = scanStart + 15; i <= scanEnd - 10; i++) {
    let s = 0;
    for (let k = 0; k < 10; k++) s += broadband[i + k];
    if (s / 10 >= threshold) {
      resumeT = i;
      break;
    }
  }

  let chosen = resumeT ?? Math.min(scanEnd, defaultStart);
  const nearWhistle = (whistles || []).find((w) => w.t >= chosen - 15 && w.t <= chosen + 15);
  if (nearWhistle) chosen = Math.max(prevEnd + 10, nearWhistle.t - 3);
  return Math.round(Math.min(curEnd - 120, Math.max(prevEnd + 10, chosen)));
}

function findPeriod1Start(broadband, whistles, p1End) {
  const defaultStart = Math.max(0, Math.round(p1End - 1260));
  if (!broadband || broadband.length === 0) return defaultStart;

  const minS = Math.max(0, Math.floor(p1End - 1560));
  const maxS = Math.max(minS, Math.floor(p1End - 900));
  if (maxS <= minS + 30) return defaultStart;

  const openingWhistle = (whistles || []).find((w) => w.t >= Math.max(0, p1End - 1440) && w.t <= Math.max(0, p1End - 1020));
  if (openingWhistle) return Math.max(0, Math.round(openingWhistle.t - 5));

  return defaultStart;
}

/**
 * Builds draft period cut segments purely from detected arena horns, broadband energy, and whistles.
 */
export function buildLocalAudioSegments(audioBands, duration, horns = [], whistles = [], options = {}) {
  const safeDur = Math.max(60, Number(duration) || audioBands?.broadband?.length || 0);
  const expectedPeriods = Math.max(1, Math.min(5, Number(options.expectedPeriods) || 3));
  const postGameSec = Math.max(0, Number(options.postGameSec ?? 60));
  const sortedHorns = (Array.isArray(horns) ? horns : [])
    .map((h) => ({ t: Number(h.t), score: Number(h.score) || 0 }))
    .filter((h) => Number.isFinite(h.t) && h.t > 60 && h.t < safeDur)
    .sort((a, b) => a.t - b.t);

  if (sortedHorns.length === 0) {
    return {
      segments: [{ start: 0, end: Number(safeDur.toFixed(2)) }],
      horns: [],
    };
  }

  const broad = audioBands?.broadband || null;
  const minP1EndSec = options.minP1EndSec ?? (safeDur >= 3000 ? 720 : Math.floor(safeDur * 0.18));
  const minGapSec = options.minGapSec ?? (safeDur >= 3000 ? 1020 : Math.floor(safeDur * 0.22));
  const maxGapSec = options.maxGapSec ?? (safeDur >= 3000 ? 2220 : Math.floor(safeDur * 0.65));
  const hasMatureHorn = sortedHorns.some((h) => h.t >= minP1EndSec);

  // Pick best chronological chain of up to `expectedPeriods` horns spaced cleanly apart
  let bestChain = [];
  let bestChainScore = -Infinity;
  const n = sortedHorns.length;

  function dfs(idx, chain, scoreSum) {
    if (chain.length > 0) {
      // Strongly prefer hitting expectedPeriods length cleanly; slight bonus when final horn lands near EOF
      const lenBonus = chain.length * 10000;
      const tailBonus = safeDur - chain[chain.length - 1].t <= 150 ? 0.25 : 0;
      const total = lenBonus + scoreSum + tailBonus;
      if (total > bestChainScore) {
        bestChainScore = total;
        bestChain = chain.slice();
      }
    }
    if (chain.length >= expectedPeriods) return;
    const prevT = chain.length > 0 ? chain[chain.length - 1].t : null;
    const prevGap = chain.length >= 2 ? chain[chain.length - 1].t - chain[chain.length - 2].t : null;
    for (let next = idx; next < n; next++) {
      const h = sortedHorns[next];
      if (prevT !== null) {
        const gap = h.t - prevT;
        if (gap < minGapSec) continue;
        if (gap > maxGapSec) break;
        const spacingPenalty = Math.abs(gap - 1320) * 0.00015 + (prevGap !== null ? Math.abs(gap - prevGap) * 0.00015 : 0);
        chain.push(h);
        dfs(next + 1, chain, scoreSum + h.score - spacingPenalty);
        chain.pop();
      } else {
        if (hasMatureHorn && h.t < minP1EndSec) continue;
        chain.push(h);
        dfs(next + 1, chain, scoreSum + h.score);
        chain.pop();
      }
    }
  }
  dfs(0, [], 0);

  // If fewer than expectedPeriods spaced horns found (e.g. final horn missed or P1 missed), project symmetrically ~22m
  const periodEnds = bestChain.map((h) => ({ hornT: h.t, isRealHorn: true }));
  while (periodEnds.length < expectedPeriods) {
    const first = periodEnds[0];
    const last = periodEnds[periodEnds.length - 1];
    if (last.hornT + 1320 <= safeDur - 60) {
      periodEnds.push({ hornT: Math.round(last.hornT + 1320), isRealHorn: false });
    } else if (first.hornT - 1320 >= 600) {
      periodEnds.unshift({ hornT: Math.round(first.hornT - 1320), isRealHorn: false });
    } else {
      break;
    }
  }

  const periodIndexByHornT = new Map();
  periodEnds.forEach((p, idx) => {
    if (p.isRealHorn) periodIndexByHornT.set(p.hornT, idx + 1);
  });

  const rawSegments = [];
  for (let i = 0; i < periodEnds.length; i++) {
    const isFinal = i === periodEnds.length - 1;
    const rawEnd = isFinal ? Math.min(safeDur, periodEnds[i].hornT + postGameSec) : Math.min(safeDur, periodEnds[i].hornT + 3);
    const start =
      i === 0
        ? findPeriod1Start(broad, whistles, periodEnds[0].hornT)
        : findOpeningFaceoffAfterIntermission(broad, whistles, rawSegments[i - 1].end, rawEnd);
    const safeStart = i > 0 ? Math.max(rawSegments[i - 1].end + 5, start) : start;
    if (rawEnd > safeStart + 30) {
      rawSegments.push({
        start: Number(Math.max(0, safeStart).toFixed(2)),
        end: Number(Math.min(safeDur, rawEnd).toFixed(2)),
      });
    }
  }

  const taggedHorns = sortedHorns.map((h) => ({
    t: h.t,
    score: h.score,
    ...(periodIndexByHornT.has(h.t) ? { suggestedPeriod: periodIndexByHornT.get(h.t) } : {}),
  }));

  return {
    segments: rawSegments.length > 0 ? rawSegments : [{ start: 0, end: Number(safeDur.toFixed(2)) }],
    horns: taggedHorns,
  };
}

/**
 * Searches [approxEnd - 105s, approxEnd + 90s] for a 2-second sustained arena horn
 * with active play before it and quiet intermission/stoppage after it.
 */
function refinePeriodEndWithHorn(ffmpegBin, inputPath, approxEnd, duration, isFinalPeriod, audioBands = undefined) {
  const winStart = Math.max(0, approxEnd - 105);
  const winEnd = Math.min(duration, approxEnd + (isFinalPeriod ? 150 : 120));
  const dur = Math.max(10, winEnd - winStart);
  const rms = audioBands?.broadband
    ? sliceAudioRms(audioBands.broadband, winStart, dur)
    : extractAudioRms(ffmpegBin, inputPath, winStart, dur);
  const afterWindow = isFinalPeriod ? 18 : 42;
  if (rms.length < 20 + afterWindow) return approxEnd;

  let bestT = null;
  let bestScore = -1;

  for (let i = 15; i < rms.length - afterWindow - 1; i++) {
    const horn2s = (rms[i] + rms[i + 1]) / 2;
    let beforeSum = 0;
    for (let k = i - 15; k <= i - 2; k++) beforeSum += rms[k];
    const beforeMean = beforeSum / 14;

    let afterSum = 0;
    const afterCount = afterWindow - 3;
    for (let k = i + 4; k <= i + afterWindow; k++) afterSum += rms[k];
    const afterMean = afterSum / afterCount;

    if (horn2s < 0.015 || horn2s < afterMean * 1.45 || beforeMean < afterMean * 1.15) continue;
    const score = ((horn2s * horn2s) / Math.max(0.002, afterMean)) * (beforeMean / Math.max(0.002, afterMean));
    if (score > bestScore) {
      bestScore = score;
      bestT = winStart + i + 2;
    }
  }

  if (bestT === null) return approxEnd;
  return isFinalPeriod ? Math.min(duration, bestT + 60) : Math.min(duration, bestT + 3);
}

/**
 * Returns up to `topK` separated (>= 15s apart) whistle/cheer + quiet-stoppage candidates near estimatedRawTime.
 */
function findGoalCandidatesAudio(ffmpegBin, inputPath, estimatedRawTime, minStart, segEnd, topK = 3, searchHalfWin = 120, audioBands = undefined) {
  const winStart = Math.max(minStart, estimatedRawTime - searchHalfWin);
  const winEnd = Math.min(segEnd, estimatedRawTime + searchHalfWin);
  if (winEnd <= winStart + 15) {
    return [{ rawTime: Math.round(Math.max(minStart, estimatedRawTime)), method: 'clock-estimate' }];
  }

  const rms = audioBands?.broadband
    ? sliceAudioRms(audioBands.broadband, winStart, winEnd - winStart)
    : extractAudioRms(ffmpegBin, inputPath, winStart, winEnd - winStart);
  const whistleRms = audioBands?.whistle
    ? sliceAudioRms(audioBands.whistle, winStart, winEnd - winStart)
    : extractAudioRms(ffmpegBin, inputPath, winStart, winEnd - winStart, 'highpass=f=2200,lowpass=f=4800');
  if (rms.length < 15) {
    return [{ rawTime: Math.round(estimatedRawTime), method: 'clock-estimate' }];
  }

  const scored = [];
  for (let i = 2; i < rms.length - 13; i++) {
    const spike = rms[i];
    const whistleSpike = whistleRms[i] ?? spike;
    let afterSum = 0;
    for (let k = i + 3; k <= i + 12; k++) afterSum += rms[k];
    const afterMean = afterSum / 10;
    const contrast = spike / Math.max(0.002, afterMean);
    const distPenalty = 1 / (1 + Math.abs(winStart + i - estimatedRawTime) / 70);
    scored.push({ rawTime: Math.round(winStart + i), score: (spike + 0.75 * whistleSpike) * contrast * distPenalty });
  }

  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const cand of scored) {
    if (picked.every((p) => Math.abs(p.rawTime - cand.rawTime) >= 15)) {
      picked.push({ rawTime: cand.rawTime, method: 'audio-contrast' });
      if (picked.length >= topK) break;
    }
  }
  return picked.length > 0 ? picked : [{ rawTime: Math.round(estimatedRawTime), method: 'clock-estimate' }];
}

function defaultFormatSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Maps boxscore scoringSummary entries onto period segments using local audio candidates
 * (zero AI calls), preserving running score and chronological candidate timestamps.
 */
export function buildLocalAudioGoals(audioBands, segments, summary, options = {}) {
  const list = Array.isArray(summary) ? summary : [];
  const segs = Array.isArray(segments) ? segments : [];
  if (list.length === 0 || segs.length === 0) return [];

  const transitionSec = Number.isFinite(Number(options.transitionSec)) ? Number(options.transitionSec) : 0.5;
  const leftTeam = options.leftTeam || 'Home';
  const rightTeam = options.rightTeam || 'Away';
  const mapTimeFn = typeof options.mapTimeFn === 'function' ? options.mapTimeFn : (t) => t;
  const formatFn = typeof options.formatFn === 'function' ? options.formatFn : defaultFormatSec;
  const searchHalfWin = Number.isFinite(Number(options.searchHalfWin)) ? Number(options.searchHalfWin) : 180;
  const topK = Number.isFinite(Number(options.topK)) ? Math.max(1, Number(options.topK)) : 3;

  const maxClock = list.reduce((m, g) => Math.max(m, parseGoalClockSec(g.clockTime) || 0), 0);
  const periodLenSec = maxClock > 900 ? 1200 : 900;

  let leftScore = 0;
  let rightScore = 0;
  const lastRawByPeriod = {};
  const goals = [];

  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx];
    if (item.scoringSide === 'left') leftScore++;
    else rightScore++;

    const pIdx = Math.max(0, (Number(item.period) || 1) - 1);
    const seg = segs[Math.min(pIdx, segs.length - 1)];
    const segStart = Number(seg.start) || 0;
    const segEnd = Math.max(segStart + 1, Number(seg.end) || segStart + 1);
    const minStart = lastRawByPeriod[pIdx] !== undefined ? Math.min(segEnd - 2, lastRawByPeriod[pIdx] + 8) : segStart;

    const estRaw = estimateGoalRawTime(item, { start: segStart, end: segEnd }, periodLenSec);
    let maxEnd = segEnd;
    if (idx + 1 < list.length) {
      const nextPIdx = Math.max(0, (Number(list[idx + 1].period) || 1) - 1);
      if (nextPIdx === pIdx) {
        const nextEst = estimateGoalRawTime(list[idx + 1], { start: segStart, end: segEnd }, periodLenSec);
        maxEnd = Math.min(segEnd, Math.round((estRaw + nextEst) / 2) + 8);
      }
    }
    maxEnd = Math.min(segEnd, Math.max(minStart + 16, maxEnd));
    const clampedEst = Math.max(minStart, Math.min(maxEnd, estRaw));

    const candidates = audioBands
      ? findGoalCandidatesAudio(null, null, clampedEst, minStart, maxEnd, topK, searchHalfWin, audioBands)
      : [{ rawTime: Math.round(clampedEst), method: 'clock-estimate' }];

    const clampedCands = candidates
      .map((c) => ({
        rawTime: Math.max(segStart, Math.min(segEnd, Number(c.rawTime))),
        method: c.method || 'audio-contrast',
      }))
      .filter((c) => Number.isFinite(c.rawTime));

    let chosen = clampedCands[0] || { rawTime: Math.round(clampedEst), method: 'clock-estimate' };
    if (lastRawByPeriod[pIdx] !== undefined && chosen.rawTime <= lastRawByPeriod[pIdx] + 6) {
      const minAllowed = Math.min(segEnd, lastRawByPeriod[pIdx] + 8);
      const alt = clampedCands.find((c) => c.rawTime >= minAllowed);
      chosen = alt || { rawTime: Math.round(minAllowed), method: chosen.method };
    }
    chosen = {
      rawTime: Math.max(segStart, Math.min(segEnd, chosen.rawTime)),
      method: chosen.method,
    };
    lastRawByPeriod[pIdx] = chosen.rawTime;

    const editedTime = Number(mapTimeFn(chosen.rawTime, segs, transitionSec));
    const candTimes = [...new Set(clampedCands.map((c) => c.rawTime))];
    const periodNum = Number(item.period);
    const clockStr = item.clockTime ? String(item.clockTime).trim() : '';

    goals.push({
      score: `${leftScore}-${rightScore}`,
      scoringSide: item.scoringSide,
      team: item.team || (item.scoringSide === 'left' ? leftTeam : rightTeam),
      scorer: item.scorer || '',
      ...(Number.isFinite(periodNum) && periodNum > 0 ? { period: periodNum } : {}),
      ...(clockStr ? { clockTime: clockStr } : {}),
      rawTime: chosen.rawTime,
      detectionMethod: chosen.method,
      ...(candTimes.length > 1 ? { candidates: candTimes } : {}),
      editedTime,
      editedTimestamp: formatFn(editedTime),
    });
  }

  return goals;
}

/**
 * Builds one 3x3 image per goal (Row A, B, C = top 3 audio candidates at t-2s, t+4s, t+12s)
 * and asks Vision which row shows a goal celebration + center-ice faceoff.
 */
async function pickGoalsWithVision(ffmpegBin, inputPath, goalItems, tempDir) {
  const goalDir = path.join(tempDir, 'goal-cands');
  fs.mkdirSync(goalDir, { recursive: true });

  const workItems = goalItems
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.candidates.length >= 2);

  const built = await runWithConcurrency(workItems, 3, async ({ item, idx }) => {
    const cands = item.candidates;
    const labels = ['A', 'B', 'C'];
    const tiles = [];
    for (let c = 0; c < Math.min(3, cands.length); c++) {
      const tBase = cands[c].rawTime;
      for (const offset of [1, 5, 12]) {
        tiles.push({
          t: Math.max(0, tBase + offset),
          label: `G${idx + 1} ${labels[c]} (${offset >= 0 ? `+${offset}` : offset}s)`,
        });
      }
    }
    const sheetPath = path.join(goalDir, `goal_${idx + 1}.jpg`);
    const created = await buildStackedGridSheet(ffmpegBin, inputPath, tiles, 3, sheetPath, { width: 320, height: 180, fontSize: 16 });
    return created ? { idx, sheetPath: created } : null;
  });

  const valid = built.filter(Boolean);
  const sheetPaths = valid.map((v) => v.sheetPath);
  const multiCandIndices = valid.map((v) => v.idx);

  if (sheetPaths.length === 0) return;

  const prompt =
    `Each image corresponds to one hockey goal (in order: Goal ${multiCandIndices.map((i) => i + 1).join(', ')}). ` +
    `Each row (A=top, B=middle, C=bottom) shows 3 frames (+1s, +5s, +12s) after a candidate whistle/goal audio spike.\n` +
    `For each image, pick which row (A, B, or C) best shows a GOAL (puck in net or striped referee pointing at the net at +1s, player celebration huddle at +5s, and players skating to center ice for a faceoff at +12s, rather than routine play or an end-zone stoppage).\n` +
    `Return ONLY valid JSON: {"choices":["A","B",...]}`;

  try {
    const raw = await callVisionModel(prompt, sheetPaths, 'goal verification');
    const match = raw?.match(/\{[\s\S]*\}/);
    if (!match) return;
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed.choices)) return;

    multiCandIndices.forEach((goalIdx, pos) => {
      const letter = String(parsed.choices[pos] || '').trim().toUpperCase();
      const candIdx = { A: 0, B: 1, C: 2 }[letter];
      if (candIdx !== undefined && goalItems[goalIdx].candidates[candIdx]) {
        goalItems[goalIdx].chosen = {
          rawTime: goalItems[goalIdx].candidates[candIdx].rawTime,
          method: 'vision+audio',
        };
      }
    });
  } catch (err) {
    console.warn(`Goal vision verification failed (${err.message}); using top audio candidates.`);
  }
}

/**
 * Looks backward [faceoffTime - 58s, faceoffTime - 6s] for the whistle/horn/cheer spike
 * right before teams skate to center ice, combining broadband + whistle-band (2.2-4.8kHz) RMS.
 */
function findGoalBeforeFaceoffAudio(ffmpegBin, inputPath, faceoffTime, minStart, maxEnd, audioBands = undefined) {
  const winStart = Math.max(minStart, faceoffTime - 58);
  const winEnd = Math.min(maxEnd, faceoffTime - 6);
  if (winEnd <= winStart + 6) {
    return Math.round(Math.max(minStart, faceoffTime - 15));
  }

  const dur = winEnd - winStart;
  const rms = audioBands?.broadband
    ? sliceAudioRms(audioBands.broadband, winStart, dur)
    : extractAudioRms(ffmpegBin, inputPath, winStart, dur);
  const whistleRms = audioBands?.whistle
    ? sliceAudioRms(audioBands.whistle, winStart, dur)
    : extractAudioRms(ffmpegBin, inputPath, winStart, dur, 'highpass=f=2200,lowpass=f=4800');
  if (rms.length < 6) {
    return Math.round(Math.max(minStart, faceoffTime - 15));
  }

  // If [faceoffTime - 34s, faceoffTime - 6s] is a quiet stoppage throughout, expand search back to -58s
  const normStartIdx = Math.max(1, Math.round(faceoffTime - 34 - winStart));
  const normSlice = rms.slice(normStartIdx);
  const normMean = normSlice.reduce((s, v) => s + v, 0) / Math.max(1, normSlice.length);
  const normMax = Math.max(0, ...normSlice);
  const isLongStoppage = normMean < 0.0052 && normMax < 0.013;
  const searchStartIdx = isLongStoppage ? 1 : Math.max(1, Math.round(faceoffTime - 40 - winStart));

  let bestTime = Math.round(faceoffTime - 15);
  let bestScore = -1;
  for (let i = searchStartIdx; i < rms.length - 3; i++) {
    const spike = rms[i];
    const whistleSpike = whistleRms[i] ?? spike;
    const afterEnd = Math.min(rms.length - 1, i + 10);
    let afterSum = 0;
    for (let k = i + 3; k <= afterEnd; k++) afterSum += rms[k];
    const afterMean = afterSum / Math.max(1, afterEnd - (i + 2));
    const contrast = spike / Math.max(0.002, afterMean);
    const leadSec = faceoffTime - (winStart + i);
    const targetLead = isLongStoppage ? 42 : 18;
    const leadWeight = 1 / (1 + Math.abs(leadSec - targetLead) / (isLongStoppage ? 20 : 14));
    const score = (spike + 0.75 * whistleSpike) * contrast * leadWeight;
    if (score > bestScore) {
      bestScore = score;
      bestTime = Math.round(winStart + i);
    }
  }
  return Math.max(minStart, bestTime);
}

/**
 * Second-stage zoom verification when Gemini finds extra candidate faceoffs in a period.
 */
async function verifyFaceoffCandidatesWithVision(ffmpegBin, inputPath, pNum, candidates, periodGoals, seg, periodLenSec, tempDir, formatFn, audioBands = undefined) {
  const expectedCount = periodGoals.length;
  const verDir = path.join(tempDir, 'faceoff-verify', `p${pNum}`);
  fs.mkdirSync(verDir, { recursive: true });

  const built = await runWithConcurrency(candidates, 3, async (tBase, c) => {
    const estGoalTime = findGoalBeforeFaceoffAudio(ffmpegBin, inputPath, tBase, seg.start, tBase, audioBands);
    const sampleFrames = [
      { t: Math.max(0, estGoalTime + 1), tag: 'Whistle+1s' },
      { t: Math.max(0, estGoalTime + 5), tag: 'Whistle+5s' },
      { t: Math.max(0, tBase), tag: 'Faceoff' },
      { t: Math.max(0, tBase + 4), tag: 'Faceoff+4s' },
    ];
    const tiles = sampleFrames.map(({ t, tag }) => ({
      t,
      label: `Cand ${c + 1} ${tag} (${formatFn(t)})`,
    }));
    const stripPath = path.join(verDir, `strip_${c + 1}.jpg`);
    const created = await buildStackedGridSheet(ffmpegBin, inputPath, tiles, 2, stripPath, { width: 480, height: 270, fontSize: 18 });
    return created ? { time: tBase, path: created } : null;
  });

  const stripPaths = built.filter(Boolean);

  if (stripPaths.length < expectedCount) return candidates.slice(0, expectedCount);

  const goalHints = periodGoals
    .map((g, i) => `Goal ${i + 1} (clock ${g.item.clockTime || '?'}, est ~${formatFn(estimateGoalRawTime(g.item, seg, periodLenSec))})`)
    .join('; ');

  const prompt =
    `Each image (Cand 1..${stripPaths.length}) shows a 2x2 grid for a candidate goal + post-goal faceoff in Period ${pNum}:\n` +
    `- Top-left (Whistle+1s) & Top-right (Whistle+5s): right after the whistle/goal audio spike (look for puck in net, a striped referee pointing at the net, and players celebrating/huddling).\n` +
    `- Bottom-left (Faceoff) & Bottom-right (Faceoff+4s): the ensuing faceoff lineup. A TRUE post-goal faceoff is at the CENTER-ICE RED LINE / center circle (wide mid-rink camera view with NO goal net or goalie crease visible anywhere in the frame; reject any end-zone faceoff where a goal net is visible).\n` +
    `Exactly ${expectedCount} goal(s) occurred in Period ${pNum}: ${goalHints} (rough +/-2m guides only).\n` +
    `Pick the ${expectedCount} candidate number(s) (1-based) that are TRUE goals + post-goal center-ice faceoffs, in chronological order.\n` +
    `Return ONLY valid JSON: {"picks":[1,...]}`;

  try {
    const raw = await callVisionModel(prompt, stripPaths.map((s) => s.path), `P${pNum} faceoff verify`);
    const match = raw?.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      if (Array.isArray(parsed.picks)) {
        const picked = [...new Set(parsed.picks.map((n) => Number(n) - 1))]
          .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < stripPaths.length)
          .sort((a, b) => a - b)
          .map((idx) => stripPaths[idx].time);
        if (picked.length === expectedCount) return picked;
      }
    }
  } catch (err) {
    console.warn(`P${pNum} faceoff verification failed (${err.message}).`);
  }
  return candidates.slice(0, expectedCount);
}

function alignFaceoffsToGoals(faceoffTimes, periodGoals, seg, periodLenSec) {
  const ests = periodGoals.map((g) => estimateGoalRawTime(g.item, seg, periodLenSec) + 20);
  const m = faceoffTimes.length;
  const n = periodGoals.length;
  if (m === 0) return [];
  if (m === n) {
    return faceoffTimes.map((t, i) => [periodGoals[i].idx, t]);
  }
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(Infinity));
  const take = Array.from({ length: m + 1 }, () => Array(n + 1).fill(false));
  for (let j = 0; j <= n; j++) dp[0][j] = 0;
  for (let i = 1; i <= m; i++) {
    for (let j = i; j <= n; j++) {
      const skip = dp[i][j - 1];
      const matchCost = dp[i - 1][j - 1] + Math.abs(faceoffTimes[i - 1] - ests[j - 1]);
      if (matchCost <= skip) {
        dp[i][j] = matchCost;
        take[i][j] = true;
      } else {
        dp[i][j] = skip;
      }
    }
  }
  const matched = [];
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    if (take[i][j]) {
      matched.push([periodGoals[j - 1].idx, faceoffTimes[i - 1]]);
      i--;
    }
    j--;
  }
  return matched.reverse();
}

/**
 * Finds post-goal center-ice faceoffs per period on 5-second high-res contact sheets.
 * Returns a Map from summary index -> faceoff raw timestamp.
 */
async function detectCenterIceFaceoffsWithVision(ffmpegBin, inputPath, segments, summary, tempDir, formatFn, audioBands = undefined) {
  const faceoffByGoalIdx = new Map();
  if (!hasVisionKey()) return faceoffByGoalIdx;

  const byPeriod = new Map();
  summary.forEach((item, idx) => {
    const pNum = Math.max(1, Number(item.period) || 1);
    if (!byPeriod.has(pNum)) byPeriod.set(pNum, []);
    byPeriod.get(pNum).push({ item, idx });
  });

  const maxClock = summary.reduce((m, g) => Math.max(m, parseGoalClockSec(g.clockTime) || 0), 0);
  const periodLenSec = maxClock > 900 ? 1200 : 900;

  const foDir = path.join(tempDir, 'faceoff-sheets');
  fs.mkdirSync(foDir, { recursive: true });

  for (const [pNum, periodGoals] of byPeriod.entries()) {
    const pIdx = Math.min(pNum - 1, segments.length - 1);
    const seg = segments[pIdx];
    const winStart = Math.floor(seg.start + 15);
    const dur = Math.floor(seg.end - winStart - 5);
    if (dur < 30) continue;

    const pDir = path.join(foDir, `p${pNum}`);
    fs.mkdirSync(pDir, { recursive: true });
    const vf = [
      'fps=1/5',
      'scale=480:270',
      `drawtext=${FONT_OPT}text='%{pts\\:gmtime\\:${winStart}\\:%H\\\\\\:%M\\\\\\:%S}':fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.75:x=6:y=6`,
      'tile=5x5',
    ].join(',');

    await runCommand(ffmpegBin, [
      '-y',
      '-ss',
      String(winStart),
      '-t',
      String(dur),
      '-i',
      inputPath,
      '-vf',
      vf,
      '-q:v',
      '4',
      path.join(pDir, 'fo_%03d.jpg'),
    ]);

    const sheets = fs
      .readdirSync(pDir)
      .filter((f) => f.endsWith('.jpg'))
      .sort()
      .map((f) => path.join(pDir, f));
    if (sheets.length === 0) continue;

    const rawTimes = [];
    const chunkSize = 5;
    const chunks = [];
    for (let cStart = 0; cStart < sheets.length; cStart += chunkSize) {
      chunks.push({
        chunk: sheets.slice(cStart, cStart + chunkSize),
        chunkNum: Math.floor(cStart / chunkSize) + 1,
        totalChunks: Math.ceil(sheets.length / chunkSize),
      });
    }

    const chunkTimes = await runWithConcurrency(chunks, 3, async ({ chunk, chunkNum, totalChunks }) => {
      const found = [];
      const prompt =
        `These contact sheets (part ${chunkNum}/${totalChunks} of Period ${pNum}) show frames every 5 seconds.\n` +
        `After EVERY goal (and ONLY after a goal), both teams skate to the CENTER ICE red line/circle and line up for a faceoff (wide mid-rink camera view with NO goal net or goalie crease visible; do NOT pick end-zone faceoffs where a goal net is visible or blue-line faceoffs, and ignore the opening faceoff).\n` +
        `List EVERY center-ice faceoff lineup timestamp you see in these images in chronological order (include any borderline center-ice faceoffs so a second pass can verify).\n` +
        `Return ONLY valid JSON: {"faceoffs":["HH:MM:SS",...]}`;

      try {
        const raw = await callVisionModel(prompt, chunk, `P${pNum} center-ice faceoffs (${chunkNum}/${totalChunks})`);
        const match = raw?.match(/\{[\s\S]*\}/);
        if (!match) return found;
        const parsed = JSON.parse(match[0]);
        if (!Array.isArray(parsed.faceoffs)) return found;
        for (const s of parsed.faceoffs) {
          const t = parseMmSs(s);
          if (t !== null && t >= winStart && t <= seg.end) found.push(t);
        }
      } catch (err) {
        console.warn(`P${pNum} center-ice faceoff chunk ${chunkNum} failed (${err.message}).`);
      }
      return found;
    });
    for (const times of chunkTimes) {
      rawTimes.push(...times);
    }

    rawTimes.sort((a, b) => a - b);
    const deduped = [];
    for (const t of rawTimes) {
      if (deduped.length === 0 || t - deduped[deduped.length - 1] >= 25) {
        deduped.push(t);
      }
    }

    let finalTimes = deduped;
    if (deduped.length > periodGoals.length) {
      finalTimes = await verifyFaceoffCandidatesWithVision(
        ffmpegBin,
        inputPath,
        pNum,
        deduped,
        periodGoals,
        seg,
        periodLenSec,
        tempDir,
        formatFn,
        audioBands
      );
    }

    if (finalTimes.length > 0) {
      for (const [goalIdx, foTime] of alignFaceoffsToGoals(finalTimes, periodGoals, seg, periodLenSec)) {
        faceoffByGoalIdx.set(goalIdx, foTime);
      }
    }
  }

  return faceoffByGoalIdx;
}

export async function analyzeWithoutScoreboard(ffmpegBin, inputPath, duration, args, tempDir, mapTimeFn, formatFn) {
  loadDotEnv();
  tokenTotals.calls = 0;
  tokenTotals.prompt = 0;
  tokenTotals.output = 0;
  tokenTotals.total = 0;
  let segments = null;
  let detectionMode = 'local-audio';
  const summaryArr = Array.isArray(args.scoringSummary) ? args.scoringSummary : [];
  const expectedPeriods = summaryArr.reduce((m, g) => Math.max(m, Number(g.period) || 1), 3);
  const audioBands = await decodeGameAudioBands(ffmpegBin, inputPath);
  let horns = detectHornsFromAudio(audioBands, duration);
  const whistles = detectWhistlesFromAudio(audioBands, duration, horns);

  if (hasVisionKey()) {
    try {
      const sheets = await generateContactSheets(ffmpegBin, inputPath, tempDir, 15);
      const prompt =
        `You are analyzing a hockey game video (total duration ${Math.floor(duration / 60)}m ${Math.round(duration % 60)}s). ` +
        `These contact sheets show frames sampled every 15 seconds with HH:MM:SS timestamps in yellow on each tile.\n` +
        `Identify:\n` +
        `1. The ${expectedPeriods} active game periods (Period 1..${expectedPeriods}), separated by brief ~1-3 minute intermissions (empty ice, Zamboni, or players off the ice/by the bench). Period 1 starts ONLY when warmups end and two teams + striped referees line up at center ice for the opening faceoff (ignore earlier warmup skating/drills).\n` +
        `2. For the final period, if a post-game handshake line at center ice happens after the final buzzer, set "handshakeEnd" to right after the handshake line finishes.\n` +
        `Return ONLY valid JSON in this exact format:\n` +
        `{"periods":[{"period":1,"start":"HH:MM:SS","end":"HH:MM:SS"},{"period":2,"start":"HH:MM:SS","end":"HH:MM:SS"},{"period":3,"start":"HH:MM:SS","end":"HH:MM:SS"}],"handshakeEnd":"HH:MM:SS"}\n` +
        `Omit "handshakeEnd" if not clearly visible.`;

      let rawText = await callVisionModel(prompt, sheets, 'coarse period detection');
      let parsed = parseVisionJson(rawText, duration);
      if (!parsed?.periods || parsed.periods.length < expectedPeriods) {
        rawText = await callVisionModel(prompt, sheets, 'coarse period detection (retry)', { useRetryModels: true });
        const retryParsed = parseVisionJson(rawText, duration);
        if (retryParsed?.periods?.length > (parsed?.periods?.length || 0)) parsed = retryParsed;
      }
      if (parsed?.periods?.length) {
        if (parsed.periods.length < expectedPeriods) {
          console.warn(
            `\nWarning: Vision detected ${parsed.periods.length} of ${expectedPeriods} expected period(s); preserving observed boundaries for review.`
          );
        }
        let refined = parsed.periods.map((seg, idx) => {
          const isFinal = idx === parsed.periods.length - 1;
          const refinedEnd = refinePeriodEndWithHorn(ffmpegBin, inputPath, seg.end, duration, isFinal, audioBands);
          const chosenEnd = isFinal && parsed.hasHandshakeEnd ? Math.max(seg.end, refinedEnd) : refinedEnd;
          return { start: seg.start, end: Math.max(seg.start + 60, chosenEnd) };
        });
        segments = await refinePeriodStartsWithVision(ffmpegBin, inputPath, refined, tempDir);
        if (segments.length > 0 && segments[0].start > 0) {
          segments[0].start = Math.max(0, segments[0].start - 10);
        }
        for (let i = 1; i < segments.length; i++) {
          if (segments[i].start < segments[i - 1].end) {
            const midBoundary = Number(((segments[i - 1].end + segments[i].start) / 2).toFixed(2));
            segments[i - 1].end = Math.max(segments[i - 1].start + 10, midBoundary);
            segments[i].start = Math.max(segments[i - 1].end + 1, segments[i].start);
          }
        }
        segments = segments.filter((s) => s.end > s.start + 10);
        if (segments.length > 0) {
          detectionMode = 'vision+audio';
          console.log(`\nVision + horn + start-zoom detected ${segments.length} period(s) (with 10s pre-P1 padding).`);
        }
      }
    } catch (err) {
      console.warn(`\nVision API fallback failed (${err.message}); falling back to local audio detection.`);
    }
  } else {
    console.log(`\nNo AI credentials configured -> using local audio horn/whistle detection (${horns.length} horn(s), ${whistles.length} whistle(s)).`);
  }

  if (!segments || segments.length === 0) {
    const localPlan = buildLocalAudioSegments(audioBands, duration, horns, whistles, {
      expectedPeriods,
      postGameSec: args.postGameSec ?? 60,
    });
    segments = localPlan.segments;
    horns = localPlan.horns;
    detectionMode = 'local-audio';
    console.log(`Local audio detection built ${segments.length} draft period(s) from ${horns.filter((h) => h.suggestedPeriod).length} matched horn(s) (${whistles.length} whistles marked).`);
  }

  let goals = [];
  const summary = summaryArr;
  if (summary.length > 0 && !hasVisionKey()) {
    goals = buildLocalAudioGoals(audioBands, segments, summary, {
      transitionSec: args.transitionSec,
      leftTeam: args.leftTeam,
      rightTeam: args.rightTeam,
      mapTimeFn,
      formatFn,
    });
  } else if (summary.length > 0) {
    const faceoffMap = await detectCenterIceFaceoffsWithVision(ffmpegBin, inputPath, segments, summary, tempDir, formatFn, audioBands);
    const maxClock = summary.reduce((m, g) => Math.max(m, parseGoalClockSec(g.clockTime) || 0), 0);
    const periodLenSec = maxClock > 900 ? 1200 : 900;

    // First pass: resolve all faceoff+audio anchor timestamps
    const anchorRawByIdx = new Map();
    const lastAnchorByPeriod = {};
    for (let idx = 0; idx < summary.length; idx++) {
      if (!faceoffMap.has(idx)) continue;
      const item = summary[idx];
      const pIdx = Math.max(0, (Number(item.period) || 1) - 1);
      const seg = segments[Math.min(pIdx, segments.length - 1)];
      const minStart = lastAnchorByPeriod[pIdx] !== undefined ? Math.min(seg.end - 5, lastAnchorByPeriod[pIdx] + 8) : seg.start;
      const rawTime = findGoalBeforeFaceoffAudio(ffmpegBin, inputPath, faceoffMap.get(idx), minStart, seg.end, audioBands);
      anchorRawByIdx.set(idx, rawTime);
      lastAnchorByPeriod[pIdx] = rawTime;
    }

    // Estimate raw time for every goal (using same-period faceoff+audio anchor scaled by wall-time ratio)
    const anchorDistByIdx = new Map();
    const refinedEstByIdx = summary.map((item, idx) => {
      if (anchorRawByIdx.has(idx)) return anchorRawByIdx.get(idx);
      const pIdx = Math.max(0, (Number(item.period) || 1) - 1);
      const seg = segments[Math.min(pIdx, segments.length - 1)];
      const itemClock = parseGoalClockSec(item.clockTime);
      let bestAnchorIdx = null;
      for (const [aIdx] of anchorRawByIdx.entries()) {
        const aPIdx = Math.max(0, (Number(summary[aIdx].period) || 1) - 1);
        if (aPIdx !== pIdx) continue;
        if (bestAnchorIdx === null || Math.abs(aIdx - idx) < Math.abs(bestAnchorIdx - idx)) {
          bestAnchorIdx = aIdx;
        }
      }
      if (bestAnchorIdx !== null && itemClock !== null) {
        const anchorClock = parseGoalClockSec(summary[bestAnchorIdx].clockTime);
        if (anchorClock !== null) {
          const wallScale = Math.max(1.0, (seg.end - seg.start) / periodLenSec);
          const clockDelta = anchorClock - itemClock;
          anchorDistByIdx.set(idx, Math.abs(clockDelta));
          const est = anchorRawByIdx.get(bestAnchorIdx) + clockDelta * wallScale;
          return Math.max(seg.start + 5, Math.min(seg.end - 5, est));
        }
      }
      return estimateGoalRawTime(item, seg, periodLenSec);
    });

    let leftScore = 0;
    let rightScore = 0;
    const lastRawByPeriod = {};
    const goalItems = [];
    const fallbackItems = [];

    for (let idx = 0; idx < summary.length; idx++) {
      const item = summary[idx];
      if (item.scoringSide === 'left') leftScore++;
      else rightScore++;

      const pIdx = Math.max(0, (Number(item.period) || 1) - 1);
      const seg = segments[Math.min(pIdx, segments.length - 1)];
      const minStart = lastRawByPeriod[pIdx] !== undefined ? Math.min(seg.end - 5, lastRawByPeriod[pIdx] + 8) : seg.start;

      if (anchorRawByIdx.has(idx)) {
        const rawTime = Math.max(minStart, anchorRawByIdx.get(idx));
        lastRawByPeriod[pIdx] = rawTime;
        goalItems.push({
          item,
          score: `${leftScore}-${rightScore}`,
          candidates: [{ rawTime, method: 'faceoff+audio' }],
          chosen: { rawTime, method: 'faceoff+audio' },
        });
      } else {
        const estRaw = refinedEstByIdx[idx];
        let maxEnd = seg.end;
        for (let nextIdx = idx + 1; nextIdx < summary.length; nextIdx++) {
          const nextPIdx = Math.max(0, (Number(summary[nextIdx].period) || 1) - 1);
          if (nextPIdx !== pIdx) break;
          if (anchorRawByIdx.has(nextIdx)) {
            maxEnd = Math.min(maxEnd, anchorRawByIdx.get(nextIdx) - 8 * (nextIdx - idx));
            break;
          }
          if (nextIdx === idx + 1) {
            maxEnd = Math.min(maxEnd, Math.round((estRaw + refinedEstByIdx[nextIdx]) / 2) + 8);
          }
        }
        maxEnd = Math.max(minStart + 16, maxEnd);
        const clampedEst = Math.min(maxEnd - 4, Math.max(estRaw, minStart + 4));
        const anchorGap = anchorDistByIdx.get(idx) ?? 0;
        const searchHalfWin = Math.min(240, 120 + Math.round(anchorGap * 0.25));
        const candidates = findGoalCandidatesAudio(ffmpegBin, inputPath, clampedEst, minStart, maxEnd, 3, searchHalfWin, audioBands);
        lastRawByPeriod[pIdx] = candidates[0].rawTime;
        const entry = {
          item,
          score: `${leftScore}-${rightScore}`,
          candidates,
          chosen: candidates[0],
        };
        goalItems.push(entry);
        fallbackItems.push(entry);
      }
    }

    if (fallbackItems.length > 0 && hasVisionKey()) {
      await pickGoalsWithVision(ffmpegBin, inputPath, fallbackItems, tempDir);
    }

    const finalLastByPeriod = {};
    for (const g of goalItems) {
      const pIdx = Math.max(0, (Number(g.item.period) || 1) - 1);
      const seg = segments[Math.min(pIdx, segments.length - 1)];
      if (finalLastByPeriod[pIdx] !== undefined && g.chosen.rawTime <= finalLastByPeriod[pIdx] + 6) {
        const minAllowed = Math.min(seg.end - 5, finalLastByPeriod[pIdx] + 8);
        const alt = g.candidates.find((c) => c.rawTime >= minAllowed);
        g.chosen = alt || { rawTime: minAllowed, method: g.chosen.method };
      }
      finalLastByPeriod[pIdx] = g.chosen.rawTime;

      const editedTime = mapTimeFn(g.chosen.rawTime, segments, args.transitionSec);
      const candidates = g.candidates.length > 1 ? g.candidates.map((c) => c.rawTime) : undefined;
      const periodNum = Number(g.item.period);
      const clockStr = g.item.clockTime ? String(g.item.clockTime).trim() : '';
      goals.push({
        score: g.score,
        scoringSide: g.item.scoringSide,
        team: g.item.team || (g.item.scoringSide === 'left' ? args.leftTeam || 'Home' : args.rightTeam || 'Away'),
        scorer: g.item.scorer || '',
        ...(Number.isFinite(periodNum) && periodNum > 0 ? { period: periodNum } : {}),
        ...(clockStr ? { clockTime: clockStr } : {}),
        rawTime: g.chosen.rawTime,
        detectionMethod: g.chosen.method,
        ...(candidates ? { candidates } : {}),
        editedTime,
        editedTimestamp: formatFn(editedTime),
      });
    }
  }

  if (tokenTotals.calls > 0) {
    console.log(
      `\nAI token usage (${tokenTotals.calls} call(s)): in=${tokenTotals.prompt.toLocaleString()}, out=${tokenTotals.output.toLocaleString()}, total=${tokenTotals.total.toLocaleString()}`
    );
  }

  return {
    segments,
    goals,
    detectionMode,
    audioCues: { horns, whistles },
  };
}
