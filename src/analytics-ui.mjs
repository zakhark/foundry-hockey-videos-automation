import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { openBrowser } from './review-ui.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export function inferShotZone(loc) {
  const x = Number(loc?.x);
  const y = Number(loc?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 'unknown';
  if (x < 25) return 'neutral-zone';
  if (x > 89.5) return 'behind-net';
  if (Math.hypot(89 - x, y) <= 7.5) return 'crease';
  if (x >= 80 && Math.abs(y) > 7.5) return y < 0 ? 'left-goal-line' : 'right-goal-line';
  if (x >= 72 && Math.abs(y) <= 13) return 'low-slot';
  if (x >= 54 && Math.abs(y) <= 13) return 'high-slot';
  if (x >= 54) return y < 0 ? 'left-circle' : 'right-circle';
  if (Math.abs(y) <= 12) return 'center-point';
  return y < 0 ? 'left-point' : 'right-point';
}

export function computeShotMetrics(shotLoc, shotType) {
  const x = Number(shotLoc?.x);
  const y = Number(shotLoc?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { distanceFt: null, angleDeg: null, xG: null };
  }
  const dx = 89 - x;
  const dy = y;
  const distanceFt = Number(Math.hypot(dx, dy).toFixed(1));
  const angleDeg = Number(((Math.atan2(Math.abs(dy), Math.max(0.5, dx)) * 180) / Math.PI).toFixed(1));
  let xg = 1 / (1 + Math.exp(0.11 * distanceFt + 0.025 * angleDeg - 0.6));
  const t = String(shotType || '').toLowerCase();
  if (t === 'empty-net') xg = 0.98;
  else if (t === 'rebound' || t === 'breakaway') xg *= 1.4;
  else if (t === 'tip-in' || t === 'wraparound') xg *= 1.2;
  else if (t === 'slap') xg *= 0.9;
  xg = Number(Math.max(0.01, Math.min(0.99, xg)).toFixed(3));
  return { distanceFt, angleDeg, xG: xg };
}

export function solveHomography(srcPts, dstPts) {
  if (!Array.isArray(srcPts) || !Array.isArray(dstPts) || srcPts.length !== 4 || dstPts.length !== 4) return null;
  const M = [];
  for (let i = 0; i < 4; i++) {
    const sx = Number(srcPts[i]?.x), sy = Number(srcPts[i]?.y);
    const dx = Number(dstPts[i]?.x), dy = Number(dstPts[i]?.y);
    if (![sx, sy, dx, dy].every(Number.isFinite)) return null;
    M.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy, dx]);
    M.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy, dy]);
  }
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) { maxVal = v; pivotRow = r; }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col]; M[col] = M[pivotRow]; M[pivotRow] = tmp;
    }
    const piv = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= piv;
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col];
      if (f === 0) continue;
      for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
    }
  }
  const h = new Array(9);
  h[8] = 1;
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) sum -= M[i][j] * h[j];
    if (!Number.isFinite(sum)) return null;
    h[i] = sum;
  }
  return h;
}

export function applyHomography(H, pt) {
  if (!Array.isArray(H) || H.length !== 9 || !pt) return null;
  const x = Number(pt.x), y = Number(pt.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = H[6] * x + H[7] * y + H[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) return null;
  const ox = (H[0] * x + H[1] * y + H[2]) / w;
  const oy = (H[3] * x + H[4] * y + H[5]) / w;
  if (!Number.isFinite(ox) || !Number.isFinite(oy)) return null;
  return { x: ox, y: oy };
}

function sanitizeUiError(text) {
  return String(text || '').replace(/([?&]key=)[^&\s"']+/gi, '$1***');
}

function streamVideoWithRanges(req, res, videoPath) {
  let stat;
  try {
    stat = fs.statSync(videoPath);
  } catch {
    res.writeHead(404);
    res.end('Video not found');
    return;
  }

  const total = stat.size;
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, {
      'Content-Length': total,
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
    });
    const stream = fs.createReadStream(videoPath);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  const match = range.match(/bytes=(\d+)-(\d*)/);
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
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': 'video/mp4',
  });
  const stream = fs.createReadStream(videoPath, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function readJsonRequest(req, res, expectedHost, uiToken) {
  return new Promise((resolve) => {
    const expectedOrigin = `http://${expectedHost}`;
    if (req.headers.origin && req.headers.origin !== expectedOrigin) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"error":"Forbidden origin"}');
      resolve(null);
      return;
    }
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.startsWith('application/json')) {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      res.end('{"error":"Content-Type must be application/json"}');
      resolve(null);
      return;
    }
    if (req.headers['x-analytics-token'] !== uiToken) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"error":"Invalid analytics UI token"}');
      resolve(null);
      return;
    }

    const chunks = [];
    let bodyBytes = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      bodyBytes += chunk.length;
      if (bodyBytes > MAX_BODY_BYTES) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end('{"error":"Request body too large"}');
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(parsed);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Invalid JSON: ${err.message}` }));
        resolve(null);
      }
    });
  });
}

function buildValidatorHtml(state) {
  const safeJson = JSON.stringify(state).replace(/</g, '\\u003c');
  const clientSharedHelpers = [inferShotZone, computeShotMetrics, solveHomography, applyHomography]
    .map((fn) => fn.toString().replace(/^export\s+/, ''))
    .join('\n');
  const escAttrHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const basePath = String(state.basePath || '').replace(/\/+$/, '');
  const arrowLeftSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>';
  const backHtml = state.returnUrl
    ? `<div style="margin-bottom:8px;"><a class="btn sm" href="${escAttrHtml(state.returnUrl)}">${arrowLeftSvg}<span>Back to Studio</span></a></div>`
    : '';
  const closeBtnHtml = state.returnUrl ? '' : '<button type="button" class="warn" id="btnClose">Close server</button>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Hockey Goal Validator — ${String(state.game?.teams || state.game?.id || 'Game').replace(/</g, '&lt;')}</title>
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
    --accent-solid: #2563eb;
    --accent-soft: rgba(96, 165, 250, 0.12);
    --accent-border: rgba(96, 165, 250, 0.32);
    --accent-btn-text: #ffffff;

    --primary-bg: #ededed;
    --primary-hover: #ffffff;
    --primary-text: #141415;

    --home: #2563eb;
    --away: #ea580c;
    --green: #4cc38a;
    --amber: #e5a93c;
    --red: #e5484d;

    --marked-bg: rgba(229, 169, 60, 0.14);
    --marked-text: #e5a93c;
    --done-bg: rgba(76, 195, 138, 0.14);
    --done-text: #4cc38a;
    --locked-bg: rgba(96, 165, 250, 0.14);
    --locked-text: #60a5fa;
    --ok-bg: rgba(76, 195, 138, 0.12);
    --ok-border: #4cc38a;
    --ok-text: #4cc38a;
    --err-bg: rgba(229, 72, 77, 0.12);
    --err-border: #e5484d;
    --err-text: #e5484d;
    --playhead: #ededed;
    --rink-border: rgba(237, 237, 237, 0.22);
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
    --accent-solid: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.08);
    --accent-border: rgba(37, 99, 235, 0.28);
    --accent-btn-text: #ffffff;

    --primary-bg: #171717;
    --primary-hover: #2e2e30;
    --primary-text: #ffffff;

    --home: #2563eb;
    --away: #ea580c;
    --green: #16a34a;
    --amber: #b45309;
    --red: #dc2626;

    --marked-bg: rgba(180, 83, 9, 0.10);
    --marked-text: #b45309;
    --done-bg: rgba(22, 163, 74, 0.10);
    --done-text: #16a34a;
    --locked-bg: rgba(37, 99, 235, 0.08);
    --locked-text: #1d4ed8;
    --ok-bg: rgba(22, 163, 74, 0.10);
    --ok-border: #16a34a;
    --ok-text: #16a34a;
    --err-bg: rgba(220, 38, 38, 0.10);
    --err-border: #dc2626;
    --err-text: #dc2626;
    --playhead: #171717;
    --rink-border: rgba(23, 23, 23, 0.16);
    --overlay-bg: rgba(250, 250, 250, 0.94);
  }

  * { box-sizing: border-box; }
  body { margin: 0; font-family: var(--font); font-size: 14px; font-weight: 400; line-height: 1.45; background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased; }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .wrap { max-width: 1720px; margin: 0 auto; padding: 16px 24px 40px; }
  h1 { margin: 0; font-size: 20px; font-weight: 500; line-height: 1.25; }
  .sub { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; color: var(--muted); }
  .topbar { display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; align-items: center; margin-bottom: 16px; }
  .top-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .top-actions select, .top-actions input { width: auto; min-height: 32px; }
  .pill { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 8px; font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; font-weight: 400; background: var(--card); border: 1px solid var(--hairline); color: var(--muted); }

  .goal-strip { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .gpill { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--hairline); background: var(--card); color: var(--text-2); font-size: 12px; font-weight: 500; cursor: pointer; font-variant-numeric: tabular-nums; transition: background-color 150ms var(--ease), border-color 150ms var(--ease), color 150ms var(--ease); }
  .gpill:hover { background: var(--raised); color: var(--text); }
  .gpill.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent-border); background: var(--raised); color: var(--text); }
  .gdot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
  .gbadge { font-family: var(--mono); font-size: 11px; padding: 2px 6px; border-radius: 4px; background: var(--deep); border: 1px solid var(--hairline); color: var(--muted); }
  .gbadge.marked { background: var(--marked-bg); border-color: transparent; color: var(--marked-text); }
  .gbadge.done { background: var(--done-bg); border-color: transparent; color: var(--done-text); }
  .gbadge.locked { background: var(--locked-bg); border-color: transparent; color: var(--locked-text); }

  .grid { display: grid; grid-template-columns: 1.32fr 1fr; gap: 16px; align-items: start; }
  @media (max-width: 1100px) { .grid { grid-template-columns: 1fr; } }
  .card { background: var(--card); border: 1px solid var(--hairline); border-radius: 12px; padding: 16px; box-shadow: var(--card-shadow); }
  .vid-stage { position: relative; width: 100%; background: #000; border-radius: 8px; overflow: hidden; border: 1px solid var(--hairline); }
  .vid-stage video { width: 100%; display: block; aspect-ratio: 16 / 9; background: #000; }
  .vid-stage svg { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 2; cursor: pointer; }
  .vid-stage svg.crosshair { cursor: crosshair; }
  .scrub-wrap { position: relative; height: 24px; background: var(--deep); border: 1px solid var(--hairline); border-radius: 6px; margin-top: 8px; cursor: pointer; overflow: hidden; }
  .scrub-fill { position: absolute; top: 0; bottom: 0; left: 0; background: var(--accent-soft); pointer-events: none; }
  .scrub-mark { position: absolute; top: 2px; bottom: 2px; width: 3px; margin-left: -1.5px; pointer-events: none; border-radius: 2px; }
  .scrub-playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--playhead); pointer-events: none; }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
  .time-readout { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 14px; font-weight: 500; color: var(--accent); margin-right: auto; }

  button, a.btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    height: 32px; padding: 0 12px; border-radius: 8px;
    background: var(--raised); color: var(--text); border: 1px solid var(--hairline-strong); box-shadow: var(--btn-inset);
    font-family: var(--font); font-size: 12px; font-weight: 500; cursor: pointer; text-decoration: none;
    transition: color 150ms var(--ease), background-color 150ms var(--ease), border-color 150ms var(--ease), transform 150ms var(--ease);
  }
  button:hover:not(:disabled), a.btn:hover { background: var(--raised-hover); }
  button:active:not(:disabled), a.btn:active { transform: scale(0.98); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--primary-bg); border-color: transparent; color: var(--primary-text); box-shadow: none; }
  button.primary:hover:not(:disabled) { background: var(--primary-hover); }
  button.ai-btn { background: var(--accent-soft); border-color: var(--accent-border); color: var(--accent); box-shadow: none; }
  button.ai-btn:hover:not(:disabled) { border-color: var(--accent); }
  button.warn { background: transparent; border-color: var(--hairline-strong); color: var(--amber); box-shadow: none; }
  button.warn:hover:not(:disabled) { background: var(--marked-bg); border-color: var(--amber); }

  .btn-seg { display: inline-flex; border: 1px solid var(--hairline-strong); border-radius: 8px; overflow: hidden; background: var(--deep); }
  .btn-seg button { border: none; border-radius: 0; background: transparent; color: var(--muted); padding: 0 12px; box-shadow: none; height: 32px; }
  .btn-seg button:hover { background: var(--raised); color: var(--text); }
  .btn-seg button.active { background: var(--accent-solid); color: var(--accent-btn-text); }

  .rink-wrap { position: relative; width: 100%; background: #f8fafc; border-radius: 12px; border: 1px solid var(--rink-border); overflow: hidden; margin-top: 8px; }
  .rink-wrap svg { display: block; width: 100%; height: auto; touch-action: none; cursor: crosshair; }
  .metrics-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-top: 8px; padding: 8px 12px; background: var(--deep); border: 1px solid var(--hairline); border-radius: 8px; font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; color: var(--text-2); }
  .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; }
  .field label { display: block; font-size: 12px; font-weight: 500; color: var(--text-2); margin-bottom: 4px; }
  .field.full { grid-column: 1 / -1; }
  select, input, textarea { width: 100%; min-height: 32px; background: var(--deep); color: var(--text); border: 1px solid var(--hairline-strong); border-radius: 8px; padding: 4px 8px; font-size: 12px; font-family: var(--font); }
  textarea { resize: vertical; min-height: 56px; padding: 8px; }
  label.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-2); cursor: pointer; }
  label.chk input { width: auto; min-height: 0; }
  .status-bar { margin-top: 12px; padding: 8px 12px; border-radius: 8px; font-size: 12px; background: var(--deep); border: 1px solid var(--hairline); border-left: 3px solid var(--muted); color: var(--text-2); min-height: 36px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .status-bar.ok { border-left-color: var(--ok-border); color: var(--text); background: var(--ok-bg); }
  .status-bar.err { border-left-color: var(--err-border); color: var(--err-text); background: var(--err-bg); }
  details { margin-top: 12px; font-size: 12px; color: var(--text-2); background: var(--deep); border: 1px solid var(--hairline); border-radius: 8px; padding: 8px 12px; }
  summary { cursor: pointer; font-weight: 500; color: var(--text); }
  .hint { font-size: 12px; color: var(--muted); margin-top: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  kbd { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 20px; padding: 0 4px; border-radius: 4px; background: var(--raised); border: 1px solid var(--hairline-strong); font-family: var(--mono); font-size: 11px; color: var(--text); }
  .done-overlay { position: fixed; inset: 0; background: var(--overlay-bg); display: none; place-items: center; font-size: 18px; z-index: 60; text-align: center; padding: 24px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div>
      ${backHtml}
      <h1 id="gameTitle">Goal validator &amp; review</h1>
      <div class="sub" id="gameSub"></div>
    </div>
    <div class="top-actions">
      <span class="pill" id="aiPill"></span>
      <select id="selAiModel" style="display:none" title="AI model"></select>
      <select id="selAiMode" style="display:none" title="Input mode"><option value="frames">frames</option><option value="video">video</option><option value="auto">auto</option></select>
      <select id="selAiReasoning" style="display:none" title="Reasoning effort"><option value="">Reasoning: default</option><option value="low">Reasoning: low</option><option value="medium">Reasoning: medium</option><option value="high">Reasoning: high</option></select>
      <span class="pill" id="progressPill"></span>
      <input id="txtGameNum" type="number" min="1" step="1" placeholder="Game #" title="Optional league game # override (leave blank to auto-lookup from games.json)" style="width:92px" />
      <select id="selSubmittedBy" title="Submitting team or League (for analytics-v1)"></select>
      <input id="txtYoutubeUrl" type="text" placeholder="YouTube URL or ID" style="width:200px" />
      <button type="button" class="ai-btn" id="btnAnalyzeAll">Analyze all remaining</button>
      <button type="button" id="btnSaveAnn">Save annotations</button>
      <button type="button" id="btnExportV1" title="Export &amp; download compact analytics-v1 JSON for website import">Export v1 JSON</button>
      <button type="button" class="primary" id="btnSaveReport">Save &amp; generate report</button>
      <button type="button" id="btnTheme" title="Switch Light / Dark theme"></button>
      ${closeBtnHtml}
    </div>
  </div>

  <div class="goal-strip" id="goalStrip"></div>

  <div class="grid">
    <div class="card">
      <div class="controls" style="margin-top:0; margin-bottom:8px;">
        <span style="font-size:13px; font-weight:500;" id="activeGoalHeader">Goal</span>
        <button type="button" id="btnJumpGoal" style="margin-left:auto">Jump to goal</button>
      </div>
      <div class="vid-stage" id="vidStage">
        <video id="vid" preload="metadata" src="${escAttrHtml(basePath + '/video')}"></video>
        <svg id="vidOverlay" viewBox="0 0 1000 562.5" preserveAspectRatio="none"></svg>
      </div>
      <div class="scrub-wrap" id="scrubWrap" title="Click or drag to scrub -12s..+8s clip window">
        <div class="scrub-fill" id="scrubFill"></div>
        <div class="scrub-mark" id="scrubPlan" style="background:var(--amber)" title="Detected whistle / plan timestamp"></div>
        <div class="scrub-mark" id="scrubShot" style="background:var(--red); display:none" title="Marked shot frame"></div>
        <div class="scrub-mark" id="scrubPass" style="background:var(--accent); display:none" title="Marked pass frame"></div>
        <div class="scrub-playhead" id="scrubHead"></div>
      </div>
      <div class="controls">
        <span class="time-readout" id="curTime">00:00.00</span>
        <button type="button" id="btnPlay">Play</button>
        <button type="button" onclick="stepVideo(-2)">-2s</button>
        <button type="button" onclick="stepVideo(-0.5)">-0.5s</button>
        <button type="button" onclick="stepVideo(-0.1)">-0.1s</button>
        <button type="button" onclick="stepVideo(-0.04)">-1f</button>
        <button type="button" onclick="stepVideo(0.04)">+1f</button>
        <button type="button" onclick="stepVideo(0.1)">+0.1s</button>
        <button type="button" onclick="stepVideo(0.5)">+0.5s</button>
        <button type="button" onclick="stepVideo(2)">+2s</button>
        <select id="speedSel" style="width:auto">
          <option value="0.25">0.25x</option>
          <option value="0.5">0.5x</option>
          <option value="1" selected>1x</option>
          <option value="1.5">1.5x</option>
          <option value="2">2x</option>
        </select>
        <label class="chk"><input type="checkbox" id="chkLoop" /> Loop (-8s..+3s)</label>
      </div>
      <div class="hint"><span><kbd>Space</kbd> or click video to play</span><span><kbd>,</kbd> <kbd>.</kbd> frame</span><span><kbd>&larr;</kbd> <kbd>&rarr;</kbd> 0.5s</span><span><kbd>V</kbd> verify</span><span><kbd>[</kbd> <kbd>]</kbd> goal</span></div>
      <details id="videoToolsDetails" style="margin-top:10px;">
        <summary id="videoToolsSummary">Optional: video click markers &amp; 4-pt ice calibration <span class="gbadge" id="calBadge" style="margin-left:8px">Uncalibrated</span></summary>
        <div class="controls" style="margin-top:10px;">
          <div class="btn-seg" id="clickModeToggle">
            <button type="button" class="active" data-cmode="view">Play / Pause</button>
            <button type="button" data-cmode="shooter">Mark shooter</button>
            <button type="button" data-cmode="passer">Mark passer</button>
          </div>
          <button type="button" id="btnMarkShot">Mark shot frame (M)</button>
          <button type="button" id="btnClearClicks">Clear clicks</button>
        </div>
        <div class="controls" style="margin-top:8px;">
          <button type="button" id="btnCalibrateNet">Calibrate net (4 pts)</button>
          <label class="chk"><input type="checkbox" id="chkAutoPin" /> Auto-pin from video click</label>
          <label class="chk"><input type="checkbox" id="chkIceGrid" /> Show ice grid</label>
        </div>
        <div id="calPanel" style="display:none; background:var(--card); border:1px solid var(--accent-border); border-radius:8px; padding:12px; margin-top:8px; font-size:12px;">
          <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between;">
            <span id="calStepLabel" style="color:var(--accent); font-weight:500">Calibrate</span>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button type="button" onclick="setCalLandmark(89,-3,'Left Goal Post (89,-3)')">L Post</button>
              <button type="button" onclick="setCalLandmark(89,3,'Right Goal Post (89,3)')">R Post</button>
              <button type="button" onclick="setCalLandmark(25,-22,'Blue-Line L Dot (25,-22)')">Blue L</button>
              <button type="button" onclick="setCalLandmark(25,22,'Blue-Line R Dot (25,22)')">Blue R</button>
              <button type="button" id="btnCalUndo">Undo pt</button>
              <button type="button" id="btnCalReset">Reset net</button>
              <button type="button" id="btnCalCancel">Cancel</button>
            </div>
          </div>
          <div class="hint" id="calHint">Click the matching ice spot on the video or drag the target landmark on the rink diagram</div>
        </div>
      </details>
    </div>

    <div class="card">
      <div class="controls" style="margin-top:0;">
        <div class="btn-seg" id="rinkViewToggle">
          <button type="button" class="active" data-rview="team">Full rink</button>
          <button type="button" data-rview="zoom">Attacked net</button>
        </div>
        <div class="btn-seg" id="pinModeToggle">
          <button type="button" class="active" data-pmode="shot">Pin: Shot</button>
          <button type="button" data-pmode="pass">Pin: Pass</button>
        </div>
        <div class="btn-seg" id="netToggle">
          <button type="button" data-end="left">Left net</button>
          <button type="button" data-end="right">Right net</button>
        </div>
      </div>
      <div class="controls" style="margin-top:8px;">
        <label class="chk" id="lockPinLabel"><input type="checkbox" id="chkLockPin" /> Lock pin</label>
        <label class="chk"><input type="checkbox" id="chkVerified" /> Verified (V)</label>
        <button type="button" id="btnVerifyAll">Verify all</button>
        <button type="button" id="btnClearPass" style="margin-left:auto">Clear pass origin</button>
      </div>
      <div class="rink-wrap">
        <svg id="rinkSvg"></svg>
      </div>
      <div class="hint" id="boardHint" style="margin-top:6px;">Click rink to place shot &middot; <kbd>Shift</kbd>+Click (or right-click) to place pass origin &middot; Drag to fine-tune</div>
      <div class="metrics-bar" id="metricsBar"></div>

      <div class="form-grid">
        <div class="field full">
          <label for="selScoringTeam">Scoring team</label>
          <select id="selScoringTeam"></select>
        </div>
        <div class="field">
          <label for="selScorer">Scorer</label>
          <select id="selScorer"></select>
        </div>
        <div class="field">
          <label for="selShotType">Shot type</label>
          <select id="selShotType"></select>
        </div>
        <div class="field">
          <label for="selA1">Primary assist (A1)</label>
          <select id="selA1"></select>
        </div>
        <div class="field">
          <label for="selShotZone">Shot zone</label>
          <select id="selShotZone"></select>
        </div>
        <div class="field">
          <label for="selA2">Secondary assist (A2)</label>
          <select id="selA2"></select>
        </div>
        <div class="field" style="display:flex; align-items:flex-end; gap:8px;">
          <button type="button" class="ai-btn" id="btnAnalyzeOne" style="flex:1">Analyze goal with AI</button>
          <button type="button" id="btnNextGoal" style="flex:1">Next goal &rarr;</button>
        </div>
        <div class="field full">
          <label for="txtDesc">Play description</label>
          <textarea id="txtDesc" placeholder="Play-by-play breakdown"></textarea>
        </div>
      </div>

      <details id="aiDetails">
        <summary>AI landmark reasoning &amp; metadata</summary>
        <div id="aiReasonText" style="margin-top:8px; white-space:pre-wrap;"></div>
      </details>

      <div class="status-bar" id="statusBar"><span id="statusMsg">Ready</span><span id="reportLinkWrap"></span></div>
    </div>
  </div>
</div>
<div class="done-overlay" id="doneOverlay"><div><h2>Analytics UI closed</h2><p class="sub" style="margin-top:8px">Files are saved on disk — you can close this tab</p></div></div>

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
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
${clientSharedHelpers}

const SHOT_TYPES = ['wrist', 'snap', 'slap', 'backhand', 'tip-in', 'rebound', 'wraparound', 'breakaway', 'empty-net', 'unknown'];
const SHOT_ZONES = ['crease', 'low-slot', 'high-slot', 'left-circle', 'right-circle', 'left-goal-line', 'right-goal-line', 'left-point', 'right-point', 'center-point', 'behind-net', 'neutral-zone', 'unknown'];

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const whole = Math.floor(s);
  const cs = Math.floor((s - whole) * 100);
  const m = Math.floor(whole / 60), r = whole % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

const annotations = Object.assign({}, STATE.annotations || {});
const calibrations = Object.assign({}, STATE.calibrations || {});
const homeName = STATE.boxscore?.home?.teamName || STATE.canonicalHome || 'Home';
const awayName = STATE.boxscore?.away?.teamName || STATE.canonicalAway || 'Away';
const savedReportSideByNum = {};
const savedPlayersByGoalSide = {};
function isPlayerOnRoster(p, side) {
  if (!p || !p.name) return false;
  const roster = (side === 'left' ? STATE.boxscore?.home?.skaters : STATE.boxscore?.away?.skaters) || [];
  const pKey = (p.jersey || '') + '|' + p.name;
  const pNorm = p.name.trim().toLowerCase();
  return roster.some((r) => ((r.jersey || '') + '|' + (r.name || '')) === pKey || String(r.name || '').trim().toLowerCase() === pNorm);
}
const goalsByNum = {};
for (const gm of (STATE.goalsMeta || [])) {
  const existing = (STATE.initialGoals || []).find((g) => Number(g.goalNum) === Number(gm.goalNum));
  const ann = annotations[String(gm.goalNum)] || {};
  const annSide = ann.scoringSide === 'left' || ann.scoringSide === 'right' ? ann.scoringSide : null;
  if (existing) {
    savedReportSideByNum[gm.goalNum] = existing.scoringSide || gm.scoringSide;
    const resolvedSide = annSide || existing.scoringSide || gm.scoringSide;
    const resolvedTeam =
      (annSide ? (ann.team || (annSide === 'left' ? homeName : awayName)) : existing.team) ||
      (resolvedSide === 'left' ? homeName : awayName) ||
      gm.team;
    const annOverridesExisting = Boolean(annSide && existing.scoringSide && annSide !== existing.scoringSide);
    if (annOverridesExisting) {
      const nextScorer = isPlayerOnRoster(existing.scorer, resolvedSide)
        ? existing.scorer
        : (resolvedSide === gm.scoringSide && gm.officialScorer
            ? { name: gm.officialScorer, jersey: gm.officialJersey || null, confidence: 'high', notes: 'From official summary', rosterMatched: true }
            : null);
      const nextA1 = isPlayerOnRoster(existing.primaryAssist, resolvedSide) ? existing.primaryAssist : null;
      const nextA2 = isPlayerOnRoster(existing.secondaryAssist, resolvedSide) ? existing.secondaryAssist : null;
      goalsByNum[gm.goalNum] = Object.assign({}, existing, {
        scoringSide: resolvedSide,
        team: resolvedTeam,
        scorer: nextScorer,
        primaryAssist: nextA1,
        secondaryAssist: nextA2,
        isUnassisted: !nextA1 && !nextA2,
        verified: false,
      });
    } else {
      goalsByNum[gm.goalNum] = Object.assign({}, existing, {
        scoringSide: resolvedSide,
        team: resolvedTeam,
        verified: Boolean(existing.verified),
      });
    }
  } else {
    const initSide = annSide || gm.scoringSide;
    const initTeam = (annSide ? (ann.team || (annSide === 'left' ? homeName : awayName)) : gm.team) || (initSide === 'left' ? homeName : awayName);
    const fallbackEnd = ann.attackingEnd || (initSide === 'left' ? 'right' : 'left');
    const useOfficial = initSide === gm.scoringSide && gm.officialScorer;
    goalsByNum[gm.goalNum] = {
      goalNum: gm.goalNum,
      period: gm.period,
      score: gm.score,
      scoringSide: initSide,
      team: initTeam,
      rawTime: gm.rawTime,
      rawTimestamp: gm.rawTimestamp,
      editedTime: gm.editedTime ?? null,
      editedTimestamp: gm.editedTimestamp || gm.rawTimestamp,
      attackingEnd: fallbackEnd,
      jerseyColor: '',
      scorer: useOfficial ? { name: gm.officialScorer, jersey: gm.officialJersey || null, confidence: 'high', notes: 'From official summary', rosterMatched: true } : null,
      primaryAssist: null,
      secondaryAssist: null,
      isUnassisted: true,
      shotType: 'unknown',
      shotZone: 'unknown',
      landmarkReasoning: '',
      shotLocation: ann.lockedShotLocation ? Object.assign({}, ann.lockedShotLocation) : null,
      passOrigin: ann.lockedPassOrigin ? Object.assign({}, ann.lockedPassOrigin) : null,
      shotDistanceFt: null,
      shotAngleDeg: null,
      xG: null,
      playDescription: '',
      aiMeta: null,
      thumbnailDataUrl: '',
      verified: false,
    };
  }
}

let activeIdx = 0;
let clickMode = 'view';
let rinkView = 'team';
let pinMode = 'shot';
let isAnalyzing = false;
let draggingPin = false;
let activeDragMode = null;

const DEFAULT_CAL_TARGETS = [
  { x: 89, y: -36.7, label: 'Goal-Line Left Boards (89, -36.7)' },
  { x: 89, y: 36.7, label: 'Goal-Line Right Boards (89, 36.7)' },
  { x: 69, y: -22, label: 'Left Faceoff Dot (69, -22)' },
  { x: 69, y: 22, label: 'Right Faceoff Dot (69, 22)' },
];
let calState = { active: false, end: 'right', step: 0, targets: [], pairs: [] };

const vid = document.getElementById('vid');
const vidOverlay = document.getElementById('vidOverlay');
const rinkSvg = document.getElementById('rinkSvg');
const txtYoutubeUrl = document.getElementById('txtYoutubeUrl');
const selAiModel = document.getElementById('selAiModel');
const selAiMode = document.getElementById('selAiMode');
const selAiReasoning = document.getElementById('selAiReasoning');
const txtGameNum = document.getElementById('txtGameNum');
const selSubmittedBy = document.getElementById('selSubmittedBy');
const selScoringTeam = document.getElementById('selScoringTeam');
const chkAutoPin = document.getElementById('chkAutoPin');
const chkIceGrid = document.getElementById('chkIceGrid');

txtYoutubeUrl.value = STATE.youtubeUrl || '';
txtGameNum.value = STATE.gameNumOverride ? String(STATE.gameNumOverride) : '';
txtGameNum.placeholder = STATE.resolvedGameNum ? ('Auto #' + STATE.resolvedGameNum) : 'Game #';
[
  { v: 'right', t: 'Away — ' + awayName },
  { v: 'left', t: 'Home — ' + homeName },
].forEach((opt) => {
  const o = document.createElement('option');
  o.value = opt.v;
  o.textContent = opt.t;
  selScoringTeam.appendChild(o);
});
const awayTeamOpt = STATE.canonicalAway || awayName;
const homeTeamOpt = STATE.canonicalHome || homeName;
[
  { v: '', t: 'Submitter: (pick team)' },
  { v: awayTeamOpt, t: 'Team: ' + awayTeamOpt },
  { v: homeTeamOpt, t: 'Team: ' + homeTeamOpt },
  { v: 'league', t: 'League (official)' },
].forEach((opt) => {
  const o = document.createElement('option');
  o.value = opt.v;
  o.textContent = opt.t;
  selSubmittedBy.appendChild(o);
});
if (STATE.submittedByTeam) {
  const wanted = String(STATE.submittedByTeam).toLowerCase() === 'league' ? 'league' : STATE.submittedByTeam;
  if (![...selSubmittedBy.options].some((o) => o.value === wanted)) {
    const o = document.createElement('option');
    o.value = wanted;
    o.textContent = 'Team: ' + wanted;
    selSubmittedBy.appendChild(o);
  }
  selSubmittedBy.value = wanted;
}
document.getElementById('btnExportV1').disabled = !STATE.canExportV1;
document.getElementById('gameTitle').textContent = awayName + ' vs ' + homeName + ' — Validator & Review';
document.getElementById('gameSub').textContent = [
  STATE.resolvedGameNum ? ('League #' + STATE.resolvedGameNum + (STATE.resolvedSeason ? ' (S' + STATE.resolvedSeason + ')' : '')) : '',
  STATE.game?.date,
  STATE.game?.location,
  STATE.game?.id ? 'Video #' + STATE.game.id : '',
].filter(Boolean).join(' · ');
document.getElementById('aiPill').textContent = STATE.aiConfig?.enabled
  ? 'AI: ' + STATE.aiConfig.provider + ':' + STATE.aiConfig.model + ' (' + STATE.aiConfig.mode + ')'
  : 'Review Only (no AI configured)';

const availModels = Array.isArray(STATE.aiConfig?.availableModels) ? STATE.aiConfig.availableModels : [];
if (STATE.aiConfig?.enabled && availModels.length > 0) {
  document.getElementById('aiPill').style.display = 'none';
  selAiModel.style.display = 'inline-block';
  selAiMode.style.display = 'inline-block';
  selAiReasoning.style.display = 'inline-block';
  for (const m of availModels) {
    const o = document.createElement('option');
    o.value = m.provider + '::' + m.model;
    o.textContent = m.label || (m.provider + ':' + m.model);
    selAiModel.appendChild(o);
  }
  const defKey = (STATE.aiConfig.provider || '') + '::' + (STATE.aiConfig.model || '');
  if ([...selAiModel.options].some((o) => o.value === defKey)) selAiModel.value = defKey;
  if (STATE.aiConfig.mode) selAiMode.value = STATE.aiConfig.mode;
  if (STATE.aiConfig.reasoning) selAiReasoning.value = STATE.aiConfig.reasoning;
}

function getAiOverride() {
  if (!STATE.aiConfig?.enabled || selAiModel.style.display === 'none') return null;
  const val = selAiModel.value || '';
  const sep = val.indexOf('::');
  return {
    provider: sep >= 0 ? val.slice(0, sep) : STATE.aiConfig.provider,
    model: sep >= 0 ? val.slice(sep + 2) : STATE.aiConfig.model,
    mode: selAiMode.value || 'frames',
    reasoning: selAiReasoning.value || null,
  };
}

document.getElementById('btnAnalyzeAll').disabled = !STATE.aiConfig?.enabled;
document.getElementById('btnAnalyzeOne').disabled = !STATE.aiConfig?.enabled;
if (!STATE.aiConfig?.enabled) {
  document.getElementById('aiPill').style.display = 'none';
  document.getElementById('btnAnalyzeAll').style.display = 'none';
  document.getElementById('btnAnalyzeOne').style.display = 'none';
  document.getElementById('aiDetails').style.display = 'none';
  document.getElementById('lockPinLabel').style.display = 'none';
}

const selShotType = document.getElementById('selShotType');
SHOT_TYPES.forEach((t) => { const o = document.createElement('option'); o.value = t; o.textContent = t; selShotType.appendChild(o); });
const selShotZone = document.getElementById('selShotZone');
SHOT_ZONES.forEach((z) => { const o = document.createElement('option'); o.value = z; o.textContent = z; selShotZone.appendChild(o); });

function activeMeta() { return STATE.goalsMeta[activeIdx]; }
function activeGoal() { return goalsByNum[activeMeta().goalNum]; }
function activeAnn() {
  const key = String(activeMeta().goalNum);
  if (!annotations[key]) annotations[key] = {};
  return annotations[key];
}

function setStatus(msg, kind = '', reportLink = '') {
  const bar = document.getElementById('statusBar');
  bar.className = 'status-bar' + (kind ? ' ' + kind : '');
  document.getElementById('statusMsg').textContent = msg;
  const wrap = document.getElementById('reportLinkWrap');
  wrap.innerHTML = reportLink ? '<a href="' + esc(reportLink) + '" target="_blank" style="color:var(--accent);font-weight:500">Open HTML report</a>' : '';
}

function getTeamEnds() {
  const all = Object.values(goalsByNum);
  const p1Home = all.find((g) => g.scoringSide === 'left' && g.period === 1 && (g.attackingEnd === 'left' || g.attackingEnd === 'right'));
  const p1Away = all.find((g) => g.scoringSide === 'right' && g.period === 1 && (g.attackingEnd === 'left' || g.attackingEnd === 'right'));
  const homeNet = p1Home ? p1Home.attackingEnd : (p1Away ? (p1Away.attackingEnd === 'left' ? 'right' : 'left') : 'right');
  return { homeNet, awayNet: homeNet === 'right' ? 'left' : 'right' };
}

function getPlotEnd(g) {
  if (rinkView === 'zoom') return g.attackingEnd === 'left' ? 'left' : 'right';
  const ends = getTeamEnds();
  return g.scoringSide === 'left' ? ends.homeNet : ends.awayNet;
}

function toDisplay(pt, plotEnd) {
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
  return plotEnd === 'left' ? { x: -pt.x, y: -pt.y } : { x: pt.x, y: pt.y };
}

function fromDisplay(cx, cy, plotEnd) {
  const rx = plotEnd === 'left' ? -cx : cx;
  const ry = plotEnd === 'left' ? -cy : cy;
  return {
    x: Number(clamp(rx, -100, 100).toFixed(1)),
    y: Number(clamp(ry, -42.5, 42.5).toFixed(1)),
  };
}

function goalSeekTime(m) {
  return Number.isFinite(Number(m?.seekTime)) ? Number(m.seekTime) : Number(m?.rawTime || 0);
}

function clipWindow() {
  const m = activeMeta();
  const baseT = goalSeekTime(m);
  const s = Math.max(0, baseT - 12);
  const e = Math.min(Number(STATE.duration) || (baseT + 8), baseT + 8);
  return { s, e: Math.max(s + 1, e) };
}

function updateProgressPill() {
  const total = STATE.goalsMeta.length;
  let mapped = 0, verified = 0, analyzed = 0;
  for (const gm of STATE.goalsMeta) {
    if (goalsByNum[gm.goalNum]?.shotLocation) mapped++;
    if (goalsByNum[gm.goalNum]?.verified) verified++;
    if (goalsByNum[gm.goalNum]?.aiMeta?.model) analyzed++;
  }
  document.getElementById('progressPill').textContent = STATE.aiConfig?.enabled
    ? (mapped + '/' + total + ' mapped · ' + verified + '/' + total + ' verified · ' + analyzed + '/' + total + ' AI')
    : (mapped + '/' + total + ' mapped · ' + verified + '/' + total + ' verified');
}

function renderGoalStrip() {
  const strip = document.getElementById('goalStrip');
  strip.innerHTML = STATE.goalsMeta.map((gm, i) => {
    const g = goalsByNum[gm.goalNum];
    const ann = annotations[String(gm.goalNum)] || {};
    const dotColor = (g?.scoringSide || gm.scoringSide) === 'left' ? '#2563eb' : '#ea580c';
    const badges = [];
    if (g.shotLocation && !g.verified) badges.push('<span class="gbadge marked">Pin</span>');
    else if (Number.isFinite(ann.shotTime)) badges.push('<span class="gbadge marked">' + (ann.clickNorm ? 'Shot+XY' : 'Frame') + '</span>');
    if (g.aiMeta?.model) badges.push('<span class="gbadge done">AI</span>');
    if (STATE.aiConfig?.enabled && ann.pinLocked) badges.push('<span class="gbadge locked">Lock</span>');
    if (g.verified) badges.push('<span class="gbadge done">&#10003;</span>');
    return '<button type="button" class="gpill' + (i === activeIdx ? ' active' : '') + '" onclick="selectGoal(' + i + ')">' +
      '<span class="gdot" style="background:' + dotColor + '"></span>' +
      '<span>G' + gm.goalNum + ' (' + esc(gm.score) + ')</span>' + badges.join('') + '</button>';
  }).join('');
  updateProgressPill();
}

function getNetHomography(end) {
  const cal = calibrations[end];
  if (!cal || !Array.isArray(cal.pairs) || cal.pairs.length !== 4) return null;
  const vidPts = cal.pairs.map((p) => ({ x: p.u, y: p.v }));
  const rinkPts = cal.pairs.map((p) => ({ x: p.x, y: p.y }));
  const H_vidToRink = solveHomography(vidPts, rinkPts);
  const H_rinkToVid = solveHomography(rinkPts, vidPts);
  if (!H_vidToRink || !H_rinkToVid) return null;
  return { H_vidToRink, H_rinkToVid, pairs: cal.pairs };
}

function updateCalUiState(justCalibrated = false) {
  const end = activeGoal().attackingEnd || 'right';
  const h = getNetHomography(end);
  const badge = document.getElementById('calBadge');
  badge.textContent = h ? ('Calibrated (' + end + ')') : ('Uncalibrated (' + end + ')');
  badge.className = 'gbadge' + (h ? ' done' : '');
  chkAutoPin.disabled = !h;
  chkIceGrid.disabled = !h;
  if (!h) {
    chkAutoPin.checked = false;
    chkIceGrid.checked = false;
  } else if (justCalibrated || (!chkAutoPin.dataset.userToggled)) {
    chkAutoPin.checked = true;
    chkIceGrid.checked = true;
  }
  const panel = document.getElementById('calPanel');
  if (calState.active) {
    panel.style.display = 'block';
    const tgt = calState.targets[calState.step] || DEFAULT_CAL_TARGETS[0];
    document.getElementById('calStepLabel').textContent = 'Calibrating ' + calState.end.toUpperCase() + ' net — Pt ' + (calState.step + 1) + '/4: ' + tgt.label;
  } else {
    panel.style.display = 'none';
  }
  syncVideoCursor();
}

window.setCalLandmark = function(x, y, label) {
  if (!calState.active) return;
  calState.targets[calState.step] = { x, y, label };
  updateCalUiState(false);
  renderRink();
};

function projVidPoly(H_r2v, pts, dash) {
  const mapped = [];
  for (const pt of pts) {
    const p = applyHomography(H_r2v, pt);
    if (!p || p.x < -0.5 || p.x > 1.5 || p.y < -0.5 || p.y > 1.5) return '';
    mapped.push((p.x * 1000).toFixed(1) + ',' + (p.y * 562.5).toFixed(1));
  }
  if (mapped.length < 2) return '';
  return '<polyline points="' + mapped.join(' ') + '" fill="none" stroke="#22d3ee" stroke-width="1.8" opacity="0.72"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') + '/>';
}

function renderVideoOverlay() {
  const ann = activeAnn();
  const ag = activeGoal();
  const parts = [];
  const hom = getNetHomography(ag.attackingEnd || 'right');
  if (hom && chkIceGrid.checked) {
    const h = hom.H_rinkToVid;
    const goalLinePts = [];
    for (let y = -36; y <= 36; y += 6) goalLinePts.push({ x: 89, y });
    parts.push(projVidPoly(h, goalLinePts, ''));
    parts.push(projVidPoly(h, [{ x: 25, y: -42 }, { x: 25, y: 42 }], '8 6'));
    const creasePts = [];
    for (let i = -8; i <= 8; i++) {
      const a = (i * Math.PI) / 16;
      creasePts.push({ x: 89 - 6 * Math.cos(a), y: 6 * Math.sin(a) });
    }
    parts.push(projVidPoly(h, creasePts, ''));
    parts.push(projVidPoly(h, [{ x: 69, y: -12 }, { x: 89, y: -12 }, { x: 89, y: 12 }, { x: 69, y: 12 }, { x: 69, y: -12 }], '5 5'));
    for (const dot of [{ x: 69, y: -22 }, { x: 69, y: 22 }]) {
      const p = applyHomography(h, dot);
      if (p && p.x >= -0.2 && p.x <= 1.2 && p.y >= -0.2 && p.y <= 1.2) {
        parts.push('<circle cx="' + (p.x * 1000).toFixed(1) + '" cy="' + (p.y * 562.5).toFixed(1) + '" r="5" fill="#22d3ee" opacity="0.75"/>');
      }
    }
  }
  if (calState.active) {
    calState.pairs.forEach((cp, idx) => {
      const cx = cp.u * 1000, cy = cp.v * 562.5;
      parts.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="8" fill="#f59e0b" stroke="#0f172a" stroke-width="2"/>');
      parts.push('<text x="' + cx.toFixed(1) + '" y="' + (cy + 4).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="800" fill="#0f172a">' + (idx + 1) + '</text>');
    });
  }
  if (ann.clickNorm) {
    const ux = ann.clickNorm.u * 1000;
    const vy = ann.clickNorm.v * 562.5;
    const cw = 520, ch = 562.5 * 0.46;
    const x0 = clamp(ux - cw / 2, 0, 1000 - cw);
    const y0 = clamp(vy - ch / 2, 0, 562.5 - ch);
    parts.push('<rect x="' + x0.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + cw + '" height="' + ch.toFixed(1) + '" fill="none" stroke="#facc15" stroke-width="2.5" stroke-dasharray="10 6"/>');
    const cropLabel = (STATE.aiConfig?.enabled ? 'AI SHOOTER CROP PREVIEW' : 'SHOOTER MARKER') + ' (' + fmtTime(ann.shotTime ?? goalSeekTime(activeMeta())) + ')';
    parts.push('<text x="' + (x0 + 8).toFixed(1) + '" y="' + (y0 + 20).toFixed(1) + '" fill="#facc15" font-size="14" font-weight="700">' + cropLabel + '</text>');
    parts.push('<circle cx="' + ux.toFixed(1) + '" cy="' + vy.toFixed(1) + '" r="14" fill="none" stroke="#ef4444" stroke-width="3"/>');
    parts.push('<line x1="' + (ux - 22).toFixed(1) + '" y1="' + vy.toFixed(1) + '" x2="' + (ux + 22).toFixed(1) + '" y2="' + vy.toFixed(1) + '" stroke="#ef4444" stroke-width="2.5"/>');
    parts.push('<line x1="' + ux.toFixed(1) + '" y1="' + (vy - 22).toFixed(1) + '" x2="' + ux.toFixed(1) + '" y2="' + (vy + 22).toFixed(1) + '" stroke="#ef4444" stroke-width="2.5"/>');
  }
  if (ann.passClickNorm) {
    const px = ann.passClickNorm.u * 1000;
    const py = ann.passClickNorm.v * 562.5;
    parts.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="11" fill="none" stroke="#38bdf8" stroke-width="3"/>');
    parts.push('<line x1="' + (px - 16).toFixed(1) + '" y1="' + py.toFixed(1) + '" x2="' + (px + 16).toFixed(1) + '" y2="' + py.toFixed(1) + '" stroke="#38bdf8" stroke-width="2"/>');
    parts.push('<line x1="' + px.toFixed(1) + '" y1="' + (py - 16).toFixed(1) + '" x2="' + px.toFixed(1) + '" y2="' + (py + 16).toFixed(1) + '" stroke="#38bdf8" stroke-width="2"/>');
  }
  vidOverlay.innerHTML = parts.join('');
}

function updateScrubBar() {
  const { s, e } = clipWindow();
  const span = e - s;
  const pct = (t) => clamp(((t - s) / span) * 100, 0, 100).toFixed(2) + '%';
  const t = Number(vid.currentTime) || s;
  document.getElementById('scrubFill').style.width = pct(t);
  document.getElementById('scrubHead').style.left = pct(t);
  document.getElementById('scrubPlan').style.left = pct(goalSeekTime(activeMeta()));
  const ann = activeAnn();
  const sMark = document.getElementById('scrubShot');
  if (Number.isFinite(ann.shotTime)) { sMark.style.display = 'block'; sMark.style.left = pct(ann.shotTime); } else { sMark.style.display = 'none'; }
  const pMark = document.getElementById('scrubPass');
  if (Number.isFinite(ann.passTime)) { pMark.style.display = 'block'; pMark.style.left = pct(ann.passTime); } else { pMark.style.display = 'none'; }
}

function renderRink() {
  const ag = activeGoal();
  const ends = getTeamEnds();
  let vb = '-100 -42.5 200 85';
  if (rinkView === 'zoom') {
    vb = ag.attackingEnd === 'left' ? '-100 -42.5 105 85' : '-5 -42.5 105 85';
  }
  rinkSvg.setAttribute('viewBox', vb);
  const parts = [];
  parts.push('<defs><clipPath id="rClip"><rect x="-100" y="-42.5" width="200" height="85" rx="28" ry="28"/></clipPath>' +
    '<marker id="arrActive" markerWidth="4.5" markerHeight="4.5" refX="3.5" refY="2.25" orient="auto"><path d="M0,0 L4.5,2.25 L0,4.5 Z" fill="#0f172a"/></marker></defs>');
  parts.push('<g clip-path="url(#rClip)">');
  parts.push('<line x1="-89" y1="-42.5" x2="-89" y2="42.5" stroke="#dc2626" stroke-width="0.45" opacity="0.7"/>');
  parts.push('<line x1="89" y1="-42.5" x2="89" y2="42.5" stroke="#dc2626" stroke-width="0.45" opacity="0.7"/>');
  parts.push('<line x1="-25" y1="-42.5" x2="-25" y2="42.5" stroke="#2563eb" stroke-width="0.9" opacity="0.65"/>');
  parts.push('<line x1="25" y1="-42.5" x2="25" y2="42.5" stroke="#2563eb" stroke-width="0.9" opacity="0.65"/>');
  parts.push('<line x1="0" y1="-42.5" x2="0" y2="42.5" stroke="#dc2626" stroke-width="0.9" stroke-dasharray="1.6 1.2" opacity="0.7"/>');
  parts.push('<circle cx="0" cy="0" r="15" fill="none" stroke="#2563eb" stroke-width="0.4" opacity="0.6"/>');
  parts.push('<circle cx="0" cy="0" r="0.8" fill="#2563eb" opacity="0.7"/>');
  for (const fx of [-69, 69]) {
    for (const fy of [-22, 22]) {
      parts.push('<circle cx="' + fx + '" cy="' + fy + '" r="15" fill="none" stroke="#dc2626" stroke-width="0.4" opacity="0.55"/>');
      parts.push('<circle cx="' + fx + '" cy="' + fy + '" r="1" fill="#dc2626" opacity="0.75"/>');
    }
  }
  parts.push('<path d="M89,-4 A6,6 0 0,0 89,4 Z" fill="rgba(56,189,248,0.38)" stroke="#dc2626" stroke-width="0.45"/>');
  parts.push('<rect x="89" y="-3" width="3.4" height="6" fill="rgba(220,38,38,0.12)" stroke="#334155" stroke-width="0.5"/>');
  parts.push('<path d="M-89,-4 A6,6 0 0,1 -89,4 Z" fill="rgba(56,189,248,0.38)" stroke="#dc2626" stroke-width="0.45"/>');
  parts.push('<rect x="-92.4" y="-3" width="3.4" height="6" fill="rgba(220,38,38,0.12)" stroke="#334155" stroke-width="0.5"/>');
  parts.push('</g>');
  parts.push('<rect x="-100" y="-42.5" width="200" height="85" rx="28" ry="28" fill="none" stroke="#334155" stroke-width="0.9"/>');
  if (rinkView === 'team') {
    parts.push('<text x="-56" y="-36.5" text-anchor="middle" font-size="3" font-weight="700" fill="' + (ends.homeNet === 'left' ? '#2563eb' : '#ea580c') + '">&larr; ' + esc(ends.homeNet === 'left' ? homeName : awayName) + '</text>');
    parts.push('<text x="56" y="-36.5" text-anchor="middle" font-size="3" font-weight="700" fill="' + (ends.homeNet === 'right' ? '#2563eb' : '#ea580c') + '">' + esc(ends.homeNet === 'right' ? homeName : awayName) + ' &rarr;</text>');
  }

  STATE.goalsMeta.forEach((gm, idx) => {
    if (gm.goalNum === ag.goalNum) return;
    const og = goalsByNum[gm.goalNum];
    const dp = toDisplay(og?.shotLocation, getPlotEnd(og));
    if (!dp) return;
    const fill = og.scoringSide === 'left' ? '#2563eb' : '#ea580c';
    parts.push('<circle class="other-goal-pin" data-goal-idx="' + idx + '" cx="' + dp.x.toFixed(2) + '" cy="' + dp.y.toFixed(2) + '" r="2.2" fill="' + fill + '" opacity="0.32" stroke="#fff" stroke-width="0.4" style="cursor:pointer"/>');
  });

  const plotEnd = getPlotEnd(ag);
  const dp = toDisplay(ag.shotLocation, plotEnd);
  const pp = toDisplay(ag.passOrigin, plotEnd);
  const fill = ag.scoringSide === 'left' ? '#2563eb' : '#ea580c';
  if (pp && dp) {
    parts.push('<line x1="' + pp.x.toFixed(2) + '" y1="' + pp.y.toFixed(2) + '" x2="' + dp.x.toFixed(2) + '" y2="' + dp.y.toFixed(2) + '" stroke="#0f172a" stroke-width="0.7" stroke-dasharray="1.8 1" marker-end="url(#arrActive)"/>');
  }
  if (pp) {
    parts.push('<circle cx="' + pp.x.toFixed(2) + '" cy="' + pp.y.toFixed(2) + '" r="2.1" fill="#06b6d4" stroke="#0f172a" stroke-width="0.6"/>');
  }
  if (dp) {
    parts.push('<circle cx="' + dp.x.toFixed(2) + '" cy="' + dp.y.toFixed(2) + '" r="3.4" fill="' + fill + '" stroke="#0f172a" stroke-width="0.8"/>');
    parts.push('<text x="' + dp.x.toFixed(2) + '" y="' + (dp.y + 1.05).toFixed(2) + '" text-anchor="middle" font-size="2.9" font-weight="800" fill="#fff">' + esc(ag.scorer?.jersey || ('G' + ag.goalNum)) + '</text>');
  }
  if (calState.active) {
    const calPlotEnd = rinkView === 'zoom' ? calState.end : getPlotEnd(ag);
    calState.targets.forEach((t, i) => {
      const cp = toDisplay(t, calPlotEnd);
      if (!cp) return;
      const done = i < calState.pairs.length;
      const cur = i === calState.step;
      const col = cur ? '#f59e0b' : done ? '#22c55e' : '#64748b';
      parts.push('<circle cx="' + cp.x.toFixed(2) + '" cy="' + cp.y.toFixed(2) + '" r="' + (cur ? '3.1' : '2.3') + '" fill="' + col + '" stroke="#0f172a" stroke-width="0.6"/>');
      parts.push('<text x="' + cp.x.toFixed(2) + '" y="' + (cp.y + 0.9).toFixed(2) + '" text-anchor="middle" font-size="2.5" font-weight="800" fill="#0f172a">' + (i + 1) + '</text>');
    });
  }
  rinkSvg.innerHTML = parts.join('');
}

function populateRosterSelects() {
  const ag = activeGoal();
  const roster = (ag.scoringSide === 'left' ? STATE.boxscore?.home?.skaters : STATE.boxscore?.away?.skaters) || [];
  const fillSel = (sel, emptyLabel, current) => {
    sel.innerHTML = '';
    if (emptyLabel) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = emptyLabel;
      sel.appendChild(o);
    }
    const keyOf = (p) => (p.jersey || '') + '|' + (p.name || '');
    const seen = new Set();
    for (const p of roster) {
      const o = document.createElement('option');
      const val = keyOf(p);
      seen.add(val);
      o.value = val;
      o.textContent = (p.jersey ? '#' + p.jersey + ' ' : '') + p.name;
      sel.appendChild(o);
    }
    if (current && current.name && !seen.has(keyOf(current))) {
      const o = document.createElement('option');
      o.value = keyOf(current);
      o.textContent = (current.jersey ? '#' + current.jersey + ' ' : '') + current.name + ' (custom)';
      sel.appendChild(o);
    }
    sel.value = current && current.name ? keyOf(current) : '';
  };
  fillSel(document.getElementById('selScorer'), '(Unknown Scorer)', ag.scorer);
  fillSel(document.getElementById('selA1'), 'None / Unassisted', ag.primaryAssist);
  fillSel(document.getElementById('selA2'), 'None', ag.secondaryAssist);
}

function parsePlayerOption(val) {
  if (!val) return null;
  const idx = val.indexOf('|');
  const jersey = idx >= 0 ? val.slice(0, idx) : '';
  const name = idx >= 0 ? val.slice(idx + 1) : val;
  return { jersey: jersey || null, name: name || null, confidence: 'high', notes: 'UI selected', rosterMatched: true };
}

function updateMetricsBar() {
  const ag = activeGoal();
  const m = computeShotMetrics(ag.shotLocation, ag.shotType);
  ag.shotDistanceFt = m.distanceFt;
  ag.shotAngleDeg = m.angleDeg;
  ag.xG = m.xG;
  const locStr = ag.shotLocation ? '(' + ag.shotLocation.x + ', ' + ag.shotLocation.y + ')' : 'Not placed (click rink)';
  document.getElementById('metricsBar').innerHTML =
    '<span><strong>Net:</strong> ' + esc(ag.attackingEnd || '?') + ' &nbsp;|&nbsp; <strong>Shot:</strong> ' + esc(locStr) + '</span>' +
    '<span>' + (m.distanceFt !== null ? (m.distanceFt + ' ft · ' + m.angleDeg + '° · xG ' + m.xG) : 'Click rink to place') + '</span>';
}

function renderActiveEditor(seekVideo = false) {
  const gm = activeMeta();
  const ag = activeGoal();
  const ann = activeAnn();
  document.getElementById('activeGoalHeader').textContent = 'G' + gm.goalNum + ' (' + gm.score + ') · ' + (ag.team || gm.team) + ' · P' + gm.period + ' ' + (gm.seekTimestamp || gm.rawTimestamp);
  document.querySelectorAll('#netToggle button').forEach((b) => b.classList.toggle('active', b.dataset.end === ag.attackingEnd));
  document.getElementById('chkLockPin').checked = Boolean(ann.pinLocked);
  document.getElementById('chkVerified').checked = Boolean(ag.verified);
  selScoringTeam.value = ag.scoringSide === 'left' ? 'left' : 'right';
  populateRosterSelects();
  selShotType.value = SHOT_TYPES.includes(ag.shotType) ? ag.shotType : 'unknown';
  selShotZone.value = SHOT_ZONES.includes(ag.shotZone) ? ag.shotZone : 'unknown';
  document.getElementById('txtDesc').value = ag.playDescription || '';
  document.getElementById('aiReasonText').textContent = ag.landmarkReasoning
    ? (ag.landmarkReasoning + (ag.aiMeta ? '\\n\\n[' + ag.aiMeta.provider + ':' + ag.aiMeta.model + ' · ' + ag.aiMeta.latencyMs + 'ms · ' + (ag.aiMeta.usage?.totalTokens || 0) + ' tok]' : ''))
    : 'No AI analysis yet for this goal.';
  updateMetricsBar();
  updateCalUiState(false);
  renderRink();
  renderVideoOverlay();
  renderGoalStrip();
  if (seekVideo) {
    const targetT = Number.isFinite(ann.shotTime) ? ann.shotTime : Math.max(0, goalSeekTime(gm) - 1.5);
    vid.currentTime = targetT;
  }
  updateScrubBar();
}

window.selectGoal = function(i) {
  if (calState.active) calState.active = false;
  activeIdx = clamp(i, 0, STATE.goalsMeta.length - 1);
  vid.pause();
  document.getElementById('btnPlay').textContent = 'Play';
  renderActiveEditor(true);
};

window.stepVideo = function(dt) {
  vid.pause();
  document.getElementById('btnPlay').textContent = 'Play';
  vid.currentTime = clamp((vid.currentTime || 0) + dt, 0, Number(STATE.duration) || 99999);
};

document.getElementById('btnPlay').addEventListener('click', () => {
  if (vid.paused) { vid.play().catch(() => {}); document.getElementById('btnPlay').textContent = 'Pause'; }
  else { vid.pause(); document.getElementById('btnPlay').textContent = 'Play'; }
});
vid.addEventListener('timeupdate', () => {
  document.getElementById('curTime').textContent = fmtTime(vid.currentTime);
  if (document.getElementById('chkLoop').checked && !vid.paused) {
    const t = goalSeekTime(activeMeta());
    if (vid.currentTime >= t + 3 || vid.currentTime < t - 9) vid.currentTime = Math.max(0, t - 8);
  }
  updateScrubBar();
});
vid.addEventListener('loadedmetadata', () => selectGoal(0));
document.getElementById('speedSel').addEventListener('change', (e) => { vid.playbackRate = Number(e.target.value) || 1; });
document.getElementById('btnJumpGoal').addEventListener('click', () => {
  const ann = activeAnn();
  vid.currentTime = Number.isFinite(ann.shotTime) ? ann.shotTime : Math.max(0, goalSeekTime(activeMeta()) - 1.5);
});
document.getElementById('btnMarkShot').addEventListener('click', () => {
  const ann = activeAnn();
  ann.shotTime = Number((vid.currentTime || 0).toFixed(2));
  ann.timeline = STATE.videoTimeline || 'raw';
  setStatus('Marked G' + activeMeta().goalNum + ' shot frame at ' + fmtTime(ann.shotTime), 'ok');
  renderGoalStrip();
  renderVideoOverlay();
  updateScrubBar();
});
document.getElementById('btnClearClicks').addEventListener('click', () => {
  const ann = activeAnn();
  delete ann.shotTime; delete ann.clickNorm; delete ann.passTime; delete ann.passClickNorm; delete ann.timeline;
  setStatus('Cleared frame markers for G' + activeMeta().goalNum + '.');
  renderGoalStrip();
  renderVideoOverlay();
  updateScrubBar();
});

const scrubWrap = document.getElementById('scrubWrap');
function seekFromScrub(e) {
  const rect = scrubWrap.getBoundingClientRect();
  const f = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  const { s, e: endT } = clipWindow();
  vid.currentTime = s + f * (endT - s);
}
let scrubbing = false;
scrubWrap.addEventListener('pointerdown', (e) => { scrubbing = true; scrubWrap.setPointerCapture(e.pointerId); seekFromScrub(e); });
scrubWrap.addEventListener('pointermove', (e) => { if (scrubbing) seekFromScrub(e); });
scrubWrap.addEventListener('pointerup', () => { scrubbing = false; });

function syncVideoCursor() {
  vidOverlay.classList.toggle('crosshair', Boolean(calState.active || clickMode !== 'view'));
}
syncVideoCursor();

document.querySelectorAll('#clickModeToggle button').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#clickModeToggle button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    clickMode = b.dataset.cmode;
    syncVideoCursor();
  });
});

chkAutoPin.addEventListener('change', () => { chkAutoPin.dataset.userToggled = '1'; });
chkIceGrid.addEventListener('change', renderVideoOverlay);

document.getElementById('btnCalibrateNet').addEventListener('click', () => {
  const detailsEl = document.getElementById('videoToolsDetails');
  if (detailsEl) detailsEl.open = true;
  const end = activeGoal().attackingEnd || 'right';
  calState = {
    active: true,
    end,
    step: 0,
    targets: DEFAULT_CAL_TARGETS.map((t) => Object.assign({}, t)),
    pairs: [],
  };
  rinkView = 'zoom';
  document.querySelectorAll('#rinkViewToggle button').forEach((x) => x.classList.toggle('active', x.dataset.rview === 'zoom'));
  updateCalUiState(false);
  renderRink();
  renderVideoOverlay();
  setStatus('Calibrating ' + end + ' net: click Pt 1 on the video frame (' + calState.targets[0].label + ').');
});

document.getElementById('btnCalUndo').addEventListener('click', () => {
  if (!calState.active || calState.pairs.length === 0) return;
  calState.pairs.pop();
  calState.step = calState.pairs.length;
  updateCalUiState(false);
  renderRink();
  renderVideoOverlay();
});

document.getElementById('btnCalReset').addEventListener('click', async () => {
  const end = calState.active ? calState.end : (activeGoal().attackingEnd || 'right');
  delete calibrations[end];
  calState.active = false;
  try { await apiPost('/api/save-calibration', { end, calibration: null }); } catch {}
  updateCalUiState(false);
  renderRink();
  renderVideoOverlay();
  setStatus('Reset calibration for ' + end + ' net.');
});

document.getElementById('btnCalCancel').addEventListener('click', () => {
  calState.active = false;
  updateCalUiState(false);
  renderRink();
  renderVideoOverlay();
  setStatus('Calibration cancelled.');
});

vidOverlay.addEventListener('click', async (e) => {
  if (!calState.active && clickMode === 'view') {
    document.getElementById('btnPlay').click();
    return;
  }
  const rect = vidOverlay.getBoundingClientRect();
  const u = Number(clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1).toFixed(4));
  const v = Number(clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1).toFixed(4));
  vid.pause();
  document.getElementById('btnPlay').textContent = 'Play';

  if (calState.active) {
    const tgt = calState.targets[calState.step];
    calState.pairs.push({ u, v, x: tgt.x, y: tgt.y });
    calState.step++;
    if (calState.step < 4) {
      updateCalUiState(false);
      renderRink();
      renderVideoOverlay();
      setStatus('Captured Pt ' + calState.step + '/4. Click Pt ' + (calState.step + 1) + ': ' + calState.targets[calState.step].label);
      return;
    }
    const calObj = { pairs: calState.pairs.slice() };
    calibrations[calState.end] = calObj;
    const checkH = getNetHomography(calState.end);
    if (!checkH) {
      delete calibrations[calState.end];
      calState.pairs.pop();
      calState.step = 3;
      updateCalUiState(false);
      renderRink();
      renderVideoOverlay();
      setStatus('Calibration points are collinear — adjust Pt 4 and click again.', 'err');
      return;
    }
    calState.active = false;
    delete chkAutoPin.dataset.userToggled;
    updateCalUiState(true);
    renderRink();
    renderVideoOverlay();
    try {
      await apiPost('/api/save-calibration', { end: calState.end, calibration: calObj });
      setStatus('Saved 4-point calibration for ' + calState.end + ' net! Video clicks now auto-pin on rink.', 'ok');
    } catch (err) {
      setStatus('Calibration save failed: ' + err.message, 'err');
    }
    return;
  }

  if (clickMode === 'view') return;
  const t = Number((vid.currentTime || 0).toFixed(2));
  const ann = activeAnn();
  const ag = activeGoal();
  const hom = chkAutoPin.checked ? getNetHomography(ag.attackingEnd || 'right') : null;
  const proj = hom ? applyHomography(hom.H_vidToRink, { x: u, y: v }) : null;
  const projPt = proj
    ? { x: Number(clamp(proj.x, -100, 100).toFixed(1)), y: Number(clamp(proj.y, -42.5, 42.5).toFixed(1)) }
    : null;

  if (clickMode === 'shooter') {
    ann.shotTime = t;
    ann.timeline = STATE.videoTimeline || 'raw';
    ann.clickNorm = { u, v };
    if (projPt) {
      ag.shotLocation = projPt;
      ag.shotZone = inferShotZone(projPt);
      selShotZone.value = ag.shotZone;
      ann.pinLocked = true;
      ann.lockedShotLocation = Object.assign({}, projPt);
      document.getElementById('chkLockPin').checked = true;
      markActiveVerified();
      updateMetricsBar();
      renderRink();
      setStatus('Marked G' + activeMeta().goalNum + ' at ' + fmtTime(t) + ' & auto-pinned -> (' + projPt.x + ', ' + projPt.y + ')', 'ok');
    } else {
      setStatus('Marked G' + activeMeta().goalNum + ' shooter crosshair at ' + fmtTime(t), 'ok');
    }
  } else if (clickMode === 'passer') {
    ann.passTime = t;
    ann.timeline = STATE.videoTimeline || 'raw';
    ann.passClickNorm = { u, v };
    if (projPt) {
      ag.passOrigin = projPt;
      if (ann.pinLocked) ann.lockedPassOrigin = Object.assign({}, projPt);
      else delete ann.lockedPassOrigin;
      markActiveVerified();
      updateMetricsBar();
      renderRink();
      setStatus('Marked G' + activeMeta().goalNum + ' passer at ' + fmtTime(t) + ' & auto-pinned pass -> (' + projPt.x + ', ' + projPt.y + ')', 'ok');
    } else {
      setStatus('Marked G' + activeMeta().goalNum + ' passer crosshair at ' + fmtTime(t), 'ok');
    }
  }
  renderGoalStrip();
  renderVideoOverlay();
  updateScrubBar();
});

document.querySelectorAll('#rinkViewToggle button').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#rinkViewToggle button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    rinkView = b.dataset.rview;
    renderRink();
  });
});
document.querySelectorAll('#pinModeToggle button').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#pinModeToggle button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    pinMode = b.dataset.pmode;
  });
});
document.querySelectorAll('#netToggle button').forEach((b) => {
  b.addEventListener('click', () => {
    if (calState.active) calState.active = false;
    const ag = activeGoal(), ann = activeAnn();
    ag.attackingEnd = b.dataset.end;
    ann.attackingEnd = b.dataset.end;
    renderActiveEditor(false);
  });
});
function markActiveVerified() {
  const ag = activeGoal();
  document.getElementById('chkVerified').checked = true;
  if (!ag.verified) {
    ag.verified = true;
    renderGoalStrip();
  }
}

document.getElementById('chkLockPin').addEventListener('change', (e) => {
  const ann = activeAnn(), ag = activeGoal();
  ann.pinLocked = e.target.checked;
  if (ann.pinLocked && ag.shotLocation) ann.lockedShotLocation = Object.assign({}, ag.shotLocation);
  if (ann.pinLocked && ag.passOrigin) ann.lockedPassOrigin = Object.assign({}, ag.passOrigin);
  renderGoalStrip();
});
document.getElementById('chkVerified').addEventListener('change', (e) => {
  activeGoal().verified = e.target.checked;
  renderGoalStrip();
});
document.getElementById('btnVerifyAll').addEventListener('click', () => {
  let n = 0;
  for (const gm of STATE.goalsMeta) {
    const g = goalsByNum[gm.goalNum];
    if (g && g.shotLocation) {
      g.verified = true;
      n++;
    }
  }
  document.getElementById('chkVerified').checked = Boolean(activeGoal().verified);
  renderGoalStrip();
  setStatus('Marked ' + n + ' goal(s) with pins as verified.', 'ok');
});
document.getElementById('btnClearPass').addEventListener('click', () => {
  activeGoal().passOrigin = null;
  activeAnn().lockedPassOrigin = null;
  updateMetricsBar();
  renderRink();
});

function svgToNormPoint(e) {
  const pt = rinkSvg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const ctm = rinkSvg.getScreenCTM();
  if (!ctm) return null;
  const svgPt = pt.matrixTransform(ctm.inverse());
  return fromDisplay(svgPt.x, svgPt.y, getPlotEnd(activeGoal()));
}
function applyRinkPoint(e, modeOverride = null) {
  const norm = svgToNormPoint(e);
  if (!norm) return;
  if (calState.active) {
    calState.targets[calState.step] = { x: norm.x, y: norm.y, label: 'Custom (' + norm.x + ', ' + norm.y + ')' };
    updateCalUiState(false);
    renderRink();
    return;
  }
  const mode = modeOverride || pinMode;
  const ag = activeGoal(), ann = activeAnn();
  if (mode === 'shot') {
    ag.shotLocation = norm;
    ag.shotZone = inferShotZone(norm);
    selShotZone.value = ag.shotZone;
    if (ann.pinLocked) ann.lockedShotLocation = Object.assign({}, norm);
  } else {
    ag.passOrigin = norm;
    if (ann.pinLocked) ann.lockedPassOrigin = Object.assign({}, norm);
    else delete ann.lockedPassOrigin;
  }
  markActiveVerified();
  updateMetricsBar();
  renderRink();
}
rinkSvg.addEventListener('contextmenu', (e) => { e.preventDefault(); });
rinkSvg.addEventListener('pointerdown', (e) => {
  if (!calState.active && e.target?.dataset?.goalIdx !== undefined) {
    selectGoal(Number(e.target.dataset.goalIdx));
    return;
  }
  activeDragMode = !calState.active && (e.shiftKey || e.button === 2) ? 'pass' : pinMode;
  draggingPin = true;
  rinkSvg.setPointerCapture(e.pointerId);
  applyRinkPoint(e, activeDragMode);
});
rinkSvg.addEventListener('pointermove', (e) => { if (draggingPin) applyRinkPoint(e, activeDragMode || pinMode); });
rinkSvg.addEventListener('pointerup', () => { draggingPin = false; activeDragMode = null; });
rinkSvg.addEventListener('pointercancel', () => { draggingPin = false; activeDragMode = null; });

selScoringTeam.addEventListener('change', (e) => {
  const gm = activeMeta();
  const ag = activeGoal();
  const ann = activeAnn();
  const nextSide = e.target.value === 'left' ? 'left' : 'right';
  if (nextSide === ag.scoringSide) return;
  const prevSide = ag.scoringSide;
  savedPlayersByGoalSide[gm.goalNum + ':' + prevSide] = {
    scorer: ag.scorer || null,
    primaryAssist: ag.primaryAssist || null,
    secondaryAssist: ag.secondaryAssist || null,
    isUnassisted: Boolean(ag.isUnassisted),
  };
  ag.scoringSide = nextSide;
  ag.team = nextSide === 'left' ? homeName : awayName;
  const savedSide = savedReportSideByNum[gm.goalNum] || null;
  if (nextSide !== gm.scoringSide || (savedSide && nextSide !== savedSide)) {
    ann.scoringSide = nextSide;
    ann.team = ag.team;
  } else {
    delete ann.scoringSide;
    delete ann.team;
  }
  const savedPlayers = savedPlayersByGoalSide[gm.goalNum + ':' + nextSide];
  if (savedPlayers) {
    ag.scorer = isPlayerOnRoster(savedPlayers.scorer, nextSide) ? savedPlayers.scorer : null;
    ag.primaryAssist = isPlayerOnRoster(savedPlayers.primaryAssist, nextSide) ? savedPlayers.primaryAssist : null;
    ag.secondaryAssist = isPlayerOnRoster(savedPlayers.secondaryAssist, nextSide) ? savedPlayers.secondaryAssist : null;
  } else {
    ag.scorer = isPlayerOnRoster(ag.scorer, nextSide)
      ? ag.scorer
      : (nextSide === gm.scoringSide && gm.officialScorer
          ? { name: gm.officialScorer, jersey: gm.officialJersey || null, confidence: 'high', notes: 'From official summary', rosterMatched: true }
          : null);
    ag.primaryAssist = isPlayerOnRoster(ag.primaryAssist, nextSide) ? ag.primaryAssist : null;
    ag.secondaryAssist = isPlayerOnRoster(ag.secondaryAssist, nextSide) ? ag.secondaryAssist : null;
  }
  ag.isUnassisted = !ag.primaryAssist && !ag.secondaryAssist;
  if (prevSide !== nextSide && !ann.attackingEnd && !ann.pinLocked && !ag.shotLocation && !ag.aiMeta) {
    ag.attackingEnd = ag.attackingEnd === 'left' ? 'right' : 'left';
  }
  markActiveVerified();
  renderActiveEditor(false);
});
document.getElementById('selScorer').addEventListener('change', (e) => { activeGoal().scorer = parsePlayerOption(e.target.value); markActiveVerified(); renderRink(); });
document.getElementById('selA1').addEventListener('change', (e) => {
  const p = parsePlayerOption(e.target.value);
  activeGoal().primaryAssist = p;
  activeGoal().isUnassisted = !p && !activeGoal().secondaryAssist;
  markActiveVerified();
});
document.getElementById('selA2').addEventListener('change', (e) => {
  const p = parsePlayerOption(e.target.value);
  activeGoal().secondaryAssist = p;
  activeGoal().isUnassisted = !p && !activeGoal().primaryAssist;
  markActiveVerified();
});
selShotType.addEventListener('change', (e) => { activeGoal().shotType = e.target.value; updateMetricsBar(); });
selShotZone.addEventListener('change', (e) => { activeGoal().shotZone = e.target.value; });
document.getElementById('txtDesc').addEventListener('input', (e) => { activeGoal().playDescription = e.target.value; });
document.getElementById('btnNextGoal').addEventListener('click', () => {
  if (activeIdx + 1 < STATE.goalsMeta.length) selectGoal(activeIdx + 1);
  else selectGoal(0);
});

const API_BASE = String(STATE.basePath || '').replace(/\\/+$/, '');
async function apiPost(url, payload) {
  const res = await fetch(API_BASE + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Analytics-Token': STATE.token || '' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

async function analyzeGoalByIdx(idx) {
  const gm = STATE.goalsMeta[idx];
  const ag = goalsByNum[gm.goalNum];
  const requestedSide = ag?.scoringSide;
  const ann = Object.assign({}, annotations[String(gm.goalNum)] || {});
  if (ag && ag.scoringSide !== gm.scoringSide && !ann.scoringSide) {
    ann.scoringSide = ag.scoringSide;
    ann.team = ag.team;
  }
  const ov = getAiOverride();
  setStatus('Analyzing G' + gm.goalNum + ' (' + gm.score + ') with ' + (ov ? ov.model : 'AI') + '...');
  const data = await apiPost('/api/analyze-goal', { goalNum: gm.goalNum, annotation: ann, aiOverride: ov });
  const currentGoal = goalsByNum[gm.goalNum];
  const currentAnnSide = annotations[String(gm.goalNum)]?.scoringSide;
  if ((currentGoal && currentGoal.scoringSide !== requestedSide) || (currentAnnSide && currentAnnSide !== requestedSide)) {
    setStatus('Ignored stale AI result for G' + gm.goalNum + ' (scoring team changed during analysis).', 'warn');
    return;
  }
  goalsByNum[gm.goalNum] = Object.assign({}, data.goal, { verified: false });
  if (idx === activeIdx) renderActiveEditor(false);
  else renderGoalStrip();
  setStatus('G' + gm.goalNum + ' analyzed (' + (data.goal?.shotLocation ? '(' + data.goal.shotLocation.x + ', ' + data.goal.shotLocation.y + ')' : 'ok') + ').', 'ok');
}

document.getElementById('btnAnalyzeOne').addEventListener('click', async () => {
  if (isAnalyzing) return;
  isAnalyzing = true;
  document.getElementById('btnAnalyzeOne').disabled = true;
  document.getElementById('btnAnalyzeAll').disabled = true;
  selScoringTeam.disabled = true;
  try { await analyzeGoalByIdx(activeIdx); }
  catch (err) { setStatus('AI error: ' + err.message, 'err'); }
  finally {
    isAnalyzing = false;
    document.getElementById('btnAnalyzeOne').disabled = !STATE.aiConfig?.enabled;
    document.getElementById('btnAnalyzeAll').disabled = !STATE.aiConfig?.enabled;
    selScoringTeam.disabled = false;
  }
});

document.getElementById('btnAnalyzeAll').addEventListener('click', async () => {
  if (isAnalyzing) return;
  const todo = STATE.goalsMeta.map((gm, i) => ({ gm, i })).filter((x) => !goalsByNum[x.gm.goalNum]?.aiMeta?.model);
  if (todo.length === 0) { setStatus('All goals are already AI-analyzed.', 'ok'); return; }
  isAnalyzing = true;
  document.getElementById('btnAnalyzeOne').disabled = true;
  document.getElementById('btnAnalyzeAll').disabled = true;
  selScoringTeam.disabled = true;
  try {
    const queue = todo.slice();
    let firstErr = null;
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      while (queue.length > 0 && !firstErr) {
        const item = queue.shift();
        try {
          await analyzeGoalByIdx(item.i);
        } catch (err) {
          if (!firstErr) firstErr = err;
        }
      }
    });
    await Promise.all(workers);
    if (firstErr) throw firstErr;
    setStatus('Finished analyzing ' + todo.length + ' goal(s).', 'ok');
  } catch (err) {
    setStatus('Batch stopped: ' + err.message, 'err');
  } finally {
    isAnalyzing = false;
    document.getElementById('btnAnalyzeOne').disabled = !STATE.aiConfig?.enabled;
    document.getElementById('btnAnalyzeAll').disabled = !STATE.aiConfig?.enabled;
    selScoringTeam.disabled = false;
  }
});

document.getElementById('btnSaveAnn').addEventListener('click', async () => {
  try {
    const d = await apiPost('/api/save-annotations', { annotations });
    setStatus('Saved annotations -> ' + (d.annotationsPath || STATE.annotationsPath), 'ok');
  } catch (err) { setStatus('Save failed: ' + err.message, 'err'); }
});

document.getElementById('btnExportV1').addEventListener('click', async () => {
  try {
    const goalsList = STATE.goalsMeta.map((gm) => goalsByNum[gm.goalNum]);
    const yt = txtYoutubeUrl.value.trim();
    const submittedByTeam = selSubmittedBy.value;
    const rawNum = txtGameNum.value.trim();
    const gameNum = rawNum ? Number(rawNum) : null;
    const d = await apiPost('/api/export-v1', { goals: goalsList, youtubeUrl: yt, submittedByTeam, gameNum });
    const jsonStr = JSON.stringify(d.data, null, 2) + '\\n';
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = d.filename || 'analytics-v1.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    const vCount = (d.data?.goals || []).filter((g) => g.verified).length;
    const destNote = d.repoDest ? (' · Site repo: ' + d.repoDest) : '';
    const warnNote = Array.isArray(d.warnings) && d.warnings.length > 0 ? (' · Warnings: ' + d.warnings.join(' | ')) : '';
    setStatus(
      'Exported ' + (d.filename || 'analytics-v1.json') + ' (' + (d.data?.goals?.length || 0) + ' goals, ' + vCount + ' verified, ' + (jsonStr.length / 1024).toFixed(1) + ' KB)' + (d.outV1Path ? ' -> ' + d.outV1Path : '') + destNote + warnNote,
      'ok'
    );
  } catch (err) { setStatus('Export v1 failed: ' + err.message, 'err'); }
});

document.getElementById('btnSaveReport').addEventListener('click', async () => {
  try {
    const goalsList = STATE.goalsMeta.map((gm) => goalsByNum[gm.goalNum]);
    const yt = txtYoutubeUrl.value.trim();
    const submittedByTeam = selSubmittedBy.value;
    const rawNum = txtGameNum.value.trim();
    const gameNum = rawNum ? Number(rawNum) : null;
    const d = await apiPost('/api/save-report', { annotations, goals: goalsList, youtubeUrl: yt, submittedByTeam, gameNum });
    for (const gm of STATE.goalsMeta) {
      if (goalsByNum[gm.goalNum]) savedReportSideByNum[gm.goalNum] = goalsByNum[gm.goalNum].scoringSide;
    }
    const v1Note = d.outV1Path ? (' + ' + d.outV1Path + (d.repoDest ? ' (site repo: ' + d.repoDest + ')' : '')) : '';
    const warnNote = Array.isArray(d.warnings) && d.warnings.length > 0 ? (' · Warnings: ' + d.warnings.join(' | ')) : '';
    const msg = (d.skippedGoals > 0
      ? ('Saved ' + d.includedGoals + ' goal(s) (' + d.skippedGoals + ' skipped without shot pin) -> ' + (d.outHtmlPath || STATE.outHtmlPath) + v1Note)
      : ('Saved report JSON & HTML' + (d.outV1Path ? ' & analytics-v1' : '') + ' -> ' + (d.outHtmlPath || STATE.outHtmlPath) + v1Note)) + warnNote;
    const kind = d.skippedGoals > 0 && !(d.includedGoals > 0) ? 'err' : 'ok';
    setStatus(msg, kind, d.reportUrl || '');
  } catch (err) { setStatus('Report save failed: ' + err.message, 'err'); }
});

const btnCloseEl = document.getElementById('btnClose');
if (btnCloseEl) {
  btnCloseEl.addEventListener('click', async () => {
    vid.pause();
    try { await apiPost('/api/close', {}); } catch {}
    document.getElementById('doneOverlay').style.display = 'grid';
  });
}

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); document.getElementById('btnPlay').click(); }
  else if (e.key === ',') { e.preventDefault(); stepVideo(-0.04); }
  else if (e.key === '.') { e.preventDefault(); stepVideo(0.04); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); stepVideo(e.shiftKey ? -0.1 : -0.5); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); stepVideo(e.shiftKey ? 0.1 : 0.5); }
  else if (e.code === 'KeyM') { e.preventDefault(); document.getElementById('btnMarkShot').click(); }
  else if (e.code === 'KeyV') { e.preventDefault(); const chk = document.getElementById('chkVerified'); chk.checked = !chk.checked; chk.dispatchEvent(new Event('change')); }
  else if (e.key === '[' && activeIdx > 0) { e.preventDefault(); selectGoal(activeIdx - 1); }
  else if (e.key === ']' && activeIdx + 1 < STATE.goalsMeta.length) { e.preventDefault(); selectGoal(activeIdx + 1); }
});

renderActiveEditor(false);
if (STATE.presenceUrl && typeof EventSource === 'function') {
  try {
    const presenceEs = new EventSource(STATE.presenceUrl);
    window.addEventListener('pagehide', () => {
      try { presenceEs.close(); } catch {}
    });
  } catch {}
}
</script>
</body>
</html>`;
}

export function createAnalyticsUiHandler({
  videoPath,
  videoTimeline = 'raw',
  duration,
  plan,
  meta,
  boxscore,
  goalsMeta,
  arenaKey = 'default',
  initialAnnotations = {},
  initialCalibrations = {},
  initialGoals = [],
  initialYoutubeUrl = '',
  initialSubmittedByTeam = '',
  canonicalAway = '',
  canonicalHome = '',
  ttsGameId = null,
  gameNumOverride = null,
  resolvedGameNum = null,
  resolvedSeason = null,
  aiConfig = { enabled: false },
  outJsonPath,
  outHtmlPath,
  annotationsPath,
  calibrationsPath,
  basePath = '',
  returnUrl = '',
  presenceUrl = '',
  onAnalyzeGoal,
  onSaveAnnotations,
  onSaveCalibration,
  onExportV1 = null,
  onSaveFinal,
  onClose = null,
}) {
  const normalizedBasePath = String(basePath || '').replace(/\/+$/, '');
  const token = crypto.randomBytes(24).toString('hex');
  const htmlState = {
    token,
    basePath: normalizedBasePath,
    returnUrl: String(returnUrl || ''),
    presenceUrl: String(presenceUrl || ''),
    videoPath,
    videoTimeline,
    duration,
    outJsonPath,
    outHtmlPath,
    annotationsPath,
    calibrationsPath,
    arenaKey,
    youtubeUrl: initialYoutubeUrl,
    submittedByTeam: initialSubmittedByTeam,
    canonicalAway,
    canonicalHome,
    ttsGameId,
    gameNumOverride,
    resolvedGameNum,
    resolvedSeason,
    canExportV1: Boolean(onExportV1),
    aiConfig,
    game: {
      id: path.basename(videoPath, path.extname(videoPath)),
      date: plan?.date || meta?.date || '',
      teams: plan?.teams || meta?.teams || '',
      location: meta?.location || '',
    },
    boxscore,
    goalsMeta,
    annotations: initialAnnotations,
    calibrations: initialCalibrations,
    initialGoals,
  };

  const analyzingGoals = new Set();

  const handleRequest = async (req, res, expectedHost) => {
    if (req.headers.host !== expectedHost) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden host');
      return;
    }

    const reqUrl = new URL(req.url, `http://${expectedHost}`);
    let subPath = reqUrl.pathname;
    if (normalizedBasePath && subPath.startsWith(normalizedBasePath)) {
      subPath = subPath.slice(normalizedBasePath.length) || '/';
    }

    if (req.method === 'GET' && subPath === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildValidatorHtml(htmlState));
      return;
    }
    if (req.method === 'GET' && subPath === '/video') {
      streamVideoWithRanges(req, res, videoPath);
      return;
    }

    if (req.method === 'POST' && subPath === '/api/save-annotations') {
      const body = await readJsonRequest(req, res, expectedHost, token);
      if (!body) return;
      try {
        await onSaveAnnotations?.(body.annotations || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, annotationsPath }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: sanitizeUiError(err.message) }));
      }
      return;
    }

    if (req.method === 'POST' && subPath === '/api/save-calibration') {
      const body = await readJsonRequest(req, res, expectedHost, token);
      if (!body) return;
      const end = body.end === 'left' || body.end === 'right' ? body.end : null;
      if (!end) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"Calibration end must be left or right."}');
        return;
      }
      if (body.calibration !== null) {
        const pairs = body.calibration?.pairs;
        const validPairs =
          Array.isArray(pairs) &&
          pairs.length === 4 &&
          pairs.every((p) => ['u', 'v', 'x', 'y'].every((k) => Number.isFinite(Number(p?.[k]))));
        if (!validPairs) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"error":"Calibration must contain 4 valid {u,v,x,y} pairs."}');
          return;
        }
        const vidPts = pairs.map((p) => ({ x: Number(p.u), y: Number(p.v) }));
        const rinkPts = pairs.map((p) => ({ x: Number(p.x), y: Number(p.y) }));
        if (!solveHomography(vidPts, rinkPts) || !solveHomography(rinkPts, vidPts)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"error":"Calibration points are collinear or degenerate."}');
          return;
        }
      }
      try {
        await onSaveCalibration?.({ arenaKey, end, calibration: body.calibration });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, calibrationsPath }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: sanitizeUiError(err.message) }));
      }
      return;
    }

    if (req.method === 'POST' && subPath === '/api/analyze-goal') {
      const body = await readJsonRequest(req, res, expectedHost, token);
      if (!body) return;
      const goalNum = Number(body.goalNum);
      if (!Number.isInteger(goalNum) || goalNum < 1) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"error":"Invalid goalNum."}');
        return;
      }
      if (analyzingGoals.has(goalNum)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Goal #${goalNum} analysis is already running.` }));
        return;
      }
      analyzingGoals.add(goalNum);
      try {
        if (!onAnalyzeGoal) throw new Error('AI analysis callback not configured.');
        const goal = await onAnalyzeGoal(goalNum, body.annotation || {}, body.aiOverride || null);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, goal }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: sanitizeUiError(err.message) }));
      } finally {
        analyzingGoals.delete(goalNum);
      }
      return;
    }

    if (req.method === 'POST' && subPath === '/api/export-v1') {
      const body = await readJsonRequest(req, res, expectedHost, token);
      if (!body) return;
      if (!onExportV1) {
        res.writeHead(501, { 'Content-Type': 'application/json' });
        res.end('{"error":"analytics-v1 export callback not configured."}');
        return;
      }
      try {
        const result = await onExportV1({
          goals: Array.isArray(body.goals) ? body.goals : [],
          youtubeUrl: String(body.youtubeUrl || '').trim(),
          submittedByTeam: String(body.submittedByTeam || '').trim(),
          gameNum: body.gameNum ?? null,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            filename: result?.filename || 'analytics-v1.json',
            outV1Path: result?.outV1Path || '',
            repoDest: result?.repoDest || '',
            repoDir: result?.repoDir || '',
            season: result?.season ?? null,
            data: result?.data || null,
            warnings: Array.isArray(result?.warnings) ? result.warnings : [],
          })
        );
      } catch (err) {
        const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: sanitizeUiError(err.message) }));
      }
      return;
    }

    if (req.method === 'POST' && subPath === '/api/save-report') {
      const body = await readJsonRequest(req, res, expectedHost, token);
      if (!body) return;
      try {
        const result = (await onSaveFinal?.({
          annotations: body.annotations || {},
          goals: Array.isArray(body.goals) ? body.goals : [],
          youtubeUrl: String(body.youtubeUrl || '').trim(),
          submittedByTeam: String(body.submittedByTeam || '').trim(),
          gameNum: body.gameNum ?? null,
        })) || {};
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            outJsonPath: result.outJsonPath || outJsonPath,
            outHtmlPath: result.outHtmlPath || outHtmlPath,
            outV1Path: result.outV1Path || '',
            repoDest: result.repoDest || '',
            reportUrl: result.reportUrl || '',
            includedGoals: result.includedGoals,
            skippedGoals: result.skippedGoals,
            warnings: Array.isArray(result.warnings) ? result.warnings : [],
          })
        );
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: sanitizeUiError(err.message) }));
      }
      return;
    }

    if (req.method === 'POST' && subPath === '/api/close') {
      const body = await readJsonRequest(req, res, expectedHost, token);
      if (!body) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      onClose?.();
      return;
    }

    res.writeHead(404);
    res.end();
  };

  return { handleRequest, token, htmlState };
}

export async function startAnalyticsUiServer(options) {
  let listeningPort = 0;
  let resolveDone;
  let settledDone = false;
  const finishDone = (val) => {
    if (!settledDone) {
      settledDone = true;
      resolveDone(val);
    }
  };
  const done = new Promise((res) => {
    resolveDone = res;
  });

  let server;
  const { handleRequest, token } = createAnalyticsUiHandler({
    ...options,
    onClose: () => server?.close(() => finishDone({ action: 'closed' })),
  });

  server = http.createServer((req, res) => handleRequest(req, res, `127.0.0.1:${listeningPort}`));
  server.on('close', () => finishDone({ action: 'closed' }));

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      listeningPort = server.address().port;
      const url = `http://127.0.0.1:${listeningPort}/`;
      if (options.openInBrowser ?? true) {
        console.log(`\nOpened Analytics Validator & Review UI: ${url}`);
        console.log('Close via the "Close Server" button in the browser (or press Ctrl+C)...');
        openBrowser(url);
      }
      resolve({ url, port: listeningPort, token, server, done });
    });
  });
}
