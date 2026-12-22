import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  extractBlackbearId,
  extractTtsGameId,
  lookupGameInSiteList,
  mapRawTimeToEdited,
  normalizeIsoDate,
  normalizeYoutubeUrl,
} from './analytics.mjs';

export function extractWatchId(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return s;
  const watchMatch = s.match(/\/watch\/(\d+)/i);
  if (watchMatch) return watchMatch[1];
  const fileMatch = path.basename(s).match(/^(\d+)(?:\.edited)?\.(?:mp4|mkv|mov|ts|json|txt)$/i);
  if (fileMatch) return fileMatch[1];
  return null;
}

export function formatChapterTime(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function generateChaptersFromPlan(plan, chapterLeadSec = 5) {
  const lines = ['00:00 Game Start'];
  const lead = Math.max(0, Number(chapterLeadSec) || 0);
  const transitionSec = Number(plan?.transitionSec) || 0;
  for (const g of plan?.goals || []) {
    if (!g) continue;
    const editedTime = Number.isFinite(Number(g.editedTime))
      ? Number(g.editedTime)
      : mapRawTimeToEdited(g.rawTime, plan?.segments, transitionSec);
    const ts = formatChapterTime(Math.max(0, editedTime - lead));
    const scorerSuffix = g.scorer ? ` - ${g.scorer}` : '';
    lines.push(`${ts} Goal - ${g.team || ''} (${g.score || ''})${scorerSuffix}`.replace(/\s{2,}/g, ' '));
  }
  return lines.join('\n') + '\n';
}

export function parseChaptersText(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(' ');
      return idx === -1 ? { time: '00:00', label: line } : { time: line.slice(0, idx), label: line.slice(idx + 1) };
    });
}

export function formatChaptersLines(chapters) {
  const lines = (chapters || [])
    .map((c) => `${String(c?.time || '00:00').trim()} ${String(c?.label || '').trim()}`.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines.join('\n') + '\n' : '';
}

export function parseProgressFromLine(jobType, rawLine, context = {}) {
  const line = String(rawLine || '').trim();
  if (!line) return null;

  if (jobType === 'download') {
    const dlMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%(.*)/i);
    if (dlMatch) {
      const pct = Math.max(0, Math.min(100, Number(dlMatch[1])));
      const rest = dlMatch[2].replace(/\s+/g, ' ').trim();
      return { pct, phase: 'Downloading stream', detail: rest || `${pct.toFixed(1)}%` };
    }
    if (/Navigating to/i.test(line)) return { pct: 5, phase: 'Opening BlackBear TV', detail: line };
    if (/Detected stream:/i.test(line)) return { pct: 12, phase: 'Stream found', detail: 'Detected video stream' };
    if (/Running yt-dlp|Running ffmpeg/i.test(line)) return { pct: 15, phase: 'Downloading stream', detail: line };
    if (/Done! Saved to:/i.test(line)) return { pct: 100, phase: 'Download complete', detail: line };
    return null;
  }

  if (jobType === 'analyze') {
    if (/Probing video/i.test(line)) return { pct: 10, phase: 'Probing video', detail: line };
    if (/Pass 1|Sampling/i.test(line)) return { pct: 35, phase: 'Scanning scoreboard', detail: line };
    if (/fallback|audio/i.test(line)) return { pct: 50, phase: 'Detecting periods & goals', detail: line };
    if (/Refining|Detecting goals/i.test(line)) return { pct: 75, phase: 'Refining goal timestamps', detail: line };
    if (/Saved analysis plan/i.test(line)) return { pct: 95, phase: 'Saved plan', detail: line };
    if (/Saved YouTube chapters/i.test(line)) return { pct: 100, phase: 'Analysis complete', detail: line };
    return null;
  }

  if (jobType === 'render') {
    const timeMatch = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (timeMatch) {
      const curSec = Number(timeMatch[1]) * 3600 + Number(timeMatch[2]) * 60 + Number(timeMatch[3]);
      const dur = Number(context.expectedDurationSec);
      const speedMatch = line.match(/speed=\s*([^\s]+)/);
      const fpsMatch = line.match(/fps=\s*([^\s]+)/);
      const parts = [`t=${formatChapterTime(curSec)}`];
      if (fpsMatch) parts.push(`${fpsMatch[1]} fps`);
      if (speedMatch) parts.push(`${speedMatch[1]} speed`);
      const pct =
        Number.isFinite(dur) && dur > 0
          ? Math.max(1, Math.min(99, Math.round((curSec / dur) * 100)))
          : null;
      return { pct, phase: 'Rendering edited video', detail: parts.join(' · ') };
    }
    if (/Rendering edited video/i.test(line)) return { pct: 2, phase: 'Rendering edited video', detail: line };
    if (/Done! Edited video/i.test(line)) return { pct: 100, phase: 'Render complete', detail: line };
    return null;
  }

  if (jobType === 'upload') {
    const upMatch = line.match(/Uploading:\s*(\d+)%\s*(?:\(([^)]+)\))?/i);
    if (upMatch) {
      const pct = Math.max(0, Math.min(99, Number(upMatch[1])));
      return { pct, phase: 'Uploading to YouTube', detail: upMatch[2] || `${pct}%` };
    }
    if (/Done!\s*Video URL:\s*(https:\/\/\S+)/i.test(line)) {
      const urlMatch = line.match(/Done!\s*Video URL:\s*(https:\/\/\S+)/i);
      return { pct: 100, phase: 'Upload complete', detail: urlMatch[1], youtubeUrl: urlMatch[1] };
    }
    return null;
  }

  if (jobType === 'highlights') {
    if (/Fetching standings/i.test(line)) return { pct: 5, phase: 'Fetching standings', detail: line };
    if (/Extracting video clips/i.test(line)) return { pct: 10, phase: 'Analyzing video clips', detail: line };
    if (/Writing commentary script/i.test(line)) return { pct: 15, phase: 'Writing commentary script', detail: line };
    const voiceMatch = line.match(/Generating voiceover \((\d+)\/(\d+)\)/i);
    if (voiceMatch) {
      const idx = Number(voiceMatch[1]);
      const total = Math.max(1, Number(voiceMatch[2]));
      const pct = Math.round(20 + (idx / total) * 35);
      return { pct, phase: `Generating voiceover (${idx}/${total})`, detail: line };
    }
    const clipMatch = line.match(/Rendering clip \((\d+)\/(\d+)\)/i);
    if (clipMatch) {
      const idx = Number(clipMatch[1]);
      const total = Math.max(1, Number(clipMatch[2]));
      const pct = Math.round(55 + (idx / total) * 33);
      return { pct, phase: `Rendering clip (${idx}/${total})`, detail: line };
    }
    if (/Stitching/i.test(line)) return { pct: 90, phase: 'Stitching highlight reel', detail: line };
    const timeMatch = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (timeMatch) {
      const curSec = Number(timeMatch[1]) * 3600 + Number(timeMatch[2]) * 60 + Number(timeMatch[3]);
      return { pct: 95, phase: 'Stitching highlight reel', detail: `t=${formatChapterTime(curSec)}` };
    }
    if (/Done! Vertical short:/i.test(line)) return { pct: 100, phase: 'Short ready', detail: line };
    if (/Done! Highlight reel:/i.test(line)) return { pct: 100, phase: 'Highlights ready', detail: line };
    return null;
  }

  if (jobType === 'login' || jobType === 'yt-auth') {
    if (/Log in to blackbearsports\.tv|Sign in to blackbearsports\.tv|Press Enter here/i.test(line)) {
      return { pct: 50, phase: 'Waiting for sign-in', detail: line };
    }
    if (/Existing BlackBear TV session detected/i.test(line)) {
      return { pct: 75, phase: 'Already signed in', detail: line };
    }
    if (/Sign-in detected|Session saved|authorization complete|Saved refresh token/i.test(line)) {
      if (jobType === 'login') return { pct: 95, phase: 'Finishing sign-in', detail: line };
      return { pct: 100, phase: 'Authorization saved', detail: line };
    }
    return null;
  }

  return null;
}

const jsonCache = new Map();
const MAX_JSON_CACHE_ENTRIES = 500;

function readJsonCached(filePath, stat, fallback = null, transform = null) {
  if (!filePath || !stat?.exists) {
    if (filePath) jsonCache.delete(filePath);
    return fallback;
  }
  const cached = jsonCache.get(filePath);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return cached.value;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const value = transform ? transform(parsed) : parsed;
    if (jsonCache.size >= MAX_JSON_CACHE_ENTRIES) {
      jsonCache.delete(jsonCache.keys().next().value);
    }
    jsonCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, value });
    return value;
  } catch {
    return fallback;
  }
}

function statSafe(filePath) {
  try {
    const st = fs.statSync(filePath);
    return { exists: true, size: st.size, sizeMb: Number((st.size / (1024 * 1024)).toFixed(1)), mtimeMs: st.mtimeMs };
  } catch {
    return { exists: false, size: 0, sizeMb: 0, mtimeMs: 0 };
  }
}

const KNOWN_SUFFIX_RE =
  /^([A-Za-z0-9_-]+)\.(edited\.mp4|highlights\.mp4|highlights\.json|highlights\.chapters\.txt|mp4|meta\.json|plan\.json|chapters\.txt|annotations\.json|analytics\.json|analytics\.html|boxscore\.json)$/i;
const V1_EXPORT_FILE_RE = /^(\d+)-([a-z0-9-]+)\.json$/i;

function scanV1Summaries(downloadsDir) {
  const v1All = [];
  if (!downloadsDir || !fs.existsSync(downloadsDir)) return v1All;
  for (const entry of fs.readdirSync(downloadsDir)) {
    if (entry.startsWith('.tmp') || !V1_EXPORT_FILE_RE.test(entry)) continue;
    const fullPath = path.join(downloadsDir, entry);
    const st = statSafe(fullPath);
    const summary = readJsonCached(fullPath, st, null, (parsed) => {
      if (!parsed || parsed.schema !== 'analytics-v1' || !parsed.game) return null;
      const goals = Array.isArray(parsed.goals) ? parsed.goals : [];
      return {
        filename: entry,
        gameNum: parsed.game.num ?? null,
        ttsGameId: parsed.game.ttsGameId ?? null,
        blackbearId: parsed.game.blackbearId ?? null,
        team: parsed.submittedBy?.team || '',
        goalCount: goals.length,
        verifiedCount: goals.filter((g) => g && g.verified === true).length,
        mtimeMs: st.mtimeMs,
      };
    });
    if (summary) v1All.push(summary);
  }
  return v1All;
}

function summarizeReportForCache(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const goals = Array.isArray(parsed.goals) ? parsed.goals : [];
  return {
    game: parsed.game
      ? {
          id: parsed.game.id,
          date: parsed.game.date,
          youtubeUrl: parsed.game.youtubeUrl,
          boxscoreUrl: parsed.game.boxscoreUrl,
        }
      : null,
    boxscore: parsed.boxscore
      ? {
          away: { teamName: parsed.boxscore.away?.teamName },
          home: { teamName: parsed.boxscore.home?.teamName },
        }
      : null,
    goalCount: goals.length,
    verifiedCount: goals.filter((g) => g && g.verified === true).length,
  };
}

function countAnnotatedGoals(parsed) {
  if (!parsed || typeof parsed !== 'object') return 0;
  let count = 0;
  for (const k of Object.keys(parsed)) {
    if (Number.isFinite(Number(parsed[k]?.shotTime))) count++;
  }
  return count;
}

function buildGameSummary({ id, downloadsDir, siteGames, v1All }) {
  const rawStat = statSafe(path.join(downloadsDir, `${id}.mp4`));
  const editedStat = statSafe(path.join(downloadsDir, `${id}.edited.mp4`));
  const metaPath = path.join(downloadsDir, `${id}.meta.json`);
  const planPath = path.join(downloadsDir, `${id}.plan.json`);
  const chapStat = statSafe(path.join(downloadsDir, `${id}.chapters.txt`));
  const annPath = path.join(downloadsDir, `${id}.annotations.json`);
  const aJsonPath = path.join(downloadsDir, `${id}.analytics.json`);
  const metaStat = statSafe(metaPath);
  const planStat = statSafe(planPath);
  const annStat = statSafe(annPath);
  const aJsonStat = statSafe(aJsonPath);
  const aHtmlStat = statSafe(path.join(downloadsDir, `${id}.analytics.html`));
  const boxStat = statSafe(path.join(downloadsDir, `${id}.boxscore.json`));
  const hlJsonStat = statSafe(path.join(downloadsDir, `${id}.highlights.json`));
  const hlVidStat = statSafe(path.join(downloadsDir, `${id}.highlights.mp4`));
  const hlChapStat = statSafe(path.join(downloadsDir, `${id}.highlights.chapters.txt`));

  if (
    !rawStat.exists &&
    !editedStat.exists &&
    !metaStat.exists &&
    !planStat.exists &&
    !chapStat.exists &&
    !annStat.exists &&
    !aJsonStat.exists &&
    !aHtmlStat.exists &&
    !boxStat.exists &&
    !hlJsonStat.exists &&
    !hlVidStat.exists
  ) {
    return null;
  }

  const meta = readJsonCached(metaPath, metaStat, {});
  const plan = readJsonCached(planPath, planStat, null);
  const annotatedGoals = readJsonCached(annPath, annStat, 0, countAnnotatedGoals);
  const report = readJsonCached(aJsonPath, aJsonStat, null, summarizeReportForCache);

  const ttsGameId = extractTtsGameId({ meta, report });
  const blackbearId =
    extractBlackbearId({ meta, plan, report: report || { game: { id } } }) ?? (/^\d+$/.test(id) ? Number(id) : null);

  let siteMatch = null;
  if (siteGames && Array.isArray(siteGames.games) && siteGames.schema === 'games-v1') {
    try {
      siteMatch = lookupGameInSiteList(siteGames, { ttsGameId, blackbearId });
    } catch {}
  }

  const leagueGameNum = siteMatch?.game?.num ?? null;
  const season = siteMatch?.season ?? null;

  const v1Files = (v1All || []).filter(
    (f) =>
      (leagueGameNum !== null && f.gameNum === leagueGameNum) ||
      (blackbearId !== null && f.blackbearId === blackbearId) ||
      (ttsGameId !== null && f.ttsGameId === ttsGameId)
  );

  const youtubeUrl = normalizeYoutubeUrl(meta?.youtubeUrl || meta?.youtubeVideoId || report?.game?.youtubeUrl || '');
  const highlightsYoutubeUrl = normalizeYoutubeUrl(meta?.highlightsYoutubeUrl || meta?.highlightsYoutubeVideoId || '');
  const rawDate = siteMatch?.game?.date || plan?.date || meta?.date || report?.game?.date || '';
  const date = normalizeIsoDate(rawDate) || rawDate;
  const away = siteMatch?.game?.away || meta?.rightTeam || report?.boxscore?.away?.teamName || '';
  const home = siteMatch?.game?.home || meta?.leftTeam || report?.boxscore?.home?.teamName || '';
  const teams = away && home ? `${away} vs ${home}` : plan?.teams || meta?.teams || `Game ${id}`;

  const planGoals = Array.isArray(plan?.goals) ? plan.goals.length : 0;
  const analyzedGoals = report?.goalCount || 0;
  const verifiedGoals = report?.verifiedCount || 0;

  const steps = {
    download: rawStat.exists || editedStat.exists,
    analyze: planStat.exists,
    render: editedStat.exists,
    upload: Boolean(youtubeUrl),
    analytics: aJsonStat.exists && aHtmlStat.exists,
    export: v1Files.length > 0,
  };

  let nextStep = 'download';
  if (!steps.download) nextStep = 'download';
  else if (!steps.render) nextStep = 'process';
  else if (!steps.upload) nextStep = 'upload';
  else if (!steps.analytics && !steps.export) nextStep = 'analytics';
  else if (!steps.export) nextStep = 'export';
  else nextStep = 'done';

  const updatedAtMs = Math.max(
    rawStat.mtimeMs,
    editedStat.mtimeMs,
    metaStat.mtimeMs,
    planStat.mtimeMs,
    chapStat.mtimeMs,
    annStat.mtimeMs,
    aJsonStat.mtimeMs,
    aHtmlStat.mtimeMs,
    hlJsonStat.mtimeMs,
    hlVidStat.mtimeMs,
    ...v1Files.map((f) => f.mtimeMs)
  );

  return {
    id,
    date,
    teams,
    away,
    home,
    location: meta?.location || '',
    watchUrl: meta?.watchUrl || '',
    scoringSummary: Array.isArray(meta?.scoringSummary) ? meta.scoringSummary : [],
    leagueGameNum,
    season,
    ttsGameId,
    blackbearId,
    youtubeUrl,
    highlightsYoutubeUrl,
    files: {
      raw: rawStat,
      edited: editedStat,
      meta: metaStat.exists,
      plan: planStat.exists,
      chapters: chapStat.exists,
      annotations: annStat.exists,
      analyticsJson: aJsonStat.exists,
      analyticsHtml: aHtmlStat.exists,
      highlightsJson: hlJsonStat.exists,
      highlightsVideo: hlVidStat,
      highlightsChapters: hlChapStat.exists,
      v1Files,
    },
    counts: {
      planGoals,
      annotatedGoals,
      analyzedGoals,
      verifiedGoals,
    },
    steps,
    nextStep,
    updatedAtMs,
  };
}

export function scanSingleGame({ id, downloadsDir, siteGames = null }) {
  if (!id || !downloadsDir || !fs.existsSync(downloadsDir)) return null;
  const v1All = scanV1Summaries(downloadsDir);
  return buildGameSummary({ id, downloadsDir, siteGames, v1All });
}

export function scanGames({ downloadsDir, siteGames = null }) {
  const ids = new Set();
  const v1All = scanV1Summaries(downloadsDir);

  if (downloadsDir && fs.existsSync(downloadsDir)) {
    for (const entry of fs.readdirSync(downloadsDir)) {
      if (entry.startsWith('.tmp') || V1_EXPORT_FILE_RE.test(entry)) continue;
      const m = entry.match(KNOWN_SUFFIX_RE);
      if (m) ids.add(m[1]);
    }
  }

  const localTtsSet = new Set();
  const localBbSet = new Set();
  const games = [];

  for (const id of ids) {
    const summary = buildGameSummary({ id, downloadsDir, siteGames, v1All });
    if (!summary) continue;
    if (summary.ttsGameId) localTtsSet.add(Number(summary.ttsGameId));
    if (summary.blackbearId) localBbSet.add(Number(summary.blackbearId));
    games.push(summary);
  }

  games.sort((a, b) => {
    const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dCmp !== 0) return dCmp;
    return b.updatedAtMs - a.updatedAtMs || String(b.id).localeCompare(String(a.id));
  });

  const availableFromSite = [];
  if (siteGames && Array.isArray(siteGames.games)) {
    for (const sg of siteGames.games) {
      if (!sg || sg.blackbearId == null) continue;
      if (localBbSet.has(Number(sg.blackbearId))) continue;
      if (sg.ttsGameId != null && localTtsSet.has(Number(sg.ttsGameId))) continue;
      availableFromSite.push({
        num: sg.num,
        season: siteGames.season ?? null,
        date: sg.date || '',
        away: sg.away || '',
        home: sg.home || '',
        ttsGameId: sg.ttsGameId ?? null,
        blackbearId: Number(sg.blackbearId),
        watchUrl: `https://blackbearsports.tv/watch/${sg.blackbearId}`,
      });
    }
    availableFromSite.sort((a, b) => (b.num || 0) - (a.num || 0));
  }

  return {
    games,
    availableFromSite,
  };
}

function killProcessTree(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === 'win32' && proc.pid) {
    try {
      const killer = spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
      killer.on('error', () => {
        try { proc.kill('SIGTERM'); } catch {}
      });
      return;
    } catch {}
  }
  if (process.platform !== 'win32' && proc.pid) {
    try {
      process.kill(-proc.pid, 'SIGTERM');
      return;
    } catch {}
  }
  try {
    proc.kill('SIGTERM');
  } catch {}
}

export class JobManager {
  constructor() {
    this.active = null;
    this.history = [];
    this.listeners = new Set();
    this._procs = new Map();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(eventName, data) {
    for (const fn of this.listeners) {
      try {
        fn(eventName, data);
      } catch {}
    }
  }

  serializeJob(job) {
    if (!job) return null;
    return {
      id: job.id,
      type: job.type,
      gameId: job.gameId || null,
      label: job.label,
      status: job.status,
      allowStdin: Boolean(job.allowStdin),
      startedAt: job.startedAt,
      endedAt: job.endedAt || null,
      exitCode: job.exitCode ?? null,
      pct: job.pct ?? null,
      phase: job.phase || '',
      detail: job.detail || '',
      youtubeUrl: job.youtubeUrl || '',
      error: job.error || '',
      logs: job.logs || [],
    };
  }

  getSnapshot() {
    return {
      activeJob: this.serializeJob(this.active),
      recentJobs: this.history.slice(0, 10).map((j) => this.serializeJob(j)),
    };
  }

  assertIdle() {
    if (this.active && (this.active.status === 'running' || this.active.status === 'cancelling')) {
      const err = new Error(`Another task (${this.active.label}) is already running.`);
      err.statusCode = 409;
      throw err;
    }
  }

  start({ type, gameId = null, label, scriptPath, args = [], cwd, allowStdin = false, progressContext = {}, onComplete = null }) {
    this.assertIdle();

    const jobId = crypto.randomBytes(6).toString('hex');
    const job = {
      id: jobId,
      type,
      gameId,
      label,
      status: 'running',
      allowStdin,
      startedAt: new Date().toISOString(),
      endedAt: null,
      exitCode: null,
      pct: type === 'login' || type === 'yt-auth' ? null : 0,
      phase: 'Starting...',
      detail: '',
      youtubeUrl: '',
      error: '',
      logs: [],
    };
    this.active = job;

    const proc = spawn(process.execPath, [scriptPath, ...args], {
      cwd,
      stdio: [allowStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    // The browser may already have closed when Studio sends the final Enter.
    proc.stdin?.on('error', err => {
      if (err.code !== 'EPIPE' && err.code !== 'ECONNRESET') job.error = err.message;
    });
    this._procs.set(jobId, proc);

    this.emit('job-started', this.serializeJob(job));

    let lastProgressEmitMs = 0;
    let lastProgressPhase = '';

    const appendLine = (streamName, line) => {
      const cleaned = line.replace(/\u001b\[[0-9;]*m/g, '').trimEnd();
      if (!cleaned) return;
      job.logs.push(cleaned);
      if (job.logs.length > 400) job.logs.shift();
      this.emit('job-log', { jobId, gameId, stream: streamName, line: cleaned });

      const prog = parseProgressFromLine(type, cleaned, progressContext);
      if (prog) {
        // A final log line can precede output cleanup or a non-zero exit.
        if (prog.pct != null) job.pct = Math.min(99, prog.pct);
        if (prog.pct === 100) job.phase = 'Finishing up';
        else if (prog.phase) job.phase = prog.phase;
        if (prog.detail) job.detail = prog.detail;
        if (prog.youtubeUrl) job.youtubeUrl = prog.youtubeUrl;
        const now = Date.now();
        if (
          now - lastProgressEmitMs >= 200 ||
          prog.pct === 100 ||
          prog.phase !== lastProgressPhase ||
          prog.youtubeUrl
        ) {
          lastProgressEmitMs = now;
          lastProgressPhase = prog.phase || '';
          this.emit('job-progress', {
            jobId,
            gameId,
            pct: job.pct,
            phase: job.phase,
            detail: job.detail,
            youtubeUrl: job.youtubeUrl,
          });
        }
      }
    };

    const buffers = { stdout: '', stderr: '' };
    const handleChunk = (streamName, chunk) => {
      buffers[streamName] += chunk.toString('utf8');
      const parts = buffers[streamName].split(/\r?\n|\r/);
      buffers[streamName] = parts.pop() || '';
      for (const p of parts) appendLine(streamName, p);
    };

    proc.stdout?.on('data', (c) => handleChunk('stdout', c));
    proc.stderr?.on('data', (c) => handleChunk('stderr', c));

    proc.on('error', (err) => {
      job.error = err.message;
      appendLine('stderr', `Process error: ${err.message}`);
    });

    proc.on('close', async (code) => {
      if (buffers.stdout) appendLine('stdout', buffers.stdout);
      if (buffers.stderr) appendLine('stderr', buffers.stderr);
      this._procs.delete(jobId);

      // Keep the active snapshot running until the output is committed.
      if (onComplete && this.active?.id === jobId) this.active = { ...job };
      job.endedAt = new Date().toISOString();
      job.exitCode = code;
      if (job.status === 'cancelling') {
        job.status = 'cancelled';
        job.phase = 'Cancelled';
      } else if (code === 0) {
        job.status = 'succeeded';
        job.pct = 100;
        if (job.type === 'login') job.phase = 'Session saved';
        else job.phase = 'Complete';
      } else {
        job.status = 'failed';
        job.phase = `Failed (exit ${code})`;
        if (!job.error) {
          const lastLines = job.logs.slice(-3).join(' | ');
          job.error = lastLines || `Process exited with code ${code}`;
        }
      }

      if (onComplete) {
        try {
          await onComplete(job);
        } catch (err) {
          job.error = err.message;
          job.phase = 'Could not save final video';
          job.pct = 99;
          job.status = 'failed';
        }
        job.endedAt = new Date().toISOString();
      }
      if (this.active?.id === jobId) {
        this.active = null;
      }
      this.history.unshift(job);
      if (this.history.length > 20) this.history.pop();

      this.emit('job-finished', this.serializeJob(job));
    });

    return this.serializeJob(job);
  }

  cancel(jobId) {
    const targetId = jobId || this.active?.id;
    const proc = targetId ? this._procs.get(targetId) : null;
    if (!proc || !this.active || this.active.id !== targetId) {
      return false;
    }
    this.active.status = 'cancelling';
    this.active.phase = 'Cancelling...';
    killProcessTree(proc);
    return true;
  }

  sendInput(jobId, data = '\n') {
    const targetId = jobId || this.active?.id;
    const proc = targetId ? this._procs.get(targetId) : null;
    if (!proc?.stdin?.writable || proc.stdin.destroyed || proc.stdin.writableEnded) {
      return false;
    }
    if (this.active?.type === 'login') {
      // Login has one prompt. Deliver the answer and EOF together.
      this.active.allowStdin = false;
      this.active.phase = 'Saving session';
      this.emit('job-progress', { jobId: targetId, phase: this.active.phase, allowStdin: false });
      proc.stdin.end(String(data));
    } else {
      proc.stdin.write(String(data));
    }
    return true;
  }

  disposeAll() {
    for (const proc of this._procs.values()) {
      killProcessTree(proc);
    }
    this._procs.clear();
    this.active = null;
  }
}
