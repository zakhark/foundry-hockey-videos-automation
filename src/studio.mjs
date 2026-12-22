import { listenForBrowser } from './local-http.mjs';
import fs from 'node:fs';
import { openLibraryCache } from './library-cache.mjs';
import path from 'node:path';
import { BlackBearSyncError, syncBlackBear } from './blackbear-games.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SITE_URL,
  createAnalyticsSession,
  exportAnalyticsV1,
  extractYoutubeVideoId,
  fetchSiteGames,
  getSiteUrl,
  loadEnvFiles,
  mapRawTimeToEdited,
  normalizeSiteUrl,
  normalizeYoutubeUrl,
} from './analytics.mjs';
import { createAnalyticsUiHandler } from './analytics-ui.mjs';
import {
  buildReviewHtml,
  closeVideoStreamsForPath,
  openBrowser,
  openFolderInOs,
  pickFolderInOs,
  revealFileInFolder,
  streamVideoWithRanges,
  validateProcessGoals,
  validateProcessSegments,
  validateUploadChapters,
} from './review-ui.mjs';
import {
  APP_ROOT_DIR,
  SRC_DIR,
  getAppVersion,
  getDataDir,
  getDefaultVideosDir,
  getRuntimeFilePath,
  getVideosDir,
  isPackagedApp,
} from './paths.mjs';
import {
  checkForUpdates,
  downloadAndVerifyUpdate,
  launchWindowsInstallerUpdate,
} from './updater.mjs';
import {
  LEAGUE_TEAMS,
  collectSetupStatus,
  mergeAiProviders,
  resolveTeamSelection,
  resolveUserPath,
  upsertEnvVars,
} from './setup.mjs';
import {
  JobManager,
  extractWatchId,
  generateChaptersFromPlan,
  parseChaptersText,
  scanGames,
  scanSingleGame,
} from './studio-jobs.mjs';
import { buildStudioHtml } from './studio-ui.mjs';
import { readConfiguredAiProviders } from './ai-providers.mjs';
import { tryResolveBinary } from './ffmpeg.mjs';
import {
  buildInitialHighlightsProject,
  estimateHighlights,
  designHockeyBroadcastVoices,
  prepareHighlightHorn,
  fetchLeagueStandingsContext,
  generateCommentaryScript,
  loadSavedHockeyVoices,
  normalizeHighlightSettings,
  rewriteCommentarySegment,
  syncMomentsFromPlan,
  synthesizeCommentarySegment,
} from './highlights.mjs';
import { normalizeReplayFraming, writeFileAtomically } from './highlight-production.mjs';
import { scanHighlightAudio } from './highlight-suggestions.mjs';
import { buildHighlightsHtml } from './highlights-ui.mjs';

const ROOT_DIR = APP_ROOT_DIR;
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const GAME_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const V1_FILENAME_RE = /^\d+-[a-z0-9-]+\.json$/i;
const GUIDE_ASSET_RE = /^[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|svg)$/i;
const GUIDE_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const PRIVACY_VALUES = new Set(['public', 'private', 'unlisted']);

function printHelp() {
  console.log(`Foundry Hockey Video Studio (local web UI)

Usage:
  npm start [-- --port <n>] [--no-open] [--site-url <url>]
  node src/studio.mjs [options]

Options:
  --port <n>        TCP port to listen on (default: 3470, or 0 for random free port)
  --no-open         Do not automatically open the browser
  --site-url <url>  Override league site URL (defaults to SITE_URL or league site)
  -h, --help        Show this help message
`);
}

function parseArgs(argv) {
  const args = {
    port: 3470,
    explicitPort: false,
    openInBrowser: true,
    siteUrl: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      args.help = true;
    } else if (a === '--no-open') {
      args.openInBrowser = false;
    } else if (a === '--port' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        throw new Error(`Invalid --port value: ${argv[i]}`);
      }
      args.port = n;
      args.explicitPort = true;
    } else if (a === '--site-url' && argv[i + 1]) {
      args.siteUrl = argv[++i];
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return args;
}

function readJsonSafe(filePath, fallback = null) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(text);
}

// Only Studio's UUID-named outputs qualify. Older releases omitted the owner PID.
function cleanAbandonedRenders(dir) {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const pattern =
    /^\.tmp-(?:render|highlights-render|short)-(?:pid([1-9][0-9]{0,9})\.)?[A-Za-z0-9_-]{1,128}-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(?:mp4|chapters\.txt|project\.json)$/;
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    const match = pattern.exec(name);
    if (!match) continue;
    const file = path.join(dir, name);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.mtimeMs >= cutoff) continue;
      if (match[1]) {
        try { process.kill(Number(match[1]), 0); continue; }
        catch (err) { if (err.code !== 'ESRCH') continue; }
      }
      fs.unlinkSync(file);
    } catch {
      // Locked or inaccessible files can be retried at the next startup.
    }
  }
}

function isValidGameId(id) {
  return typeof id === 'string' && GAME_ID_RE.test(id);
}

async function readStudioJsonBody(req, res, expectedHost, studioToken) {
  const expectedOrigin = `http://${expectedHost}`;
  if (req.headers.origin && req.headers.origin !== expectedOrigin) {
    sendJson(res, 403, { error: 'Forbidden origin' });
    return null;
  }
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    sendJson(res, 415, { error: 'Content-Type must be application/json' });
    return null;
  }
  if (req.headers['x-studio-token'] !== studioToken) {
    sendJson(res, 403, { error: 'Invalid studio token' });
    return null;
  }

  return new Promise((resolve) => {
    const chunks = [];
    let bodyBytes = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      bodyBytes += chunk.length;
      if (bodyBytes > MAX_JSON_BODY_BYTES) {
        aborted = true;
        sendJson(res, 413, { error: 'Request body too large' });
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8') || '{}';
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'Request JSON must be an object' });
          resolve(null);
          return;
        }
        resolve(parsed);
      } catch (err) {
        sendJson(res, 400, { error: `Invalid JSON: ${err.message}` });
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function buildSuggestedTitle(summary, meta, plan) {
  const dateStr = summary?.date || plan?.date || meta?.date || '';
  const teamsStr = summary?.teams || plan?.teams || meta?.teams || `Game ${summary?.id || ''}`;
  return [dateStr, teamsStr].filter(Boolean).join(' - ');
}

function buildSuggestedHighlightsTitle(summary, meta, plan) {
  const base = buildSuggestedTitle(summary, meta, plan);
  if (!base) return '[Highlights]';
  return /^\[Highlights\]\b/i.test(base) ? base : `[Highlights] ${base}`;
}

function getFileSig(filePath) {
  try {
    const st = fs.statSync(filePath);
    return `1:${st.size}:${st.mtimeMs}`;
  } catch {
    return '0';
  }
}

function buildUpdatedUploadSettings(existingSettings = {}, body = {}) {
  const prev = existingSettings && typeof existingSettings === 'object' ? existingSettings : {};
  const rawPriv =
    body.privacy !== undefined
      ? String(body.privacy || '').toLowerCase()
      : String(prev.privacy || '').toLowerCase();
  const privacy = PRIVACY_VALUES.has(rawPriv) ? rawPriv : 'unlisted';
  return {
    title: typeof body.title === 'string' ? body.title.trim() : (typeof prev.title === 'string' ? prev.title : ''),
    privacy,
    extraDescription:
      typeof body.extraDescription === 'string'
        ? body.extraDescription.trim()
        : (typeof prev.extraDescription === 'string' ? prev.extraDescription : ''),
  };
}

export async function checkRunningStudio(
  runtimeFilePath,
  { fetchImpl = fetch, timeoutMs = 800 } = {}
) {
  if (!runtimeFilePath || !fs.existsSync(runtimeFilePath)) {
    return { running: false, url: null };
  }
  const raw = readJsonSafe(runtimeFilePath, null);
  const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url)) {
    return { running: false, url: null };
  }
  const normalizedUrl = url.endsWith('/') ? url : `${url}/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || 800));
  timer.unref?.();
  try {
    const res = await fetchImpl(`${normalizedUrl}api/state`, { signal: controller.signal });
    if (res.ok) {
      return { running: true, url: normalizedUrl };
    }
    return { running: false, url: null };
  } catch {
    return { running: false, url: null };
  } finally {
    clearTimeout(timer);
  }
}

function normalizePathKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function replaceFileSafely(
  stagingPath,
  destPath,
  {
    fsPromises = fs.promises,
    closeStreams = closeVideoStreamsForPath,
    retryDelays = [100, 150, 200, 300, 400, 500, 600, 800],
  } = {}
) {
  await closeStreams(destPath);
  let lastErr = null;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      await fsPromises.rename(stagingPath, destPath);
      return;
    } catch (err) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) throw err;
      lastErr = err;
      if (attempt < retryDelays.length) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        await closeStreams(destPath);
      }
    }
  }

  throw new Error(
    `Could not overwrite ${path.basename(destPath)} because another app or browser tab has it open. Close any video player using this file and try again. (${lastErr?.code || 'LOCKED'})`
  );
}

export async function startStudioServer({
  port = 3470,
  explicitPort = false,
  host = '127.0.0.1',
  rootDir = getDataDir(),
  downloadsDir = null,
  siteUrl = null,
  openInBrowser = true,
  fetchImpl = fetch,
  revealFileImpl = revealFileInFolder,
  openFolderImpl = openFolderInOs,
  pickFolderImpl = pickFolderInOs,
  syncBlackBearImpl = syncBlackBear,
  jobManager = new JobManager(),
  runtimeFilePath = getRuntimeFilePath(),
  emitReadyLine = false,
  checkUpdates = false,
  idleTimeoutMs = 0,
  onStatus = null,
  onNotify = null,
  onVideosDir = null,
  onUpdateReady = null,
  updateChecker = checkForUpdates,
  updateDownloader = downloadAndVerifyUpdate,
  updateLauncher = launchWindowsInstallerUpdate,
  onShutdown = null,
  onUpdateShutdown = null,
} = {}) {
  const defaultDataDir = getDataDir();
  if (rootDir === defaultDataDir) {
    loadEnvFiles(rootDir);
  }
  const defaultDownloadsDir = getDefaultVideosDir(rootDir);
  let currentDownloadsDir = downloadsDir ? path.resolve(downloadsDir) : getVideosDir(rootDir);

  cleanAbandonedRenders(currentDownloadsDir);
  const studioToken = crypto.randomBytes(16).toString('hex');
  const initialSetup = collectSetupStatus(rootDir);
  let currentSiteUrl = normalizeSiteUrl(siteUrl || initialSetup.envFile?.siteUrl || getSiteUrl());
  let siteGamesData = null;
  let library = openLibraryCache(rootDir, currentSiteUrl);
  let lastAutoAttempt = 0;
  let syncingBlackBear = false;
  let backgroundSync = null;
  // Only the library needs the combined listing. Stats still use the original league IDs.
  const libraryCatalog = () => {
    const blackBearGames = library.blackbear?.games || [];
    const listing = siteGamesData || library.league;
    const league = listing?.games || [];
    const known = new Set(league.map(g => Number(g?.blackbearId)));
    const extra = blackBearGames.filter(g => !known.has(g.blackbearId));
    return { schema: 'games-v1', season: listing?.season ?? 0, games: [...league, ...extra] };
  };
  let siteGamesError = '';
  const updateState = {
    status: 'idle',
    info: null,
    progress: null,
    error: '',
  };

  const sseClients = new Set();
  const presenceClients = new Set();
  const connectedTabs = new Set();
  const analyticsHandlers = new Map();
  const replacingVideoPaths = new Set();
  let idleTimer = null;
  let listeningPort = 0;
  let closing = false;
  let folderPickerOpen = false;
  let server;

  const resolveGuideFile = (...parts) => {
    const customPath = path.join(rootDir, 'docs', ...parts);
    if (fs.existsSync(customPath)) return customPath;
    const bundledPath = path.join(ROOT_DIR, 'docs', ...parts);
    if (fs.existsSync(bundledPath)) return bundledPath;
    return null;
  };

  // Drafts belong to one recording and analysis. Never apply edits from an older cut plan.
  function reviewState(p) {
    const base = crypto.createHash('sha256')
      .update(JSON.stringify([p.rawPath, getFileSig(p.rawPath), getFileSig(p.planPath)]))
      .digest('hex');
    const stored = readJsonSafe(p.draftPath, null);
    const draft = stored?.base === base && Array.isArray(stored.segments) && Array.isArray(stored.goals)
      ? stored : null;
    return { base, draft, staleDraft: !draft && fs.existsSync(p.draftPath) };
  }

  const gamePaths = (id) => ({
    rawPath: path.join(currentDownloadsDir, `${id}.mp4`),
    editedPath: path.join(currentDownloadsDir, `${id}.edited.mp4`),
    metaPath: path.join(currentDownloadsDir, `${id}.meta.json`),
    draftPath: path.join(currentDownloadsDir, `${id}.review-draft.json`),
    planPath: path.join(currentDownloadsDir, `${id}.plan.json`),
    chaptersPath: path.join(currentDownloadsDir, `${id}.chapters.txt`),
    annotationsPath: path.join(currentDownloadsDir, `${id}.annotations.json`),
    analyticsJsonPath: path.join(currentDownloadsDir, `${id}.analytics.json`),
    analyticsHtmlPath: path.join(currentDownloadsDir, `${id}.analytics.html`),
    boxscorePath: path.join(currentDownloadsDir, `${id}.boxscore.json`),
    highlightsJsonPath: path.join(currentDownloadsDir, `${id}.highlights.json`),
    highlightsVideoPath: path.join(currentDownloadsDir, `${id}.highlights.mp4`),
    highlightsChaptersPath: path.join(currentDownloadsDir, `${id}.highlights.chapters.txt`),
  });

  const listHighlightShorts = (id) => {
    if (!currentDownloadsDir || !fs.existsSync(currentDownloadsDir)) return [];
    const prefix = `${id}.short-`;
    const shorts = [];
    for (const entry of fs.readdirSync(currentDownloadsDir)) {
      if (!entry.startsWith(prefix) || !entry.endsWith('.mp4')) continue;
      if (!/^[A-Za-z0-9_-]+\.short-([A-Za-z0-9_-]+)\.mp4$/.test(entry)) continue;
      const momentId = entry.slice(prefix.length, -4);
      const fullPath = path.join(currentDownloadsDir, entry);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        shorts.push({
          filename: entry,
          momentId,
          sizeMb: Number((st.size / (1024 * 1024)).toFixed(1)),
          mtimeMs: Math.round(st.mtimeMs),
          url: `/api/games/${encodeURIComponent(id)}/highlights/short/${encodeURIComponent(entry)}`,
        });
      } catch {}
    }
    return shorts.sort((a, b) => b.mtimeMs - a.mtimeMs);
  };

  const loadOrInitHighlightsProject = (id) => {
    const p = gamePaths(id);
    const plan = readJsonSafe(p.planPath, null);
    if (!plan) return null;
    const meta = readJsonSafe(p.metaPath, null);
    const boxscore = readJsonSafe(p.boxscorePath, null);
    const existing = readJsonSafe(p.highlightsJsonPath, null);
    const setup = collectSetupStatus(rootDir);
    const teamOverride = setup?.envFile?.teamName || '';
    const project = existing
      ? syncMomentsFromPlan({ ...existing, gameId: id }, plan, meta, boxscore)
      : buildInitialHighlightsProject({ id, plan, meta, boxscore, teamOverride });
    return { p, plan, meta, boxscore, project };
  };

  const mergeHighlightsProjectUpdate = (baseProject, incoming) => {
    if (!incoming || typeof incoming !== 'object') return baseProject;
    return {
      ...baseProject,
      ...(typeof incoming.ourTeam === 'string' ? { ourTeam: incoming.ourTeam.trim() } : {}),
      ...(typeof incoming.introContext === 'string' ? { introContext: incoming.introContext } : {}),
      settings: normalizeHighlightSettings(incoming.settings ?? baseProject.settings),
      ...(Array.isArray(incoming.moments) ? {
        moments: incoming.moments.filter(m => m && typeof m === 'object' && !Array.isArray(m)).map(normalizeReplayFraming),
      } : {}),
      ...(incoming.script && typeof incoming.script === 'object' ? { script: incoming.script } : {}),
      updatedAt: new Date().toISOString(),
    };
  };

  const getAnalyticsSignature = (id) => {
    const p = gamePaths(id);
    return [
      getFileSig(p.planPath),
      getFileSig(p.editedPath),
      getFileSig(p.rawPath),
      getFileSig(p.metaPath),
      getFileSig(p.annotationsPath),
      getFileSig(p.analyticsJsonPath),
      getFileSig(path.join(rootDir, '.env')),
      getFileSig(path.join(rootDir, '.auth', 'ai.json')),
      currentSiteUrl,
    ].join('|');
  };

  const invalidateAnalyticsHandler = (id) => {
    if (id) analyticsHandlers.delete(id);
  };

  const isUpdateInProgress = () =>
    updateState.status === 'downloading' || updateState.status === 'installing';

  const hasActiveJob = () => {
    const active = jobManager.getSnapshot?.().activeJob;
    return Boolean(active && (active.status === 'running' || active.status === 'cancelling'));
  };

  const activeHighlightsRequests = new Map();
  const getBusyState = () => {
    if (syncingBlackBear && !backgroundSync) return { busy: true, kind: 'sync', label: 'Refreshing games' };
    if (isUpdateInProgress()) {
      return {
        busy: true,
        kind: 'update',
        label: updateState.status === 'installing' ? 'Installing update' : 'Downloading update',
      };
    }
    if (hasActiveJob()) {
      const active = jobManager.getSnapshot?.().activeJob;
      return {
        busy: true,
        kind: 'job',
        label: active?.label || 'Working',
      };
    }
    if (activeHighlightsRequests.size) return { busy: true, kind: 'job', label: 'Preparing highlights' };
    if (backgroundSync) return { busy: false, kind: 'sync', label: 'Refreshing games' };
    return { busy: false, kind: null, label: 'Ready' };
  };

  const updateIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (!(Number(idleTimeoutMs) > 0) || closing) return;
    if (connectedTabs.size > 0 || getBusyState().busy) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (closing || connectedTabs.size > 0 || getBusyState().busy) return;
      closeAll()
        .then(() => {
          onShutdown?.();
        })
        .catch(() => {});
    }, Number(idleTimeoutMs));
    idleTimer.unref?.();
  };

  const syncStatusAndIdle = () => {
    onStatus?.(getBusyState());
    updateIdleTimer();
  };

  const ensureJobIdle = (res, exclusive = false) => {
    if (syncingBlackBear && (exclusive || !backgroundSync)) {
      sendJson(res, 409, { error: 'Wait for BlackBear TV to finish syncing.' });
      return false;
    }
    if (isUpdateInProgress()) {
      sendJson(res, 409, { error: 'An update is currently downloading or installing.' });
      return false;
    }
    if (activeHighlightsRequests.size) {
      sendJson(res, 409, { error: 'Wait for the current Highlights request to finish.' });
      return false;
    }
    if (typeof jobManager.assertIdle === 'function') {
      try {
        jobManager.assertIdle();
        return true;
      } catch (err) {
        sendJson(res, err.statusCode || 409, { error: err.message });
        return false;
      }
    }
    if (hasActiveJob()) {
      const active = jobManager.getSnapshot?.().activeJob;
      sendJson(res, 409, { error: `Another task (${active.label}) is already running.` });
      return false;
    }
    return true;
  };

  const broadcastSse = (eventName, data) => {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
        connectedTabs.delete(client);
        updateIdleTimer();
      }
    }
  };

  function freeSpace(dir) {
    try {
      while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
      const { bavail, bsize } = fs.statfsSync(dir);
      return Math.floor(bavail * bsize / 1024 ** 3);
    } catch { return null; }
  }

  let snapshotId = 0;
  const buildAppState = () => {
    const { games, availableFromSite } = scanGames({
      downloadsDir: currentDownloadsDir,
      siteGames: libraryCatalog(),
    });
    for (const game of games) {
      const paths = gamePaths(game.id);
      game.hasReviewDraft = game.files.plan && fs.existsSync(paths.draftPath) && Boolean(reviewState(paths).draft);
    }
    const freshIds = library.newIds();
    for (const game of availableFromSite) game.isNew = freshIds.has(game.blackbearId);
    const setup = collectSetupStatus(rootDir);
    const { activeJob, recentJobs } = jobManager.getSnapshot();
    return {
      snapshotId: ++snapshotId,
      appVersion: getAppVersion(),
      packaged: isPackagedApp(),
      dataDir: rootDir,
      freeGB: freeSpace(currentDownloadsDir),
      downloadsDir: currentDownloadsDir,
      games,
      availableFromSite,
      library: {
        blackbearAt: library.blackbear?.at || 0,
        leagueAt: library.league?.at || 0,
        warning: library.warning,
      },
      siteGamesError,
      siteUrl: currentSiteUrl,
      teams: LEAGUE_TEAMS,
      setup,
      activeJob,
      recentJobs,
      busy: getBusyState(),
      update: updateState,
    };
  };

  let activeUpdateCheckPromise = null;
  const refreshUpdates = async () => {
    if (isUpdateInProgress()) return updateState;
    if (activeUpdateCheckPromise) return activeUpdateCheckPromise;
    updateState.status = 'checking';
    updateState.error = '';
    let skippedForActiveInstall = false;
    activeUpdateCheckPromise = (async () => {
      try {
        const info = await updateChecker({
          currentVersion: getAppVersion(),
          fetchImpl,
        });
        if (isUpdateInProgress()) {
          skippedForActiveInstall = true;
          return updateState;
        }
        updateState.info = info;
        updateState.status = info?.ok === false ? 'error' : 'idle';
        updateState.error = info?.ok === false ? (info.error || 'Update check failed') : '';
      } catch (err) {
        if (isUpdateInProgress()) {
          skippedForActiveInstall = true;
          return updateState;
        }
        updateState.status = 'error';
        updateState.error = err?.message || 'Update check failed';
      } finally {
        activeUpdateCheckPromise = null;
        if (!skippedForActiveInstall && !isUpdateInProgress()) {
          broadcastSse('state', buildAppState());
        }
      }
      return updateState;
    })();
    return activeUpdateCheckPromise;
  };

  const refreshSiteGames = async () => {
    const target = currentSiteUrl;
    try {
      const res = await fetchSiteGames(target, { fetchImpl, timeoutMs: 2500 });
      if (currentSiteUrl !== target) return { ok: false };
      siteGamesData = res.data;
      library.update('league', res.data.games, res.data.season);
      siteGamesError = '';
      analyticsHandlers.clear();
      return { ok: true };
    } catch (err) {
      if (currentSiteUrl !== target) return { ok: false };
      siteGamesError = err.message || 'Failed to fetch games.json';
      return { ok: false, error: siteGamesError };
    }
  };

  // Keep the continuation on the server so closing the browser cannot interrupt it.
  function hasTiming(value) {
    return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
      Number.isFinite(Number(value));
  }

  let prepareAfterDownload = null;
  function startAnalysis(id, options) {
    const args = [gamePaths(id).rawPath, '--analyze-only', '--yes'];
    for (const [key, flag] of Object.entries({
      transitionSec: '--transition', endBlurSec: '--end-blur',
      postGameSec: '--post-game', chapterLeadSec: '--chapter-lead',
    })) {
      if (!hasTiming(options[key])) continue;
      const value = Number(options[key]);
      if (value >= 0) args.push(flag, String(value));
    }
    if (options.forceFallback) args.push('--force-fallback');
    return jobManager.start({
      type: 'analyze', gameId: id, label: options.prepare ? 'Finding periods and goals (2 of 2)' : 'Finding periods and goals',
      scriptPath: path.join(SRC_DIR, 'process.mjs'), args, cwd: rootDir,
    });
  }

  jobManager.subscribe((eventName, data) => {
    broadcastSse(eventName, data);
    if (eventName === 'job-started') {
      syncStatusAndIdle();
    }
    if (eventName === 'job-finished') {
      if (data?.gameId) invalidateAnalyticsHandler(data.gameId);
      if (prepareAfterDownload && data.id === prepareAfterDownload.id) {
        const { options } = prepareAfterDownload;
        prepareAfterDownload = null;
        if (data.status === 'succeeded' && !closing && !isUpdateInProgress() && (!syncingBlackBear || backgroundSync)) {
          const paths = gamePaths(data.gameId);
          if (fs.existsSync(paths.rawPath) && !fs.existsSync(paths.planPath)) {
            try {
              startAnalysis(data.gameId, options);
            } catch {
              onNotify?.('Download complete. Open Edit game to retry analysis.');
            }
          }
        }
      }
      if (data.status === 'failed') onNotify?.('A task failed. Open Studio for details and next steps.');
      if (data.status === 'succeeded') {
        const note = { analyze: 'Your game is ready to review.', render: 'Your final video is ready.', upload: 'Your YouTube upload is complete.', highlights: data.label?.startsWith('Clip preview') ? 'Clip preview ready.' : 'Your highlight reel is ready.' }[data.type];
        if (note) onNotify?.(note);
      }
      syncStatusAndIdle();
      broadcastSse('state', buildAppState());
    }
  });

  const sseKeepalive = setInterval(() => {
    let removed = false;
    for (const client of sseClients) {
      try {
        client.write(': ping\n\n');
      } catch {
        sseClients.delete(client);
        connectedTabs.delete(client);
        removed = true;
      }
    }
    for (const client of presenceClients) {
      try {
        client.write(': ping\n\n');
      } catch {
        presenceClients.delete(client);
        connectedTabs.delete(client);
        removed = true;
      }
    }
    if (removed) updateIdleTimer();
  }, 25000);
  sseKeepalive.unref();

  let wroteRuntimeFile = false;
  const closeAll = async () => {
    if (closing) return;
    closing = true;
    backgroundSync?.abort();
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    clearInterval(sseKeepalive);
    if (wroteRuntimeFile && runtimeFilePath) {
      try {
        fs.rmSync(runtimeFilePath, { force: true });
      } catch {}
    }
    for (const client of sseClients) {
      try {
        client.end();
      } catch {}
    }
    for (const client of presenceClients) {
      try {
        client.end();
      } catch {}
    }
    sseClients.clear();
    presenceClients.clear();
    connectedTabs.clear();
    jobManager.disposeAll();
    if (!server) return;
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
    });
  };

  const injectPresenceScript = (html) => {
    const snippet =
      `<script>(function(){if(typeof EventSource!=='function')return;try{var es=new EventSource('/api/presence');window.addEventListener('pagehide',function(){try{es.close();}catch{}});}catch{}})();</script>`;
    if (typeof html !== 'string') return html;
    const idx = html.lastIndexOf('</body>');
    return idx !== -1 ? `${html.slice(0, idx)}${snippet}${html.slice(idx)}` : `${html}${snippet}`;
  };

  const getOrCreateAnalyticsHandler = async (id, forceCheckSig = false) => {
    const p = gamePaths(id);
    const videoPath = fs.existsSync(p.editedPath) ? p.editedPath : p.rawPath;
    if (!fs.existsSync(videoPath) || !fs.existsSync(p.planPath)) {
      return null;
    }
    const existing = analyticsHandlers.get(id);
    const sig = getAnalyticsSignature(id);
    if (existing && (!forceCheckSig || existing.sig === sig)) {
      return existing.handler;
    }

    const session = await createAnalyticsSession({
      videoPath,
      planPath: p.planPath,
      metaPath: p.metaPath,
      outPrefix: path.join(currentDownloadsDir, id),
      siteUrl: currentSiteUrl,
      cachedGames: siteGamesData,
      reportUrlOverride: `/game/${encodeURIComponent(id)}/report`,
    });
    const handler = createAnalyticsUiHandler({
      ...session,
      basePath: `/game/${encodeURIComponent(id)}/analytics`,
      returnUrl: `/#/game/${encodeURIComponent(id)}/analytics`,
      presenceUrl: '/api/presence',
      onClose: () => {},
    });
    analyticsHandlers.set(id, { handler, sig });
    return handler;
  };

  const handleRequest = async (req, res) => {
    const expectedHost = `${host}:${listeningPort}`;
    if (req.headers.host !== expectedHost) {
      sendText(res, 403, 'Forbidden host');
      return;
    }

    const reqUrl = new URL(req.url, `http://${expectedHost}`);
    const pathname = reqUrl.pathname;

    // Embedded Analytics UI routes (validate their own token/host inside createAnalyticsUiHandler)
    const analyticsMatch = pathname.match(/^\/game\/([^/]+)\/analytics(\/.*)?$/);
    if (analyticsMatch) {
      let id;
      try {
        id = decodeURIComponent(analyticsMatch[1]);
      } catch {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      if (!isValidGameId(id)) {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      const tail = analyticsMatch[2] || '';
      if (tail === '') {
        res.writeHead(302, { Location: `/game/${encodeURIComponent(id)}/analytics/` });
        res.end();
        return;
      }
      try {
        const isHtmlPage = req.method === 'GET' && tail === '/';
        const handler = await getOrCreateAnalyticsHandler(id, isHtmlPage);
        if (!handler) {
          sendText(res, 404, 'Video or analysis plan not found for analytics UI.');
          return;
        }
        await handler.handleRequest(req, res, expectedHost);
      } catch (err) {
        sendText(res, 500, err.message || 'Analytics UI error');
      }
      return;
    }

    // Main SPA HTML
    if (req.method === 'GET' && pathname === '/') {
      const html = buildStudioHtml({
        token: studioToken,
        ...buildAppState(),
      });
      sendText(res, 200, html, 'text/html; charset=utf-8');
      return;
    }

    // Embedded Cut & Goal Review HTML (Step 2)
    const reviewMatch = pathname.match(/^\/game\/([^/]+)\/review-cuts$/);
    if (req.method === 'GET' && reviewMatch) {
      let id;
      try {
        id = decodeURIComponent(reviewMatch[1]);
      } catch {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      if (!isValidGameId(id)) {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      const p = gamePaths(id);
      const plan = readJsonSafe(p.planPath, null);
      const meta = readJsonSafe(p.metaPath, {});
      if (!fs.existsSync(p.rawPath) || !plan) {
        sendText(res, 404, 'Raw video or .plan.json not found for cut review.');
        return;
      }
      const html = buildReviewHtml({
        mode: 'process',
        review: reviewState(p),
        videoPath: p.rawPath,
        duration: plan.duration,
        transitionSec: plan.transitionSec ?? 0.5,
        date: plan.date || meta?.date || '',
        teams: plan.teams || meta?.teams || `Game ${id}`,
        detectionMode: plan.detectionMode || '',
        audioCues: plan.audioCues || null,
        segments: plan.segments || [],
        goals: plan.goals || [],
        videoUrl: `/api/games/${encodeURIComponent(id)}/video?kind=raw`,
        postUrl: `/api/games/${encodeURIComponent(id)}/plan`,
        tokenHeader: 'X-Studio-Token',
        token: studioToken,
        returnUrl: `/#/game/${encodeURIComponent(id)}/process`,
        confirmLabel: 'Save edits & return',
      });
      sendText(res, 200, injectPresenceScript(html), 'text/html; charset=utf-8');
      return;
    }

    // Embedded Experimental Highlights Studio HTML
    const highlightsPageMatch = pathname.match(/^\/game\/([^/]+)\/highlights(\/)?$/);
    if (req.method === 'GET' && highlightsPageMatch) {
      let id;
      try {
        id = decodeURIComponent(highlightsPageMatch[1]);
      } catch {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      if (!isValidGameId(id)) {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      if (!highlightsPageMatch[2]) {
        res.writeHead(302, { Location: `/game/${encodeURIComponent(id)}/highlights/` });
        res.end();
        return;
      }
      const loaded = loadOrInitHighlightsProject(id);
      if (!loaded) {
        sendText(res, 404, 'Analysis plan (.plan.json) not found. Analyze the game first.');
        return;
      }
      const { p, plan, meta, boxscore, project } = loaded;
      const videoKind = fs.existsSync(p.rawPath) ? 'raw' : fs.existsSync(p.editedPath) ? 'edited' : '';
      if (!videoKind) {
        sendText(res, 404, 'Video file not found for Highlights Studio.');
        return;
      }
      const catalog = libraryCatalog();
      const summary = scanSingleGame({ id, downloadsDir: currentDownloadsDir, siteGames: catalog }) || { id, teams: project.teams, date: project.date };
      const hasHighlightsVideo = fs.existsSync(p.highlightsVideoPath);
      const highlightsVideoSizeMb = hasHighlightsVideo ? Number((fs.statSync(p.highlightsVideoPath).size / (1024 * 1024)).toFixed(1)) : 0;
      const highlightsChaptersText = fs.existsSync(p.highlightsChaptersPath)
        ? fs.readFileSync(p.highlightsChaptersPath, 'utf8')
        : '';
      const shorts = listHighlightShorts(id);
      const providers = readConfiguredAiProviders({ rootDir });
      const aiConfigured = providers.length > 0;
      const geminiTtsConfigured = providers.some((prov) => prov.provider === 'google_ai_studio' && prov.apiKey);
      const setup = collectSetupStatus(rootDir);
      const designedVoices = loadSavedHockeyVoices(rootDir);
      const html = buildHighlightsHtml({
        id,
        summary,
        meta,
        plan,
        boxscore,
        project,
        videoKind,
        hasHighlightsVideo,
        highlightsVideoSizeMb,
        highlightsChaptersText,
        shorts,
        studioToken,
        aiConfigured,
        geminiTtsConfigured,
        designedVoices,
        teamName: setup?.envFile?.teamName || '',
        teams: LEAGUE_TEAMS,
      });
      sendText(res, 200, injectPresenceScript(html), 'text/html; charset=utf-8');
      return;
    }

    // Standalone generated HTML heatmap report for a game
    const reportMatch = pathname.match(/^\/game\/([^/]+)\/report$/);
    if (req.method === 'GET' && reportMatch) {
      let id;
      try {
        id = decodeURIComponent(reportMatch[1]);
      } catch {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      if (!isValidGameId(id)) {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      const p = gamePaths(id);
      if (!fs.existsSync(p.analyticsHtmlPath)) {
        sendText(res, 404, 'Heatmap report not generated yet.');
        return;
      }
      sendText(res, 200, injectPresenceScript(fs.readFileSync(p.analyticsHtmlPath, 'utf8')), 'text/html; charset=utf-8');
      return;
    }

    // Interactive workflow guide & screenshots
    if (req.method === 'GET' && pathname === '/guide') {
      res.writeHead(302, { Location: '/guide/' });
      res.end();
      return;
    }
    if (req.method === 'GET' && pathname === '/guide/') {
      const guidePath = resolveGuideFile('workflow-guide.html');
      if (!guidePath) {
        sendText(res, 404, 'Workflow guide not found.');
        return;
      }
      sendText(res, 200, injectPresenceScript(fs.readFileSync(guidePath, 'utf8')), 'text/html; charset=utf-8');
      return;
    }
    const guideAssetMatch = pathname.match(/^\/guide\/screenshots\/([^/]+)$/);
    if (req.method === 'GET' && guideAssetMatch) {
      let filename;
      try {
        filename = decodeURIComponent(guideAssetMatch[1]);
      } catch {
        sendText(res, 400, 'Invalid asset name');
        return;
      }
      if (!GUIDE_ASSET_RE.test(filename) || filename.includes('..')) {
        sendText(res, 400, 'Invalid asset name');
        return;
      }
      const assetPath = resolveGuideFile('screenshots', filename);
      if (!assetPath) {
        sendText(res, 404, 'Screenshot not found');
        return;
      }
      const ext = path.extname(filename).toLowerCase();
      res.writeHead(200, {
        'Content-Type': GUIDE_MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(fs.readFileSync(assetPath));
      return;
    }

    // SSE live events stream
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(buildAppState())}\n\n`);
      sseClients.add(res);
      connectedTabs.add(res);
      updateIdleTimer();
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        sseClients.delete(res);
        connectedTabs.delete(res);
        updateIdleTimer();
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    // Lightweight tab presence SSE for secondary pages (review, analytics, report, guide)
    if (req.method === 'GET' && pathname === '/api/presence') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(': ok\n\n');
      presenceClients.add(res);
      connectedTabs.add(res);
      updateIdleTimer();
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        presenceClients.delete(res);
        connectedTabs.delete(res);
        updateIdleTimer();
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    // State & Setup GET endpoints
    // A lightweight check while a job is running avoids repeatedly scanning the library.
    if (req.method === 'GET' && pathname === '/api/jobs/status') {
      const { activeJob } = jobManager.getSnapshot();
      sendJson(res, 200, { id: activeJob?.id ?? null });
      return;
    }
    if (req.method === 'GET' && pathname === '/api/state') {
      sendJson(res, 200, buildAppState());
      return;
    }
    if (req.method === 'GET' && pathname === '/api/setup') {
      const refreshDeps = reqUrl.searchParams.get('refresh') === '1';
      sendJson(res, 200, collectSetupStatus(rootDir, { refreshDependencies: refreshDeps }));
      return;
    }
    if (req.method === 'GET' && pathname === '/api/updates') {
      if (reqUrl.searchParams.get('force') === '1' && !isUpdateInProgress()) {
        await refreshUpdates();
      }
      sendJson(res, 200, updateState);
      return;
    }

    // Game detail GET
    const gameDetailMatch = pathname.match(/^\/api\/games\/([^/]+)$/);
    if (req.method === 'GET' && gameDetailMatch) {
      let id;
      try {
        id = decodeURIComponent(gameDetailMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'Invalid game id' });
        return;
      }
      if (!isValidGameId(id)) {
        sendJson(res, 400, { error: 'Invalid game id' });
        return;
      }
      const catalog = libraryCatalog();
      let summary = scanSingleGame({ id, downloadsDir: currentDownloadsDir, siteGames: catalog });
      if (!summary) {
        const siteList = catalog?.games || [];
        const siteMatch = siteList.find((sg) => sg && String(sg.blackbearId) === id);
        const stubTeams = siteMatch ? `${siteMatch.away} vs ${siteMatch.home}` : `Game ${id}`;
        summary = {
          id,
          date: siteMatch?.date || '',
          teams: stubTeams,
          away: siteMatch?.away || '',
          home: siteMatch?.home || '',
          location: '',
          leagueGameNum: siteMatch?.num ?? null,
          season: catalog.season,
          ttsGameId: siteMatch?.ttsGameId ?? null,
          blackbearId: /^\d+$/.test(id) ? Number(id) : null,
          youtubeUrl: '',
          files: {
            raw: { exists: false, size: 0, sizeMb: 0 },
            edited: { exists: false, size: 0, sizeMb: 0 },
            meta: false,
            plan: false,
            chapters: false,
            annotations: false,
            analyticsJson: false,
            analyticsHtml: false,
            v1Files: [],
          },
          counts: { planGoals: 0, annotatedGoals: 0, analyzedGoals: 0, verifiedGoals: 0 },
          steps: {
            download: false,
            analyze: false,
            render: false,
            upload: false,
            analytics: false,
            export: false,
          },
          nextStep: 'download',
          updatedAtMs: 0,
        };
      }
      const p = gamePaths(id);
      const meta = readJsonSafe(p.metaPath, null);
      const plan = readJsonSafe(p.planPath, null);
      const review = plan && reviewState(p);
      const chaptersText = fs.existsSync(p.chaptersPath) ? fs.readFileSync(p.chaptersPath, 'utf8') : '';
      const chapters = parseChaptersText(chaptersText);
      const uploadVideoKind = fs.existsSync(p.editedPath) ? 'edited' : fs.existsSync(p.rawPath) ? 'raw' : '';
      const uploadVideoPath = uploadVideoKind === 'edited' ? p.editedPath : uploadVideoKind === 'raw' ? p.rawPath : '';
      const highlightsChaptersText = fs.existsSync(p.highlightsChaptersPath)
        ? fs.readFileSync(p.highlightsChaptersPath, 'utf8')
        : '';
      const highlightsChapters = parseChaptersText(highlightsChaptersText);
      const highlightsVideoPath = fs.existsSync(p.highlightsVideoPath) ? p.highlightsVideoPath : '';
      const highlightsYoutubeUrl = normalizeYoutubeUrl(
        meta?.highlightsYoutubeUrl || meta?.highlightsYoutubeVideoId || ''
      );
      sendJson(res, 200, {
        summary,
        meta,
        plan,
        hasReviewDraft: Boolean(review?.draft),
        staleDraft: Boolean(review?.staleDraft),
        chaptersText,
        chapters,
        suggestedTitle: buildSuggestedTitle(summary, meta, plan),
        uploadSettings: meta?.uploadSettings || null,
        uploadVideoPath,
        uploadVideoKind,
        highlightsChaptersText,
        highlightsChapters,
        suggestedHighlightsTitle: buildSuggestedHighlightsTitle(summary, meta, plan),
        highlightsUploadSettings: meta?.highlightsUploadSettings || null,
        highlightsVideoPath,
        highlightsYoutubeUrl,
        highlights: readJsonSafe(p.highlightsJsonPath, null),
      });
      return;
    }

    // Game video stream (raw or edited)
    const videoMatch = pathname.match(/^\/api\/games\/([^/]+)\/video$/);
    if (req.method === 'GET' && videoMatch) {
      let id;
      try {
        id = decodeURIComponent(videoMatch[1]);
      } catch {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      if (!isValidGameId(id)) {
        sendText(res, 400, 'Invalid game id');
        return;
      }
      const kindParam = reqUrl.searchParams.get('kind');
      const kind = kindParam === 'raw' ? 'raw' : kindParam === 'highlights' ? 'highlights' : 'edited';
      const p = gamePaths(id);
      const filePath = kind === 'raw' ? p.rawPath : kind === 'highlights' ? p.highlightsVideoPath : p.editedPath;
      if (!fs.existsSync(filePath)) {
        sendText(res, 404, 'Video file not found');
        return;
      }
      if (replacingVideoPaths.has(normalizePathKey(filePath))) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '1' });
        res.end('Video is being updated, please retry shortly');
        return;
      }
      streamVideoWithRanges(req, res, filePath);
      return;
    }

    // Download exported analytics-v1 JSON file
    const v1Match = pathname.match(/^\/api\/games\/([^/]+)\/v1\/([^/]+)$/);
    if (req.method === 'GET' && v1Match) {
      let id;
      let filename;
      try {
        id = decodeURIComponent(v1Match[1]);
        filename = decodeURIComponent(v1Match[2]);
      } catch {
        sendJson(res, 400, { error: 'Invalid request parameters' });
        return;
      }
      if (!isValidGameId(id) || !V1_FILENAME_RE.test(filename)) {
        sendJson(res, 400, { error: 'Invalid game id or v1 filename' });
        return;
      }
      const filePath = path.join(currentDownloadsDir, filename);
      if (!fs.existsSync(filePath)) {
        sendJson(res, 404, { error: `File not found: ${filename}` });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      res.end(fs.readFileSync(filePath, 'utf8'));
      return;
    }

    const previewMatch = pathname.match(/^\/api\/games\/([A-Za-z0-9_-]+)\/highlights\/preview$/);
    if (req.method === 'GET' && previewMatch && isValidGameId(previewMatch[1])) {
      const file = path.join(currentDownloadsDir, '.tmp-highlights', previewMatch[1], 'preview.mp4');
      if (replacingVideoPaths.has(normalizePathKey(file))) return sendText(res, 503, 'Preview is being replaced. Retry shortly.');
      if (!fs.existsSync(file)) return sendText(res, 404, 'Preview unavailable.');
      return streamVideoWithRanges(req, res, file);
    }

    // Highlights GET APIs (project, horn WAV, preview TTS WAV)
    const hlGetMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights$/);

    if (req.method === 'GET' && hlGetMatch) {
      let id;
      try {
        id = decodeURIComponent(hlGetMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'Invalid game id' });
        return;
      }
      if (!isValidGameId(id)) {
        sendJson(res, 400, { error: 'Invalid game id' });
        return;
      }
      const loaded = loadOrInitHighlightsProject(id);
      if (!loaded) {
        sendJson(res, 404, { error: `Analysis plan ${id}.plan.json not found.` });
        return;
      }
      const hasHighlightsVideo = fs.existsSync(loaded.p.highlightsVideoPath);
      const highlightsVideoSizeMb = hasHighlightsVideo
        ? Number((fs.statSync(loaded.p.highlightsVideoPath).size / (1024 * 1024)).toFixed(1))
        : 0;
      const highlightsChaptersText = fs.existsSync(loaded.p.highlightsChaptersPath)
        ? fs.readFileSync(loaded.p.highlightsChaptersPath, 'utf8')
        : '';
      const shorts = listHighlightShorts(id);
      sendJson(res, 200, {
        project: loaded.project,
        hasHighlightsVideo,
        highlightsVideoSizeMb,
        highlightsChaptersText,
        shorts,
      });
      return;
    }

    const hlShortGetMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/short\/([^/]+)$/);
    if (req.method === 'GET' && hlShortGetMatch) {
      let id;
      let filename;
      try {
        id = decodeURIComponent(hlShortGetMatch[1]);
        filename = decodeURIComponent(hlShortGetMatch[2]);
      } catch {
        sendText(res, 400, 'Invalid request');
        return;
      }
      if (
        !isValidGameId(id) ||
        !/^[A-Za-z0-9_-]+\.short-[A-Za-z0-9_-]+\.mp4$/.test(filename) ||
        !filename.startsWith(`${id}.short-`)
      ) {
        sendText(res, 400, 'Invalid short filename');
        return;
      }
      const filePath = path.join(currentDownloadsDir, filename);
      if (!fs.existsSync(filePath)) {
        sendText(res, 404, 'Short video not found');
        return;
      }
      if (replacingVideoPaths.has(normalizePathKey(filePath))) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '1' });
        res.end('Video is being updated, please retry shortly');
        return;
      }
      streamVideoWithRanges(req, res, filePath);
      return;
    }

    const hlHornAudioMatch = pathname.match(/^\/api\/games\/([A-Za-z0-9_-]+)\/highlights\/horn\/(goal-horn-(?:synth|[a-f0-9]{32})\.wav)$/);
    if (req.method === 'GET' && hlHornAudioMatch && isValidGameId(hlHornAudioMatch[1])) {
      const [, id, filename] = hlHornAudioMatch;
      return streamVideoWithRanges(req, res, path.join(currentDownloadsDir, '.tmp-highlights', id, filename),
        { contentType: 'audio/wav', cacheControl: 'no-store' });
    }

    const hlPreviewGetMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/preview-audio\/([^/]+)$/);
    if (req.method === 'GET' && hlPreviewGetMatch) {
      let id;
      let filename;
      try {
        id = decodeURIComponent(hlPreviewGetMatch[1]);
        filename = decodeURIComponent(hlPreviewGetMatch[2]);
      } catch {
        sendText(res, 400, 'Invalid request');
        return;
      }
      if (!isValidGameId(id) || !/^tts-[a-f0-9]{16}\.wav$/.test(filename)) {
        sendText(res, 400, 'Invalid audio filename');
        return;
      }
      const audioPath = path.join(currentDownloadsDir, '.tmp-highlights', id, filename);
      if (!fs.existsSync(audioPath)) {
        sendText(res, 404, 'Preview audio not found');
        return;
      }
      return streamVideoWithRanges(req, res, audioPath, { contentType: 'audio/wav', cacheControl: 'no-store' });
    }

    const hlVoiceSampleMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/voice-sample\/([^/]+)$/);
    if (req.method === 'GET' && hlVoiceSampleMatch) {
      let id;
      let filename;
      try {
        id = decodeURIComponent(hlVoiceSampleMatch[1]);
        filename = decodeURIComponent(hlVoiceSampleMatch[2]);
      } catch {
        sendText(res, 400, 'Invalid request');
        return;
      }
      if (!isValidGameId(id) || !/^voice-[a-z0-9_-]+\.wav$/i.test(filename)) {
        sendText(res, 400, 'Invalid voice sample filename');
        return;
      }
      const samplePath = path.join(currentDownloadsDir, '.tmp-highlights', '_voices', filename);
      if (!fs.existsSync(samplePath)) {
        sendText(res, 404, 'Voice sample not found');
        return;
      }
      return streamVideoWithRanges(req, res, samplePath, { contentType: 'audio/wav', cacheControl: 'no-store' });
    }

    // All Studio POST endpoints enforce origin, JSON content-type, and X-Studio-Token
    if (req.method === 'POST') {
      const body = await readStudioJsonBody(req, res, expectedHost, studioToken);
      if (!body) return;

      // Download BlackBear TV video
      if (pathname === '/api/games/download') {
        const rawTarget = String(body.target || '').trim();
        const watchId = extractWatchId(rawTarget);
        if (!watchId || !isValidGameId(watchId)) {
          sendJson(res, 400, { error: 'Enter a valid BlackBear TV watch URL or numeric Watch ID.' });
          return;
        }
        if (!ensureJobIdle(res)) return;
        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        if (reviewState(gamePaths(watchId)).draft) {
          sendJson(res, 409, { error: 'Save or discard your review draft before downloading this game again.' });
          return;
        }
        const outPath = path.join(currentDownloadsDir, `${watchId}.mp4`);
        const cliTarget = /^\d+$/.test(rawTarget) ? `https://blackbearsports.tv/watch/${watchId}` : rawTarget;
        const args = [cliTarget, '--out', outPath];
        if (body.headed) args.push('--headed');
        try {
          const job = jobManager.start({
            type: 'download',
            gameId: watchId,
            label: body.prepare ? 'Downloading game (1 of 2)' : 'Downloading game',
            scriptPath: path.join(SRC_DIR, 'download.mjs'),
            args,
            cwd: rootDir,
          });
          if (body.prepare === true) prepareAfterDownload = { id: job.id, options: body };
          sendJson(res, 200, { ok: true, watchId, job });
        } catch (err) {
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      // Analyze raw video to create .plan.json
      const analyzeMatch = pathname.match(/^\/api\/games\/([^/]+)\/analyze$/);
      if (analyzeMatch) {
        let id;
        try {
          id = decodeURIComponent(analyzeMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const p = gamePaths(id);
        if (!fs.existsSync(p.rawPath)) {
          sendJson(res, 400, { error: `Raw video ${id}.mp4 not found. Download it first.` });
          return;
        }
        if (!ensureJobIdle(res)) return;
        try {
          if (reviewState(p).draft) {
            sendJson(res, 409, { error: 'Save or discard your review draft first.' });
            return;
          }
          const job = startAnalysis(id, body);
          sendJson(res, 200, { ok: true, job });
        } catch (err) {
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      // Save updated cut plan from embedded review-ui
      const planMatch = pathname.match(/^\/api\/games\/([^/]+)\/plan$/);
      if (planMatch) {
        let id;
        try {
          id = decodeURIComponent(planMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (body.action === 'cancel') {
          sendJson(res, 200, { ok: true });
          return;
        }
        const p = gamePaths(id);
        const existingPlan = readJsonSafe(p.planPath, null);
        if (!existingPlan) {
          sendJson(res, 404, { error: `Plan file ${id}.plan.json not found.` });
          return;
        }
        const active = jobManager.getSnapshot().activeJob;
        if (active?.gameId === id && ['download', 'analyze', 'render'].includes(active.type)) {
          sendJson(res, 409, { error: 'This game is being processed. Wait for the job to finish before saving edits.' });
          return;
        }
        const { base, draft } = reviewState(p);
        if ((body.base != null && body.base !== base) || (body.revision ?? null) !== (draft?.revision ?? null)) {
          sendJson(res, 409, { error: 'Another review or analysis changed this game. Reload before editing again.' });
          return;
        }
        if (body.action === 'draft') {
          if (body.base !== base || !Array.isArray(body.segments) || !Array.isArray(body.goals) ||
              !body.segments.every(s => Number.isFinite(s?.start) && Number.isFinite(s?.end)) ||
              !body.goals.every(g => Number.isFinite(g?.rawTime))) {
            sendJson(res, 400, { error: 'Invalid review draft.' });
            return;
          }
          // Allow incomplete cuts while editing. Full validation runs on confirmation below.
          const revision = body.discard ? null : crypto.randomUUID();
          if (body.discard) fs.rmSync(p.draftPath, { force: true });
          else {
            const temp = p.draftPath + '.tmp';
            fs.writeFileSync(temp, JSON.stringify({ base, revision, segments: body.segments, goals: body.goals }));
            fs.renameSync(temp, p.draftPath);
          }
          if (!draft || body.discard) broadcastSse('review-changed', { id, hasReviewDraft: !body.discard });
          sendJson(res, 200, { revision });
          return;
        }
        const transitionSec = hasTiming(body.transitionSec)
          ? Math.max(0, Number(body.transitionSec))
          : Number(existingPlan.transitionSec) || 0;
        const segments = Array.isArray(body.segments) ? body.segments : existingPlan.segments;
        const goals = Array.isArray(body.goals) ? body.goals : existingPlan.goals;

        const segErr = validateProcessSegments(segments, existingPlan.duration, transitionSec);
        if (segErr) {
          sendJson(res, 400, { error: segErr });
          return;
        }
        const goalErr = validateProcessGoals(goals, segments);
        if (goalErr) {
          sendJson(res, 400, { error: goalErr });
          return;
        }

        const updatedGoals = (goals || []).map((g) => ({
          ...g,
          editedTime: Number(mapRawTimeToEdited(g.rawTime, segments, transitionSec).toFixed(2)),
        }));

        const updatedPlan = {
          ...existingPlan,
          ...(typeof body.date === 'string' && body.date ? { date: body.date } : {}),
          ...(typeof body.teams === 'string' && body.teams ? { teams: body.teams } : {}),
          transitionSec,
          ...(hasTiming(body.endBlurSec) ? { endBlurSec: Math.max(0, Number(body.endBlurSec)) } : {}),
          ...(hasTiming(body.chapterLeadSec) ? { chapterLeadSec: Math.max(0, Number(body.chapterLeadSec)) } : {}),
          segments,
          goals: updatedGoals,
        };

        fs.writeFileSync(p.planPath, JSON.stringify(updatedPlan, null, 2) + '\n', 'utf8');
        fs.rmSync(p.draftPath, { force: true });
        const leadSec = Number.isFinite(Number(updatedPlan.chapterLeadSec)) ? Number(updatedPlan.chapterLeadSec) : 5;
        fs.writeFileSync(p.chaptersPath, generateChaptersFromPlan(updatedPlan, leadSec), 'utf8');
        invalidateAnalyticsHandler(id);
        broadcastSse('review-changed', { id, hasReviewDraft: false, saved: true });
        sendJson(res, 200, { ok: true });
        return;
      }

      // Render edited video from .plan.json
      const renderMatch = pathname.match(/^\/api\/games\/([^/]+)\/render$/);
      if (renderMatch) {
        let id;
        try {
          id = decodeURIComponent(renderMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const p = gamePaths(id);
        const plan = readJsonSafe(p.planPath, null);
        if (!fs.existsSync(p.rawPath) || !plan) {
          sendJson(res, 400, { error: 'Raw video and .plan.json are required before rendering.' });
          return;
        }
        if (!ensureJobIdle(res)) return;

        if (reviewState(p).draft) {
          sendJson(res, 409, { error: 'Save or discard your review draft first.' });
          return;
        }
        const nextTransition = hasTiming(body.transitionSec)
          ? Math.max(0, Number(body.transitionSec))
          : Number(plan.transitionSec) || 0;
        const nextEndBlur = hasTiming(body.endBlurSec)
          ? Math.max(0, Number(body.endBlurSec))
          : plan.endBlurSec;
        const nextChapLead = hasTiming(body.chapterLeadSec)
          ? Math.max(0, Number(body.chapterLeadSec))
          : hasTiming(plan.chapterLeadSec) ? Number(plan.chapterLeadSec) : 5;

        const updatedGoals = (plan.goals || []).map((g) => ({
          ...g,
          editedTime: Number(mapRawTimeToEdited(g.rawTime, plan.segments, nextTransition).toFixed(2)),
        }));
        const upscale =
          body.upscale && ['1080p', '1440p', '4k'].includes(String(body.upscale).toLowerCase())
            ? String(body.upscale).toLowerCase()
            : null;
        const updatedPlan = {
          ...plan,
          input: p.rawPath,
          transitionSec: nextTransition,
          ...(nextEndBlur !== undefined ? { endBlurSec: nextEndBlur } : {}),
          chapterLeadSec: nextChapLead,
          upscale,
          goals: updatedGoals,
        };
        fs.writeFileSync(p.planPath, JSON.stringify(updatedPlan, null, 2) + '\n', 'utf8');
        fs.writeFileSync(p.chaptersPath, generateChaptersFromPlan(updatedPlan, nextChapLead), 'utf8');

        const expectedDurationSec = (updatedPlan.segments || []).reduce(
          (sum, seg) => sum + Math.max(0, Number(seg.end) - Number(seg.start)),
          0
        );
        // Keep the last playable video visible until the encoder exits successfully.
        const staging = path.join(currentDownloadsDir, `.tmp-render-pid${process.pid}.${id}-${crypto.randomUUID()}.mp4`);
        const args = [p.rawPath, '--plan', p.planPath, '--out', staging, '--chapter-lead', String(nextChapLead), '--yes'];
        if (upscale) {
          args.push('--upscale', upscale);
        }
        try {
          const job = jobManager.start({
            type: 'render',
            gameId: id,
            label: 'Creating final video',
            scriptPath: path.join(SRC_DIR, 'process.mjs'),
            args,
            cwd: rootDir,
            progressContext: { expectedDurationSec },
            async onComplete(job) {
              const destKey = normalizePathKey(p.editedPath);
              replacingVideoPaths.add(destKey);
              try {
                if (job.status !== 'succeeded') return;
                await closeVideoStreamsForPath(p.editedPath);
                for (let attempt = 0; ; attempt++) {
                  try {
                    await fs.promises.rename(staging, p.editedPath);
                    return;
                  } catch (err) {
                    if (attempt >= 4 || !['EBUSY', 'EPERM'].includes(err.code)) throw err;
                    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
                    await closeVideoStreamsForPath(p.editedPath);
                  }
                }
              } finally {
                replacingVideoPaths.delete(destKey);
                await fs.promises.rm(staging, { force: true }).catch(() => {});
              }
            },
          });
          sendJson(res, 200, { ok: true, job, plan: updatedPlan });
        } catch (err) {
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      // Save .chapters.txt (and optional upload draft settings)
      const chaptersMatch = pathname.match(/^\/api\/games\/([^/]+)\/chapters$/);
      if (chaptersMatch) {
        let id;
        try {
          id = decodeURIComponent(chaptersMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const isHighlights = body.target === 'highlights';
        const rawText = String(body.chaptersText || '');
        const chapters = parseChaptersText(rawText);
        if (chapters.length > 0) {
          const errMsg = validateUploadChapters(chapters);
          if (errMsg) {
            sendJson(res, 400, { error: errMsg });
            return;
          }
        }
        const p = gamePaths(id);
        const chaptersFilePath = isHighlights ? p.highlightsChaptersPath : p.chaptersPath;
        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        fs.writeFileSync(chaptersFilePath, rawText.trim() ? rawText.trimEnd() + '\n' : '', 'utf8');

        let uploadSettings = null;
        if (body.title !== undefined || body.privacy !== undefined || body.extraDescription !== undefined) {
          const existingMeta = readJsonSafe(p.metaPath, {}) || {};
          const prevSettings = isHighlights ? existingMeta.highlightsUploadSettings : existingMeta.uploadSettings;
          uploadSettings = buildUpdatedUploadSettings(prevSettings, body);
          fs.writeFileSync(
            p.metaPath,
            JSON.stringify(
              {
                ...existingMeta,
                ...(isHighlights ? { highlightsUploadSettings: uploadSettings } : { uploadSettings }),
              },
              null,
              2
            ) + '\n',
            'utf8'
          );
        }

        if (isHighlights) {
          sendJson(res, 200, {
            ok: true,
            target: 'highlights',
            chapters,
            ...(uploadSettings ? { highlightsUploadSettings: uploadSettings } : {}),
          });
        } else {
          sendJson(res, 200, { ok: true, chapters, ...(uploadSettings ? { uploadSettings } : {}) });
        }
        return;
      }

      // Save or clear manual YouTube URL (without running OAuth API upload)
      const ytUrlMatch = pathname.match(/^\/api\/games\/([^/]+)\/youtube-url$/);
      if (ytUrlMatch) {
        let id;
        try {
          id = decodeURIComponent(ytUrlMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }

        const isHighlights = body.target === 'highlights';
        const p = gamePaths(id);
        const chaptersFilePath = isHighlights ? p.highlightsChaptersPath : p.chaptersPath;
        let savedChaptersText = fs.existsSync(chaptersFilePath) ? fs.readFileSync(chaptersFilePath, 'utf8') : '';
        let savedChapters = parseChaptersText(savedChaptersText);
        let writeChapters = false;

        if (body.chaptersText !== undefined) {
          const rawText = String(body.chaptersText || '');
          const chapters = parseChaptersText(rawText);
          if (chapters.length > 0) {
            const errMsg = validateUploadChapters(chapters);
            if (errMsg) {
              sendJson(res, 400, { error: errMsg });
              return;
            }
          }
          savedChaptersText = rawText.trim() ? rawText.trimEnd() + '\n' : '';
          savedChapters = chapters;
          writeChapters = true;
        }

        const isClear = body.clear === true;
        let youtubeVideoId = '';
        let youtubeUrl = '';
        if (!isClear) {
          youtubeVideoId = extractYoutubeVideoId(body.youtubeUrl);
          if (!youtubeVideoId) {
            sendJson(res, 400, {
              error: 'Enter a valid YouTube video URL (e.g. https://youtu.be/... or https://www.youtube.com/watch?v=...) or 11-character video ID.',
            });
            return;
          }
          youtubeUrl = `https://www.youtube.com/watch?v=${youtubeVideoId}`;
        }

        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        if (writeChapters) {
          fs.writeFileSync(chaptersFilePath, savedChaptersText, 'utf8');
        }

        const existingMeta = readJsonSafe(p.metaPath, {}) || {};
        const nextMeta = { ...existingMeta };
        let uploadSettings = (isHighlights ? existingMeta.highlightsUploadSettings : existingMeta.uploadSettings) || null;
        if (body.title !== undefined || body.privacy !== undefined || body.extraDescription !== undefined) {
          uploadSettings = buildUpdatedUploadSettings(uploadSettings, body);
          if (isHighlights) nextMeta.highlightsUploadSettings = uploadSettings;
          else nextMeta.uploadSettings = uploadSettings;
        }
        if (isClear) {
          if (isHighlights) {
            delete nextMeta.highlightsYoutubeVideoId;
            delete nextMeta.highlightsYoutubeUrl;
          } else {
            delete nextMeta.youtubeVideoId;
            delete nextMeta.youtubeUrl;
          }
        } else if (isHighlights) {
          nextMeta.highlightsYoutubeVideoId = youtubeVideoId;
          nextMeta.highlightsYoutubeUrl = youtubeUrl;
        } else {
          nextMeta.youtubeVideoId = youtubeVideoId;
          nextMeta.youtubeUrl = youtubeUrl;
        }
        fs.writeFileSync(p.metaPath, JSON.stringify(nextMeta, null, 2) + '\n', 'utf8');

        if (!isHighlights) invalidateAnalyticsHandler(id);
        broadcastSse('state', buildAppState());
        if (isHighlights) {
          sendJson(res, 200, {
            ok: true,
            target: 'highlights',
            highlightsYoutubeVideoId: youtubeVideoId,
            highlightsYoutubeUrl: youtubeUrl,
            highlightsUploadSettings: uploadSettings,
            highlightsChaptersText: savedChaptersText,
            highlightsChapters: savedChapters,
          });
        } else {
          sendJson(res, 200, {
            ok: true,
            youtubeVideoId,
            youtubeUrl,
            uploadSettings,
            chaptersText: savedChaptersText,
            chapters: savedChapters,
          });
        }
        return;
      }

      // Reveal rendered/raw video in native file explorer
      const revealMatch = pathname.match(/^\/api\/games\/([^/]+)\/reveal-video$/);
      if (revealMatch) {
        let id;
        try {
          id = decodeURIComponent(revealMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const isHighlights = body.target === 'highlights';
        const p = gamePaths(id);
        const videoPath = isHighlights
          ? p.highlightsVideoPath
          : fs.existsSync(p.editedPath)
            ? p.editedPath
            : p.rawPath;
        if (!fs.existsSync(videoPath)) {
          sendJson(res, 404, { error: 'No video file found on disk.' });
          return;
        }
        try {
          const result = await revealFileImpl(videoPath);
          sendJson(res, 200, {
            ok: true, path: videoPath,
            ...(result?.fallback ? { fallbackFile: path.basename(videoPath) } : {}),
          });
        } catch (err) {
          sendJson(res, 500, { error: err.message || 'Could not reveal video file.' });
        }
        return;
      }

      // Upload video to YouTube
      const uploadMatch = pathname.match(/^\/api\/games\/([^/]+)\/upload$/);
      if (uploadMatch) {
        let id;
        try {
          id = decodeURIComponent(uploadMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const isHighlights = body.target === 'highlights';
        const p = gamePaths(id);
        const videoPath = isHighlights
          ? p.highlightsVideoPath
          : fs.existsSync(p.editedPath)
            ? p.editedPath
            : p.rawPath;
        if (!fs.existsSync(videoPath)) {
          sendJson(res, 400, {
            error: isHighlights
              ? 'Highlight video (.highlights.mp4) not found. Render highlights first.'
              : 'No video file found to upload.',
          });
          return;
        }
        const privacy = PRIVACY_VALUES.has(String(body.privacy || '').toLowerCase())
          ? String(body.privacy).toLowerCase()
          : 'unlisted';

        const chaptersFilePath = isHighlights ? p.highlightsChaptersPath : p.chaptersPath;
        let savedChaptersText = fs.existsSync(chaptersFilePath) ? fs.readFileSync(chaptersFilePath, 'utf8') : '';
        let savedChapters = parseChaptersText(savedChaptersText);
        let writeChapters = false;

        if (body.chaptersText !== undefined) {
          const rawText = String(body.chaptersText || '');
          const chapters = parseChaptersText(rawText);
          if (chapters.length > 0) {
            const errMsg = validateUploadChapters(chapters);
            if (errMsg) {
              sendJson(res, 400, { error: errMsg });
              return;
            }
          }
          savedChaptersText = rawText.trim() ? rawText.trimEnd() + '\n' : '';
          savedChapters = chapters;
          writeChapters = true;
        }

        if (!ensureJobIdle(res)) return;

        if (writeChapters) {
          fs.mkdirSync(currentDownloadsDir, { recursive: true });
          fs.writeFileSync(chaptersFilePath, savedChaptersText, 'utf8');
        }

        const uploadSettings = {
          title: typeof body.title === 'string' ? body.title.trim() : '',
          privacy,
          extraDescription: typeof body.extraDescription === 'string' ? body.extraDescription.trim() : '',
        };
        const existingMeta = readJsonSafe(p.metaPath, {}) || {};
        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        fs.writeFileSync(
          p.metaPath,
          JSON.stringify(
            {
              ...existingMeta,
              ...(isHighlights ? { highlightsUploadSettings: uploadSettings } : { uploadSettings }),
            },
            null,
            2
          ) + '\n',
          'utf8'
        );

        const args = [videoPath, '--yes', '--privacy', privacy];
        if (isHighlights) {
          args.push('--target', 'highlights');
        }
        if (uploadSettings.title) {
          args.push('--title', uploadSettings.title);
        }
        if (uploadSettings.extraDescription) {
          args.push('--description', uploadSettings.extraDescription);
        }
        if (fs.existsSync(chaptersFilePath)) {
          args.push('--chapters', chaptersFilePath);
        }

        try {
          const job = jobManager.start({
            type: 'upload',
            gameId: id,
            label: isHighlights ? 'Sharing highlights on YouTube' : 'Sharing on YouTube',
            scriptPath: path.join(SRC_DIR, 'upload.mjs'),
            args,
            cwd: rootDir,
          });
          if (isHighlights) {
            sendJson(res, 200, {
              ok: true,
              target: 'highlights',
              job,
              highlightsUploadSettings: uploadSettings,
              highlightsChaptersText: savedChaptersText,
              highlightsChapters: savedChapters,
            });
          } else {
            sendJson(res, 200, {
              ok: true,
              job,
              uploadSettings,
              chaptersText: savedChaptersText,
              chapters: savedChapters,
            });
          }
        } catch (err) {
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      // Export schema-validated analytics-v1 JSON
      const exportMatch = pathname.match(/^\/api\/games\/([^/]+)\/export-v1$/);
      if (exportMatch) {
        let id;
        try {
          id = decodeURIComponent(exportMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const p = gamePaths(id);
        const report = readJsonSafe(p.analyticsJsonPath, null);
        if (!report) {
          sendJson(res, 400, {
            error: `${id}.analytics.json not found. Tag shot pins and save in Step 4 (Goal Analytics) first.`,
          });
          return;
        }
        const meta = readJsonSafe(p.metaPath, {});
        const plan = readJsonSafe(p.planPath, null);
        try {
          const result = await exportAnalyticsV1({
            report,
            meta,
            plan,
            outDir: currentDownloadsDir,
            siteUrl: currentSiteUrl,
            gameNumOverride: body.gameNum ?? null,
            submittedByTeam: body.submittedByTeam ? String(body.submittedByTeam).trim() : null,
            youtubeUrl: body.youtubeUrl ? String(body.youtubeUrl).trim() : null,
            forceVerified: Boolean(body.forceVerified),
            cachedGames: siteGamesData,
            fetchImpl,
          });
          sendJson(res, 200, {
            ok: true,
            filename: result.filename,
            outV1Path: result.outV1Path,
            repoDest: result.repoDest,
            repoDir: result.repoDir,
            season: result.season,
            data: result.v1,
            warnings: result.warnings || [],
          });
        } catch (err) {
          sendJson(res, 400, { error: err.message });
        }
        return;
      }

      // Highlights POST APIs
      if (/^\/api\/games\/[^/]+\/highlights\/(?:script|rewrite-segment|standings|suggest|horn|preview-audio|design-voices)$/.test(pathname)) {
        if (Array.from(activeHighlightsRequests.values()).includes(pathname)) {
          return sendJson(res, 409, { error: 'This Highlights request is already running.' });
        }
        if (isUpdateInProgress()) return sendJson(res, 409, { error: 'Wait for the Studio update to finish.' });
        activeHighlightsRequests.set(res, pathname);
        syncStatusAndIdle();
      }

      const hlHornMatch = pathname.match(/^\/api\/games\/([A-Za-z0-9_-]+)\/highlights\/horn$/);
      if (hlHornMatch) {
        const [, id] = hlHornMatch;
        if (!isValidGameId(id)) return sendJson(res, 400, { error: 'Invalid game id' });
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) return sendJson(res, 404, { error: 'Analyze the game first.' });
        const ffmpegBin = tryResolveBinary('ffmpeg');
        if (!ffmpegBin) return sendJson(res, 500, { error: 'FFmpeg not found.' });
        const cacheDir = path.join(currentDownloadsDir, '.tmp-highlights', id);
        const customFile = typeof body.sirenFile === 'string' ? body.sirenFile : loaded.project.settings.sirenFile;
        try {
          const horn = await prepareHighlightHorn(ffmpegBin, cacheDir, customFile);
          if (!res.destroyed) return sendJson(res, 200, {
            audioUrl: '/api/games/' + encodeURIComponent(id) + '/highlights/horn/' + encodeURIComponent(path.basename(horn)),
          });
        } catch (err) {
          if (!res.destroyed) return sendJson(res, 400, { error: err.message });
        }
        return;
      }

      const productionMatch = pathname.match(/^\/api\/games\/([A-Za-z0-9_-]+)\/highlights\/(preview|estimate|suggest)$/);
      if (productionMatch) {
        const [, id, action] = productionMatch;
        if (!isValidGameId(id)) return sendJson(res, 400, { error: 'Invalid game id' });
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) return sendJson(res, 404, { error: 'Analyze the game first.' });
        const videoPath = fs.existsSync(loaded.p.rawPath) ? loaded.p.rawPath : loaded.p.editedPath;
        const cacheDir = path.join(currentDownloadsDir, '.tmp-highlights', id);
        const project = mergeHighlightsProjectUpdate(loaded.project, body.project);
        const momentId = String(body.momentId || '');
        if (action === 'estimate') {
          const google = readConfiguredAiProviders({ rootDir })[0]?.provider === 'google_ai_studio';
          const estimate = estimateHighlights({ ...loaded, project, cacheDir, google, momentId });
          return sendJson(res, 200, estimate);
        }
        if (!fs.existsSync(videoPath)) return sendJson(res, 404, { error: 'Game video missing.' });
        if (action === 'suggest') {
          const controller = new AbortController();
          res.on('close', () => controller.abort());
          try {
            const peaks = await scanHighlightAudio(tryResolveBinary('ffmpeg') || 'ffmpeg', videoPath, loaded.plan, controller.signal);
            const suggestions = peaks.filter(p => !project.moments.some(m => Math.abs(m.rawTime - p.rawTime) < 10));
            return sendJson(res, 200, { suggestions });
          } catch (err) {
            if (!res.destroyed) sendJson(res, 400, { error: err.message });
            return;
          }
        }
        if (!ensureJobIdle(res)) return;
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(momentId)) return sendJson(res, 400, { error: 'Invalid moment id' });
        fs.mkdirSync(cacheDir, { recursive: true });
        const snapshot = path.join(cacheDir, 'preview-' + crypto.randomUUID() + '.json');
        const staging = snapshot.replace(/\.json$/, '.mp4');
        const dest = path.join(cacheDir, 'preview.mp4');
        fs.writeFileSync(snapshot, JSON.stringify(project));
        const cleanup = () => {
          for (const file of [snapshot, staging]) {
            try { fs.rmSync(file, { force: true }); } catch (err) { console.warn('[highlights] Preview cleanup:', err.message); }
          }
        };
        try {
          const job = jobManager.start({
            type: 'highlights', gameId: id, label: 'Clip preview · ' + momentId,
            scriptPath: path.join(SRC_DIR, 'highlights.mjs'), cwd: rootDir,
            args: [videoPath, '--render-only', '--preview', momentId, '--project-file', snapshot, '--out', staging],
            async onComplete(job) {
              const key = normalizePathKey(dest);
              replacingVideoPaths.add(key);
              try {
                if (job.status === 'succeeded') await replaceFileSafely(staging, dest);
              } finally {
                replacingVideoPaths.delete(key);
                cleanup();
              }
            },
          });
          return sendJson(res, 200, { job });
        } catch (err) {
          cleanup();
          return sendJson(res, err.statusCode || 500, { error: err.message });
        }
      }

      const hlSaveMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights$/);
      if (hlSaveMatch) {
        let id;
        try {
          id = decodeURIComponent(hlSaveMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) {
          sendJson(res, 404, { error: `Analysis plan ${id}.plan.json not found.` });
          return;
        }
        const updated = mergeHighlightsProjectUpdate(loaded.project, body.project || body);
        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        writeFileAtomically(loaded.p.highlightsJsonPath, JSON.stringify(updated, null, 2) + '\n');
        broadcastSse('state', buildAppState());
        sendJson(res, 200, { ok: true, project: updated });
        return;
      }

      const hlStandingsMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/standings$/);
      if (hlStandingsMatch) {
        let id;
        try {
          id = decodeURIComponent(hlStandingsMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) {
          sendJson(res, 404, { error: `Analysis plan ${id}.plan.json not found.` });
          return;
        }
        const result = await fetchLeagueStandingsContext({
          siteUrl: currentSiteUrl,
          awayTeam: body.awayTeam || loaded.project.awayTeam,
          homeTeam: body.homeTeam || loaded.project.homeTeam,
          ourTeam: body.ourTeam || loaded.project.ourTeam,
          gameDate: loaded.project.date,
          boxscoreUrl: loaded.meta?.boxscoreUrl || '',
          fetchImpl,
        });
        // The lookup fills the form. Only an explicit project save persists it.
        if (!res.destroyed) sendJson(res, 200, { ok: true, ...result });
        return;
      }

      const hlScriptMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/script$/);
      if (hlScriptMatch) {
        let id;
        try {
          id = decodeURIComponent(hlScriptMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) {
          sendJson(res, 404, { error: `Analysis plan ${id}.plan.json not found.` });
          return;
        }
        const updated = mergeHighlightsProjectUpdate(loaded.project, body.project);
        const videoPath = fs.existsSync(loaded.p.rawPath)
          ? loaded.p.rawPath
          : fs.existsSync(loaded.p.editedPath)
            ? loaded.p.editedPath
            : '';
        const analytics = readJsonSafe(loaded.p.analyticsJsonPath, null);
        const cacheDir = path.join(currentDownloadsDir, '.tmp-highlights', id);
        try {
          const controller = new AbortController();
          res.once('close', () => controller.abort());
          const prior = getFileSig(loaded.p.highlightsJsonPath);
          const script = await generateCommentaryScript({
            project: updated,
            signal: controller.signal,
            plan: loaded.plan,
            meta: loaded.meta,
            boxscore: loaded.boxscore,
            analytics,
            videoPath,
            cacheDir,
            rootDir,
            fetchImpl,
          });
          if (controller.signal.aborted) return;
          if (getFileSig(loaded.p.highlightsJsonPath) !== prior) {
            return sendJson(res, 409, { error: 'The project changed during generation. Reload to review the saved version.' });
          }
          updated.script = script;
          updated.updatedAt = new Date().toISOString();
          fs.mkdirSync(currentDownloadsDir, { recursive: true });
          writeFileAtomically(loaded.p.highlightsJsonPath, JSON.stringify(updated, null, 2) + '\n');
          broadcastSse('state', buildAppState());
          sendJson(res, 200, { ok: true, project: updated, script });
        } catch (err) {
          if (!res.destroyed) sendJson(res, 400, { error: err.message });
        }
        return;
      }

      const hlRewriteSegMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/rewrite-segment$/);
      if (hlRewriteSegMatch) {
        let id;
        try {
          id = decodeURIComponent(hlRewriteSegMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const segmentId = String(body.segmentId || '').trim();
        if (!segmentId) {
          sendJson(res, 400, { error: 'segmentId is required.' });
          return;
        }
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) {
          sendJson(res, 404, { error: `Analysis plan ${id}.plan.json not found.` });
          return;
        }
        const updated = mergeHighlightsProjectUpdate(loaded.project, body.project);
        const videoPath = fs.existsSync(loaded.p.rawPath)
          ? loaded.p.rawPath
          : fs.existsSync(loaded.p.editedPath)
            ? loaded.p.editedPath
            : '';
        const analytics = readJsonSafe(loaded.p.analyticsJsonPath, null);
        const cacheDir = path.join(currentDownloadsDir, '.tmp-highlights', id);
        try {
          const controller = new AbortController();
          res.once('close', () => controller.abort());
          const prior = getFileSig(loaded.p.highlightsJsonPath);
          const rewritten = await rewriteCommentarySegment({
            signal: controller.signal,
            project: updated,
            plan: loaded.plan,
            meta: loaded.meta,
            boxscore: loaded.boxscore,
            analytics,
            segmentId,
            instruction: String(body.instruction || '').trim(),
            videoPath,
            cacheDir,
            rootDir,
            fetchImpl,
          });
          if (controller.signal.aborted) return;
          if (getFileSig(loaded.p.highlightsJsonPath) !== prior) {
            return sendJson(res, 409, { error: 'The project changed during the rewrite. Reload to review the saved version.' });
          }
          if (!updated.script || typeof updated.script !== 'object') {
            updated.script = {
              generatedAt: new Date().toISOString(),
              provider: rewritten.provider,
              model: rewritten.model,
              segments: [],
            };
          }
          const segs = Array.isArray(updated.script.segments) ? [...updated.script.segments] : [];
          const existingIdx = segs.findIndex((s) => s?.id === segmentId);
          if (existingIdx >= 0) segs[existingIdx] = rewritten.segment;
          else segs.push(rewritten.segment);
          updated.script.segments = segs;
          if (segs.length === 1) {
            updated.script.provider = rewritten.provider;
            updated.script.model = rewritten.model;
          }
          updated.updatedAt = new Date().toISOString();
          fs.mkdirSync(currentDownloadsDir, { recursive: true });
          writeFileAtomically(loaded.p.highlightsJsonPath, JSON.stringify(updated, null, 2) + '\n');
          broadcastSse('state', buildAppState());
          sendJson(res, 200, {
            ok: true,
            segment: rewritten.segment,
            project: updated,
            provider: rewritten.provider,
            model: rewritten.model,
            usedVideoAnalysis: rewritten.usedVideoAnalysis,
          });
        } catch (err) {
          if (!res.destroyed) sendJson(res, 400, { error: err.message });
        }
        return;
      }

      const hlPreviewPostMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/preview-audio$/);
      if (hlPreviewPostMatch) {
        let id;
        try {
          id = decodeURIComponent(hlPreviewPostMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const geminiKey = readConfiguredAiProviders({ rootDir }).find((prov) => prov.provider === 'google_ai_studio')?.apiKey || '';
        if (!geminiKey) {
          sendJson(res, 400, { error: 'Configure a Google AI Studio API key in Settings to synthesize Gemini TTS previews.' });
          return;
        }
        const cacheDir = path.join(currentDownloadsDir, '.tmp-highlights', id);
        const ffprobeBin = tryResolveBinary('ffprobe');
        try {
          const resTts = await synthesizeCommentarySegment({
            segment: body.segment,
            settings: body.settings,
            cacheDir,
            apiKey: geminiKey,
            fetchImpl,
            ffprobeBin,
          });
          if (!resTts.filename) {
            sendJson(res, 400, { error: 'Add at least one spoken line before previewing audio.' });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            audioUrl: `/api/games/${encodeURIComponent(id)}/highlights/preview-audio/${encodeURIComponent(resTts.filename)}`,
            durationSec: resTts.durationSec,
            cached: resTts.cached,
          });
        } catch (err) {
          sendJson(res, 400, { error: err.message });
        }
        return;
      }

      const hlDesignVoicesMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/design-voices$/);
      if (hlDesignVoicesMatch) {
        let id;
        try {
          id = decodeURIComponent(hlDesignVoicesMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const geminiKey = readConfiguredAiProviders({ rootDir }).find((prov) => prov.provider === 'google_ai_studio')?.apiKey || '';
        if (!geminiKey) {
          sendJson(res, 400, { error: 'Configure a Google AI Studio API key in Settings to design custom hockey voices.' });
          return;
        }
        const sampleDir = path.join(currentDownloadsDir, '.tmp-highlights', '_voices');
        try {
          const voices = await designHockeyBroadcastVoices({
            rootDir,
            sampleDir,
            apiKey: geminiKey,
            personality: body.personality,
            ttsModel: body.ttsModel || 'gemini-3.8-flash-tts',
            fetchImpl,
          });
          const sampleUrls = {
            playByPlay: voices.playByPlay?.sampleFile
              ? `/api/games/${encodeURIComponent(id)}/highlights/voice-sample/${encodeURIComponent(voices.playByPlay.sampleFile)}`
              : '',
            color: voices.color?.sampleFile
              ? `/api/games/${encodeURIComponent(id)}/highlights/voice-sample/${encodeURIComponent(voices.color.sampleFile)}`
              : '',
          };
          sendJson(res, 200, { ok: true, voices, sampleUrls });
        } catch (err) {
          sendJson(res, 400, { error: err.message });
        }
        return;
      }

      const hlRenderMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/render$/);
      if (hlRenderMatch) {
        let id;
        try {
          id = decodeURIComponent(hlRenderMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) {
          sendJson(res, 400, { error: 'Analysis plan (.plan.json) is required before rendering highlights.' });
          return;
        }
        const videoPath = fs.existsSync(loaded.p.rawPath)
          ? loaded.p.rawPath
          : fs.existsSync(loaded.p.editedPath)
            ? loaded.p.editedPath
            : '';
        if (!videoPath) {
          sendJson(res, 400, { error: 'Raw or edited video is required before rendering highlights.' });
          return;
        }
        if (!ensureJobIdle(res)) return;
        const updated = mergeHighlightsProjectUpdate(loaded.project, body.project);
        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        writeFileAtomically(loaded.p.highlightsJsonPath, JSON.stringify(updated, null, 2) + '\n');

        const staging = path.join(currentDownloadsDir, `.tmp-highlights-render-pid${process.pid}.${id}-${crypto.randomUUID()}.mp4`);
        const stagingChapters = staging.replace(/\.mp4$/, '.chapters.txt');
        const snapshot = staging.replace(/\.mp4$/, '.project.json');
        writeFileAtomically(snapshot, JSON.stringify(updated));
        const args = [videoPath, '--render-only', '--project-file', snapshot, '--out', staging, '--chapters-out', stagingChapters];
        try {
          const job = jobManager.start({
            type: 'highlights',
            gameId: id,
            label: 'Rendering highlight reel',
            scriptPath: path.join(SRC_DIR, 'highlights.mjs'),
            args,
            cwd: rootDir,
            async onComplete(job) {
              const destKey = normalizePathKey(loaded.p.highlightsVideoPath);
              replacingVideoPaths.add(destKey);
              try {
                if (job.status !== 'succeeded') return;
                await replaceFileSafely(staging, loaded.p.highlightsVideoPath);
                if (fs.existsSync(stagingChapters)) {
                  try {
                    await replaceFileSafely(stagingChapters, loaded.p.highlightsChaptersPath);
                  } catch (err) {
                    console.warn('[highlights] Reel saved, but chapters could not be replaced:', err.message);
                  }
                }
              } finally {
                replacingVideoPaths.delete(destKey);
                await fs.promises.rm(staging, { force: true }).catch(() => {});
                await fs.promises.rm(stagingChapters, { force: true }).catch(() => {});
                await fs.promises.rm(snapshot, { force: true }).catch(() => {});
              }
            },
          });
          sendJson(res, 200, { ok: true, job, project: updated });
        } catch (err) {
          await fs.promises.rm(snapshot, { force: true }).catch(() => {});
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      const hlShortPostMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/short$/);
      if (hlShortPostMatch) {
        let id;
        try {
          id = decodeURIComponent(hlShortPostMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const momentId = String(body.momentId || '').trim();
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(momentId)) {
          sendJson(res, 400, { error: 'Invalid moment id' });
          return;
        }
        const loaded = loadOrInitHighlightsProject(id);
        if (!loaded) {
          sendJson(res, 400, { error: 'Analysis plan (.plan.json) is required before rendering a short.' });
          return;
        }
        const videoPath = fs.existsSync(loaded.p.rawPath)
          ? loaded.p.rawPath
          : fs.existsSync(loaded.p.editedPath)
            ? loaded.p.editedPath
            : '';
        if (!videoPath) {
          sendJson(res, 400, { error: 'Raw or edited video is required before rendering a short.' });
          return;
        }
        if (!ensureJobIdle(res)) return;
        const updated = mergeHighlightsProjectUpdate(loaded.project, body.project);
        fs.mkdirSync(currentDownloadsDir, { recursive: true });
        writeFileAtomically(loaded.p.highlightsJsonPath, JSON.stringify(updated, null, 2) + '\n');

        const safeMomentId = momentId.replace(/[^A-Za-z0-9_-]/g, '_');
        const destShortPath = path.join(currentDownloadsDir, `${id}.short-${safeMomentId}.mp4`);
        const staging = path.join(currentDownloadsDir, `.tmp-short-pid${process.pid}.${id}-${crypto.randomUUID()}.mp4`);
        const snapshot = staging.replace(/\.mp4$/, '.project.json');
        writeFileAtomically(snapshot, JSON.stringify(updated));
        const args = [videoPath, '--render-only', '--project-file', snapshot, '--short', momentId, '--out', staging];
        try {
          const job = jobManager.start({
            type: 'highlights',
            gameId: id,
            label: `Exporting 9:16 Short (${safeMomentId})`,
            scriptPath: path.join(SRC_DIR, 'highlights.mjs'),
            args,
            cwd: rootDir,
            async onComplete(job) {
              const destKey = normalizePathKey(destShortPath);
              replacingVideoPaths.add(destKey);
              try {
                if (job.status !== 'succeeded') return;
                await replaceFileSafely(staging, destShortPath);
              } finally {
                replacingVideoPaths.delete(destKey);
                await fs.promises.rm(staging, { force: true }).catch(() => {});
                await fs.promises.rm(snapshot, { force: true }).catch(() => {});
              }
            },
          });
          sendJson(res, 200, { ok: true, job, project: updated });
        } catch (err) {
          await fs.promises.rm(snapshot, { force: true }).catch(() => {});
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      const hlShortRevealMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/short\/reveal$/);
      if (hlShortRevealMatch) {
        let id;
        try {
          id = decodeURIComponent(hlShortRevealMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const filename = String(body.filename || '').trim();
        if (
          !isValidGameId(id) ||
          !/^[A-Za-z0-9_-]+\.short-[A-Za-z0-9_-]+\.mp4$/.test(filename) ||
          !filename.startsWith(`${id}.short-`)
        ) {
          sendJson(res, 400, { error: 'Invalid short filename' });
          return;
        }
        const filePath = path.join(currentDownloadsDir, filename);
        if (!fs.existsSync(filePath)) {
          sendJson(res, 404, { error: 'Short video not found.' });
          return;
        }
        try {
          await revealFileImpl(filePath);
          sendJson(res, 200, { ok: true });
        } catch (err) {
          sendJson(res, 500, { error: err.message || 'Could not reveal the short.' });
        }
        return;
      }

      const hlRevealMatch = pathname.match(/^\/api\/games\/([^/]+)\/highlights\/reveal$/);
      if (hlRevealMatch) {
        let id;
        try {
          id = decodeURIComponent(hlRevealMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        if (!isValidGameId(id)) {
          sendJson(res, 400, { error: 'Invalid game id' });
          return;
        }
        const p = gamePaths(id);
        if (!fs.existsSync(p.highlightsVideoPath)) {
          sendJson(res, 404, { error: 'Highlight video not rendered yet.' });
          return;
        }
        try {
          await revealFileImpl(p.highlightsVideoPath);
          sendJson(res, 200, { ok: true });
        } catch (err) {
          sendJson(res, 500, { error: err.message || 'Could not reveal the highlight reel.' });
        }
        return;
      }

      // Cancel / stdin for active jobs
      const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
      if (cancelMatch) {
        const jobId = decodeURIComponent(cancelMatch[1]);
        const ok = jobManager.cancel(jobId);
        sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Active job not found' });
        return;
      }

      const stdinMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/stdin$/);
      if (stdinMatch) {
        const jobId = decodeURIComponent(stdinMatch[1]);
        const ok = jobManager.sendInput(jobId, body.data ?? '\n');
        sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Job stdin is not available' });
        return;
      }

      const runGameSync = async (res, automatic, task) => {
        if (automatic && (syncingBlackBear || getBusyState().busy)) {
          sendJson(res, 200, { ok: true, skipped: true });
          return;
        }
        if (!ensureJobIdle(res, true)) return;
        if (automatic) {
          const recent = Date.now() - (library.blackbear?.at || 0) < 6 * 3600000;
          if (recent || Date.now() - lastAutoAttempt < 15 * 60000) {
            sendJson(res, 200, { ok: true, skipped: true });
            return;
          }
          lastAutoAttempt = Date.now();
          backgroundSync = new AbortController();
        }
        syncingBlackBear = true;
        try {
          syncStatusAndIdle();
          broadcastSse('state', buildAppState());
          await task(backgroundSync?.signal);
        } finally {
          syncingBlackBear = false;
          backgroundSync = null;
          syncStatusAndIdle();
          broadcastSse('state', buildAppState());
        }
      };

      if (pathname === '/api/refresh-games') {
        await runGameSync(res, Boolean(body.automatic), async (signal) => {
          const [leagueRes, bbRes] = await Promise.allSettled([
            refreshSiteGames(),
            syncBlackBearImpl(signal),
          ]);
          const leagueOk = Boolean(leagueRes.status === 'fulfilled' && leagueRes.value?.ok);
          let blackbearOk = false;
          let count = 0;
          let blackbearError = '';
          if (bbRes.status === 'fulfilled') {
            const blackBearGames = bbRes.value;
            library.update('blackbear', blackBearGames);
            blackbearOk = true;
            count = blackBearGames.length;
          } else {
            blackbearError = bbRes.reason instanceof BlackBearSyncError
              ? bbRes.reason.message
              : 'Could not sync BlackBear TV. Check your connection and browser, or paste a game link.';
          }
          if (!leagueOk && !blackbearOk) {
            sendJson(res, 502, { ok: false, leagueOk: false, blackbearOk: false, error: blackbearError });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            leagueOk,
            blackbearOk,
            count,
            ...(blackbearError ? { blackbearError } : {}),
          });
        });
        return;
      }

      if (pathname === '/api/sync-blackbear') {
        await runGameSync(res, Boolean(body.automatic), async (signal) => {
          try {
            const blackBearGames = await syncBlackBearImpl(signal);
            library.update('blackbear', blackBearGames);
            sendJson(res, 200, { ok: true, count: blackBearGames.length });
          } catch (err) {
            sendJson(res, 502, { error: err instanceof BlackBearSyncError ? err.message : 'Could not sync BlackBear TV. Check your connection and browser, or paste a game link.' });
          }
        });
        return;
      }

      // Refresh league games.json
      if (pathname === '/api/refresh-site-games') {
        const r = await refreshSiteGames();
        sendJson(res, 200, { ok: r.ok, siteGamesError });
        return;
      }

      // Setup: update root .env (TEAM_NAME, SITE_URL, VIDEOS_DIR)
      if (pathname === '/api/setup/env') {
        let nextTeam = undefined;
        if (body.teamName !== undefined) {
          const rawTeam = String(body.teamName).trim();
          if (rawTeam === '') {
            nextTeam = '';
          } else {
            const resolved = resolveTeamSelection(rawTeam);
            if (resolved.action === 'invalid') {
              sendJson(res, 400, { error: resolved.error });
              return;
            }
            nextTeam = resolved.action === 'clear' ? '' : resolved.team;
          }
        }

        let nextSiteUrl = undefined;
        let siteUrlChanged = false;
        if (body.siteUrl !== undefined) {
          const rawSite = String(body.siteUrl).trim();
          if (rawSite === '') {
            nextSiteUrl = '';
          } else if (!/^https?:\/\/\S+/i.test(rawSite)) {
            sendJson(res, 400, { error: 'SITE_URL must start with http:// or https://' });
            return;
          } else {
            nextSiteUrl = normalizeSiteUrl(rawSite);
          }
          siteUrlChanged = (nextSiteUrl || DEFAULT_SITE_URL) !== currentSiteUrl;
        }

        let nextVideosDir = undefined;
        let resolvedNextDownloadsDir = null;
        if (body.videosDir !== undefined) {
          if (syncingBlackBear || getBusyState().busy) {
            sendJson(res, 409, { error: 'Wait for the active task or update to finish before changing the Videos Folder.' });
            return;
          }
          const rawVideosDir = String(body.videosDir).trim();
          if (rawVideosDir === '') {
            nextVideosDir = '';
            resolvedNextDownloadsDir = defaultDownloadsDir;
          } else {
            const resolved = path.resolve(rootDir, rawVideosDir);
            if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
              sendJson(res, 400, { error: 'Videos folder path points to a file, not a folder.' });
              return;
            }
            try {
              fs.mkdirSync(resolved, { recursive: true });
            } catch (err) {
              sendJson(res, 400, { error: `Could not use that folder: ${err.message}` });
              return;
            }
            nextVideosDir = resolved;
            resolvedNextDownloadsDir = resolved;
          }
        }

        const envPath = path.join(rootDir, '.env');
        const existingEnv = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        const updates = {};
        if (nextTeam !== undefined) updates.TEAM_NAME = nextTeam;
        if (nextSiteUrl !== undefined) updates.SITE_URL = nextSiteUrl;
        if (nextVideosDir !== undefined) updates.VIDEOS_DIR = nextVideosDir;
        const updatedText = upsertEnvVars(existingEnv, updates);
        fs.mkdirSync(rootDir, { recursive: true });
        fs.writeFileSync(envPath, updatedText, 'utf8');

        if (rootDir === defaultDataDir) {
          if (nextTeam !== undefined) {
            if (nextTeam) process.env.TEAM_NAME = nextTeam;
            else delete process.env.TEAM_NAME;
          }
          if (nextSiteUrl !== undefined) {
            if (nextSiteUrl) process.env.SITE_URL = nextSiteUrl;
            else delete process.env.SITE_URL;
          }
          if (nextVideosDir !== undefined) {
            if (nextVideosDir) process.env.VIDEOS_DIR = nextVideosDir;
            else delete process.env.VIDEOS_DIR;
          }
        }

        // Apply settings only after all fields have passed validation and the file was saved.
        if (siteUrlChanged) {
          currentSiteUrl = nextSiteUrl || DEFAULT_SITE_URL;
          siteGamesData = null;
          library = openLibraryCache(rootDir, currentSiteUrl);
          lastAutoAttempt = 0;
        }
        const videosDirChanged = Boolean(resolvedNextDownloadsDir && resolvedNextDownloadsDir !== currentDownloadsDir);
        if (videosDirChanged) {
          currentDownloadsDir = resolvedNextDownloadsDir;
          onVideosDir?.(currentDownloadsDir);
        }
        analyticsHandlers.clear();
        if (siteUrlChanged) {
          await refreshSiteGames();
        }
        if (videosDirChanged || siteUrlChanged) broadcastSse('state', buildAppState());
        sendJson(res, 200, { ok: true, setup: collectSetupStatus(rootDir), downloadsDir: currentDownloadsDir });
        return;
      }

      // Setup: update .auth/ai.json
      if (pathname === '/api/setup/ai') {
        if (!body.providers || typeof body.providers !== 'object' || Array.isArray(body.providers)) {
          sendJson(res, 400, { error: 'providers must be an object map' });
          return;
        }
        const aiPath = path.join(rootDir, '.auth', 'ai.json');
        const existing = readJsonSafe(aiPath, { providers: [] });
        const merged = mergeAiProviders(existing, body.providers);
        fs.mkdirSync(path.dirname(aiPath), { recursive: true });
        fs.writeFileSync(aiPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
        analyticsHandlers.clear();
        sendJson(res, 200, { ok: true, setup: collectSetupStatus(rootDir) });
        return;
      }

      // Setup: install .auth/youtube-client.json
      if (pathname === '/api/setup/youtube-client') {
        let parsed = null;
        if (body.clientJson && typeof body.clientJson === 'object') {
          parsed = body.clientJson;
        } else if (typeof body.sourcePath === 'string' && body.sourcePath.trim()) {
          const cleanedPath = resolveUserPath(body.sourcePath);
          if (!cleanedPath || !fs.existsSync(cleanedPath)) {
            sendJson(res, 400, { error: `File not found: ${cleanedPath}` });
            return;
          }
          try {
            parsed = JSON.parse(fs.readFileSync(cleanedPath, 'utf8'));
          } catch (err) {
            sendJson(res, 400, { error: `Invalid JSON file: ${err.message}` });
            return;
          }
        } else {
          sendJson(res, 400, { error: 'Provide sourcePath or clientJson.' });
          return;
        }

        const creds = parsed?.installed || parsed?.web;
        if (!creds?.client_id || !creds?.client_secret) {
          sendJson(res, 400, {
            error: 'JSON does not look like a Google OAuth Desktop client secret (missing client_id/client_secret).',
          });
          return;
        }

        const destPath = path.join(rootDir, '.auth', 'youtube-client.json');
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
        sendJson(res, 200, { ok: true, setup: collectSetupStatus(rootDir) });
        return;
      }

      // Setup: launch interactive BlackBear TV login job
      if (pathname === '/api/setup/login') {
        if (!ensureJobIdle(res)) return;
        try {
          const job = jobManager.start({
            type: 'login',
            gameId: null,
            label: 'BlackBear TV Login',
            scriptPath: path.join(SRC_DIR, 'download.mjs'),
            args: ['--login'],
            cwd: rootDir,
            allowStdin: true,
          });
          sendJson(res, 200, { ok: true, job });
        } catch (err) {
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      // Setup: launch interactive YouTube OAuth flow
      if (pathname === '/api/setup/yt-auth') {
        if (!ensureJobIdle(res)) return;
        try {
          const job = jobManager.start({
            type: 'yt-auth',
            gameId: null,
            label: 'YouTube OAuth',
            scriptPath: path.join(SRC_DIR, 'upload.mjs'),
            args: ['--auth'],
            cwd: rootDir,
          });
          sendJson(res, 200, { ok: true, job });
        } catch (err) {
          sendJson(res, err.statusCode || 500, { error: err.message });
        }
        return;
      }

      // Setup: open videos / data folder in OS file explorer
      if (pathname === '/api/setup/open-folder') {
        const target = body.target === 'data' ? rootDir : currentDownloadsDir;
        try {
          fs.mkdirSync(target, { recursive: true });
          openFolderImpl(target);
          sendJson(res, 200, { ok: true, path: target });
        } catch (err) {
          sendJson(res, 500, { error: err.message || 'Could not open folder' });
        }
        return;
      }

      // Setup: pick videos folder via OS native dialog
      if (pathname === '/api/setup/pick-folder') {
        if (folderPickerOpen) {
          sendJson(res, 409, { error: 'Folder picker is already open.' });
          return;
        }
        folderPickerOpen = true;
        try {
          const result = await pickFolderImpl(currentDownloadsDir);
          sendJson(res, 200, {
            ok: true,
            canceled: Boolean(result?.canceled),
            path: result?.path || '',
          });
        } catch (err) {
          sendJson(res, err?.statusCode || 500, { error: err?.message || 'Could not open folder picker' });
        } finally {
          folderPickerOpen = false;
        }
        return;
      }

      const triggerPostResponseShutdown = (fn) => {
        let ran = false;
        const run = () => {
          if (ran) return;
          ran = true;
          Promise.resolve(fn()).catch(() => {});
        };
        res.once('finish', run);
        if (res.writableFinished) {
          setImmediate(run);
        }
      };

      // Updates: check & install
      if (pathname === '/api/updates/check') {
        if (isUpdateInProgress()) {
          sendJson(res, 409, { error: 'An update is already downloading or installing.' });
          return;
        }
        await refreshUpdates();
        sendJson(res, 200, updateState);
        return;
      }

      if (pathname === '/api/updates/install') {
        if (!ensureJobIdle(res, true)) return;
        if (isUpdateInProgress()) {
          sendJson(res, 409, { error: 'An update is already downloading or installing.' });
          return;
        }
        if (!updateState.info && activeUpdateCheckPromise) {
          await activeUpdateCheckPromise;
          if (!ensureJobIdle(res, true)) return;
          if (isUpdateInProgress()) {
            sendJson(res, 409, { error: 'An update is already downloading or installing.' });
            return;
          }
        }
        if (
          !updateState.info?.available ||
          !updateState.info?.canAutoInstall ||
          !updateState.info?.installerAsset ||
          !updateState.info?.checksumAsset
        ) {
          sendJson(res, 400, { error: 'No verified auto-installable update is currently available.' });
          return;
        }
        try {
          updateState.status = 'downloading';
          updateState.error = '';
          updateState.progress = {
            pct: 0,
            downloadedBytes: 0,
            totalBytes: updateState.info.installerAsset.size || 0,
          };
          syncStatusAndIdle();
          broadcastSse('state', buildAppState());
          broadcastSse('update-progress', { status: 'downloading', ...updateState.progress });

          let lastEmit = 0;
          const dl = await updateDownloader({
            installerAsset: updateState.info.installerAsset,
            checksumAsset: updateState.info.checksumAsset,
            fetchImpl,
            onProgress: (prog) => {
              updateState.progress = prog;
              const now = Date.now();
              if (now - lastEmit >= 150 || prog.pct === 100) {
                lastEmit = now;
                broadcastSse('update-progress', { status: 'downloading', ...prog });
              }
            },
          });

          if (!dl || dl.verified !== true || !dl.installerPath) {
            throw new Error('Update checksum verification failed; refusing to run unverified installer.');
          }

          if (hasActiveJob()) {
            updateState.status = 'error';
            updateState.progress = null;
            updateState.error = 'Update paused because another task became active.';
            syncStatusAndIdle();
            broadcastSse('state', buildAppState());
            sendJson(res, 409, { error: updateState.error });
            return;
          }

          updateState.status = 'installing';
          updateState.progress = {
            pct: 100,
            downloadedBytes: updateState.progress?.downloadedBytes || 0,
            totalBytes: updateState.progress?.totalBytes || 0,
          };
          syncStatusAndIdle();
          broadcastSse('update-progress', { status: 'installing', ...updateState.progress });

          if (onUpdateReady) {
            await onUpdateReady(dl.installerPath);
          } else {
            await updateLauncher(dl.installerPath);
          }

          sendJson(res, 200, {
            ok: true,
            installing: true,
            version: updateState.info.latestVersion,
            verified: true,
          });

          triggerPostResponseShutdown(() =>
            closeAll().then(() => {
              onUpdateShutdown?.();
            })
          );
        } catch (err) {
          updateState.status = 'error';
          updateState.progress = null;
          updateState.error = err?.message || 'Update failed';
          syncStatusAndIdle();
          broadcastSse('state', buildAppState());
          sendJson(res, 500, { error: updateState.error });
        }
        return;
      }

      // Graceful shutdown
      if (pathname === '/api/shutdown') {
        if (!ensureJobIdle(res)) return;
        sendJson(res, 200, { ok: true });
        triggerPostResponseShutdown(() =>
          closeAll().then(() => {
            onShutdown?.();
          })
        );
        return;
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  };

  server = http.createServer((req, res) => {
    handleRequest(req, res).catch(err => {
      console.error('[studio] Request failed:', err.message);
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { error: 'Studio could not complete this request.' });
    }).finally(() => {
      if (activeHighlightsRequests.delete(res)) syncStatusAndIdle();
    });
  });

  try {
    listeningPort = await listenForBrowser(server, port, host);
  } catch (err) {
    if (!explicitPort && port !== 0 && err?.code === 'EADDRINUSE') {
      listeningPort = await listenForBrowser(server, 0, host);
    } else {
      clearInterval(sseKeepalive);
      throw err;
    }
  }

  await refreshSiteGames();
  const url = `http://${host}:${listeningPort}/`;

  if (runtimeFilePath) {
    fs.mkdirSync(path.dirname(runtimeFilePath), { recursive: true });
    fs.writeFileSync(
      runtimeFilePath,
      JSON.stringify(
        {
          url,
          port: listeningPort,
          pid: process.pid,
          token: studioToken,
          version: getAppVersion(),
          dataDir: rootDir,
        },
        null,
        2
      ),
      'utf8'
    );
    wroteRuntimeFile = true;
  }

  if (checkUpdates) {
    refreshUpdates().catch(() => {});
  }

  syncStatusAndIdle();
  onVideosDir?.(currentDownloadsDir);

  if (emitReadyLine) {
    console.log(`READY ${url}`);
  }

  if (openInBrowser) {
    console.log(`Foundry Hockey Studio running at ${url}`);
    if (isPackagedApp()) {
      console.log('You can keep this window minimized. Click "Close Studio" in the browser or close this window to stop.');
    } else {
      console.log('Press Ctrl+C in terminal or click "Stop Server" in the browser to shut down.');
    }
    openBrowser(url);
  }

  return {
    server,
    port: listeningPort,
    url,
    token: studioToken,
    isBusy: () => getBusyState().busy,
    getConnectedTabCount: () => connectedTabs.size,
    close: closeAll,
  };
}

function isSameFilePath(a, b) {
  if (!a || !b) return false;
  const resolveReal = (p) => {
    const abs = path.resolve(p);
    try {
      return typeof fs.realpathSync?.native === 'function' ? fs.realpathSync.native(abs) : fs.realpathSync(abs);
    } catch {
      return abs;
    }
  };
  const ra = resolveReal(a);
  const rb = resolveReal(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

const isCliEntry = isSameFilePath(process.argv[1], fileURLToPath(import.meta.url));
if (isCliEntry) {
  let cliArgs;
  try {
    cliArgs = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  if (cliArgs.help) {
    printHelp();
    process.exit(0);
  }

  process.title = 'Foundry Hockey Studio';

  const runtimeFile = getRuntimeFilePath();
  if (cliArgs.openInBrowser && runtimeFile) {
    const existing = await checkRunningStudio(runtimeFile);
    if (existing.running) {
      console.log(`Foundry Hockey Studio is already running at ${existing.url}`);
      openBrowser(existing.url);
      await new Promise((r) => setTimeout(r, 150));
      process.exit(0);
    }
  }

  const studio = await startStudioServer({
    port: cliArgs.port,
    explicitPort: cliArgs.explicitPort,
    openInBrowser: cliArgs.openInBrowser,
    siteUrl: cliArgs.siteUrl,
    emitReadyLine: true,
    checkUpdates: true,
    onShutdown: () => process.exit(0),
    onUpdateShutdown: () => process.exit(0),
  });

  const shutdownAndExit = async () => {
    await studio.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdownAndExit);
  process.on('SIGTERM', shutdownAndExit);
}
