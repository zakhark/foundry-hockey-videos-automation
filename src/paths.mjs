import fs from 'node:fs';
import path from 'node:path';

export const SRC_DIR = import.meta.dirname;
export const APP_ROOT_DIR = path.resolve(SRC_DIR, '..');

const versionCache = new Map();

export function isPackagedApp(env = process.env, appRoot = APP_ROOT_DIR, existsSync = fs.existsSync) {
  const val = String(env?.FOUNDRY_PACKAGED ?? '').trim().toLowerCase();
  if (val === '1' || val === 'true') {
    return true;
  }
  const markerPath = path.join(path.resolve(appRoot), 'packaged.json');
  try {
    return Boolean(existsSync(markerPath));
  } catch {
    return false;
  }
}

export function getDataDir(
  env = process.env,
  fallbackDir = APP_ROOT_DIR,
  { platform = process.platform, existsSync = fs.existsSync } = {}
) {
  const override = String(env?.FOUNDRY_DATA_DIR ?? '').trim();
  if (override) {
    return path.resolve(override);
  }
  if (isPackagedApp(env, fallbackDir, existsSync) && platform === 'win32' && env?.LOCALAPPDATA) {
    return path.win32.join(env.LOCALAPPDATA, 'FoundryHockeyStudio', 'data');
  }
  return path.resolve(fallbackDir);
}

export function getRuntimeFilePath(
  env = process.env,
  appRoot = APP_ROOT_DIR,
  { platform = process.platform, existsSync = fs.existsSync } = {}
) {
  const override = String(env?.FOUNDRY_RUNTIME_FILE ?? '').trim();
  if (override) {
    return path.resolve(override);
  }
  if (isPackagedApp(env, appRoot, existsSync) && platform === 'win32' && env?.LOCALAPPDATA) {
    return path.win32.join(env.LOCALAPPDATA, 'FoundryHockeyStudio', 'runtime.json');
  }
  return null;
}

function readEnvKey(rootDir, key) {
  const envPath = path.join(path.resolve(rootDir), '.env');
  if (!fs.existsSync(envPath)) return '';
  let found = '';
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const rawKey = trimmed.slice(0, eq).trim().replace(/^export\s+/, '').trim();
    if (rawKey !== key) continue;
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\"/g, '"');
    }
    found = val;
  }
  return found.trim();
}

export function getDefaultVideosDir(rootDir = getDataDir()) {
  return path.join(path.resolve(rootDir), 'downloads');
}

export function getVideosDir(rootDir = getDataDir(), { env = process.env } = {}) {
  const absRoot = path.resolve(rootDir);
  const envFileVal = readEnvKey(absRoot, 'VIDEOS_DIR');
  if (envFileVal) {
    return path.resolve(absRoot, envFileVal);
  }
  const procVal = String(env?.VIDEOS_DIR ?? '').trim();
  if (procVal) {
    return path.resolve(procVal);
  }
  return getDefaultVideosDir(absRoot);
}

export function getBundledBinDir(appRoot = APP_ROOT_DIR) {
  return path.join(path.resolve(appRoot), 'bin');
}

export function getAppVersion(appRoot = APP_ROOT_DIR) {
  const absRoot = path.resolve(appRoot);
  if (versionCache.has(absRoot)) {
    return versionCache.get(absRoot);
  }
  let version = '0.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(absRoot, 'package.json'), 'utf8'));
    if (pkg?.version && typeof pkg.version === 'string') {
      version = pkg.version.trim();
    }
  } catch {}
  versionCache.set(absRoot, version);
  return version;
}
