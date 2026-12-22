import { listenForBrowser } from './local-http.mjs';
import { createCutEditor } from './cut-editor.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { extractYoutubeVideoId } from './analytics.mjs';

const MAX_CONFIRM_BODY_BYTES = 1024 * 1024;

export function validateProcessSegments(segments, duration, transitionSec = 1) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return 'At least one period is required.';
  }
  const maxDur = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Number(duration) + 1 : Infinity;
  const minSegLen = segments.length > 1 && Number(transitionSec) > 0 ? Number(transitionSec) : 0;
  for (let i = 0; i < segments.length; i++) {
    const s = Number(segments[i]?.start);
    const e = Number(segments[i]?.end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) return `Period ${i + 1} has an invalid timestamp.`;
    if (s < 0 || e > maxDur) return `Period ${i + 1} must be within video bounds (0 to ${Math.floor(maxDur)}s).`;
    if (e <= s) return `Period ${i + 1} end must be after its start.`;
    if (minSegLen > 0 && e - s <= minSegLen) {
      return `Period ${i + 1} must be longer than the ${minSegLen}s crossfade transition.`;
    }
    if (i > 0 && s < Number(segments[i - 1].end)) {
      return `Period ${i + 1} overlaps or is out of order with Period ${i}.`;
    }
  }
  return null;
}

export function openBrowser(url) {
  if (process.platform === 'win32') {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) return;
    if (!/[&|<>^%"']/.test(cleanUrl)) {
      const child = spawn('explorer.exe', [cleanUrl], {
        detached: true,
        stdio: 'ignore',
      });
      child.on('error', () => {
        const fb = spawn('cmd.exe', ['/c', 'start', '', cleanUrl], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        fb.on('error', () => {});
        fb.unref();
      });
      child.unref();
      return;
    }
    const safeUrl = cleanUrl.replace(/'/g, "''");
    const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${safeUrl}'`], {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => {});
    child.unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

export function buildRevealCommand(filePath, platform = process.platform) {
  const absPath = platform === 'win32' ? path.win32.resolve(filePath) : path.resolve(filePath);
  if (platform === 'win32') {
    return { cmd: 'explorer.exe', args: ['/select,', absPath] };
  }
  if (platform === 'darwin') {
    return { cmd: 'open', args: ['-R', absPath] };
  }
  return { cmd: 'xdg-open', args: [path.dirname(absPath)] };
}

export function revealFileInFolder(filePath) {
  if (process.platform === 'win32') return openFolderInOs(path.dirname(filePath), path.basename(filePath));
  const { cmd, args } = buildRevealCommand(filePath, process.platform);
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

function encodePowerShellScript(script) {
  return Buffer.from(String(script || ''), 'utf16le').toString('base64');
}

const WIN32_FOREGROUND_PS = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not ([System.Management.Automation.PSTypeName]'FoundryWin32').Type) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class FoundryWin32 {
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr lpdwProcessId);

  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();

  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);

  public static void BringToFront(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    IntPtr root = GetAncestor(hWnd, 2);
    if (root != IntPtr.Zero) hWnd = root;
    if (IsIconic(hWnd)) {
      ShowWindow(hWnd, 9);
    } else {
      ShowWindow(hWnd, 5);
    }
    IntPtr fg = GetForegroundWindow();
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, IntPtr.Zero) : 0;
    uint tgtThread = GetWindowThreadProcessId(hWnd, IntPtr.Zero);
    uint curThread = GetCurrentThreadId();
    bool attachedFg = false;
    bool attachedTgt = false;
    if (fgThread != 0 && fgThread != curThread) {
      attachedFg = AttachThreadInput(curThread, fgThread, true);
    }
    if (tgtThread != 0 && tgtThread != curThread && tgtThread != fgThread) {
      attachedTgt = AttachThreadInput(curThread, tgtThread, true);
    }
    try {
      SetWindowPos(hWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0043);
      SetWindowPos(hWnd, new IntPtr(-2), 0, 0, 0, 0, 0x0043);
      BringWindowToTop(hWnd);
      SetForegroundWindow(hWnd);
      SwitchToThisWindow(hWnd, true);
    } finally {
      if (attachedTgt) {
        AttachThreadInput(curThread, tgtThread, false);
      }
      if (attachedFg) {
        AttachThreadInput(curThread, fgThread, false);
      }
    }
  }
}
'@
}
function New-FoundryOwner {
  $o = New-Object System.Windows.Forms.Form
  $o.TopMost = $true
  $o.ShowInTaskbar = $false
  $o.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $o.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $o.Size = New-Object System.Drawing.Size(1, 1)
  $o.Opacity = 0
  return $o
}
`.trim();

export function buildWindowsOpenFolderScript() {
  return [
    WIN32_FOREGROUND_PS,
    'function norm([string]$p) {',
    '  try {',
    '    $f = [System.IO.Path]::GetFullPath($p)',
    "    if ($f.Length -gt 3) { return $f.TrimEnd('\\') }",
    '    return $f',
    '  } catch { return $p }',
    '}',
    'function Find-ExplorerHwnd($targetNorm) {',
    '  try {',
    '    $shell = New-Object -ComObject Shell.Application',
    '    foreach ($w in @($shell.Windows())) {',
    '      $url = [string]$w.LocationURL',
    "      if ($url -and $url.StartsWith('file://', [System.StringComparison]::OrdinalIgnoreCase)) {",
    '        try {',
    '          $loc = norm(([System.Uri]$url).LocalPath)',
    '          if ($loc.Equals($targetNorm, [System.StringComparison]::OrdinalIgnoreCase)) {',
    '            $h = [IntPtr]([int64]$w.HWND)',
    '            if ([FoundryWin32]::IsWindowVisible($h)) {',
    '              if ($env:FOUNDRY_SELECT_FILE) {',
    '                $item = $w.Document.Folder.ParseName($env:FOUNDRY_SELECT_FILE)',
    '                if (!$item) { continue }',
    '                $w.Document.SelectItem($item, 29)',
    '              }',
    '              return $h',
    '            }',
    '          }',
    '        } catch {}',
    '      }',
    '    }',
    '  } catch {}',
    '  return [IntPtr]::Zero',
    '}',
    '$target = norm($env:FOUNDRY_OPEN_DIR)',
    '$hwnd = Find-ExplorerHwnd $target',
    'if ($hwnd -eq [IntPtr]::Zero) {',
    '  Start-Process -FilePath "explorer.exe" -WindowStyle Normal -ArgumentList (\'"\' + $target.Replace(\'"\', \'\') + \'"\') | Out-Null',
    '  for ($i = 0; $i -lt 40; $i++) {',
    '    Start-Sleep -Milliseconds 100',
    '    $hwnd = Find-ExplorerHwnd $target',
    '    if ($hwnd -ne [IntPtr]::Zero) { break }',
    '  }',
    '}',
    'if ($hwnd -ne [IntPtr]::Zero) {',
    '  [FoundryWin32]::BringToFront($hwnd)',
    '} elseif ($env:FOUNDRY_SELECT_FILE) { exit 1 }',
  ].join('\n');
}

export function buildWindowsPickFolderScript() {
  return [
    WIN32_FOREGROUND_PS,
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$owner = New-FoundryOwner',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$d.Description = 'Select Videos Folder'",
    '$d.ShowNewFolderButton = $true',
    '$init = $env:FOUNDRY_PICK_INIT_DIR',
    'if ($init -and (Test-Path -LiteralPath $init)) { $d.SelectedPath = $init }',
    'try {',
    '  $owner.Show()',
    '  [FoundryWin32]::BringToFront($owner.Handle)',
    '  $owner.Activate()',
    '  if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {',
    '    [Console]::Out.Write($d.SelectedPath)',
    '  }',
    '} finally {',
    '  $owner.Close()',
    '  $owner.Dispose()',
    '  $d.Dispose()',
    '}',
  ].join('\n');
}

// Explorer may open a tab that COM cannot find. Fall back to its native selection command.
export function waitForFileSelection(child, filePath, launch = spawn, timeoutMs = 9000) {
  return new Promise((resolve, reject) => {
    let finished = false;
    function finish(selected) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (selected) return resolve();
      const { cmd, args } = buildRevealCommand(filePath, 'win32');
      try {
        const explorer = launch(cmd, args, { detached: true, stdio: 'ignore' });
        explorer.once('error', () => reject(new Error('Could not launch Explorer. Use Open videos folder instead.')));
        explorer.once('spawn', () => {
          explorer.unref();
          resolve({ fallback: true });
        });
      } catch (err) { reject(err); }
    }
    const timer = setTimeout(() => {
      finish(false);
      child.unref();
      child.kill();
    }, timeoutMs);
    child.once('error', () => finish(false));
    child.once('close', code => finish(code === 0));
  });
}

export function openFolderInOs(dirPath, selectFile = '') {
  const absDir = process.platform === 'win32' ? path.win32.resolve(dirPath) : path.resolve(dirPath);
  let child;
  if (process.platform === 'win32') {
    const encoded = encodePowerShellScript(buildWindowsOpenFolderScript());
    child = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      env: { ...process.env, FOUNDRY_OPEN_DIR: absDir, FOUNDRY_SELECT_FILE: selectFile },
      stdio: 'ignore',
      windowsHide: true,
    });
    if (selectFile) {
      return waitForFileSelection(child, path.join(absDir, selectFile));
    }
  } else if (process.platform === 'darwin') {
    child = spawn('open', [absDir], { detached: true, stdio: 'ignore' });
  } else {
    child = spawn('xdg-open', [absDir], { detached: true, stdio: 'ignore' });
  }
  child.on('error', () => {});
  child.unref();
}

export async function pickFolderInOs(initialDir = '') {
  if (process.platform === 'win32') {
    const absInit = initialDir ? path.win32.resolve(initialDir) : '';
    const encoded = encodePowerShellScript(buildWindowsPickFolderScript());
    return new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
        env: { ...process.env, FOUNDRY_PICK_INIT_DIR: absInit },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.once('error', (err) => reject(err));
      child.once('close', (code) => {
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Folder picker failed (exit ${code})`));
          return;
        }
        const selected = stdout.trim();
        resolve(selected ? { canceled: false, path: selected } : { canceled: true, path: '' });
      });
    });
  }

  if (process.platform === 'darwin') {
    return new Promise((resolve, reject) => {
      const child = spawn('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select Videos Folder")'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.once('error', (err) => reject(err));
      child.once('close', (code) => {
        if (code === 0) {
          const selected = stdout.trim();
          resolve(selected ? { canceled: false, path: selected } : { canceled: true, path: '' });
          return;
        }
        if (/User canceled|-128/i.test(stderr)) {
          resolve({ canceled: true, path: '' });
          return;
        }
        reject(new Error(stderr.trim() || `Folder picker failed (exit ${code})`));
      });
    });
  }

  const err = new Error('Folder picker is not available on this OS. Paste or type the folder path instead.');
  err.statusCode = 501;
  throw err;
}

export function validateProcessGoals(goals, segments) {
  if (!Array.isArray(goals)) return null;
  let prevTime = -Infinity;
  for (let i = 0; i < goals.length; i++) {
    const t = Number(goals[i]?.rawTime);
    if (!Number.isFinite(t) || t < 0) {
      return `Goal ${i + 1} has an invalid timestamp.`;
    }
    const inSeg = segments.some((s) => t >= Number(s.start) && t <= Number(s.end));
    if (!inSeg) {
      return `Goal ${i + 1} is outside all period cuts.`;
    }
    if (t < prevTime) {
      return `Goal ${i + 1} must not be earlier than Goal ${i}.`;
    }
    prevTime = t;
  }
  return null;
}

export function validateUploadChapters(chapters) {
  if (!Array.isArray(chapters)) return null;
  let prevSec = -1;
  for (let i = 0; i < chapters.length; i++) {
    const t = String(chapters[i]?.time || '').trim();
    const m = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    let sec = null;
    if (m) {
      if (m[3] !== undefined) {
        const h = Number(m[1]), min = Number(m[2]), s = Number(m[3]);
        if (min < 60 && s < 60) sec = h * 3600 + min * 60 + s;
      } else {
        const min = Number(m[1]), s = Number(m[2]);
        if (s < 60) sec = min * 60 + s;
      }
    }
    if (sec === null) return `Chapter ${i + 1} has an invalid timestamp: "${t}".`;
    if (sec < prevSec) {
      return `Chapter ${i + 1} (${t}) must not be earlier than Chapter ${i} (${chapters[i - 1].time}).`;
    }
    prevSec = sec;
  }
  return null;
}

export function streamVideoWithRanges(req, res, videoPath, { contentType = 'video/mp4', cacheControl } = {}) {
  let stat;
  try {
    stat = fs.statSync(videoPath);
    if (!stat.isFile()) throw new Error('Media file is unavailable');
  } catch {
    res.writeHead(404);
    res.end('Media not found');
    return;
  }

  const total = stat.size;
  const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, {
      ...headers,
      'Content-Length': total,
    });
    const stream = fs.createReadStream(videoPath);
    trackVideoStream(videoPath, stream, res);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  const match = range.match(/^bytes=(\d+)-(\d*)$/);
  if (!match) {
    res.writeHead(416, { 'Content-Range': `bytes */${total}` });
    res.end();
    return;
  }

  const start = Number(match[1]);
  const end = match[2] ? Math.min(total - 1, Number(match[2])) : Math.min(total - 1, start + 4 * 1024 * 1024 - 1);
  if (start >= total || end < start) {
    res.writeHead(416, { 'Content-Range': `bytes */${total}` });
    res.end();
    return;
  }

  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${total}`,
    ...headers,
    'Content-Length': end - start + 1,
  });
  const stream = fs.createReadStream(videoPath, { start, end });
  trackVideoStream(videoPath, stream, res);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

const activeVideoStreams = new Map();

function normalizeVideoPathKey(videoPath) {
  const resolved = path.resolve(videoPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function trackVideoStream(videoPath, stream, res) {
  const key = normalizeVideoPathKey(videoPath);
  let set = activeVideoStreams.get(key);
  if (!set) {
    set = new Set();
    activeVideoStreams.set(key, set);
  }
  const entry = { stream, res };
  set.add(entry);
  const cleanup = () => {
    set.delete(entry);
    if (set.size === 0) activeVideoStreams.delete(key);
  };
  stream.once('close', cleanup);
  stream.once('error', cleanup);
}

export async function closeVideoStreamsForPath(videoPath, timeoutMs = 1500) {
  const key = normalizeVideoPathKey(videoPath);
  const set = activeVideoStreams.get(key);
  if (!set || set.size === 0) return;

  const entries = [...set];
  const waiters = entries.map(({ stream, res }) => {
    const p = stream.closed || stream.destroyed
      ? Promise.resolve()
      : new Promise((resolve) => {
          stream.once('close', resolve);
          stream.once('error', resolve);
        });
    try { stream.destroy(); } catch {}
    try { if (!res.destroyed) res.destroy(); } catch {}
    return p;
  });

  let timer;
  try {
    await Promise.race([
      Promise.all(waiters),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function buildReviewHtml(state) {
  const safeJson = JSON.stringify(state).replace(/</g, '\\u003c');
  const videoSrc = String(state.videoUrl || '/video').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const arrowLeftSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>';
  const backLink = state.returnUrl
    ? `<a class="btn sm" href="${String(state.returnUrl).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${arrowLeftSvg}<span>Back to Studio</span></a>`
    : '<span></span>';
  const topBar = `<div class="top-bar">${backLink}<button type="button" class="sm" id="btnTheme" title="Switch Light / Dark theme"></button></div>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${state.mode === 'process' ? 'Review video cuts & goals' : 'Review YouTube upload'}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap" />
<style>
  :root {
    color-scheme: dark;
    --font: 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    --mono: 'IBM Plex Mono', ui-monospace, Consolas, monospace;
    --ease: cubic-bezier(0.22, 1, 0.36, 1);

    --deep: #0f0f10;
    --bg: #141415;
    --card: #19191b;
    --raised: #232325;
    --raised-hover: #2c2c2f;
    --hairline: rgba(237, 237, 237, 0.08);
    --hairline-strong: rgba(237, 237, 237, 0.16);
    --card-shadow: none;
    --btn-inset: inset 0 1px 0 rgba(255, 255, 255, 0.08);

    --text: #ededed;
    --text-2: #a1a1a6;
    --muted: #85858b;

    --accent: #60a5fa;
    --accent-soft: rgba(96, 165, 250, 0.12);
    --accent-border: rgba(96, 165, 250, 0.32);

    --primary-bg: #ededed;
    --primary-hover: #ffffff;
    --primary-text: #141415;

    --ok: #4cc38a;
    --ok-soft: rgba(76, 195, 138, 0.18);
    --amber: #e5a93c;
    --err: #e5484d;
    --err-soft: rgba(229, 72, 77, 0.12);
    --cyan: #38bdf8;
    --playhead: #ededed;
    --overlay-bg: rgba(15, 15, 16, 0.92);
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --deep: #f4f4f5;
    --bg: #fafafa;
    --card: #ffffff;
    --raised: #f4f4f5;
    --raised-hover: #e4e4e7;
    --hairline: rgba(23, 23, 23, 0.08);
    --hairline-strong: rgba(23, 23, 23, 0.16);
    --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
    --btn-inset: none;

    --text: #171717;
    --text-2: #525252;
    --muted: #737373;

    --accent: #1d4ed8;
    --accent-soft: rgba(37, 99, 235, 0.08);
    --accent-border: rgba(37, 99, 235, 0.28);

    --primary-bg: #171717;
    --primary-hover: #2e2e30;
    --primary-text: #ffffff;

    --ok: #16a34a;
    --ok-soft: rgba(22, 163, 74, 0.16);
    --amber: #d97706;
    --err: #dc2626;
    --err-soft: rgba(220, 38, 38, 0.10);
    --cyan: #0284c7;
    --playhead: #171717;
    --overlay-bg: rgba(250, 250, 250, 0.94);
  }

  * { box-sizing: border-box; }
  body { margin: 0; font-family: var(--font); font-size: 14px; font-weight: 400; line-height: 1.5; background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased; }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .wrap { max-width: 1600px; margin: 0 auto; padding: 20px 24px 40px; }
  .top-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
  h1 { margin: 0 0 12px; font-size: 20px; font-weight: 500; line-height: 1.25; }
  .note { background: var(--card); border: 1px solid var(--hairline); border-left: 3px solid var(--accent); color: var(--text-2); padding: 12px 16px; border-radius: 8px; margin-bottom: 16px; font-size: 13px; }
  .grid { display: grid; grid-template-columns: 1.6fr 1fr; gap: 20px; align-items: start; }
  @media (max-width: 1024px) { .grid { grid-template-columns: 1fr; } }
  .card { background: var(--card); border: 1px solid var(--hairline); border-radius: 12px; padding: 20px; box-shadow: var(--card-shadow); }
  video { width: 100%; border-radius: 8px; background: #000; display: block; max-height: 76vh; }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
  .time-readout { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 16px; font-weight: 500; color: var(--accent); margin-right: auto; }
  .timeline { position: relative; height: 24px; background: var(--deep); border: 1px solid var(--hairline); border-radius: 6px; margin-top: 12px; cursor: pointer; overflow: hidden; }
  .tl-seg { position: absolute; top: 0; bottom: 0; background: var(--ok-soft); border-left: 2px solid var(--ok); border-right: 1px solid var(--ok); }
  .tl-horn { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--err); opacity: 0.85; pointer-events: none; }
  .tl-whistle { position: absolute; top: 12px; bottom: 2px; width: 2px; margin-left: -1px; background: var(--cyan); opacity: 0.72; pointer-events: none; }
  .tl-goal { position: absolute; top: 2px; bottom: 2px; width: 4px; margin-left: -2px; background: var(--amber); border-radius: 2px; }
  .tl-playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--playhead); pointer-events: none; }

  .cue-bar { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--hairline); display: flex; flex-direction: column; gap: 8px; }
  .cue-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .cue-chip { height: 26px; padding: 0 9px; border-radius: 6px; font-family: var(--mono); font-size: 11px; font-variant-numeric: tabular-nums; }
  .cue-chip.suggested { border-color: var(--err); color: var(--text); }
  .cue-chip.active { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
  label.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-2); cursor: pointer; user-select: none; }
  label.chk input { width: auto; min-height: auto; margin: 0; accent-color: var(--accent); }

  button, a.btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    height: 32px; padding: 0 12px; border-radius: 8px;
    background: var(--raised); color: var(--text); border: 1px solid var(--hairline-strong); box-shadow: var(--btn-inset);
    font-family: var(--font); font-size: 12px; font-weight: 500; cursor: pointer; text-decoration: none;
    transition: color 150ms var(--ease), background-color 150ms var(--ease), border-color 150ms var(--ease), transform 150ms var(--ease);
  }
  button:hover, a.btn:hover { background: var(--raised-hover); }
  button:active, a.btn:active { transform: scale(0.98); }
  button.sm, a.btn.sm { height: 32px; padding: 0 12px; }
  button.primary { height: 36px; padding: 0 16px; background: var(--primary-bg); border-color: transparent; color: var(--primary-text); font-size: 13px; box-shadow: none; }
  button.primary:hover { background: var(--primary-hover); }
  button.danger { background: transparent; border-color: var(--hairline-strong); color: var(--err); box-shadow: none; }
  button.danger:hover { background: var(--err-soft); border-color: var(--err); }
  button.set-btn { background: var(--accent-soft); border-color: var(--accent-border); color: var(--accent); box-shadow: none; }
  button.set-btn:hover { border-color: var(--accent); }

  .section-title { font-size: 13px; font-weight: 500; color: var(--text-2); margin: 0 0 8px; display: flex; justify-content: space-between; align-items: center; }
  .row { display: grid; gap: 8px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--hairline); font-size: 13px; }
  .row:last-child { border-bottom: none; }
  .row-period { grid-template-columns: 64px 76px auto 76px auto auto; }
  .goal-item { padding: 8px 0; border-bottom: 1px solid var(--hairline); }
  .goal-item:last-child { border-bottom: none; }
  .row-goal { grid-template-columns: 1fr 80px auto auto auto; padding: 0; border-bottom: none; }
  .goal-cands { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; }
  .goal-cands-lbl { font-size: 11px; color: var(--muted); }
  .goal-meta { font-size: 11px; color: var(--muted); margin-left: 6px; font-family: var(--mono); }
  .row-chap { grid-template-columns: 76px 1fr auto auto auto; }
  .btn-group { display: inline-flex; gap: 4px; align-items: center; }
  input, select, textarea { min-height: 32px; background: var(--deep); color: var(--text); border: 1px solid var(--hairline-strong); border-radius: 6px; padding: 4px 8px; font-size: 13px; font-family: var(--font); }
  input.ts { font-family: var(--mono); font-variant-numeric: tabular-nums; width: 100%; text-align: center; }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 12px; font-weight: 500; color: var(--text-2); margin-bottom: 4px; }
  .field input, .field select, .field textarea { width: 100%; }
  .footer { display: flex; gap: 12px; justify-content: flex-end; align-items: center; margin-top: 16px; }
  .err-banner { background: var(--err-soft); border: 1px solid var(--err); color: var(--err); padding: 8px 12px; border-radius: 8px; font-size: 13px; margin-top: 12px; display: none; }
  .hint { font-size: 12px; color: var(--muted); margin-top: 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .seg-tabs { display: inline-flex; gap: 4px; padding: 3px; border-radius: 8px; background: var(--deep); border: 1px solid var(--hairline-strong); }
  .seg-tab { height: 28px; padding: 0 10px; border-radius: 6px; border: 1px solid transparent; background: transparent; color: var(--muted); font-size: 12px; box-shadow: none; }
  .seg-tab:hover { color: var(--text); background: var(--raised); }
  .seg-tab.active { background: var(--raised); border-color: var(--hairline-strong); color: var(--text); }
  .manual-box { background: var(--deep); border: 1px solid var(--hairline-strong); border-radius: 8px; padding: 12px; margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
  .manual-step { display: flex; flex-direction: column; gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--hairline); }
  .manual-step:last-child { padding-bottom: 0; border-bottom: none; }
  .manual-step-title { font-size: 12px; font-weight: 500; color: var(--text); }
  .manual-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .warn-note { background: var(--deep); border: 1px solid var(--hairline); border-left: 3px solid var(--amber); color: var(--text-2); padding: 10px 12px; border-radius: 8px; margin-top: 12px; font-size: 12px; }
  kbd { display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 22px; padding: 0 6px; border-radius: 4px; background: var(--raised); border: 1px solid var(--hairline-strong); font-family: var(--mono); font-size: 11px; color: var(--text); }
  code { font-family: var(--mono); font-size: 12px; color: var(--text-2); }
  .done-overlay { position: fixed; inset: 0; background: var(--overlay-bg); display: none; place-items: center; font-size: 18px; text-align: center; z-index: 50; }
  .edit-tools, .goal-head, .axis { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .edit-tools { margin-bottom:14px; font-size:12px; color:var(--muted); }
  .edit-tools [hidden] { display:none; }
  .edit-tools button:disabled { opacity:.45; cursor:default; }
  #draftStatus { margin-left:auto; }
  #draftWarning { color:var(--err); }
  .cuts > * { min-width:0; }
  .cuts video { max-height:52vh; }
  .cuts .hint code { overflow-wrap:anywhere; }
  #filmstrip canvas { display:block; width:100%; height:clamp(32px,4vw,64px); margin-top:16px; border-radius:6px; cursor:crosshair; }
  .cuts .timeline { height:calc(var(--markers,28px) + 24px); margin-top:5px; }
  .cuts .tl-seg { top:var(--markers,28px); font:600 11px/22px var(--font); text-align:center; overflow:hidden; }
  .cuts .tl-horn,.cuts .tl-whistle { top:var(--markers,28px); }
  .cuts .tl-playhead { top:var(--markers,28px); }
  .cuts .tl-goal { top:3px; bottom:auto; width:22px; height:22px; margin-left:-11px; padding:0; border-radius:50%; font:600 11px var(--font); background:var(--amber); color:#14110c; }
  .cuts .tl-goal.reviewed { background:var(--ok); color:var(--primary-text); }
  .cuts .tl-goal:hover { transform:scale(1.12); z-index:2; }
  .axis { justify-content:space-between; font-size:11px; color:var(--muted); margin-top:6px; }
  .cuts .row-period { grid-template-columns:1fr 76px auto 76px auto 30px; gap:5px; }
  .cuts .row-period button, .cuts .row-goal button { padding:0 8px; }
  .cuts .row-goal { grid-template-columns:minmax(0,1fr) 82px auto 30px; overflow-wrap:anywhere; }
  .goal-head { justify-content:space-between; margin-bottom:8px; }
  .cuts .row-goal .goal-name { height:auto; min-height:32px; border:none; box-shadow:none; background:transparent; padding:0; text-align:left; justify-content:start; }
  .cuts .goal-name:hover { text-decoration:underline; }
  .goal-head button { height:28px; }
  .preview { color:var(--accent); border-color:var(--accent-border); background:var(--accent-soft); }
  .goal-item.watching { background:var(--accent-soft); }
  .review-check[aria-pressed=true] { color:var(--ok); background:var(--ok-soft); }
  #goalCount { color:var(--muted); margin-left:6px; }
  .cuts .footer { flex-wrap:wrap; position:sticky; bottom:0; background:var(--card); padding:10px 0; }
  @media(min-width:1025px) {
    .grid.cuts { grid-template-columns:minmax(0,1.55fr) minmax(480px,1fr); }
    .cuts > :first-child { position:sticky; top:12px; }
    .edit-tools { margin-top:-4px; }
    .cuts .controls { gap:5px; }
  }
  @media(max-width:580px) {
    .wrap { padding:12px; }
    .cuts .card { padding:12px; }
    .cuts .row-period { grid-template-columns:1fr 1fr auto; }
    .row-period > span:first-child { grid-column:1 / 3; }
    .row-period > .danger { grid-column:3; grid-row:1; }
    .row-period input { grid-column:1; }
    .row-period .btn-group { grid-column:2 / 4; }
    .cuts .row-goal > :first-child { grid-column:1 / -1; }
    .cuts .row-goal { grid-template-columns:1fr auto auto; }
    .cuts .footer { gap:4px; }
    .cuts .footer button { padding:0 8px; }
  }
</style>
</head>
<body>
<div class="wrap">
  ${topBar}
  <h1>${state.mode === 'process' ? 'Review cuts and goals' : 'Review YouTube upload'} — <span id="titleLabel"></span></h1>
  <div class="note" id="bannerNote"></div>
  ${state.mode === 'process' ? `<div class="edit-tools">
    <button id="undoEdit" title="Undo (Ctrl+Z)">↶ Undo</button>
    <button id="redoEdit" title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
    <span id="draftStatus" role="status"></span>
    <button id="discardEdit" hidden>Discard draft</button>
    <span id="draftWarning" role="alert"></span>
  </div>` : ''}
  <div class="grid ${state.mode === 'process' ? 'cuts' : ''}">
    <div class="card">
      <video id="vid" controls preload="metadata" src="${videoSrc}"></video>
      ${state.mode === 'process' ? '<div id="filmstrip" title="Click to jump to a moment"></div>' : ''}
      <div class="timeline" id="timeline" title="Click anywhere to seek"></div>
      ${state.mode === 'process' ? '<div class="axis"><span>00:00</span><strong id="previewLabel">Choose a goal to preview</strong><span id="durationLabel"></span></div>' : ''}
      <div class="controls">
        <span class="time-readout" id="curTime">00:00</span>
        <button type="button" onclick="nudge(-10)">-10s</button>
        <button type="button" onclick="nudge(-5)">-5s</button>
        <button type="button" onclick="nudge(-1)">-1s</button>
        <button type="button" onclick="nudge(1)">+1s</button>
        <button type="button" onclick="nudge(5)">+5s</button>
        <button type="button" onclick="nudge(10)">+10s</button>
        <select id="speedSel" title="Playback speed" style="width:auto">
          <option value="1">1x</option>
          <option value="1.5">1.5x</option>
          <option value="2">2x</option>
          <option value="3">3x</option>
        </select>
      </div>
      <div id="cueBarHost"></div>
      <div class="hint"><span><kbd>Space</kbd> play/pause</span><span><kbd>&larr;</kbd> <kbd>&rarr;</kbd> -/+5s</span><span><kbd>Shift</kbd>+<kbd>&larr;</kbd>/<kbd>&rarr;</kbd> -/+1s</span><span id="cueHintWrap"></span><span style="margin-left:auto"><code id="filePath"></code></span></div>
    </div>
    <div class="card" id="editorCard"></div>
  </div>
</div>
<div class="done-overlay" id="doneOverlay"><div id="doneMsg"></div></div>

<script>
const STATE = ${safeJson};
const THEME_KEY = 'foundry-studio-theme';
const SUN_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/></svg>';
const MOON_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
function applyTheme(t) {
  const theme = t === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('btnTheme');
  if (btn) btn.innerHTML = theme === 'light' ? (MOON_SVG + '<span>Dark</span>') : (SUN_SVG + '<span>Light</span>');
  return theme;
}
applyTheme(getPreferredTheme());
document.getElementById('btnTheme')?.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch {}
});
window.addEventListener('storage', (e) => {
  if (e.key === THEME_KEY && (e.newValue === 'light' || e.newValue === 'dark')) {
    applyTheme(e.newValue);
  }
});
const vid = document.getElementById('vid');
const curTimeEl = document.getElementById('curTime');
const timelineEl = document.getElementById('timeline');
const editorCard = document.getElementById('editorCard');

document.getElementById('titleLabel').textContent = STATE.headerTitle || [STATE.teams, STATE.date].filter(Boolean).join(' · ') || 'Video';
document.getElementById('filePath').textContent = STATE.videoPath || '';
document.getElementById('bannerNote').textContent = STATE.mode === 'process'
  ? 'Set each period’s start and end at the playhead. Select a numbered goal to play from five seconds before it, then mark it reviewed.'
  : 'These chapters go into the YouTube video description and can also be edited later in YouTube Studio.';

function fmt(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + p(m) + ':' + p(r) : p(m) + ':' + p(r);
}

function parseTs(str) {
  const s = String(str || '').trim();
  if (!s) return null;
  if (/^\\d+(\\.\\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (parts.some((p) => !/^\\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  if (parts.length === 2) {
    return nums[1] < 60 ? nums[0] * 60 + nums[1] : null;
  }
  return nums[1] < 60 && nums[2] < 60 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : null;
}

function seek(sec) {
  vid.currentTime = Math.max(0, Math.min(vid.duration || 1e9, Number(sec) || 0));
}

function nudge(delta) {
  seek(vid.currentTime + delta);
}

const AUDIO_HORNS = Array.isArray(STATE.audioCues?.horns) ? STATE.audioCues.horns : [];
const AUDIO_WHISTLES = Array.isArray(STATE.audioCues?.whistles) ? STATE.audioCues.whistles : [];
let showHorns = true;
let showWhistles = true;

function jumpCue(kind, dir) {
  const list = kind === 'horn' ? AUDIO_HORNS : AUDIO_WHISTLES;
  if (!list.length) return;
  const cur = Number(vid.currentTime) || 0;
  let target = null;
  if (dir > 0) {
    target = list.find((c) => Number(c.t) > cur + 2.5) || list[0];
  } else {
    for (let i = list.length - 1; i >= 0; i--) {
      if (Number(list[i].t) < cur + 1.5) {
        target = list[i];
        break;
      }
    }
    if (!target) target = list[list.length - 1];
  }
  if (target) seek(Math.max(0, Number(target.t) - 2));
}

function renderCueBar() {
  const host = document.getElementById('cueBarHost');
  const hintWrap = document.getElementById('cueHintWrap');
  if (!host || STATE.mode !== 'process' || (AUDIO_HORNS.length === 0 && AUDIO_WHISTLES.length === 0)) {
    if (host) host.innerHTML = '';
    if (hintWrap) hintWrap.innerHTML = '';
    return;
  }

  let html = '<div class="cue-bar"><div class="cue-row">';
  if (AUDIO_HORNS.length > 0) {
    html += '<label class="chk"><input type="checkbox" id="chkShowHorns" ' + (showHorns ? 'checked' : '') + ' /> Horns (' + AUDIO_HORNS.length + ')</label>' +
      '<button type="button" onclick="jumpCue(\\'horn\\', -1)" title="Previous arena horn (Shift+H)">&larr; Horn</button>' +
      '<button type="button" onclick="jumpCue(\\'horn\\', 1)" title="Next arena horn (H)">Horn &rarr;</button>';
  }
  if (AUDIO_WHISTLES.length > 0) {
    html += '<label class="chk"><input type="checkbox" id="chkShowWhistles" ' + (showWhistles ? 'checked' : '') + ' /> Whistles (' + AUDIO_WHISTLES.length + ')</label>' +
      '<button type="button" onclick="jumpCue(\\'whistle\\', -1)" title="Previous whistle (Shift+W)">&larr; Whistle</button>' +
      '<button type="button" onclick="jumpCue(\\'whistle\\', 1)" title="Next whistle (W)">Whistle &rarr;</button>';
  }
  html += '</div>';

  if (AUDIO_HORNS.length > 0) {
    html += '<div class="cue-row">' +
      AUDIO_HORNS.map((h) => {
        const tag = h.suggestedPeriod ? ('P' + h.suggestedPeriod + ' end') : 'Horn';
        const cls = h.suggestedPeriod ? 'cue-chip suggested' : 'cue-chip';
        const target = Math.max(0, Number(h.t) - 3);
        return '<button type="button" class="' + cls + '" onclick="seek(' + target + ')" title="Jump to horn @ ' + escapeAttr(fmt(h.t)) + '">' + escapeHtml(tag) + ' ' + escapeHtml(fmt(h.t)) + '</button>';
      }).join('') +
      '</div>';
  }
  html += '</div>';
  host.innerHTML = html;

  document.getElementById('chkShowHorns')?.addEventListener('change', (e) => { showHorns = e.target.checked; renderTimeline(); });
  document.getElementById('chkShowWhistles')?.addEventListener('change', (e) => { showWhistles = e.target.checked; renderTimeline(); });

  if (hintWrap) {
    hintWrap.innerHTML =
      (AUDIO_HORNS.length ? '<span><kbd>H</kbd> next/prev horn</span>' : '') +
      (AUDIO_WHISTLES.length ? '<span><kbd>W</kbd> next/prev whistle</span>' : '');
  }
}

document.getElementById('speedSel')?.addEventListener('change', (e) => {
  vid.playbackRate = Number(e.target.value) || 1;
});

const cuts = STATE.mode === 'process'
  ? (${createCutEditor.toString()})(STATE, vid, renderEditor, seek, fmt) : null;

function renderTimeline(input) {
  const dur = vid.duration || STATE.duration || 1;
  timelineEl.innerHTML = '';
  if (STATE.mode === 'process') {
    cuts.changed(input);
    document.getElementById('durationLabel').textContent = fmt(dur);
    for (const [index, seg] of STATE.segments.entries()) {
      const div = document.createElement('div');
      div.className = 'tl-seg';
      div.textContent = 'P' + (index + 1);
      div.title = 'Period ' + (index + 1) + ' · ' + fmt(seg.start) + ' – ' + fmt(seg.end);
      div.style.left = (seg.start / dur * 100) + '%';
      div.style.width = (Math.max(0, seg.end - seg.start) / dur * 100) + '%';
      timelineEl.appendChild(div);
    }
    if (showWhistles) {
      for (const w of AUDIO_WHISTLES) {
        const tick = document.createElement('div');
        tick.className = 'tl-whistle';
        tick.style.left = (w.t / dur * 100) + '%';
        tick.title = 'Whistle @ ' + fmt(w.t);
        timelineEl.appendChild(tick);
      }
    }
    if (showHorns) {
      for (const h of AUDIO_HORNS) {
        const tick = document.createElement('div');
        tick.className = 'tl-horn';
        tick.style.left = (h.t / dur * 100) + '%';
        tick.title = (h.suggestedPeriod ? 'Suggested P' + h.suggestedPeriod + ' horn' : 'Horn') + ' @ ' + fmt(h.t);
        timelineEl.appendChild(tick);
      }
    }
    for (const [i, g] of STATE.goals.entries()) {
      const pin = document.createElement('button');
      pin.className = 'tl-goal' + (g.reviewed ? ' reviewed' : '');
      pin.title = 'Preview goal ' + (i + 1) + ' at ' + fmt(g.rawTime);
      pin.textContent = i + 1;
      pin.onclick = e => { e.stopPropagation(); cuts.preview(i); };
      pin.dataset.position = g.rawTime / dur;
      timelineEl.appendChild(pin);
    }
  } else {
    for (const ch of STATE.chapters) {
      const sec = parseTs(ch.time);
      if (sec === null) continue;
      const pin = document.createElement('div');
      pin.className = 'tl-goal';
      pin.style.left = (sec / dur * 100) + '%';
      timelineEl.appendChild(pin);
    }
  }
  const ph = document.createElement('div');
  ph.className = 'tl-playhead';
  ph.id = 'playhead';
  ph.style.left = (vid.currentTime / dur * 100) + '%';
  timelineEl.appendChild(ph);
  cuts?.layoutMarkers();
}

timelineEl.addEventListener('click', (e) => {
  const rect = timelineEl.getBoundingClientRect();
  const dur = vid.duration || STATE.duration || 1;
  seek(((e.clientX - rect.left) / rect.width) * dur);
});

vid.addEventListener('timeupdate', () => {
  curTimeEl.textContent = fmt(vid.currentTime);
  const ph = document.getElementById('playhead');
  const dur = vid.duration || STATE.duration || 1;
  if (ph) ph.style.left = (vid.currentTime / dur * 100) + '%';
});
vid.addEventListener('loadedmetadata', renderTimeline);

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (e.code === 'Space' && document.activeElement.tagName === 'BUTTON') return;
  if (e.code === 'Space') { e.preventDefault(); vid.paused ? vid.play() : vid.pause(); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); nudge(e.shiftKey ? -1 : -5); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); nudge(e.shiftKey ? 1 : 5); }
  else if (e.code === 'KeyH' && STATE.mode === 'process' && AUDIO_HORNS.length > 0) { e.preventDefault(); jumpCue('horn', e.shiftKey ? -1 : 1); }
  else if (e.code === 'KeyW' && STATE.mode === 'process' && AUDIO_WHISTLES.length > 0) { e.preventDefault(); jumpCue('whistle', e.shiftKey ? -1 : 1); }
});

function renderEditor() {
  if (STATE.mode === 'process') {
    let html = '<div class="section-title"><span>Periods · start and end</span><button type="button" onclick="addPeriod()">+ Add period</button></div>';
    STATE.segments.forEach((s, i) => {
      html += '<div class="row row-period">' +
        '<span style="font-weight:500">Period ' + (i + 1) + '</span>' +
        '<input class="ts" id="seg_start_' + i + '" value="' + fmt(s.start) + '" oninput="applySeg(' + i + ',\\'start\\')" />' +
        '<span class="btn-group"><button type="button" onclick="goInput(\\'seg_start_' + i + '\\')">Go</button><button type="button" class="set-btn" onclick="fillCurrent(\\'seg_start_' + i + '\\', ()=>applySeg(' + i + ',\\'start\\'))">Set</button></span>' +
        '<input class="ts" id="seg_end_' + i + '" value="' + fmt(s.end) + '" oninput="applySeg(' + i + ',\\'end\\')" />' +
        '<span class="btn-group"><button type="button" onclick="goInput(\\'seg_end_' + i + '\\')">Go</button><button type="button" class="set-btn" onclick="fillCurrent(\\'seg_end_' + i + '\\', ()=>applySeg(' + i + ',\\'end\\'))">Set</button></span>' +
        '<button type="button" class="danger" onclick="removePeriod(' + i + ')" title="Remove">&times;</button>' +
      '</div>';
    });

    html += '<div class="section-title" style="margin-top:16px"><span>Goals <small id="goalCount"></small></span><button type="button" onclick="addGoal()">+ Add goal</button></div>';
    if (STATE.goals.length === 0) {
      html += '<div class="hint" style="margin-top:0;margin-bottom:8px">No goals yet &mdash; scrub or press <kbd>W</kbd> (whistles) and click <strong>+ Add goal</strong> at the playhead.</div>';
    }
    STATE.goals.forEach((g, i) => {
      const label = (i + 1) + '. ' + (g.team || 'Goal') + (g.score ? ' (' + g.score + ')' : '') + (g.scorer ? ' - ' + g.scorer : '');
      const metaBadge = g.period && g.clockTime ? '<span class="goal-meta">P' + escapeHtml(g.period) + ' ' + escapeHtml(g.clockTime) + '</span>' : '';
      const labelHtml = g.manualLabel || (!g.score && !g.scorer)
        ? '<input value="' + escapeAttr(g.team || '') + '" placeholder="Goal label (e.g. Sk8Balls 1-0)" oninput="STATE.goals[' + i + '].team=this.value;cuts.changed(this)" />'
        : '<button class="goal-name" onclick="cuts.preview(' + i + ')">' + escapeHtml(label) + metaBadge + '</button>';
      html += '<div class="goal-item">' +
        '<div class="goal-head"><button class="preview" onclick="cuts.preview(' + i + ')">▶ Goal ' + (i + 1) + ' · ' + fmt(g.rawTime) + '</button>' +
        '<button id="check_' + i + '" class="review-check" aria-pressed="' + Boolean(g.reviewed) + '" onclick="cuts.toggle(' + i + ')">' +
          (g.reviewed ? '✓ Reviewed' : 'Mark reviewed') + '</button></div>' +
        '<div class="row row-goal">' +
          labelHtml +
          '<input class="ts" id="goal_' + i + '" value="' + fmt(g.rawTime) + '" oninput="applyGoal(' + i + ', true)" />' +
          '<button type="button" class="set-btn" onclick="fillCurrent(\\'goal_' + i + '\\', ()=>applyGoal(' + i + ', true))">Set</button>' +
          '<button type="button" class="danger" onclick="removeGoal(' + i + ')" title="Remove">&times;</button>' +
        '</div>';
      if (Array.isArray(g.candidates) && g.candidates.length > 0) {
        html += '<div class="goal-cands"><span class="goal-cands-lbl">Audio cues:</span>';
        g.candidates.forEach((candT, cIdx) => {
          const tNum = Number(candT);
          const isActive = Math.abs(Number(g.rawTime) - tNum) <= 1;
          html += '<button type="button" class="cue-chip' + (isActive ? ' active' : '') + '" onclick="pickGoalCandidate(' + i + ', ' + tNum + ')" title="Use audio candidate #' + (cIdx + 1) + ' and preview from 5s before">#' + (cIdx + 1) + ' ' + fmt(tNum) + '</button>';
        });
        html += '</div>';
      }
      html += '</div>';
    });

    html += '<div class="err-banner" id="errBanner"></div>' +
      '<div class="footer">' +
      '<button type="button" onclick="submitAction(\\'cancel\\')">' + (STATE.returnUrl ? 'Back to Studio' : 'Cancel') + '</button>' +
      '<button type="button" class="primary" onclick="submitAction(\\'confirm\\')">' + escapeHtml(STATE.confirmLabel || 'Confirm & render video') + '</button>' +
    '</div>';
    editorCard.innerHTML = html;
  } else {
    if (!STATE.uploadMode) {
      STATE.uploadMode = STATE.oauthReady === false ? 'manual' : 'api';
    }
    const isManual = STATE.uploadMode === 'manual';
    let html = '<div class="section-title" style="margin-bottom:12px"><span>Upload method</span>' +
      '<div class="seg-tabs">' +
        '<button type="button" class="seg-tab' + (isManual ? ' active' : '') + '" onclick="setUploadMode(\\'manual\\')">Upload in browser</button>' +
        '<button type="button" class="seg-tab' + (!isManual ? ' active' : '') + '" onclick="setUploadMode(\\'api\\')">API upload (OAuth)</button>' +
      '</div></div>' +
      '<div class="field"><label>YouTube title</label><input id="ytTitle" value="' + escapeAttr(STATE.title) + '" oninput="STATE.title=this.value" /></div>' +
      '<div class="field"><label>Privacy</label><select id="ytPrivacy" onchange="STATE.privacy=this.value">' +
      ['unlisted', 'private', 'public'].map((p) => '<option value="' + p + '"' + (STATE.privacy === p ? ' selected' : '') + '>' + p + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label>Description note (above chapters)</label><textarea rows="2" oninput="STATE.extraDescription=this.value">' + escapeHtml(STATE.extraDescription || '') + '</textarea></div>' +
      '<div class="section-title"><span>YouTube chapters</span><button type="button" onclick="addChapter()">+ Add</button></div>';

    STATE.chapters.forEach((ch, i) => {
      html += '<div class="row row-chap">' +
        '<input class="ts" id="chap_' + i + '" value="' + escapeAttr(ch.time) + '" oninput="applyChap(' + i + ')" />' +
        '<input value="' + escapeAttr(ch.label) + '" oninput="STATE.chapters[' + i + '].label=this.value" />' +
        '<button type="button" onclick="goInput(\\'chap_' + i + '\\')">Go</button>' +
        '<button type="button" class="set-btn" onclick="fillCurrent(\\'chap_' + i + '\\', ()=>applyChap(' + i + '))">Set</button>' +
        '<button type="button" class="danger" onclick="STATE.chapters.splice(' + i + ',1);renderEditor()">&times;</button>' +
      '</div>';
    });

    if (isManual) {
      html += '<div class="manual-box">' +
        '<div class="manual-step">' +
          '<div class="manual-step-title">1. Open YouTube Studio &amp; select your video file</div>' +
          '<div class="manual-actions">' +
            '<a class="btn primary" href="https://www.youtube.com/upload" target="_blank" rel="noopener">Open YouTube Upload</a>' +
            '<button type="button" onclick="copyTextToClipboard(STATE.videoPath || \\'\\', this)">Copy file path</button>' +
          '</div>' +
        '</div>' +
        '<div class="manual-step">' +
          '<div class="manual-step-title">2. Copy title &amp; full description (note + chapters)</div>' +
          '<div class="manual-actions">' +
            '<button type="button" onclick="copyTextToClipboard(STATE.title || \\'\\', this)">Copy title</button>' +
            '<button type="button" onclick="copyTextToClipboard(buildFullDescriptionClient(), this)">Copy full description</button>' +
          '</div>' +
        '</div>' +
        '<div class="manual-step">' +
          '<div class="manual-step-title">3. Paste the YouTube URL after uploading</div>' +
          '<input id="ytManualUrl" type="text" value="' + escapeAttr(STATE.manualYoutubeUrl || '') + '" placeholder="https://youtu.be/... or https://www.youtube.com/watch?v=..." oninput="STATE.manualYoutubeUrl=this.value" />' +
        '</div>' +
      '</div>' +
      '<div class="err-banner" id="errBanner"></div>' +
      '<div class="footer">' +
        '<button type="button" onclick="submitAction(\\'cancel\\')">Cancel</button>' +
        '<button type="button" onclick="submitAction(\\'manual_skip\\')">Finish without URL</button>' +
        '<button type="button" class="primary" onclick="submitAction(\\'manual_save\\')">Save URL &amp; finish</button>' +
      '</div>';
    } else {
      if (STATE.oauthReady === false) {
        html += '<div class="warn-note">YouTube OAuth is not configured (<code>npm run yt-auth</code>). Switch to <strong>Upload in browser</strong> to upload without Google Cloud setup.</div>';
      }
      html += '<div class="err-banner" id="errBanner"></div>' +
        '<div class="footer">' +
        '<button type="button" onclick="submitAction(\\'cancel\\')">Cancel</button>' +
        '<button type="button" class="primary" onclick="submitAction(\\'confirm\\')"' + (STATE.oauthReady === false ? ' disabled' : '') + '>Confirm &amp; upload to YouTube</button>' +
      '</div>';
    }
    editorCard.innerHTML = html;
  }
  renderTimeline();
}

function escapeAttr(s) { return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function escapeHtml(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function setUploadMode(mode) { STATE.uploadMode = mode === 'manual' ? 'manual' : 'api'; renderEditor(); }
function buildFullDescriptionClient() {
  const parts = [];
  const extra = String(STATE.extraDescription || '').trim();
  if (extra) parts.push(extra);
  const chaps = (STATE.chapters || [])
    .map((c) => (String(c.time || '00:00').trim() + ' ' + String(c.label || '').trim()).trim())
    .filter(Boolean)
    .join('\\n');
  if (chaps) parts.push(chaps);
  return parts.join('\\n\\n');
}
async function copyTextToClipboard(text, btnEl) {
  const value = String(text ?? '');
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (btnEl) {
      const prev = btnEl.textContent;
      btnEl.textContent = 'Copied!';
      setTimeout(() => { btnEl.textContent = prev; }, 1400);
    }
  } catch (err) {
    showError('Could not copy to clipboard: ' + (err && err.message ? err.message : String(err)));
  }
}
function goInput(id, offset = 0) { const el = document.getElementById(id); const n = parseTs(el && el.value); if (n !== null) seek(Math.max(0, n + offset)); }
function fillCurrent(id, cb) { const el = document.getElementById(id); if (el) { el.value = fmt(vid.currentTime); if (cb) cb(); } }
function applySeg(i, key) { const el = document.getElementById('seg_' + key + '_' + i); const n = parseTs(el && el.value); if (n !== null) { STATE.segments[i][key] = n; renderTimeline(el); } }
function applyGoal(i, manual) { const el = document.getElementById('goal_' + i); const n = parseTs(el && el.value); if (n !== null) { const g = STATE.goals[i]; g.rawTime = n; if (manual) g.detectionMethod = 'manual-ui'; g.reviewed = false; renderEditorGoal(i); renderTimeline(el); } }
function renderEditorGoal(i) {
  const check = document.getElementById('check_' + i);
  check.setAttribute('aria-pressed', 'false');
  check.textContent = 'Mark reviewed';
  check.previousElementSibling.textContent = '▶ Goal ' + (i + 1) + ' · ' + fmt(STATE.goals[i].rawTime);
}
function pickGoalCandidate(i, t) {
  if (!STATE.goals[i]) return;
  const n = Number(t);
  if (!Number.isFinite(n)) return;
  STATE.goals[i].rawTime = n;
  STATE.goals[i].detectionMethod = 'audio-candidate';
  STATE.goals[i].reviewed = false;
  renderEditor();
  cuts.preview(i);
}
function addGoal() {
  const sec = Math.round(vid.currentTime || 0);
  const entry = { team: '', score: '', scorer: '', rawTime: sec, detectionMethod: 'manual-ui', manualLabel: true, reviewed: true };
  const idx = STATE.goals.findIndex((g) => Number(g.rawTime) > sec);
  if (idx === -1) STATE.goals.push(entry);
  else STATE.goals.splice(idx, 0, entry);
  renderEditor();
}
function removeGoal(i) { STATE.goals.splice(i, 1); renderEditor(); }
function applyChap(i) { const el = document.getElementById('chap_' + i); const n = parseTs(el && el.value); if (n !== null) { STATE.chapters[i].time = fmt(n); renderTimeline(); } }
function addPeriod() { const last = STATE.segments[STATE.segments.length - 1]; const s = last ? Math.min((vid.duration || 5000) - 60, last.end + 60) : 0; STATE.segments.push({ start: Math.round(s), end: Math.round(s + 1200) }); renderEditor(); }
function removePeriod(i) { if (STATE.segments.length > 1) { STATE.segments.splice(i, 1); renderEditor(); } }
function addChapter() {
  const sec = Math.round(vid.currentTime);
  const entry = { time: fmt(sec), label: 'Goal' };
  const idx = STATE.chapters.findIndex((c) => {
    const t = parseTs(c.time);
    return t !== null && t > sec;
  });
  if (idx === -1) STATE.chapters.push(entry);
  else STATE.chapters.splice(idx, 0, entry);
  renderEditor();
}

function showError(msg) {
  const errEl = document.getElementById('errBanner');
  if (!errEl) return;
  errEl.textContent = msg || '';
  errEl.style.display = msg ? 'block' : 'none';
}

function validateSegmentsClient(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return 'At least one period is required.';
  const dur = vid.duration || STATE.duration;
  const maxDur = Number.isFinite(Number(dur)) && Number(dur) > 0 ? Number(dur) + 1 : Infinity;
  const minSegLen = segments.length > 1 && Number(STATE.transitionSec) > 0 ? Number(STATE.transitionSec) : 0;
  for (let i = 0; i < segments.length; i++) {
    const s = Number(segments[i].start), e = Number(segments[i].end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) return 'Period ' + (i + 1) + ' has an invalid timestamp.';
    if (s < 0 || e > maxDur) return 'Period ' + (i + 1) + ' must be within video bounds (0 to ' + fmt(maxDur) + ').';
    if (e <= s) return 'Period ' + (i + 1) + ' end must be after its start.';
    if (minSegLen > 0 && e - s <= minSegLen) return 'Period ' + (i + 1) + ' must be longer than ' + minSegLen + 's transition.';
    if (i > 0 && s < Number(segments[i - 1].end)) return 'Period ' + (i + 1) + ' overlaps or is out of order with Period ' + i + '.';
  }
  return null;
}

function validateAndSyncInputs() {
  if (STATE.mode === 'process') {
    for (let i = 0; i < STATE.segments.length; i++) {
      const sEl = document.getElementById('seg_start_' + i);
      const eEl = document.getElementById('seg_end_' + i);
      const sVal = String(sEl ? sEl.value : '').trim();
      const eVal = String(eEl ? eEl.value : '').trim();
      const s = parseTs(sVal);
      const e = parseTs(eVal);
      if (s === null) return 'Period ' + (i + 1) + ' start has an invalid timestamp: "' + sVal + '".';
      if (e === null) return 'Period ' + (i + 1) + ' end has an invalid timestamp: "' + eVal + '".';
      if (sVal !== fmt(STATE.segments[i].start)) STATE.segments[i].start = s;
      if (eVal !== fmt(STATE.segments[i].end)) STATE.segments[i].end = e;
    }
    for (let i = 0; i < STATE.goals.length; i++) {
      const gEl = document.getElementById('goal_' + i);
      const gVal = String(gEl ? gEl.value : '').trim();
      const t = parseTs(gVal);
      if (t === null) return 'Goal ' + (i + 1) + ' has an invalid timestamp: "' + gVal + '".';
      if (gVal !== fmt(STATE.goals[i].rawTime)) STATE.goals[i].rawTime = t;
    }
    const segErr = validateSegmentsClient(STATE.segments);
    if (segErr) return segErr;
    let prevGoal = -Infinity;
    for (let i = 0; i < STATE.goals.length; i++) {
      const t = Number(STATE.goals[i].rawTime);
      const inSeg = STATE.segments.some((seg) => t >= Number(seg.start) && t <= Number(seg.end));
      if (!inSeg) return 'Goal ' + (i + 1) + ' (' + fmt(t) + ') is outside all period cuts.';
      if (t < prevGoal) return 'Goal ' + (i + 1) + ' (' + fmt(t) + ') must not be earlier than Goal ' + i + ' (' + fmt(prevGoal) + ').';
      prevGoal = t;
    }
    return null;
  }

  let prevSec = -1;
  for (let i = 0; i < STATE.chapters.length; i++) {
    const cEl = document.getElementById('chap_' + i);
    const rawVal = cEl ? cEl.value : STATE.chapters[i].time;
    const t = parseTs(rawVal);
    if (t === null) return 'Chapter ' + (i + 1) + ' has an invalid timestamp: "' + rawVal + '".';
    if (t < prevSec) {
      return 'Chapter ' + (i + 1) + ' (' + fmt(t) + ') must not be earlier than Chapter ' + i + ' (' + fmt(prevSec) + ').';
    }
    STATE.chapters[i].time = fmt(t);
    prevSec = t;
  }
  return null;
}

async function flushCuts() {
  if (!cuts || await cuts.flush()) return true;
  showError(document.getElementById('draftWarning').textContent || 'Could not save your changes.');
  return false;
}

async function submitAction(action) {
  showError('');
  if (action === 'cancel' && STATE.returnUrl) {
    if (!await flushCuts()) return;
    vid.pause();
    window.location.href = STATE.returnUrl;
    return;
  }
  const needsValidation = action === 'confirm' || action === 'manual_save' || action === 'manual_skip';
  if (needsValidation) {
    const err = validateAndSyncInputs();
    if (err) {
      showError(err);
      return;
    }
  }
  if (action === 'manual_save') {
    const urlEl = document.getElementById('ytManualUrl');
    const urlVal = String(urlEl ? urlEl.value : (STATE.manualYoutubeUrl || '')).trim();
    STATE.manualYoutubeUrl = urlVal;
    if (!urlVal) {
      showError('Paste the YouTube video URL (or click "Finish without URL").');
      return;
    }
  }
  vid.pause();
  if (!await flushCuts()) return;
  const payload = { action, ...STATE };
  const headers = { 'Content-Type': 'application/json' };
  headers[STATE.tokenHeader || 'X-Review-Token'] = STATE.token || '';
  let res;
  try {
    res = await fetch(STATE.postUrl || '/confirm', {
      method: 'POST', headers, body: JSON.stringify(payload),
    });
  } catch {
    showError('Studio could not be reached. Check the connection and try again.');
    return;
  }
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try { const parsed = JSON.parse(text); if (parsed && parsed.error) msg = parsed.error; } catch {}
    showError(msg || ('Server rejected confirmation (' + res.status + ').'));
    return;
  }
  if (STATE.returnUrl) {
    window.location.href = STATE.returnUrl;
    return;
  }
  const ov = document.getElementById('doneOverlay');
  document.getElementById('doneMsg').innerHTML = action === 'confirm'
    ? 'Confirmed — returning to terminal'
    : action === 'manual_save'
    ? 'Saved YouTube URL — returning to terminal'
    : action === 'manual_skip'
    ? 'Finished manual upload — returning to terminal'
    : 'Cancelled — returning to terminal';
  ov.style.display = 'grid';
}

renderCueBar();
renderEditor();
</script>
</body>
</html>`;
}

export async function openReviewUI(state) {
  const reviewToken = crypto.randomBytes(16).toString('hex');
  const htmlState = { ...state, token: reviewToken };

  return new Promise((resolve, reject) => {
    let listeningPort = 0;
    const server = http.createServer((req, res) => {
      const expectedHost = `127.0.0.1:${listeningPort}`;
      if (req.headers.host !== expectedHost) {
        res.writeHead(403);
        res.end('Forbidden host');
        return;
      }
      const reqUrl = new URL(req.url, `http://${expectedHost}`);
      if (req.method === 'GET' && reqUrl.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildReviewHtml(htmlState));
        return;
      }
      if (req.method === 'GET' && reqUrl.pathname === '/video') {
        streamVideoWithRanges(req, res, state.videoPath);
        return;
      }
      if (req.method === 'POST' && reqUrl.pathname === '/confirm') {
        const expectedOrigin = `http://${expectedHost}`;
        if (req.headers.origin && req.headers.origin !== expectedOrigin) {
          res.writeHead(403);
          res.end('Forbidden origin');
          return;
        }
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        if (!ct.startsWith('application/json')) {
          res.writeHead(415);
          res.end('Content-Type must be application/json');
          return;
        }
        if (req.headers['x-review-token'] !== reviewToken) {
          res.writeHead(403);
          res.end('Invalid review token');
          return;
        }

        const chunks = [];
        let bodyBytes = 0;
        let aborted = false;
        req.on('data', (chunk) => {
          if (aborted) return;
          bodyBytes += chunk.length;
          if (bodyBytes > MAX_CONFIRM_BODY_BYTES) {
            aborted = true;
            res.writeHead(413);
            res.end('Request body too large');
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', () => {
          if (aborted) return;
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
            if (parsed.action === 'confirm' && state.mode === 'process') {
              const segErr = validateProcessSegments(parsed.segments, state.duration, state.transitionSec) ||
                validateProcessGoals(parsed.goals, parsed.segments);
              if (segErr) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end(segErr);
                return;
              }
            }
            if (state.mode === 'upload' && ['confirm', 'manual_save', 'manual_skip'].includes(parsed.action)) {
              const chapErr = validateUploadChapters(parsed.chapters);
              if (chapErr) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end(chapErr);
                return;
              }
              if (parsed.action === 'manual_save') {
                const videoId = extractYoutubeVideoId(parsed.manualYoutubeUrl);
                if (!videoId) {
                  res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                  res.end('Enter a valid YouTube video URL (e.g. https://youtu.be/... or https://www.youtube.com/watch?v=...) or 11-character video ID.');
                  return;
                }
                parsed.manualYoutubeId = videoId;
                parsed.manualYoutubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            server.close(() => resolve(parsed));
          } catch (err) {
            res.writeHead(400);
            res.end(err.message);
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    listenForBrowser(server).then(port => {
      listeningPort = port;
      server.on('error', reject);
      const url = `http://127.0.0.1:${listeningPort}/`;
      console.log(`\nOpened review UI in browser: ${url}`);
      console.log('Waiting for confirmation in browser (or press Ctrl+C to cancel)...');
      openBrowser(url);
    }).catch(reject);
  });
}
