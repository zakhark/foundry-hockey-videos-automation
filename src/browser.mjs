import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

export function detectBrowserOption({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  chromiumExecutablePath = () => chromium.executablePath(),
} = {}) {
  try {
    const exePath = chromiumExecutablePath();
    if (exePath && existsSync(exePath)) {
      return {
        ok: true,
        kind: 'playwright',
        label: 'Playwright Chromium',
        path: exePath,
        launchOptions: {},
      };
    }
  } catch {}

  if (platform === 'win32') {
    const edgeCandidates = [
      env?.['ProgramFiles(x86)'] ? path.win32.join(env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
      env?.ProgramFiles ? path.win32.join(env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
      env?.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ].filter(Boolean);

    for (const candidate of new Set(edgeCandidates)) {
      if (existsSync(candidate)) {
        return {
          ok: true,
          kind: 'msedge',
          label: 'Microsoft Edge (system)',
          path: candidate,
          launchOptions: { channel: 'msedge' },
        };
      }
    }

    const chromeCandidates = [
      env?.ProgramFiles ? path.win32.join(env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
      env?.['ProgramFiles(x86)'] ? path.win32.join(env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
      env?.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ].filter(Boolean);

    for (const candidate of new Set(chromeCandidates)) {
      if (existsSync(candidate)) {
        return {
          ok: true,
          kind: 'chrome',
          label: 'Google Chrome (system)',
          path: candidate,
          launchOptions: { channel: 'chrome' },
        };
      }
    }
  } else if (platform === 'darwin') {
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (existsSync(macChrome)) {
      return {
        ok: true,
        kind: 'chrome',
        label: 'Google Chrome (system)',
        path: macChrome,
        launchOptions: { channel: 'chrome' },
      };
    }
    const macEdge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
    if (existsSync(macEdge)) {
      return {
        ok: true,
        kind: 'msedge',
        label: 'Microsoft Edge (system)',
        path: macEdge,
        launchOptions: { channel: 'msedge' },
      };
    }
  } else {
    const linuxChrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
    for (const candidate of linuxChrome) {
      if (existsSync(candidate)) {
        return {
          ok: true,
          kind: 'chrome',
          label: 'Google Chrome (system)',
          path: candidate,
          launchOptions: { channel: 'chrome' },
        };
      }
    }
    const linuxChromium = ['/usr/bin/chromium', '/usr/bin/chromium-browser'];
    for (const candidate of linuxChromium) {
      if (existsSync(candidate)) {
        return {
          ok: true,
          kind: 'chromium',
          label: 'Chromium (system)',
          path: candidate,
          launchOptions: { executablePath: candidate },
        };
      }
    }
  }

  return {
    ok: false,
    kind: null,
    label: 'Browser (Edge / Chrome / Playwright Chromium)',
    path: null,
    launchOptions: {},
  };
}
