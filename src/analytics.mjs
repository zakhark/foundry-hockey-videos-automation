import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { probeVideo, resolveBinary, resolveDrawtextFontOption, runCommand, runWithConcurrency } from './ffmpeg.mjs';
import { openBrowser } from './review-ui.mjs';
import { computeShotMetrics, inferShotZone, startAnalyticsUiServer } from './analytics-ui.mjs';
import { loadEnvFile, normalizeProviderName, readConfiguredAiProviders } from './ai-providers.mjs';
import { LEAGUE_TEAMS, normalizeLeagueTeamName } from './teams.mjs';
import { APP_ROOT_DIR, getDataDir, getVideosDir } from './paths.mjs';

export { normalizeLeagueTeamName };

const BUNDLED_ANALYTICS_V1_SCHEMA_PATH = path.join(import.meta.dirname, 'formats', 'analytics-v1.schema.json');
export const DEFAULT_SITE_URL = 'https://foundry-league-jsa.pages.dev/';
const FONT_OPT = resolveDrawtextFontOption();

const PRESET_PROVIDER_MODELS = {
  google_ai_studio: ['gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-4-hydrogen'],
  openrouter: [
    'openai/gpt-6.2-sol',
    'qwen/qwen4-max',
    'google/gemini-4-neon',
    'google/gemma-4-31b-it:free',
    'z-ai/glm-5.3-flash',
    'perceptron/perceptron-mk1.5',
    'google/gemini-2.5-flash',
  ],
  'z.ai': ['glm-5.3-flash'],
};

const DEFAULT_PROVIDER_MODELS = {
  google_ai_studio: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-4-hydrogen', 'gemini-2.5-flash'],
  openrouter: ['z-ai/glm-5.3-flash', 'google/gemini-2.5-flash'],
  'z.ai': ['glm-5.3-flash'],
};

const USAGE_TEXT =
  'Usage: npm run analytics -- <video.mp4|watchId> --validate\n' +
  '       npm run analytics -- --export-v1 <file.analytics.json> [options]\n\n' +
  'Common workflow:\n' +
  '  --validate                      Open Hybrid Validator & Review UI (mark frames, pins & export v1)\n' +
  '  --review                        Open Review UI loaded with existing .analytics.json report\n' +
  '  --youtube <url|id>              YouTube video URL or 11-char ID for clip deep-links\n' +
  '  --open                          Open generated HTML report in browser (headless CLI mode)\n\n' +
  'Website export (analytics-v1):\n' +
  '  --export-v1 <file>              Convert existing .analytics.json to schema-validated <num>-<slug>.json\n' +
  '  --v1-only                       Write only <num>-<slug>.json in headless mode\n' +
  '  --team <name|league>            Submitting team or "league" (default: TEAM_NAME from .env)\n' +
  '  --game-num <n>                  Override league game # lookup (old seasons / offline)\n' +
  '  --verified                      Mark exported goals verified:true\n' +
  '  --site-url <url>                Override SITE_URL from .env (default: https://foundry-league-jsa.pages.dev/)\n' +
  '  --tts-game-id <id>              Override TimeToScore game_id for lookup & export\n\n' +
  'Advanced / batch AI options:\n' +
  '  --provider <name>               google_ai_studio | openrouter | z.ai\n' +
  '  --model <id>                    Override model ID for selected provider\n' +
  '  --mode <auto|video|frames>      Media input mode (default: auto)\n' +
  '  --reasoning <low|medium|high>   OpenRouter reasoning effort\n' +
  '  --timeout <sec>                 Per-request timeout in seconds (min 10)\n' +
  '  --goal <n> / --limit <n>        Analyze only goal #n (1-based) or first n goals\n' +
  '  --concurrency <n>               Max concurrent goals in CLI analysis (default: 3)\n' +
  '  --plan <file> / --meta <file>   Override .plan.json / .meta.json input paths\n' +
  '  --annotations <file.json>       Path to .annotations.json (default: <out>.annotations.json)\n' +
  '  --out <prefix|dir|file.json>    Custom output path prefix or directory/file for v1 export\n' +
  '  --keep-temp                     Keep temporary extracted frames/clips\n' +
  '  -h, --help                      Show this help message';

const FRAME_SPECS = [
  { off: -10, zoom: false },
  { off: -7, zoom: false },
  { off: -5, zoom: false },
  { off: -3.5, zoom: false },
  { off: -3, zoom: true },
  { off: -2.5, zoom: true },
  { off: -2, zoom: true },
  { off: -1.5, zoom: true },
  { off: -1, zoom: true },
  { off: -0.5, zoom: true },
  { off: 0, zoom: false },
  { off: 1.5, zoom: false },
  { off: 3.5, zoom: false },
  { off: 6, zoom: false },
];

function parseArgs(argv) {
  const args = {
    help: false,
    target: null,
    planPath: null,
    metaPath: null,
    exportV1Path: null,
    submittedByTeam: null,
    ttsGameId: null,
    gameNum: null,
    siteUrl: null,
    markVerified: false,
    v1Only: false,
    provider: null,
    model: null,
    mode: 'auto',
    goalNum: null,
    limit: null,
    outPrefix: null,
    reasoning: null,
    timeoutSec: null,
    validate: false,
    review: false,
    annotationsPath: null,
    youtubeUrl: null,
    open: false,
    keepTemp: false,
    concurrency: 3,
  };

  const VALUE_FLAGS = new Set([
    '--plan',
    '--meta',
    '--export-v1',
    '--team',
    '--tts-game-id',
    '--game-num',
    '--site-url',
    '--provider',
    '--model',
    '--mode',
    '--goal',
    '--limit',
    '--concurrency',
    '--out',
    '--reasoning',
    '--timeout',
    '--annotations',
    '--youtube',
  ]);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      args.help = true;
      return args;
    }
    if (VALUE_FLAGS.has(a) && (i + 1 >= argv.length || !argv[i + 1])) {
      throw new Error(`Missing value for ${a}.`);
    }
    if (a === '--plan') args.planPath = argv[++i];
    else if (a === '--meta') args.metaPath = argv[++i];
    else if (a === '--export-v1') args.exportV1Path = argv[++i];
    else if (a === '--team') args.submittedByTeam = argv[++i];
    else if (a === '--tts-game-id') {
      const raw = argv[++i];
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid --tts-game-id "${raw}". Expected a positive integer.`);
      }
      args.ttsGameId = id;
    } else if (a === '--game-num') {
      const raw = argv[++i];
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 1) {
        throw new Error(`Invalid --game-num "${raw}". Expected a positive integer.`);
      }
      args.gameNum = num;
    } else if (a === '--site-url') {
      args.siteUrl = normalizeSiteUrl(argv[++i]);
    } else if (a === '--verified') args.markVerified = true;
    else if (a === '--v1-only') args.v1Only = true;
    else if (a === '--provider') args.provider = argv[++i];
    else if (a === '--model') args.model = argv[++i];
    else if (a === '--mode') {
      const m = argv[++i].toLowerCase();
      if (m !== 'auto' && m !== 'video' && m !== 'frames') {
        throw new Error(`Unsupported --mode "${m}". Use "auto", "video", or "frames".`);
      }
      args.mode = m;
    } else if (a === '--goal') args.goalNum = Math.max(1, Number(argv[++i]) || 1);
    else if (a === '--limit') args.limit = Math.max(1, Number(argv[++i]) || 1);
    else if (a === '--concurrency') args.concurrency = Math.max(1, Math.min(8, Number(argv[++i]) || 3));
    else if (a === '--out') args.outPrefix = argv[++i];
    else if (a === '--reasoning') {
      const r = argv[++i].toLowerCase();
      if (!['low', 'medium', 'high'].includes(r)) {
        throw new Error(`Unsupported --reasoning "${r}". Use "low", "medium", or "high".`);
      }
      args.reasoning = r;
    } else if (a === '--timeout') args.timeoutSec = Math.max(10, Number(argv[++i]) || 120);
    else if (a === '--annotations') args.annotationsPath = argv[++i];
    else if (a === '--youtube') args.youtubeUrl = argv[++i];
    else if (a === '--validate') args.validate = true;
    else if (a === '--review') args.review = true;
    else if (a === '--open') args.open = true;
    else if (a === '--keep-temp') args.keepTemp = true;
    else if (a.startsWith('-')) {
      throw new Error(`Unknown option: "${a}". Run with --help for usage.`);
    } else {
      if (!args.target) args.target = a;
      else throw new Error(`Unexpected extra argument: "${a}".`);
    }
  }
  return args;
}

function resolveVideoInput(target) {
  if (!target) {
    throw new Error(USAGE_TEXT);
  }
  if (/^\d+$/.test(target)) {
    const dataDir = getDataDir();
    const searchDirs = [...new Set([
      getVideosDir(dataDir),
      path.join(dataDir, 'downloads'),
      path.join(APP_ROOT_DIR, 'downloads'),
      path.join(APP_ROOT_DIR, 'benchmark'),
    ])];
    for (const suffix of ['.mp4', '.edited.mp4']) {
      for (const dir of searchDirs) {
        const cand = path.join(dir, `${target}${suffix}`);
        if (fs.existsSync(cand)) return cand;
      }
    }
    throw new Error(`Could not find ${target}.mp4 or ${target}.edited.mp4 in downloads/ or benchmark/.`);
  }
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) throw new Error(`Video file not found: ${abs}`);
  return abs;
}

export function isEditedVideoPath(videoPath) {
  return /\.edited\.[^.]+$/i.test(String(videoPath || ''));
}

export function mapRawTimeToEdited(rawTime, segments, transitionSec = 0) {
  const t = Number(rawTime);
  if (!Number.isFinite(t)) return 0;
  if (!Array.isArray(segments) || segments.length === 0) return Math.max(0, t);
  let offset = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const overlap = i > 0 ? transitionSec : 0;
    if (t < seg.start) return Math.max(0, offset - overlap);
    if (t <= seg.end) return Math.max(0, offset - overlap + (t - seg.start));
    offset += seg.end - seg.start - overlap;
  }
  return Math.max(0, offset);
}

export function mapEditedTimeToRaw(editedTime, segments, transitionSec = 0) {
  const t = Number(editedTime);
  if (!Number.isFinite(t)) return 0;
  if (!Array.isArray(segments) || segments.length === 0) return Math.max(0, t);
  let offset = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segLen = seg.end - seg.start;
    const overlap = i > 0 ? transitionSec : 0;
    const segStartOut = Math.max(0, offset - overlap);
    const segEndOut = segStartOut + segLen;
    if (i === segments.length - 1 || t <= segEndOut) {
      return Math.max(seg.start, Math.min(seg.end, seg.start + (t - segStartOut)));
    }
    offset += segLen - overlap;
  }
  return Math.max(0, t);
}

export function getGoalVideoSeekTime(goal, plan, isEdited = false) {
  const raw = Number(goal?.rawTime);
  if (!isEdited) return Number.isFinite(raw) ? raw : 0;
  const edited = Number(goal?.editedTime);
  if (Number.isFinite(edited)) return edited;
  if (Number.isFinite(raw)) {
    return mapRawTimeToEdited(raw, plan?.segments, Number(plan?.transitionSec) || 0);
  }
  return 0;
}

export function normalizeAnnotationForTimeline(ann, targetTimeline, plan = {}) {
  if (!ann || typeof ann !== 'object') return {};
  const sourceTimeline = ann.timeline === 'edited' ? 'edited' : 'raw';
  const next = { ...ann };
  const segments = plan?.segments;
  const transitionSec = Number(plan?.transitionSec) || 0;
  const convert = (val) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return val;
    if (sourceTimeline === targetTimeline) return n;
    const mapped =
      sourceTimeline === 'raw' && targetTimeline === 'edited'
        ? mapRawTimeToEdited(n, segments, transitionSec)
        : mapEditedTimeToRaw(n, segments, transitionSec);
    return Number(mapped.toFixed(2));
  };
  if (Number.isFinite(Number(ann.shotTime))) next.shotTime = convert(ann.shotTime);
  if (Number.isFinite(Number(ann.passTime))) next.passTime = convert(ann.passTime);
  if (Number.isFinite(Number(next.shotTime)) || Number.isFinite(Number(next.passTime))) {
    next.timeline = targetTimeline;
  }
  return next;
}

export function normalizeAnnotationsForTimeline(annotationsMap, targetTimeline, plan = {}) {
  if (!annotationsMap || typeof annotationsMap !== 'object') return {};
  const out = {};
  for (const [k, ann] of Object.entries(annotationsMap)) {
    out[k] = normalizeAnnotationForTimeline(ann, targetTimeline, plan);
  }
  return out;
}

function sanitizeErrorText(text) {
  return String(text || '').replace(/([?&]key=)[^&\s"']+/gi, '$1***');
}

const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractYoutubeVideoId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (YT_VIDEO_ID_RE.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = u.pathname.split('/').filter(Boolean)[0] || '';
      return YT_VIDEO_ID_RE.test(seg) ? seg : '';
    }
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com'
    ) {
      const v = u.searchParams.get('v') || '';
      if (YT_VIDEO_ID_RE.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0].toLowerCase())) {
        return YT_VIDEO_ID_RE.test(parts[1]) ? parts[1] : '';
      }
      return '';
    }
    if (host === 'studio.youtube.com') {
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && parts[0].toLowerCase() === 'video') {
        return YT_VIDEO_ID_RE.test(parts[1]) ? parts[1] : '';
      }
      return '';
    }
  } catch {}
  return '';
}

export function normalizeYoutubeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const id = extractYoutubeVideoId(s);
  if (id) return `https://www.youtube.com/watch?v=${id}`;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {}
  return '';
}

export function normalizeSiteUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return DEFAULT_SITE_URL;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`Invalid SITE_URL "${raw}". Expected an http(s) URL.`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Invalid SITE_URL "${raw}". Expected an http(s) URL.`);
  }
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}

export function getSiteUrl(override = null) {
  return normalizeSiteUrl(override || process.env.SITE_URL || DEFAULT_SITE_URL);
}

export function slugifyTeam(team) {
  return String(team || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function loadEnvFiles(rootDir = getDataDir()) {
  loadEnvFile(rootDir);
}

export function getDefaultTeamName() {
  return String(process.env.TEAM_NAME || process.env.ANALYTICS_TEAM || '').trim();
}

function readConfiguredProviders() {
  return readConfiguredAiProviders({ rootDir: getDataDir() });
}

function loadAiProviders(providerFilter = null, modelOverride = null) {
  const providers = readConfiguredProviders();

  let filtered = providers;
  if (providerFilter) {
    const normFilter = normalizeProviderName(providerFilter);
    filtered = providers.filter((p) => p.provider === normFilter);
    if (filtered.length === 0) {
      throw new Error(`Provider "${providerFilter}" not found or disabled in .auth/ai.json.`);
    }
  }
  if (modelOverride) {
    filtered = filtered.map((p) => ({ ...p, models: [modelOverride] }));
  }
  if (filtered.length === 0) {
    throw new Error('No AI providers configured in .auth/ai.json or environment.');
  }
  return filtered;
}

function buildAvailableModelOptions(allProviders, defaultProvider, defaultModel) {
  const options = [];
  const seen = new Set();
  const pushOpt = (provider, model) => {
    if (!provider || !model) return;
    const key = `${provider}::${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ provider, model, label: `${provider}: ${model}` });
  };
  pushOpt(defaultProvider, defaultModel);
  for (const p of allProviders || []) {
    for (const m of p.models || []) pushOpt(p.provider, m);
    for (const m of PRESET_PROVIDER_MODELS[p.provider] || []) pushOpt(p.provider, m);
  }
  return options;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCellsFromTableHtml(tableHtml) {
  const rows = [];
  const rowMatches = tableHtml.matchAll(/<tr\b[^>]*bgcolor=[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const rm of rowMatches) {
    const cells = [];
    const cellMatches = rm[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi);
    for (const cm of cellMatches) {
      cells.push(decodeHtmlEntities(cm[1].replace(/<[^>]+>/g, ' ')));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function parseBoxscoreHtml(html, meta) {
  const visitorMatch = html.match(/<th[^>]*>\s*Visitor\s*<\/th>\s*<td[^>]*>([^<]+)<\/t[dh]>\s*<td[^>]*>(\d+)<\/t[dh]>/i);
  const homeMatch = html.match(/<th[^>]*>\s*Home\s*<\/th>\s*<td[^>]*>([^<]+)<\/t[dh]>\s*<td[^>]*>(\d+)<\/t[dh]>/i);

  const awayScore = visitorMatch ? Number(visitorMatch[2]) : null;
  const homeScore = homeMatch ? Number(homeMatch[2]) : null;

  // Parse Player Stats tables (1st = Visitor/Away, 2nd = Home)
  const playerTables = [...html.matchAll(/<th[^>]*colspan=8[^>]*>\s*Player Stats\s*<\/th>[\s\S]*?<\/table>/gi)];
  const mapSkaters = (tableHtml) =>
    tableHtml
      ? extractCellsFromTableHtml(tableHtml)
          .filter((c) => c.length >= 8)
          .map((c) => ({
            name: c[0],
            jersey: String(c[1] || '').trim(),
            gp: Number(c[2]) || 0,
            goals: Number(c[3]) || 0,
            assists: Number(c[4]) || 0,
            pim: Number(c[5]) || 0,
            points: Number(c[6]) || 0,
            sog: Number(c[7]) || 0,
          }))
      : [];

  // Parse Goalie Stats tables (1st = Visitor/Away, 2nd = Home)
  const goalieTables = [...html.matchAll(/<th[^>]*colspan=8[^>]*>\s*Goalie Stats\s*<\/th>[\s\S]*?<\/table>/gi)];
  const mapGoalies = (tableHtml) =>
    tableHtml
      ? extractCellsFromTableHtml(tableHtml)
          .filter((c) => c.length >= 8)
          .map((c) => ({
            name: c[0],
            jersey: String(c[1] || '').trim(),
            gp: Number(c[2]) || 0,
            shots: Number(c[3]) || 0,
            ga: Number(c[4]) || 0,
            savePct: Number(c[5]) || 0,
            toi: c[6] || '',
            decision: c[7] || '',
          }))
      : [];

  const awaySkaters = mapSkaters(playerTables[0]?.[0]);
  const homeSkaters = mapSkaters(playerTables[1]?.[0]);
  const awayGoalies = mapGoalies(goalieTables[0]?.[0]);
  const homeGoalies = mapGoalies(goalieTables[1]?.[0]);

  return {
    source: 'timetoscore',
    away: {
      teamName: meta?.rightTeam || (visitorMatch ? decodeHtmlEntities(visitorMatch[1]) : 'Away'),
      shortName: visitorMatch ? decodeHtmlEntities(visitorMatch[1]) : '',
      score: awayScore,
      sog: homeGoalies.reduce((s, g) => s + g.shots, 0) || awaySkaters.reduce((s, p) => s + p.sog, 0) || null,
      skaters: awaySkaters,
      goalies: awayGoalies,
    },
    home: {
      teamName: meta?.leftTeam || (homeMatch ? decodeHtmlEntities(homeMatch[1]) : 'Home'),
      shortName: homeMatch ? decodeHtmlEntities(homeMatch[1]) : '',
      score: homeScore,
      sog: awayGoalies.reduce((s, g) => s + g.shots, 0) || homeSkaters.reduce((s, p) => s + p.sog, 0) || null,
      skaters: homeSkaters,
      goalies: homeGoalies,
    },
  };
}

function buildFallbackBoxscore(meta, plan) {
  const buildSideRoster = (side, teamName) => {
    const map = new Map();
    for (const g of meta?.scoringSummary || []) {
      if (g.scoringSide !== side) continue;
      const jersey = String(g.jersey || '').trim();
      const name = String(g.scorer || '').trim();
      if (!name || /unknown/i.test(name)) continue;
      const key = `${jersey}|${name.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, { name, jersey, gp: 1, goals: 0, assists: 0, pim: 0, points: 0, sog: 0 });
      }
      const p = map.get(key);
      p.goals++;
      p.points++;
    }
    return {
      teamName: teamName || (side === 'left' ? 'Home' : 'Away'),
      shortName: '',
      score: (plan?.goals || []).filter((g) => g.scoringSide === side).length,
      sog: null,
      skaters: [...map.values()],
      goalies: [],
    };
  };

  return {
    source: 'scoringSummary-fallback',
    away: buildSideRoster('right', meta?.rightTeam || 'Away'),
    home: buildSideRoster('left', meta?.leftTeam || 'Home'),
  };
}

async function loadOrFetchBoxscore(meta, plan, boxscoreCachePath) {
  if (fs.existsSync(boxscoreCachePath)) {
    console.log(`Loaded cached boxscore -> ${boxscoreCachePath}`);
    return JSON.parse(fs.readFileSync(boxscoreCachePath, 'utf8'));
  }

  if (meta?.boxscoreUrl) {
    const normalizedUrl = meta.boxscoreUrl.replace(/([^:]\/)\/+/g, '$1');
    try {
      console.log(`Fetching official boxscore -> ${normalizedUrl}`);
      const res = await fetch(normalizedUrl, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const html = await res.text();
        const parsed = parseBoxscoreHtml(html, meta);
        if (parsed.away.skaters.length > 0 || parsed.home.skaters.length > 0) {
          fs.writeFileSync(boxscoreCachePath, JSON.stringify(parsed, null, 2), 'utf8');
          console.log(
            `Saved boxscore (${parsed.away.skaters.length} away skaters, ${parsed.home.skaters.length} home skaters) -> ${boxscoreCachePath}`
          );
          return parsed;
        }
      }
      console.warn(`Boxscore fetch returned HTTP ${res.status} or empty tables; falling back to scoringSummary.`);
    } catch (err) {
      console.warn(`Boxscore fetch failed (${err.message}); falling back to scoringSummary.`);
    }
  }

  return buildFallbackBoxscore(meta, plan);
}

function shouldFallbackToFrames(status, errText, errName = '') {
  if ([400, 413, 415, 422, 504].includes(status)) return true;
  if (errName === 'TimeoutError' || errName === 'AbortError') return true;
  const lower = String(errText || '').toLowerCase();
  return (
    lower.includes('video') ||
    lower.includes('unsupported') ||
    lower.includes('too large') ||
    lower.includes('media') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  );
}

function resolveModesToTry(provider, model, preferredMode) {
  if (preferredMode === 'frames') return ['frames'];
  if (preferredMode === 'video') return ['video', 'frames'];
  if ((provider === 'openrouter' || provider === 'z.ai') && /glm/i.test(model)) {
    return ['frames'];
  }
  return ['video', 'frames'];
}

async function invokeSingleModel(providerObj, model, prompt, mediaSpec, options = {}) {
  const { provider, apiKey } = providerObj;
  const startMs = Date.now();

  if (provider === 'google_ai_studio') {
    const parts = [{ text: prompt }];
    if (mediaSpec.type === 'video') {
      parts.push({
        inline_data: { mime_type: 'video/mp4', data: fs.readFileSync(mediaSpec.clipPath).toString('base64') },
      });
    } else {
      for (const framePath of mediaSpec.framePaths) {
        parts.push({
          inline_data: { mime_type: 'image/jpeg', data: fs.readFileSync(framePath).toString('base64') },
        });
      }
    }

    const timeoutMs = options.timeoutMs || 180_000;
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!res.ok) {
      const body = sanitizeErrorText(await res.text().catch(() => ''));
      const err = new Error(`Gemini API error ${res.status}: ${body.slice(0, 400)}`);
      err.status = res.status;
      throw err;
    }

    const json = await res.json();
    const latencyMs = Date.now() - startMs;
    const u = json.usageMetadata || {};
    const promptTokens = Number(u.promptTokenCount) || 0;
    const outputTokens = Number(u.candidatesTokenCount) || 0;
    const totalTokens = Number(u.totalTokenCount) || promptTokens + outputTokens;
    return {
      provider,
      model,
      inputMode: mediaSpec.type,
      text: json.candidates?.[0]?.content?.parts?.[0]?.text || '',
      usage: { promptTokens, outputTokens, totalTokens },
      latencyMs,
    };
  }

  if (provider === 'openrouter' || provider === 'z.ai') {
    const endpoint =
      provider === 'openrouter'
        ? 'https://openrouter.ai/api/v1/chat/completions'
        : 'https://api.z.ai/api/paas/v4/chat/completions';

    const content = [{ type: 'text', text: prompt }];
    if (mediaSpec.type === 'video') {
      content.push({
        type: 'video_url',
        video_url: { url: `data:video/mp4;base64,${fs.readFileSync(mediaSpec.clipPath).toString('base64')}` },
      });
    } else {
      for (const framePath of mediaSpec.framePaths) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(framePath).toString('base64')}` },
        });
      }
    }

    const timeoutMs = options.timeoutMs || (mediaSpec.type === 'video' && !/gemini/i.test(model) ? 60_000 : 300_000);
    const reqBody = {
      model,
      messages: [{ role: 'user', content }],
      temperature: 0,
    };
    if (provider === 'openrouter' && options.reasoning) {
      reqBody.reasoning = { effort: options.reasoning };
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reqBody),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const body = sanitizeErrorText(await res.text().catch(() => ''));
      const err = new Error(`${provider} API error ${res.status}: ${body.slice(0, 400)}`);
      err.status = res.status;
      throw err;
    }

    const json = await res.json();
    const latencyMs = Date.now() - startMs;
    const u = json.usage || {};
    const promptTokens = Number(u.prompt_tokens) || 0;
    const outputTokens = Number(u.completion_tokens) || 0;
    const totalTokens = Number(u.total_tokens) || promptTokens + outputTokens;
    const rawContent = json.choices?.[0]?.message?.content;
    const text = Array.isArray(rawContent)
      ? rawContent.map((c) => c?.text || '').join('\n')
      : String(rawContent || '');
    return {
      provider,
      model,
      inputMode: mediaSpec.type,
      text,
      usage: { promptTokens, outputTokens, totalTokens },
      latencyMs,
    };
  }

  throw new Error(`Unsupported AI provider "${provider}".`);
}

async function callMultimodalModel(providers, prompt, preferredMode, getClipPath, getFramePaths, label, options = {}) {
  let lastErr = null;

  for (const p of providers) {
    const models = p.models || DEFAULT_PROVIDER_MODELS[p.provider] || [];
    for (const model of models) {
      const modesToTry = resolveModesToTry(p.provider, model, preferredMode);
      for (let mIdx = 0; mIdx < modesToTry.length; mIdx++) {
        const mode = modesToTry[mIdx];
        try {
          const mediaSpec =
            mode === 'video'
              ? { type: 'video', clipPath: await getClipPath() }
              : { type: 'frames', framePaths: await getFramePaths() };

          console.log(
            `Calling ${p.provider} (${model}) for ${label} [${mode === 'video' ? 'video clip' : `${mediaSpec.framePaths.length} frames`}]...`
          );
          const result = await invokeSingleModel(p, model, prompt, mediaSpec, options);
          console.log(
            `  [tokens] ${model} (${label}, ${result.inputMode}, ${result.latencyMs}ms): in=${result.usage.promptTokens}, out=${result.usage.outputTokens}, total=${result.usage.totalTokens}`
          );
          return result;
        } catch (err) {
          lastErr = err;
          const canRetryFrames =
            mode === 'video' && mIdx + 1 < modesToTry.length && shouldFallbackToFrames(err.status, err.message, err.name);
          if (canRetryFrames) {
            console.warn(`  [fallback] ${p.provider} (${model}) video failed (${err.status || err.name || err.message}); retrying with extracted frames...`);
            continue;
          }
          console.warn(`  [warn] ${p.provider} (${model}) failed: ${sanitizeErrorText(err.message)}`);
          break;
        }
      }
    }
  }

  throw lastErr || new Error('All AI providers failed.');
}

function getGoalPeriod(rawTime, segments) {
  for (let i = 0; i < (segments || []).length; i++) {
    const seg = segments[i];
    if (rawTime >= seg.start - 5 && rawTime <= seg.end + 5) return i + 1;
  }
  return 1;
}

function formatSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function buildFrameVideoFilter(spec, annotation) {
  const drawText = `drawtext=${FONT_OPT}text='${spec.label}':fontsize=${spec.zoom ? 20 : 22}:fontcolor=yellow:box=1:boxcolor=black@0.75:x=10:y=10`;
  if (!spec.zoom) {
    return `scale='min(1280,iw)':-2,${drawText}`;
  }
  const click = spec.clickNorm || annotation?.clickNorm;
  const u = Number(click?.u);
  const v = Number(click?.v);
  if (Number.isFinite(u) && Number.isFinite(v) && u >= 0 && u <= 1 && v >= 0 && v <= 1) {
    const cropW = 0.52;
    const cropH = 0.46;
    const x0 = Math.max(0, Math.min(1 - cropW, u - cropW / 2));
    const y0 = Math.max(0, Math.min(1 - cropH, v - cropH / 2));
    let chain = `crop=iw*${cropW}:ih*${cropH}:iw*${x0.toFixed(4)}:ih*${y0.toFixed(4)}`;
    if (spec.markClick) {
      const relU = Math.max(0.04, Math.min(0.96, (u - x0) / cropW));
      const relV = Math.max(0.04, Math.min(0.96, (v - y0) / cropH));
      const color = spec.boxColor || 'red';
      chain += `,drawbox=x=iw*${relU.toFixed(4)}-14:y=ih*${relV.toFixed(4)}-14:w=28:h=28:color=${color}@0.95:t=3`;
    }
    return `${chain},${drawText}`;
  }
  return `crop=iw*0.84:ih*0.50:iw*0.08:ih*0.23,${drawText}`;
}

export async function extractThumbnailDataUrl(ffmpegBin, videoPath, targetTime, duration, dir, filename = 'thumb.jpg') {
  fs.mkdirSync(dir, { recursive: true });
  const thumbTime = Math.max(0, Math.min(Math.max(0, duration - 0.5), Number(targetTime) || 0));
  const thumbPath = path.join(dir, filename);
  await runCommand(ffmpegBin, [
    '-y',
    '-ss',
    String(thumbTime),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    '-vf',
    'scale=480:270',
    '-q:v',
    '5',
    thumbPath,
  ]);
  return fs.existsSync(thumbPath)
    ? `data:image/jpeg;base64,${fs.readFileSync(thumbPath).toString('base64')}`
    : '';
}

export async function extractGoalMedia(ffmpegBin, videoPath, rawTime, duration, goalDir, annotation = null, options = {}) {
  fs.mkdirSync(goalDir, { recursive: true });
  const clipPath = path.join(goalDir, 'clip.mp4');
  const framesDir = path.join(goalDir, 'frames');

  const hasShotTime = Number.isFinite(Number(annotation?.shotTime));
  const anchorTime = hasShotTime ? Number(annotation.shotTime) : rawTime;

  const thumbTime = hasShotTime ? anchorTime : Math.max(0, rawTime - 1);
  const thumbnailDataUrl = options.skipThumbnail
    ? ''
    : await extractThumbnailDataUrl(ffmpegBin, videoPath, thumbTime, duration, goalDir, 'thumb.jpg');

  let clipPrepared = false;
  const getClipPath = async () => {
    if (clipPrepared && fs.existsSync(clipPath)) return clipPath;
    const clipStart = Math.max(0, hasShotTime ? anchorTime - 10 : rawTime - 12);
    const clipDur = Math.max(4, Math.min(duration - clipStart, 20));
    await runCommand(ffmpegBin, [
      '-y',
      '-ss',
      String(clipStart),
      '-t',
      String(clipDur),
      '-i',
      videoPath,
      '-vf',
      'fps=8',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-pix_fmt',
      'yuv420p',
      '-an',
      clipPath,
    ]);
    clipPrepared = true;
    return clipPath;
  };

  let framePaths = null;
  const getFramePaths = async () => {
    if (framePaths) return framePaths;
    fs.mkdirSync(framesDir, { recursive: true });
    let planSpecs;
    if (hasShotTime) {
      const shotSchedule = [
        { off: -5.0, zoom: false, isShot: false },
        { off: -3.0, zoom: false, isShot: false },
        { off: -1.5, zoom: false, isShot: false },
        { off: -1.0, zoom: true, isShot: false },
        { off: -0.5, zoom: true, isShot: false },
        { off: 0.0, zoom: true, isShot: true },
        { off: 0.5, zoom: true, isShot: false },
        { off: 2.0, zoom: false, isShot: false },
        { off: 4.0, zoom: false, isShot: false },
        { off: 6.0, zoom: false, isShot: false },
      ];
      const hasShooterClick = Number.isFinite(Number(annotation?.clickNorm?.u)) && Number.isFinite(Number(annotation?.clickNorm?.v));
      planSpecs = shotSchedule.map((s) => {
        const offText = s.off >= 0 ? `+${s.off}s` : `${s.off}s`;
        const label = s.isShot
          ? (hasShooterClick ? 'SHOT 0.0s [USER MARKED SHOOTER]' : 'SHOT 0.0s ZOOM')
          : `${offText}${s.zoom ? ' ZOOM' : ''}`;
        return {
          t: Math.max(0, Math.min(duration - 0.2, anchorTime + s.off)),
          zoom: s.zoom,
          label,
          markClick: Boolean(s.isShot && hasShooterClick),
          clickNorm: annotation?.clickNorm || null,
          boxColor: 'red',
        };
      });
      const passTime = Number(annotation?.passTime);
      if (Number.isFinite(passTime) && Math.abs(passTime - anchorTime) >= 0.25) {
        const hasPassClick = Number.isFinite(Number(annotation?.passClickNorm?.u)) && Number.isFinite(Number(annotation?.passClickNorm?.v));
        planSpecs.push({
          t: Math.max(0, Math.min(duration - 0.2, passTime)),
          zoom: hasPassClick,
          label: 'PASS [USER MARKED]',
          markClick: hasPassClick,
          clickNorm: annotation?.passClickNorm || null,
          boxColor: 'cyan',
        });
        planSpecs.sort((a, b) => a.t - b.t);
      }
    } else {
      planSpecs = FRAME_SPECS.map((s) => {
        const offText = s.off >= 0 ? `+${s.off}s` : `${s.off}s`;
        return {
          t: Math.max(0, Math.min(duration - 0.2, rawTime + s.off)),
          zoom: s.zoom,
          label: s.zoom ? `${offText} ZOOM` : offText,
          markClick: false,
          clickNorm: null,
          boxColor: 'red',
        };
      });
    }

    const indexedSpecs = planSpecs.map((spec, i) => ({
      spec,
      outPath: path.join(framesDir, `f_${String(i).padStart(2, '0')}.jpg`),
    }));

    const clusters = [];
    for (const item of indexedSpecs) {
      const cur = clusters[clusters.length - 1];
      if (!cur || item.spec.t - cur[0].spec.t > 18 || cur.length >= 16) {
        clusters.push([item]);
      } else {
        cur.push(item);
      }
    }

    const extractSingleFrame = async (item) => {
      const vf = buildFrameVideoFilter(item.spec, annotation);
      await runCommand(ffmpegBin, [
        '-y',
        '-ss',
        String(item.spec.t),
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-vf',
        vf,
        '-q:v',
        '3',
        item.outPath,
      ]);
    };

    for (const cluster of clusters) {
      if (cluster.length === 1) {
        await extractSingleFrame(cluster[0]);
        continue;
      }
      const winStart = Math.max(0, Number((cluster[0].spec.t - 0.5).toFixed(3)));
      const winEnd = Math.min(duration, Number((cluster[cluster.length - 1].spec.t + 1.5).toFixed(3)));
      const winDur = Math.max(1.5, Number((winEnd - winStart).toFixed(3)));
      const splitLabels = cluster.map((_, j) => `[s_${j}]`);
      const filterParts = [`[0:v]split=${cluster.length}${splitLabels.join('')}`];
      const mapArgs = [];

      cluster.forEach((item, j) => {
        const relT = Math.max(0, Number((item.spec.t - winStart).toFixed(3)));
        const vf = buildFrameVideoFilter(item.spec, annotation);
        filterParts.push(`[s_${j}]trim=start=${relT},setpts=PTS-STARTPTS,${vf}[f_${j}]`);
        mapArgs.push('-map', `[f_${j}]`, '-frames:v', '1', '-q:v', '3', item.outPath);
      });

      try {
        await runCommand(ffmpegBin, [
          '-y',
          '-ss',
          String(winStart),
          '-t',
          String(winDur),
          '-i',
          videoPath,
          '-filter_complex',
          filterParts.join(';'),
          ...mapArgs,
        ]);
      } catch {
        // Fallback below extracts any missing frames individually.
      }

      for (const item of cluster) {
        if (!fs.existsSync(item.outPath) || fs.statSync(item.outPath).size === 0) {
          await extractSingleFrame(item);
        }
      }
    }

    framePaths = indexedSpecs.filter((item) => fs.existsSync(item.outPath)).map((item) => item.outPath);
    return framePaths;
  };

  return { thumbnailDataUrl, thumbTime, getClipPath, getFramePaths };
}

function buildGoalPrompt({ goal, goalIdx, period, summaryItem, boxscore, plan, annotation = null }) {
  const isHome = goal.scoringSide === 'left';
  const scoringSideData = isHome ? boxscore.home : boxscore.away;
  const defendingSideData = isHome ? boxscore.away : boxscore.home;

  const formatRoster = (skaters) =>
    skaters.length > 0
      ? skaters.map((p) => `#${p.jersey || '?'} ${p.name}`).join(', ')
      : '(Roster unavailable)';

  const officialScorerName =
    summaryItem?.scorer && !/unknown/i.test(summaryItem.scorer) ? summaryItem.scorer : goal.scorer && !/unknown/i.test(goal.scorer) ? goal.scorer : null;
  const officialJersey = summaryItem?.jersey ? `#${summaryItem.jersey}` : null;
  const officialHint = officialScorerName
    ? `Official scoresheet credits the GOAL to: ${officialScorerName}${officialJersey ? ` (${officialJersey})` : ''}${summaryItem?.goalType ? ` [${summaryItem.goalType}]` : ''}.`
    : 'Official scorer name is unknown; identify the scorer by jersey number if visible.';

  const anchorLines = [];
  if (annotation && typeof annotation === 'object') {
    if (Number.isFinite(Number(annotation.shotTime))) {
      anchorLines.push(`- Exact Shot Frame Confirmed by Reviewer: The shot release / goal finish happens right at the "SHOT 0.0s" frame (${formatSec(annotation.shotTime)}), NOT earlier in the buildup.`);
    }
    if (Number.isFinite(Number(annotation.clickNorm?.u)) && Number.isFinite(Number(annotation.clickNorm?.v))) {
      anchorLines.push('- Shooter Location Marker: The RED SQUARE on the "SHOT 0.0s [USER MARKED SHOOTER]" zoomed crop marks the exact shooter at release. Use that zoomed view to estimate exact rink ice coordinates (x, y), and trace 1-3s backward from THAT player for assists and pass origin.');
    }
    if (Number.isFinite(Number(annotation.passTime)) || annotation.passClickNorm) {
      anchorLines.push('- Passer Marker: The CYAN marker on the "PASS [USER MARKED]" frame indicates the primary passer.');
    }
    if (annotation.attackingEnd === 'left' || annotation.attackingEnd === 'right') {
      anchorLines.push(`- Confirmed Attacking Net: Scoring team is attacking the "${annotation.attackingEnd}" net on screen.`);
    }
    if (annotation.pinLocked && annotation.lockedShotLocation && Number.isFinite(Number(annotation.lockedShotLocation.x)) && Number.isFinite(Number(annotation.lockedShotLocation.y))) {
      anchorLines.push(`- Reviewer-Locked Shot Coordinates: Normalized rink shotLocation is (${Number(annotation.lockedShotLocation.x)}, ${Number(annotation.lockedShotLocation.y)}). Keep shotZone, passOrigin, and playDescription consistent with this shot location.`);
    }
  }
  const anchorBlock = anchorLines.length > 0 ? `\nHUMAN-VALIDATED ANCHORS:\n${anchorLines.join('\n')}\n` : '';

  return `You are an expert hockey video analyst reviewing Goal #${goalIdx + 1} (${goal.score}) in Period ${period}.
Game: ${plan.date || ''} ${plan.teams || `${boxscore.away.teamName} vs ${boxscore.home.teamName}`}
Home Team (scoreboard left): ${boxscore.home.teamName}
Away Team (scoreboard right): ${boxscore.away.teamName}
SCORING TEAM FOR THIS CLIP: ${goal.team} (${isHome ? 'Home' : 'Away'})
DEFENDING TEAM: ${defendingSideData.teamName}
${officialHint}

Scoring Team Roster (${goal.team}):
${formatRoster(scoringSideData.skaters)}

Defending Team Roster (${defendingSideData.teamName}):
${formatRoster(defendingSideData.skaters)}

The clip/sequence runs roughly from -10 seconds before the goal through +6 seconds of post-goal celebration.
In frame mode, frames labeled "ZOOM" (-3s to -0.5s, or focused around the confirmed shot frame) are full-resolution zoomed crops of the offensive-zone net, crease, slot, and corners/goal lines — use them closely to inspect exact shot release spots (including sharp-angle goal-line shots) and jersey numbers!
Also use the celebration huddle (0s..+6s) to read back jersey numbers and match them to the scoring team's roster above!
${anchorBlock}
CRITICAL DISAMBIGUATION RULES:
- Jersey Color Identity: Both teams may have players wearing the SAME jersey number on the ice at the same time (e.g., a defender and an attacker both wearing #48). Always track ONLY players wearing the SCORING TEAM's jersey color ("jerseyColor"), and ignore opposing-colored players even if their number matches the official scorer!
- Exact Shot Timing: First find the exact moment the puck enters the net / goalie reacts / referee signals goal, then look 0.5-1.5 seconds before that to locate the exact shot release, tip, or crease stuff spot. Do NOT report an earlier neutral-zone or blue-line zone-entry position as "shotLocation".
- Sharp-Angle & Goal-Line Shots: Do NOT assume every goal came from the slot, crease, or faceoff circle. Goals can be scored from tight angles near the red goal line or low corners (x ≈ 85-90, |y| ≈ 14-32), tucked or banked past the post. Track the puck carrier all the way to the exact release/bank moment (even if partially near boards or hanging rink banners) — never snap a goal-line/corner shot to the front of the crease or back to the high circle.
- Strict Assist & Pass Origin Rule: Only set primaryAssist and passOrigin if you visually see a teammate actually pass or redirect the puck to the scorer during this clip. If the scorer won a loose puck or scored solo without a clear teammate pass, set isUnassisted: true, primaryAssist: null, and passOrigin: null — NEVER invent a pass from a nearby teammate who was only watching! Also carefully verify which player actually shoots/releases the puck into the net vs which teammate passed it so shooter and passer positions are never swapped.
- Center-Ice Panning Camera Perspective & Rink Coordinates:
  Once the center-ice camera pans onto either offensive end, the end boards and goal net run across the upper background facing toward center ice at the bottom of the frame.
  In normalized rink coordinates, the scoring team ALWAYS attacks the RIGHT goal net (+X):
   - Rink X axis [-100, +100] feet: 0 = center red line, +25 = offensive blue line, +54 = top of circles, +69 = faceoff dots / hash marks area (~75 inner hash marks), +83 = front edge of blue goal crease, +89 = goal line / mouth of net, +100 = end boards behind the net.
   - Rink Y axis [-42.5, +42.5] feet from the ATTACKER'S PERSPECTIVE facing the goal net: 0 = center of net/slot (between the goal posts at y = -3..+3), -22 = attacker's LEFT faceoff dot, +22 = attacker's RIGHT faceoff dot, -42.5 = attacker's LEFT side boards, +42.5 = attacker's RIGHT side boards.
   - Relative to the goal net on screen, the Y-sign rule is IDENTICAL at BOTH ends:
     * LEFT of the goal net on screen = attacker's LEFT (y < 0, left faceoff dot -22) — true for BOTH attackingEnd == "right" (far side) AND attackingEnd == "left" (near side)!
     * RIGHT of the goal net on screen = attacker's RIGHT (y > 0, right faceoff dot +22) — true for BOTH attackingEnd == "right" (near side) AND attackingEnd == "left" (far side)!
     * LOWER on screen (closer to bottom / blue line) = FURTHER FROM THE NET (smaller x: crease +83, hash marks +75, faceoff dots +69, top of circles +54, blue line +25) — NEVER confuse lower on screen (toward center ice) with y > 0!

Carefully identify:
1. Which end of the video screen the scoring team attacked (left or right) and the scoring team's jersey color.
2. SCORER: jersey number & name (prefer the official scorer if consistent, and verify/note jersey visibility).
3. PRIMARY ASSIST (last teammate to pass/touch the puck to the scorer before the goal; or null if unassisted/turnover from defender).
4. SECONDARY ASSIST (teammate who passed to the primary assister during the possession buildup in this clip; or null if none visible).
5. Landmark reasoning + Normalized Offensive-Zone Rink Coordinates:
   - First state "landmarkReasoning": describe which side of the goal net on screen (left vs right of net, near vs far boards, distance down toward the blue line), exact visual ice markings near the shooter at release/stuff time (0.5-1.5s before goal whistle), and how that maps to (x, y).
   - Give "shotLocation": {"x": number, "y": number} where the puck left the shooter's stick (or tip/rebound spot). Do NOT copy placeholder values; estimate accurately from the ice markings for THIS goal.
   - Give "passOrigin": {"x": number, "y": number} or null where the primary assist pass came from in those same coordinates.

Return ONLY valid JSON matching this schema (no markdown explanation outside JSON):
{
  "attackingEnd": "left" | "right",
  "jerseyColor": "string",
  "scorer": { "jersey": "string or null", "name": "string or null", "confidence": "high" | "medium" | "low", "notes": "string" },
  "primaryAssist": { "jersey": "string or null", "name": "string or null", "confidence": "high" | "medium" | "low", "notes": "string" } | null,
  "secondaryAssist": { "jersey": "string or null", "name": "string or null", "confidence": "high" | "medium" | "low", "notes": "string" } | null,
  "isUnassisted": true | false,
  "shotType": "wrist" | "slap" | "snap" | "backhand" | "tip-in" | "wraparound" | "rebound" | "breakaway" | "empty-net" | "unknown",
  "shotZone": "crease" | "low-slot" | "high-slot" | "left-circle" | "right-circle" | "left-goal-line" | "right-goal-line" | "left-point" | "right-point" | "center-point" | "behind-net" | "neutral-zone",
  "landmarkReasoning": "string",
  "shotLocation": { "x": number, "y": number },
  "passOrigin": { "x": number, "y": number } | null,
  "playDescription": "2-sentence play-by-play breakdown mentioning passes, jersey numbers seen, and finish."
}`;
}

function extractTopLevelJsonObjects(str) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          objects.push(str.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return objects;
}

function parseJsonResponse(text) {
  const noThink = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const fenced = noThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : noThink).trim();
  const objects = extractTopLevelJsonObjects(candidate);
  if (objects.length === 0) {
    throw new Error(`Model did not return JSON: ${noThink.slice(0, 200)}`);
  }
  let lastParsed = null;
  let lastError = null;
  for (let i = objects.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(objects[i]);
      if (parsed && typeof parsed === 'object') {
        if (lastParsed === null) lastParsed = parsed;
        if ('shotLocation' in parsed || 'scorer' in parsed) {
          return parsed;
        }
      }
    } catch (err) {
      lastError = err;
    }
  }
  if (lastParsed !== null) {
    return lastParsed;
  }
  throw lastError || new Error(`Model did not return JSON: ${noThink.slice(0, 200)}`);
}

function reconcilePlayerRef(playerRef, roster, fallbackOfficial = null) {
  if (!playerRef && !fallbackOfficial) return null;
  const rawJersey = playerRef?.jersey !== undefined && playerRef?.jersey !== null ? String(playerRef.jersey).replace(/^#/, '').trim() : '';
  const rawName = playerRef?.name ? String(playerRef.name).trim() : '';
  let matched = null;

  if (rawJersey) {
    matched = roster.find((p) => String(p.jersey).trim().toLowerCase() === rawJersey.toLowerCase());
  }
  if (!matched && rawName) {
    const lower = rawName.toLowerCase();
    matched = roster.find((p) => p.name.toLowerCase() === lower || p.name.toLowerCase().includes(lower));
  }
  if (!matched && fallbackOfficial?.name && !/unknown/i.test(fallbackOfficial.name)) {
    const lowerOff = fallbackOfficial.name.toLowerCase();
    matched = roster.find((p) => p.name.toLowerCase() === lowerOff) || {
      name: fallbackOfficial.name,
      jersey: fallbackOfficial.jersey || rawJersey || null,
    };
  }

  const jersey = matched?.jersey || rawJersey || null;
  const name = matched?.name || rawName || null;
  if (!jersey && !name) return null;

  const conf = ['high', 'medium', 'low'].includes(String(playerRef?.confidence || '').toLowerCase())
    ? String(playerRef.confidence).toLowerCase()
    : 'low';

  return {
    jersey,
    name,
    confidence: conf,
    notes: playerRef?.notes ? String(playerRef.notes).trim() : '',
    rosterMatched: Boolean(matched),
  };
}

function clampCoord(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(min, Math.min(max, n)).toFixed(1));
}

function aggregateTeamStats(sideBoxscore, sideGoals) {
  const byKey = new Map();
  const getOrCreate = (name, jersey) => {
    const cleanName = (name || (jersey ? `#${jersey}` : 'Unknown Player')).trim();
    const cleanJersey = jersey ? String(jersey).trim() : '';
    const existing =
      (cleanJersey && [...byKey.values()].find((p) => p.jersey && p.jersey.toLowerCase() === cleanJersey.toLowerCase())) ||
      [...byKey.values()].find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) return existing;
    const key = `${cleanName.toLowerCase()}|${cleanJersey}`;
    const row = {
      name: cleanName,
      jersey: cleanJersey,
      goals: 0,
      primaryAssists: 0,
      secondaryAssists: 0,
      points: 0,
      officialGoals: null,
      officialAssists: null,
      officialSog: null,
      totalXG: 0,
      shotDistances: [],
      avgShotDist: null,
    };
    byKey.set(key, row);
    return row;
  };

  for (const r of sideBoxscore.skaters || []) {
    const row = getOrCreate(r.name, r.jersey);
    row.officialGoals = r.goals;
    row.officialAssists = r.assists;
    row.officialSog = r.sog;
  }

  for (const g of sideGoals) {
    if (g.scorer) {
      const s = getOrCreate(g.scorer.name, g.scorer.jersey);
      s.goals++;
      s.points++;
      s.totalXG = Number((s.totalXG + g.xG).toFixed(3));
      s.shotDistances.push(g.shotDistanceFt);
    }
    if (g.primaryAssist) {
      const a1 = getOrCreate(g.primaryAssist.name, g.primaryAssist.jersey);
      a1.primaryAssists++;
      a1.points++;
    }
    if (g.secondaryAssist) {
      const a2 = getOrCreate(g.secondaryAssist.name, g.secondaryAssist.jersey);
      a2.secondaryAssists++;
      a2.points++;
    }
  }

  const players = [...byKey.values()].map((p) => ({
    ...p,
    avgShotDist:
      p.shotDistances.length > 0
        ? Number((p.shotDistances.reduce((a, b) => a + b, 0) / p.shotDistances.length).toFixed(1))
        : null,
  }));

  players.sort(
    (a, b) =>
      b.points - a.points ||
      b.goals - a.goals ||
      (b.officialAssists || 0) - (a.officialAssists || 0) ||
      a.name.localeCompare(b.name)
  );
  return players;
}

function buildAnalyticsHtml(report) {
  const safeJson = JSON.stringify(report).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Hockey Analytics — ${String(report.game.teams || report.game.id).replace(/</g, '&lt;')}</title>
<style>
  :root { color-scheme: dark; --bg: #0b1120; --card: #131c31; --border: #26334d; --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8; --home: #3b82f6; --away: #f97316; --green: #22c55e; --amber: #f59e0b; --red: #ef4444; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.45; }
  .wrap { max-width: 1440px; margin: 0 auto; padding: 20px 24px 48px; }
  h1, h2, h3 { margin: 0 0 8px; }
  h1 { font-size: 24px; }
  .sub { color: var(--muted); font-size: 13px; margin-bottom: 16px; }
  .top-bar { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: flex-end; margin-bottom: 18px; }
  .pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #1e293b; border: 1px solid var(--border); color: var(--muted); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 18px; }
  .summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-bottom: 18px; }
  .stat-box { background: #0f172a; border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
  .stat-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .stat-val { font-size: 20px; font-weight: 700; margin-top: 2px; }
  .stat-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 12px; }
  .btn-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .btn-seg button { background: #0f172a; color: var(--muted); border: none; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
  .btn-seg button.active { background: var(--accent); color: #082f49; }
  select, label.chk { background: #0f172a; color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 12px; }
  label.chk { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .rink-wrap { position: relative; width: 100%; max-width: 1000px; margin: 0 auto; background: #f8fafc; border-radius: 18px; overflow: hidden; border: 2px solid #475569; }
  .rink-wrap canvas, .rink-wrap svg { display: block; width: 100%; height: auto; }
  .rink-wrap canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .rink-wrap svg { position: relative; z-index: 2; }
  .rink-legend { display: flex; flex-wrap: wrap; gap: 16px; justify-content: center; margin-top: 10px; font-size: 12px; color: var(--muted); }
  .dot-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
  .tooltip { position: fixed; pointer-events: none; background: rgba(15, 23, 42, 0.96); border: 1px solid #475569; border-radius: 8px; padding: 8px 10px; font-size: 12px; max-width: 280px; z-index: 50; display: none; box-shadow: 0 8px 24px rgba(0,0,0,0.45); }
  .tables-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  @media (max-width: 960px) { .tables-grid { grid-template-columns: 1fr; } }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); border-bottom: 1px solid var(--border); padding: 8px 6px; }
  td { padding: 7px 6px; border-bottom: 1px solid #1d2942; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  tr:last-child td { border-bottom: none; }
  .goals-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 14px; }
  .goal-card { background: #0f172a; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }
  .goal-thumb { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: #000; display: block; }
  .goal-body { padding: 12px 14px; font-size: 13px; flex: 1; display: flex; flex-direction: column; gap: 6px; }
  .goal-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 700; }
  .badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; font-weight: 600; }
  .conf-high { background: rgba(34,197,94,0.18); color: #86efac; border: 1px solid rgba(34,197,94,0.4); }
  .conf-medium { background: rgba(245,158,11,0.18); color: #fcd34d; border: 1px solid rgba(245,158,11,0.4); }
  .conf-low { background: rgba(239,68,68,0.18); color: #fca5a5; border: 1px solid rgba(239,68,68,0.4); }
  .team-home { color: #60a5fa; }
  .team-away { color: #fb923c; }
  .desc { color: #cbd5e1; font-size: 12px; margin-top: 4px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top-bar">
    <div>
      <h1 id="gameTitle">Hockey Goal Analytics</h1>
      <div class="sub" id="gameSub"></div>
    </div>
    <div id="aiSummaryPills"></div>
  </div>

  <div class="summary-grid" id="summaryGrid"></div>

  <div class="card">
    <div class="top-bar" style="margin-bottom:10px">
      <h2>Goal &amp; Shot Location Heatmap</h2>
      <div class="controls">
        <div class="btn-seg" id="teamToggle">
          <button type="button" class="active" data-team="all">All Teams</button>
          <button type="button" data-team="away" id="btnAway">Away</button>
          <button type="button" data-team="home" id="btnHome">Home</button>
        </div>
        <select id="playerFilter"><option value="all">All Players</option></select>
        <div class="btn-seg" id="viewToggle">
          <button type="button" class="active" data-view="team">Full Rink (2 Nets)</button>
          <button type="button" data-view="video">Video Nets</button>
          <button type="button" data-view="off">1 Net (Off. Zone)</button>
        </div>
        <label class="chk"><input type="checkbox" id="chkHeat" checked /> Heatmap</label>
        <label class="chk"><input type="checkbox" id="chkPasses" checked /> Pass Arrows</label>
        <label class="chk"><input type="checkbox" id="chkLabels" checked /> Jersey #s</label>
      </div>
    </div>
    <div class="rink-wrap" id="rinkWrap">
      <canvas id="heatCanvas"></canvas>
      <svg id="rinkSvg"></svg>
    </div>
    <div class="rink-legend" id="rinkLegend"></div>
  </div>

  <div class="card">
    <h2 style="margin-bottom:12px">Player Breakdown (Video AI vs Official Boxscore)</h2>
    <div class="tables-grid" id="tablesGrid"></div>
  </div>

  <div class="card">
    <h2 style="margin-bottom:12px">Goal-by-Goal Breakdown</h2>
    <div class="goals-grid" id="goalsGrid"></div>
  </div>
</div>
<div class="tooltip" id="tooltip"></div>

<script>
const REPORT = ${safeJson};
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const homeName = REPORT.boxscore.home.teamName || 'Home';
const awayName = REPORT.boxscore.away.teamName || 'Away';
document.getElementById('gameTitle').textContent = awayName + ' vs ' + homeName;
document.getElementById('gameSub').textContent = [REPORT.game.date, REPORT.game.location, REPORT.game.id ? 'Video #' + REPORT.game.id : ''].filter(Boolean).join(' · ');
document.getElementById('btnAway').textContent = awayName;
document.getElementById('btnHome').textContent = homeName;

document.getElementById('aiSummaryPills').innerHTML =
  '<span class="pill">Provider: ' + esc(REPORT.ai.modelsUsed.join(', ') || REPORT.ai.provider) + '</span> ' +
  '<span class="pill">Tokens: ' + Number(REPORT.ai.totalTokens || 0).toLocaleString() + '</span> ' +
  '<span class="pill">Goals Analyzed: ' + REPORT.goals.length + '</span>';

function renderSummaryCards() {
  const awayGoals = REPORT.goals.filter((g) => g.scoringSide === 'right');
  const homeGoals = REPORT.goals.filter((g) => g.scoringSide === 'left');
  const awayXG = awayGoals.reduce((s, g) => s + (g.xG || 0), 0).toFixed(2);
  const homeXG = homeGoals.reduce((s, g) => s + (g.xG || 0), 0).toFixed(2);
  const awayGoalie = (REPORT.boxscore.away.goalies || [])[0];
  const homeGoalie = (REPORT.boxscore.home.goalies || [])[0];

  const cards = [
    {
      label: awayName + ' (Away)',
      val: (REPORT.boxscore.away.score ?? awayGoals.length) + ' Goals',
      sub: 'SOG: ' + (REPORT.boxscore.away.sog ?? 'N/A') + ' · Goal xG: ' + awayXG,
    },
    {
      label: homeName + ' (Home)',
      val: (REPORT.boxscore.home.score ?? homeGoals.length) + ' Goals',
      sub: 'SOG: ' + (REPORT.boxscore.home.sog ?? 'N/A') + ' · Goal xG: ' + homeXG,
    },
    {
      label: awayName + ' Goalie',
      val: awayGoalie ? awayGoalie.name : 'N/A',
      sub: awayGoalie ? ('SV% ' + awayGoalie.savePct + ' (' + (awayGoalie.shots - awayGoalie.ga) + '/' + awayGoalie.shots + ')') : 'No boxscore goalie stats',
    },
    {
      label: homeName + ' Goalie',
      val: homeGoalie ? homeGoalie.name : 'N/A',
      sub: homeGoalie ? ('SV% ' + homeGoalie.savePct + ' (' + (homeGoalie.shots - homeGoalie.ga) + '/' + homeGoalie.shots + ')') : 'No boxscore goalie stats',
    },
  ];
  document.getElementById('summaryGrid').innerHTML = cards.map((c) =>
    '<div class="stat-box"><div class="stat-label">' + esc(c.label) + '</div><div class="stat-val">' + esc(c.val) + '</div><div class="stat-sub">' + esc(c.sub) + '</div></div>'
  ).join('');
}

// Populate player selector
const playerSel = document.getElementById('playerFilter');
const seenNames = new Set();
for (const g of REPORT.goals) {
  for (const p of [g.scorer, g.primaryAssist, g.secondaryAssist]) {
    if (p && p.name && !seenNames.has(p.name)) {
      seenNames.add(p.name);
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = (p.jersey ? '#' + p.jersey + ' ' : '') + p.name;
      playerSel.appendChild(opt);
    }
  }
}

let state = { team: 'all', player: 'all', view: 'team', heat: true, passes: true, labels: true };

function filteredGoals() {
  return REPORT.goals.filter((g) => {
    if (state.team === 'home' && g.scoringSide !== 'left') return false;
    if (state.team === 'away' && g.scoringSide !== 'right') return false;
    if (state.player !== 'all') {
      const names = [g.scorer?.name, g.primaryAssist?.name, g.secondaryAssist?.name];
      if (!names.includes(state.player)) return false;
    }
    return true;
  });
}

function heatColor(t) {
  // 0..1 -> transparent -> blue -> cyan -> yellow -> orange -> red
  if (t <= 0.04) return [0, 0, 0, 0];
  const stops = [
    [0.04, 37, 99, 235, 0],
    [0.25, 37, 99, 235, 115],
    [0.45, 6, 182, 212, 165],
    [0.65, 250, 204, 21, 195],
    [0.85, 249, 115, 22, 220],
    [1.00, 220, 38, 38, 240],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i];
      const f = (t - a[0]) / (b[0] - a[0]);
      return [
        Math.round(a[1] + f * (b[1] - a[1])),
        Math.round(a[2] + f * (b[2] - a[2])),
        Math.round(a[3] + f * (b[3] - a[3])),
        Math.round(a[4] + f * (b[4] - a[4])),
      ];
    }
  }
  return [220, 38, 38, 240];
}

const p1HomeGoal = REPORT.goals.find((g) => g.scoringSide === 'left' && g.period === 1 && (g.attackingEnd === 'left' || g.attackingEnd === 'right'));
const p1AwayGoal = REPORT.goals.find((g) => g.scoringSide === 'right' && g.period === 1 && (g.attackingEnd === 'left' || g.attackingEnd === 'right'));
const homeNet = p1HomeGoal ? p1HomeGoal.attackingEnd : (p1AwayGoal ? (p1AwayGoal.attackingEnd === 'left' ? 'right' : 'left') : 'right');
const awayNet = homeNet === 'right' ? 'left' : 'right';

function getPlotEnd(g) {
  if (state.view === 'off') return 'right';
  if (state.view === 'video') return g.attackingEnd === 'left' ? 'left' : 'right';
  return g.scoringSide === 'left' ? homeNet : awayNet;
}

function toDisplayPoint(pt, plotEnd) {
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
  return plotEnd === 'left' ? { x: -pt.x, y: -pt.y } : { x: pt.x, y: pt.y };
}

function renderRink() {
  const isFull = state.view !== 'off';
  const xMin = isFull ? -100 : -5;
  const xMax = 100;
  const yMin = -42.5;
  const yMax = 42.5;
  const vbW = xMax - xMin;
  const vbH = yMax - yMin;
  const pxScale = 8;
  const canvas = document.getElementById('heatCanvas');
  canvas.width = Math.round(vbW * pxScale);
  canvas.height = Math.round(vbH * pxScale);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const goals = filteredGoals();

  if (state.heat && goals.length > 0) {
    const W = canvas.width, H = canvas.height;
    const density = new Float32Array(W * H);
    const sigmaPx = (isFull ? 11 : 9) * pxScale;
    const twoSigmaSq = 2 * sigmaPx * sigmaPx;
    const rad = Math.ceil(sigmaPx * 2.8);

    for (const g of goals) {
      const dp = toDisplayPoint(g.shotLocation, getPlotEnd(g));
      if (!dp) continue;
      const sx = dp.x;
      const sy = dp.y;
      const gx = (sx - xMin) * pxScale;
      const gy = (sy - yMin) * pxScale;
      const x0 = Math.max(0, Math.floor(gx - rad));
      const x1 = Math.min(W - 1, Math.ceil(gx + rad));
      const y0 = Math.max(0, Math.floor(gy - rad));
      const y1 = Math.min(H - 1, Math.ceil(gy + rad));
      for (let py = y0; py <= y1; py++) {
        const dy = py - gy;
        for (let px = x0; px <= x1; px++) {
          const dx = px - gx;
          density[py * W + px] += Math.exp(-(dx * dx + dy * dy) / twoSigmaSq);
        }
      }
    }

    let maxD = 0;
    for (let i = 0; i < density.length; i++) if (density[i] > maxD) maxD = density[i];
    if (maxD > 0) {
      const off = document.createElement('canvas');
      off.width = W;
      off.height = H;
      const octx = off.getContext('2d');
      const img = octx.createImageData(W, H);
      for (let i = 0; i < density.length; i++) {
        const norm = density[i] / maxD;
        const [r, gr, b, a] = heatColor(norm);
        const idx = i * 4;
        img.data[idx] = r;
        img.data[idx + 1] = gr;
        img.data[idx + 2] = b;
        img.data[idx + 3] = a;
      }
      octx.putImageData(img, 0, 0);
      ctx.save();
      if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect((-100 - xMin) * pxScale, (-42.5 - yMin) * pxScale, 200 * pxScale, 85 * pxScale, 28 * pxScale);
        ctx.clip();
      }
      ctx.drawImage(off, 0, 0);
      ctx.restore();
    }
  }

  const svg = document.getElementById('rinkSvg');
  svg.setAttribute('viewBox', xMin + ' ' + yMin + ' ' + vbW + ' ' + vbH);
  const parts = [];
  parts.push('<defs><marker id="arrHome" markerWidth="4" markerHeight="4" refX="3" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 Z" fill="#2563eb"/></marker>' +
    '<marker id="arrAway" markerWidth="4" markerHeight="4" refX="3" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 Z" fill="#ea580c"/></marker>' +
    '<clipPath id="rinkClip"><rect x="-100" y="-42.5" width="200" height="85" rx="28" ry="28"/></clipPath></defs>');

  // Rink markings (clipped inside boards)
  parts.push('<g clip-path="url(#rinkClip)">');
  parts.push('<line x1="-89" y1="-42.5" x2="-89" y2="42.5" stroke="#dc2626" stroke-width="0.45" opacity="0.65"/>');
  parts.push('<line x1="89" y1="-42.5" x2="89" y2="42.5" stroke="#dc2626" stroke-width="0.45" opacity="0.7"/>');
  parts.push('<line x1="-25" y1="-42.5" x2="-25" y2="42.5" stroke="#2563eb" stroke-width="0.9" opacity="0.65"/>');
  parts.push('<line x1="25" y1="-42.5" x2="25" y2="42.5" stroke="#2563eb" stroke-width="0.9" opacity="0.7"/>');
  parts.push('<line x1="0" y1="-42.5" x2="0" y2="42.5" stroke="#dc2626" stroke-width="0.9" stroke-dasharray="1.6 1.2" opacity="0.7"/>');
  // Center circle
  parts.push('<circle cx="0" cy="0" r="15" fill="none" stroke="#2563eb" stroke-width="0.4" opacity="0.6"/>');
  parts.push('<circle cx="0" cy="0" r="0.8" fill="#2563eb" opacity="0.7"/>');
  // End-zone faceoff circles + dots
  for (const fx of [-69, 69]) {
    for (const fy of [-22, 22]) {
      parts.push('<circle cx="' + fx + '" cy="' + fy + '" r="15" fill="none" stroke="#dc2626" stroke-width="0.4" opacity="0.6"/>');
      parts.push('<circle cx="' + fx + '" cy="' + fy + '" r="1" fill="#dc2626" opacity="0.75"/>');
    }
  }
  // Neutral zone dots
  for (const fx of [-20, 20]) {
    for (const fy of [-22, 22]) {
      parts.push('<circle cx="' + fx + '" cy="' + fy + '" r="0.8" fill="#dc2626" opacity="0.7"/>');
    }
  }
  // Right Goal Crease & Net (Attacked Net)
  parts.push('<path d="M89,-4 A6,6 0 0,0 89,4 Z" fill="rgba(56,189,248,0.35)" stroke="#dc2626" stroke-width="0.4"/>');
  parts.push('<rect x="89" y="-3" width="3.4" height="6" fill="rgba(220,38,38,0.12)" stroke="#334155" stroke-width="0.5"/>');
  // Left Goal Crease & Net
  parts.push('<path d="M-89,-4 A6,6 0 0,1 -89,4 Z" fill="rgba(56,189,248,0.35)" stroke="#dc2626" stroke-width="0.4"/>');
  parts.push('<rect x="-92.4" y="-3" width="3.4" height="6" fill="rgba(220,38,38,0.12)" stroke="#334155" stroke-width="0.5"/>');
  parts.push('</g>');
  // Rink outer boards outline
  parts.push('<rect x="-100" y="-42.5" width="200" height="85" rx="28" ry="28" fill="none" stroke="#334155" stroke-width="0.9"/>');

  // End-zone directional labels
  if (state.view === 'team') {
    const leftTeamLabel = homeNet === 'left' ? homeName : awayName;
    const rightTeamLabel = homeNet === 'right' ? homeName : awayName;
    const leftColor = homeNet === 'left' ? '#2563eb' : '#ea580c';
    const rightColor = homeNet === 'right' ? '#2563eb' : '#ea580c';
    parts.push('<text x="-56" y="-36.5" text-anchor="middle" font-size="3.1" font-weight="700" fill="' + leftColor + '">&larr; ' + esc(leftTeamLabel) + ' Attacking</text>');
    parts.push('<text x="56" y="-36.5" text-anchor="middle" font-size="3.1" font-weight="700" fill="' + rightColor + '">' + esc(rightTeamLabel) + ' Attacking &rarr;</text>');
  } else if (state.view === 'video') {
    parts.push('<text x="-56" y="-36.5" text-anchor="middle" font-size="3.1" font-weight="700" fill="#475569">&larr; Left Net (Video End)</text>');
    parts.push('<text x="56" y="-36.5" text-anchor="middle" font-size="3.1" font-weight="700" fill="#475569">Right Net (Video End) &rarr;</text>');
  } else {
    parts.push('<text x="56" y="-36.5" text-anchor="middle" font-size="3.1" font-weight="700" fill="#475569">All Goals Normalized &rarr;</text>');
  }

  // Plot pass arrows and goals with collision-free pin placement
  const placedPins = [];
  function placePin(tx, ty) {
    const minDist = 5.8;
    const fits = (cx, cy) => placedPins.every((p) => Math.hypot(cx - p.x, cy - p.y) >= minDist);
    if (fits(tx, ty)) {
      placedPins.push({ x: tx, y: ty });
      return { x: tx, y: ty, nudged: false };
    }
    for (const r of [5.8, 7.6, 9.6, 11.6]) {
      for (let i = 0; i < 12; i++) {
        const ang = (i * Math.PI * 2) / 12;
        const cx = Math.max(-97, Math.min(97, tx + r * Math.cos(ang)));
        const cy = Math.max(-39.5, Math.min(39.5, ty + r * Math.sin(ang)));
        if (fits(cx, cy)) {
          placedPins.push({ x: cx, y: cy });
          return { x: cx, y: cy, nudged: true };
        }
      }
    }
    placedPins.push({ x: tx, y: ty });
    return { x: tx, y: ty, nudged: false };
  }

  for (const g of goals) {
    const plotEnd = getPlotEnd(g);
    const dp = toDisplayPoint(g.shotLocation, plotEnd);
    if (!dp) continue;
    const pp = toDisplayPoint(g.passOrigin, plotEnd);
    const isHome = g.scoringSide === 'left';
    const fill = isHome ? '#2563eb' : '#ea580c';
    const stroke = '#ffffff';
    if (state.passes && pp) {
      parts.push(
        '<line x1="' + pp.x.toFixed(2) + '" y1="' + pp.y.toFixed(2) + '" x2="' + dp.x.toFixed(2) + '" y2="' + dp.y.toFixed(2) +
        '" stroke="' + fill + '" stroke-width="0.55" stroke-dasharray="1.5 1" opacity="0.85" marker-end="url(#' + (isHome ? 'arrHome' : 'arrAway') + ')"/>' +
        '<circle cx="' + pp.x.toFixed(2) + '" cy="' + pp.y.toFixed(2) + '" r="1.1" fill="' + fill + '" opacity="0.7"/>'
      );
    }
    const pin = placePin(dp.x, dp.y);
    const labelText = state.labels ? (g.scorer?.jersey || ('G' + g.goalNum)) : '';
    const leader = pin.nudged
      ? '<circle cx="' + dp.x.toFixed(2) + '" cy="' + dp.y.toFixed(2) + '" r="0.85" fill="' + fill + '" opacity="0.9"/>' +
        '<line x1="' + dp.x.toFixed(2) + '" y1="' + dp.y.toFixed(2) + '" x2="' + pin.x.toFixed(2) + '" y2="' + pin.y.toFixed(2) + '" stroke="' + fill + '" stroke-width="0.45" opacity="0.8"/>'
      : '';
    parts.push(
      '<g class="g-pin" data-gnum="' + g.goalNum + '" style="cursor:pointer">' +
      leader +
      '<circle cx="' + pin.x.toFixed(2) + '" cy="' + pin.y.toFixed(2) + '" r="2.7" fill="' + fill + '" stroke="' + stroke + '" stroke-width="0.65"/>' +
      (labelText ? '<text x="' + pin.x.toFixed(2) + '" y="' + (pin.y + 0.9).toFixed(2) + '" text-anchor="middle" font-size="2.5" font-weight="700" fill="#fff">' + esc(labelText) + '</text>' : '') +
      '</g>'
    );
  }

  svg.innerHTML = parts.join('');
  svg.querySelectorAll('.g-pin').forEach((el) => {
    el.addEventListener('mousemove', (e) => {
      const g = REPORT.goals.find((x) => x.goalNum === Number(el.dataset.gnum));
      if (!g) return;
      const tip = document.getElementById('tooltip');
      const a1 = g.primaryAssist ? (' · A1: #' + (g.primaryAssist.jersey || '?') + ' ' + g.primaryAssist.name) : '';
      const a2 = g.secondaryAssist ? (' · A2: #' + (g.secondaryAssist.jersey || '?') + ' ' + g.secondaryAssist.name) : '';
      const yt = buildYtGoalUrl(g);
      tip.innerHTML = '<strong>G' + g.goalNum + ' (' + esc(g.score) + ') · P' + g.period + ' ' + esc(g.editedTimestamp) + '</strong><br/>' +
        esc(g.team) + ': #' + esc(g.scorer?.jersey || '?') + ' ' + esc(g.scorer?.name || 'Unknown') + esc(a1 + a2) + '<br/>' +
        'Shot: ' + esc(g.shotType) + ' (' + esc(g.shotZone) + ', ' + g.shotDistanceFt + ' ft, xG ' + g.xG + ') · Net: ' + esc(g.attackingEnd === 'left' ? 'Left' : g.attackingEnd === 'right' ? 'Right' : '?') +
        '<br/><span style="color:#38bdf8">' + (yt ? 'Click pin to watch on YouTube' : 'Click pin to jump to goal card') + '</span>';
      tip.style.display = 'block';
      tip.style.left = (e.clientX + 14) + 'px';
      tip.style.top = (e.clientY + 14) + 'px';
    });
    el.addEventListener('mouseleave', () => {
      document.getElementById('tooltip').style.display = 'none';
    });
    el.addEventListener('click', () => {
      const g = REPORT.goals.find((x) => x.goalNum === Number(el.dataset.gnum));
      if (!g) return;
      const yt = buildYtGoalUrl(g);
      if (yt) {
        window.open(yt, '_blank', 'noopener');
        return;
      }
      const card = document.getElementById('goal-card-' + g.goalNum);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.style.outline = '2px solid #38bdf8';
        setTimeout(() => { card.style.outline = ''; }, 1600);
      }
    });
  });

  const viewNote = state.view === 'team'
    ? ('Full rink: ' + esc(homeNet === 'left' ? homeName : awayName) + ' attack left net, ' + esc(homeNet === 'right' ? homeName : awayName) + ' attack right net')
    : state.view === 'video'
    ? 'Actual video attacking end per goal'
    : 'All goals normalized attacking right net';
  document.getElementById('rinkLegend').innerHTML =
    '<span><span class="dot-swatch" style="background:#ea580c"></span>' + esc(awayName) + ' Goals</span>' +
    '<span><span class="dot-swatch" style="background:#2563eb"></span>' + esc(homeName) + ' Goals</span>' +
    '<span>Dashed arrow = Primary assist pass origin &rarr; Shot release (' + viewNote + ')</span>';
}

function buildYtGoalUrl(g) {
  const base = String(REPORT.game?.youtubeUrl || '').trim();
  if (!base || !Number.isFinite(Number(g?.editedTime))) return '';
  const t = Math.max(0, Math.floor(Number(g.editedTime)) - 5);
  return base + (base.indexOf('?') >= 0 ? '&t=' : '?t=') + t + 's';
}

function renderTables() {
  const sides = [
    { title: awayName + ' (Away)', cls: 'team-away', rows: REPORT.playerStats.away },
    { title: homeName + ' (Home)', cls: 'team-home', rows: REPORT.playerStats.home },
  ];
  document.getElementById('tablesGrid').innerHTML = sides.map((s) =>
    '<div><h3 class="' + s.cls + '">' + esc(s.title) + '</h3>' +
    '<table><thead><tr><th>#</th><th>Player</th><th class="num">G</th><th class="num">A1</th><th class="num">A2</th><th class="num">PTS</th><th class="num">Off. A</th><th class="num">xG</th><th class="num">Avg Dist</th></tr></thead><tbody>' +
    s.rows.map((p) =>
      '<tr><td>' + esc(p.jersey || '-') + '</td><td>' + esc(p.name) + '</td>' +
      '<td class="num">' + p.goals + '</td><td class="num">' + p.primaryAssists + '</td><td class="num">' + p.secondaryAssists + '</td>' +
      '<td class="num"><strong>' + p.points + '</strong></td><td class="num">' + (p.officialAssists ?? '-') + '</td>' +
      '<td class="num">' + (p.totalXG > 0 ? p.totalXG.toFixed(2) : '-') + '</td>' +
      '<td class="num">' + (p.avgShotDist !== null ? p.avgShotDist + ' ft' : '-') + '</td></tr>'
    ).join('') +
    '</tbody></table></div>'
  ).join('');
}

function fmtPlayer(p, fallback) {
  if (!p) return fallback;
  return (p.jersey ? '#' + p.jersey + ' ' : '') + (p.name || 'Unknown');
}

function renderGoalCards() {
  document.getElementById('goalsGrid').innerHTML = REPORT.goals.map((g) => {
    const isHome = g.scoringSide === 'left';
    const conf = g.primaryAssist?.confidence || g.scorer?.confidence || 'medium';
    const a1 = g.primaryAssist ? fmtPlayer(g.primaryAssist, '') : (g.isUnassisted ? 'Unassisted' : 'None spotted');
    const a2 = g.secondaryAssist ? fmtPlayer(g.secondaryAssist, '') : '—';
    const yt = buildYtGoalUrl(g);
    const imgHtml = g.thumbnailDataUrl
      ? (yt
          ? '<a href="' + esc(yt) + '" target="_blank" rel="noopener"><img class="goal-thumb" src="' + esc(g.thumbnailDataUrl) + '" alt="Goal ' + g.goalNum + '"/></a>'
          : '<img class="goal-thumb" src="' + esc(g.thumbnailDataUrl) + '" alt="Goal ' + g.goalNum + '"/>')
      : '';
    return '<div class="goal-card" id="goal-card-' + g.goalNum + '">' +
      imgHtml +
      '<div class="goal-body">' +
        '<div class="goal-head"><span class="' + (isHome ? 'team-home' : 'team-away') + '">G' + g.goalNum + ' · ' + esc(g.team) + ' (' + esc(g.score) + ')</span>' +
        '<span class="badge conf-' + esc(conf) + '">P' + g.period + ' · ' + esc(g.editedTimestamp) + ' (' + esc(g.rawTimestamp) + ' raw)</span></div>' +
        '<div><strong>Goal:</strong> ' + esc(fmtPlayer(g.scorer, 'Unknown')) + '</div>' +
        '<div><strong>A1:</strong> ' + esc(a1) + ' &nbsp;|&nbsp; <strong>A2:</strong> ' + esc(a2) + '</div>' +
        '<div><span class="pill">Net: ' + esc(g.attackingEnd === 'left' ? 'Left' : g.attackingEnd === 'right' ? 'Right' : '?') + '</span> <span class="pill">' + esc(g.shotType) + '</span> <span class="pill">' + esc(g.shotZone) + '</span> <span class="pill">' + g.shotDistanceFt + ' ft</span> <span class="pill">xG ' + g.xG + '</span>' +
        (yt ? ' <a class="pill" href="' + esc(yt) + '" target="_blank" rel="noopener" style="color:#38bdf8;border-color:#0284c7;text-decoration:none;">&#9654; Watch Clip</a>' : '') + '</div>' +
        '<div class="desc">' + esc(g.playDescription) + '</div>' +
      '</div></div>';
  }).join('');
}

document.querySelectorAll('#teamToggle button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#teamToggle button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.team = btn.dataset.team;
    renderRink();
  });
});
document.querySelectorAll('#viewToggle button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#viewToggle button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.view = btn.dataset.view;
    renderRink();
  });
});
playerSel.addEventListener('change', () => { state.player = playerSel.value; renderRink(); });
document.getElementById('chkHeat').addEventListener('change', (e) => { state.heat = e.target.checked; renderRink(); });
document.getElementById('chkPasses').addEventListener('change', (e) => { state.passes = e.target.checked; renderRink(); });
document.getElementById('chkLabels').addEventListener('change', (e) => { state.labels = e.target.checked; renderRink(); });

renderSummaryCards();
renderRink();
renderTables();
renderGoalCards();
</script>
</body>
</html>`;
}

function loadJsonFileSafe(filePath, fallback) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function resolveGoalCoordinates(rawJson, annotation = null) {
  const hasLockedShot =
    Boolean(annotation?.pinLocked) &&
    Number.isFinite(Number(annotation?.lockedShotLocation?.x)) &&
    Number.isFinite(Number(annotation?.lockedShotLocation?.y));
  const shotLocation = hasLockedShot
    ? {
        x: clampCoord(annotation.lockedShotLocation.x, -100, 100, 78),
        y: clampCoord(annotation.lockedShotLocation.y, -42.5, 42.5, 0),
      }
    : {
        x: clampCoord(rawJson?.shotLocation?.x, -100, 100, 78),
        y: clampCoord(rawJson?.shotLocation?.y, -42.5, 42.5, 0),
      };

  let passOrigin =
    rawJson?.passOrigin && (rawJson.passOrigin.x !== undefined || rawJson.passOrigin.y !== undefined)
      ? {
          x: clampCoord(rawJson.passOrigin.x, -100, 100, shotLocation.x - 10),
          y: clampCoord(rawJson.passOrigin.y, -42.5, 42.5, shotLocation.y),
        }
      : null;
  if (Boolean(annotation?.pinLocked) && annotation && 'lockedPassOrigin' in annotation) {
    passOrigin =
      annotation.lockedPassOrigin &&
      Number.isFinite(Number(annotation.lockedPassOrigin.x)) &&
      Number.isFinite(Number(annotation.lockedPassOrigin.y))
        ? {
            x: clampCoord(annotation.lockedPassOrigin.x, -100, 100, shotLocation.x - 10),
            y: clampCoord(annotation.lockedPassOrigin.y, -42.5, 42.5, shotLocation.y),
          }
        : null;
  }

  return { hasLockedShot, shotLocation, passOrigin };
}

export function resolveEffectiveGoalTeam(goal, annotation, boxscore, summaryItem = null) {
  const annSide = annotation?.scoringSide === 'left' || annotation?.scoringSide === 'right' ? annotation.scoringSide : null;
  const scoringSide = annSide || goal?.scoringSide;
  const isHome = scoringSide === 'left';
  const teamOverridden = Boolean(goal?.scoringSide && scoringSide && scoringSide !== goal.scoringSide);
  const fallbackTeam = isHome ? boxscore?.home?.teamName || '' : boxscore?.away?.teamName || '';
  const team = teamOverridden ? annotation?.team || fallbackTeam : goal?.team || fallbackTeam;
  return {
    scoringSide,
    team,
    isHome,
    teamOverridden,
    summaryItem: teamOverridden ? null : summaryItem,
  };
}

async function analyzeSingleGoal({
  goal,
  idx,
  plan,
  meta,
  boxscore,
  providers,
  ffmpegBin,
  videoPath,
  duration,
  tempDir,
  args,
  annotation = null,
  isEditedVideo = false,
}) {
  const period = getGoalPeriod(goal.rawTime, plan.segments);
  const rawSummaryItem = (meta.scoringSummary || [])[idx] || null;
  const eff = resolveEffectiveGoalTeam(goal, annotation, boxscore, rawSummaryItem);
  const effectiveGoal = {
    ...goal,
    scoringSide: eff.scoringSide,
    team: eff.team,
    ...(eff.teamOverridden ? { scorer: null } : {}),
  };
  const scoringRoster = (eff.isHome ? boxscore.home.skaters : boxscore.away.skaters) || [];

  const targetTimeline = isEditedVideo ? 'edited' : 'raw';
  const normAnn = annotation ? normalizeAnnotationForTimeline(annotation, targetTimeline, plan) : null;
  const seekTime = getGoalVideoSeekTime(effectiveGoal, plan, isEditedVideo);

  const goalDir = path.join(tempDir, `g${idx + 1}`);
  const media = await extractGoalMedia(ffmpegBin, videoPath, seekTime, duration, goalDir, normAnn, {
    skipThumbnail: Boolean(args.v1Only),
  });
  const prompt = buildGoalPrompt({
    goal: effectiveGoal,
    goalIdx: idx,
    period,
    summaryItem: eff.summaryItem,
    boxscore,
    plan,
    annotation: normAnn,
  });

  const aiRes = await callMultimodalModel(
    providers,
    prompt,
    args.mode,
    media.getClipPath,
    media.getFramePaths,
    `Goal ${idx + 1} (${effectiveGoal.score})`,
    {
      reasoning: args.reasoning,
      timeoutMs: args.timeoutSec ? args.timeoutSec * 1000 : null,
    }
  );

  const rawJson = parseJsonResponse(aiRes.text);
  const officialFallback = eff.summaryItem
    ? { name: eff.summaryItem.scorer, jersey: eff.summaryItem.jersey }
    : effectiveGoal.scorer
    ? { name: effectiveGoal.scorer, jersey: null }
    : null;

  const scorer = reconcilePlayerRef(rawJson.scorer, scoringRoster, officialFallback);
  const primaryAssist = rawJson.isUnassisted ? null : reconcilePlayerRef(rawJson.primaryAssist, scoringRoster);
  const secondaryAssist =
    rawJson.isUnassisted || !primaryAssist ? null : reconcilePlayerRef(rawJson.secondaryAssist, scoringRoster);

  const { hasLockedShot, shotLocation, passOrigin } = resolveGoalCoordinates(rawJson, normAnn);

  const attackingEnd =
    normAnn?.attackingEnd === 'left' || normAnn?.attackingEnd === 'right'
      ? normAnn.attackingEnd
      : rawJson.attackingEnd || 'unknown';
  const shotZone = hasLockedShot ? inferShotZone(shotLocation) : rawJson.shotZone || inferShotZone(shotLocation);
  const { distanceFt, angleDeg, xG } = computeShotMetrics(shotLocation, rawJson.shotType);

  const entry = {
    goalNum: idx + 1,
    period,
    score: effectiveGoal.score,
    scoringSide: effectiveGoal.scoringSide,
    team: effectiveGoal.team,
    rawTime: goal.rawTime,
    rawTimestamp: formatSec(goal.rawTime),
    editedTime: goal.editedTime ?? null,
    editedTimestamp: goal.editedTimestamp || formatSec(goal.editedTime ?? goal.rawTime),
    attackingEnd,
    jerseyColor: rawJson.jerseyColor || '',
    scorer,
    primaryAssist,
    secondaryAssist,
    isUnassisted: Boolean(rawJson.isUnassisted || (!primaryAssist && !secondaryAssist)),
    shotType: rawJson.shotType || 'unknown',
    shotZone,
    landmarkReasoning: String(rawJson.landmarkReasoning || '').trim(),
    shotLocation,
    passOrigin,
    shotDistanceFt: distanceFt,
    shotAngleDeg: angleDeg,
    xG,
    playDescription: String(rawJson.playDescription || '').trim(),
    aiMeta: {
      provider: aiRes.provider,
      model: aiRes.model,
      inputMode: aiRes.inputMode,
      latencyMs: aiRes.latencyMs,
      usage: aiRes.usage,
    },
    thumbnailDataUrl: media.thumbnailDataUrl,
    thumbTime: media.thumbTime,
  };

  console.log(
    `  -> G${entry.goalNum} (${entry.score}): Scorer=${entry.scorer?.name || '?'} #${entry.scorer?.jersey || '?'}, ` +
      `A1=${entry.primaryAssist ? `${entry.primaryAssist.name} #${entry.primaryAssist.jersey || '?'}` : 'None'}, ` +
      `A2=${entry.secondaryAssist ? `${entry.secondaryAssist.name} #${entry.secondaryAssist.jersey || '?'}` : 'None'} ` +
      `[${entry.shotType} @ (${shotLocation.x}, ${shotLocation.y}), ${distanceFt}ft, xG=${xG}]`
  );

  return entry;
}

export function normalizeIsoDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const ymd = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  const mdy = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2}|\d{4})$/);
  if (mdy) {
    const yyyy = mdy[3].length === 2 ? String(2000 + Number(mdy[3])) : mdy[3];
    return `${yyyy}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  return '';
}

export function extractTtsGameId({ override = null, meta = null, report = null } = {}) {
  const ov = Number(override);
  if (Number.isInteger(ov) && ov > 0) return ov;
  for (const url of [meta?.boxscoreUrl, meta?.scoresheetUrl, report?.game?.boxscoreUrl, report?.game?.scoresheetUrl]) {
    const m = String(url || '').match(/[?&]game_id=(\d+)/i);
    if (m) return Number(m[1]);
  }
  return null;
}

export function extractBlackbearId({ meta = null, plan = null, report = null } = {}) {
  for (const url of [meta?.watchUrl, report?.game?.watchUrl]) {
    const m = String(url || '').match(/\/watch\/(\d+)/i);
    if (m) return Number(m[1]);
  }
  const candidates = [plan?.input ? path.basename(plan.input) : '', String(report?.game?.id || '')];
  for (const cand of candidates) {
    const m = cand.match(/^(\d+)(?:$|[.-])/);
    if (m) return Number(m[1]);
  }
  return null;
}

const SCHEMA_CACHE = new Map();
let cachedBundledSchema = null;

function loadBundledAnalyticsV1Schema() {
  if (!cachedBundledSchema) {
    cachedBundledSchema = JSON.parse(fs.readFileSync(BUNDLED_ANALYTICS_V1_SCHEMA_PATH, 'utf8'));
  }
  return cachedBundledSchema;
}

export function normalizeV1Period(raw) {
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (/^ot$/i.test(s)) return 'OT';
  }
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3) return n;
  if (n === 4) return 'OT';
  return raw;
}

export function validateGamesV1(data, sourceLabel = 'games.json') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    const err = new Error(`Refusing ${sourceLabel}: expected a JSON object with schema "games-v1".`);
    err.code = 'GAMES_SCHEMA_INVALID';
    err.statusCode = 400;
    throw err;
  }
  if (data.schema !== 'games-v1') {
    const err = new Error(
      `Refusing ${sourceLabel}: expected schema "games-v1", got ${JSON.stringify(data.schema ?? null)}.`
    );
    err.code = 'GAMES_SCHEMA_INVALID';
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isInteger(data.season) || !Array.isArray(data.games)) {
    const err = new Error(
      `Refusing ${sourceLabel}: "games-v1" payload must contain integer "season" and array "games".`
    );
    err.code = 'GAMES_SCHEMA_INVALID';
    err.statusCode = 400;
    throw err;
  }
  return data;
}

export async function fetchSiteGames(
  siteUrl = getSiteUrl(),
  { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}
) {
  const baseUrl = normalizeSiteUrl(siteUrl);
  const url = `${baseUrl}games.json`;
  let res;
  try {
    res = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
  } catch (cause) {
    const err = new Error(`Could not fetch ${url} (${cause?.message || cause}).`);
    err.code = 'GAMES_FETCH_FAILED';
    err.statusCode = 502;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`Could not fetch ${url} (HTTP ${res.status} ${res.statusText || ''}).`.trim());
    err.code = 'GAMES_FETCH_FAILED';
    err.statusCode = 502;
    throw err;
  }
  let parsed;
  try {
    parsed = await res.json();
  } catch (cause) {
    const err = new Error(`Invalid JSON from ${url} (${cause?.message || cause}).`);
    err.code = 'GAMES_FETCH_FAILED';
    err.statusCode = 502;
    throw err;
  }
  validateGamesV1(parsed, url);
  return { url, baseUrl, data: parsed };
}

export function lookupGameInSiteList(gamesData, { ttsGameId = null, blackbearId = null } = {}) {
  validateGamesV1(gamesData);
  const tts = Number.isInteger(Number(ttsGameId)) && Number(ttsGameId) > 0 ? Number(ttsGameId) : null;
  const bb = Number.isInteger(Number(blackbearId)) && Number(blackbearId) > 0 ? Number(blackbearId) : null;

  if (tts !== null) {
    const ttsMatch = gamesData.games.find((g) => g && g.ttsGameId != null && Number(g.ttsGameId) === tts);
    if (ttsMatch) {
      const warnings = [];
      if (bb !== null) {
        const bbMatch = gamesData.games.find((g) => g && g.blackbearId != null && Number(g.blackbearId) === bb);
        if (bbMatch && bbMatch.num !== ttsMatch.num) {
          warnings.push(
            `blackbearId ${bb} matched game #${bbMatch.num}, but ttsGameId ${tts} takes precedence (game #${ttsMatch.num}).`
          );
        }
      }
      return { game: ttsMatch, matchedBy: 'ttsGameId', season: gamesData.season, warnings };
    }
  }

  if (bb !== null) {
    const bbMatch = gamesData.games.find((g) => g && g.blackbearId != null && Number(g.blackbearId) === bb);
    if (bbMatch) {
      return { game: bbMatch, matchedBy: 'blackbearId', season: gamesData.season, warnings: [] };
    }
  }

  return null;
}

export async function resolveSiteGameForExport({
  siteUrl = getSiteUrl(),
  ttsGameId = null,
  blackbearId = null,
  gameNumOverride = null,
  date = '',
  fetchImpl = globalThis.fetch,
  cachedGames = null,
  timeoutMs = 10000,
} = {}) {
  const baseUrl = normalizeSiteUrl(siteUrl);
  const gamesUrl = `${baseUrl}games.json`;
  const tts = Number.isInteger(Number(ttsGameId)) && Number(ttsGameId) > 0 ? Number(ttsGameId) : null;
  const bb = Number.isInteger(Number(blackbearId)) && Number(blackbearId) > 0 ? Number(blackbearId) : null;

  const extractSiteTeams = (gData) =>
    [...new Set((gData?.games || []).flatMap((g) => [g?.away, g?.home]).filter(Boolean))];

  if (gameNumOverride !== null && gameNumOverride !== undefined && String(gameNumOverride).trim() !== '') {
    const n = Number(gameNumOverride);
    if (!Number.isInteger(n) || n < 1) {
      const err = new Error(`Invalid --game-num "${gameNumOverride}". Expected a positive integer.`);
      err.statusCode = 400;
      throw err;
    }
    const warnings = [];
    let gamesData = null;
    if (cachedGames) {
      try {
        gamesData = validateGamesV1(cachedGames, gamesUrl);
      } catch (err) {
        warnings.push(err.message);
      }
    } else {
      try {
        const fetched = await fetchSiteGames(baseUrl, { fetchImpl, timeoutMs: Math.min(timeoutMs, 2500) });
        gamesData = fetched.data;
      } catch (err) {
        if (err.code === 'GAMES_SCHEMA_INVALID') warnings.push(err.message);
      }
    }

    let siteGame = null;
    let season = null;
    let siteTeams = [];
    if (gamesData) {
      siteTeams = extractSiteTeams(gamesData);
      const cand = gamesData.games.find((g) => g && Number(g.num) === n);
      if (cand) {
        const matchesIdsOrDate =
          (tts !== null && cand.ttsGameId != null && Number(cand.ttsGameId) === tts) ||
          (bb !== null && cand.blackbearId != null && Number(cand.blackbearId) === bb) ||
          (date && cand.date === date) ||
          (tts === null && bb === null && !date);
        if (matchesIdsOrDate) {
          siteGame = cand;
          season = gamesData.season;
        } else {
          warnings.push(
            `Using --game-num ${n} as-is: ${gamesUrl} game #${n} (${cand.away} @ ${cand.home}, ${cand.date}) belongs to a different game/season.`
          );
        }
      }
    }

    return {
      num: n,
      season,
      siteGame,
      siteTeams,
      gamesData,
      matchedBy: 'override',
      gamesUrl,
      warnings,
    };
  }

  let gamesData;
  try {
    gamesData = cachedGames
      ? validateGamesV1(cachedGames, gamesUrl)
      : (await fetchSiteGames(baseUrl, { fetchImpl, timeoutMs })).data;
  } catch (cause) {
    const err = new Error(`${cause.message} Pass --game-num <n>.`);
    err.code = cause.code;
    err.statusCode = 400;
    throw err;
  }

  const match = lookupGameInSiteList(gamesData, { ttsGameId: tts, blackbearId: bb });
  if (!match) {
    const err = new Error(
      `No game in ${gamesUrl} matches ttsGameId ${tts ?? 'none'} / blackbearId ${bb ?? 'none'}. Pass --game-num <n>.`
    );
    err.code = 'GAME_NOT_FOUND';
    err.statusCode = 400;
    throw err;
  }

  return {
    num: match.game.num,
    season: match.season,
    siteGame: match.game,
    siteTeams: extractSiteTeams(gamesData),
    gamesData,
    matchedBy: match.matchedBy,
    gamesUrl,
    warnings: match.warnings,
  };
}

export function matchSiteTeamName(raw, { siteAway = '', siteHome = '', siteTeams = [] } = {}) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^league$/i.test(s)) return 'league';
  const normalized = normalizeLeagueTeamName(s);
  const candidates = [...new Set([siteAway, siteHome, ...(siteTeams || [])].filter(Boolean))];
  const normLower = normalized.toLowerCase();
  const normSlug = slugifyTeam(normalized);
  const normCompact = normLower.replace(/[^a-z0-9]/g, '');

  for (const cand of candidates) {
    if (cand.toLowerCase() === normLower) return cand;
  }
  for (const cand of candidates) {
    if (slugifyTeam(cand) === normSlug || cand.toLowerCase().replace(/[^a-z0-9]/g, '') === normCompact) {
      return cand;
    }
  }
  return normalized;
}

function toV1Player(p) {
  if (!p || typeof p !== 'object') return null;
  const rawName = p.name !== null && p.name !== undefined ? String(p.name).trim() : '';
  const name = /^unknown$/i.test(rawName) ? '' : rawName;
  const jersey =
    p.jersey !== null && p.jersey !== undefined && String(p.jersey).trim() !== ''
      ? String(p.jersey).replace(/^#/, '').trim()
      : '';
  if (!name && !jersey) return null;
  return jersey ? { name, jersey } : { name };
}

export function buildAnalyticsV1(report, options = {}) {
  const meta = options.meta || {};
  const plan = options.plan || {};
  const siteGame = options.siteGame || null;
  const siteTeams = Array.isArray(options.siteTeams) ? options.siteTeams : [];

  const numRaw = options.gameNum ?? siteGame?.num ?? report?.game?.num ?? null;
  const num = Number.isInteger(Number(numRaw)) && Number(numRaw) >= 1 ? Number(numRaw) : null;

  const extractedTts = extractTtsGameId({ override: options.ttsGameId, meta, report });
  const ttsGameId = extractedTts ?? (siteGame?.ttsGameId != null ? Number(siteGame.ttsGameId) : null);

  const extractedBb = extractBlackbearId({ meta, plan, report });
  const blackbearId = extractedBb ?? (siteGame?.blackbearId != null ? Number(siteGame.blackbearId) : null);

  const date =
    siteGame?.date && /^\d{4}-\d{2}-\d{2}$/.test(siteGame.date)
      ? siteGame.date
      : normalizeIsoDate(report?.game?.date || plan?.date || meta?.date || '');

  const teamsRaw = String(report?.game?.teams || plan?.teams || meta?.teams || '').trim();
  const vsSplit = teamsRaw ? teamsRaw.split(/\s+vs\.?\s+/i) : [];
  const rawAway = report?.boxscore?.away?.teamName || report?.game?.away || meta?.rightTeam || vsSplit[0] || '';
  const rawHome = report?.boxscore?.home?.teamName || report?.game?.home || meta?.leftTeam || vsSplit[1] || '';

  const away = siteGame?.away || matchSiteTeamName(rawAway, { siteTeams });
  const home = siteGame?.home || matchSiteTeamName(rawHome, { siteTeams });

  const rawYt = String(
    options.youtubeUrl ?? (report?.game?.youtubeUrl || meta?.youtubeUrl || meta?.youtubeVideoId || '')
  ).trim();
  const youtubeUrl = rawYt ? normalizeYoutubeUrl(rawYt) || rawYt : null;

  const rawTeamVal = String(options.submittedByTeam ?? report?.submittedBy?.team ?? '').trim();
  const submittedTeam = !rawTeamVal
    ? ''
    : /^league$/i.test(rawTeamVal)
    ? 'league'
    : matchSiteTeamName(rawTeamVal, { siteAway: away, siteHome: home, siteTeams });

  const goals = [];
  for (const g of report?.goals || []) {
    if (!g) continue;
    const shotSrc =
      g.shotLocation && Number.isFinite(Number(g.shotLocation.x)) && Number.isFinite(Number(g.shotLocation.y))
        ? g.shotLocation
        : g.shot;
    if (!shotSrc || !Number.isFinite(Number(shotSrc.x)) || !Number.isFinite(Number(shotSrc.y))) continue;

    const passSrc = g.passOrigin !== undefined ? g.passOrigin : g.pass;
    const pass =
      passSrc && Number.isFinite(Number(passSrc.x)) && Number.isFinite(Number(passSrc.y))
        ? {
            x: clampCoord(passSrc.x, -100, 100, 78),
            y: clampCoord(passSrc.y, -42.5, 42.5, 0),
          }
        : null;

    const videoTime =
      g.editedTime !== null && g.editedTime !== undefined && Number.isFinite(Number(g.editedTime))
        ? Math.round(Number(g.editedTime))
        : g.videoTime !== null && g.videoTime !== undefined && Number.isFinite(Number(g.videoTime))
        ? Math.round(Number(g.videoTime))
        : null;

    let goalTeam = matchSiteTeamName(g.team || '', { siteAway: away, siteHome: home, siteTeams });
    if (siteGame && goalTeam !== away && goalTeam !== home) {
      if (g.scoringSide === 'left' && home) goalTeam = home;
      else if (g.scoringSide === 'right' && away) goalTeam = away;
    }

    goals.push({
      period: normalizeV1Period(g.period ?? 1),
      team: goalTeam,
      score: String(g.score || '').trim(),
      videoTime,
      scorer: toV1Player(g.scorer),
      assist1: toV1Player(g.primaryAssist ?? g.assist1),
      assist2: toV1Player(g.secondaryAssist ?? g.assist2),
      shot: {
        x: clampCoord(shotSrc.x, -100, 100, 78),
        y: clampCoord(shotSrc.y, -42.5, 42.5, 0),
      },
      pass,
      verified: Boolean(options.forceVerified ? true : g.verified),
    });
  }

  return {
    schema: 'analytics-v1',
    game: {
      num,
      ttsGameId,
      blackbearId,
      date,
      away,
      home,
      youtubeUrl,
    },
    submittedBy: { team: submittedTeam },
    goals,
  };
}

function resolveJsonPointer(root, ref) {
  if (!ref || typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  let cur = root;
  for (const part of ref.slice(2).split('/')) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur && typeof cur === 'object' && key in cur) cur = cur[key];
    else return null;
  }
  return cur;
}

function matchesJsonType(val, expectedType) {
  switch (expectedType) {
    case 'null':
      return val === null;
    case 'boolean':
      return typeof val === 'boolean';
    case 'string':
      return typeof val === 'string';
    case 'number':
      return typeof val === 'number' && Number.isFinite(val);
    case 'integer':
      return typeof val === 'number' && Number.isInteger(val);
    case 'array':
      return Array.isArray(val);
    case 'object':
      return val !== null && typeof val === 'object' && !Array.isArray(val);
    default:
      return true;
  }
}

function describeJsonValue(val) {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

export function validateAgainstJsonSchema(instance, schema, rootSchema = schema, instancePath = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];

  if (schema.$ref) {
    const target = resolveJsonPointer(rootSchema, schema.$ref);
    if (!target) {
      errors.push(`${instancePath}: unresolved schema $ref "${schema.$ref}"`);
    } else {
      errors.push(...validateAgainstJsonSchema(instance, target, rootSchema, instancePath));
    }
  }

  if ('const' in schema && instance !== schema.const) {
    errors.push(`${instancePath}: expected ${JSON.stringify(schema.const)}, got ${JSON.stringify(instance)}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(instance)) {
    errors.push(
      `${instancePath}: expected one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}, got ${JSON.stringify(instance)}`
    );
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesJsonType(instance, t))) {
      errors.push(`${instancePath}: expected ${allowed.join(' | ')}, got ${describeJsonValue(instance)}`);
      return errors;
    }
  }

  if (typeof instance === 'string' && schema.pattern) {
    if (!new RegExp(schema.pattern).test(instance)) {
      errors.push(`${instancePath}: "${instance}" does not match pattern /${schema.pattern}/`);
    }
  }

  if (typeof instance === 'number' && Number.isFinite(instance)) {
    if (schema.minimum !== undefined && instance < schema.minimum) {
      errors.push(`${instancePath}: ${instance} is less than minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && instance > schema.maximum) {
      errors.push(`${instancePath}: ${instance} exceeds maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(schema.oneOf)) {
    const branchResults = schema.oneOf.map((sub) => validateAgainstJsonSchema(instance, sub, rootSchema, instancePath));
    const passing = branchResults.filter((errs) => errs.length === 0).length;
    if (passing === 0) {
      const bestErrs = branchResults.find((errs) => errs.some((e) => !e.includes('expected null'))) || branchResults[0] || [];
      errors.push(...bestErrs);
    } else if (passing > 1) {
      errors.push(`${instancePath}: matched ${passing} schemas in oneOf (expected exactly 1)`);
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const branchResults = schema.anyOf.map((sub) => validateAgainstJsonSchema(instance, sub, rootSchema, instancePath));
    if (!branchResults.some((errs) => errs.length === 0)) {
      errors.push(...(branchResults[0] || [`${instancePath}: failed anyOf`]));
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      errors.push(...validateAgainstJsonSchema(instance, sub, rootSchema, instancePath));
    }
  }

  if (instance !== null && typeof instance === 'object' && !Array.isArray(instance)) {
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!(reqKey in instance) || instance[reqKey] === undefined) {
          errors.push(`${instancePath}.${reqKey}: missing required property`);
        }
      }
    }
    if (schema.properties && typeof schema.properties === 'object') {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (key in instance && instance[key] !== undefined) {
          errors.push(...validateAgainstJsonSchema(instance[key], propSchema, rootSchema, `${instancePath}.${key}`));
        }
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(instance)) {
        if (!(key in schema.properties)) {
          errors.push(`${instancePath}.${key}: additional property not allowed`);
        }
      }
    }
  }

  if (Array.isArray(instance) && schema.items) {
    for (let i = 0; i < instance.length; i++) {
      errors.push(...validateAgainstJsonSchema(instance[i], schema.items, rootSchema, `${instancePath}[${i}]`));
    }
  }

  return errors;
}

export async function loadAnalyticsV1Schema(
  siteUrl = getSiteUrl(),
  { fetchImpl = globalThis.fetch, preferRemote = true, timeoutMs = 5000 } = {}
) {
  const baseUrl = normalizeSiteUrl(siteUrl);
  if (SCHEMA_CACHE.has(baseUrl)) {
    return SCHEMA_CACHE.get(baseUrl);
  }
  if (preferRemote && fetchImpl) {
    try {
      const res = await fetchImpl(`${baseUrl}formats/analytics-v1.schema.json`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const remoteSchema = await res.json();
        if (remoteSchema && remoteSchema.properties?.schema?.const === 'analytics-v1') {
          SCHEMA_CACHE.set(baseUrl, remoteSchema);
          return remoteSchema;
        }
      }
    } catch {}
  }
  return loadBundledAnalyticsV1Schema();
}

export function validateAnalyticsV1Contract(doc, { schemaObj = null, filename = null } = {}) {
  const schema = schemaObj || loadBundledAnalyticsV1Schema();
  const errors = validateAgainstJsonSchema(doc, schema, schema, '$');

  const away = typeof doc?.game?.away === 'string' ? doc.game.away.trim() : '';
  const home = typeof doc?.game?.home === 'string' ? doc.game.home.trim() : '';
  if (typeof doc?.game?.away === 'string' && !away) {
    errors.push('$.game.away: away team name cannot be empty');
  }
  if (typeof doc?.game?.home === 'string' && !home) {
    errors.push('$.game.home: home team name cannot be empty');
  }

  const subTeam = typeof doc?.submittedBy?.team === 'string' ? doc.submittedBy.team.trim() : '';
  if (typeof doc?.submittedBy?.team === 'string' && !subTeam) {
    const choices = [away, home, 'league'].filter(Boolean).map((t) => `"${t}"`).join(', ');
    errors.push(`$.submittedBy.team: submitting team is required (pass --team <name|league> or select ${choices}).`);
  } else if (subTeam && away && home && subTeam !== away && subTeam !== home && subTeam !== 'league') {
    errors.push(`$.submittedBy.team: "${subTeam}" must be "${away}", "${home}", or "league".`);
  }

  const seenScores = new Set();
  for (let i = 0; i < (Array.isArray(doc?.goals) ? doc.goals.length : 0); i++) {
    const g = doc.goals[i];
    if (!g || typeof g !== 'object') continue;
    if (typeof g.team === 'string') {
      if (!g.team.trim()) {
        errors.push(`$.goals[${i}].team: scoring team cannot be empty`);
      } else if (away && home && g.team !== away && g.team !== home) {
        errors.push(`$.goals[${i}].team: "${g.team}" must match game.away ("${away}") or game.home ("${home}").`);
      }
    }
    if (typeof g.score === 'string' && g.score) {
      if (seenScores.has(g.score)) {
        errors.push(`$.goals[${i}].score: duplicate goal score "${g.score}".`);
      }
      seenScores.add(g.score);
    }
  }

  if (filename) {
    const m = /^(\d+)-([a-z0-9-]+)\.json$/.exec(filename);
    if (!m) {
      errors.push(`filename "${filename}" must be <num>-<slug>.json (lowercase alphanumeric and hyphens).`);
    } else {
      if (Number.isInteger(doc?.game?.num) && Number(m[1]) !== doc.game.num) {
        errors.push(`filename number (${m[1]}) does not match game.num (${doc.game.num}).`);
      }
      const expectedSlug = slugifyTeam(subTeam);
      if (expectedSlug && m[2] !== expectedSlug) {
        errors.push(`filename slug "${m[2]}" does not match submittedBy.team "${subTeam}" (expected "${expectedSlug}").`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateAnalyticsV1(v1, expectedGoalCount = null, { fromSiteGame = false } = {}) {
  const warnings = [];
  if (!v1?.game?.ttsGameId) {
    warnings.push('Missing ttsGameId (pass --tts-game-id <id> or ensure boxscoreUrl is in .meta.json).');
  }
  if (!v1?.submittedBy?.team) {
    warnings.push('submittedBy.team is empty (run "npm run setup" to set TEAM_NAME or pass --team <name|league>).');
  }
  if (!v1?.game?.youtubeUrl) {
    warnings.push('youtubeUrl is empty (pass --youtube <url> or paste it in the UI).');
  }

  if (!fromSiteGame) {
    const checkedTeams = new Set();
    for (const name of [v1?.game?.away, v1?.game?.home, v1?.submittedBy?.team]) {
      if (!name || name === 'league' || checkedTeams.has(name)) continue;
      checkedTeams.add(name);
      if (!LEAGUE_TEAMS.includes(name)) {
        warnings.push(`Non-canonical team name: "${name}".`);
      }
    }
  }

  const goals = Array.isArray(v1?.goals) ? v1.goals : [];
  if (Number.isInteger(expectedGoalCount) && expectedGoalCount > goals.length) {
    warnings.push(`${expectedGoalCount - goals.length} goal(s) omitted because no shot pin was placed.`);
  }
  const unverified = goals.filter((g) => !g?.verified).length;
  if (unverified > 0) {
    warnings.push(`${unverified} goal(s) are marked verified: false (site ignores unverified goals).`);
  }
  return warnings;
}

export function hydrateGoalsFromV1(v1, goalsMeta = []) {
  const v1Goals = Array.isArray(v1?.goals) ? v1.goals : [];
  if (v1Goals.length === 0 || goalsMeta.length === 0) return [];

  const used = new Set();
  const hydratePlayer = (p) =>
    p && (p.name || p.jersey)
      ? {
          name: p.name ? p.name : null,
          jersey: p.jersey ?? null,
          confidence: 'high',
          notes: 'Loaded from analytics-v1',
          rosterMatched: true,
        }
      : null;

  const v1HomeNorm = normalizeLeagueTeamName(v1?.game?.home || '').toLowerCase();
  const v1AwayNorm = normalizeLeagueTeamName(v1?.game?.away || '').toLowerCase();

  const hydrated = [];
  for (let i = 0; i < goalsMeta.length; i++) {
    const gm = goalsMeta[i];
    let matchIdx = v1Goals.findIndex(
      (vg, j) =>
        !used.has(j) &&
        normalizeV1Period(vg.period) === normalizeV1Period(gm.period) &&
        String(vg.score || '').trim() === String(gm.score || '').trim()
    );
    if (matchIdx === -1 && v1Goals.length === goalsMeta.length && !used.has(i)) {
      matchIdx = i;
    }
    if (matchIdx === -1) continue;
    used.add(matchIdx);
    const vg = v1Goals[matchIdx];

    const vgTeamNorm = normalizeLeagueTeamName(vg.team || '').toLowerCase();
    let scoringSide = gm.scoringSide;
    let team = gm.team;
    if (vgTeamNorm) {
      if (v1HomeNorm && vgTeamNorm === v1HomeNorm) {
        scoringSide = 'left';
        team = v1?.game?.home || vg.team || gm.team;
      } else if (v1AwayNorm && vgTeamNorm === v1AwayNorm) {
        scoringSide = 'right';
        team = v1?.game?.away || vg.team || gm.team;
      }
    }

    const shotLocation =
      vg.shot && Number.isFinite(Number(vg.shot.x)) && Number.isFinite(Number(vg.shot.y))
        ? {
            x: clampCoord(vg.shot.x, -100, 100, 78),
            y: clampCoord(vg.shot.y, -42.5, 42.5, 0),
          }
        : null;
    const passOrigin =
      vg.pass && Number.isFinite(Number(vg.pass.x)) && Number.isFinite(Number(vg.pass.y))
        ? {
            x: clampCoord(vg.pass.x, -100, 100, 78),
            y: clampCoord(vg.pass.y, -42.5, 42.5, 0),
          }
        : null;

    const primaryAssist = hydratePlayer(vg.assist1);
    const secondaryAssist = hydratePlayer(vg.assist2);
    const metrics = shotLocation ? computeShotMetrics(shotLocation, 'unknown') : { distanceFt: null, angleDeg: null, xG: null };

    hydrated.push({
      goalNum: gm.goalNum,
      period: gm.period,
      score: gm.score,
      scoringSide,
      team,
      rawTime: gm.rawTime,
      rawTimestamp: gm.rawTimestamp,
      editedTime: vg.videoTime !== null && vg.videoTime !== undefined && Number.isFinite(Number(vg.videoTime)) ? Number(vg.videoTime) : gm.editedTime ?? null,
      editedTimestamp: gm.editedTimestamp || gm.rawTimestamp,
      attackingEnd: scoringSide === 'left' ? 'right' : 'left',
      jerseyColor: '',
      scorer: hydratePlayer(vg.scorer),
      primaryAssist,
      secondaryAssist,
      isUnassisted: !primaryAssist && !secondaryAssist,
      shotType: 'unknown',
      shotZone: shotLocation ? inferShotZone(shotLocation) : 'unknown',
      landmarkReasoning: '',
      shotLocation,
      passOrigin,
      shotDistanceFt: metrics.distanceFt,
      shotAngleDeg: metrics.angleDeg,
      xG: metrics.xG,
      playDescription: '',
      aiMeta: null,
      thumbnailDataUrl: '',
      verified: Boolean(vg.verified),
    });
  }
  return hydrated;
}

export function formatSiteRepoDestination(season, filename) {
  const dir = Number.isInteger(season) ? `seasons/${season}/analytics/` : 'seasons/<season>/analytics/';
  return { dir, path: `${dir}${filename}` };
}

export function resolveAnalyticsV1Path(v1, dir, explicitOut = null) {
  const num = v1?.game?.num;
  const slug = slugifyTeam(v1?.submittedBy?.team);
  if (!Number.isInteger(num) || num < 1 || !slug) {
    const err = new Error(
      `Cannot build <num>-<slug>.json filename (game.num=${num}, submittedBy.team=${JSON.stringify(v1?.submittedBy?.team ?? '')}).`
    );
    err.statusCode = 400;
    throw err;
  }
  const defaultFilename = `${num}-${slug}.json`;

  if (explicitOut) {
    const resolved = path.resolve(explicitOut);
    if (/\.json$/i.test(resolved)) return resolved;
    return path.join(resolved, defaultFilename);
  }
  return path.join(dir, defaultFilename);
}

export function writeAnalyticsV1(outV1Path, v1, { schemaObj = null, checkFilename = true, skipValidation = false } = {}) {
  if (!skipValidation) {
    const check = validateAnalyticsV1Contract(v1, {
      schemaObj,
      filename: checkFilename ? path.basename(outV1Path) : null,
    });
    if (!check.valid) {
      const err = new Error(`analytics-v1 validation failed (nothing written):\n  - ${check.errors.join('\n  - ')}`);
      err.statusCode = 400;
      err.validationErrors = check.errors;
      throw err;
    }
  }
  fs.mkdirSync(path.dirname(outV1Path), { recursive: true });
  fs.writeFileSync(outV1Path, JSON.stringify(v1, null, 2) + '\n', 'utf8');
  return outV1Path;
}

export async function exportAnalyticsV1({
  report,
  meta = {},
  plan = {},
  outDir,
  explicitOut = null,
  siteUrl = getSiteUrl(),
  gameNumOverride = null,
  ttsGameId = null,
  submittedByTeam = '',
  youtubeUrl = undefined,
  forceVerified = false,
  expectedGoalCount = null,
  fetchImpl = globalThis.fetch,
  cachedGames = null,
  schemaObj = null,
} = {}) {
  const tts = extractTtsGameId({ override: ttsGameId, meta, report });
  const bb = extractBlackbearId({ meta, plan, report });
  const rawDate = normalizeIsoDate(report?.game?.date || plan?.date || meta?.date || '');

  const resolved = await resolveSiteGameForExport({
    siteUrl,
    ttsGameId: tts,
    blackbearId: bb,
    gameNumOverride,
    date: rawDate,
    fetchImpl,
    cachedGames,
  });

  const v1 = buildAnalyticsV1(report, {
    meta,
    plan,
    gameNum: resolved.num,
    siteGame: resolved.siteGame,
    siteTeams: resolved.siteTeams,
    submittedByTeam,
    youtubeUrl,
    ttsGameId: tts,
    forceVerified,
  });

  const schema = schemaObj || (await loadAnalyticsV1Schema(siteUrl, { fetchImpl }));
  const hasFilenameParts = Number.isInteger(v1?.game?.num) && v1.game.num >= 1 && Boolean(slugifyTeam(v1?.submittedBy?.team));
  const outV1Path = hasFilenameParts ? resolveAnalyticsV1Path(v1, outDir, explicitOut) : null;
  const checkFilename = Boolean(outV1Path) && !(explicitOut && /\.json$/i.test(explicitOut));

  const check = validateAnalyticsV1Contract(v1, {
    schemaObj: schema,
    filename: checkFilename ? path.basename(outV1Path) : null,
  });
  if (!check.valid) {
    const err = new Error(`analytics-v1 validation failed (nothing written):\n  - ${check.errors.join('\n  - ')}`);
    err.statusCode = 400;
    err.validationErrors = check.errors;
    throw err;
  }

  const finalOutPath = outV1Path || resolveAnalyticsV1Path(v1, outDir, explicitOut);
  writeAnalyticsV1(finalOutPath, v1, { skipValidation: true });

  const warnings = [
    ...resolved.warnings,
    ...validateAnalyticsV1(v1, expectedGoalCount, { fromSiteGame: Boolean(resolved.siteGame) }),
  ];
  const repoDest = formatSiteRepoDestination(resolved.season, path.basename(finalOutPath));
  return {
    v1,
    outV1Path: finalOutPath,
    filename: path.basename(finalOutPath),
    season: resolved.season,
    repoDest: repoDest.path,
    repoDir: repoDest.dir,
    matchedBy: resolved.matchedBy,
    warnings,
  };
}

export function writeAnalyticsReport({
  outJsonPath,
  outHtmlPath,
  stem,
  plan = {},
  meta = {},
  boxscore,
  goals,
  defaultProvider = 'manual',
  youtubeUrl = '',
  submittedByTeam = '',
  forceVerified = false,
}) {
  const validGoals = (goals || [])
    .filter((g) => g && g.shotLocation && Number.isFinite(Number(g.shotLocation.x)) && Number.isFinite(Number(g.shotLocation.y)))
    .map((g) => {
      const shotLocation = {
        x: clampCoord(g.shotLocation.x, -100, 100, 78),
        y: clampCoord(g.shotLocation.y, -42.5, 42.5, 0),
      };
      const passOrigin =
        g.passOrigin && Number.isFinite(Number(g.passOrigin.x)) && Number.isFinite(Number(g.passOrigin.y))
          ? {
              x: clampCoord(g.passOrigin.x, -100, 100, shotLocation.x - 10),
              y: clampCoord(g.passOrigin.y, -42.5, 42.5, shotLocation.y),
            }
          : null;
      const { distanceFt, angleDeg, xG } = computeShotMetrics(shotLocation, g.shotType);
      return {
        ...g,
        shotLocation,
        passOrigin,
        shotZone: g.shotZone && g.shotZone !== 'unknown' ? g.shotZone : inferShotZone(shotLocation),
        shotDistanceFt: distanceFt,
        shotAngleDeg: angleDeg,
        xG,
        isUnassisted: !g.primaryAssist && !g.secondaryAssist,
        verified: Boolean(forceVerified ? true : g.verified),
      };
    });

  const modelsUsed = new Set();
  let promptTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  for (const g of validGoals) {
    if (g.aiMeta?.provider && g.aiMeta?.model) {
      modelsUsed.add(`${g.aiMeta.provider}:${g.aiMeta.model} (${g.aiMeta.inputMode || 'frames'})`);
    }
    promptTokens += Number(g.aiMeta?.usage?.promptTokens) || 0;
    outputTokens += Number(g.aiMeta?.usage?.outputTokens) || 0;
    totalTokens += Number(g.aiMeta?.usage?.totalTokens) || 0;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    game: {
      id: path.basename(stem),
      date: plan.date || meta.date || '',
      teams: plan.teams || meta.teams || `${boxscore.away.teamName} vs ${boxscore.home.teamName}`,
      location: meta.location || '',
      watchUrl: meta.watchUrl || '',
      boxscoreUrl: meta.boxscoreUrl || '',
      youtubeUrl: normalizeYoutubeUrl(youtubeUrl),
    },
    ...(String(submittedByTeam || '').trim() ? { submittedBy: { team: String(submittedByTeam).trim() } } : {}),
    ai: {
      provider: defaultProvider,
      modelsUsed: [...modelsUsed],
      promptTokens,
      outputTokens,
      totalTokens,
    },
    boxscore,
    playerStats: {
      away: aggregateTeamStats(boxscore.away, validGoals.filter((g) => g.scoringSide === 'right')),
      home: aggregateTeamStats(boxscore.home, validGoals.filter((g) => g.scoringSide === 'left')),
    },
    goals: validGoals,
  };

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.writeFileSync(outJsonPath, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(outHtmlPath, buildAnalyticsHtml(report), 'utf8');
  return report;
}

function logV1Warnings(warnings) {
  for (const w of warnings || []) {
    console.warn(`  [warn] ${w}`);
  }
}

export async function createAnalyticsSession({
  videoPath,
  planPath = null,
  metaPath = null,
  outPrefix = null,
  annotationsPath = null,
  siteUrl = getSiteUrl(),
  gameNumOverride = null,
  ttsGameId = null,
  submittedByTeam = null,
  youtubeUrl = null,
  markVerified = false,
  provider = null,
  model = null,
  mode = 'auto',
  reasoning = null,
  timeoutSec = null,
  goalNum = null,
  limit = null,
  keepTemp = false,
  review = false,
  cachedGames = null,
  reportUrlOverride = null,
} = {}) {
  loadEnvFiles();
  const absVideo = path.resolve(videoPath);
  const stem = absVideo.replace(/(\.edited)?\.[^.]+$/, '');
  const resolvedPlanPath = planPath ? path.resolve(planPath) : `${stem}.plan.json`;
  const resolvedMetaPath = metaPath ? path.resolve(metaPath) : `${stem}.meta.json`;
  const boxscoreCachePath = `${stem}.boxscore.json`;

  if (!fs.existsSync(resolvedPlanPath)) {
    throw new Error(
      `Analysis plan not found: ${resolvedPlanPath}\nRun "npm run process -- ${absVideo} --analyze-only" first to generate .plan.json.`
    );
  }

  const plan = JSON.parse(fs.readFileSync(resolvedPlanPath, 'utf8'));
  const meta = loadJsonFileSafe(resolvedMetaPath, {});
  const allConfiguredProviders = readConfiguredProviders();
  let providers = [];
  try {
    providers = loadAiProviders(provider, model);
  } catch (err) {
    console.warn(`Interactive UI opened without AI provider (${err.message}).`);
  }
  const boxscore = await loadOrFetchBoxscore(meta, plan, boxscoreCachePath);

  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');
  const info = probeVideo(ffprobeBin, absVideo);
  const isEditedVideo = isEditedVideoPath(absVideo);
  const videoTimeline = isEditedVideo ? 'edited' : 'raw';
  const duration = isEditedVideo ? info.duration || Number(plan.duration) : Number(plan.duration) || info.duration;

  let goalsToAnalyze = (plan.goals || []).map((g, idx) => ({ goal: g, idx }));
  if (goalNum !== null && goalNum !== undefined) {
    goalsToAnalyze = goalsToAnalyze.filter((entry) => entry.idx + 1 === goalNum);
  } else if (limit !== null && limit !== undefined) {
    goalsToAnalyze = goalsToAnalyze.slice(0, limit);
  }
  if (goalsToAnalyze.length === 0) {
    throw new Error('No goals matched the selection to analyze.');
  }

  const resolvedOutPrefix = outPrefix ? path.resolve(outPrefix) : stem;
  const outJsonPath = `${resolvedOutPrefix}.analytics.json`;
  const outHtmlPath = `${resolvedOutPrefix}.analytics.html`;
  const resolvedAnnPath = annotationsPath ? path.resolve(annotationsPath) : `${resolvedOutPrefix}.annotations.json`;

  const existingAnnPath = fs.existsSync(resolvedAnnPath)
    ? resolvedAnnPath
    : !annotationsPath && fs.existsSync(`${stem}.annotations.json`)
    ? `${stem}.annotations.json`
    : null;
  const rawInitialAnnotations = loadJsonFileSafe(existingAnnPath, {});
  const initialAnnotations = normalizeAnnotationsForTimeline(rawInitialAnnotations, videoTimeline, plan);

  const existingReportPath = fs.existsSync(outJsonPath)
    ? outJsonPath
    : review && fs.existsSync(`${stem}.analytics.json`)
    ? `${stem}.analytics.json`
    : null;
  const initialReport = loadJsonFileSafe(existingReportPath, null);
  const resolvedTtsId = extractTtsGameId({ override: ttsGameId, meta, report: initialReport });
  const bbId = extractBlackbearId({ meta, plan, report: initialReport });
  const rawGameDate = normalizeIsoDate(plan?.date || meta?.date || initialReport?.game?.date || '');

  let prefetchedGamesData = cachedGames || null;
  if (!prefetchedGamesData) {
    try {
      prefetchedGamesData = (await fetchSiteGames(siteUrl, { timeoutMs: 4000 })).data;
    } catch (err) {
      if (!gameNumOverride) {
        console.warn(
          `[warn] Could not fetch ${siteUrl}games.json (${err.message}). Enter Game # in the UI or pass --game-num <n> before exporting v1.`
        );
      }
    }
  }

  let preResolvedGame = null;
  if (prefetchedGamesData || gameNumOverride) {
    try {
      preResolvedGame = await resolveSiteGameForExport({
        siteUrl,
        ttsGameId: resolvedTtsId,
        blackbearId: bbId,
        gameNumOverride,
        date: rawGameDate,
        ...(prefetchedGamesData
          ? { cachedGames: prefetchedGamesData }
          : { fetchImpl: () => Promise.reject(new Error('offline')) }),
      });
    } catch (err) {
      console.warn(`[warn] ${err.message}`);
    }
  }

  const siteTeams = preResolvedGame?.siteTeams || [];
  const canonicalAway = preResolvedGame?.siteGame?.away || matchSiteTeamName(boxscore.away.teamName, { siteTeams });
  const canonicalHome = preResolvedGame?.siteGame?.home || matchSiteTeamName(boxscore.home.teamName, { siteTeams });

  let v1Fallback = null;
  let foundV1Path = null;
  if (!initialReport) {
    const searchDirs = [...new Set([path.dirname(outJsonPath), path.dirname(absVideo)])];
    const v1Candidates = [];
    if (preResolvedGame?.num) {
      const prefTeam = submittedByTeam || getDefaultTeamName();
      const prefSlug = slugifyTeam(prefTeam);
      for (const d of searchDirs) {
        if (prefSlug) v1Candidates.push(path.join(d, `${preResolvedGame.num}-${prefSlug}.json`));
        try {
          const pat = new RegExp(`^${preResolvedGame.num}-[a-z0-9-]+\\.json$`);
          for (const entry of fs.readdirSync(d)) {
            if (pat.test(entry)) v1Candidates.push(path.join(d, entry));
          }
        } catch {}
      }
    }
    if (resolvedTtsId) {
      for (const d of searchDirs) {
        v1Candidates.push(path.join(d, `${resolvedTtsId}.analytics-v1.json`));
      }
    }
    foundV1Path = v1Candidates.find((p) => fs.existsSync(p)) || null;
    if (foundV1Path) {
      v1Fallback = loadJsonFileSafe(foundV1Path, null);
      if (v1Fallback) console.log(`Loaded existing analytics-v1 draft -> ${foundV1Path}`);
    }
  }
  if (review && !initialReport && !v1Fallback) {
    console.warn(`Warning: existing report not found at ${outJsonPath}; starting with empty goal drafts.`);
  }

  const calibrationsPath = path.join(path.dirname(absVideo), 'rink-calibrations.json');
  const arenaKey = (meta.location || 'default').trim().toLowerCase() || 'default';
  const allCalibrations = loadJsonFileSafe(calibrationsPath, {});
  const initialCalibrations = allCalibrations[arenaKey] || {};
  const initialYoutubeUrl = normalizeYoutubeUrl(
    youtubeUrl || meta.youtubeUrl || meta.youtubeVideoId || initialReport?.game?.youtubeUrl || v1Fallback?.game?.youtubeUrl || ''
  );
  const rawInitTeam = String(
    submittedByTeam || initialReport?.submittedBy?.team || v1Fallback?.submittedBy?.team || getDefaultTeamName() || ''
  ).trim();
  const initialSubmittedByTeam = /^league$/i.test(rawInitTeam)
    ? 'league'
    : matchSiteTeamName(rawInitTeam, { siteAway: canonicalAway, siteHome: canonicalHome, siteTeams });

  const goalsMeta = goalsToAnalyze.map(({ goal, idx }) => {
    const period = getGoalPeriod(goal.rawTime, plan.segments);
    const summaryItem = (meta.scoringSummary || [])[idx] || null;
    const isHome = goal.scoringSide === 'left';
    const seekTime = getGoalVideoSeekTime(goal, plan, isEditedVideo);
    return {
      goalNum: idx + 1,
      period,
      score: goal.score,
      scoringSide: goal.scoringSide,
      team: goal.team || (isHome ? boxscore.home.teamName : boxscore.away.teamName),
      rawTime: goal.rawTime,
      rawTimestamp: formatSec(goal.rawTime),
      editedTime: goal.editedTime ?? null,
      editedTimestamp: goal.editedTimestamp || formatSec(goal.editedTime ?? goal.rawTime),
      seekTime,
      seekTimestamp: formatSec(seekTime),
      officialScorer: summaryItem?.scorer || goal.scorer || null,
      officialJersey: summaryItem?.jersey || null,
    };
  });
  const initialGoals = initialReport?.goals || (v1Fallback ? hydrateGoalsFromV1(v1Fallback, goalsMeta) : []);

  const firstP = providers[0];
  const defaultModel = (firstP?.models || DEFAULT_PROVIDER_MODELS[firstP?.provider] || [])[0] || 'auto';
  const aiConfig = {
    enabled: providers.length > 0,
    provider: firstP?.provider || 'none',
    model: defaultModel,
    mode,
    reasoning: reasoning || '',
    availableModels: buildAvailableModelOptions(allConfiguredProviders, firstP?.provider, defaultModel),
  };

  const saveAnnotationsToDisk = async (nextAnn) => {
    const normalized = normalizeAnnotationsForTimeline(nextAnn || {}, videoTimeline, plan);
    fs.mkdirSync(path.dirname(resolvedAnnPath), { recursive: true });
    fs.writeFileSync(resolvedAnnPath, JSON.stringify(normalized, null, 2), 'utf8');
    console.log(`Saved annotations -> ${resolvedAnnPath}`);
  };

  const saveCalibrationToDisk = async ({ arenaKey: k, end, calibration }) => {
    const store = loadJsonFileSafe(calibrationsPath, {});
    if (!store[k] || typeof store[k] !== 'object') store[k] = {};
    if (calibration === null) {
      delete store[k][end];
    } else {
      store[k][end] = calibration;
    }
    fs.mkdirSync(path.dirname(calibrationsPath), { recursive: true });
    fs.writeFileSync(calibrationsPath, JSON.stringify(store, null, 2), 'utf8');
    console.log(`Saved ${k} (${end}) calibration -> ${calibrationsPath}`);
  };

  return {
    videoPath: absVideo,
    videoTimeline,
    duration,
    plan,
    meta,
    boxscore,
    goalsMeta,
    arenaKey,
    initialAnnotations,
    initialCalibrations,
    initialGoals,
    initialYoutubeUrl,
    initialSubmittedByTeam,
    canonicalAway,
    canonicalHome,
    ttsGameId: resolvedTtsId,
    gameNumOverride,
    resolvedGameNum: preResolvedGame?.num ?? null,
    resolvedSeason: preResolvedGame?.season ?? null,
    aiConfig,
    outJsonPath,
    outHtmlPath,
    annotationsPath: resolvedAnnPath,
    calibrationsPath,
    onAnalyzeGoal: async (targetGoalNum, annotation, aiOverride = null) => {
      const targetItem = goalsToAnalyze.find((x) => x.idx + 1 === Number(targetGoalNum));
      if (!targetItem) throw new Error(`Goal ${targetGoalNum} is not in the active goal list.`);
      let callProviders = providers;
      let callArgs = { mode, reasoning, timeoutSec, v1Only: false };
      if (aiOverride?.provider && aiOverride?.model) {
        const matchedP =
          allConfiguredProviders.find((p) => p.provider === aiOverride.provider) ||
          providers.find((p) => p.provider === aiOverride.provider);
        if (matchedP) {
          callProviders = [{ ...matchedP, models: [aiOverride.model] }];
        }
        callArgs = {
          ...callArgs,
          mode: aiOverride.mode || mode,
          reasoning: 'reasoning' in aiOverride ? aiOverride.reasoning : reasoning,
        };
      }
      const tempDir = path.join(path.dirname(absVideo), `.tmp-analytics-ui-${Date.now()}`);
      try {
        return await analyzeSingleGoal({
          goal: targetItem.goal,
          idx: targetItem.idx,
          plan,
          meta,
          boxscore,
          providers: callProviders,
          ffmpegBin,
          videoPath: absVideo,
          duration,
          tempDir,
          args: callArgs,
          annotation,
          isEditedVideo,
        });
      } finally {
        if (!keepTemp && fs.existsSync(tempDir)) {
          fs.rmSync(tempDir, { recursive: true, force: true });
        }
      }
    },
    onSaveAnnotations: saveAnnotationsToDisk,
    onSaveCalibration: saveCalibrationToDisk,
    onExportV1: async ({ goals, youtubeUrl: uiYt, submittedByTeam: uiTeam, gameNum }) => {
      const resolvedYt = uiYt !== undefined ? uiYt : initialYoutubeUrl;
      const resolvedTeam = String(uiTeam ?? initialSubmittedByTeam).trim();
      const effectiveGameNum = gameNum !== undefined && gameNum !== null && String(gameNum).trim() !== '' ? gameNum : gameNumOverride;
      const res = await exportAnalyticsV1({
        report: {
          game: {
            id: path.basename(stem),
            date: plan.date || meta.date || '',
            teams: plan.teams || meta.teams || `${boxscore.away.teamName} vs ${boxscore.home.teamName}`,
            watchUrl: meta.watchUrl || '',
            boxscoreUrl: meta.boxscoreUrl || '',
            youtubeUrl: resolvedYt,
          },
          boxscore,
          goals,
        },
        meta,
        plan,
        outDir: path.dirname(outJsonPath),
        siteUrl,
        gameNumOverride: effectiveGameNum,
        ttsGameId: resolvedTtsId,
        submittedByTeam: resolvedTeam,
        youtubeUrl: resolvedYt,
        forceVerified: markVerified,
        expectedGoalCount: goalsMeta.length,
        cachedGames: prefetchedGamesData || null,
      });
      console.log(`Saved analytics-v1 -> ${res.outV1Path}`);
      console.log(`Destination in site repo: ${res.repoDest} (copy into ${res.repoDir})`);
      logV1Warnings(res.warnings);
      return {
        filename: res.filename,
        outV1Path: res.outV1Path,
        repoDest: res.repoDest,
        repoDir: res.repoDir,
        season: res.season,
        data: res.v1,
        warnings: res.warnings,
      };
    },
    onSaveFinal: async ({ annotations, goals, youtubeUrl: uiYt, submittedByTeam: uiTeam, gameNum }) => {
      const normAnnotations = normalizeAnnotationsForTimeline(annotations || {}, videoTimeline, plan);
      await saveAnnotationsToDisk(normAnnotations);
      const thumbTempDir = path.join(path.dirname(absVideo), `.tmp-analytics-thumbs-${Date.now()}`);
      let enrichedGoals = [];
      try {
        enrichedGoals = await runWithConcurrency(goals || [], 4, async (g) => {
          if (!g || !g.shotLocation || !Number.isFinite(Number(g.shotLocation.x)) || !Number.isFinite(Number(g.shotLocation.y))) {
            return g;
          }
          const ann = normAnnotations?.[String(g.goalNum)] || {};
          const defaultSeek = getGoalVideoSeekTime(g, plan, isEditedVideo);
          const desiredTime = Number.isFinite(Number(ann.shotTime)) ? Number(ann.shotTime) : Math.max(0, defaultSeek - 1);
          const needsThumb =
            !g.thumbnailDataUrl ||
            (Number.isFinite(Number(ann.shotTime)) && Math.abs(desiredTime - Number(g.thumbTime ?? -1)) >= 0.25);
          if (needsThumb) {
            const dataUrl = await extractThumbnailDataUrl(
              ffmpegBin,
              absVideo,
              desiredTime,
              duration,
              thumbTempDir,
              `g${g.goalNum}_thumb.jpg`
            );
            return {
              ...g,
              thumbnailDataUrl: dataUrl || g.thumbnailDataUrl || '',
              thumbTime: desiredTime,
            };
          }
          return g;
        });
      } finally {
        if (!keepTemp && fs.existsSync(thumbTempDir)) {
          fs.rmSync(thumbTempDir, { recursive: true, force: true });
        }
      }
      const resolvedYt = uiYt !== undefined ? uiYt : initialYoutubeUrl;
      const resolvedTeam = String(uiTeam ?? initialSubmittedByTeam).trim();
      const effectiveGameNum = gameNum !== undefined && gameNum !== null && String(gameNum).trim() !== '' ? gameNum : gameNumOverride;
      const savedReport = writeAnalyticsReport({
        outJsonPath,
        outHtmlPath,
        stem,
        plan,
        meta,
        boxscore,
        goals: enrichedGoals,
        defaultProvider: provider || providers[0]?.provider || 'manual',
        youtubeUrl: resolvedYt,
        submittedByTeam: resolvedTeam,
        forceVerified: markVerified,
      });
      console.log(`Saved analytics JSON -> ${outJsonPath}`);
      console.log(`Saved analytics HTML -> ${outHtmlPath}`);

      let outV1Path = '';
      let repoDest = '';
      let warnings = [];
      try {
        const v1Res = await exportAnalyticsV1({
          report: savedReport,
          meta,
          plan,
          outDir: path.dirname(outJsonPath),
          siteUrl,
          gameNumOverride: effectiveGameNum,
          ttsGameId: resolvedTtsId,
          submittedByTeam: resolvedTeam,
          youtubeUrl: resolvedYt,
          forceVerified: markVerified,
          expectedGoalCount: goalsMeta.length,
          cachedGames: prefetchedGamesData || null,
        });
        outV1Path = v1Res.outV1Path;
        repoDest = v1Res.repoDest;
        warnings = v1Res.warnings;
        console.log(`Saved analytics-v1 -> ${outV1Path}`);
        console.log(`Destination in site repo: ${repoDest} (copy into ${v1Res.repoDir})`);
      } catch (err) {
        const singleLineErr = String(err.message || err).replace(/\s*\n\s*/g, '; ');
        warnings.push(`analytics-v1 not written: ${singleLineErr}`);
      }
      logV1Warnings(warnings);
      return {
        outJsonPath,
        outHtmlPath,
        outV1Path,
        repoDest,
        reportUrl: reportUrlOverride || `file:///${outHtmlPath.replace(/\\/g, '/')}`,
        includedGoals: savedReport.goals.length,
        skippedGoals: Math.max(0, (goals || []).length - savedReport.goals.length),
        warnings,
      };
    },
  };
}

async function main() {
  loadEnvFiles();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE_TEXT);
    return;
  }
  const siteUrl = getSiteUrl(args.siteUrl);
  if (args.exportV1Path) {
    const srcPath = path.resolve(args.exportV1Path);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Analytics JSON file not found: ${srcPath}`);
    }
    const srcReport = JSON.parse(fs.readFileSync(srcPath, 'utf8'));
    const guessBbId = extractBlackbearId({ report: srcReport });
    const siblingMeta = guessBbId ? path.join(path.dirname(srcPath), `${guessBbId}.meta.json`) : null;
    const meta = loadJsonFileSafe(
      args.metaPath ? path.resolve(args.metaPath) : siblingMeta,
      {}
    );
    const res = await exportAnalyticsV1({
      report: srcReport,
      meta,
      outDir: path.dirname(srcPath),
      explicitOut: args.outPrefix,
      siteUrl,
      gameNumOverride: args.gameNum,
      ttsGameId: args.ttsGameId,
      submittedByTeam: args.submittedByTeam || srcReport?.submittedBy?.team || getDefaultTeamName(),
      youtubeUrl: args.youtubeUrl ?? undefined,
      forceVerified: args.markVerified,
    });
    const verifiedCount = res.v1.goals.filter((g) => g.verified).length;
    const size = fs.statSync(res.outV1Path).size;
    console.log(
      `Saved analytics-v1 (${res.v1.goals.length} goals, ${verifiedCount} verified, ${(size / 1024).toFixed(1)} KB) -> ${res.outV1Path}`
    );
    console.log(`Destination in site repo: ${res.repoDest} (copy into ${res.repoDir})`);
    logV1Warnings(res.warnings);
    return;
  }
  const videoPath = resolveVideoInput(args.target);
  const stem = videoPath.replace(/(\.edited)?\.[^.]+$/, '');
  const planPath = args.planPath ? path.resolve(args.planPath) : `${stem}.plan.json`;
  const metaPath = args.metaPath ? path.resolve(args.metaPath) : `${stem}.meta.json`;
  const boxscoreCachePath = `${stem}.boxscore.json`;

  if (!fs.existsSync(planPath)) {
    throw new Error(
      `Analysis plan not found: ${planPath}\nRun "npm run process -- ${videoPath} --analyze-only" first to generate .plan.json.`
    );
  }

  const openBoardUiWithoutAi = !args.validate && !args.review && !args.v1Only && !args.provider && readConfiguredProviders().length === 0;
  if (args.validate || args.review || openBoardUiWithoutAi) {
    if (openBoardUiWithoutAi) {
      console.log('No AI credentials configured -> opening board-first Goal Analytics UI...');
    }
    const session = await createAnalyticsSession({
      videoPath,
      planPath: args.planPath,
      metaPath: args.metaPath,
      outPrefix: args.outPrefix,
      annotationsPath: args.annotationsPath,
      siteUrl,
      gameNumOverride: args.gameNum,
      ttsGameId: args.ttsGameId,
      submittedByTeam: args.submittedByTeam,
      youtubeUrl: args.youtubeUrl,
      markVerified: args.markVerified,
      provider: args.provider,
      model: args.model,
      mode: args.mode,
      reasoning: args.reasoning,
      timeoutSec: args.timeoutSec,
      goalNum: args.goalNum,
      limit: args.limit,
      keepTemp: args.keepTemp,
      review: args.review,
    });
    const ui = await startAnalyticsUiServer({ ...session, openInBrowser: true });
    await ui.done;
    return;
  }

  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const meta = loadJsonFileSafe(metaPath, {});
  const providers = loadAiProviders(args.provider, args.model);
  const boxscore = await loadOrFetchBoxscore(meta, plan, boxscoreCachePath);

  const ffmpegBin = resolveBinary('ffmpeg');
  const ffprobeBin = resolveBinary('ffprobe');
  const info = probeVideo(ffprobeBin, videoPath);
  const isEditedVideo = isEditedVideoPath(videoPath);
  const videoTimeline = isEditedVideo ? 'edited' : 'raw';
  const duration = isEditedVideo ? info.duration || Number(plan.duration) : Number(plan.duration) || info.duration;

  let goalsToAnalyze = (plan.goals || []).map((g, idx) => ({ goal: g, idx }));
  if (args.goalNum !== null) {
    goalsToAnalyze = goalsToAnalyze.filter((entry) => entry.idx + 1 === args.goalNum);
  } else if (args.limit !== null) {
    goalsToAnalyze = goalsToAnalyze.slice(0, args.limit);
  }

  if (goalsToAnalyze.length === 0) {
    throw new Error('No goals matched the selection to analyze.');
  }

  const outPrefix = args.outPrefix ? path.resolve(args.outPrefix) : stem;
  const outJsonPath = `${outPrefix}.analytics.json`;
  const outHtmlPath = `${outPrefix}.analytics.html`;

  let v1PreResolved = null;
  if (args.v1Only) {
    v1PreResolved = await resolveSiteGameForExport({
      siteUrl,
      ttsGameId: extractTtsGameId({ override: args.ttsGameId, meta }),
      blackbearId: extractBlackbearId({ meta, plan, report: { game: { id: path.basename(stem) } } }),
      gameNumOverride: args.gameNum,
      date: normalizeIsoDate(plan.date || meta.date || ''),
    });
  }

  const rawAnnotationsMap = args.annotationsPath ? loadJsonFileSafe(path.resolve(args.annotationsPath), {}) : {};
  const annotationsMap = normalizeAnnotationsForTimeline(rawAnnotationsMap, videoTimeline, plan);
  const tempDir = path.join(path.dirname(videoPath), `.tmp-analytics-${Date.now()}`);
  let analyzedGoals = [];

  try {
    console.log(
      `\nAnalyzing ${goalsToAnalyze.length} goal(s) from ${path.basename(videoPath)} (preferred mode: ${args.mode}, concurrency: ${args.concurrency || 3})...`
    );

    analyzedGoals = await runWithConcurrency(goalsToAnalyze, args.concurrency || 3, async ({ goal, idx }) => {
      const annotation = annotationsMap[String(idx + 1)] || null;
      return analyzeSingleGoal({
        goal,
        idx,
        plan,
        meta,
        boxscore,
        providers,
        ffmpegBin,
        videoPath,
        duration,
        tempDir,
        args,
        annotation,
        isEditedVideo,
      });
    });
  } finally {
    if (!args.keepTemp && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  const resolvedYt = args.youtubeUrl || meta.youtubeUrl || meta.youtubeVideoId || '';
  const resolvedTeam = args.submittedByTeam || getDefaultTeamName();
  const headlessReportInput = {
    game: {
      id: path.basename(stem),
      date: plan.date || meta.date || '',
      teams: plan.teams || meta.teams || `${boxscore.away.teamName} vs ${boxscore.home.teamName}`,
      watchUrl: meta.watchUrl || '',
      boxscoreUrl: meta.boxscoreUrl || '',
      youtubeUrl: resolvedYt,
    },
    boxscore,
    goals: analyzedGoals,
  };

  if (args.v1Only) {
    const v1Res = await exportAnalyticsV1({
      report: headlessReportInput,
      meta,
      plan,
      outDir: path.dirname(outJsonPath),
      explicitOut: args.outPrefix,
      siteUrl,
      gameNumOverride: args.gameNum,
      ttsGameId: args.ttsGameId,
      submittedByTeam: resolvedTeam,
      youtubeUrl: resolvedYt,
      forceVerified: args.markVerified,
      expectedGoalCount: goalsToAnalyze.length,
      cachedGames: v1PreResolved?.gamesData || null,
    });
    console.log(`\nSaved analytics-v1 -> ${v1Res.outV1Path}`);
    console.log(`Destination in site repo: ${v1Res.repoDest} (copy into ${v1Res.repoDir})`);
    logV1Warnings(v1Res.warnings);
    const totalTokens = analyzedGoals.reduce((s, g) => s + (Number(g.aiMeta?.usage?.totalTokens) || 0), 0);
    const promptTokens = analyzedGoals.reduce((s, g) => s + (Number(g.aiMeta?.usage?.promptTokens) || 0), 0);
    const outputTokens = analyzedGoals.reduce((s, g) => s + (Number(g.aiMeta?.usage?.outputTokens) || 0), 0);
    console.log(
      `Total AI tokens: in=${promptTokens.toLocaleString()}, out=${outputTokens.toLocaleString()}, total=${totalTokens.toLocaleString()}`
    );
    return;
  }

  const report = writeAnalyticsReport({
    outJsonPath,
    outHtmlPath,
    stem,
    plan,
    meta,
    boxscore,
    goals: analyzedGoals,
    defaultProvider: args.provider || providers[0]?.provider || 'auto',
    youtubeUrl: resolvedYt,
    submittedByTeam: resolvedTeam,
    forceVerified: args.markVerified,
  });

  console.log(`\nSaved analytics JSON -> ${outJsonPath}`);
  console.log(`Saved analytics HTML -> ${outHtmlPath}`);
  try {
    const v1Res = await exportAnalyticsV1({
      report,
      meta,
      plan,
      outDir: path.dirname(outJsonPath),
      siteUrl,
      gameNumOverride: args.gameNum,
      ttsGameId: args.ttsGameId,
      submittedByTeam: resolvedTeam,
      youtubeUrl: resolvedYt,
      forceVerified: args.markVerified,
      expectedGoalCount: goalsToAnalyze.length,
    });
    console.log(`Saved analytics-v1 -> ${v1Res.outV1Path}`);
    console.log(`Destination in site repo: ${v1Res.repoDest} (copy into ${v1Res.repoDir})`);
    logV1Warnings(v1Res.warnings);
  } catch (err) {
    console.warn(`  [warn] Skipped analytics-v1 export: ${err.message}`);
  }
  console.log(
    `Total AI tokens: in=${report.ai.promptTokens.toLocaleString()}, out=${report.ai.outputTokens.toLocaleString()}, total=${report.ai.totalTokens.toLocaleString()}`
  );

  if (args.open) {
    openBrowser(pathToFileURL(outHtmlPath).href);
  }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCliEntry) {
  main().catch((err) => {
    console.error(sanitizeErrorText(err.message || err));
    process.exit(1);
  });
}
