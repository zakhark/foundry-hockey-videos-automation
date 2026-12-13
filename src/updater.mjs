import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getAppVersion, isPackagedApp } from './paths.mjs';

export const DEFAULT_UPDATE_REPO = 'zakhark/foundry-hockey-videos-automation';

const ALLOWED_DOWNLOAD_PREFIXES = [
  'https://github.com/',
  'https://objects.githubusercontent.com/',
  'https://release-assets.githubusercontent.com/',
];

function isAllowedGitHubAssetUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  return ALLOWED_DOWNLOAD_PREFIXES.some((prefix) => s.startsWith(prefix));
}

function parseSemverParts(version) {
  const cleaned = String(version || '').trim().replace(/^v/i, '');
  const [coreRaw, preRaw = ''] = cleaned.split('-', 2);
  const core = coreRaw
    .split('.')
    .slice(0, 3)
    .map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
  while (core.length < 3) core.push(0);
  const pre = preRaw ? preRaw.split('.').filter(Boolean) : [];
  return { core, pre };
}

export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);

  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) {
      return pa.core[i] > pb.core[i] ? 1 : -1;
    }
  }

  const hasPreA = pa.pre.length > 0;
  const hasPreB = pb.pre.length > 0;
  if (!hasPreA && !hasPreB) return 0;
  if (!hasPreA && hasPreB) return 1;
  if (hasPreA && !hasPreB) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const segA = pa.pre[i];
    const segB = pb.pre[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;
    const numA = /^\d+$/.test(segA) ? Number(segA) : null;
    const numB = /^\d+$/.test(segB) ? Number(segB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (numA !== null && numB === null) {
      return -1;
    } else if (numA === null && numB !== null) {
      return 1;
    } else if (segA !== segB) {
      return segA > segB ? 1 : -1;
    }
  }
  return 0;
}

export function parseSha256Sums(text) {
  const map = new Map();
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const filename = match[2].trim();
    if (!filename) continue;
    map.set(filename, hash);
    map.set(path.basename(filename), hash);
  }
  return map;
}

export function selectWindowsInstallerAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  let installerAsset = null;
  let checksumAsset = null;

  for (const a of list) {
    const name = String(a?.name || '').trim();
    const url = String(a?.browser_download_url || a?.url || '').trim();
    if (!name || !url) continue;
    if (!installerAsset && /^FoundryHockeyStudio-Setup.*\.exe$/i.test(name)) {
      installerAsset = {
        name,
        url,
        size: Number(a?.size) || 0,
      };
    } else if (!checksumAsset && name.toLowerCase() === 'sha256sums.txt') {
      checksumAsset = {
        name,
        url,
        size: Number(a?.size) || 0,
      };
    }
  }

  return { installerAsset, checksumAsset };
}

export async function checkForUpdates({
  currentVersion = getAppVersion(),
  repo = process.env.FOUNDRY_UPDATE_REPO || DEFAULT_UPDATE_REPO,
  fetchImpl = fetch,
  timeoutMs = 5000,
  platform = process.platform,
  packaged = isPackagedApp(),
} = {}) {
  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, Number(timeoutMs) || 5000));
  timer.unref?.();

  try {
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    const res = await fetchImpl(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `FoundryHockeyStudio/${currentVersion}`,
      },
      signal: controller.signal,
    });

    if (res.status === 404) {
      return {
        ok: true,
        available: false,
        noReleasesYet: true,
        currentVersion,
        latestVersion: currentVersion,
        releaseName: '',
        releaseUrl: `https://github.com/${repo}/releases`,
        releaseNotes: '',
        publishedAt: '',
        installerAsset: null,
        checksumAsset: null,
        canAutoInstall: false,
        checkedAt,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        available: false,
        currentVersion,
        latestVersion: '',
        releaseName: '',
        releaseUrl: `https://github.com/${repo}/releases`,
        releaseNotes: '',
        publishedAt: '',
        installerAsset: null,
        checksumAsset: null,
        canAutoInstall: false,
        error: `GitHub API returned HTTP ${res.status}`,
        checkedAt,
      };
    }

    const data = await res.json();
    const tag = String(data?.tag_name || '').trim();
    const latestVersion = tag.replace(/^v/i, '') || currentVersion;
    const available = Boolean(tag && compareSemver(latestVersion, currentVersion) > 0);
    const { installerAsset, checksumAsset } = selectWindowsInstallerAsset(data?.assets);
    const hasInstaller = Boolean(available && platform === 'win32' && packaged && installerAsset);
    const canAutoInstall = Boolean(hasInstaller && checksumAsset);

    return {
      ok: true,
      available,
      noReleasesYet: false,
      currentVersion,
      latestVersion,
      releaseName: String(data?.name || tag || ''),
      releaseUrl: String(data?.html_url || `https://github.com/${repo}/releases`),
      releaseNotes: String(data?.body || ''),
      publishedAt: String(data?.published_at || ''),
      installerAsset,
      checksumAsset,
      canAutoInstall,
      checksumRequiredMissing: Boolean(hasInstaller && !checksumAsset),
      checkedAt,
    };
  } catch (err) {
    return {
      ok: false,
      available: false,
      currentVersion,
      latestVersion: '',
      releaseName: '',
      releaseUrl: `https://github.com/${repo}/releases`,
      releaseNotes: '',
      publishedAt: '',
      installerAsset: null,
      checksumAsset: null,
      canAutoInstall: false,
      error: err?.name === 'AbortError' ? 'Update check timed out' : (err?.message || 'Update check failed'),
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadAndVerifyUpdate({
  installerAsset,
  checksumAsset = null,
  destDir = os.tmpdir(),
  fetchImpl = fetch,
  onProgress = null,
} = {}) {
  if (!installerAsset?.url || !installerAsset?.name) {
    throw new Error('Missing installer asset details.');
  }
  if (!isAllowedGitHubAssetUrl(installerAsset.url)) {
    throw new Error(`Refusing untrusted installer URL: ${installerAsset.url}`);
  }

  if (!checksumAsset?.url) {
    throw new Error('Automatic update requires SHA256SUMS.txt checksum verification.');
  }
  if (!isAllowedGitHubAssetUrl(checksumAsset.url)) {
    throw new Error(`Refusing untrusted checksum URL: ${checksumAsset.url}`);
  }
  const sumRes = await fetchImpl(checksumAsset.url, {
    headers: { 'User-Agent': 'FoundryHockeyStudio-Updater' },
  });
  if (!sumRes.ok) {
    throw new Error(`Failed to download ${checksumAsset.name || 'SHA256SUMS.txt'} (HTTP ${sumRes.status})`);
  }
  const sumText = await sumRes.text();
  const parsedSums = parseSha256Sums(sumText);
  const expectedSha = parsedSums.get(installerAsset.name) || parsedSums.get(path.basename(installerAsset.name)) || null;
  if (!expectedSha) {
    throw new Error(`Checksum entry for ${installerAsset.name} not found in ${checksumAsset.name || 'SHA256SUMS.txt'}`);
  }

  const safeName = path.basename(installerAsset.name).replace(/[^A-Za-z0-9._-]/g, '_');
  if (!safeName.toLowerCase().endsWith('.exe')) {
    throw new Error(`Invalid installer filename: ${installerAsset.name}`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  const installerPath = path.join(destDir, safeName);
  const partPath = path.join(destDir, `${safeName}.part`);

  const res = await fetchImpl(installerAsset.url, {
    headers: { 'User-Agent': 'FoundryHockeyStudio-Updater' },
  });
  if (!res.ok) {
    throw new Error(`Failed to download installer (HTTP ${res.status})`);
  }

  const headerLen = Number(res.headers?.get?.('content-length')) || 0;
  const totalBytes = headerLen || Number(installerAsset.size) || 0;
  let downloadedBytes = 0;

  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(partPath, 'w');
  let fdClosed = false;

  try {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        fs.writeSync(fd, buf);
        hash.update(buf);
        downloadedBytes += buf.byteLength;
        const pct = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : null;
        onProgress?.({ pct, downloadedBytes, totalBytes });
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeSync(fd, buf);
      hash.update(buf);
      downloadedBytes = buf.byteLength;
      onProgress?.({ pct: 99, downloadedBytes, totalBytes: totalBytes || downloadedBytes });
    }

    fs.closeSync(fd);
    fdClosed = true;

    if (downloadedBytes <= 0) {
      throw new Error('Downloaded installer is empty.');
    }
    if (headerLen > 0 && downloadedBytes !== headerLen) {
      throw new Error(`Installer download interrupted (${downloadedBytes} of ${headerLen} bytes received).`);
    }

    const actualSha = hash.digest('hex').toLowerCase();
    if (actualSha !== expectedSha) {
      throw new Error(`Installer checksum verification failed (expected ${expectedSha}, got ${actualSha})`);
    }

    fs.renameSync(partPath, installerPath);
    onProgress?.({ pct: 100, downloadedBytes, totalBytes: totalBytes || downloadedBytes });
    return {
      installerPath,
      sha256: actualSha,
      verified: true,
    };
  } catch (err) {
    if (!fdClosed) {
      try { fs.closeSync(fd); } catch {}
    }
    fs.rmSync(partPath, { force: true });
    throw err;
  }
}

export function launchWindowsInstallerUpdate(installerPath, { spawnFn = spawn } = {}) {
  const absPath = path.resolve(installerPath);
  const child = spawnFn(
    absPath,
    ['/SP-', '/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', '/FORCECLOSEAPPLICATIONS'],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    }
  );
  child.unref?.();
  return child;
}
