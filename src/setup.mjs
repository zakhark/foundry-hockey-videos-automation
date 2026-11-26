import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { getInstallHint, hasDrawtextFilter, resolveBinary, tryResolveBinary } from './ffmpeg.mjs';
import { LEAGUE_TEAMS, TEAM_ALIASES, normalizeLeagueTeamName } from './teams.mjs';

export { LEAGUE_TEAMS };

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DEFAULT_SITE_URL = 'https://foundry-league-jsa.pages.dev/';

const USAGE_TEXT =
  'Usage: npm run setup [-- [--check] | [-h | --help]]\n\n' +
  'Interactive setup wizard and status check for Hockey Video Pipeline:\n' +
  '  (no args)   Launch guided setup (.env TEAM_NAME, .auth/ai.json, BlackBear TV login, YouTube OAuth)\n' +
  '  --check     Print configuration and dependency checklist without making changes (alias: --status)\n' +
  '  -h, --help  Show this help message';

const PROVIDER_TEMPLATES = {
  google_ai_studio: {
    priority: 1,
    models: [
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-4-hydrogen',
      'gemini-3.1-pro-preview',
      'gemini-flash-latest',
    ],
    retryModels: ['gemini-3.1-pro-preview', 'gemini-4-hydrogen'],
  },
  openrouter: {
    priority: 2,
    models: ['openai/gpt-6.2-sol', 'google/gemini-2.5-flash', 'google/gemma-4-31b-it:free'],
  },
  'z.ai': {
    priority: 3,
    models: ['glm-5.3-flash'],
  },
};

export function resolveTeamSelection(input, teams = LEAGUE_TEAMS) {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) return { action: 'keep' };

  const lower = trimmed.toLowerCase();
  if (lower === 'clear' || lower === 'none') {
    return { action: 'clear', team: null };
  }

  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (n >= 1 && n <= teams.length) {
      return { action: 'set', team: teams[n - 1] };
    }
    return {
      action: 'invalid',
      error: `Enter a number between 1 and ${teams.length}, or a team name from the list.`,
    };
  }

  const normalized = normalizeLeagueTeamName(trimmed);
  const aliased = TEAM_ALIASES[lower];
  if (aliased && teams.includes(aliased)) {
    return { action: 'set', team: aliased };
  }
  const exact = teams.find((t) => t.toLowerCase() === normalized.toLowerCase());
  if (exact) return { action: 'set', team: exact };

  if (lower.length >= 2) {
    const matches = teams.filter((t) => t.toLowerCase().includes(lower));
    if (matches.length === 1) {
      return { action: 'set', team: matches[0] };
    }
    if (matches.length > 1) {
      return {
        action: 'invalid',
        error: `Ambiguous team "${trimmed}" (matches: ${matches.join(', ')}). Enter a number 1-${teams.length}.`,
      };
    }
  }

  return {
    action: 'invalid',
    error: `Unknown team "${trimmed}". Enter a number 1-${teams.length} or a team name from the list.`,
  };
}

export function normalizeProviderName(name) {
  const s = String(name || '').trim().toLowerCase();
  if (s === 'google_ai_studio' || s === 'gemini' || s === 'google') return 'google_ai_studio';
  if (s === 'openrouter') return 'openrouter';
  if (s === 'z.ai' || s === 'zai') return 'z.ai';
  return s;
}

export function maskSecret(val) {
  if (typeof val !== 'string') return '(not set)';
  const s = val.trim();
  if (!s) return '(not set)';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

export function formatEnvValue(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/[\s#"']/.test(s)) {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return s;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function upsertEnvVars(existingText, updates) {
  const raw = String(existingText || '');
  const lineEnding = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw ? raw.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  for (const [key, value] of Object.entries(updates || {})) {
    if (value === undefined) continue;
    const re = new RegExp(`^\\s*(?:export\\s+)?${escapeRegExp(key)}\\s*=`);
    const shouldDelete = value === null || String(value).trim() === '';
    const foundIndices = [];
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) foundIndices.push(i);
    }

    if (shouldDelete) {
      for (let i = foundIndices.length - 1; i >= 0; i--) {
        lines.splice(foundIndices[i], 1);
      }
      continue;
    }

    const formatted = `${key}=${formatEnvValue(value)}`;
    if (foundIndices.length > 0) {
      lines[foundIndices[0]] = formatted;
      for (let i = foundIndices.length - 1; i >= 1; i--) {
        lines.splice(foundIndices[i], 1);
      }
    } else {
      lines.push(formatted);
    }
  }

  return lines.length > 0 ? lines.join(lineEnding) + lineEnding : '';
}

export function mergeAiProviders(existingRaw, providerUpdates) {
  const baseList = Array.isArray(existingRaw)
    ? existingRaw
    : Array.isArray(existingRaw?.providers)
    ? existingRaw.providers
    : [];

  const providers = baseList
    .filter((entry) => entry && typeof entry === 'object' && entry.provider)
    .map((entry) => ({
      ...entry,
      provider: normalizeProviderName(entry.provider),
    }));

  for (const [rawName, upd] of Object.entries(providerUpdates || {})) {
    if (!upd || typeof upd !== 'object') continue;
    const provider = normalizeProviderName(rawName);
    if (!provider) continue;

    const existing = providers.find((p) => p.provider === provider);
    if (existing) {
      if (typeof upd.apiKey === 'string' && upd.apiKey.trim()) {
        existing.apiKey = upd.apiKey.trim();
      }
      if (typeof upd.enabled === 'boolean') {
        if (upd.enabled === false) existing.enabled = false;
        else delete existing.enabled;
      }
      continue;
    }

    const newKey = typeof upd.apiKey === 'string' ? upd.apiKey.trim() : '';
    if (!newKey) continue;

    const tmpl = PROVIDER_TEMPLATES[provider] || { priority: providers.length + 1 };
    const created = {
      provider,
      apiKey: newKey,
      priority: tmpl.priority,
      ...(tmpl.models ? { models: [...tmpl.models] } : {}),
      ...(tmpl.retryModels ? { retryModels: [...tmpl.retryModels] } : {}),
      ...(upd.enabled === false ? { enabled: false } : {}),
    };
    providers.push(created);
  }

  providers.sort(
    (a, b) =>
      (Number.isFinite(Number(a.priority)) ? Number(a.priority) : 999) -
      (Number.isFinite(Number(b.priority)) ? Number(b.priority) : 999)
  );

  return { providers };
}

function parseEnvFileMap(rootDir) {
  const envMap = {};
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return envMap;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\"/g, '"');
    }
    envMap[key] = val;
  }
  return envMap;
}

function checkFfmpegBinary(name) {
  try {
    const binPath = resolveBinary(name);
    if (name === 'ffmpeg') {
      const hasDrawtext = hasDrawtextFilter(binPath);
      return {
        ok: hasDrawtext,
        path: binPath,
        hasDrawtext,
        error: hasDrawtext ? null : 'missing drawtext filter',
      };
    }
    return { ok: true, path: binPath };
  } catch {
    return name === 'ffmpeg'
      ? { ok: false, path: null, hasDrawtext: false, error: null }
      : { ok: false, path: null };
  }
}

function checkYtDlpBinary() {
  const found = tryResolveBinary('yt-dlp');
  return { ok: Boolean(found), path: found };
}

function checkChromiumBinary() {
  try {
    const exePath = chromium.executablePath();
    if (exePath && fs.existsSync(exePath)) {
      return { ok: true, path: exePath };
    }
    return { ok: false, path: exePath || null };
  } catch {
    return { ok: false, path: null };
  }
}

let cachedDependencies = null;

export function collectSetupStatus(rootDir = ROOT_DIR, { refreshDependencies = false } = {}) {
  const absRoot = path.resolve(rootDir);
  const envPath = path.join(absRoot, '.env');
  const aiJsonPath = path.join(absRoot, '.auth', 'ai.json');
  const browserProfileDir = path.join(absRoot, '.auth', 'browser-profile');
  const youtubeClientPath = path.join(absRoot, '.auth', 'youtube-client.json');
  const youtubeTokenPath = path.join(absRoot, '.auth', 'youtube-token.json');

  if (!cachedDependencies || refreshDependencies) {
    cachedDependencies = {
      ffmpeg: checkFfmpegBinary('ffmpeg'),
      ffprobe: checkFfmpegBinary('ffprobe'),
      ytDlp: checkYtDlpBinary(),
      chromium: checkChromiumBinary(),
    };
  }

  const envMap = parseEnvFileMap(absRoot);
  const teamName = String(envMap.TEAM_NAME || envMap.ANALYTICS_TEAM || '').trim();
  const siteUrl = String(envMap.SITE_URL || '').trim();

  let aiProviders = [];
  let aiJsonValid = false;
  if (fs.existsSync(aiJsonPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(aiJsonPath, 'utf8'));
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.providers) ? raw.providers : [];
      aiJsonValid = true;
      aiProviders = list
        .filter((entry) => entry && typeof entry === 'object' && entry.provider)
        .map((entry, idx) => ({
          provider: normalizeProviderName(entry.provider),
          enabled: entry.enabled !== false,
          priority: Number.isFinite(Number(entry.priority)) ? Number(entry.priority) : idx + 1,
          maskedKey: maskSecret(entry.apiKey),
          hasKey: Boolean(entry.apiKey && String(entry.apiKey).trim()),
          modelCount: Array.isArray(entry.models) ? entry.models.length : 0,
        }));
    } catch {
      aiJsonValid = false;
    }
  }

  let blackbearOk = false;
  try {
    blackbearOk = fs.existsSync(browserProfileDir) && fs.readdirSync(browserProfileDir).length > 0;
  } catch {}

  let ytClientOk = false;
  if (fs.existsSync(youtubeClientPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(youtubeClientPath, 'utf8'));
      const creds = raw.installed || raw.web;
      ytClientOk = Boolean(creds?.client_id && creds?.client_secret);
    } catch {}
  }

  let ytTokenOk = false;
  if (fs.existsSync(youtubeTokenPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(youtubeTokenPath, 'utf8'));
      ytTokenOk = Boolean(raw && typeof raw === 'object' && Object.keys(raw).length > 0);
    } catch {}
  }

  return {
    rootDir: absRoot,
    platform: process.platform,
    nodeVersion: process.version,
    dependencies: { ...cachedDependencies },
    installHints: {
      ffmpeg: getInstallHint('ffmpeg'),
      ytDlp: getInstallHint('yt-dlp'),
    },
    envFile: {
      exists: fs.existsSync(envPath),
      path: envPath,
      teamName,
      siteUrl,
      envKeys: {
        GEMINI_API_KEY: { present: Boolean(envMap.GEMINI_API_KEY), masked: maskSecret(envMap.GEMINI_API_KEY) },
        OPENROUTER_API_KEY: { present: Boolean(envMap.OPENROUTER_API_KEY), masked: maskSecret(envMap.OPENROUTER_API_KEY) },
        ZAI_API_KEY: { present: Boolean(envMap.ZAI_API_KEY), masked: maskSecret(envMap.ZAI_API_KEY) },
      },
    },
    aiConfig: {
      exists: fs.existsSync(aiJsonPath),
      valid: aiJsonValid,
      path: aiJsonPath,
      providers: aiProviders,
    },
    blackbearLogin: {
      ok: blackbearOk,
      path: browserProfileDir,
    },
    youtubeClient: {
      ok: ytClientOk,
      path: youtubeClientPath,
    },
    youtubeToken: {
      ok: ytTokenOk,
      path: youtubeTokenPath,
    },
  };
}

function formatFlag(ok) {
  return ok ? '[OK]' : '[MISSING]';
}

function printStatusChecklist(status) {
  console.log('\n=== Hockey Video Pipeline Setup Status ===\n');

  const ffmpegHint = status.installHints?.ffmpeg || getInstallHint('ffmpeg');
  const ytDlpHint = status.installHints?.ytDlp || getInstallHint('yt-dlp');

  console.log('Dependencies:');
  console.log(`  ${formatFlag(true)} Node.js (${status.nodeVersion})`);
  const ffmpegDep = status.dependencies.ffmpeg;
  const ffmpegLine = ffmpegDep.ok
    ? ` (${ffmpegDep.path}, drawtext supported)`
    : ffmpegDep.path && ffmpegDep.hasDrawtext === false
      ? ` (${ffmpegDep.path} — missing required "drawtext" filter; install: ${ffmpegHint})`
      : ` — install: ${ffmpegHint}`;
  console.log(`  ${formatFlag(ffmpegDep.ok)} ffmpeg${ffmpegLine}`);
  console.log(
    `  ${formatFlag(status.dependencies.ffprobe.ok)} ffprobe${
      status.dependencies.ffprobe.ok ? ` (${status.dependencies.ffprobe.path})` : ' — included with FFmpeg'
    }`
  );
  console.log(
    `  ${formatFlag(status.dependencies.ytDlp.ok)} yt-dlp${
      status.dependencies.ytDlp.ok ? ` (${status.dependencies.ytDlp.path})` : ` — install: ${ytDlpHint}`
    }`
  );
  console.log(
    `  ${formatFlag(status.dependencies.chromium.ok)} Playwright Chromium${
      status.dependencies.chromium.ok ? '' : ' — install: npx playwright install chromium'
    }`
  );

  console.log('\nTeam Config (.env):');
  console.log(
    `  ${status.envFile.teamName ? '[OK]' : '[OPTIONAL]'} TEAM_NAME: ${
      status.envFile.teamName || '(not set — used as default --team for analytics-v1 exports)'
    }`
  );
  console.log(
    `  [OK] SITE_URL: ${status.envFile.siteUrl || `${DEFAULT_SITE_URL} (default)`}`
  );
  for (const [k, info] of Object.entries(status.envFile.envKeys)) {
    if (info.present) {
      console.log(`  [OK] ${k}: ${info.masked}`);
    }
  }

  console.log('\nAI Providers (.auth/ai.json, optional — manual --validate works offline):');
  if (status.aiConfig.providers.length === 0) {
    console.log('  [OPTIONAL] No providers configured in .auth/ai.json');
  } else {
    for (const p of status.aiConfig.providers) {
      const state = p.enabled ? 'enabled' : 'disabled';
      console.log(
        `  ${p.enabled && p.hasKey ? '[OK]' : '[DISABLED]'} ${p.provider} (priority ${p.priority}, ${state}, key ${p.maskedKey}, ${p.modelCount} model(s))`
      );
    }
  }

  console.log('\nBlackBear TV & YouTube:');
  console.log(
    `  ${status.blackbearLogin.ok ? '[OK]' : '[MISSING]'} BlackBear TV login (.auth/browser-profile/)${
      status.blackbearLogin.ok ? '' : ' — run: npm run login'
    }`
  );
  console.log(
    `  ${status.youtubeClient.ok ? '[OK]' : '[OPTIONAL]'} YouTube OAuth client (.auth/youtube-client.json)${
      status.youtubeClient.ok ? '' : ' — see README Part 1 Step 3'
    }`
  );
  console.log(
    `  ${status.youtubeToken.ok ? '[OK]' : '[OPTIONAL]'} YouTube OAuth token (.auth/youtube-token.json)${
      status.youtubeToken.ok ? '' : ' — run: npm run yt-auth'
    }`
  );
  console.log('');
}

function parseArgs(argv) {
  const args = { check: false, help: false };
  for (const a of argv) {
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--check' || a === '--status') args.check = true;
    else throw new Error(`Unknown option: "${a}". Run "npm run setup -- --help" for usage.`);
  }
  return args;
}

function readExistingAiJson(aiJsonPath) {
  if (!fs.existsSync(aiJsonPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(aiJsonPath, 'utf8'));
  } catch {
    return null;
  }
}

function stripSurroundingQuotes(s) {
  const trimmed = String(s || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function resolveUserPath(rawPath) {
  const cleaned = stripSurroundingQuotes(rawPath);
  if (!cleaned) return '';
  if (cleaned === '~') return os.homedir();
  if (cleaned.startsWith('~/') || (process.platform === 'win32' && cleaned.startsWith('~\\'))) {
    return path.resolve(path.join(os.homedir(), cleaned.slice(2)));
  }
  return path.resolve(cleaned);
}

async function runWizard() {
  const initialStatus = collectSetupStatus(ROOT_DIR);
  printStatusChecklist(initialStatus);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('Guided Setup — press Enter on any prompt to keep existing settings or skip.\n');

    // 1. Team Name -> .env
    const envPath = path.join(ROOT_DIR, '.env');
    const currentTeam = initialStatus.envFile.teamName;
    console.log('1) Select your team name for analytics-v1 exports:');
    LEAGUE_TEAMS.forEach((team, idx) => {
      const marker = currentTeam && team.toLowerCase() === currentTeam.toLowerCase() ? ' (current)' : '';
      console.log(`   ${String(idx + 1).padStart(2, ' ')}) ${team}${marker}`);
    });

    while (true) {
      const teamAns = await rl.question(
        `   Enter number (1-${LEAGUE_TEAMS.length}) or team name [current: ${currentTeam || 'none'}] (Enter=keep, "clear"): `
      );
      const sel = resolveTeamSelection(teamAns);
      if (sel.action === 'invalid') {
        console.log(`   [!] ${sel.error}`);
        continue;
      }
      if (sel.action === 'set' || sel.action === 'clear') {
        const existingEnv = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        const nextEnv = upsertEnvVars(existingEnv, {
          TEAM_NAME: sel.action === 'clear' ? null : sel.team,
        });
        fs.writeFileSync(envPath, nextEnv, 'utf8');
        if (sel.action === 'clear') {
          console.log(`   Cleared TEAM_NAME in ${envPath}`);
        } else {
          console.log(`   Saved TEAM_NAME=${sel.team} in ${envPath}`);
        }
      }
      break;
    }

    // 2. AI Providers -> .auth/ai.json
    console.log('\n2) AI API Keys (.auth/ai.json — optional; manual analytics works offline):');
    const aiJsonPath = path.join(ROOT_DIR, '.auth', 'ai.json');
    const existingAi = readExistingAiJson(aiJsonPath);
    const providerUpdates = {};
    let aiChanged = false;

    const specs = [
      { key: 'google_ai_studio', label: 'Google AI Studio (Gemini)', hint: 'AIza...' },
      { key: 'openrouter', label: 'OpenRouter', hint: 'sk-or-...' },
      { key: 'z.ai', label: 'Z.ai (GLM)', hint: 'optional' },
    ];

    for (const sp of specs) {
      const cur = initialStatus.aiConfig.providers.find((p) => p.provider === sp.key);
      const curDesc = cur ? `configured: ${cur.maskedKey}, ${cur.enabled ? 'enabled' : 'disabled'}` : 'not set';
      const ans = (
        await rl.question(`   ${sp.label} API key (${sp.hint}) [${curDesc}] (Enter=keep/skip, "disable"): `)
      ).trim();

      if (!ans || ans.toLowerCase() === 'skip') continue;
      if (ans.toLowerCase() === 'disable') {
        if (cur) {
          providerUpdates[sp.key] = { enabled: false };
          aiChanged = true;
        }
      } else {
        providerUpdates[sp.key] = { apiKey: ans, enabled: true };
        aiChanged = true;
      }
    }

    if (aiChanged) {
      fs.mkdirSync(path.dirname(aiJsonPath), { recursive: true });
      const merged = mergeAiProviders(existingAi, providerUpdates);
      fs.writeFileSync(aiJsonPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
      console.log(`   Updated AI configuration -> ${aiJsonPath}`);
    }

    // 3. BlackBear TV Login
    console.log('\n3) BlackBear TV Login (.auth/browser-profile/):');
    const bbPrompt = initialStatus.blackbearLogin.ok
      ? '   Session already exists. Re-run BlackBear TV login? (y/N): '
      : '   Not logged in yet. Open browser to log in to blackbearsports.tv now? (y/N): ';
    const bbAns = (await rl.question(bbPrompt)).trim().toLowerCase();
    if (bbAns === 'y' || bbAns === 'yes') {
      spawnSync(process.execPath, [path.join(ROOT_DIR, 'src', 'download.mjs'), '--login'], {
        stdio: 'inherit',
        cwd: ROOT_DIR,
      });
    }

    // 4. YouTube Uploader OAuth
    console.log('\n4) YouTube Uploader OAuth (.auth/youtube-client.json + .auth/youtube-token.json):');
    const ytClientPath = path.join(ROOT_DIR, '.auth', 'youtube-client.json');
    let hasClient = initialStatus.youtubeClient.ok;

    if (!hasClient) {
      const clientSrcRaw = await rl.question(
        '   Paste path to downloaded Google Desktop OAuth JSON (or Enter to skip): '
      );
      const resolvedSrc = resolveUserPath(clientSrcRaw);
      if (resolvedSrc) {
        if (!fs.existsSync(resolvedSrc)) {
          console.log(`   [warn] File not found: ${resolvedSrc} — skipping YouTube OAuth.`);
        } else {
          try {
            const parsed = JSON.parse(fs.readFileSync(resolvedSrc, 'utf8'));
            const creds = parsed.installed || parsed.web;
            if (!creds?.client_id || !creds?.client_secret) {
              console.log('   [warn] JSON does not contain valid "installed" or "web" OAuth client credentials — skipping.');
            } else {
              fs.mkdirSync(path.dirname(ytClientPath), { recursive: true });
              fs.copyFileSync(resolvedSrc, ytClientPath);
              hasClient = true;
              console.log(`   Copied OAuth client -> ${ytClientPath}`);
            }
          } catch (err) {
            console.log(`   [warn] Invalid JSON (${err.message}) — skipping.`);
          }
        }
      }
    }

    if (hasClient) {
      const ytAuthPrompt = initialStatus.youtubeToken.ok
        ? '   YouTube OAuth token already exists. Re-authorize YouTube account? (y/N): '
        : '   Authorize YouTube upload account in browser now? (y/N): ';
      const ytAns = (await rl.question(ytAuthPrompt)).trim().toLowerCase();
      if (ytAns === 'y' || ytAns === 'yes') {
        spawnSync(process.execPath, [path.join(ROOT_DIR, 'src', 'upload.mjs'), '--auth'], {
          stdio: 'inherit',
          cwd: ROOT_DIR,
        });
      }
    }
  } finally {
    rl.close();
  }

  const finalStatus = collectSetupStatus(ROOT_DIR);
  printStatusChecklist(finalStatus);
  console.log('Quick start:');
  console.log('  npm run game -- <blackbear_url_or_id>     Download + process + upload a game');
  console.log('  npm run analytics -- <id> --validate      Validate shot locations & export analytics-v1');
  console.log('  npm run setup -- --check                  Re-check dependency & auth status anytime');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE_TEXT);
    return;
  }
  if (args.check) {
    printStatusChecklist(collectSetupStatus(ROOT_DIR));
    return;
  }
  await runWizard();
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCliEntry) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
