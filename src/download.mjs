import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { getInstallHint, tryResolveBinary } from './ffmpeg.mjs';
import { loadEnvFile } from './ai-providers.mjs';
import { getDataDir, getVideosDir } from './paths.mjs';
import { detectBrowserOption } from './browser.mjs';

const DATA_DIR = getDataDir();
loadEnvFile(DATA_DIR);
const AUTH_DIR = path.join(DATA_DIR, '.auth', 'browser-profile');
const DOWNLOADS_DIR = getVideosDir(DATA_DIR);
const BASE_URL = 'https://blackbearsports.tv';

function parseArgs(argv) {
  const args = {
    login: false,
    headed: false,
    sniffOnly: false,
    timeoutSec: 45,
    out: null,
    target: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--login') args.login = true;
    else if (arg === '--headed') args.headed = true;
    else if (arg === '--sniff-only') args.sniffOnly = true;
    else if (arg === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (arg === '--timeout' && argv[i + 1]) args.timeoutSec = Number(argv[++i]) || 30;
    else if (!arg.startsWith('-') && !args.target) args.target = arg;
  }
  return args;
}

function normalizeWatchUrl(target) {
  if (!target) return null;
  if (/^\d+$/.test(target)) return `${BASE_URL}/watch/${target}`;
  return target;
}

function extractWatchId(url) {
  const match = url.match(/\/watch\/(\d+)/);
  return match ? match[1] : `game-${Date.now()}`;
}

export function isBlackBearAuthSuccessResponse(url, method, status) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
    return null;
  }
  const m = String(method || '').toUpperCase();
  if (
    m === 'POST' &&
    status >= 200 &&
    status < 300 &&
    /\/api\/(?:v\d+\/)?auth\/(?:login|social(?:\/[^/]+)?|register|add_session)$/i.test(u.pathname)
  ) {
    return 'login';
  }
  if (m === 'GET' && status >= 200 && status < 300 && /\/api\/(?:auth-check|profile|user\/access)$/i.test(u.pathname)) {
    return 'auth-check-ok';
  }
  if (m === 'GET' && (status === 401 || status === 403) && /\/api\/auth-check$/i.test(u.pathname)) {
    return 'auth-check-unauth';
  }
  return null;
}

export async function waitForLogin(
  context,
  { page = null, settleMs = 1500, input = process.stdin, output = process.stdout, log = console.log } = {}
) {
  const rl = readline.createInterface({ input, output });
  const attachedPages = new Set();
  let sawUnauthenticated = false;
  let alreadyAuthenticated = false;
  let finished = false;
  let settleTimer = null;

  let resolveLogin;
  const promise = new Promise((resolve) => {
    resolveLogin = resolve;
  });

  const onResponse = (res) => {
    if (finished) return;
    const url = typeof res?.url === 'function' ? res.url() : res?.url;
    const status = typeof res?.status === 'function' ? res.status() : res?.status;
    const req = typeof res?.request === 'function' ? res.request() : res?.request;
    const method = typeof req?.method === 'function' ? req.method() : req?.method || 'GET';
    const signal = isBlackBearAuthSuccessResponse(url, method, Number(status));
    if (!signal) return;
    if (signal === 'auth-check-unauth') {
      sawUnauthenticated = true;
      return;
    }
    if (signal === 'login' || (signal === 'auth-check-ok' && sawUnauthenticated)) {
      if (!settleTimer) {
        log('Sign-in detected! Saving session...');
        settleTimer = setTimeout(() => finish('auto'), settleMs);
      }
      return;
    }
    if (signal === 'auth-check-ok' && !alreadyAuthenticated) {
      alreadyAuthenticated = true;
      log(
        'Existing BlackBear TV session detected. Close the browser or click Save session to keep it, or sign out to switch accounts.'
      );
    }
  };

  const attachPage = (p) => {
    if (!p || attachedPages.has(p) || typeof p.on !== 'function') return;
    attachedPages.add(p);
    p.on('response', onResponse);
  };

  const onContextClose = () => finish('closed');

  function finish(reason) {
    if (finished) return;
    finished = true;
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (typeof context?.off === 'function') {
      context.off('page', attachPage);
      context.off('close', onContextClose);
    } else if (typeof context?.removeListener === 'function') {
      context.removeListener('page', attachPage);
      context.removeListener('close', onContextClose);
    }
    for (const p of attachedPages) {
      if (typeof p.off === 'function') p.off('response', onResponse);
      else if (typeof p.removeListener === 'function') p.removeListener('response', onResponse);
    }
    attachedPages.clear();
    rl.close();
    if (input === process.stdin) {
      process.stdin.unref?.();
    }
    resolveLogin({ reason });
  }

  attachPage(page);
  for (const existing of context?.pages?.() || []) {
    attachPage(existing);
  }
  if (typeof context?.on === 'function') {
    context.on('page', attachPage);
    context.on('close', onContextClose);
  }

  rl.question(
    'Sign in to blackbearsports.tv in the browser window (or press Enter here / close the browser to finish)...\n',
    () => finish('stdin')
  );

  return promise;
}

function isPreRoll(url) {
  const lowerUrl = url.toLowerCase();
  return /\/pre-?rolls?\//.test(lowerUrl) || lowerUrl.includes('preroll');
}

function isCandidateStream(url, contentType = '') {
  const lowerUrl = url.toLowerCase();
  const lowerType = contentType.toLowerCase();

  // Ignore individual media segments and pre-roll ads
  if (/\.(ts|m4s|aac|vtt)(\?|$)/.test(lowerUrl)) return false;
  if (isPreRoll(lowerUrl)) return false;

  if (
    lowerUrl.includes('.m3u8') ||
    lowerUrl.includes('.mpd') ||
    lowerType.includes('application/vnd.apple.mpegurl') ||
    lowerType.includes('application/x-mpegurl') ||
    lowerType.includes('application/dash+xml')
  ) {
    return true;
  }

  if (/\.mp4(\?|$)/.test(lowerUrl) || lowerType.includes('video/mp4')) {
    return true;
  }

  return false;
}

function scoreStream(candidate) {
  const u = candidate.url.toLowerCase();
  let score = 0;
  if (u.includes('master') || u.includes('playlist') || u.includes('index')) score += 20;
  if (u.includes('.m3u8')) score += 15;
  if (u.includes('.mpd')) score += 10;
  if (u.includes('.mp4')) score += 5;
  if (u.includes('1080')) score += 4;
  if (u.includes('720')) score += 2;
  if (u.includes('preview') || u.includes('trailer') || u.includes('promo')) score -= 50;
  return score;
}

async function writeNetscapeCookies(context, filePath) {
  const cookies = await context.cookies();
  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of cookies) {
    const domain = c.domain;
    const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expires = c.expires && c.expires > 0 ? Math.floor(c.expires) : 0;
    lines.push([domain, includeSubdomains, c.path || '/', secure, expires, c.name, c.value].join('\t'));
  }
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
}

function resolveLaunchBrowser() {
  const browser = detectBrowserOption();
  if (!browser.ok) {
    throw new Error(
      'No supported browser found (Microsoft Edge, Google Chrome, or Playwright Chromium). ' +
        'Install Microsoft Edge / Chrome or run: npx playwright install chromium'
    );
  }
  return browser;
}

async function runLogin() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const browser = resolveLaunchBrowser();
  console.log(`Opening ${browser.label} with persistent profile at:\n  ${AUTH_DIR}`);
  const context = await chromium.launchPersistentContext(AUTH_DIR, {
    headless: false,
    viewport: { width: 1280, height: 800 },
    ...browser.launchOptions,
  });

  const page = context.pages()[0] || (await context.newPage());
  console.log(
    '\nLog in to blackbearsports.tv in the browser window. Studio will detect sign-in and save your session automatically.'
  );
  const loginPromise = waitForLogin(context, { page });
  try {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await loginPromise;
  } finally {
    await context.close().catch(() => {});
  }
  console.log('Session saved.');
}

function normalizeTeamName(name) {
  return (name || '').trim().replace(/\bSk8\s+Balls\b/gi, 'Sk8Balls');
}

function extractMetadata(eventJson, gameCenterJson, watchUrl) {
  const gc = gameCenterJson?.game_center;
  const gi = gc?.game_info;
  if (gi?.isodate && gi?.home_name && gi?.away_name) {
    const home = normalizeTeamName(gi.home_name);
    const away = normalizeTeamName(gi.away_name);
    const rawEvents = gc?.live?.events
      ? (Array.isArray(gc.live.events) ? gc.live.events : Object.values(gc.live.events).flat())
      : [];
    const scoringSummary = rawEvents
      .filter((e) => e?.type === 'goal')
      .map((g, idx) => {
        const isHome = String(g.team_id) === String(gi.home_id);
        return {
          goalNum: idx + 1,
          period: String(g.period || ''),
          clockTime: (g.time || '').trim(),
          scoringSide: isHome ? 'left' : 'right',
          team: isHome ? home : away,
          goalType: (g.goal_type_name || '').trim(),
          scorer: (g.goal_player_name || '').trim(),
          jersey: g.goal_player_jersey ? String(g.goal_player_jersey).trim() : '',
        };
      });

    return {
      date: gi.isodate.replace(/-/g, '.'),
      teams: `${away} vs ${home}`,
      leftTeam: home,
      rightTeam: away,
      location: gi.location || '',
      boxscoreUrl: gi.boxscore_url || '',
      scoresheetUrl: gi.scoresheet_url || '',
      watchUrl,
      scoringSummary,
    };
  }

  const ev = eventJson?.data;
  if (ev) {
    let date = '';
    if (ev.event_utc_ts) {
      const d = new Date(ev.event_utc_ts * 1000);
      const pad = (n) => String(n).padStart(2, '0');
      date = `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
    }
    const participants = ev.participants || [];
    const homeObj = participants.find((p) => p.id === ev.home_team_id) || participants[0];
    const awayObj = participants.find((p) => p.id !== homeObj?.id) || participants[1];
    const home = normalizeTeamName(homeObj?.name);
    const away = normalizeTeamName(awayObj?.name);
    const teams = away && home ? `${away} vs ${home}` : normalizeTeamName((ev.name || '').replace(' @ ', ' vs '));
    return {
      date,
      teams,
      leftTeam: home || 'Home',
      rightTeam: away || 'Away',
      watchUrl,
    };
  }

  return null;
}

async function sniffStream(watchUrl, { headed, timeoutSec }) {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const browser = resolveLaunchBrowser();
  const context = await chromium.launchPersistentContext(AUTH_DIR, {
    headless: !headed,
    viewport: { width: 1280, height: 800 },
    ...browser.launchOptions,
  });

  const candidates = new Map();
  const ignoredPreRolls = new Set();
  let eventJson = null;
  let gameCenterJson = null;
  const page = context.pages()[0] || (await context.newPage());

  const recordCandidate = async (url, headers, contentType = '') => {
    if (isPreRoll(url)) {
      if (!ignoredPreRolls.has(url)) {
        ignoredPreRolls.add(url);
        console.log(`  [*] Ignoring pre-roll (waiting for main video): ${url}`);
      }
      return;
    }
    if (!isCandidateStream(url, contentType)) return;
    if (!candidates.has(url)) {
      candidates.set(url, {
        url,
        contentType,
        referer: headers.referer || watchUrl,
        origin: headers.origin || BASE_URL,
        userAgent: headers['user-agent'] || '',
      });
      console.log(`  [+] Detected stream: ${url}`);
    }
  };

  page.on('request', (req) => {
    const url = req.url();
    if (isPreRoll(url) || isCandidateStream(url)) {
      recordCandidate(url, req.headers());
    }
  });

  page.on('response', async (res) => {
    const url = res.url();
    const ct = res.headers()['content-type'] || '';
    if (ct.includes('json')) {
      if (url.includes('/api/events/')) {
        eventJson = await res.json().catch(() => null);
      } else if (url.includes('get_game_center')) {
        gameCenterJson = await res.json().catch(() => null);
      }
    }
    if (isCandidateStream(url, ct)) {
      await recordCandidate(url, res.request().headers(), ct);
    }
  });

  console.log(`Navigating to ${watchUrl} ...`);
  await page.goto(watchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

  // Try clicking common play buttons if the player doesn't autoplay
  const playSelectors = [
    'button[aria-label*="Play" i]',
    '.vjs-big-play-button',
    '.plyr__control--overlaid',
    'video',
  ];

  const deadline = Date.now() + timeoutSec * 1000;
  let triedClick = false;

  while (Date.now() < deadline) {
    if (candidates.size > 0) {
      // Give it 2 extra seconds to catch any master/variant playlist
      await page.waitForTimeout(2000);
      break;
    }

    if (!triedClick) {
      triedClick = true;
      for (const sel of playSelectors) {
        const el = page.locator(sel).first();
        if (await el.isVisible().catch(() => false)) {
          await el.click({ timeout: 1500 }).catch(() => {});
          break;
        }
      }
    }

    await page.waitForTimeout(500);
  }

  const cookieFile = path.join(DATA_DIR, '.auth', `cookies-${Date.now()}.txt`);
  await writeNetscapeCookies(context, cookieFile);
  await context.close();

  const sorted = [...candidates.values()].sort((a, b) => scoreStream(b) - scoreStream(a));
  const metadata = extractMetadata(eventJson, gameCenterJson, watchUrl);
  return { streams: sorted, cookieFile, metadata };
}

function downloadWithYtDlp(stream, outPath, cookieFile, ytDlpBin = 'yt-dlp') {
  return new Promise((resolve, reject) => {
    const args = [
      '--cookies',
      cookieFile,
      '--referer',
      stream.referer,
      '--add-header',
      `Origin:${stream.origin}`,
      ...(stream.userAgent ? ['--user-agent', stream.userAgent] : []),
      '--concurrent-fragments',
      '8',
      '--merge-output-format',
      'mp4',
      '-o',
      outPath,
      stream.url,
    ];

    console.log(`\nRunning yt-dlp -> ${outPath}`);
    const proc = spawn(ytDlpBin, args, { stdio: 'inherit', windowsHide: true });
    proc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`yt-dlp exited with code ${code}`));
    });
    proc.on('error', reject);
  });
}

function downloadWithFfmpeg(stream, outPath, ffmpegBin = 'ffmpeg') {
  return new Promise((resolve, reject) => {
    const headers = [
      `Referer: ${stream.referer}`,
      `Origin: ${stream.origin}`,
    ].join('\r\n');

    const args = [
      '-y',
      '-headers',
      headers,
      ...(stream.userAgent ? ['-user_agent', stream.userAgent] : []),
      '-i',
      stream.url,
      '-c',
      'copy',
      '-bsf:a',
      'aac_adtstoasc',
      outPath,
    ];

    console.log(`\nRunning ffmpeg -> ${outPath}`);
    const proc = spawn(ffmpegBin, args, { stdio: 'inherit', windowsHide: true });
    proc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}`));
    });
    proc.on('error', reject);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.login) {
    await runLogin();
    return;
  }

  const watchUrl = normalizeWatchUrl(args.target);
  if (!watchUrl) {
    console.error('Usage:\n  npm run login\n  npm run download -- <watch-url-or-id> [--out file.mp4] [--headed] [--sniff-only]');
    process.exit(1);
  }

  const { streams, cookieFile, metadata } = await sniffStream(watchUrl, args);

  try {
    if (streams.length === 0) {
      console.error('\nNo stream URLs detected. Try running with --headed to see if login expired or a player button needs clicking.');
      process.exit(1);
    }

    const best = streams[0];
    console.log(`\nSelected best stream:\n  ${best.url}`);
    if (metadata) {
      console.log(`Detected game info: ${metadata.date} | ${metadata.teams} (left: ${metadata.leftTeam}, right: ${metadata.rightTeam})`);
      if (metadata.scoringSummary?.length) {
        console.log(`Found ${metadata.scoringSummary.length} goal(s) with scorer names.`);
      }
    }

    if (args.sniffOnly) return;

    const watchId = extractWatchId(watchUrl);
    const outPath = path.resolve(args.out || path.join(DOWNLOADS_DIR, `${watchId}.mp4`));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    if (metadata) {
      const metaPath = outPath.replace(/\.[^.]+$/, '.meta.json');
      fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2), 'utf8');
      console.log(`Saved game metadata -> ${metaPath}`);
    }

    const ytDlpBin = tryResolveBinary('yt-dlp');
    const ffmpegBin = ytDlpBin ? null : tryResolveBinary('ffmpeg');
    if (ytDlpBin) {
      await downloadWithYtDlp(best, outPath, cookieFile, ytDlpBin);
    } else if (ffmpegBin) {
      await downloadWithFfmpeg(best, outPath, ffmpegBin);
    } else {
      console.error('\nNeither yt-dlp nor ffmpeg was found.');
      console.error(`Install them with:\n  ${getInstallHint('yt-dlp')}\n  ${getInstallHint('ffmpeg')}`);
      process.exit(1);
    }

    console.log(`\nDone! Saved to: ${outPath}`);
  } finally {
    fs.rmSync(cookieFile, { force: true });
  }
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCliEntry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
