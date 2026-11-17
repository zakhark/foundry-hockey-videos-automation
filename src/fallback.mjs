import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runCommand } from './ffmpeg.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const FONT_PATH = 'C\\:/Windows/Fonts/segoeui.ttf';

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

function normalizeProviderName(name) {
  const s = String(name || '').trim().toLowerCase();
  if (s === 'google_ai_studio' || s === 'gemini' || s === 'google') return 'google_ai_studio';
  if (s === 'openrouter') return 'openrouter';
  return s;
}

export function loadDotEnv() {
  for (const envPath of [path.join(ROOT_DIR, '.auth', '.env'), path.join(ROOT_DIR, '.env')]) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  }

  const aiPath = path.join(ROOT_DIR, '.auth', 'ai.json');
  const providers = [];
  if (fs.existsSync(aiPath)) {
    const raw = JSON.parse(fs.readFileSync(aiPath, 'utf8'));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw.providers) ? raw.providers : [];
    list.forEach((entry, idx) => {
      if (!entry || entry.enabled === false || !entry.apiKey) return;
      const provider = normalizeProviderName(entry.provider);
      if (!provider) return;
      providers.push({
        provider,
        apiKey: entry.apiKey,
        priority: Number.isFinite(Number(entry.priority)) ? Number(entry.priority) : idx + 1,
        models: Array.isArray(entry.models) && entry.models.length > 0 ? entry.models : null,
        retryModels: Array.isArray(entry.retryModels) && entry.retryModels.length > 0 ? entry.retryModels : null,
      });
    });
  }

  if (process.env.GEMINI_API_KEY && !providers.some((p) => p.provider === 'google_ai_studio')) {
    providers.push({
      provider: 'google_ai_studio',
      apiKey: process.env.GEMINI_API_KEY,
      priority: providers.length + 1,
      models: process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : null,
      retryModels: null,
    });
  }
  if (process.env.OPENROUTER_API_KEY && !providers.some((p) => p.provider === 'openrouter')) {
    providers.push({
      provider: 'openrouter',
      apiKey: process.env.OPENROUTER_API_KEY,
      priority: providers.length + 1,
      models: process.env.OPENROUTER_MODEL ? [process.env.OPENROUTER_MODEL] : null,
      retryModels: null,
    });
  }

  providers.sort((a, b) => a.priority - b.priority);
  cachedAiProviders = providers;
  return providers;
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
    `drawtext=fontfile='${FONT_PATH}':text='%{pts\\:gmtime\\:0\\:%H\\\\\\:%M\\\\\\:%S}':fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.75:x=4:y=4`,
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
      `drawtext=fontfile='${FONT_PATH}':text='%{pts\\:gmtime\\:${winStart}\\:%H\\\\\\:%M\\\\\\:%S}':fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.75:x=4:y=4`,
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

function extractAudioRms(ffmpegBin, inputPath, winStart, dur, audioFilter = null) {
  const sampleRate = audioFilter ? 16000 : 8000;
  const args = ['-ss', String(winStart), '-t', String(dur), '-i', inputPath, '-vn'];
  if (audioFilter) args.push('-af', audioFilter);
  args.push('-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-');

  const res = spawnSync(ffmpegBin, args, { maxBuffer: 15 * 1024 * 1024 });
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

/**
 * Searches [approxEnd - 105s, approxEnd + 90s] for a 2-second sustained arena horn
 * with active play before it and quiet intermission/stoppage after it.
 */
function refinePeriodEndWithHorn(ffmpegBin, inputPath, approxEnd, duration, isFinalPeriod) {
  const winStart = Math.max(0, approxEnd - 105);
  const winEnd = Math.min(duration, approxEnd + (isFinalPeriod ? 150 : 120));
  const dur = Math.max(10, winEnd - winStart);
  const rms = extractAudioRms(ffmpegBin, inputPath, winStart, dur);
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
function findGoalCandidatesAudio(ffmpegBin, inputPath, estimatedRawTime, minStart, segEnd, topK = 3) {
  const winStart = Math.max(minStart, estimatedRawTime - 120);
  const winEnd = Math.min(segEnd, estimatedRawTime + 120);
  if (winEnd <= winStart + 15) {
    return [{ rawTime: Math.round(Math.max(minStart, estimatedRawTime)), method: 'clock-estimate' }];
  }

  const rms = extractAudioRms(ffmpegBin, inputPath, winStart, winEnd - winStart);
  if (rms.length < 15) {
    return [{ rawTime: Math.round(estimatedRawTime), method: 'clock-estimate' }];
  }

  const scored = [];
  for (let i = 2; i < rms.length - 13; i++) {
    const spike = rms[i];
    let afterSum = 0;
    for (let k = i + 3; k <= i + 12; k++) afterSum += rms[k];
    const afterMean = afterSum / 10;
    const contrast = spike / Math.max(0.002, afterMean);
    const distPenalty = 1 / (1 + Math.abs(winStart + i - estimatedRawTime) / 70);
    scored.push({ rawTime: Math.round(winStart + i), score: spike * contrast * distPenalty });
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

/**
 * Builds one 3x3 image per goal (Row A, B, C = top 3 audio candidates at t-2s, t+4s, t+12s)
 * and asks Vision which row shows a goal celebration + center-ice faceoff.
 */
async function pickGoalsWithVision(ffmpegBin, inputPath, goalItems, tempDir) {
  const goalDir = path.join(tempDir, 'goal-cands');
  fs.mkdirSync(goalDir, { recursive: true });

  const sheetPaths = [];
  const multiCandIndices = [];

  for (let idx = 0; idx < goalItems.length; idx++) {
    const cands = goalItems[idx].candidates;
    if (cands.length < 2) continue;

    const tilePaths = [];
    const labels = ['A', 'B', 'C'];
    for (let c = 0; c < Math.min(3, cands.length); c++) {
      const tBase = cands[c].rawTime;
      for (const offset of [1, 5, 12]) {
        const t = Math.max(0, tBase + offset);
        const outTile = path.join(goalDir, `g${idx}_c${c}_${offset}.jpg`);
        await runCommand(ffmpegBin, [
          '-y',
          '-ss',
          String(t),
          '-i',
          inputPath,
          '-frames:v',
          '1',
          '-vf',
          `scale=320:180,drawtext=fontfile='${FONT_PATH}':text='G${idx + 1} ${labels[c]} (${offset >= 0 ? `+${offset}` : offset}s)':fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.75:x=4:y=4`,
          '-q:v',
          '4',
          outTile,
        ]);
        if (fs.existsSync(outTile)) tilePaths.push(outTile);
      }
    }

    if (tilePaths.length === cands.length * 3) {
      const sheetPath = path.join(goalDir, `goal_${idx + 1}.jpg`);
      await runCommand(ffmpegBin, [
        '-y',
        ...tilePaths.flatMap((p) => ['-i', p]),
        '-filter_complex',
        `xstack=inputs=${tilePaths.length}:layout=0_0|w0_0|w0+w0_0|0_h0|w0_h0|w0+w0_h0${cands.length === 3 ? '|0_h0+h0|w0_h0+h0|w0+w0_h0+h0' : ''}`,
        '-q:v',
        '4',
        sheetPath,
      ]);
      if (fs.existsSync(sheetPath)) {
        sheetPaths.push(sheetPath);
        multiCandIndices.push(idx);
      }
    }
  }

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
function findGoalBeforeFaceoffAudio(ffmpegBin, inputPath, faceoffTime, minStart, maxEnd) {
  const winStart = Math.max(minStart, faceoffTime - 58);
  const winEnd = Math.min(maxEnd, faceoffTime - 6);
  if (winEnd <= winStart + 6) {
    return Math.round(Math.max(minStart, faceoffTime - 15));
  }

  const dur = winEnd - winStart;
  const rms = extractAudioRms(ffmpegBin, inputPath, winStart, dur);
  const whistleRms = extractAudioRms(ffmpegBin, inputPath, winStart, dur, 'highpass=f=2200,lowpass=f=4800');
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
async function verifyFaceoffCandidatesWithVision(ffmpegBin, inputPath, pNum, candidates, periodGoals, seg, periodLenSec, tempDir, formatFn) {
  const expectedCount = periodGoals.length;
  const verDir = path.join(tempDir, 'faceoff-verify', `p${pNum}`);
  fs.mkdirSync(verDir, { recursive: true });

  const stripPaths = [];
  for (let c = 0; c < candidates.length; c++) {
    const tBase = candidates[c];
    const estGoalTime = findGoalBeforeFaceoffAudio(ffmpegBin, inputPath, tBase, seg.start, tBase);
    const sampleFrames = [
      { t: Math.max(0, estGoalTime + 1), tag: 'Whistle+1s' },
      { t: Math.max(0, estGoalTime + 5), tag: 'Whistle+5s' },
      { t: Math.max(0, tBase), tag: 'Faceoff' },
      { t: Math.max(0, tBase + 4), tag: 'Faceoff+4s' },
    ];
    const tilePaths = [];
    for (let fIdx = 0; fIdx < sampleFrames.length; fIdx++) {
      const { t, tag } = sampleFrames[fIdx];
      const outTile = path.join(verDir, `c${c}_${fIdx}.jpg`);
      await runCommand(ffmpegBin, [
        '-y',
        '-ss',
        String(t),
        '-i',
        inputPath,
        '-frames:v',
        '1',
        '-vf',
        `scale=480:270,drawtext=fontfile='${FONT_PATH}':text='Cand ${c + 1} ${tag} (${formatFn(t).replace(/:/g, '\\:')})':fontsize=18:fontcolor=yellow:box=1:boxcolor=black@0.75:x=6:y=6`,
        '-q:v',
        '4',
        outTile,
      ]);
      if (fs.existsSync(outTile)) tilePaths.push(outTile);
    }
    if (tilePaths.length === 4) {
      const stripPath = path.join(verDir, `strip_${c + 1}.jpg`);
      await runCommand(ffmpegBin, [
        '-y',
        ...tilePaths.flatMap((p) => ['-i', p]),
        '-filter_complex',
        'xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0',
        '-q:v',
        '4',
        stripPath,
      ]);
      if (fs.existsSync(stripPath)) stripPaths.push({ time: tBase, path: stripPath });
    }
  }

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

function alignFaceoffsToGoals(faceoffTimes, periodGoals, seg, periodLenSec, maxDistSec = 105) {
  const ests = periodGoals.map((g) => estimateGoalRawTime(g.item, seg, periodLenSec) + 20);
  const validFo = faceoffTimes.filter((t) => ests.some((e) => Math.abs(t - e) <= maxDistSec));
  const m = validFo.length;
  const n = periodGoals.length;
  if (m === 0) return [];
  if (m === n) {
    return validFo
      .map((t, i) => [periodGoals[i].idx, t, Math.abs(t - ests[i])])
      .filter(([, , dist]) => dist <= maxDistSec)
      .map(([gIdx, t]) => [gIdx, t]);
  }
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(Infinity));
  const take = Array.from({ length: m + 1 }, () => Array(n + 1).fill(false));
  for (let j = 0; j <= n; j++) dp[0][j] = 0;
  for (let i = 1; i <= m; i++) {
    for (let j = i; j <= n; j++) {
      const skip = dp[i][j - 1];
      const matchCost = dp[i - 1][j - 1] + Math.abs(validFo[i - 1] - ests[j - 1]);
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
      if (Math.abs(validFo[i - 1] - ests[j - 1]) <= maxDistSec) {
        matched.push([periodGoals[j - 1].idx, validFo[i - 1]]);
      }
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
async function detectCenterIceFaceoffsWithVision(ffmpegBin, inputPath, segments, summary, tempDir, formatFn) {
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
      `drawtext=fontfile='${FONT_PATH}':text='%{pts\\:gmtime\\:${winStart}\\:%H\\\\\\:%M\\\\\\:%S}':fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.75:x=6:y=6`,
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
    for (let cStart = 0; cStart < sheets.length; cStart += chunkSize) {
      const chunk = sheets.slice(cStart, cStart + chunkSize);
      const chunkNum = Math.floor(cStart / chunkSize) + 1;
      const totalChunks = Math.ceil(sheets.length / chunkSize);
      const prompt =
        `These contact sheets (part ${chunkNum}/${totalChunks} of Period ${pNum}) show frames every 5 seconds.\n` +
        `After EVERY goal (and ONLY after a goal), both teams skate to the CENTER ICE red line/circle and line up for a faceoff (wide mid-rink camera view with NO goal net or goalie crease visible; do NOT pick end-zone faceoffs where a goal net is visible or blue-line faceoffs, and ignore the opening faceoff).\n` +
        `List EVERY center-ice faceoff lineup timestamp you see in these images in chronological order (include any borderline center-ice faceoffs so a second pass can verify).\n` +
        `Return ONLY valid JSON: {"faceoffs":["HH:MM:SS",...]}`;

      try {
        const raw = await callVisionModel(prompt, chunk, `P${pNum} center-ice faceoffs (${chunkNum}/${totalChunks})`);
        const match = raw?.match(/\{[\s\S]*\}/);
        if (!match) continue;
        const parsed = JSON.parse(match[0]);
        if (!Array.isArray(parsed.faceoffs)) continue;
        for (const s of parsed.faceoffs) {
          const t = parseMmSs(s);
          if (t !== null && t >= winStart && t <= seg.end) rawTimes.push(t);
        }
      } catch (err) {
        console.warn(`P${pNum} center-ice faceoff chunk ${chunkNum} failed (${err.message}).`);
      }
    }

    rawTimes.sort((a, b) => a - b);
    const deduped = [];
    for (const t of rawTimes) {
      if (deduped.length === 0 || t - deduped[deduped.length - 1] >= 25) {
        deduped.push(t);
      }
    }

    const ests = periodGoals.map((g) => estimateGoalRawTime(g.item, seg, periodLenSec) + 20);
    const maxDistSec = 105;
    const nearEsts = deduped.filter((t) => ests.some((est) => Math.abs(t - est) <= maxDistSec));
    const candidatePool = nearEsts.length > 0 ? nearEsts : deduped;

    let finalTimes = candidatePool;
    if (candidatePool.length > periodGoals.length) {
      finalTimes = await verifyFaceoffCandidatesWithVision(
        ffmpegBin,
        inputPath,
        pNum,
        candidatePool,
        periodGoals,
        seg,
        periodLenSec,
        tempDir,
        formatFn
      );
    }

    if (finalTimes.length > 0) {
      for (const [goalIdx, foTime] of alignFaceoffsToGoals(finalTimes, periodGoals, seg, periodLenSec, maxDistSec)) {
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

  if (hasVisionKey()) {
    try {
      const sheets = await generateContactSheets(ffmpegBin, inputPath, tempDir, 15);
      const summaryArr = Array.isArray(args.scoringSummary) ? args.scoringSummary : [];
      const expectedPeriods = summaryArr.reduce((m, g) => Math.max(m, Number(g.period) || 1), 3);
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
        if (parsed.periods.length === 1 && expectedPeriods === 3) {
          const s0 = parsed.periods[0].start;
          const e0 = parsed.periods[0].end;
          if (e0 - s0 > 2200) {
            const pLen = (e0 - s0) / 3;
            parsed.periods = [
              { start: s0, end: Math.round(s0 + pLen - 1) },
              { start: Math.round(s0 + pLen), end: Math.round(s0 + 2 * pLen - 1) },
              { start: Math.round(s0 + 2 * pLen), end: e0 },
            ];
          }
        } else if (parsed.periods.length === 2 && expectedPeriods === 3) {
          const len0 = parsed.periods[0].end - parsed.periods[0].start;
          const len1 = parsed.periods[1].end - parsed.periods[1].start;
          if (len0 > len1 * 1.4 && len0 > 2000) {
            const mid = Math.round((parsed.periods[0].start + parsed.periods[0].end) / 2);
            parsed.periods = [
              { start: parsed.periods[0].start, end: mid - 1 },
              { start: mid, end: parsed.periods[0].end },
              parsed.periods[1],
            ];
          } else if (len1 > len0 * 1.4 && len1 > 2000) {
            const mid = Math.round((parsed.periods[1].start + parsed.periods[1].end) / 2);
            parsed.periods = [
              parsed.periods[0],
              { start: parsed.periods[1].start, end: mid - 1 },
              { start: mid, end: parsed.periods[1].end },
            ];
          }
        }
        let refined = parsed.periods.map((seg, idx) => {
          const isFinal = idx === parsed.periods.length - 1;
          const refinedEnd = refinePeriodEndWithHorn(ffmpegBin, inputPath, seg.end, duration, isFinal);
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
        console.log(`\nVision + horn + start-zoom detected ${segments.length} period(s) (with 10s pre-P1 padding).`);
      }
    } catch (err) {
      console.warn(`\nVision API fallback failed (${err.message}); using full video as single segment.`);
    }
  } else {
    console.warn('\nNo scoreboard overlay detected and no GEMINI_API_KEY / OPENROUTER_API_KEY set.');
  }

  if (!segments || segments.length === 0) {
    segments = [{ start: 0, end: duration }];
  }

  const goals = [];
  const summary = Array.isArray(args.scoringSummary) ? args.scoringSummary : [];
  if (summary.length > 0) {
    const faceoffMap = await detectCenterIceFaceoffsWithVision(ffmpegBin, inputPath, segments, summary, tempDir, formatFn);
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
      const rawTime = findGoalBeforeFaceoffAudio(ffmpegBin, inputPath, faceoffMap.get(idx), minStart, seg.end);
      anchorRawByIdx.set(idx, rawTime);
      lastAnchorByPeriod[pIdx] = rawTime;
    }

    // Estimate raw time for every goal (using same-period faceoff+audio anchor when available)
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
          const est = anchorRawByIdx.get(bestAnchorIdx) + (anchorClock - itemClock) + 30 * (idx - bestAnchorIdx);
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
        const candidates = findGoalCandidatesAudio(ffmpegBin, inputPath, clampedEst, minStart, maxEnd, 3);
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
      goals.push({
        score: g.score,
        scoringSide: g.item.scoringSide,
        team: g.item.team || (g.item.scoringSide === 'left' ? args.leftTeam || 'Home' : args.rightTeam || 'Away'),
        scorer: g.item.scorer || '',
        rawTime: g.chosen.rawTime,
        detectionMethod: g.chosen.method,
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

  return { segments, goals };
}
