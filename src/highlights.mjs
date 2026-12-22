import fs from 'node:fs';
import { autoSyncEnabled, broadcastFilters, digest, goalCallTiming, mediaSignature, normalizeReplayFraming, personalities, pruneClipCache, scriptSignature, writeFileAtomically } from './highlight-production.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  detectHardwareVideoEncoder,
  hasDrawtextFilter,
  probeVideo,
  resolveBinary,
  resolveDrawtextFontOption,
  runCommand,
  tryResolveBinary,
} from './ffmpeg.mjs';
import { getVideoEncoderArgs } from './process.mjs';
import { loadEnvFile, readConfiguredAiProviders } from './ai-providers.mjs';
import { mapRawTimeToEdited, DEFAULT_SITE_URL, getDefaultTeamName, getSiteUrl, normalizeIsoDate, normalizeSiteUrl } from './analytics.mjs';
import { normalizeLeagueTeamName } from './teams.mjs';
import { getDataDir, getVideosDir } from './paths.mjs';

export const DEFAULT_HIGHLIGHT_SETTINGS = {
  broadcastGraphics: false,
  personality: 'broadcast',
  clipLeadSec: 8,
  clipTailSec: 5,
  introClipSec: 12,
  intermissionCardSec: 8,
  outroClipSec: 10,
  includeBookendClips: null, // null = auto (false when commentaryMode === 'none', true otherwise)
  transitionSec: 0.6,
  replayEnabled: true,
  replayLeadSec: 2.5,
  replayTailSec: 1.5,
  replaySpeed: 0.5,
  replayBadge: true,
  replayStinger: true,
  sirenEnabled: true,
  sirenFile: '',
  sirenVolume: 0.55,
  hornSmartDuck: true,
  rinkAudioDuck: 0.28,
  defaultGoalCommOffsetSec: -1.5,
  defaultMomentCommOffsetSec: -0.5,
  voiceProvider: 'gemini',
  analyzeClipsWithAi: true,
  commentaryMode: 'duo', // 'duo' | 'solo' | 'none'
  playByPlayVoice: 'Fenrir',
  colorVoice: 'Charon',
  scriptModel: 'gemini-4-hydrogen',
  ttsModel: 'gemini-3.8-flash-tts',
  upscale: '',
};

export const MOMENT_TYPES = ['goal', 'save', 'shot', 'penalty', 'hit', 'chance', 'other'];

export const MOMENT_TYPE_LABELS = {
  goal: 'GOAL',
  save: 'SAVE',
  shot: 'SHOT ON NET',
  penalty: 'PENALTY',
  hit: 'BIG HIT',
  chance: 'SCORING CHANCE',
  other: 'HIGHLIGHT',
};

export const TTS_VOICE_PRESETS = {
  playByPlay: ['Fenrir', 'Puck', 'Orus', 'Sadachbia', 'Zephyr', 'Iapetus'],
  color: ['Charon', 'Algenib', 'Sadaltager', 'Gacrux', 'Kore', 'Schedar'],
};

const UPSCALE_DIMENSIONS = {
  '1080p': { width: 1920, height: 1080 },
  '1440p': { width: 2560, height: 1440 },
  '2160p': { width: 3840, height: 2160 },
  '4k': { width: 3840, height: 2160 },
};

const USAGE_TEXT =
  'Usage: npm run highlights -- <watchId|video.mp4> [options]\n\n' +
  'Modes:\n' +
  '  --init                           Create or sync <id>.highlights.json without rendering\n' +
  '  --script-only                    Generate commentary script into <id>.highlights.json\n' +
  '  --render-only                    Render <id>.highlights.mp4 from existing <id>.highlights.json\n\n' +
  'Options:\n' +
  '  --our-team <name>                Your team name (triggers goal siren; defaults to TEAM_NAME)\n' +
  '  --intro-context <text>           Pre-game standings / storyline text for the broadcast intro\n' +
  '  --mode <duo|solo|none>           Commentary style (default: duo)\n' +
  '  --bookends                       Include intro, period-end, and outro clips\n' +
  '  --no-bookends                    Skip intro, period-end, and outro clips (moments only)\n' +
  '  --no-replay                      Disable slow-motion replays on goals\n' +
  '  --replay-lead <sec>              Seconds before moment for slow-mo replay (default: 2.5)\n' +
  '  --replay-tail <sec>              Seconds after moment for slow-mo replay (default: 1.5)\n' +
  '  --replay-speed <num>             Replay playback speed 0.25..1.0 (default: 0.5)\n' +
  '  --no-replay-badge                Hide subtle corner REPLAY pill on slow-mo segments\n' +
  '  --no-replay-stinger              Disable subtle broadcast whoosh entering slow-mo replay\n' +
  '  --gemini-vision                 Enable Gemini clip analysis during script generation\n' +
  '  --voice <gemini|none>           Synthesize commentary with Gemini or keep rink audio only\n' +
  '  --no-video-analysis              Skip attaching low-fps video clips during AI script generation\n' +
  '  --design-voices                  Design custom NHL-style Gemini TTS voices before rendering\n' +
  '  --no-siren                       Disable the goal horn on your team\'s goals\n' +
  '  --siren-file <path>              Custom goal horn/siren audio file (.wav/.mp3)\n' +
  '  --upscale <1080p|1440p|4k>       Upscale highlight output resolution\n' +
  '  --graphics | --no-graphics      Show or hide lower thirds and score graphics\n' +
  '  --personality <name>            broadcast, hometown, beer, roast, documentary or hype\n' +
  '  --preview <momentId>            Render a single composed clip, reusing the full reel cache\n' +
  '  --short <momentId>               Export a single moment as a 9:16 vertical Short MP4\n' +
  '  --chapters-out <path>            Write YouTube chapters .txt to a custom path\n' +
  '  --out <path>                     Custom output .mp4 path\n' +
  '  --keep-temp                      Keep intermediate clips in .tmp-highlights\n' +
  '  --no-hwaccel                     Force software libx264 encoding\n' +
  '  -h, --help                       Show this help message';

function readJsonSafe(filePath, fallback = null) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function formatClockSec(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function toSpokenTeamName(name) {
  const s = String(name || '').trim();
  if (!s) return '';
  return s.replace(/\bsk8\s*balls\b/gi, 'Skateballs');
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeHighlightSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = ['duo', 'solo', 'none'].includes(src.commentaryMode) ? src.commentaryMode : DEFAULT_HIGHLIGHT_SETTINGS.commentaryMode;
  const includeBookendClips = typeof src.includeBookendClips === 'boolean' ? src.includeBookendClips : mode !== 'none';
  const rawUpscale = String(src.upscale || '').trim().toLowerCase();
  const upscale = ['1080p', '1440p', '2160p', '4k'].includes(rawUpscale) ? rawUpscale : '';
  // Preserve the opt-out when opening a project saved by the local writer.
  const usedLocalWriter = ['local', 'ollama'].includes(src.scriptProvider);
  return {
    broadcastGraphics: src.broadcastGraphics === true,
    personality: Object.hasOwn(personalities, src.personality) ? src.personality : 'broadcast',
    clipLeadSec: clampNum(src.clipLeadSec, 2, 25, DEFAULT_HIGHLIGHT_SETTINGS.clipLeadSec),
    clipTailSec: clampNum(src.clipTailSec, 1, 20, DEFAULT_HIGHLIGHT_SETTINGS.clipTailSec),
    introClipSec: clampNum(src.introClipSec, 4, 45, DEFAULT_HIGHLIGHT_SETTINGS.introClipSec),
    intermissionCardSec: clampNum(src.intermissionCardSec, 3, 35, DEFAULT_HIGHLIGHT_SETTINGS.intermissionCardSec),
    outroClipSec: clampNum(src.outroClipSec, 4, 45, DEFAULT_HIGHLIGHT_SETTINGS.outroClipSec),
    includeBookendClips,
    transitionSec: clampNum(src.transitionSec, 0, 2, DEFAULT_HIGHLIGHT_SETTINGS.transitionSec),
    replayEnabled: src.replayEnabled !== false,
    replayLeadSec: clampNum(src.replayLeadSec, 0.5, 10, DEFAULT_HIGHLIGHT_SETTINGS.replayLeadSec),
    replayTailSec: clampNum(src.replayTailSec, 0.5, 10, DEFAULT_HIGHLIGHT_SETTINGS.replayTailSec),
    replaySpeed: clampNum(src.replaySpeed, 0.25, 1.0, DEFAULT_HIGHLIGHT_SETTINGS.replaySpeed),
    replayBadge: src.replayBadge !== false,
    replayStinger: src.replayStinger !== false,
    sirenEnabled: src.sirenEnabled !== false,
    sirenFile: typeof src.sirenFile === 'string' ? src.sirenFile.trim() : '',
    sirenVolume: clampNum(src.sirenVolume, 0.05, 1.5, DEFAULT_HIGHLIGHT_SETTINGS.sirenVolume),
    hornSmartDuck: src.hornSmartDuck !== false,
    rinkAudioDuck: clampNum(src.rinkAudioDuck, 0.05, 1.0, DEFAULT_HIGHLIGHT_SETTINGS.rinkAudioDuck),
    defaultGoalCommOffsetSec: clampNum(src.defaultGoalCommOffsetSec, -6, 4, DEFAULT_HIGHLIGHT_SETTINGS.defaultGoalCommOffsetSec),
    defaultMomentCommOffsetSec: clampNum(src.defaultMomentCommOffsetSec, -6, 4, DEFAULT_HIGHLIGHT_SETTINGS.defaultMomentCommOffsetSec),
    voiceProvider: src.voiceProvider === 'none' || (usedLocalWriter && src.voiceProvider !== 'gemini')
      ? 'none' : 'gemini',
    analyzeClipsWithAi: !usedLocalWriter && src.analyzeClipsWithAi !== false,
    commentaryMode: mode,
    playByPlayVoice: String(src.playByPlayVoice || DEFAULT_HIGHLIGHT_SETTINGS.playByPlayVoice).trim() || DEFAULT_HIGHLIGHT_SETTINGS.playByPlayVoice,
    colorVoice: String(src.colorVoice || DEFAULT_HIGHLIGHT_SETTINGS.colorVoice).trim() || DEFAULT_HIGHLIGHT_SETTINGS.colorVoice,
    scriptModel: String(src.scriptModel || DEFAULT_HIGHLIGHT_SETTINGS.scriptModel).trim() || DEFAULT_HIGHLIGHT_SETTINGS.scriptModel,
    ttsModel: String(src.ttsModel || DEFAULT_HIGHLIGHT_SETTINGS.ttsModel).trim() || DEFAULT_HIGHLIGHT_SETTINGS.ttsModel,
    upscale,
  };
}

export function resolveGameTeams(plan = null, meta = null, boxscore = null, teamOverride = null) {
  const parseFromTeamsString = (str) => {
    const m = String(str || '').match(/^(.+?)\s+vs\.?\s+(.+)$/i);
    return m ? { away: m[1].trim(), home: m[2].trim() } : { away: '', home: '' };
  };
  const fromPlan = parseFromTeamsString(plan?.teams || meta?.teams);
  const awayTeam = normalizeLeagueTeamName(boxscore?.away?.teamName || meta?.rightTeam || fromPlan.away || 'Away');
  const homeTeam = normalizeLeagueTeamName(boxscore?.home?.teamName || meta?.leftTeam || fromPlan.home || 'Home');

  const candidateOur = normalizeLeagueTeamName(teamOverride || getDefaultTeamName() || '');
  let ourTeam = '';
  if (candidateOur) {
    if (candidateOur.toLowerCase() === awayTeam.toLowerCase()) ourTeam = awayTeam;
    else if (candidateOur.toLowerCase() === homeTeam.toLowerCase()) ourTeam = homeTeam;
    else ourTeam = candidateOur;
  }

  let opponentTeam = '';
  if (ourTeam) {
    if (ourTeam.toLowerCase() === awayTeam.toLowerCase()) opponentTeam = homeTeam;
    else if (ourTeam.toLowerCase() === homeTeam.toLowerCase()) opponentTeam = awayTeam;
    else opponentTeam = awayTeam !== 'Away' ? awayTeam : homeTeam;
  }

  return { awayTeam, homeTeam, ourTeam, opponentTeam };
}

function findGoalPeriod(rawTime, segments = [], summaryItem = null) {
  const t = Number(rawTime);
  if (Array.isArray(segments) && segments.length > 0 && Number.isFinite(t)) {
    for (let i = 0; i < segments.length; i++) {
      const s = Number(segments[i]?.start);
      const e = Number(segments[i]?.end);
      if (t >= s - 2 && t <= e + 2) return i + 1;
    }
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < segments.length; i++) {
      const mid = (Number(segments[i]?.start) + Number(segments[i]?.end)) / 2;
      const dist = Math.abs(t - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx + 1;
  }
  const p = Number(summaryItem?.period);
  return Number.isInteger(p) && p > 0 ? p : 1;
}

function matchGoalSummaryItem(goal, idx, scoringSummary = []) {
  if (!Array.isArray(scoringSummary) || scoringSummary.length === 0) return null;
  if (scoringSummary.length > idx) {
    const candidate = scoringSummary[idx];
    const candTeam = normalizeLeagueTeamName(candidate?.team || '');
    const goalTeam = normalizeLeagueTeamName(goal?.team || '');
    if ((!goalTeam || !candTeam || candTeam === goalTeam) &&
        (!goal.scorer || !candidate?.scorer || goal.scorer.trim().toLowerCase() === candidate.scorer.trim().toLowerCase())) {
      return candidate;
    }
  }
  return (
    scoringSummary.find(
      (s) =>
        s &&
        goal?.scorer &&
        String(s.scorer || '').trim().toLowerCase() === String(goal.scorer || '').trim().toLowerCase()
    ) || null
  );
}

function parseScorePair(scoreStr) {
  const m = String(scoreStr || '').match(/(\d+)\s*[-:]\s*(\d+)/);
  if (!m) return null;
  return { left: Number(m[1]), right: Number(m[2]) };
}

function determineGoalSides(plan, meta, boxscore, awayTeam, homeTeam) {
  const goals = Array.isArray(plan?.goals) ? plan.goals : [];
  let homeSide = null;
  let awaySide = null;

  if (meta?.leftTeam && normalizeLeagueTeamName(meta.leftTeam) === homeTeam) homeSide = 'left';
  if (meta?.rightTeam && normalizeLeagueTeamName(meta.rightTeam) === awayTeam) awaySide = 'right';
  if (!homeSide && meta?.rightTeam && normalizeLeagueTeamName(meta.rightTeam) === homeTeam) homeSide = 'right';
  if (!awaySide && meta?.leftTeam && normalizeLeagueTeamName(meta.leftTeam) === awayTeam) awaySide = 'left';

  for (const g of goals) {
    const gt = normalizeLeagueTeamName(g?.team || '');
    if (!gt || !g?.scoringSide) continue;
    if (gt === homeTeam && !homeSide) homeSide = g.scoringSide;
    if (gt === awayTeam && !awaySide) awaySide = g.scoringSide;
  }

  if (!homeSide && awaySide) homeSide = awaySide === 'left' ? 'right' : 'left';
  if (!awaySide && homeSide) awaySide = homeSide === 'left' ? 'right' : 'left';
  if (!homeSide) homeSide = 'left';
  if (!awaySide) awaySide = 'right';
  return { homeSide, awaySide };
}

export function buildInitialHighlightsProject({
  id = '',
  plan = {},
  meta = null,
  boxscore = null,
  teamOverride = null,
  introContext = '',
  settings = {},
} = {}) {
  const normalizedSettings = normalizeHighlightSettings(settings);
  const { awayTeam, homeTeam, ourTeam } = resolveGameTeams(plan, meta, boxscore, teamOverride);
  const segments = Array.isArray(plan?.segments) ? plan.segments : [];
  const goals = Array.isArray(plan?.goals) ? plan.goals : [];
  const scoringSummary = Array.isArray(meta?.scoringSummary) ? meta.scoringSummary : [];

  const moments = goals.map((g, idx) => {
    const summary = matchGoalSummaryItem(g, idx, scoringSummary);
    const period = findGoalPeriod(g.rawTime, segments, summary);
    const team = normalizeLeagueTeamName(g.team || summary?.team || '');
    const scorer = String(g.scorer || summary?.scorer || '').trim();
    const jersey = String(summary?.jersey || g.jersey || '').trim();
    const goalType = String(g.goalType || summary?.goalType || '').trim();
    const clockTime = String(summary?.clockTime || '').trim();
    const isOurs = Boolean(ourTeam && team && team.toLowerCase() === ourTeam.toLowerCase());
    return {
      id: `goal-${idx + 1}`,
      source: 'plan',
      type: 'goal',
      included: true,
      rawTime: Number(g.rawTime) || 0,
      period,
      team,
      scoringSide: g.scoringSide || summary?.scoringSide || '',
      score: g.score || '',
      planPlayer: scorer,
      player: scorer,
      jersey,
      goalType,
      clockTime,
      note: goalType ? `${goalType} goal` : '',
      leadSec: normalizedSettings.clipLeadSec,
      tailSec: normalizedSettings.clipTailSec,
      commOffsetSec: normalizedSettings.defaultGoalCommOffsetSec,
      siren: isOurs,
      replay: normalizedSettings.replayEnabled,
    };
  });

  return {
    version: 1,
    gameId: String(id || ''),
    date: normalizeIsoDate(plan?.date || meta?.date || '') || plan?.date || meta?.date || '',
    teams: plan?.teams || meta?.teams || `${awayTeam} vs ${homeTeam}`,
    awayTeam,
    homeTeam,
    ourTeam,
    introContext: String(introContext || '').trim(),
    settings: normalizedSettings,
    moments,
    script: {
      generatedAt: null,
      provider: '',
      model: '',
      segments: [],
    },
    updatedAt: new Date().toISOString(),
  };
}

export function syncMomentsFromPlan(existingProject, plan = {}, meta = null, boxscore = null) {
  const base = existingProject && typeof existingProject === 'object' ? existingProject : {};
  const settings = normalizeHighlightSettings(base.settings);
  const { awayTeam, homeTeam } = resolveGameTeams(plan, meta, boxscore, base.ourTeam);
  const ourTeam = normalizeLeagueTeamName(base.ourTeam || getDefaultTeamName() || '') || base.ourTeam || '';
  const segments = Array.isArray(plan?.segments) ? plan.segments : [];
  const goals = Array.isArray(plan?.goals) ? plan.goals : [];
  const scoringSummary = Array.isArray(meta?.scoringSummary) ? meta.scoringSummary : [];

  const prevMoments = Array.isArray(base.moments)
    ? base.moments.filter(m => m && typeof m === 'object').map(normalizeReplayFraming) : [];
  const summaryByGoal = new Map(goals.map((goal, i) => [goal, matchGoalSummaryItem(goal, i, scoringSummary)]));
  const goalTeam = goal => normalizeLeagueTeamName(goal.team || summaryByGoal.get(goal)?.team || '');
  const goalScorer = goal => String(goal.scorer || summaryByGoal.get(goal)?.scorer || '').trim();
  // Reserve exact timestamps before considering small corrections. Never match by list position.
  const originalTimeline = new Map(buildHighlightTimeline(base, plan, meta, boxscore).map(item => [item.id, item]));
  const available = new Set(prevMoments.filter(m => m?.source === 'plan'));
  const matches = new Map();
  for (const exact of [true, false]) {
    for (const goal of goals) {
      if (matches.has(goal)) continue;
      const candidates = [...available].filter(m => exact
        ? Number(m.rawTime) === Number(goal.rawTime)
        : Math.abs(m.rawTime - goal.rawTime) <= 6 &&
          toSpokenTeamName(normalizeLeagueTeamName(m.team || '')).toLowerCase() === toSpokenTeamName(goalTeam(goal)).toLowerCase() &&
          String(m.planPlayer || m.player || '').trim().toLowerCase() === goalScorer(goal).toLowerCase());
      if (candidates.length !== 1) continue;
      matches.set(goal, candidates[0]);
      available.delete(candidates[0]);
    }
  }
  const removedIds = new Set([...available].map(m => m.id));
  const usedIds = new Set([...prevMoments, ...(base.script?.segments || [])].map(m => m.id));
  let nextId = 1;
  const manualMoments = prevMoments.filter((m) => m && m.source !== 'plan');

  const syncedPlanMoments = goals.map((g) => {
    const prev = matches.get(g);
    while (usedIds.has('goal-' + nextId)) nextId++;
    const id = prev?.id || 'goal-' + nextId++;
    usedIds.add(id);
    const summary = summaryByGoal.get(g);
    const period = findGoalPeriod(g.rawTime, segments, summary);
    const team = goalTeam(g);
    const scorer = goalScorer(g);
    const jersey = String(summary?.jersey || g.jersey || '').trim();
    const goalType = String(g.goalType || summary?.goalType || '').trim();
    const clockTime = String(summary?.clockTime || '').trim();
    const isOurs = Boolean(ourTeam && team && team.toLowerCase() === ourTeam.toLowerCase());
    return {
      ...prev,
      id,
      source: 'plan',
      type: 'goal',
      included: prev ? prev.included !== false : true,
      rawTime: Number(g.rawTime) || 0,
      period,
      team,
      scoringSide: g.scoringSide || summary?.scoringSide || '',
      score: g.score || '',
      planPlayer: scorer,
      player: prev?.player && prev.player !== (prev.planPlayer ?? scorer) ? prev.player : scorer,
      jersey: prev?.jersey || jersey,
      goalType: prev?.goalType || goalType,
      clockTime: prev?.clockTime || clockTime,
      note: prev?.note ?? (goalType ? `${goalType} goal` : ''),
      leadSec: clampNum(prev?.leadSec, 2, 25, settings.clipLeadSec),
      tailSec: clampNum(prev?.tailSec, 1, 20, settings.clipTailSec),
      commOffsetSec: Number.isFinite(Number(prev?.commOffsetSec))
        ? clampNum(prev.commOffsetSec, -6, 4, settings.defaultGoalCommOffsetSec)
        : settings.defaultGoalCommOffsetSec,
      siren: prev && typeof prev.siren === 'boolean' ? prev.siren : isOurs,
      replay: prev && typeof prev.replay === 'boolean' ? prev.replay : settings.replayEnabled,
    };
  });

  const combined = [...syncedPlanMoments, ...manualMoments].sort((a, b) => (Number(a.rawTime) || 0) - (Number(b.rawTime) || 0));
  return {
    version: 1,
    gameId: String(base.gameId || ''),
    date: normalizeIsoDate(plan?.date || meta?.date || base.date || '') || base.date || '',
    teams: plan?.teams || meta?.teams || base.teams || `${awayTeam} vs ${homeTeam}`,
    awayTeam: base.awayTeam || awayTeam,
    homeTeam: base.homeTeam || homeTeam,
    ourTeam,
    introContext: String(base.introContext || ''),
    settings,
    moments: combined,
    script: base.script && Array.isArray(base.script.segments) ? {
      ...base.script,
      segments: base.script.segments.filter(s => !removedIds.has(s.id)).map(s => {
        const item = originalTimeline.get(s.id);
        return !s.sourceSignature && item ? { ...s, sourceSignature: scriptSignature(item, { ...base, settings }) } : s;
      }),
    } : { generatedAt: null, provider: '', model: '', segments: [] },
    updatedAt: new Date().toISOString(),
  };
}

export function buildHighlightTimeline(project, plan = {}, meta = null, boxscore = null) {
  const settings = normalizeHighlightSettings(project?.settings);
  const segments = Array.isArray(plan?.segments) ? plan.segments : [];
  const awayTeam = project?.awayTeam || 'Away';
  const homeTeam = project?.homeTeam || 'Home';
  const { homeSide, awaySide } = determineGoalSides(plan, meta, boxscore, awayTeam, homeTeam);

  const moments = (Array.isArray(project?.moments) ? project.moments : [])
    .filter((m) => m && (m.included !== false || m.type === 'goal') && Number.isFinite(Number(m.rawTime)))
    .map((m) => ({
      ...m,
      rawTime: Number(m.rawTime),
      period: Number(m.period) || findGoalPeriod(m.rawTime, segments),
      leadSec: clampNum(m.leadSec, 2, 25, settings.clipLeadSec),
      tailSec: clampNum(m.tailSec, 1, 20, settings.clipTailSec),
    }))
    .sort((a, b) => a.rawTime - b.rawTime);

  const timeline = [];
  const includeBookends = settings.includeBookendClips !== false;
  const p1 = segments[0] || { start: 0, end: 30 };
  if (includeBookends) {
    const introStart = Math.max(0, Number(p1.start) || 0);
    const introEnd = Math.min(Number(p1.end) || introStart + settings.introClipSec, introStart + settings.introClipSec);
    timeline.push({
      id: 'intro',
      kind: 'intro',
      title: project?.teams || `${awayTeam} vs ${homeTeam}`,
      subtitle: [project?.date, meta?.location].filter(Boolean).join(' · ') || 'Game Highlights',
      rawStart: introStart,
      rawEnd: introEnd,
      segStart: introStart,
      segEnd: Number(p1.end) || introEnd,
      awayTeam,
      homeTeam,
      awayScore: 0,
      homeScore: 0,
    });
  }

  let awayScore = 0;
  let homeScore = 0;
  const prevMomentTimeByPeriod = new Map();
  const counts = new Map();
  let goalNumber = 0;

  const totalPeriods = Math.max(segments.length, moments.reduce((mx, m) => Math.max(mx, m.period || 1), 1));
  const momentsByPeriod = new Map();
  for (const m of moments) {
    const p = Math.max(1, Math.min(totalPeriods, m.period || 1));
    if (!momentsByPeriod.has(p)) momentsByPeriod.set(p, []);
    momentsByPeriod.get(p).push(m);
  }

  for (let p = 1; p <= totalPeriods; p++) {
    const seg = segments[p - 1] || { start: 0, end: Math.max(60, Number(plan?.duration) || 3600) };
    const segStart = Math.max(0, Number(seg.start) || 0);
    const segEnd = Math.max(segStart, Number(seg.end) || segStart + 60);
    const periodMoments = momentsByPeriod.get(p) || [];

    for (const m of periodMoments) {
      const scoreBefore = { away: awayScore, home: homeScore };
      if (m.type === 'goal') {
        const parsed = parseScorePair(m.score);
        const normTeam = normalizeLeagueTeamName(m.team || '');
        if (normTeam && normTeam.toLowerCase() === awayTeam.toLowerCase()) {
          awayScore = parsed ? (awaySide === 'left' ? parsed.left : parsed.right) : awayScore + 1;
          if (parsed) homeScore = homeSide === 'left' ? parsed.left : parsed.right;
        } else if (normTeam && normTeam.toLowerCase() === homeTeam.toLowerCase()) {
          homeScore = parsed ? (homeSide === 'left' ? parsed.left : parsed.right) : homeScore + 1;
          if (parsed) awayScore = awaySide === 'left' ? parsed.left : parsed.right;
        } else if (m.scoringSide === awaySide) {
          awayScore++;
        } else if (m.scoringSide === homeSide) {
          homeScore++;
        }
      }
      const scoreAfter = { away: awayScore, home: homeScore };
      if (m.type === 'goal') {
        m.goalNumber = ++goalNumber;
        const player = String(m.player || '').trim();
        if (player) {
          const key = [m.team, player].join('|').toLowerCase();
          m.playerGoalNumber = (counts.get(key) || 0) + 1;
          counts.set(key, m.playerGoalNumber);
        } else {
          delete m.playerGoalNumber;
        }
      }
      if (m.included === false) continue;

      const prevTime = prevMomentTimeByPeriod.get(p);
      let clipStart = Math.max(segStart, m.rawTime - m.leadSec);
      if (prevTime !== undefined) {
        const minSafeStart = Math.min(m.rawTime - 2, prevTime + 1.5);
        if (clipStart < minSafeStart) clipStart = Math.max(segStart, minSafeStart);
      }
      const clipEnd = Math.min(segEnd, Math.max(clipStart + 4, m.rawTime + m.tailSec));
      prevMomentTimeByPeriod.set(p, m.rawTime);

      const typeLabel = MOMENT_TYPE_LABELS[m.type] || 'HIGHLIGHT';
      const playerLabel = m.player ? `${m.jersey ? `#${m.jersey} ` : ''}${m.player}` : '';
      const title =
        m.type === 'goal'
          ? `GOAL · ${m.team || ''}${playerLabel ? ` · ${playerLabel}` : ''}`.trim()
          : `${typeLabel}${m.team ? ` · ${m.team}` : ''}${playerLabel ? ` · ${playerLabel}` : ''}`;
      const subtitle =
        m.type === 'goal'
          ? `P${p}${m.clockTime ? ` · ${m.clockTime}` : ''}${m.goalType ? ` (${m.goalType})` : ''} · ${awayTeam} ${scoreAfter.away} - ${scoreAfter.home} ${homeTeam}`
          : [(`P${p}`), m.note].filter(Boolean).join(' · ');

      timeline.push({
        id: m.id,
        kind: 'moment',
        period: p,
        moment: m,
        momentOffset: Number(Math.max(0.5, m.rawTime - clipStart).toFixed(2)),
        rawStart: Number(clipStart.toFixed(2)),
        rawEnd: Number(clipEnd.toFixed(2)),
        segStart,
        segEnd,
        awayTeam,
        homeTeam,
        scoreBefore,
        scoreAfter,
        title,
        subtitle,
      });
    }

    if (includeBookends && p < totalPeriods && (periodMoments.length > 0 || segments.length >= p)) {
      const periodRawStart = Math.max(segStart, segEnd - settings.intermissionCardSec);
      const snapshotTime = Math.max(segStart, segEnd - 3);
      timeline.push({
        id: `period-${p}-end`,
        kind: 'period-break',
        period: p,
        nextPeriod: p + 1,
        segStart,
        segEnd,
        rawStart: Number(periodRawStart.toFixed(2)),
        rawEnd: Number(segEnd.toFixed(2)),
        snapshotTime: Number(snapshotTime.toFixed(2)),
        awayTeam,
        homeTeam,
        awayScore,
        homeScore,
        title: `END OF PERIOD ${p}`,
        subtitle: `${awayTeam} ${awayScore}  -  ${homeScore} ${homeTeam}`,
      });
    }
  }

  if (includeBookends) {
    const lastSeg = segments[segments.length - 1] || { start: 0, end: Number(plan?.duration) || 60 };
    const lastEnd = Number(lastSeg.end) || 60;
    const outroStart = Math.max(Number(lastSeg.start) || 0, lastEnd - settings.outroClipSec);
    timeline.push({
      id: 'outro',
      kind: 'outro',
      rawStart: Number(outroStart.toFixed(2)),
      rawEnd: Number(lastEnd.toFixed(2)),
      segStart: Number(lastSeg.start) || 0,
      segEnd: lastEnd,
      awayTeam,
      homeTeam,
      awayScore,
      homeScore,
      title: 'FINAL SCORE',
      subtitle: `${awayTeam} ${awayScore}  -  ${homeScore} ${homeTeam}`,
    });
  }

  return timeline;
}

function formatStandingLine(team, row) {
  if (!row) return '';
  const bits = [`${team}:`];
  if (row.rank != null) bits.push(`#${row.rank} in standings`);
  if (row.wins != null && row.losses != null) {
    const rec = row.ties != null ? `${row.wins}-${row.losses}-${row.ties}` : `${row.wins}-${row.losses}`;
    bits.push(`(${rec}${row.points != null ? `, ${row.points} pts` : ''})`);
  }
  if (row.last5) bits.push(`Last 5: ${row.last5}`);
  if (row.streak) bits.push(`Streak: ${row.streak}`);
  return bits.join(' ');
}

function parseScoreNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function extractCompletedGameResult(g) {
  let awayScore = parseScoreNumber(g?.awayScore ?? g?.score?.away);
  let homeScore = parseScoreNumber(g?.homeScore ?? g?.score?.home);
  let extra = String(g?.extra || '').trim().toUpperCase();
  if (!extra && g?.overtime === true) extra = 'OT';

  if ((awayScore === null || homeScore === null) && typeof g?.score === 'string') {
    const m = g.score.match(/(\d+)\s*[–—:-]\s*(\d+)(?:\s*(OT|SO))?/i);
    if (m) {
      awayScore = Number(m[1]);
      homeScore = Number(m[2]);
      if (!extra && m[3]) extra = m[3].toUpperCase();
    }
  }
  if (awayScore === null || homeScore === null) return null;
  return { awayScore, homeScore, extra };
}

export function computeHeadToHeadSummary(games = [], awayTeam = '', homeTeam = '', upToDate = '') {
  const normAway = normalizeLeagueTeamName(awayTeam);
  const normHome = normalizeLeagueTeamName(homeTeam);
  if (!normAway || !normHome || normAway.toLowerCase() === normHome.toLowerCase()) return null;

  const cutoff = normalizeIsoDate(upToDate || '') || '';
  const sorted = [...(Array.isArray(games) ? games : [])]
    .filter((g) => g && g.away && g.home)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (Number(a.num) || 0) - (Number(b.num) || 0));

  let completedLeagueGames = 0;
  let awayWins = 0;
  let homeWins = 0;
  let ties = 0;
  const meetings = [];

  for (const g of sorted) {
    const gDate = normalizeIsoDate(g.date || '') || '';
    if (cutoff && gDate && gDate >= cutoff) continue;
    const res = extractCompletedGameResult(g);
    if (!res) continue;
    completedLeagueGames++;

    const gAway = normalizeLeagueTeamName(g.away);
    const gHome = normalizeLeagueTeamName(g.home);
    const isDirect = gAway.toLowerCase() === normAway.toLowerCase() && gHome.toLowerCase() === normHome.toLowerCase();
    const isReversed = gAway.toLowerCase() === normHome.toLowerCase() && gHome.toLowerCase() === normAway.toLowerCase();
    if (!isDirect && !isReversed) continue;

    const awayGoals = isDirect ? res.awayScore : res.homeScore;
    const homeGoals = isDirect ? res.homeScore : res.awayScore;
    const extraLabel = res.extra === 'OT' || res.extra === 'SO' ? ` ${res.extra}` : '';
    const dateLabel = gDate || String(g.date || '').trim() || 'earlier';

    let winner = '';
    let loser = '';
    let winnerScore = awayGoals;
    let loserScore = homeGoals;
    if (awayGoals > homeGoals) {
      awayWins++;
      winner = normAway;
      loser = normHome;
      winnerScore = awayGoals;
      loserScore = homeGoals;
    } else if (homeGoals > awayGoals) {
      homeWins++;
      winner = normHome;
      loser = normAway;
      winnerScore = homeGoals;
      loserScore = awayGoals;
    } else {
      ties++;
    }

    meetings.push({
      date: gDate || String(g.date || ''),
      winner,
      loser,
      winnerScore,
      loserScore,
      extra: res.extra,
      text: winner
        ? `${winner} ${winnerScore}-${loserScore}${extraLabel} on ${dateLabel}`
        : `Tied ${awayGoals}-${homeGoals}${extraLabel} on ${dateLabel}`,
    });
  }

  if (meetings.length === 0) {
    if (completedLeagueGames === 0) return null;
    return {
      gamesPlayed: 0,
      awayWins: 0,
      homeWins: 0,
      ties: 0,
      meetings: [],
      summaryLine: 'Season series: First meeting this season.',
    };
  }

  const tieSuffix = ties > 0 ? `-${ties}` : '';
  const leadText =
    awayWins > homeWins
      ? `${normAway} lead ${awayWins}-${homeWins}${tieSuffix}`
      : homeWins > awayWins
        ? `${normHome} lead ${homeWins}-${awayWins}${tieSuffix}`
        : `Tied ${awayWins}-${homeWins}${tieSuffix}`;
  const recentTexts = meetings.slice(-3).map((m) => m.text).join('; ');
  return {
    gamesPlayed: meetings.length,
    awayWins,
    homeWins,
    ties,
    meetings,
    summaryLine: `Season series: ${leadText} (${recentTexts})`,
  };
}

export function computeStandingsFromGames(games = [], upToDate = '') {
  const cutoff = normalizeIsoDate(upToDate || '') || '';
  const table = new Map();
  const ensureTeam = (name) => {
    const canon = normalizeLeagueTeamName(name);
    if (!canon) return null;
    if (!table.has(canon)) {
      table.set(canon, { team: canon, gp: 0, wins: 0, losses: 0, otl: 0, ties: 0, points: 0, gf: 0, ga: 0, results: [] });
    }
    return table.get(canon);
  };

  const sorted = [...games]
    .filter((g) => g && g.away && g.home)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (Number(a.num) || 0) - (Number(b.num) || 0));

  for (const g of sorted) {
    const gDate = normalizeIsoDate(g.date || '') || '';
    if (cutoff && gDate && gDate >= cutoff) continue;

    const res = extractCompletedGameResult(g);
    if (!res) continue;
    const { awayScore, homeScore, extra } = res;

    const awayRow = ensureTeam(g.away);
    const homeRow = ensureTeam(g.home);
    if (!awayRow || !homeRow) continue;

    awayRow.gp++;
    homeRow.gp++;
    awayRow.gf += awayScore;
    awayRow.ga += homeScore;
    homeRow.gf += homeScore;
    homeRow.ga += awayScore;

    const isOtOrSo = extra === 'OT' || extra === 'SO';
    if (awayScore > homeScore) {
      awayRow.wins++;
      awayRow.points += 2;
      awayRow.results.push('W');
      if (isOtOrSo) {
        homeRow.otl++;
        homeRow.points += 1;
        homeRow.results.push('OTL');
      } else {
        homeRow.losses++;
        homeRow.results.push('L');
      }
    } else if (homeScore > awayScore) {
      homeRow.wins++;
      homeRow.points += 2;
      homeRow.results.push('W');
      if (isOtOrSo) {
        awayRow.otl++;
        awayRow.points += 1;
        awayRow.results.push('OTL');
      } else {
        awayRow.losses++;
        awayRow.results.push('L');
      }
    } else {
      awayRow.ties++;
      homeRow.ties++;
      awayRow.points += 1;
      homeRow.points += 1;
      awayRow.results.push('T');
      homeRow.results.push('T');
    }
  }

  const rows = [...table.values()].filter((r) => r.gp > 0);
  if (rows.length === 0) return [];
  rows.sort((a, b) => b.points - a.points || b.wins - a.wins || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf);
  return rows.map((r, idx) => {
    const recent5 = r.results.slice(-5);
    const w5 = recent5.filter((x) => x === 'W').length;
    const l5 = recent5.filter((x) => x === 'L').length;
    const otOrTie5 = recent5.filter((x) => x === 'OTL' || x === 'T').length;
    const rec5Str = recent5.map((x) => (x === 'OTL' ? 'O' : x)).join('');
    return {
      rank: idx + 1,
      team: r.team,
      gp: r.gp,
      wins: r.wins,
      losses: r.losses,
      ties: r.otl + r.ties,
      otl: r.otl,
      points: r.points,
      gf: r.gf,
      ga: r.ga,
      last5: recent5.length > 0 ? `${w5}-${l5}${otOrTie5 ? `-${otOrTie5}` : ''} (${rec5Str})` : '',
    };
  });
}

export function parseLeagueScheduleHtml(html) {
  const src = String(html || '').split(/id=["']changes["']/i)[0];
  const games = [];
  const rowMatches = src.matchAll(/<tr[^>]*data-teams="[^"]+"[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const m of rowMatches) {
    const tr = m[1];
    const dateM = tr.match(/data-v="(\d{4}-\d{2}-\d{2})/i);
    if (!dateM) continue;
    const teams = [...tr.matchAll(/<a[^>]*class="team[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)].map((x) =>
      x[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
    );
    if (teams.length < 2) continue;
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) =>
      x[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
    );
    if (tds.length === 0) continue;
    const resCell = tds[tds.length - 1];
    const scoreM = resCell.match(/(\d+)\s*[–—-]\s*(\d+)(?:\s*(OT|SO))?/i);
    if (!scoreM) continue;
    const numM = tr.match(/<td[^>]*class="num"[^>]*>(\d+)<\/td>/i);
    games.push({
      num: numM ? Number(numM[1]) : 0,
      date: dateM[1],
      away: teams[0],
      home: teams[1],
      awayScore: Number(scoreM[1]),
      homeScore: Number(scoreM[2]),
      extra: (scoreM[3] || '').toUpperCase(),
    });
  }
  return games;
}

export function parseLeagueHomepageStandingsHtml(html) {
  const rows = [];
  const tableM = String(html || '').match(/<table[^>]*class="[^"]*sortable[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableM) return rows;
  const tbodyM = tableM[1].match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  const body = tbodyM ? tbodyM[1] : tableM[1];
  const trMatches = body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const m of trMatches) {
    const tdHtmls = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => x[1]);
    if (tdHtmls.length < 7) continue;
    const plain = tdHtmls.map((c) => c.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim());
    const rank = Number(plain[0]);
    const team = normalizeLeagueTeamName(plain[1]);
    const gp = Number(plain[2]);
    const wins = Number(plain[3]);
    const losses = Number(plain[4]);
    const otl = Number(plain[5]);
    const points = Number(plain[6]);
    if (!Number.isFinite(rank) || !team || !Number.isFinite(wins) || !Number.isFinite(losses) || !Number.isFinite(points)) {
      continue;
    }
    const lastCellHtml = tdHtmls[tdHtmls.length - 1] || '';
    const formLetters = [...lastCellHtml.matchAll(/<i[^>]*>([A-Za-z]+)<\/i>/gi)].map((x) => x[1].trim().toUpperCase());
    let last5 = '';
    if (formLetters.length > 0) {
      const w5 = formLetters.filter((x) => x === 'W').length;
      const l5 = formLetters.filter((x) => x === 'L').length;
      const ot5 = formLetters.filter((x) => x === 'O' || x === 'OTL' || x === 'T').length;
      last5 = `${w5}-${l5}${ot5 ? `-${ot5}` : ''} (${formLetters.map((x) => (x === 'OTL' ? 'O' : x[0])).join('')})`;
    }
    const streak = tdHtmls.length >= 15 ? plain[tdHtmls.length - 2] : '';
    rows.push({
      rank,
      team,
      gp: Number.isFinite(gp) ? gp : null,
      wins,
      losses,
      ties: Number.isFinite(otl) ? otl : 0,
      otl: Number.isFinite(otl) ? otl : 0,
      points,
      streak,
      last5,
    });
  }
  return rows;
}

function parseStandingsJsonRows(raw) {
  const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.standings) ? raw.standings : Array.isArray(raw?.teams) ? raw.teams : [];
  return arr
    .map((r, idx) => {
      const team = normalizeLeagueTeamName(r?.team || r?.name || r?.teamName || '');
      if (!team) return null;
      return {
        rank: Number(r.rank ?? r.pos ?? r.place) || idx + 1,
        team,
        wins: r.wins ?? r.w ?? null,
        losses: r.losses ?? r.l ?? null,
        ties: r.ties ?? r.t ?? r.otl ?? null,
        points: r.points ?? r.pts ?? null,
        last5: r.last5 || r.l5 || '',
        streak: r.streak || '',
      };
    })
    .filter(Boolean);
}

function parseTimeToScoreStandingsHtml(html) {
  const rows = [];
  const trMatches = String(html || '').match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
  let rank = 0;
  for (const tr of trMatches) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
      m[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
    );
    if (cells.length < 5) continue;
    const candidateName = normalizeLeagueTeamName(cells[0]);
    if (!candidateName || /^(team|standings|division|rank)$/i.test(candidateName)) continue;
    const nums = cells.slice(1).map((c) => Number(c)).filter((n) => Number.isFinite(n));
    if (nums.length < 4) continue;
    rank++;
    rows.push({
      rank,
      team: candidateName,
      gp: nums[0],
      wins: nums[1],
      losses: nums[2],
      ties: nums[3],
      points: nums[4] ?? null,
      last5: '',
      streak: '',
    });
  }
  return rows;
}

export async function fetchLeagueStandingsContext({
  siteUrl = getSiteUrl(),
  awayTeam = '',
  homeTeam = '',
  ourTeam = '',
  gameDate = '',
  boxscoreUrl = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  const baseUrl = normalizeSiteUrl(siteUrl || DEFAULT_SITE_URL);
  const cutoff = normalizeIsoDate(gameDate || '') || '';
  const normAway = normalizeLeagueTeamName(awayTeam);
  const normHome = normalizeLeagueTeamName(homeTeam);
  const normOur = normalizeLeagueTeamName(ourTeam);
  const findTeam = (rows, name) =>
    rows.find((r) => name && normalizeLeagueTeamName(r.team).toLowerCase() === name.toLowerCase()) || null;

  const finalize = (source, rows, { isHistorical = false, games = null } = {}) => {
    const awayRow = findTeam(rows, normAway);
    const homeRow = findTeam(rows, normHome);
    const ourRow = normOur ? findTeam(rows, normOur) : awayRow;
    const oppTeam = normOur && normOur.toLowerCase() === normAway.toLowerCase() ? normHome : normAway;
    const oppRow = findTeam(rows, oppTeam);
    const headToHead = Array.isArray(games) ? computeHeadToHeadSummary(games, normAway, normHome, gameDate) : null;
    const lines = [
      awayRow ? formatStandingLine(normAway, awayRow) : '',
      homeRow ? formatStandingLine(normHome, homeRow) : '',
      headToHead?.summaryLine || '',
    ].filter(Boolean);
    const asOfDate = isHistorical && cutoff ? cutoff : '';
    const summaryText =
      lines.length > 0 && asOfDate ? `Standings entering ${asOfDate}:\n${lines.join('\n')}` : lines.join('\n');
    return {
      source,
      isHistorical: Boolean(asOfDate),
      asOfDate,
      ourTeamStanding: ourRow,
      opponentStanding: oppRow,
      headToHead,
      summaryText,
      rawStandings: rows,
    };
  };

  const fetchJsonSafe = async (url) => {
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };

  const fetchTextSafe = async (url) => {
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok || typeof res.text !== 'function') return '';
      return await res.text();
    } catch {
      return '';
    }
  };

  const fetchCurrentStandings = async () => {
    const rows = parseStandingsJsonRows(await fetchJsonSafe(baseUrl + 'standings.json'));
    if (!rows.length) return null;
    const result = finalize('standings.json', rows);
    return result.summaryText ? result : null;
  };
  if (!cutoff) {
    const current = await fetchCurrentStandings();
    if (current) return current;
  }

  const gamesJson = await fetchJsonSafe(`${baseUrl}games.json`);
  if (gamesJson && Array.isArray(gamesJson.games)) {
    const rows = computeStandingsFromGames(gamesJson.games, gameDate);
    if (rows.length > 0) return finalize('games.json', rows, { isHistorical: Boolean(cutoff), games: gamesJson.games });
  }

  const scheduleHtml = await fetchTextSafe(`${baseUrl}schedule`);
  if (scheduleHtml) {
    const scheduleGames = parseLeagueScheduleHtml(scheduleHtml);
    if (scheduleGames.length > 0) {
      const rows = computeStandingsFromGames(scheduleGames, gameDate);
      if (rows.length > 0) return finalize('league-schedule', rows, { isHistorical: Boolean(cutoff), games: scheduleGames });
    }
  }

  if (cutoff) {
    const current = await fetchCurrentStandings();
    if (current) return current;
  }
  const homeHtml = await fetchTextSafe(baseUrl);
  if (homeHtml) {
    const rows = parseLeagueHomepageStandingsHtml(homeHtml);
    if (rows.length > 0) return finalize('league-standings', rows, { isHistorical: false });
  }

  if (boxscoreUrl) {
    try {
      const u = new URL(boxscoreUrl.replace(/([^:]\/)\/+/g, '$1'));
      const statsUrl = `${u.origin}/display-stats.php?league=1`;
      const html = await fetchTextSafe(statsUrl);
      if (html) {
        const rows = parseTimeToScoreStandingsHtml(html);
        if (rows.length > 0) return finalize('timetoscore', rows, { isHistorical: false });
      }
    } catch {}
  }

  return {
    source: 'unavailable',
    isHistorical: false,
    asOfDate: '',
    ourTeamStanding: null,
    opponentStanding: null,
    summaryText: '',
    rawStandings: [],
  };
}

export function extractInteractionText(payload) {
  const steps = Array.isArray(payload?.steps) ? payload.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i]?.type !== 'model_output') continue;
    const text = (steps[i].content || [])
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('')
      .trim();
    if (text) return text;
  }
  const outputs = Array.isArray(payload?.outputs) ? payload.outputs : [];
  const legacyText = outputs
    .filter((o) => o && typeof o.text === 'string')
    .map((o) => o.text)
    .join('')
    .trim();
  return legacyText;
}

export function extractInteractionAudio(payload) {
  const steps = Array.isArray(payload?.steps) ? payload.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i]?.type !== 'model_output') continue;
    const content = Array.isArray(steps[i].content) ? steps[i].content : [];
    for (let j = content.length - 1; j >= 0; j--) {
      if (content[j]?.type === 'audio' && content[j]?.data) {
        return {
          data: content[j].data,
          mimeType: content[j].mime_type || content[j].mimeType || 'audio/wav',
        };
      }
    }
  }
  return null;
}

export function wrapPcm16AsWav(pcmBuffer, sampleRate = 24000, channels = 1) {
  const byteLength = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(byteLength, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function getWavDurationFromHeader(wavBuffer) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 44) return 0;
  if (wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF') return 0;
  const byteRate = wavBuffer.readUInt32LE(28);
  const dataSize = wavBuffer.readUInt32LE(40);
  if (byteRate <= 0) return 0;
  return Number((dataSize / byteRate).toFixed(3));
}

function probeAudioDuration(ffprobeBin, wavPath) {
  if (ffprobeBin) {
    const res = spawnSync(
      ffprobeBin,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath],
      { encoding: 'utf8', windowsHide: true }
    );
    const val = Number((res.stdout || '').trim());
    if (res.status === 0 && Number.isFinite(val) && val > 0) return Number(val.toFixed(3));
  }
  try {
    return getWavDurationFromHeader(fs.readFileSync(wavPath));
  } catch {
    return 0;
  }
}

function probeVideoFps(ffprobeBin, videoPath) {
  const res = spawnSync(
    ffprobeBin,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath],
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status === 0 && res.stdout) {
    const raw = res.stdout.trim();
    const parts = raw.split('/');
    const fps = parts.length === 2 ? Number(parts[0]) / Number(parts[1]) : Number(raw);
    if (Number.isFinite(fps) && fps >= 15 && fps <= 120) {
      return Math.round(fps);
    }
  }
  return 30;
}

const SEGMENT_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    subtitle: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          speaker: { type: 'string', enum: ['PlayByPlay', 'Color'] },
          style: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['speaker', 'style', 'text'],
      },
    },
  },
  required: ['id', 'title', 'subtitle', 'lines'],
};

const SCRIPT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    segments: {
      type: 'array',
      items: SEGMENT_ITEM_SCHEMA,
    },
  },
  required: ['segments'],
};

const SINGLE_SEGMENT_RESPONSE_SCHEMA = SEGMENT_ITEM_SCHEMA;

function defaultStyleForSpeaker(speaker) {
  return speaker === 'Color'
    ? 'warm, conversational, analytical'
    : 'energetic, crisp broadcast pace';
}

function buildFallbackSegmentScript(item, project, mode) {
  const spokenAway = toSpokenTeamName(item.awayTeam || project?.awayTeam || 'Away');
  const spokenHome = toSpokenTeamName(item.homeTeam || project?.homeTeam || 'Home');
  if (item.kind === 'intro') {
    const contextText = project?.introContext ? ` ${project.introContext.replace(/\s+/g, ' ').trim()}` : '';
    const lines = [
      {
        speaker: 'PlayByPlay',
        style: 'energetic broadcast pre-game open',
        text: `Welcome in everyone! Tonight ${spokenAway} are facing ${spokenHome}.${contextText} Let's see how this one plays out!`,
      },
    ];
    if (mode === 'duo') {
      lines.push({
        speaker: 'Color',
        style: 'analytical, upbeat pre-game commentary',
        text: `Both clubs are skating hard early, so special teams and net-front coverage are going to decide this matchup.`,
      });
    }
    return { id: item.id, title: item.title, subtitle: item.subtitle, lines };
  }

  if (item.kind === 'period-break') {
    const leadTeam =
      item.awayScore > item.homeScore
        ? `${spokenAway} lead ${item.awayScore} to ${item.homeScore}`
        : item.homeScore > item.awayScore
          ? `${spokenHome} lead ${item.homeScore} to ${item.awayScore}`
          : `we are tied at ${item.awayScore} apiece`;
    const trailing = item.awayScore < item.homeScore ? spokenAway : item.homeScore < item.awayScore ? spokenHome : spokenAway;
    const lines = [
      {
        speaker: 'PlayByPlay',
        style: 'crisp end-of-period summary',
        text: `That wraps up period ${item.period}, with ${leadTeam} heading into the break.`,
      },
    ];
    if (mode === 'duo') {
      lines.push({
        speaker: 'Color',
        style: 'analytical, focused intermission breakdown',
        text: `${trailing} really need to tighten up their defensive zone coverage and look to generate speed off the rush in period ${item.nextPeriod}.`,
      });
    }
    return { id: item.id, title: item.title, subtitle: item.subtitle, lines };
  }

  if (item.kind === 'outro') {
    const winner =
      item.awayScore > item.homeScore
        ? `${spokenAway} take it ${item.awayScore} to ${item.homeScore}`
        : item.homeScore > item.awayScore
          ? `${spokenHome} take it ${item.homeScore} to ${item.awayScore}`
          : `this one finishes deadlocked at ${item.awayScore}`;
    const lines = [
      {
        speaker: 'PlayByPlay',
        style: 'warm, emphatic post-game sign-off',
        text: `Final horn sounds and ${winner}! What a battle out there tonight.`,
      },
    ];
    if (mode === 'duo') {
      lines.push({
        speaker: 'Color',
        style: 'thoughtful post-game wrap-up',
        text: `A well-earned finish with big plays at both ends of the ice. Thanks for watching tonight's highlights!`,
      });
    }
    return { id: item.id, title: item.title, subtitle: item.subtitle, lines };
  }

  const m = item.moment || {};
  const spokenTeam = toSpokenTeamName(m.team || '');
  const player = m.player || 'the shooter';
  if (m.type === 'goal') {
    const scoreLine =
      item.scoreAfter.away === item.scoreAfter.home
        ? `We are tied at ${item.scoreAfter.away}!`
        : item.scoreAfter.away > item.scoreAfter.home
          ? `${spokenAway} ${item.scoreAfter.away} to ${item.scoreAfter.home}!`
          : `${spokenHome} ${item.scoreAfter.home} to ${item.scoreAfter.away}!`;
    const lines = [
      {
        speaker: 'PlayByPlay',
        style: 'excited, high-energy goal call',
        text: `${player} shoots and scores for ${spokenTeam || 'the offense'}! What a shot! ${scoreLine}`,
      },
    ];
    if (mode === 'duo') {
      lines.push({
        speaker: 'Color',
        style: 'impressed, conversational reaction',
        text: `Great patience finding the lane and burying it cleanly past the netminder.`,
      });
    }
    return { id: item.id, title: item.title, subtitle: item.subtitle, lines };
  }

  const actionDesc = m.note || MOMENT_TYPE_LABELS[m.type] || 'big play';
  return {
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    lines: [
      {
        speaker: 'PlayByPlay',
        style: 'sharp, alert play-by-play call',
        text: `${spokenTeam ? `${spokenTeam}: ` : ''}${m.player ? `${m.player} — ` : ''}${actionDesc}!`,
      },
    ],
  };
}

function parseJsonFromLlmText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) throw new Error('Empty response from LLM.');
  try {
    return JSON.parse(s);
  } catch {
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return JSON.parse(fenced[1].trim());
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start !== -1 && end > start) return JSON.parse(s.slice(start, end + 1));
    throw new Error('Could not parse JSON script from AI response.');
  }
}

export function enrichTimelineMomentsContext(timeline, { meta = null, boxscore = null, analytics = null } = {}) {
  const result = new Map();
  const scoringSummary = Array.isArray(meta?.scoringSummary) ? meta.scoringSummary : [];
  const analyticsGoals = Array.isArray(analytics?.goals) ? analytics.goals : [];

  const playerStatsMap = new Map();
  for (const side of ['away', 'home']) {
    for (const pl of boxscore?.[side]?.players || []) {
      const nameKey = String(pl?.name || '').trim().toLowerCase();
      if (!nameKey) continue;
      playerStatsMap.set(nameKey, {
        goals: Number(pl.goals) || 0,
        assists: Number(pl.assists) || 0,
        points: Number(pl.points) || (Number(pl.goals) || 0) + (Number(pl.assists) || 0),
        pim: Number(pl.pim) || 0,
        sog: Number(pl.sog) || 0,
      });
    }
  }

  const goalCountsByPlayer = new Map();
  let goalOrdinal = 0;

  for (const item of timeline || []) {
    if (item?.kind !== 'moment' || !item.moment) continue;
    const m = item.moment;
    const isGoal = m.type === 'goal';
    if (isGoal) goalOrdinal = m.goalNumber || goalOrdinal + 1;

    const playerName = String(m.player || '').trim();
    const playerLower = playerName.toLowerCase();
    const teamKey = normalizeLeagueTeamName(m.team || '').toLowerCase();

    let playerGoalNumberInGame = null;
    let milestone = '';
    if (isGoal && playerLower) {
      const countKey = `${teamKey}|${playerLower}`;
      playerGoalNumberInGame = m.playerGoalNumber || (goalCountsByPlayer.get(countKey) || 0) + 1;
      goalCountsByPlayer.set(countKey, playerGoalNumberInGame);
      if (playerGoalNumberInGame === 2) milestone = '2nd goal of the game (hat-trick watch)';
      else if (playerGoalNumberInGame === 3) milestone = 'HAT TRICK!';
      else if (playerGoalNumberInGame >= 4) milestone = `${playerGoalNumberInGame}th goal of the game!`;
    }

    let matchedAnalyticsGoal = null;
    if (isGoal && analyticsGoals.length > 0) {
      let bestDist = Infinity;
      for (const ag of analyticsGoals) {
        const agTime = Number(ag?.rawTime);
        if (Number.isFinite(agTime)) {
          const dist = Math.abs(agTime - Number(m.rawTime));
          if (dist <= 6 && dist < bestDist) {
            bestDist = dist;
            matchedAnalyticsGoal = ag;
          }
        }
      }
      if (!matchedAnalyticsGoal && goalOrdinal > 0 && analyticsGoals[goalOrdinal - 1]) {
        const candidate = analyticsGoals[goalOrdinal - 1];
        const candScorer = String(candidate?.scorer?.name || candidate?.scorer || '').trim().toLowerCase();
        if (!playerLower || !candScorer || candScorer === playerLower) {
          matchedAnalyticsGoal = candidate;
        }
      }
    }

    const assists = [];
    if (matchedAnalyticsGoal?.primaryAssist?.name) assists.push(String(matchedAnalyticsGoal.primaryAssist.name).trim());
    if (matchedAnalyticsGoal?.secondaryAssist?.name) assists.push(String(matchedAnalyticsGoal.secondaryAssist.name).trim());
    if (assists.length === 0 && isGoal) {
      const clockTime = String(m.clockTime || '').trim();
      const candidateFits = summary => {
        if (!summary) return false;
        const team = normalizeLeagueTeamName(summary.team || '').toLowerCase();
        const scorer = String(summary.scorer || '').trim().toLowerCase();
        const time = String(summary.clockTime || '').trim();
        return (!team || !teamKey || team === teamKey) &&
          (!scorer || !playerLower || scorer === playerLower) &&
          (!summary.period || Number(summary.period) === item.period) &&
          (!clockTime || !time || clockTime === time);
      };
      const clockMatches = clockTime ? scoringSummary.filter(summary =>
        candidateFits(summary) && String(summary.clockTime || '').trim() === clockTime) : [];
      const byIndex = scoringSummary[goalOrdinal - 1];
      const summaryMatch = clockMatches.length === 1 ? clockMatches[0] : candidateFits(byIndex) ? byIndex : null;
      if (summaryMatch) {
        if (Array.isArray(summaryMatch.assists)) {
          for (const a of summaryMatch.assists) {
            const s = String(typeof a === 'string' ? a : a?.name || '').trim();
            if (s) assists.push(s);
          }
        } else {
          if (summaryMatch.assist1) assists.push(String(summaryMatch.assist1).trim());
          if (summaryMatch.assist2) assists.push(String(summaryMatch.assist2).trim());
        }
      }
    }

    const uniqueAssists = [...new Set(assists.filter(Boolean))];
    const playerStats = playerLower ? playerStatsMap.get(playerLower) || null : null;

    result.set(item.id, {
      playerGoalNumberInGame,
      milestone,
      assists: uniqueAssists,
      shotType: matchedAnalyticsGoal?.shotType ? String(matchedAnalyticsGoal.shotType).trim() : '',
      shotZone: matchedAnalyticsGoal?.shotZone ? String(matchedAnalyticsGoal.shotZone).trim() : '',
      shotDistanceFt: Number.isFinite(Number(matchedAnalyticsGoal?.shotDistanceFt))
        ? Number(matchedAnalyticsGoal.shotDistanceFt)
        : null,
      playerStats,
    });
  }

  return result;
}

// Keep project state on the raw game clock. Convert only at the media boundary.
export function timelineForVideo(timeline, plan, inputPath) {
  if (!/\.edited\.(?:mp4|mkv|mov)$/i.test(inputPath)) return timeline;
  const map = time => mapRawTimeToEdited(time, plan.segments, Number(plan.transitionSec ?? 1) || 0);
  return timeline.map(item => {
    const next = { ...item };
    for (const key of ['rawStart', 'rawEnd', 'segStart', 'segEnd', 'snapshotTime']) {
      if (Number.isFinite(item[key])) next[key] = map(item[key]);
    }
    if (item.moment) next.moment = { ...item.moment, rawTime: map(item.moment.rawTime) };
    return next;
  });
}

export async function extractMomentClipsForAi({
  ffmpegBin,
  videoPath,
  timeline,
  cacheDir,
  signal,
  maxTotalBytes = 12 * 1024 * 1024,
} = {}) {
  const clips = new Map();
  if (!ffmpegBin || !videoPath || !fs.existsSync(videoPath)) return clips;
  const moments = (timeline || []).filter((item) => item?.kind === 'moment' && item.moment);
  if (moments.length === 0) return clips;

  const aiClipsDir = path.join(cacheDir || path.dirname(videoPath), 'ai-clips');
  fs.mkdirSync(aiClipsDir, { recursive: true });
  const resolvedVideo = path.resolve(videoPath);
  let totalBytes = 0;

  for (const item of moments) {
    signal?.throwIfAborted();
    const start = Number(Math.max(0, Number(item.moment.rawTime) - 4).toFixed(2));
    const dur = 6;
    const hash = crypto
      .createHash('sha256')
      .update(`${JSON.stringify(mediaSignature(resolvedVideo))}|${start}|${dur}|640x2fps`)
      .digest('hex')
      .slice(0, 12);
    const clipFile = path.join(aiClipsDir, `clip-${hash}.mp4`);

    if (!fs.existsSync(clipFile) || fs.statSync(clipFile).size < 1000) {
      await runCommand(ffmpegBin, [
        '-y',
        '-ss',
        String(start),
        '-t',
        String(dur),
        '-i',
        resolvedVideo,
        '-an',
        '-vf',
        'scale=640:-2:force_original_aspect_ratio=decrease,fps=2',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '32',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        clipFile,
      ]);
    }

    const buf = fs.readFileSync(clipFile);
    if (totalBytes + buf.length > maxTotalBytes) break;
    totalBytes += buf.length;
    clips.set(item.id, {
      base64: buf.toString('base64'),
      mimeType: 'video/mp4',
      bytes: buf.length,
      clipFile,
    });
  }

  return clips;
}

function buildBroadcastSystemInstruction(mode, spokenAway, spokenHome, finalRule, personality) {
  const speakerRule =
    mode === 'duo'
      ? 'Use two veteran North American NHL TV broadcasters: "PlayByPlay" (crisp, fast, rhythmic play caller who explodes on scoring chances and goals) and "Color" (former pro hockey player turned sharp, witty analyst). Use natural 1-2 line banter.'
      : 'Use only speaker "PlayByPlay" for every line.';

  return (
    'You are an Emmy-caliber NHL television hockey broadcast writer creating authentic, vivid play-by-play and color commentary.\n' +
    `Rules:\n` +
    `1. ${speakerRule}\n` +
    `2. In spoken "text", ALWAYS use the spoken team names (e.g., "${spokenAway}", "${spokenHome}" — pronounce "Sk8Balls" as "Skateballs", never spell out "S-k-8"). Keep visual "title" and "subtitle" clean.\n` +
    `3. Sound like real hockey broadcasters — use staccato buildup, urgent momentum shifts, and real hockey terminology ("kept in at the blue line", "in the slot", "top shelf", "bar down", "five-hole", "on the doorstep", "odd-man rush", "D-zone coverage", "puck-watching", "traffic in front", "robbed with the pad", "board battle"). Avoid stiff robotic phrasing.\n` +
    `4. When video clips are attached for a segment (hasAttachedVideoClip: true), describe what ACTUALLY happens visually on the ice (rush lane, breakaway, screen, rebound, glove/pad save, one-timer, corner battle, net-front scramble) instead of inventing details. Also weave in any provided shotType, shotZone, assists, goalType (PP/SH/EN), or player milestone ("second of the night", "hat trick!") when present.\n` +
    `5. Keep lines tight and punchy (~10-18 words for PlayByPlay, ~12-20 words for Color; 1-2 lines per segment) so they land cleanly.\n` +
    `6. For "intro": open like a live broadcast — announce the matchup, standings/last-5 form and favorite vs underdog storyline from preGameContext, and what to watch early.\n` +
    `7. For "goal": PlayByPlay builds the play into an energetic goal call ("Kept in at the line — feeds Lewis in the slot — HE SHOOTS, HE SCORES! Skateballs lead two to one!"). If hasReplay is true, let Color break down the replay naturally ("Watch that release...", "Look at the screen out front...").\n` +
    `8. For "save", "shot", "penalty", "hit", "chance": deliver sharp hockey play-by-play + witty/insightful Color reaction matching the clip, note, and player.\n` +
    `9. For "period-break": recap the period-end score and have Color give a realistic coaching adjustment for the next period (D-zone coverage, net-front battles, breakaway speed, staying out of the box).\n` +
    `10. For "outro": wrap up the final score and storyline like a broadcast sign-off.\n` +
    `11. Put ONLY short turn-level delivery cues in "style" (e.g. "explosive, urgent, rising pitch", "warm, amused, chuckling", "calm, sharp analytical pace") — never long bio paragraphs or voice traits. Use inline <short pause> sparingly.\n` +
    '12. For each goal include the word "SCORES!" in the first play-by-play line after 6-11 words of buildup. Keep the reaction short. If no video is attached use only supplied facts.\n' +
    '13. Override the default booth tone with this direction: ' + personalities[personality][1] + '\n' +
    finalRule
  );
}

function buildBoxscoreBriefSummary(boxscore) {
  if (!boxscore) return null;
  return {
    awaySog: boxscore.away?.sog ?? null,
    homeSog: boxscore.home?.sog ?? null,
    awayGoalies: (boxscore.away?.goalies || []).map((g) => ({ name: g.name, shots: g.shots, ga: g.ga, savePct: g.savePct })),
    homeGoalies: (boxscore.home?.goalies || []).map((g) => ({ name: g.name, shots: g.shots, ga: g.ga, savePct: g.savePct })),
  };
}

function buildTimelineBriefItem(item, { spokenAway, spokenHome, enrichmentMap, clipMap }) {
  if (item.kind === 'moment') {
    const m = item.moment;
    const extra = enrichmentMap.get(item.id) || {};
    return {
      id: item.id,
      kind: m.type,
      period: item.period,
      clipDurationSec: Number((item.rawEnd - item.rawStart).toFixed(1)),
      team: toSpokenTeamName(m.team),
      player: m.player || '',
      jersey: m.jersey || '',
      goalType: m.goalType || '',
      clockTime: m.clockTime || '',
      assists: extra.assists?.length ? extra.assists : undefined,
      playerGoalNumberInGame: extra.playerGoalNumberInGame || undefined,
      milestone: extra.milestone || undefined,
      shotType: extra.shotType || undefined,
      shotZone: extra.shotZone || undefined,
      shotDistanceFt: extra.shotDistanceFt || undefined,
      playerStats: extra.playerStats || undefined,
      note: m.note || '',
      scoreBefore: `${spokenAway} ${item.scoreBefore.away} - ${item.scoreBefore.home} ${spokenHome}`,
      scoreAfter: `${spokenAway} ${item.scoreAfter.away} - ${item.scoreAfter.home} ${spokenHome}`,
      hasReplay: Boolean(m.replay),
      hasAttachedVideoClip: clipMap.has(item.id),
      title: item.title,
      subtitle: item.subtitle,
    };
  }
  return {
    id: item.id,
    kind: item.kind,
    period: item.period ?? null,
    nextPeriod: item.nextPeriod ?? null,
    score: `${spokenAway} ${item.awayScore} - ${item.homeScore} ${spokenHome}`,
    title: item.title,
    subtitle: item.subtitle,
  };
}

function normalizeScriptLines(rawLines, mode) {
  if (!Array.isArray(rawLines)) return [];
  return rawLines
    .filter((l) => l && String(l.text || '').trim())
    .map((l) => {
      const spk = mode === 'solo' ? 'PlayByPlay' : l.speaker === 'Color' ? 'Color' : 'PlayByPlay';
      return {
        speaker: spk,
        style: String(l.style || defaultStyleForSpeaker(spk)).trim(),
        text: String(l.text || '').trim(),
      };
    });
}

async function invokeCommentaryLlm({
  providers,
  settings,
  systemInstruction,
  promptText,
  clipMap,
  responseSchema,
  fetchImpl,
  timeoutMs,
  signal,
}) {
  signal?.throwIfAborted();
  const textOnlyPrompt = promptText.replace(/"hasAttachedVideoClip":\s*true/g, '"hasAttachedVideoClip": false') +
    '\nNo video is available. Use only supplied facts, never invent visual details.';
  const multimodalInput =
    clipMap && clipMap.size > 0
      ? [
          { type: 'text', text: promptText },
          ...[...clipMap.entries()].flatMap(([segId, clip]) => [
            { type: 'text', text: `Video clip for segment "${segId}" (mute, 2 fps):` },
            { type: 'video', data: clip.base64, mime_type: clip.mimeType },
          ]),
        ]
      : null;

  let parsed = null;
  let usedProvider = '';
  let usedModel = '';
  let usedVideoAnalysis = false;
  let lastError = null;

  const callGeminiInteractions = async (model, apiKey, inputPayload, reqTimeoutMs) => {
    const res = await fetchImpl('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model,
        system_instruction: systemInstruction,
        input: inputPayload,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: responseSchema,
        },
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(reqTimeoutMs)]) : AbortSignal.timeout(reqTimeoutMs),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 240)}`);
    }
    const json = await res.json();
    const text = extractInteractionText(json);
    return parseJsonFromLlmText(text);
  };

  for (const prov of providers) {
    if (prov.provider === 'google_ai_studio') {
      const candidateModels = [settings.scriptModel, ...(prov.models || [])]
        .filter(Boolean)
        .filter((m) => !/^gemini-(?:2\.5|2\.0|1\.5)-/i.test(m) && !/-tts\b/i.test(m));
      const models = [...new Set(candidateModels.length > 0 ? candidateModels : ['gemini-4-hydrogen'])];
      for (const model of models) {
        if (multimodalInput) {
          try {
            parsed = await callGeminiInteractions(model, prov.apiKey, multimodalInput, Math.max(timeoutMs, 120_000));
            usedProvider = prov.provider;
            usedModel = model;
            usedVideoAnalysis = true;
            break;
          } catch (err) {
            lastError = err;
            signal?.throwIfAborted();
            console.warn(`[highlights] Multimodal script call failed on ${model}; retrying text-only: ${err.message}`);
          }
        }
        try {
          parsed = await callGeminiInteractions(model, prov.apiKey, textOnlyPrompt, timeoutMs);
          usedProvider = prov.provider;
          usedModel = model;
          usedVideoAnalysis = false;
          break;
        } catch (err) {
          signal?.throwIfAborted();
          lastError = err;
        }
      }
      if (parsed) break;
    } else if (prov.provider === 'openrouter' || prov.provider === 'z.ai') {
      const url =
        prov.provider === 'openrouter'
          ? 'https://openrouter.ai/api/v1/chat/completions'
          : 'https://api.z.ai/api/paas/v4/chat/completions';
      const models = prov.models?.length ? prov.models : [prov.provider === 'openrouter' ? 'google/gemma-4-31b-it:free' : 'glm-5.3-flash'];
      for (const model of models) {
        try {
          const res = await fetchImpl(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${prov.apiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: systemInstruction },
                { role: 'user', content: textOnlyPrompt },
              ],
              response_format: { type: 'json_object' },
            }),
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 240)}`);
          }
          const json = await res.json();
          const text = json?.choices?.[0]?.message?.content || '';
          parsed = parseJsonFromLlmText(text);
          usedProvider = prov.provider;
          usedModel = model;
          break;
        } catch (err) {
          signal?.throwIfAborted();
          lastError = err;
        }
      }
      if (parsed) break;
    }
  }

  if (!parsed) {
    throw new Error(`Failed to generate commentary script: ${lastError?.message || 'All configured AI providers failed.'}`);
  }
  return { parsed, usedProvider, usedModel, usedVideoAnalysis };
}

export async function generateCommentaryScript({
  project,
  plan = {},
  meta = null,
  boxscore = null,
  analytics = null,
  videoPath = '',
  cacheDir = '',
  ffmpegBin = null,
  rootDir = getDataDir(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 60_000,
  signal,
} = {}) {
  const settings = normalizeHighlightSettings(project?.settings);
  const timeline = buildHighlightTimeline(project, plan, meta, boxscore);
  const mode = settings.commentaryMode;

  if (mode === 'none') {
    return {
      generatedAt: new Date().toISOString(),
      provider: 'none',
      model: 'none',
      usedVideoAnalysis: false,
      analyzedClipsCount: 0,
      segments: timeline.map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.subtitle,
        lines: [],
      })),
    };
  }

  const providers = readConfiguredAiProviders({ rootDir });
  if (providers.length === 0) {
    throw new Error('No AI provider configured in .auth/ai.json or .env (GEMINI_API_KEY).');
  }

  const spokenAway = toSpokenTeamName(project?.awayTeam || 'Away');
  const spokenHome = toSpokenTeamName(project?.homeTeam || 'Home');
  const spokenOur = toSpokenTeamName(project?.ourTeam || '');
  const enrichmentMap = enrichTimelineMomentsContext(timeline, { meta, boxscore, analytics });
  const boxscoreSummary = buildBoxscoreBriefSummary(boxscore);

  let clipMap = new Map();
  const hasGoogleProvider = providers.some((p) => p.provider === 'google_ai_studio');
  if (settings.analyzeClipsWithAi !== false && hasGoogleProvider && videoPath && fs.existsSync(videoPath)) {
    const ffBin = ffmpegBin || tryResolveBinary('ffmpeg');
    if (ffBin) {
      try {
        console.log('[highlights] Extracting video clips for AI script vision...');
        clipMap = await extractMomentClipsForAi({
          ffmpegBin: ffBin,
          signal,
          videoPath,
          timeline: timelineForVideo(timeline, plan, videoPath),
          cacheDir: cacheDir || path.dirname(videoPath),
        });
      } catch (err) {
        console.warn(`[highlights] Video clip extraction failed; continuing with text-only brief: ${err.message}`);
        clipMap = new Map();
      }
    }
  }

  const brief = {
    date: project?.date || '',
    location: meta?.location || '',
    awayTeam: project?.awayTeam,
    awayTeamSpoken: spokenAway,
    homeTeam: project?.homeTeam,
    homeTeamSpoken: spokenHome,
    ourTeamSpoken: spokenOur,
    preGameContext: project?.introContext || 'No standings provided; open with a lively matchup introduction.',
    boxscoreSummary,
    commentaryMode: mode,
    timelineSegments: timeline.map((item) => buildTimelineBriefItem(item, { spokenAway, spokenHome, enrichmentMap, clipMap })),
  };

  const systemInstruction = buildBroadcastSystemInstruction(
    mode,
    spokenAway,
    spokenHome,
    'Return ONLY valid JSON matching the requested schema with one segment per id in timelineSegments, in exact order.', settings.personality
  );
  const promptText = `Generate the broadcast commentary script JSON for this game:\n${JSON.stringify(brief, null, 2)}`;

  const { parsed, usedProvider, usedModel, usedVideoAnalysis } = await invokeCommentaryLlm({
    providers,
    settings,
    systemInstruction,
    promptText,
    clipMap,
    responseSchema: SCRIPT_RESPONSE_SCHEMA,
    fetchImpl,
    timeoutMs,
    signal,
  });

  const byId = new Map((Array.isArray(parsed.segments) ? parsed.segments : []).filter((s) => s?.id).map((s) => [s.id, s]));
  const normalizedSegments = timeline.map((item) => {
    const raw = byId.get(item.id);
    if (!raw || !Array.isArray(raw.lines) || raw.lines.length === 0) {
      return buildFallbackSegmentScript(item, project, mode);
    }
    const lines = normalizeScriptLines(raw.lines, mode);
    return {
      id: item.id,
      title: String(raw.title || item.title).trim(),
      subtitle: String(raw.subtitle || item.subtitle).trim(),
      lines: lines.length > 0 ? lines : buildFallbackSegmentScript(item, project, mode).lines,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    provider: usedProvider,
    model: usedModel,
    usedVideoAnalysis: Boolean(usedVideoAnalysis),
    analyzedClipsCount: usedVideoAnalysis ? clipMap.size : 0,
    segments: normalizedSegments.map((seg, i) => ({ ...seg, sourceSignature: scriptSignature(timeline[i], project) })),
  };
}

export async function rewriteCommentarySegment({
  project,
  plan = {},
  meta = null,
  boxscore = null,
  analytics = null,
  segmentId,
  instruction = '',
  videoPath = '',
  cacheDir = '',
  ffmpegBin = null,
  rootDir = getDataDir(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 45_000,
  signal,
} = {}) {
  const targetId = String(segmentId || '').trim();
  if (!targetId) {
    throw new Error('segmentId is required.');
  }
  const settings = normalizeHighlightSettings(project?.settings);
  const mode = settings.commentaryMode === 'none' ? 'duo' : settings.commentaryMode;

  const providers = readConfiguredAiProviders({ rootDir });
  if (providers.length === 0) {
    throw new Error('No AI provider configured in .auth/ai.json or .env (GEMINI_API_KEY).');
  }

  const timeline = buildHighlightTimeline(project, plan, meta, boxscore);
  const timelineIdx = timeline.findIndex((t) => t.id === targetId);
  const targetItem = timelineIdx >= 0 ? timeline[timelineIdx] : null;
  const existingSegs = Array.isArray(project?.script?.segments) ? project.script.segments : [];
  const existingIdx = existingSegs.findIndex((s) => s?.id === targetId);
  const existingSeg = existingIdx >= 0 ? existingSegs[existingIdx] : null;

  if (!targetItem && !existingSeg) {
    throw new Error(`Segment "${targetId}" not found.`);
  }

  const spokenAway = toSpokenTeamName(project?.awayTeam || 'Away');
  const spokenHome = toSpokenTeamName(project?.homeTeam || 'Home');
  const spokenOur = toSpokenTeamName(project?.ourTeam || '');
  const enrichmentMap = enrichTimelineMomentsContext(timeline, { meta, boxscore, analytics });

  let clipMap = new Map();
  const hasGoogleProvider = providers.some((p) => p.provider === 'google_ai_studio');
  if (
    settings.analyzeClipsWithAi !== false &&
    hasGoogleProvider &&
    targetItem?.kind === 'moment' &&
    videoPath &&
    fs.existsSync(videoPath)
  ) {
    const ffBin = ffmpegBin || tryResolveBinary('ffmpeg');
    if (ffBin) {
      try {
        clipMap = await extractMomentClipsForAi({
          ffmpegBin: ffBin,
          signal,
          videoPath,
          timeline: timelineForVideo([targetItem], plan, videoPath),
          cacheDir: cacheDir || path.dirname(videoPath),
        });
      } catch (err) {
        console.warn(`[highlights] Single-segment video extraction failed; rewriting from text brief: ${err.message}`);
        clipMap = new Map();
      }
    }
  }

  const neighborSeg = (seg) =>
    seg ? { id: seg.id, title: seg.title, lines: (seg.lines || []).map((l) => `${l.speaker}: ${l.text}`) } : null;
  const prevNeighbor = timelineIdx > 0
    ? existingSegs.find((s) => s?.id === timeline[timelineIdx - 1].id) || { id: timeline[timelineIdx - 1].id, title: timeline[timelineIdx - 1].title }
    : existingIdx > 0
      ? existingSegs[existingIdx - 1]
      : null;
  const nextNeighbor = timelineIdx >= 0 && timelineIdx + 1 < timeline.length
    ? existingSegs.find((s) => s?.id === timeline[timelineIdx + 1].id) || { id: timeline[timelineIdx + 1].id, title: timeline[timelineIdx + 1].title }
    : existingIdx >= 0 && existingIdx + 1 < existingSegs.length
      ? existingSegs[existingIdx + 1]
      : null;

  const targetBrief = targetItem
    ? buildTimelineBriefItem(targetItem, { spokenAway, spokenHome, enrichmentMap, clipMap })
    : { id: targetId, title: existingSeg.title || targetId, subtitle: existingSeg.subtitle || '' };

  const brief = {
    date: project?.date || '',
    location: meta?.location || '',
    awayTeam: project?.awayTeam,
    awayTeamSpoken: spokenAway,
    homeTeam: project?.homeTeam,
    homeTeamSpoken: spokenHome,
    ourTeamSpoken: spokenOur,
    preGameContext: project?.introContext || '',
    boxscoreSummary: buildBoxscoreBriefSummary(boxscore),
    commentaryMode: mode,
    targetSegment: targetBrief,
    currentDraft: existingSeg ? { title: existingSeg.title, subtitle: existingSeg.subtitle, lines: existingSeg.lines || [] } : null,
    surroundingContext: {
      previousSegment: neighborSeg(prevNeighbor),
      nextSegment: neighborSeg(nextNeighbor),
    },
    rewriteInstruction: String(instruction || '').trim() || 'Write a fresh, punchy broadcast alternative that stays natural and accurate to the play.',
  };

  const systemInstruction = buildBroadcastSystemInstruction(
    mode,
    spokenAway,
    spokenHome,
    'You are rewriting ONLY targetSegment while keeping continuity with surroundingContext and honoring rewriteInstruction. Return ONLY valid JSON for that single segment matching the requested schema.', settings.personality
  );
  const promptText = `Rewrite commentary lines for segment "${targetId}":\n${JSON.stringify(brief, null, 2)}`;

  const { parsed, usedProvider, usedModel, usedVideoAnalysis } = await invokeCommentaryLlm({
    providers,
    settings,
    systemInstruction,
    promptText,
    clipMap,
    responseSchema: SINGLE_SEGMENT_RESPONSE_SCHEMA,
    fetchImpl,
    timeoutMs,
    signal,
  });

  const candidate = Array.isArray(parsed?.segments) ? (parsed.segments.find((s) => s?.id === targetId) || parsed.segments[0]) : parsed;
  const fallbackItem = targetItem || { id: targetId, title: existingSeg?.title || targetId, subtitle: existingSeg?.subtitle || '', kind: 'moment', moment: { type: 'other' } };
  const lines = normalizeScriptLines(candidate?.lines, mode);
  const finalLines =
    lines.length > 0
      ? lines
      : existingSeg?.lines?.length
        ? existingSeg.lines
        : buildFallbackSegmentScript(fallbackItem, project, mode).lines;

  return {
    segment: {
      id: targetId,
      sourceSignature: targetItem ? scriptSignature(targetItem, project) : null,
      title: String(candidate?.title || targetItem?.title || existingSeg?.title || targetId).trim(),
      subtitle: String(candidate?.subtitle || targetItem?.subtitle || existingSeg?.subtitle || '').trim(),
      lines: finalLines,
    },
    provider: usedProvider,
    model: usedModel,
    usedVideoAnalysis: Boolean(usedVideoAnalysis),
  };
}

export function loadSavedHockeyVoices(rootDir) {
  if (!rootDir) return { playByPlay: null, color: null };
  const voicesPath = path.join(rootDir, '.auth', 'hockey-voices.json');
  const parsed = readJsonSafe(voicesPath, null);
  if (!parsed || typeof parsed !== 'object') return { playByPlay: null, color: null };
  return {
    playByPlay: parsed.playByPlay?.id ? parsed.playByPlay : null,
    color: parsed.color?.id ? parsed.color : null,
  };
}

export async function designHockeyBroadcastVoices({
  rootDir,
  sampleDir = null,
  apiKey,
  personality = 'broadcast',
  ttsModel = 'gemini-3.8-flash-tts',
  fetchImpl = globalThis.fetch,
  timeoutMs = 60_000,
} = {}) {
  if (!apiKey) {
    throw new Error('Google AI Studio API key is required for Gemini Voice Design.');
  }

  const specs = [
    {
      role: 'playByPlay',
      sampleFile: 'voice-playbyplay.wav',
      payload: {
        store: true,
        voice: {
          model: ttsModel,
          type: 'prompted',
          display_name: 'Hockey Play-by-Play Announcer',
          gender: 'male',
          language_code: 'en-US',
          prompted: {
            input:
              'A veteran North American NHL television hockey play-by-play announcer in his late 40s with a crisp, resonant, slightly gravelly arena broadcast voice, tight rhythmic delivery, and electric excitement on scoring plays.',
          },
        },
      },
    },
    {
      role: 'color',
      sampleFile: 'voice-color.wav',
      payload: {
        store: true,
        voice: {
          model: ttsModel,
          type: 'prompted',
          display_name: 'Hockey Color Analyst',
          gender: 'male',
          language_code: 'en-CA',
          prompted: {
            input:
              'A seasoned former pro ice hockey player turned TV color commentator in his early 50s with a warm, slightly raspy Canadian broadcast voice, quick wit, and relaxed studio authority.',
          },
        },
      },
    },
  ];

  const saved = { playByPlay: null, color: null };
  for (const spec of specs) {
    if (Object.hasOwn(personalities, personality) && personality !== 'broadcast') {
      spec.payload.voice.prompted.input = (spec.role === 'color' ? 'Warm, witty hockey analyst. ' : 'Clear, energetic play caller. ') + personalities[personality][1];
    }
    const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/voices', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(spec.payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`Gemini Voice Design failed for ${spec.role} (HTTP ${res.status}): ${errTxt.slice(0, 300)}`);
    }
    const json = await res.json();
    const voiceObj = json?.voice || json;
    const voiceId = voiceObj?.id || json?.id || '';
    if (!voiceId) {
      throw new Error(`Gemini Voice Design did not return a voice ID for ${spec.role}.`);
    }
    const sampleAudio = voiceObj?.sample_audio?.data || json?.sample_audio?.data || '';
    let writtenSampleFile = '';
    if (sampleAudio && sampleDir) {
      fs.mkdirSync(sampleDir, { recursive: true });
      const rawBuf = Buffer.from(sampleAudio, 'base64');
      const isRiff = rawBuf.length >= 12 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF';
      const wavBuf = isRiff ? rawBuf : wrapPcm16AsWav(rawBuf, 24000, 1);
      fs.writeFileSync(path.join(sampleDir, spec.sampleFile), wavBuf);
      writtenSampleFile = spec.sampleFile;
    }
    saved[spec.role] = {
      id: voiceId,
      displayName: spec.payload.voice.display_name,
      sampleFile: writtenSampleFile,
      createdAt: new Date().toISOString(),
    };
  }

  if (rootDir) {
    const voicesPath = path.join(rootDir, '.auth', 'hockey-voices.json');
    fs.mkdirSync(path.dirname(voicesPath), { recursive: true });
    fs.writeFileSync(voicesPath, JSON.stringify(saved, null, 2) + '\n', 'utf8');
  }
  return saved;
}

export function computeTtsCacheHash({ ttsModel, commentaryMode, playByPlayVoice, colorVoice, lines }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({
      ttsModel, commentaryMode, playByPlayVoice, colorVoice,
      lines: lines.map(({ speaker, style, text }) => ({ speaker, style, text })),
    }))
    .digest('hex')
    .slice(0, 16);
}

function speechLines(segment, norm) {
  return (Array.isArray(segment?.lines) ? segment.lines : [])
    .filter(l => l && String(l.text || '').trim())
    .map(l => ({
      speaker: norm.commentaryMode === 'solo' ? 'PlayByPlay' : l.speaker === 'Color' ? 'Color' : 'PlayByPlay',
      style: String(l.style || defaultStyleForSpeaker(l.speaker)).trim(),
      text: String(l.text || '').trim(),
    }));
}

// Standard paid rates from https://ai.google.dev/gemini-api/docs/pricing.
// A planning estimate only. Tokenization, retries and reasoning vary by request.
export function estimateHighlights({ project, plan, meta, boxscore, cacheDir, google = true, now = Date.now(), momentId }) {
  const s = normalizeHighlightSettings(project.settings);
  const selection = momentId ? { ...project, moments: project.moments.map(m => m.id === momentId ? { ...m, included: true } : m) } : project;
  const timeline = buildHighlightTimeline(selection, plan, meta, boxscore).filter(t => !momentId || momentId === t.id);
  const result = { calls: 0, cached: 0, seconds: 0, stale: [], missing: [], scriptUsd: 0, voiceUsd: 0, inputTokens: 0, outputTokens: 0 };
  if (s.commentaryMode === 'none') return result;
  const segs = new Map((project.script?.segments || []).map(seg => [seg.id, seg]));
  const requested = new Set();
  let characters = 0;
  let videoSeconds = 0;
  for (const item of timeline) {
    const seg = segs.get(item.id);
    if (!seg?.lines?.length) result.missing.push(item.id);
    else if (seg.sourceSignature && seg.sourceSignature !== scriptSignature(item, project)) result.stale.push(item.id);
    if (google && s.analyzeClipsWithAi && item.moment) videoSeconds += 6;
    if (s.voiceProvider === 'none') continue;
    const lines = speechLines(seg?.lines?.length ? seg : buildFallbackSegmentScript(item, project, s.commentaryMode), s);
    if (!lines.length) continue;
    const hash = computeTtsCacheHash({ ...s, lines });
    const wav = path.join(cacheDir, 'tts-' + hash + '.wav');
    if (requested.has(hash) || (fs.existsSync(wav) && fs.statSync(wav).size > 44)) {
      result.cached++;
      continue;
    }
    requested.add(hash);
    result.calls++;
    characters += JSON.stringify(lines).length;
    for (const line of lines) result.seconds += line.text.split(/\s+/).length / 2.6;
  }
  result.seconds = Math.ceil(result.seconds);
  result.inputTokens = 1200 + Math.ceil((JSON.stringify(timeline).length + (project.introContext || '').length) / 4) + videoSeconds * 260;
  result.outputTokens = timeline.length * (s.commentaryMode === 'duo' ? 160 : 100);
  result.scriptUsd = google && s.scriptModel === 'gemini-4-hydrogen'
    ? (1.50 * result.inputTokens + 7.50 * result.outputTokens) / 1e6 : null;
  const rate = { 'gemini-3.8-flash-tts': 9, 'gemini-3.8-flash-lite-tts': 6 }[s.ttsModel];
  result.voiceUsd = result.calls === 0 ? 0 : !rate ? null :
    (characters / 4 * 0.50 + result.seconds * 25 * rate) * (now < Date.UTC(2027, 0, 1) ? 1 : 2) / 1e6;
  return result;
}

export async function synthesizeCommentarySegment({
  segment,
  settings = {},
  cacheDir,
  apiKey,
  fetchImpl = globalThis.fetch,
  ffprobeBin = null,
  timeoutMs = 60_000,
} = {}) {
  const norm = normalizeHighlightSettings(settings);
  const lines = speechLines(segment, norm);

  if (lines.length === 0 || norm.commentaryMode === 'none' || norm.voiceProvider === 'none') {
    return { wavPath: null, durationSec: 0, cached: false, filename: null };
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const hash = computeTtsCacheHash({
    ttsModel: norm.ttsModel,
    commentaryMode: norm.commentaryMode,
    playByPlayVoice: norm.playByPlayVoice,
    colorVoice: norm.colorVoice,
    lines,
  });
  const filename = `tts-${hash}.wav`;
  const wavPath = path.join(cacheDir, filename);

  if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 44) {
    return {
      wavPath,
      filename,
      durationSec: probeAudioDuration(ffprobeBin, wavPath),
      cached: true,
    };
  }

  if (!apiKey) {
    throw new Error('Google AI Studio API key is required for Gemini 3.8 TTS commentary.');
  }

  const distinctSpeakers = [...new Set(lines.map((l) => l.speaker))];
  const useMultiSpeaker = norm.commentaryMode === 'duo' && distinctSpeakers.length >= 2;
  const singleVoice = distinctSpeakers[0] === 'Color' ? norm.colorVoice : norm.playByPlayVoice;

  const content = lines.map((l) => ({
    type: 'text',
    text: l.text,
    annotations: [
      {
        type: 'speech_metadata',
        ...(useMultiSpeaker ? { speaker: l.speaker } : {}),
        style: l.style,
      },
    ],
  }));

  const speechConfig = useMultiSpeaker
    ? {
        speakers: [
          { speaker: 'PlayByPlay', voice: norm.playByPlayVoice },
          { speaker: 'Color', voice: norm.colorVoice },
        ],
      }
    : [{ voice: singleVoice }];

  const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      model: norm.ttsModel,
      input: [{ type: 'user_input', content }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: speechConfig },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`Gemini TTS failed (HTTP ${res.status}): ${errTxt.slice(0, 300)}`);
  }

  const json = await res.json();
  const audioBlock = extractInteractionAudio(json);
  if (!audioBlock?.data) {
    throw new Error('Gemini TTS response did not include audio output.');
  }

  const rawBuf = Buffer.from(audioBlock.data, 'base64');
  const isRiff = rawBuf.length >= 12 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF';
  const wavBuf = isRiff ? rawBuf : wrapPcm16AsWav(rawBuf, 24000, 1);

  try {
    writeFileAtomically(wavPath, wavBuf);
  } catch (err) {
    if (!(fs.statSync(wavPath, { throwIfNoEntry: false })?.size > 44)) throw err;
  }

  return {
    wavPath,
    filename,
    durationSec: probeAudioDuration(ffprobeBin, wavPath),
    cached: false,
  };
}

export async function prepareHighlightHorn(ffmpegBin, cacheDir, customFile = '') {
  const custom = String(customFile || '').trim();
  if (custom && !fs.existsSync(custom)) throw new Error('Custom goal horn file not found.');
  const filename = custom ? 'goal-horn-' + digest(mediaSignature(path.resolve(custom))) + '.wav' : 'goal-horn-synth.wav';
  return ensureGoalHornWav(ffmpegBin, path.join(cacheDir, filename), custom);
}

export async function ensureGoalHornWav(ffmpegBin, outPath, customFile = '') {
  if (fs.statSync(outPath, { throwIfNoEntry: false })?.size > 44) return outPath;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const custom = String(customFile || '').trim();
  const tempPath = outPath + '.' + crypto.randomUUID() + '.wav';
  // Punchy 2-blast multi-tone arena air horn (3.4s total).
  const expr =
    '(0.45*sin(2*PI*116.5*t)+0.40*sin(2*PI*146.8*t)+0.35*sin(2*PI*185.0*t)+0.28*sin(2*PI*233.1*t)' +
    '+0.20*sin(2*PI*293.7*t)+0.15*sin(2*PI*370.0*t)+0.12*sin(2*PI*466.2*t))' +
    '*(between(t,0.03,1.35)*min(1,(t-0.03)/0.04)*min(1,(1.35-t)/0.12)' +
    '+between(t,1.58,3.15)*min(1,(t-1.58)/0.04)*min(1,(3.15-t)/0.22))';
  const inputArgs = custom
    ? ['-i', custom, '-t', '4.5', '-af', 'aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo']
    : ['-f', 'lavfi', '-i', "aevalsrc='" + expr + "':s=48000:d=3.4", '-af',
      'highpass=f=85,lowpass=f=2400,aecho=0.8:0.75:45|90:0.35|0.2,alimiter=limit=0.92,aformat=sample_fmts=s16:channel_layouts=stereo'];
  try {
    await runCommand(ffmpegBin, ['-y', ...inputArgs, tempPath]);
    try {
      fs.renameSync(tempPath, outPath);
    } catch (err) {
      if (!(fs.statSync(outPath, { throwIfNoEntry: false })?.size > 44)) throw err;
    }
  } finally {
    try { fs.rmSync(tempPath, { force: true }); } catch { /* A player may still hold the file. */ }
  }
  return outPath;
}

export async function ensureReplayStingerWav(ffmpegBin, outPath) {
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1000) {
    return outPath;
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const expr =
    '(0.35*sin(2*PI*(160+280*t)*t)+0.22*sin(2*PI*(320+420*t)*t))' +
    '*sin(PI*min(1,max(0,t/0.48)))*sin(PI*min(1,max(0,t/0.48)))';
  await runCommand(ffmpegBin, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `aevalsrc='${expr}':s=48000:d=0.48`,
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=c=pink:r=48000:a=0.18:d=0.48',
    '-filter_complex',
    '[1:a]highpass=f=450,lowpass=f=1800,afade=t=in:st=0:d=0.16,afade=t=out:st=0.22:d=0.26[whoosh];' +
      '[0:a][whoosh]amix=inputs=2:duration=first:normalize=0,highpass=f=140,lowpass=f=2400,alimiter=limit=0.85,aformat=sample_fmts=s16:channel_layouts=stereo[out]',
    '-map',
    '[out]',
    outPath,
  ]);
  return outPath;
}

function getTargetDimensions(srcWidth, srcHeight, upscale) {
  if (upscale && UPSCALE_DIMENSIONS[upscale]) {
    return UPSCALE_DIMENSIONS[upscale];
  }
  const w = Math.max(320, Math.floor((Number(srcWidth) || 1280) / 2) * 2);
  const h = Math.max(180, Math.floor((Number(srcHeight) || 720) / 2) * 2);
  return { width: w, height: h };
}

function buildAtempoChain(speed) {
  const s = clampNum(speed, 0.25, 1.0, 0.5);
  if (Math.abs(s - 1.0) < 0.01) return '';
  const filters = [];
  let remaining = s;
  while (remaining < 0.5 - 0.001) {
    filters.push('atempo=0.5');
    remaining = remaining / 0.5;
  }
  filters.push(`atempo=${Number(remaining.toFixed(3))}`);
  return filters.join(',');
}

function buildReplayBadgeFilters(width, height, hasDrawtext) {
  if (!hasDrawtext) return [];
  const fontOpt = resolveDrawtextFontOption();
  const s = Math.max(0.5, height / 720);
  const pillW = Math.round(134 * s);
  const pillH = Math.round(36 * s);
  const padX = Math.round(28 * s);
  const padY = Math.round(24 * s);
  const pillX = Math.max(8, width - pillW - padX);
  const pillY = padY;
  const dotSize = Math.max(6, Math.round(10 * s));
  const dotX = pillX + Math.round(12 * s);
  const dotY = pillY + Math.round((pillH - dotSize) / 2);
  const txtX = dotX + dotSize + Math.round(10 * s);
  const txtY = pillY + Math.round((pillH - Math.round(18 * s)) / 2);
  const fontSize = Math.max(12, Math.round(19 * s));
  const prefix = fontOpt ? (fontOpt.endsWith(':') ? fontOpt : `${fontOpt}:`) : '';
  return [
    `drawbox=x=${pillX}:y=${pillY}:w=${pillW}:h=${pillH}:color=black@0.68:t=fill`,
    `drawbox=x=${dotX}:y=${dotY}:w=${dotSize}:h=${dotSize}:color=#ef4444@0.95:t=fill`,
    `drawtext=${prefix}text='REPLAY':fontcolor=white@0.96:fontsize=${fontSize}:x=${txtX}:y=${txtY}`,
  ];
}

function buildVideoFramingFilters({
  inputPad,
  outputPad,
  tag,
  width,
  height,
  fps,
  speed = 1,
  clipDur,
  item,
  isReplay = false,
  vertical = false,
  replayBadge = false,
  hasDrawtext = false,
}) {
  const speedFilter = speed !== 1 ? 'setpts=(PTS-STARTPTS)/' + speed + ',' : 'setpts=PTS-STARTPTS,';
  let framing = speedFilter;
  let zoomedReplay = false;
  const badgeFilters = isReplay && replayBadge ? buildReplayBadgeFilters(width, height, hasDrawtext) : [];
  if (isReplay && Number(item.moment?.zoom) > 1) {
    const zoom = clampNum(item.moment.zoom, 1, 2.5, 1);
    const x = clampNum(item.moment.focusX, 0, 1, 0.5);
    const y = clampNum(item.moment.focusY, 0, 1, 0.5);
    // Ease from the center toward the selected point during the opening second.
    const pan = (size, out, focus) => {
      const center = '(' + size + '-' + out + ')/2';
      const target = 'clip(' + focus + '*' + size + '-' + out + '/2,0,' + size + '-' + out + ')';
      return "'" + center + '+(' + target + '-' + center + ")*clip(t/0.9,0,1)'";
    };
    const crop = 'crop=trunc(iw/' + zoom + '/2)*2:trunc(ih/' + zoom + '/2)*2:' + pan('iw','ow',x) + ':' + pan('ih','oh',y);
    framing += crop + ',';
    zoomedReplay = true;
  }
  const outroFade = !vertical && item.kind === 'outro' && clipDur > 2 ? [`fade=t=out:st=${Number((clipDur - 1.5).toFixed(2))}:d=1.5`] : [];

  if (vertical) {
    const foregroundCrop = zoomedReplay ? '' : 'crop=iw*0.80:ih:iw*0.10:0,';
    const post = [...badgeFilters, `trim=duration=${clipDur},settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p`].join(',');
    return [
      `${inputPad}${framing}fps=${fps},setsar=1,split=2[bgsrc_${tag}][fgsrc_${tag}]`,
      `[bgsrc_${tag}]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=24:3,eq=brightness=-0.16:saturation=0.85[bg_${tag}]`,
      `[fgsrc_${tag}]${foregroundCrop}scale=${width}:-2:flags=lanczos[fg_${tag}]`,
      `[bg_${tag}][fg_${tag}]overlay=(W-w)/2:(H-h)/2,${post}${outputPad}`,
    ];
  }

  const parts = [
    `${framing}fps=${fps}`,
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    ...badgeFilters,
    ...outroFade,
    `trim=duration=${clipDur},settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p`,
  ];
  return [`${inputPad}${parts.join(',')}${outputPad}`];
}

function buildHornFilter(inputIdx, hornDelayMs, settings, hasComm) {
  const fullV = Number(settings.sirenVolume) || 0.55;
  if (settings.hornSmartDuck !== false && hasComm) {
    const duckedV = Number((fullV * 0.34).toFixed(3));
    return (
      `[${inputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      `volume='if(lt(t,0.85),${fullV},if(lt(t,1.35),${fullV}-(${fullV}-${duckedV})*(t-0.85)/0.5,${duckedV}))':eval=frame,` +
      `adelay=${hornDelayMs}|${hornDelayMs}[horn]`
    );
  }
  return `[${inputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${fullV},adelay=${hornDelayMs}|${hornDelayMs}[horn]`;
}

export function buildHighlightChaptersText(timeline, clipDurations = [], fadeSec = 0) {
  const lines = [];
  let cursorSec = 0;
  const effectiveFade = Number(fadeSec) >= 0.1 ? Number(fadeSec) : 0;

  for (let i = 0; i < (timeline || []).length; i++) {
    const item = timeline[i];
    const ts = i === 0 ? '00:00' : formatClockSec(cursorSec);
    let label = item.title || item.id;
    if (item.kind === 'intro') {
      label = 'Pre-Game Intro';
    } else if (item.kind === 'period-break') {
      label = item.title || `End of Period ${item.period}`;
    } else if (item.kind === 'outro') {
      label = 'Final Wrap-Up';
    } else if (item.kind === 'moment' && item.moment) {
      const m = item.moment;
      if (m.type === 'goal') {
        const teamPart = m.team ? `${m.team} ` : '';
        const scorePart = item.scoreAfter ? `(${item.scoreAfter.away}-${item.scoreAfter.home})` : '';
        const playerPart = m.player ? ` - ${m.player}` : '';
        label = `Goal - ${teamPart}${scorePart}${playerPart}`.replace(/\s{2,}/g, ' ').trim();
      } else {
        const typeName = MOMENT_TYPE_LABELS[m.type] || 'Highlight';
        const teamPart = m.team ? ` - ${m.team}` : '';
        const playerPart = m.player ? ` - ${m.player}` : '';
        label = `${typeName}${teamPart}${playerPart}`;
      }
    }
    lines.push(`${ts} ${label}`);
    const dur = Math.max(0, Number(clipDurations[i]) || 0);
    cursorSec = Math.max(0, cursorSec + dur - (i < timeline.length - 1 ? effectiveFade : 0));
  }

  return lines.length > 0 ? lines.join('\n') + '\n' : '';
}

export function computeMomentAudioTiming({
  momentOffset,
  baseLiveDur,
  replayNetDur = 0,
  commentaryDur = 0,
  fadeSec = 0,
  isGoal = false,
  commOffsetSec = null,
  maxLiveDur = Infinity,
}) {
  const hasComm = Number(commentaryDur) > 0;
  const hasExplicitOffset =
    commOffsetSec !== null &&
    commOffsetSec !== undefined &&
    commOffsetSec !== '' &&
    Number.isFinite(Number(commOffsetSec));
  const offsetSec = hasExplicitOffset
    ? clampNum(commOffsetSec, -6, 4, isGoal ? -1.5 : 0)
    : isGoal
      ? -1.5
      : 0;
  const idealCommStart = hasComm
    ? Number(Math.max(0.25, momentOffset + offsetSec).toFixed(2))
    : 0.45;
  const neededTotalDur = hasComm ? idealCommStart + commentaryDur + 0.9 + fadeSec : baseLiveDur + replayNetDur;
  const rawLiveDur = Math.max(baseLiveDur, neededTotalDur - replayNetDur);
  const liveDur = Number(Math.min(maxLiveDur, Math.max(3, rawLiveDur)).toFixed(3));
  const totalDur = Number((liveDur + replayNetDur).toFixed(3));
  const commStartSec = hasComm
    ? Number(Math.max(0.25, Math.min(idealCommStart, Math.max(0.25, totalDur - commentaryDur - 0.5 - fadeSec))).toFixed(2))
    : 0.45;
  return { liveDur, totalDur, commStartSec };
}

async function renderSingleHighlightClip({
  ffmpegBin,
  inputPath,
  videoDuration,
  hasRinkAudio,
  item,
  scriptSeg,
  commentaryWav,
  commentaryDur,
  hornWav,
  stingerWav = null,
  hasDrawtext = false,
  vertical = false,
  faststart = false,
  settings,
  width,
  height,
  fps,
  encoderName,
  outClipPath,
}) {
  const args = ['-y'];
  const filterParts = [];
  const fadeSec = settings.transitionSec || 0;
  const hasComm = Boolean(commentaryWav && commentaryDur > 0);
  const duckVal = settings.rinkAudioDuck;
  const rinkAudio = index => (hasRinkAudio ? '[' + index + ':a]aresample=48000' : 'anullsrc=r=48000:cl=stereo') +
    ',aformat=sample_fmts=fltp:channel_layouts=stereo';
  if (settings.broadcastGraphics && !hasDrawtext) throw new Error('Broadcast graphics require FFmpeg with drawtext. Disable graphics or install a compatible FFmpeg.');
  let analystStart;
  if (hasComm && item.moment?.type === 'goal' && autoSyncEnabled(item.moment)) {
    const timing = goalCallTiming(speechLines(scriptSeg, settings), commentaryDur, fs.readFileSync(commentaryWav));
    const lead = timing.lead;
    analystStart = timing.analystStart;
    item = { ...item, moment: { ...item.moment, commOffsetSec: -lead } };
  }
  const endOfSource = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : Infinity;
  const endOfPeriod = Math.min(item.segEnd ?? Infinity, endOfSource);
  const requireFootage = (duration) => {
    if (duration < 1 / fps) throw new Error('No usable footage for ' + item.id + '. Check its timestamp and period boundaries.');
  };
  const addGraphics = (current, duration) => {
    if (!settings.broadcastGraphics) return;
    filterParts.push('[vout]' + broadcastFilters(current, width, height, duration, vertical).join(',') + '[vgfx]');
  };

  if (item.kind === 'moment' && item.moment?.replay) {
    const baseStart = Number(item.rawStart) || 0;
    const baseEnd = Number(item.rawEnd) || baseStart + 8;
    const rLead = clampNum(item.moment?.replayLeadSec ?? settings.replayLeadSec, 0.5, 10, 2.5);
    const rTail = clampNum(item.moment?.replayTailSec ?? settings.replayTailSec, 0.5, 10, 1.5);
    const rSpeed = clampNum(item.moment?.replaySpeed ?? settings.replaySpeed, 0.25, 1.0, 0.5);

    const replaySrcStart = Math.max(item.segStart ?? 0, item.moment.rawTime - rLead);
    const replaySrcEnd = Math.min(endOfPeriod, item.moment.rawTime + rTail);
    const replaySrcDur = Number((replaySrcEnd - replaySrcStart).toFixed(3));
    const actualStart = baseStart;
    const maxLiveDur = endOfPeriod - actualStart;
    requireFootage(replaySrcDur);
    requireFootage(maxLiveDur);

    const replayOutDur = Number((replaySrcDur / rSpeed).toFixed(3));
    const replayXfade = Math.min(0.3, Number((Math.min(replayOutDur, maxLiveDur) * 0.2).toFixed(3)));
    const replayNetDur = Math.max(0, replayOutDur - replayXfade);
    const momentOffset = Math.max(0, item.moment.rawTime - actualStart);
    const baseLiveDur = Math.max(0, Math.min(baseEnd - actualStart, maxLiveDur));
    const isGoal = item.moment?.type === 'goal';
    const rawOffset = item.moment?.commOffsetSec;
    const momentCommOffset =
      rawOffset !== null && rawOffset !== undefined && rawOffset !== '' && Number.isFinite(Number(rawOffset))
        ? Number(rawOffset)
        : isGoal
          ? settings.defaultGoalCommOffsetSec
          : settings.defaultMomentCommOffsetSec;
    const { liveDur, totalDur, commStartSec } = computeMomentAudioTiming({
      momentOffset,
      baseLiveDur,
      replayNetDur,
      commentaryDur: hasComm ? commentaryDur : 0,
      fadeSec,
      isGoal,
      commOffsetSec: momentCommOffset,
      maxLiveDur,
    });

    // Delay only the second speaker, and only where a clear pause and spare
    // replay time exist. Avoid clipping the end of the take at a crossfade.
    const pause = analystStart ? Math.max(0, Math.min(
      liveDur - commStartSec - analystStart,
      totalDur - commStartSec - commentaryDur - 0.5 - fadeSec
    )) : 0;
    const updatedItem = { ...item, momentOffset };
    const commDelayMs = Math.round(commStartSec * 1000);
    const commEndSec = Number((commStartSec + commentaryDur + pause + 0.3).toFixed(2));

    args.push('-ss', String(actualStart), '-t', String(liveDur), '-i', inputPath);
    args.push('-ss', String(replaySrcStart), '-t', String(replaySrcDur), '-i', inputPath);

    const xfadeOffset = Math.max(0, Number((liveDur - replayXfade).toFixed(3)));
    filterParts.push(
      ...buildVideoFramingFilters({
        inputPad: '[0:v]',
        outputPad: '[vlive]',
        tag: 'live',
        width,
        height,
        fps,
        speed: 1,
        clipDur: liveDur,
        item: updatedItem,
        isReplay: false,
        vertical,
        replayBadge: settings.replayBadge !== false,
        hasDrawtext,
      }),
      ...buildVideoFramingFilters({
        inputPad: '[1:v]',
        outputPad: '[vreplay]',
        tag: 'rep',
        width,
        height,
        fps,
        speed: rSpeed,
        clipDur: replayOutDur,
        item: updatedItem,
        isReplay: true,
        vertical,
        replayBadge: settings.replayBadge !== false,
        hasDrawtext,
      }),
      `[vlive][vreplay]xfade=transition=fade:duration=${replayXfade}:offset=${xfadeOffset}[vout]`
    );

    addGraphics(updatedItem, totalDur);
    const atempoFilter = buildAtempoChain(rSpeed);
    filterParts.push(
      `${rinkAudio(0)},apad,atrim=0:${liveDur},asetpts=PTS-STARTPTS[alive]`,
      `${rinkAudio(1)}${atempoFilter ? ',' + atempoFilter : ''},volume=0.14,apad,atrim=0:${replayOutDur},asetpts=PTS-STARTPTS[areplay]`
    );
    if (hasComm) {
      filterParts.push(
        `[alive][areplay]acrossfade=d=${replayXfade}:c1=tri:c2=tri,apad,atrim=0:${totalDur},asetpts=PTS-STARTPTS,` +
          `volume='if(between(t,${commStartSec},${commEndSec}),${duckVal},0.92)':eval=frame[rink]`
      );
    } else {
      filterParts.push(
        `[alive][areplay]acrossfade=d=${replayXfade}:c1=tri:c2=tri,apad,atrim=0:${totalDur},asetpts=PTS-STARTPTS[rink]`
      );
    }

    const mixLabels = ['[rink]'];
    let nextInputIdx = 2;
    if (hasComm) {
      args.push('-i', commentaryWav);
      const source = '[' + nextInputIdx + ':a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
      if (pause > 0.05) {
        const split = (analystStart - 0.15).toFixed(3);
        filterParts.push(
          source + ',asplit=2[call][analysis]',
          '[call]atrim=end=' + split + ',asetpts=PTS-STARTPTS,apad=pad_dur=' + pause.toFixed(3) + '[first]',
          '[analysis]atrim=start=' + split + ',asetpts=PTS-STARTPTS[second]',
          '[first][second]concat=n=2:v=0:a=1,adelay=' + commDelayMs + ':all=1[comm]'
        );
      } else {
        filterParts.push(source + ',adelay=' + commDelayMs + ':all=1[comm]');
      }
      mixLabels.push('[comm]');
      nextInputIdx++;
    }
    const hasHorn = Boolean(hornWav && settings.sirenEnabled && item.moment?.siren);
    if (hasHorn) {
      const hornOffsetSec = settings.hornSmartDuck !== false && hasComm ? 0.15 : 0.25;
      const hornDelayMs = Math.round(Math.max(0.15, momentOffset + hornOffsetSec) * 1000);
      args.push('-i', hornWav);
      filterParts.push(buildHornFilter(nextInputIdx, hornDelayMs, settings, hasComm));
      mixLabels.push('[horn]');
      nextInputIdx++;
    }
    const hasStinger = Boolean(stingerWav && settings.replayStinger !== false);
    if (hasStinger) {
      const stingerDelayMs = Math.round(Math.max(0, xfadeOffset - 0.12) * 1000);
      args.push('-i', stingerWav);
      filterParts.push(
        `[${nextInputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.32,adelay=${stingerDelayMs}|${stingerDelayMs}[stinger]`
      );
      mixLabels.push('[stinger]');
      nextInputIdx++;
    }

    if (mixLabels.length === 1) {
      filterParts.push(`[rink]alimiter=limit=0.95[aout]`);
    } else {
      filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0,alimiter=limit=0.95[aout]`);
    }
  } else {
    const baseStart = Number(item.rawStart) || 0;
    const baseEnd = Number(item.rawEnd) || baseStart + 8;
    const fadeOutSec = !vertical && item.kind === 'outro' ? 1.5 : 0;

    let actualStart = baseStart;
    let clipDur = Math.max(3, baseEnd - baseStart);
    let commStartSec = 0.45;
    let updatedItem = item;

    if (item.kind === 'intro') {
      commStartSec = 0.45;
      const needed = Math.max(settings.introClipSec, hasComm ? commStartSec + commentaryDur + 1.2 + fadeSec : 0, 4);
      const maxEnd = Math.min(endOfPeriod, actualStart + needed);
      clipDur = Number((maxEnd - actualStart).toFixed(3));
    } else if (item.kind === 'period-break') {
      commStartSec = 0.45;
      const needed = Math.max(settings.intermissionCardSec, hasComm ? commStartSec + commentaryDur + 1.2 + fadeSec : 0, 4);
      const periodEnd = Math.min(endOfPeriod, baseEnd);
      const periodStart = Math.max(0, Number(item.segStart) || 0);
      actualStart = Math.max(periodStart, periodEnd - needed);
      clipDur = Number((periodEnd - actualStart).toFixed(3));
      if (hasComm) {
        commStartSec = Number(Math.max(0.25, Math.min(0.45, Math.max(0.25, clipDur - commentaryDur - 0.5 - fadeSec))).toFixed(2));
      }
    } else if (item.kind === 'outro') {
      commStartSec = 0.45;
      const needed = Math.max(settings.outroClipSec, hasComm ? commStartSec + commentaryDur + fadeOutSec + 0.6 : 0, 4);
      const actualEnd = Math.min(baseEnd, endOfPeriod);
      actualStart = Math.max(item.segStart ?? 0, actualEnd - needed);
      clipDur = Number((actualEnd - actualStart).toFixed(3));
    } else {
      const momentOffset = Number(Math.max(0.5, item.moment.rawTime - actualStart).toFixed(2));
      const baseLiveDur = Math.max(3, baseEnd - actualStart);
      const isGoal = item.moment?.type === 'goal';
      const rawOffset = item.moment?.commOffsetSec;
      const momentCommOffset =
        rawOffset !== null && rawOffset !== undefined && rawOffset !== '' && Number.isFinite(Number(rawOffset))
          ? Number(rawOffset)
          : isGoal
            ? settings.defaultGoalCommOffsetSec
            : settings.defaultMomentCommOffsetSec;
      const initialTiming = computeMomentAudioTiming({
        momentOffset,
        baseLiveDur,
        replayNetDur: 0,
        commentaryDur: hasComm ? commentaryDur : 0,
        fadeSec,
        isGoal,
        commOffsetSec: momentCommOffset,
      });
      const needed = initialTiming.totalDur;
      let actualEnd = actualStart + needed;
      if (Number.isFinite(item.segEnd)) {
        actualEnd = Math.min(endOfPeriod, actualEnd);
        if (actualEnd - actualStart < needed && Number.isFinite(item.segStart)) {
          actualStart = Math.max(item.segStart, actualEnd - needed);
        }
      } else {
        actualEnd = Math.min(endOfSource, actualEnd);
      }
      clipDur = Number((actualEnd - actualStart).toFixed(3));
      const newOffset = Number(Math.max(0.5, item.moment.rawTime - actualStart).toFixed(2));
      updatedItem = { ...item, momentOffset: newOffset };
      if (hasComm) {
        commStartSec = computeMomentAudioTiming({
          momentOffset: newOffset,
          baseLiveDur: clipDur,
          replayNetDur: 0,
          commentaryDur,
          fadeSec,
          isGoal,
          commOffsetSec: momentCommOffset,
          maxLiveDur: clipDur,
        }).commStartSec;
      }
    }

    requireFootage(clipDur);
    args.push('-ss', String(actualStart), '-t', String(clipDur), '-i', inputPath);

    filterParts.push(
      ...buildVideoFramingFilters({
        inputPad: '[0:v]',
        outputPad: '[vout]',
        tag: 'main',
        width,
        height,
        fps,
        speed: 1,
        clipDur,
        item: updatedItem,
        isReplay: false,
        vertical,
        replayBadge: false,
        hasDrawtext,
      })
    );

    const hasHorn = Boolean(hornWav && item.kind === 'moment' && settings.sirenEnabled && item.moment?.siren);
    const commDelayMs = Math.round(commStartSec * 1000);
    const commEndSec = Number((commStartSec + commentaryDur + 0.3).toFixed(2));
    addGraphics(updatedItem, clipDur);
    const introFadeIn = item.kind === 'intro' ? 'afade=t=in:st=0:d=0.6,' : '';

    if (hasComm) {
      filterParts.push(
        `${rinkAudio(0)},apad,atrim=0:${clipDur},asetpts=PTS-STARTPTS,${introFadeIn}` +
          `volume='if(between(t,${commStartSec},${commEndSec}),${duckVal},0.92)':eval=frame[rink]`
      );
    } else {
      filterParts.push(
        `${rinkAudio(0)},apad,atrim=0:${clipDur},asetpts=PTS-STARTPTS${introFadeIn ? ',' + introFadeIn.slice(0, -1) : ''}[rink]`
      );
    }

    const mixLabels = ['[rink]'];
    let nextInputIdx = 1;
    if (hasComm) {
      args.push('-i', commentaryWav);
      filterParts.push(
        `[${nextInputIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${commDelayMs}|${commDelayMs}[comm]`
      );
      mixLabels.push('[comm]');
      nextInputIdx++;
    }
    if (hasHorn) {
      const hornOffsetSec = settings.hornSmartDuck !== false && hasComm ? 0.15 : 0.25;
      const hornDelayMs = Math.round(Math.max(0.15, updatedItem.momentOffset + hornOffsetSec) * 1000);
      args.push('-i', hornWav);
      filterParts.push(buildHornFilter(nextInputIdx, hornDelayMs, settings, hasComm));
      mixLabels.push('[horn]');
      nextInputIdx++;
    }

    const outroFade =
      !vertical && item.kind === 'outro' && clipDur > 2 ? `,afade=t=out:st=${Number((clipDur - 1.5).toFixed(2))}:d=1.5` : '';
    if (mixLabels.length === 1) {
      filterParts.push(`[rink]alimiter=limit=0.95${outroFade}[aout]`);
    } else {
      filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0,alimiter=limit=0.95${outroFade}[aout]`);
    }
  }

  const runWithEnc = async (enc) => {
    const cmdArgs = [
      ...args,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      settings.broadcastGraphics ? '[vgfx]' : '[vout]',
      '-map',
      '[aout]',
      ...getVideoEncoderArgs(enc, vertical ? null : settings.upscale || null),
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      ...(faststart ? ['-movflags', '+faststart'] : []),
      outClipPath,
    ];
    await runCommand(ffmpegBin, cmdArgs);
  };

  try {
    await runWithEnc(encoderName);
  } catch (err) {
    if (!encoderName) throw err;
    console.warn(`Hardware encoder ${encoderName} failed on ${item.id}; retrying with libx264...`);
    await runWithEnc(null);
  }

  return outClipPath;
}

function sameFile(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  if (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b) return true;
  const first = fs.statSync(a, { throwIfNoEntry: false });
  const second = fs.statSync(b, { throwIfNoEntry: false });
  return Boolean(first?.ino && first.ino === second?.ino && first.dev === second.dev);
}

export async function renderHighlightsVideo({
  ffmpegBin,
  ffprobeBin,
  inputPath,
  plan,
  meta = null,
  boxscore = null,
  project,
  outPath,
  previewId = '',
  chaptersOutPath = null,
  tempDir,
  cacheDir,
  apiKey = '',
  fetchImpl = globalThis.fetch,
  hwaccel = true,
  keepTemp = false,
  onProgress = null,
} = {}) {
  const settings = normalizeHighlightSettings(project?.settings);
  const parsedOutput = path.parse(outPath);
  const chaptersDest = !previewId && (chaptersOutPath || path.join(parsedOutput.dir, parsedOutput.name + '.chapters.txt'));
  if (sameFile(inputPath, outPath)) throw new Error('Choose an output path distinct from the source video.');
  if (chaptersDest && (sameFile(chaptersDest, outPath) || sameFile(chaptersDest, inputPath))) {
    throw new Error('Choose a chapter path distinct from the source and output videos.');
  }
  const timeline = timelineForVideo(buildHighlightTimeline(project, plan, meta, boxscore), plan, inputPath)
    .filter(item => !previewId || previewId === item.id);
  if (timeline.length === 0) {
    throw new Error('No highlight moments selected to render. Enable at least one moment or turn on intro/outro clips.');
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(tempDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const probed = probeVideo(ffprobeBin, inputPath);
  const fps = probeVideoFps(ffprobeBin, inputPath);
  const { width, height } = getTargetDimensions(probed.width, probed.height, settings.upscale);
  const hwEncoder = hwaccel ? detectHardwareVideoEncoder(ffmpegBin) : null;
  const hasDrawtext = hasDrawtextFilter(ffmpegBin);

  const scriptSegs = new Map((project?.script?.segments || []).map((s) => [s.id, s]));
  const voiceMap = new Map();

  if (settings.commentaryMode !== 'none' && settings.voiceProvider !== 'none') {
    const spokenSegments = timeline.map((item) => {
      const existing = scriptSegs.get(item.id);
      if (existing && Array.isArray(existing.lines) && existing.lines.length > 0) {
        return { item, seg: existing };
      }
      return { item, seg: buildFallbackSegmentScript(item, project, settings.commentaryMode) };
    });

    for (let i = 0; i < spokenSegments.length; i++) {
      const { item, seg } = spokenSegments[i];
      scriptSegs.set(item.id, seg);
      const msg = `[highlights] Generating voiceover (${i + 1}/${spokenSegments.length}): ${item.id}`;
      console.log(msg);
      onProgress?.(msg);
      const res = await synthesizeCommentarySegment({ segment: seg, settings, cacheDir, apiKey, fetchImpl, ffprobeBin });
      voiceMap.set(item.id, res);
    }
  }

  let hornWav = null;
  const needsHorn =
    settings.sirenEnabled &&
    timeline.some((item) => item.kind === 'moment' && item.moment?.siren);
  if (needsHorn) {
    hornWav = await prepareHighlightHorn(ffmpegBin, cacheDir, settings.sirenFile);
  }

  let stingerWav = null;
  const needsStinger =
    settings.replayStinger !== false &&
    timeline.some((item) => item.kind === 'moment' && item.moment?.replay);
  if (needsStinger) {
    const stingerDest = path.join(cacheDir, 'replay-stinger.wav');
    stingerWav = await ensureReplayStingerWav(ffmpegBin, stingerDest);
  }

  const clipFiles = [];
  const clipCache = path.join(cacheDir, 'rendered');
  fs.mkdirSync(clipCache, { recursive: true });
  const inputSig = mediaSignature(inputPath);
  const hornSignature = hornWav ? digest(fs.readFileSync(hornWav)) : null;
  const stingerSignature = mediaSignature(stingerWav);
  const mix = ['transitionSec', 'sirenVolume', 'sirenEnabled', 'hornSmartDuck', 'rinkAudioDuck',
    'replayLeadSec', 'replayTailSec', 'replaySpeed', 'replayBadge', 'replayStinger',
    'defaultGoalCommOffsetSec', 'defaultMomentCommOffsetSec', 'broadcastGraphics', 'upscale',
    'introClipSec', 'intermissionCardSec', 'outroClipSec'].map(k => settings[k]);
  for (let i = 0; i < timeline.length; i++) {
    const item = timeline[i];
    const msg = `[highlights] Rendering clip (${i + 1}/${timeline.length}): ${item.id}`;
    console.log(msg);
    onProgress?.(msg);
    const comm = voiceMap.get(item.id) || { wavPath: null, durationSec: 0 };
    const key = digest(['clip-v5', inputSig, item, mix, width, height, fps, hwEncoder, hasDrawtext,
      mediaSignature(comm.wavPath), item.moment?.siren ? hornSignature : null,
      item.moment?.replay ? stingerSignature : null]);
    const stored = path.join(clipCache, key + '.mp4');
    if (fs.existsSync(stored)) {
      try {
        if (probeVideo(ffprobeBin, stored).duration > 0) {
          console.log('[highlights] Reusing rendered clip ' + item.id);
          clipFiles.push(stored);
          continue;
        }
      } catch { /* Rebuild interrupted or corrupt entries. */ }
    }
    const clipPath = path.join(clipCache, '.render-' + crypto.randomUUID() + '.mp4');
    try {
      await renderSingleHighlightClip({
        ffmpegBin,
        inputPath,
        videoDuration: probed.duration,
        hasRinkAudio: probed.hasAudio,
        item,
        scriptSeg: scriptSegs.get(item.id) || null,
        commentaryWav: comm.wavPath,
        commentaryDur: comm.durationSec || 0,
        hornWav,
        stingerWav,
        hasDrawtext,
        settings,
        width,
        height,
        fps,
        encoderName: hwEncoder,
        faststart: true,
        outClipPath: clipPath,
      });
      fs.renameSync(clipPath, stored);
    } finally {
      try { fs.rmSync(clipPath, { force: true }); } catch (err) { console.warn('[highlights] Clip cleanup:', err.message); }
    }
    clipFiles.push(stored);
  }

  const durations = clipFiles.map((f) => probeVideo(ffprobeBin, f).duration);
  const minDur = Math.min(...durations);
  const fadeSec =
    clipFiles.length > 1 && settings.transitionSec > 0
      ? Math.min(settings.transitionSec, Number((minDur * 0.35).toFixed(2)))
      : 0;

  console.log(`[highlights] Stitching ${clipFiles.length} clips into final highlight reel...`);
  if (clipFiles.length === 1) {
    fs.copyFileSync(clipFiles[0], outPath);
  } else {
    const stitchArgs = ['-y'];
    const filterParts = [];
    clipFiles.forEach((f, idx) => {
      stitchArgs.push('-i', f);
      filterParts.push(
        `[${idx}:v]settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p[v${idx}]`,
        `[${idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${idx}]`
      );
    });

    let vOut = '[v0]';
    let aOut = '[a0]';
    if (fadeSec >= 0.1) {
      let runningDur = durations[0];
      for (let i = 1; i < clipFiles.length; i++) {
        const offset = Math.max(0.1, Number((runningDur - fadeSec).toFixed(3)));
        const nextV = i === clipFiles.length - 1 ? '[vcat]' : `[vx${i}]`;
        const nextA = i === clipFiles.length - 1 ? '[acat]' : `[ax${i}]`;
        filterParts.push(
          `${vOut}[v${i}]xfade=transition=fade:duration=${fadeSec}:offset=${offset}${nextV}`,
          `${aOut}[a${i}]acrossfade=d=${fadeSec}:c1=tri:c2=tri${nextA}`
        );
        vOut = nextV;
        aOut = nextA;
        runningDur = offset + durations[i];
      }
    } else {
      const inputs = clipFiles.map((_, idx) => `[v${idx}][a${idx}]`).join('');
      filterParts.push(`${inputs}concat=n=${clipFiles.length}:v=1:a=1[vcat][acat]`);
      vOut = '[vcat]';
      aOut = '[acat]';
    }

    const runStitch = async (enc) => {
      await runCommand(
        ffmpegBin,
        [
          ...stitchArgs,
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          vOut,
          '-map',
          aOut,
          ...getVideoEncoderArgs(enc, settings.upscale || null),
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          outPath,
        ],
        { inheritStdio: true }
      );
    };

    try {
      await runStitch(hwEncoder);
    } catch (err) {
      if (!hwEncoder) throw err;
      console.warn(`Hardware encoder ${hwEncoder} failed during stitch; retrying with libx264...`);
      await runStitch(null);
    }
  }

  if (chaptersDest) {
    const chaptersTxt = buildHighlightChaptersText(timeline, durations, fadeSec);
    if (chaptersTxt) {
      fs.mkdirSync(path.dirname(chaptersDest), { recursive: true });
      writeFileAtomically(chaptersDest, chaptersTxt);
      console.log(`[highlights] Saved YouTube chapters -> ${chaptersDest}`);
    }
  }

  if (!keepTemp && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  if (!previewId) {
    try { pruneClipCache(clipCache, clipFiles); }
    catch (err) { console.warn('[highlights] Could not trim clip cache: ' + err.message); }
  }
  console.log(`Done! Highlight reel: ${outPath}`);
  return outPath;
}

export async function renderVerticalShort({
  ffmpegBin,
  ffprobeBin,
  inputPath,
  plan,
  meta = null,
  boxscore = null,
  project,
  momentId,
  outPath,
  tempDir,
  cacheDir,
  apiKey = '',
  fetchImpl = globalThis.fetch,
  hwaccel = true,
  keepTemp = false,
  onProgress = null,
} = {}) {
  const settings = normalizeHighlightSettings(project?.settings);
  const forShort = { ...project, moments: project.moments.map(m => m.id === momentId ? { ...m, included: true } : m) };
  const fullTimeline = timelineForVideo(buildHighlightTimeline(forShort, plan, meta, boxscore), plan, inputPath);
  const item = fullTimeline.find(t => t.kind === 'moment' && t.id === momentId);
  if (!item) throw new Error('Highlight moment not found.');
  if (sameFile(inputPath, outPath)) throw new Error('Choose an output path distinct from the source video.');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  if (tempDir) fs.mkdirSync(tempDir, { recursive: true });

  const probed = probeVideo(ffprobeBin, inputPath);
  const fps = probeVideoFps(ffprobeBin, inputPath);
  const hwEncoder = hwaccel ? detectHardwareVideoEncoder(ffmpegBin) : null;
  const hasDrawtext = hasDrawtextFilter(ffmpegBin);

  let shortSegment;
  let comm = { wavPath: null, durationSec: 0 };
  if (settings.commentaryMode !== 'none' && settings.voiceProvider !== 'none') {
    const scriptSegs = new Map((project?.script?.segments || []).map((s) => [s.id, s]));
    const seg =
      scriptSegs.get(item.id) && scriptSegs.get(item.id).lines?.length > 0
        ? scriptSegs.get(item.id)
        : buildFallbackSegmentScript(item, project, settings.commentaryMode);
    shortSegment = seg;
    if (seg.lines?.some((l) => l.text)) {
      const msg = '[highlights] Generating voiceover (1/1): ' + item.id;
      console.log(msg);
      onProgress?.(msg);
      comm = await synthesizeCommentarySegment({ segment: seg, settings, cacheDir, apiKey, fetchImpl, ffprobeBin });
    }
  }

  let hornWav = null;
  if (settings.sirenEnabled && item.moment?.siren) {
    hornWav = await prepareHighlightHorn(ffmpegBin, cacheDir, settings.sirenFile);
  }

  let stingerWav = null;
  if (settings.replayStinger !== false && item.moment?.replay) {
    stingerWav = await ensureReplayStingerWav(ffmpegBin, path.join(cacheDir, 'replay-stinger.wav'));
  }

  const msg = `[highlights] Rendering clip (1/1): 9:16 Short (${item.id})`;
  console.log(msg);
  onProgress?.(msg);

  await renderSingleHighlightClip({
    ffmpegBin,
    inputPath,
    videoDuration: probed.duration,
    hasRinkAudio: probed.hasAudio,
    item,
    scriptSeg: shortSegment,
    commentaryWav: comm.wavPath,
    commentaryDur: comm.durationSec || 0,
    hornWav,
    stingerWav,
    hasDrawtext,
    vertical: true,
    faststart: true,
    settings,
    width: 1080,
    height: 1920,
    fps,
    encoderName: hwEncoder,
    outClipPath: outPath,
  });

  if (!keepTemp && tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log(`Done! Vertical short: ${outPath}`);
  return outPath;
}

function parseArgs(argv) {
  const args = {
    help: false,
    target: null,
    initOnly: false,
    scriptOnly: false,
    renderOnly: false,
    ourTeam: null,
    introContext: null,
    mode: null,
    bookends: null,
    noReplay: false,
    replayLead: null,
    replayTail: null,
    replaySpeed: null,
    noReplayBadge: false,
    noReplayStinger: false,
    noVideoAnalysis: false,
    designVoices: false,
    noSiren: false,
    sirenFile: null,
    upscale: null,
    short: null,
    chaptersOut: null,
    out: null,
    keepTemp: false,
    hwaccel: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--init') args.initOnly = true;
    else if (a === '--script-only') args.scriptOnly = true;
    else if (a === '--render-only') args.renderOnly = true;
    else if (a === '--our-team' && argv[i + 1]) args.ourTeam = argv[++i];
    else if (a === '--intro-context' && i + 1 < argv.length && !argv[i + 1].startsWith('--')) args.introContext = argv[++i];
    else if (a === '--mode' && argv[i + 1]) {
      args.mode = argv[++i];
      if (!['none', 'solo', 'duo'].includes(args.mode)) throw new Error('Choose --mode none, solo or duo.');
    }
    else if (a === '--bookends') args.bookends = true;
    else if (a === '--no-bookends') args.bookends = false;
    else if (a === '--no-replay') args.noReplay = true;
    else if (a === '--replay-lead' && argv[i + 1]) args.replayLead = argv[++i];
    else if (a === '--replay-tail' && argv[i + 1]) args.replayTail = argv[++i];
    else if (a === '--replay-speed' && argv[i + 1]) args.replaySpeed = argv[++i];
    else if (a === '--no-replay-badge') args.noReplayBadge = true;
    else if (a === '--no-replay-stinger') args.noReplayStinger = true;
    else if (a === '--voice' && argv[i + 1]) {
      args.voice = argv[++i];
      if (!['gemini', 'none'].includes(args.voice)) throw new Error('Expected --voice gemini or --voice none.');
    }
    else if (a === '--gemini-vision') args.geminiVision = true;
    else if (a === '--no-video-analysis') args.noVideoAnalysis = true;
    else if (a === '--design-voices') args.designVoices = true;
    else if (a === '--no-siren') args.noSiren = true;
    else if (a === '--siren-file' && argv[i + 1]) args.sirenFile = argv[++i];
    else if (a === '--upscale' && argv[i + 1]) args.upscale = argv[++i];
    else if (a === '--graphics' || a === '--no-graphics') args.graphics = a === '--graphics';
    else if (a === '--personality' && argv[i + 1]) {
      args.personality = argv[++i];
      if (!Object.hasOwn(personalities, args.personality)) throw new Error('Unknown commentary personality.');
    }
    else if (a === '--preview' && argv[i + 1]) args.preview = argv[++i];
    else if (a === '--project-file' && argv[i + 1]) args.projectFile = argv[++i];
    else if (a === '--short' && argv[i + 1]) args.short = argv[++i];
    else if (a === '--chapters-out' && argv[i + 1]) args.chaptersOut = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--keep-temp') args.keepTemp = true;
    else if (a === '--no-hwaccel') args.hwaccel = false;
    else if (!a.startsWith('-') && !args.target) args.target = a;
    else throw new Error(`Unknown option: ${a}`);
  }
  return args;
}

export function resolveTargetPaths(target, downloadsDir) {
  const s = String(target || '').trim();
  if (!s) throw new Error('Pass a watch ID or path to a game video (e.g. 110427).');
  const isPath = s.includes('/') || s.includes('\\') || /\.(mp4|mkv|mov)$/i.test(s);
  const id = isPath
    ? path.basename(s).replace(/(?:\.(?:edited|highlights))?\.(?:mp4|mkv|mov)$/i, '')
    : s;
  const dir = isPath ? path.dirname(path.resolve(s)) : downloadsDir;
  const rawPath = path.join(dir, `${id}.mp4`);
  const editedPath = path.join(dir, `${id}.edited.mp4`);
  const sourceWasSpecified = isPath && !/\.highlights\.(?:mp4|mkv|mov)$/i.test(s);
  const videoPath = sourceWasSpecified && fs.existsSync(path.resolve(s))
    ? path.resolve(s) : fs.existsSync(rawPath) ? rawPath : editedPath;
  return {
    id,
    dir,
    videoPath,
    planPath: path.join(dir, `${id}.plan.json`),
    metaPath: path.join(dir, `${id}.meta.json`),
    boxscorePath: path.join(dir, `${id}.boxscore.json`),
    analyticsJsonPath: path.join(dir, `${id}.analytics.json`),
    highlightsJsonPath: path.join(dir, `${id}.highlights.json`),
    highlightsVideoPath: path.join(dir, `${id}.highlights.mp4`),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.target) {
    console.log(USAGE_TEXT);
    if (!args.help && !args.target) process.exit(1);
    return;
  }

  const rootDir = getDataDir();
  loadEnvFile(rootDir);
  const downloadsDir = getVideosDir(rootDir);
  const paths = resolveTargetPaths(args.target, downloadsDir);

  const plan = readJsonSafe(paths.planPath, null);
  if (!plan) {
    throw new Error(`Analysis plan not found: ${paths.planPath}. Run "npm run process -- ${paths.id}.mp4 --analyze-only" first.`);
  }
  if (!fs.existsSync(paths.videoPath) && !args.initOnly && !args.scriptOnly) {
    throw new Error(`Game video not found: ${paths.videoPath}`);
  }

  const meta = readJsonSafe(paths.metaPath, null);
  const boxscore = readJsonSafe(paths.boxscorePath, null);
  const analytics = readJsonSafe(paths.analyticsJsonPath, null);
  let project = readJsonSafe(args.projectFile || paths.highlightsJsonPath, null);
  if (args.projectFile && !project) throw new Error('Preview project unavailable.');

  if (!project) {
    project = buildInitialHighlightsProject({
      id: paths.id,
      plan,
      meta,
      boxscore,
      teamOverride: args.ourTeam,
      introContext: args.introContext || '',
    });
  } else {
    if (args.ourTeam) project.ourTeam = normalizeLeagueTeamName(args.ourTeam);
    project = syncMomentsFromPlan(project, plan, meta, boxscore);
  }

  if (args.introContext !== null) project.introContext = args.introContext;
  if (args.mode) {
    const prevMode = project.settings.commentaryMode;
    project.settings.commentaryMode = args.mode;
    if (args.bookends === null && args.mode !== prevMode) {
      project.settings.includeBookendClips = args.mode !== 'none';
    }
  }
  if (args.bookends !== null) project.settings.includeBookendClips = args.bookends;
  if (args.graphics !== undefined) project.settings.broadcastGraphics = args.graphics;
  if (args.personality) {
    project.settings.personality = args.personality;
    const [, , caller, analyst] = personalities[args.personality];
    project.settings.playByPlayVoice = caller;
    project.settings.colorVoice = analyst;
  }
  if (args.noReplay) {
    project.settings.replayEnabled = false;
    for (const m of project.moments) m.replay = false;
  }
  if (args.replayLead !== null) project.settings.replayLeadSec = Number(args.replayLead);
  if (args.replayTail !== null) project.settings.replayTailSec = Number(args.replayTail);
  if (args.replaySpeed !== null) project.settings.replaySpeed = Number(args.replaySpeed);
  if (args.noReplayBadge) project.settings.replayBadge = false;
  if (args.noReplayStinger) project.settings.replayStinger = false;
  if (args.voice) project.settings.voiceProvider = args.voice;
  if (args.noVideoAnalysis || args.geminiVision) project.settings.analyzeClipsWithAi = !args.noVideoAnalysis;
  if (args.noSiren) project.settings.sirenEnabled = false;
  if (args.sirenFile) project.settings.sirenFile = args.sirenFile;
  if (args.upscale) project.settings.upscale = args.upscale;
  project.settings = normalizeHighlightSettings(project.settings);

  const cacheDir = path.join(paths.dir, '.tmp-highlights', paths.id);

  if (args.designVoices) {
    const providers = readConfiguredAiProviders({ rootDir });
    const geminiKey = providers.find((p) => p.provider === 'google_ai_studio')?.apiKey || '';
    const voices = await designHockeyBroadcastVoices({
      rootDir,
      sampleDir: path.join(paths.dir, '.tmp-highlights', '_voices'),
      apiKey: geminiKey,
      personality: project.settings.personality,
      ttsModel: project.settings.ttsModel,
    });
    if (voices.playByPlay?.id) project.settings.playByPlayVoice = voices.playByPlay.id;
    if (voices.color?.id) project.settings.colorVoice = voices.color.id;
    console.log(`Designed hockey broadcast voices -> ${voices.playByPlay?.id}, ${voices.color?.id}`);
  }

  if (project.settings.commentaryMode !== 'none' && !project.introContext && !args.renderOnly && !args.preview) {
    console.log('[highlights] Fetching standings & matchup context...');
    const standings = await fetchLeagueStandingsContext({
      awayTeam: project.awayTeam,
      homeTeam: project.homeTeam,
      ourTeam: project.ourTeam,
      gameDate: project.date,
      boxscoreUrl: meta?.boxscoreUrl || '',
    });
    if (standings.summaryText) {
      project.introContext = standings.summaryText;
    }
  }

  fs.mkdirSync(paths.dir, { recursive: true });
  const hasExistingScript = Boolean(project.script?.segments?.length);
  const generateScript = !args.initOnly && !args.preview && !args.renderOnly &&
    project.settings.commentaryMode !== 'none' && (args.scriptOnly || !hasExistingScript);
  if (!generateScript && !args.projectFile && !args.preview && !args.renderOnly) {
    writeFileAtomically(paths.highlightsJsonPath, JSON.stringify(project, null, 2) + '\n');
    console.log(`Saved highlights project -> ${paths.highlightsJsonPath}`);
  }

  if (args.initOnly) return;

  if (generateScript) {
    console.log('[highlights] Writing commentary script...');
    project.script = await generateCommentaryScript({
      project,
      plan,
      meta,
      boxscore,
      analytics,
      videoPath: paths.videoPath,
      cacheDir,
      rootDir,
    });
    project.updatedAt = new Date().toISOString();
    writeFileAtomically(paths.highlightsJsonPath, JSON.stringify(project, null, 2) + '\n');
    console.log(`Saved commentary script (${project.script.segments.length} segments) -> ${paths.highlightsJsonPath}`);
  }

  if (args.scriptOnly) return;

  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');
  const providers = readConfiguredAiProviders({ rootDir });
  const geminiKey = providers.find((p) => p.provider === 'google_ai_studio')?.apiKey || '';

  if (project.settings.commentaryMode !== 'none' && project.settings.voiceProvider !== 'none') {
    const { stale } = estimateHighlights({ project, plan, meta, boxscore, cacheDir, momentId: args.preview || args.short });
    if (stale.length) console.warn('[highlights] Script may be outdated for ' + stale.join(', ') + '. Review or regenerate.');
  }

  const tempDir = path.join(cacheDir, `run-${Date.now()}`);

  if (args.short) {
    const safeMomentId = String(args.short).replace(/[^A-Za-z0-9_-]/g, '_');
    const shortOutPath = args.out ? path.resolve(args.out) : path.join(paths.dir, `${paths.id}.short-${safeMomentId}.mp4`);
    await renderVerticalShort({
      ffmpegBin,
      ffprobeBin,
      inputPath: paths.videoPath,
      plan,
      meta,
      boxscore,
      project,
      momentId: args.short,
      outPath: shortOutPath,
      tempDir,
      cacheDir,
      apiKey: geminiKey,
      hwaccel: args.hwaccel,
      keepTemp: args.keepTemp,
    });
    return;
  }

  const outPath = args.out ? path.resolve(args.out) : args.preview ? path.join(cacheDir,'preview.mp4') : paths.highlightsVideoPath;
  const chaptersOutPath = args.chaptersOut ? path.resolve(args.chaptersOut) : null;

  await renderHighlightsVideo({
    ffmpegBin,
    ffprobeBin,
    inputPath: paths.videoPath,
    plan,
    meta,
    boxscore,
    project,
    outPath,
    chaptersOutPath,
    previewId: args.preview,
    tempDir,
    cacheDir,
    apiKey: geminiKey,
    hwaccel: args.hwaccel,
    keepTemp: args.keepTemp,
  });
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCliEntry) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
