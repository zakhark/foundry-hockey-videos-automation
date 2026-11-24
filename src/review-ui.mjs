import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';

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
    const safeUrl = url.replace(/'/g, "''");
    spawn('powershell.exe', ['-NoProfile', '-Command', `Start-Process '${safeUrl}'`], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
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

export function streamVideoWithRanges(req, res, videoPath) {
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

export function buildReviewHtml(state) {
  const safeJson = JSON.stringify(state).replace(/</g, '\\u003c');
  const videoSrc = String(state.videoUrl || '/video').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const backLink = state.returnUrl
    ? `<a class="back-link" href="${String(state.returnUrl).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">&larr; Back to Studio</a>`
    : '<span></span>';
  const topBar = `<div class="top-bar">${backLink}<button type="button" id="btnTheme" title="Switch Light / Dark theme"></button></div>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${state.mode === 'process' ? 'Review Video Cuts & Goals' : 'Review YouTube Upload'}</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0f172a;
    --card: #1e293b;
    --card-shadow: none;
    --input-bg: #0f172a;
    --border: #334155;
    --row-border: #293548;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --accent-soft: #1e293b;
    --green: #22c55e;
    --green-hover: #4ade80;
    --primary-border: #16a34a;
    --primary-text: #052e16;
    --amber: #f59e0b;
    --red: #ef4444;
    --note-bg: #172554;
    --note-border: #1d4ed8;
    --note-text: #dbeafe;
    --tl-bg: #0b1220;
    --playhead: #ffffff;
    --btn-bg: #334155;
    --btn-border: #475569;
    --btn-hover: #475569;
    --set-bg: #0369a1;
    --set-border: #0284c7;
    --set-hover: #0284c7;
    --set-text: #f0f9ff;
    --danger-bg: #7f1d1d;
    --danger-border: #991b1b;
    --danger-text: #fecaca;
    --err-bg: #7f1d1d;
    --err-border: #ef4444;
    --err-text: #fecaca;
    --overlay-bg: rgba(15,23,42,0.92);
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --bg: #f1f5f9;
    --card: #ffffff;
    --card-shadow: 0 1px 3px rgba(15,23,42,0.06);
    --input-bg: #f8fafc;
    --border: #cbd5e1;
    --row-border: #e2e8f0;
    --text: #0f172a;
    --muted: #475569;
    --accent: #0284c7;
    --accent-soft: #e0f2fe;
    --green: #16a34a;
    --green-hover: #15803d;
    --primary-border: #15803d;
    --primary-text: #ffffff;
    --amber: #d97706;
    --red: #dc2626;
    --note-bg: #eff6ff;
    --note-border: #93c5fd;
    --note-text: #1e3a8a;
    --tl-bg: #e2e8f0;
    --playhead: #0f172a;
    --btn-bg: #ffffff;
    --btn-border: #cbd5e1;
    --btn-hover: #f1f5f9;
    --set-bg: #0284c7;
    --set-border: #0369a1;
    --set-hover: #0369a1;
    --set-text: #ffffff;
    --danger-bg: #fee2e2;
    --danger-border: #fca5a5;
    --danger-text: #b91c1c;
    --err-bg: #fee2e2;
    --err-border: #dc2626;
    --err-text: #991b1b;
    --overlay-bg: rgba(241,245,249,0.94);
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); }
  .wrap { max-width: 1640px; margin: 0 auto; padding: 14px 20px 36px; }
  .top-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
  .back-link { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: var(--accent-soft); border: 1px solid var(--accent); color: var(--accent); text-decoration: none; font-size: 12px; font-weight: 700; }
  h1 { margin: 0 0 6px; font-size: 20px; }
  .note { background: var(--note-bg); border: 1px solid var(--note-border); color: var(--note-text); padding: 10px 14px; border-radius: 8px; margin-bottom: 14px; font-size: 13px; }
  .grid { display: grid; grid-template-columns: 1.65fr 1fr; gap: 18px; align-items: start; }
  @media (max-width: 1024px) { .grid { grid-template-columns: 1fr; } }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px; box-shadow: var(--card-shadow); }
  video { width: 100%; border-radius: 8px; background: #000; display: block; max-height: 76vh; }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; }
  .time-readout { font-family: ui-monospace, Consolas, monospace; font-size: 16px; font-weight: 700; color: var(--accent); margin-right: auto; }
  .timeline { position: relative; height: 22px; background: var(--tl-bg); border: 1px solid var(--border); border-radius: 6px; margin-top: 10px; cursor: pointer; overflow: hidden; }
  .tl-seg { position: absolute; top: 0; bottom: 0; background: rgba(34, 197, 94, 0.35); border-left: 2px solid var(--green); border-right: 2px solid var(--green); }
  .tl-goal { position: absolute; top: 2px; bottom: 2px; width: 4px; margin-left: -2px; background: var(--amber); border-radius: 2px; }
  .tl-playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--playhead); pointer-events: none; }
  button { background: var(--btn-bg); color: var(--text); border: 1px solid var(--btn-border); border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; font-weight: 600; }
  button:hover { background: var(--btn-hover); }
  button.primary { background: var(--green); border-color: var(--primary-border); color: var(--primary-text); padding: 9px 16px; font-size: 14px; }
  button.primary:hover { background: var(--green-hover); }
  button.danger { background: var(--danger-bg); border-color: var(--danger-border); color: var(--danger-text); }
  button.set-btn { background: var(--set-bg); border-color: var(--set-border); color: var(--set-text); }
  button.set-btn:hover { background: var(--set-hover); }
  .section-title { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin: 0 0 8px; display: flex; justify-content: space-between; align-items: center; }
  .row { display: grid; gap: 6px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--row-border); font-size: 13px; }
  .row:last-child { border-bottom: none; }
  .row-period { grid-template-columns: 60px 72px auto 72px auto auto; }
  .row-goal { grid-template-columns: 1fr 76px auto auto; }
  .row-chap { grid-template-columns: 74px 1fr auto auto auto; }
  .btn-group { display: inline-flex; gap: 4px; align-items: center; }
  input, select, textarea { background: var(--input-bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 5px 8px; font-size: 13px; font-family: inherit; }
  input.ts { font-family: ui-monospace, Consolas, monospace; width: 100%; text-align: center; }
  .field { margin-bottom: 10px; }
  .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  .field input, .field select, .field textarea { width: 100%; }
  .footer { display: flex; gap: 10px; justify-content: flex-end; margin-top: 14px; }
  .err-banner { background: var(--err-bg); border: 1px solid var(--err-border); color: var(--err-text); padding: 8px 12px; border-radius: 6px; font-size: 13px; margin-top: 10px; display: none; }
  .hint { font-size: 12px; color: var(--muted); margin-top: 8px; }
  .done-overlay { position: fixed; inset: 0; background: var(--overlay-bg); display: none; place-items: center; font-size: 18px; text-align: center; z-index: 50; }
</style>
</head>
<body>
<div class="wrap">
  ${topBar}
  <h1>${state.mode === 'process' ? 'Review Raw Video Timestamps' : 'Review YouTube Upload'} — <span id="titleLabel"></span></h1>
  <div class="note" id="bannerNote"></div>
  <div class="grid">
    <div class="card">
      <video id="vid" controls preload="metadata" src="${videoSrc}"></video>
      <div class="timeline" id="timeline" title="Click anywhere to seek"></div>
      <div class="controls">
        <span class="time-readout" id="curTime">00:00</span>
        <button type="button" onclick="nudge(-10)">-10s</button>
        <button type="button" onclick="nudge(-5)">-5s</button>
        <button type="button" onclick="nudge(-1)">-1s</button>
        <button type="button" onclick="nudge(1)">+1s</button>
        <button type="button" onclick="nudge(5)">+5s</button>
        <button type="button" onclick="nudge(10)">+10s</button>
        <select id="speedSel" onchange="vid.playbackRate = Number(this.value)" title="Playback speed">
          <option value="1">1x</option>
          <option value="1.5">1.5x</option>
          <option value="2">2x</option>
          <option value="3">3x</option>
        </select>
      </div>
      <div class="hint">Shortcuts: <b>Space</b> play/pause, <b>Left/Right</b> -/+5s, <b>Shift+Left/Right</b> -/+1s. File: <code id="filePath"></code></div>
    </div>
    <div class="card" id="editorCard"></div>
  </div>
</div>
<div class="done-overlay" id="doneOverlay"><div id="doneMsg"></div></div>

<script>
const STATE = ${safeJson};
const THEME_KEY = 'foundry-studio-theme';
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
  if (btn) btn.innerHTML = theme === 'light' ? '&#9790; Dark' : '&#9728; Light';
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

document.getElementById('titleLabel').textContent = STATE.headerTitle || '';
document.getElementById('filePath').textContent = STATE.videoPath || '';
document.getElementById('bannerNote').textContent = STATE.mode === 'process'
  ? 'Period times crop out warmups and intermissions and are baked into the edited video (changing them later requires re-processing). Scrub to any moment and click "Set" to update.'
  : 'These chapters go into the YouTube video description and can also be edited later in YouTube Studio (Video details).';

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

function renderTimeline() {
  const dur = vid.duration || STATE.duration || 1;
  timelineEl.innerHTML = '';
  if (STATE.mode === 'process') {
    for (const seg of STATE.segments) {
      const div = document.createElement('div');
      div.className = 'tl-seg';
      div.style.left = (seg.start / dur * 100) + '%';
      div.style.width = (Math.max(0, seg.end - seg.start) / dur * 100) + '%';
      timelineEl.appendChild(div);
    }
    for (const g of STATE.goals) {
      const pin = document.createElement('div');
      pin.className = 'tl-goal';
      pin.style.left = (g.rawTime / dur * 100) + '%';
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
  if (e.code === 'Space') { e.preventDefault(); vid.paused ? vid.play() : vid.pause(); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); nudge(e.shiftKey ? -1 : -5); }
  else if (e.code === 'ArrowRight') { e.preventDefault(); nudge(e.shiftKey ? 1 : 5); }
});

function renderEditor() {
  if (STATE.mode === 'process') {
    let html = '<div class="section-title"><span>Periods (Raw Video Time)</span><button type="button" onclick="addPeriod()">+ Add Period</button></div>';
    STATE.segments.forEach((s, i) => {
      html += '<div class="row row-period">' +
        '<strong>Period ' + (i + 1) + '</strong>' +
        '<input class="ts" id="seg_start_' + i + '" value="' + fmt(s.start) + '" oninput="applySeg(' + i + ',\\'start\\')" />' +
        '<span class="btn-group"><button type="button" onclick="goInput(\\'seg_start_' + i + '\\')">Go</button><button type="button" class="set-btn" onclick="fillCurrent(\\'seg_start_' + i + '\\', ()=>applySeg(' + i + ',\\'start\\'))">Current Time</button></span>' +
        '<input class="ts" id="seg_end_' + i + '" value="' + fmt(s.end) + '" oninput="applySeg(' + i + ',\\'end\\')" />' +
        '<span class="btn-group"><button type="button" onclick="goInput(\\'seg_end_' + i + '\\')">Go</button><button type="button" class="set-btn" onclick="fillCurrent(\\'seg_end_' + i + '\\', ()=>applySeg(' + i + ',\\'end\\'))">Current Time</button></span>' +
        '<button type="button" class="danger" onclick="removePeriod(' + i + ')" title="Remove">×</button>' +
      '</div>';
    });

    if (STATE.goals.length > 0) {
      html += '<div class="section-title" style="margin-top:14px"><span>Goals (Raw Video Time)</span></div>';
      STATE.goals.forEach((g, i) => {
        const label = (i + 1) + '. ' + g.team + ' (' + g.score + ')' + (g.scorer ? ' - ' + g.scorer : '');
        html += '<div class="row row-goal">' +
          '<span>' + escapeHtml(label) + '</span>' +
          '<input class="ts" id="goal_' + i + '" value="' + fmt(g.rawTime) + '" oninput="applyGoal(' + i + ', true)" />' +
          '<button type="button" onclick="goInput(\\'goal_' + i + '\\', -3)">Go</button>' +
          '<button type="button" class="set-btn" onclick="fillCurrent(\\'goal_' + i + '\\', ()=>applyGoal(' + i + ', true))">Current Time</button>' +
        '</div>';
      });
    }

    html += '<div class="err-banner" id="errBanner"></div>' +
      '<div class="footer">' +
      '<button type="button" class="danger" onclick="submitAction(\\'cancel\\')">' + (STATE.returnUrl ? 'Back to Studio' : 'Cancel') + '</button>' +
      '<button type="button" class="primary" onclick="submitAction(\\'confirm\\')">' + escapeHtml(STATE.confirmLabel || 'Confirm & Render Video') + '</button>' +
    '</div>';
    editorCard.innerHTML = html;
  } else {
    let html = '<div class="field"><label>YouTube Title</label><input id="ytTitle" value="' + escapeAttr(STATE.title) + '" oninput="STATE.title=this.value" /></div>' +
      '<div class="field"><label>Privacy</label><select id="ytPrivacy" onchange="STATE.privacy=this.value">' +
      ['unlisted', 'private', 'public'].map((p) => '<option value="' + p + '"' + (STATE.privacy === p ? ' selected' : '') + '>' + p + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label>Extra Description (above chapters)</label><textarea rows="2" oninput="STATE.extraDescription=this.value">' + escapeHtml(STATE.extraDescription || '') + '</textarea></div>' +
      '<div class="section-title"><span>YouTube Chapters</span><button type="button" onclick="addChapter()">+ Add</button></div>';

    STATE.chapters.forEach((ch, i) => {
      html += '<div class="row row-chap">' +
        '<input class="ts" id="chap_' + i + '" value="' + escapeAttr(ch.time) + '" oninput="applyChap(' + i + ')" />' +
        '<input value="' + escapeAttr(ch.label) + '" oninput="STATE.chapters[' + i + '].label=this.value" />' +
        '<button type="button" onclick="goInput(\\'chap_' + i + '\\')">Go</button>' +
        '<button type="button" class="set-btn" onclick="fillCurrent(\\'chap_' + i + '\\', ()=>applyChap(' + i + '))">Current Time</button>' +
        '<button type="button" class="danger" onclick="STATE.chapters.splice(' + i + ',1);renderEditor()">×</button>' +
      '</div>';
    });

    html += '<div class="err-banner" id="errBanner"></div>' +
      '<div class="footer">' +
      '<button type="button" class="danger" onclick="submitAction(\\'cancel\\')">Cancel</button>' +
      '<button type="button" class="primary" onclick="submitAction(\\'confirm\\')">Confirm &amp; Upload to YouTube</button>' +
    '</div>';
    editorCard.innerHTML = html;
  }
  renderTimeline();
}

function escapeAttr(s) { return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function escapeHtml(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function goInput(id, offset = 0) { const el = document.getElementById(id); const n = parseTs(el && el.value); if (n !== null) seek(Math.max(0, n + offset)); }
function fillCurrent(id, cb) { const el = document.getElementById(id); if (el) { el.value = fmt(vid.currentTime); if (cb) cb(); } }
function applySeg(i, key) { const el = document.getElementById('seg_' + key + '_' + i); const n = parseTs(el && el.value); if (n !== null) { STATE.segments[i][key] = n; renderTimeline(); } }
function applyGoal(i, manual) { const el = document.getElementById('goal_' + i); const n = parseTs(el && el.value); if (n !== null) { STATE.goals[i].rawTime = n; if (manual) STATE.goals[i].detectionMethod = 'manual-ui'; renderTimeline(); } }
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

async function submitAction(action) {
  showError('');
  if (action === 'cancel' && STATE.returnUrl) {
    vid.pause();
    window.location.href = STATE.returnUrl;
    return;
  }
  if (action === 'confirm') {
    const err = validateAndSyncInputs();
    if (err) {
      showError(err);
      return;
    }
  }
  vid.pause();
  const payload = { action, ...STATE };
  const headers = { 'Content-Type': 'application/json' };
  headers[STATE.tokenHeader || 'X-Review-Token'] = STATE.token || '';
  const res = await fetch(STATE.postUrl || '/confirm', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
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
    ? 'Confirmed! Returning to terminal — you can close this tab.'
    : 'Cancelled. Returning to terminal — you can close this tab.';
  ov.style.display = 'grid';
}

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
            if (parsed.action === 'confirm' && state.mode === 'upload') {
              const chapErr = validateUploadChapters(parsed.chapters);
              if (chapErr) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end(chapErr);
                return;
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

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      listeningPort = server.address().port;
      const url = `http://127.0.0.1:${listeningPort}/`;
      console.log(`\nOpened review UI in browser: ${url}`);
      console.log('Waiting for confirmation in browser (or press Ctrl+C to cancel)...');
      openBrowser(url);
    });
  });
}
