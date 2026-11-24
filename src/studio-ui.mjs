export function buildStudioHtml(initialState = {}) {
  const safeJson = JSON.stringify(initialState).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Foundry Hockey Studio</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0b1120;
    --card: #131c31;
    --card-shadow: none;
    --panel: #0f172a;
    --surface: #1e293b;
    --surface-hover: #334155;
    --btn-bg: #1e293b;
    --btn-border: #334155;
    --btn-hover: #334155;
    --border: #26334d;
    --border-subtle: #1d2942;
    --card-hover-border: #475569;
    --step-border: #475569;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --accent-soft: #172554;
    --accent-text: #38bdf8;
    --accent-num-text: #082f49;
    --green: #22c55e;
    --green-hover: #4ade80;
    --primary-border: #16a34a;
    --primary-text: #052e16;
    --amber: #f59e0b;
    --red: #ef4444;
    --home: #3b82f6;
    --away: #f97316;
    --ok-bg: rgba(20,83,45,0.28);
    --ok-border: #16a34a;
    --ok-text: #86efac;
    --warn-bg: rgba(146,64,14,0.28);
    --warn-border: #d97706;
    --warn-text: #fcd34d;
    --err-bg: rgba(127,29,29,0.28);
    --err-border: #dc2626;
    --err-text: #fca5a5;
    --danger-bg: #7f1d1d;
    --danger-border: #991b1b;
    --danger-text: #fecaca;
    --danger-hover: #991b1b;
    --track-bg: #080f1e;
    --log-bg: #080f1e;
    --log-text: #cbd5e1;
    --overlay-bg: rgba(11,17,32,0.92);
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --bg: #f1f5f9;
    --card: #ffffff;
    --card-shadow: 0 1px 3px rgba(15,23,42,0.06);
    --panel: #f8fafc;
    --surface: #f1f5f9;
    --surface-hover: #e2e8f0;
    --btn-bg: #ffffff;
    --btn-border: #cbd5e1;
    --btn-hover: #f1f5f9;
    --border: #cbd5e1;
    --border-subtle: #e2e8f0;
    --card-hover-border: #94a3b8;
    --step-border: #94a3b8;
    --text: #0f172a;
    --muted: #475569;
    --accent: #0284c7;
    --accent-soft: #e0f2fe;
    --accent-text: #0369a1;
    --accent-num-text: #ffffff;
    --green: #16a34a;
    --green-hover: #15803d;
    --primary-border: #15803d;
    --primary-text: #ffffff;
    --amber: #d97706;
    --red: #dc2626;
    --home: #2563eb;
    --away: #ea580c;
    --ok-bg: #dcfce7;
    --ok-border: #16a34a;
    --ok-text: #166534;
    --warn-bg: #fef3c7;
    --warn-border: #d97706;
    --warn-text: #92400e;
    --err-bg: #fee2e2;
    --err-border: #dc2626;
    --err-text: #991b1b;
    --danger-bg: #fee2e2;
    --danger-border: #fca5a5;
    --danger-text: #b91c1c;
    --danger-hover: #fecaca;
    --track-bg: #e2e8f0;
    --log-bg: #f8fafc;
    --log-text: #1e293b;
    --overlay-bg: rgba(241,245,249,0.94);
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.45; }
  a { color: var(--accent); }
  .wrap { max-width: 1400px; margin: 0 auto; padding: 14px 20px 60px; }
  .navbar {
    display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between;
    padding: 12px 16px; margin-bottom: 18px; background: var(--card); border: 1px solid var(--border); border-radius: 12px;
    box-shadow: var(--card-shadow);
  }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 18px; font-weight: 800; letter-spacing: -0.01em; }
  .nav-links { display: flex; gap: 6px; align-items: center; }
  .nav-btn {
    padding: 6px 12px; border-radius: 8px; border: 1px solid transparent; background: transparent;
    color: var(--muted); font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none;
  }
  .nav-btn.active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-text); }
  .nav-btn:hover:not(.active) { background: var(--surface); color: var(--text); }
  .nav-right { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
    font-size: 12px; font-weight: 600; background: var(--surface); border: 1px solid var(--border); color: var(--muted);
  }
  .pill.ok { border-color: var(--ok-border); color: var(--ok-text); background: var(--ok-bg); }
  .pill.warn { border-color: var(--warn-border); color: var(--warn-text); background: var(--warn-bg); }
  .pill.err { border-color: var(--err-border); color: var(--err-text); background: var(--err-bg); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); display: inline-block; }
  .dot.off { background: var(--amber); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px; box-shadow: var(--card-shadow); }
  h2 { margin: 0 0 8px; font-size: 18px; }
  h3 { margin: 0 0 8px; font-size: 15px; }
  .sub { font-size: 12px; color: var(--muted); }
  .row-flex { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  @media (max-width: 960px) { .grid-2 { grid-template-columns: 1fr; } }
  input, select, textarea {
    width: 100%; background: var(--panel); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 8px 10px; font-size: 13px; font-family: inherit;
  }
  textarea { resize: vertical; font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 4px; }
  label.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); cursor: pointer; }
  label.chk input { width: auto; }
  button, a.btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    background: var(--btn-bg); color: var(--text); border: 1px solid var(--btn-border); border-radius: 8px;
    padding: 8px 14px; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none;
  }
  button:hover:not(:disabled), a.btn:hover { background: var(--btn-hover); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary, a.btn.primary { background: var(--green); border-color: var(--primary-border); color: var(--primary-text); }
  button.primary:hover:not(:disabled), a.btn.primary:hover { background: var(--green-hover); }
  button.accent, a.btn.accent { background: #0284c7; border-color: #0ea5e9; color: #f0f9ff; }
  button.accent:hover:not(:disabled), a.btn.accent:hover { background: #0ea5e9; }
  button.danger { background: var(--danger-bg); border-color: var(--danger-border); color: var(--danger-text); }
  button.danger:hover:not(:disabled) { background: var(--danger-hover); }
  button.sm, a.btn.sm { padding: 5px 10px; font-size: 12px; }

  .games-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; }
  .game-card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 14px;
    display: flex; flex-direction: column; gap: 10px; transition: border-color 0.15s;
  }
  .game-card:hover { border-color: var(--card-hover-border); }
  .game-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .game-title { font-size: 15px; font-weight: 800; }
  .step-chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .schip {
    font-size: 11px; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--border);
    background: var(--card); color: var(--muted); font-weight: 600;
  }
  .schip.done { border-color: var(--ok-border); color: var(--ok-text); background: var(--ok-bg); }
  .schip.next { border-color: var(--accent); color: var(--accent-text); background: var(--accent-soft); }

  .stepper {
    display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 16px;
  }
  @media (max-width: 820px) { .stepper { grid-template-columns: 1fr; } }
  .step-tab {
    display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 10px;
    background: var(--panel); border: 1px solid var(--border); color: var(--muted);
    cursor: pointer; text-align: left; font-weight: 700; font-size: 13px;
  }
  .step-tab.active { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-text); }
  .step-tab.done .step-num { background: var(--green); color: var(--primary-text); border-color: var(--green); }
  .step-tab.active .step-num { background: var(--accent); color: var(--accent-num-text); border-color: var(--accent); }
  .step-num {
    width: 22px; height: 22px; border-radius: 50%; display: inline-grid; place-items: center;
    font-size: 11px; font-weight: 800; background: var(--surface); border: 1px solid var(--step-border); flex-shrink: 0;
  }

  .progress-wrap { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin-bottom: 14px; }
  .progress-track { height: 10px; background: var(--track-bg); border-radius: 999px; overflow: hidden; margin: 8px 0; border: 1px solid var(--border); }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #0284c7, #22c55e); width: 0%; transition: width 0.25s; }
  .progress-fill.indet {
    width: 40%;
    animation: indet 1.4s infinite ease-in-out;
  }
  @keyframes indet { 0% { margin-left: 0%; } 50% { margin-left: 60%; } 100% { margin-left: 0%; } }
  pre.log-box {
    background: var(--log-bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px;
    max-height: 220px; overflow: auto; font-size: 11px; font-family: ui-monospace, Consolas, monospace;
    color: var(--log-text); margin: 8px 0 0; white-space: pre-wrap; word-break: break-word;
  }

  .notice { padding: 10px 12px; border-radius: 8px; font-size: 13px; border: 1px solid var(--border); background: var(--panel); margin-bottom: 12px; }
  .notice.ok { border-color: var(--ok-border); color: var(--ok-text); background: var(--ok-bg); }
  .notice.warn { border-color: var(--warn-border); color: var(--warn-text); background: var(--warn-bg); }
  .notice.err { border-color: var(--err-border); color: var(--err-text); background: var(--err-bg); }
  .stat-box { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
  .stat-k { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .stat-v { font-size: 17px; font-weight: 800; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); border-bottom: 1px solid var(--border); padding: 7px 6px; }
  td { padding: 7px 6px; border-bottom: 1px solid var(--border-subtle); }
  video.preview { width: 100%; border-radius: 8px; background: #000; display: block; aspect-ratio: 16 / 9; }
  .chap-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .chap-pill { font-size: 11px; padding: 3px 8px; border-radius: 6px; background: var(--btn-bg); border: 1px solid var(--border); color: var(--accent-text); cursor: pointer; }
  .chap-pill:hover { background: var(--btn-hover); }
  .done-overlay { position: fixed; inset: 0; background: var(--overlay-bg); display: none; place-items: center; text-align: center; z-index: 80; padding: 24px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="navbar">
    <div class="row-flex" style="gap:14px">
      <div class="brand">&#127954; Foundry Hockey Studio</div>
      <div class="nav-links">
        <a href="#/" class="nav-btn" id="navGames">Games</a>
        <a href="#/setup" class="nav-btn" id="navSetup">Setup &amp; Settings</a>
      </div>
    </div>
    <div class="nav-right">
      <span class="pill" id="ssePill"><span class="dot off" id="sseDot"></span> Connecting</span>
      <button type="button" class="sm accent" id="activeJobPill" style="display:none"></button>
      <button type="button" class="sm" id="btnTheme" title="Switch Light / Dark theme"></button>
      <button type="button" class="sm" id="btnRefreshAll">Refresh</button>
      <button type="button" class="sm danger" id="btnShutdown">Close Studio</button>
    </div>
  </div>

  <div id="globalAlert"></div>
  <div id="mainView"></div>
</div>
<div class="done-overlay" id="doneOverlay">
  <div><h2>Studio Closed</h2><p class="sub" style="font-size:14px">Server shut down cleanly. You can close this browser tab.</p></div>
</div>

<script>
const BOOT = ${safeJson};
const TOKEN = BOOT.token || '';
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
let appState = {
  games: BOOT.games || [],
  availableFromSite: BOOT.availableFromSite || [],
  siteGamesError: BOOT.siteGamesError || '',
  siteUrl: BOOT.siteUrl || '',
  teams: BOOT.teams || [],
  setup: BOOT.setup || null,
  activeJob: BOOT.activeJob || null,
  recentJobs: BOOT.recentJobs || [],
};
const gameDetailsCache = {};
let activeStepTab = 'auto';
let sseConnected = false;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function parseRoute() {
  const h = String(window.location.hash || '#/').replace(/^#\\/?/, '');
  if (!h || h === '') return { page: 'dashboard' };
  if (h === 'setup') return { page: 'setup' };
  const parts = h.split('/').filter(Boolean);
  if (parts[0] === 'game' && parts[1]) {
    return { page: 'game', id: decodeURIComponent(parts[1]), step: parts[2] || '' };
  }
  return { page: 'dashboard' };
}

function goHash(hash) {
  if (window.location.hash === hash) render();
  else window.location.hash = hash;
}

async function apiGet(url) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

async function apiPost(url, payload = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Token': TOKEN },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function showGlobalAlert(msg, kind = 'ok') {
  const el = document.getElementById('globalAlert');
  if (!msg) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="notice ' + esc(kind) + '" style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span>' + esc(msg) + '</span><button type="button" class="sm" onclick="showGlobalAlert(\\'\\')">Dismiss</button></div>';
}

function updateTopBar() {
  const route = parseRoute();
  document.getElementById('navGames').classList.toggle('active', route.page !== 'setup');
  document.getElementById('navSetup').classList.toggle('active', route.page === 'setup');
  const ssePill = document.getElementById('ssePill');
  ssePill.innerHTML = '<span class="dot' + (sseConnected ? '' : ' off') + '"></span> ' + (sseConnected ? 'Live' : 'Reconnecting');
  const jobPill = document.getElementById('activeJobPill');
  const j = appState.activeJob;
  if (j && j.status === 'running') {
    jobPill.style.display = 'inline-flex';
    const pctStr = Number.isFinite(Number(j.pct)) ? (' (' + Math.round(j.pct) + '%)') : '';
    jobPill.textContent = 'Running: ' + j.label + pctStr;
    jobPill.onclick = () => {
      if (j.gameId) {
        const stepMap = { download: 'download', analyze: 'process', render: 'process', upload: 'upload' };
        goHash('#/game/' + encodeURIComponent(j.gameId) + '/' + (stepMap[j.type] || ''));
      } else {
        goHash('#/setup');
      }
    };
  } else {
    jobPill.style.display = 'none';
  }
}

function nextStepLabel(step) {
  switch (step) {
    case 'download': return 'Download Video';
    case 'process': return 'Process & Cut Video';
    case 'upload': return 'Upload to YouTube';
    case 'analytics': return 'Tag Goal Analytics';
    case 'export': return 'Export analytics-v1';
    case 'done': return 'Review / Re-export';
    default: return 'Open Game';
  }
}

function stepToTab(step) {
  return step === 'done' ? 'export' : (step || 'download');
}

function findJobForGame(gameId) {
  if (appState.activeJob && appState.activeJob.gameId === gameId) return appState.activeJob;
  return (appState.recentJobs || []).find((j) => j.gameId === gameId) || null;
}

function findJobForSetup() {
  if (appState.activeJob && (appState.activeJob.type === 'login' || appState.activeJob.type === 'yt-auth')) return appState.activeJob;
  return (appState.recentJobs || []).find((j) => j.type === 'login' || j.type === 'yt-auth') || null;
}

function renderJobCardHtml(job) {
  if (!job) return '';
  const isRun = job.status === 'running' || job.status === 'cancelling';
  const pct = Number.isFinite(Number(job.pct)) ? Math.max(0, Math.min(100, Number(job.pct))) : null;
  const cls = job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'err' : job.status === 'cancelled' ? 'warn' : '';
  const statusTag = job.status === 'running'
    ? (pct !== null ? Math.round(pct) + '%' : 'Running')
    : job.status.toUpperCase();
  const barHtml = isRun && pct === null
    ? '<div class="progress-track"><div class="progress-fill indet"></div></div>'
    : '<div class="progress-track"><div class="progress-fill" style="width:' + (pct ?? (job.status === 'succeeded' ? 100 : 0)) + '%"></div></div>';
  const actions = [];
  if (isRun && job.allowStdin) {
    actions.push('<button type="button" class="sm primary" onclick="sendJobEnter(\\'' + esc(job.id) + '\\')">I\\'m Signed In (Save Session)</button>');
  }
  if (isRun) {
    actions.push('<button type="button" class="sm danger" onclick="cancelJob(\\'' + esc(job.id) + '\\')">Cancel</button>');
  }
  const logsText = (job.logs || []).slice(-60).join('\\n');
  return '<div class="progress-wrap ' + cls + '" id="jobBox_' + esc(job.id) + '">' +
    '<div class="row-flex" style="justify-content:space-between">' +
      '<div><strong>' + esc(job.label) + '</strong> <span class="pill ' + cls + '">' + esc(statusTag) + '</span>' +
      (job.phase ? ' <span class="sub" style="margin-left:6px">' + esc(job.phase) + '</span>' : '') + '</div>' +
      '<div class="row-flex">' + actions.join('') + '</div>' +
    '</div>' +
    barHtml +
    '<div class="sub" id="jobDetailText">' + esc(job.error || job.detail || '') + '</div>' +
    (logsText ? '<details' + (isRun || job.status === 'failed' ? ' open' : '') + ' style="margin-top:8px"><summary class="sub" style="cursor:pointer">Console output</summary><pre class="log-box" id="jobLogPre">' + esc(logsText) + '</pre></details>' : '') +
  '</div>';
}

function updateLiveJobDom(job) {
  if (!job) return;
  const route = parseRoute();
  if (route.page === 'game' && route.id === job.gameId) {
    const host = document.getElementById('wizardJobHost');
    if (host) host.innerHTML = renderJobCardHtml(job);
  } else if (route.page === 'setup' && (job.type === 'login' || job.type === 'yt-auth')) {
    const host = document.getElementById('setupJobHost');
    if (host) host.innerHTML = renderJobCardHtml(job);
  }
  const logPre = document.getElementById('jobLogPre');
  if (logPre) logPre.scrollTop = logPre.scrollHeight;
}

window.cancelJob = async function(jobId) {
  try {
    await apiPost('/api/jobs/' + encodeURIComponent(jobId) + '/cancel', {});
    showGlobalAlert('Cancellation requested...', 'warn');
  } catch (err) {
    showGlobalAlert('Cancel failed: ' + err.message, 'err');
  }
};

window.sendJobEnter = async function(jobId) {
  try {
    await apiPost('/api/jobs/' + encodeURIComponent(jobId) + '/stdin', { data: '\\n' });
  } catch (err) {
    showGlobalAlert('Could not signal login process: ' + err.message, 'err');
  }
};

async function fetchState() {
  const s = await apiGet('/api/state');
  appState = Object.assign({}, appState, s);
  updateTopBar();
  render();
}

async function fetchGameDetail(id) {
  const d = await apiGet('/api/games/' + encodeURIComponent(id));
  gameDetailsCache[id] = d;
  return d;
}

window.startQuickDownload = async function(target, headed = false) {
  try {
    showGlobalAlert('');
    const d = await apiPost('/api/games/download', { target, headed });
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    goHash('#/game/' + encodeURIComponent(d.watchId) + '/download');
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  }
};

window.refreshSiteGames = async function() {
  try {
    await apiPost('/api/refresh-site-games', {});
    await fetchState();
    showGlobalAlert('Refreshed games.json from league site.', 'ok');
  } catch (err) {
    showGlobalAlert('Refresh failed: ' + err.message, 'err');
  }
};

function renderDashboard() {
  const games = appState.games || [];
  const siteAvail = appState.availableFromSite || [];

  const localCardsHtml = games.length === 0
    ? '<div class="notice">No local games in <code>downloads/</code> yet. Paste a BlackBear TV URL above or pick a recent game from the league site to begin.</div>'
    : '<div class="games-grid">' + games.map((g) => {
        const chips = [
          { ok: g.steps.download, label: '1 DL' },
          { ok: g.steps.analyze, label: '2 Plan' },
          { ok: g.steps.render, label: '3 Edit' },
          { ok: g.steps.upload, label: '4 YT' },
          { ok: g.steps.analytics, label: '5 Stats' },
          { ok: g.steps.export, label: '6 v1' },
        ].map((c) => '<span class="schip' + (c.ok ? ' done' : '') + '">' + (c.ok ? '&#10003; ' : '') + c.label + '</span>').join('');
        const targetTab = stepToTab(g.nextStep);
        const btnLabel = g.nextStep === 'done' ? 'Open Game' : ('Next: ' + nextStepLabel(g.nextStep) + ' &rarr;');
        const btnCls = g.nextStep === 'done' ? 'sm' : 'sm primary';
        return '<div class="game-card">' +
          '<div class="game-head">' +
            '<div>' +
              '<div class="game-title">' + esc(g.teams) + '</div>' +
              '<div class="sub">' + [g.date, 'Watch #' + g.id, g.ttsGameId ? 'TTS #' + g.ttsGameId : ''].filter(Boolean).join(' · ') + '</div>' +
            '</div>' +
            (g.leagueGameNum ? '<span class="pill ok">League #' + g.leagueGameNum + (g.season ? ' · S' + g.season : '') + '</span>' : '<span class="pill">Unmatched</span>') +
          '</div>' +
          '<div class="step-chips">' + chips + '</div>' +
          '<div class="row-flex" style="justify-content:space-between;margin-top:auto">' +
            '<span class="sub">' + (g.counts.planGoals ? (g.counts.planGoals + ' goals') : '') + (g.files.v1Files?.length ? (' · ' + g.files.v1Files.map((f) => f.filename).join(', ')) : '') + '</span>' +
            '<a class="btn ' + btnCls + '" href="#/game/' + encodeURIComponent(g.id) + '/' + esc(targetTab) + '">' + btnLabel + '</a>' +
          '</div>' +
        '</div>';
      }).join('') + '</div>';

  const siteListHtml = appState.siteGamesError
    ? '<div class="notice warn">Could not load <code>games.json</code> (' + esc(appState.siteGamesError) + '). Offline mode still works. <button type="button" class="sm" onclick="refreshSiteGames()">Retry</button></div>'
    : siteAvail.length === 0
    ? '<div class="sub">No additional recent games with BlackBear TV links found in <code>games.json</code>.</div>'
    : '<div class="games-grid">' + siteAvail.slice(0, 6).map((sg) =>
        '<div class="game-card" style="gap:6px">' +
          '<div class="game-head">' +
            '<div><strong>' + esc(sg.away) + ' @ ' + esc(sg.home) + '</strong><div class="sub">' + esc(sg.date) + ' · Watch #' + sg.blackbearId + '</div></div>' +
            '<span class="pill">Game #' + sg.num + '</span>' +
          '</div>' +
          '<div class="row-flex" style="justify-content:flex-end">' +
            '<button type="button" class="sm accent" onclick="startQuickDownload(\\'' + esc(sg.watchUrl) + '\\', false)">Download &rarr;</button>' +
          '</div>' +
        '</div>'
      ).join('') + '</div>';

  const bbWarning = appState.setup && !appState.setup.blackbearLogin?.ok
    ? '<div class="notice warn" style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span><strong>BlackBear TV not logged in yet.</strong> Sign in once before downloading videos.</span><a class="btn sm accent" href="#/setup">Open Setup &rarr;</a></div>'
    : '';

  document.getElementById('mainView').innerHTML = bbWarning +
    '<div class="card">' +
      '<h2>Start a New Game</h2>' +
      '<div class="sub" style="margin-bottom:10px">Paste a BlackBear TV URL (e.g. <code>https://blackbearsports.tv/watch/110410</code>) or numeric Watch ID.</div>' +
      '<div class="row-flex">' +
        '<input id="newGameInput" type="text" placeholder="https://blackbearsports.tv/watch/..." style="flex:1;min-width:260px" />' +
        '<label class="chk"><input type="checkbox" id="chkNewHeaded" /> Show browser</label>' +
        '<button type="button" class="primary" id="btnStartNewDl">Download Game &rarr;</button>' +
      '</div>' +
    '</div>' +
    '<div class="card">' +
      '<div class="row-flex" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">Your Local Games</h2><span class="sub">' + games.length + ' game(s) in downloads/</span></div>' +
      localCardsHtml +
    '</div>' +
    '<div class="card">' +
      '<div class="row-flex" style="justify-content:space-between;margin-bottom:10px"><div><h2 style="margin:0">Ready on League Site (games.json)</h2><div class="sub">Recent Season games with a BlackBear ID not yet downloaded</div></div><button type="button" class="sm" onclick="refreshSiteGames()">Refresh games.json</button></div>' +
      siteListHtml +
    '</div>';

  document.getElementById('btnStartNewDl').addEventListener('click', () => {
    const val = document.getElementById('newGameInput').value.trim();
    const headed = document.getElementById('chkNewHeaded').checked;
    if (!val) { showGlobalAlert('Enter a BlackBear TV URL or Watch ID.', 'err'); return; }
    startQuickDownload(val, headed);
  });
}

function renderGameStepBody(detail, step) {
  const g = detail.summary;
  const plan = detail.plan;
  const meta = detail.meta || {};
  const id = g.id;
  const busy = Boolean(appState.activeJob && appState.activeJob.status === 'running');

  if (step === 'download') {
    const summaryRows = (meta.scoringSummary || []).map((s, i) =>
      '<tr><td>' + (i + 1) + '</td><td>P' + esc(s.period || '?') + '</td><td>' + esc(s.team || '') + '</td><td>' + esc((s.jersey ? '#' + s.jersey + ' ' : '') + (s.scorer || 'Unknown')) + '</td></tr>'
    ).join('');
    return '<div class="card">' +
      '<h3>Step 1: Download Raw Game Video</h3>' +
      '<div class="sub" style="margin-bottom:12px">Sniffs the HLS stream from BlackBear TV, skips pre-roll ads, and saves <code>downloads/' + esc(id) + '.mp4</code> + <code>.meta.json</code>.</div>' +
      '<div class="row-flex" style="margin-bottom:12px">' +
        '<input id="dlUrlInput" type="text" value="' + esc(meta.watchUrl || ('https://blackbearsports.tv/watch/' + id)) + '" style="flex:1;min-width:260px" />' +
        '<label class="chk"><input type="checkbox" id="chkDlHeaded" /> Show browser (--headed)</label>' +
        '<button type="button" class="' + (g.files.raw.exists ? '' : 'primary') + '" onclick="runDownloadStep(\\'' + esc(id) + '\\')" ' + (busy ? 'disabled' : '') + '>' + (g.files.raw.exists ? 'Re-download Raw Video' : 'Start Download') + '</button>' +
      '</div>' +
      '<div class="grid-3">' +
        '<div class="stat-box"><div class="stat-k">Raw Video</div><div class="stat-v">' + (g.files.raw.exists ? (g.files.raw.sizeMb + ' MB') : 'Not downloaded') + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Game Info (.meta.json)</div><div class="stat-v">' + (g.files.meta ? esc(g.date || 'Detected') : 'Pending') + '</div><div class="sub">' + esc(meta.location || '') + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Scorecard Goals</div><div class="stat-v">' + ((meta.scoringSummary || []).length || 0) + ' goal(s)</div></div>' +
      '</div>' +
      (summaryRows ? '<details style="margin-top:12px"><summary class="sub" style="cursor:pointer">Detected Scoring Summary</summary><table><thead><tr><th>#</th><th>Per</th><th>Team</th><th>Scorer</th></tr></thead><tbody>' + summaryRows + '</tbody></table></details>' : '') +
      '<div class="row-flex" style="justify-content:flex-end;margin-top:14px">' +
        (g.files.raw.exists ? '<a class="btn primary" href="#/game/' + encodeURIComponent(id) + '/process">Next: Process &amp; Cut Video &rarr;</a>' : '') +
      '</div>' +
    '</div>';
  }

  if (step === 'process') {
    const segRows = (plan?.segments || []).map((s, i) =>
      '<tr><td>Period ' + (i + 1) + '</td><td>' + esc(formatSecClient(s.start)) + '</td><td>' + esc(formatSecClient(s.end)) + '</td><td>' + esc(formatSecClient(Math.max(0, s.end - s.start))) + '</td></tr>'
    ).join('');
    return '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>A. Analyze Periods &amp; Goal Cuts</h3>' +
        '<div class="sub" style="margin-bottom:10px">Detects period starts/ends and goal timestamps into <code>' + esc(id) + '.plan.json</code>.</div>' +
        '<div class="grid-2">' +
          '<div class="field"><label>Crossfade (sec)</label><input id="procTransition" type="number" step="0.5" min="0" value="' + esc(plan?.transitionSec ?? 1) + '" /></div>' +
          '<div class="field"><label>End Blur (sec)</label><input id="procEndBlur" type="number" step="0.5" min="0" value="' + esc(plan?.endBlurSec ?? 1.5) + '" /></div>' +
          '<div class="field"><label>Handshake Trim (sec)</label><input id="procPostGame" type="number" step="5" min="0" value="60" /></div>' +
          '<div class="field"><label>Chapter Lead (sec)</label><input id="procChapLead" type="number" step="1" min="0" value="5" /></div>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<label class="chk"><input type="checkbox" id="chkForceFallback" /> Force AI fallback (no scoreboard)</label>' +
          '<button type="button" class="' + (plan ? '' : 'primary') + '" onclick="runAnalyzeStep(\\'' + esc(id) + '\\')" ' + (!g.files.raw.exists || busy ? 'disabled' : '') + '>' + (plan ? 'Re-analyze Video' : 'Analyze Video') + '</button>' +
        '</div>' +
        (segRows ? '<table style="margin-top:12px"><thead><tr><th>Segment</th><th>Start</th><th>End</th><th>Length</th></tr></thead><tbody>' + segRows + '</tbody></table><div class="sub" style="margin-top:6px">Detected goals: ' + ((plan?.goals || []).length) + '</div>' : '<div class="notice" style="margin-top:12px">Run Analyze Video first to generate cut points.</div>') +
      '</div>' +
      '<div class="card">' +
        '<h3>B. Review Cuts &amp; Render Edited Video</h3>' +
        '<div class="sub" style="margin-bottom:12px">Verify or adjust period cut points in the video scrubber before rendering <code>' + esc(id) + '.edited.mp4</code>.</div>' +
        '<div style="margin-bottom:14px">' +
          '<a class="btn accent" href="/game/' + encodeURIComponent(id) + '/review-cuts" style="' + (!g.files.raw.exists || !plan ? 'pointer-events:none;opacity:0.45' : '') + '">Open Visual Cut &amp; Goal Review UI &rarr;</a>' +
        '</div>' +
        '<div class="field"><label>Render Quality / Upscale</label><select id="selUpscale"><option value="">Original resolution (faster)</option><option value="1080p">Upscale 1080p</option><option value="1440p">Upscale 1440p (recommended for 720p streams)</option><option value="4k">Upscale 4K</option></select></div>' +
        '<div class="row-flex" style="justify-content:space-between;margin-top:10px">' +
          '<span class="sub">' + (g.files.edited.exists ? ('Edited video ready (' + g.files.edited.sizeMb + ' MB)') : 'Edited video not rendered yet') + '</span>' +
          '<button type="button" class="' + (plan && !g.files.edited.exists ? 'primary' : 'accent') + '" onclick="runRenderStep(\\'' + esc(id) + '\\')" ' + (!g.files.raw.exists || !plan || busy ? 'disabled' : '') + '>' + (g.files.edited.exists ? 'Re-render Edited Video' : 'Render Edited Video') + '</button>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:flex-end;gap:8px;margin-top:18px">' +
          (plan ? '<a class="btn" href="#/game/' + encodeURIComponent(id) + '/analytics">Skip to Goal Analytics &rarr;</a>' : '') +
          (g.files.edited.exists ? '<a class="btn primary" href="#/game/' + encodeURIComponent(id) + '/upload">Next: Upload to YouTube &rarr;</a>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  if (step === 'upload') {
    const vidKind = g.files.edited.exists ? 'edited' : g.files.raw.exists ? 'raw' : '';
    const ytAuthOk = Boolean(appState.setup?.youtubeClient?.ok && appState.setup?.youtubeToken?.ok);
    const chaps = detail.chapters || [];
    const chapButtons = chaps.map((c) =>
      '<button type="button" class="chap-pill" onclick="seekPreviewPlayer(\\'' + esc(c.time) + '\\')">' + esc(c.time + ' ' + c.label) + '</button>'
    ).join('');

    return '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>Video Preview (' + (vidKind === 'edited' ? 'Edited' : vidKind === 'raw' ? 'Raw' : 'Missing') + ')</h3>' +
        (vidKind
          ? '<video class="preview" id="uploadPreviewVid" controls preload="metadata" src="/api/games/' + encodeURIComponent(id) + '/video?kind=' + vidKind + '"></video>' +
            (chapButtons ? '<div class="sub" style="margin-top:8px">Click a chapter to jump:</div><div class="chap-pills">' + chapButtons + '</div>' : '')
          : '<div class="notice warn">No video file found on disk yet. Complete Step 1 or Step 2 first.</div>') +
      '</div>' +
      '<div class="card">' +
        '<h3>Step 3: Upload to YouTube</h3>' +
        (g.youtubeUrl
          ? '<div class="notice ok">Uploaded to YouTube: <a href="' + esc(g.youtubeUrl) + '" target="_blank" rel="noopener"><strong>' + esc(g.youtubeUrl) + '</strong></a></div>'
          : '') +
        (!ytAuthOk
          ? '<div class="notice warn">YouTube OAuth is not authorized yet. <a href="#/setup">Configure YouTube in Setup &rarr;</a></div>'
          : '') +
        '<div class="field"><label>YouTube Title</label><input id="ytTitle" type="text" value="' + esc(detail.suggestedTitle || '') + '" /></div>' +
        '<div class="field"><label>Privacy</label><select id="ytPrivacy"><option value="unlisted" selected>unlisted (recommended for review)</option><option value="public">public</option><option value="private">private</option></select></div>' +
        '<div class="field"><label>Extra Description (above chapters)</label><input id="ytExtraDesc" type="text" placeholder="Optional note above timestamps..." /></div>' +
        '<div class="field"><label>YouTube Chapters (.chapters.txt)</label><textarea id="ytChaptersText" rows="7">' + esc(detail.chaptersText || '') + '</textarea></div>' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<button type="button" onclick="saveChaptersOnly(\\'' + esc(id) + '\\')">Save Chapters</button>' +
          '<button type="button" class="primary" onclick="runUploadStep(\\'' + esc(id) + '\\')" ' + (!vidKind || !ytAuthOk || busy ? 'disabled' : '') + '>' + (g.youtubeUrl ? 'Upload New Copy to YouTube' : 'Upload to YouTube') + '</button>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:flex-end;margin-top:14px">' +
          '<a class="btn ' + (g.youtubeUrl ? 'primary' : '') + '" href="#/game/' + encodeURIComponent(id) + '/analytics">Next: Goal Analytics &rarr;</a>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  if (step === 'analytics') {
    const canOpenValidator = Boolean(plan && (g.files.raw.exists || g.files.edited.exists));
    const aiProviders = (appState.setup?.aiConfig?.providers || []).filter((p) => p.enabled && p.hasKey);
    return '<div class="card">' +
      '<h3>Step 4: Goal Analytics, Shot Pins &amp; Heatmap</h3>' +
      '<div class="sub" style="margin-bottom:14px">Tag shooter release spots, passes, assists, and rink calibration (works offline manually or AI-assisted).</div>' +
      '<div class="grid-3" style="margin-bottom:16px">' +
        '<div class="stat-box"><div class="stat-k">Plan Goals</div><div class="stat-v">' + g.counts.planGoals + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Annotated Frames</div><div class="stat-v">' + g.counts.annotatedGoals + ' / ' + g.counts.planGoals + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Saved Analytics Goals</div><div class="stat-v">' + g.counts.analyzedGoals + ' (' + g.counts.verifiedGoals + ' verified)</div></div>' +
        '<div class="stat-box"><div class="stat-k">AI Status</div><div class="stat-v" style="font-size:14px">' + (aiProviders.length > 0 ? esc(aiProviders.map((p) => p.provider).join(', ')) : 'Manual mode (offline)') + '</div></div>' +
      '</div>' +
      (!canOpenValidator ? '<div class="notice warn">Complete Step 1 (download) and Step 2 Analyze (<code>.plan.json</code>) before opening the Goal Validator.</div>' : '') +
      '<div class="row-flex" style="gap:10px">' +
        '<a class="btn primary" href="/game/' + encodeURIComponent(id) + '/analytics/" style="' + (canOpenValidator ? '' : 'pointer-events:none;opacity:0.45') + '">Open Goal Validator &amp; Rink Calibration &rarr;</a>' +
        (g.files.analyticsHtml ? '<a class="btn accent" href="/game/' + encodeURIComponent(id) + '/report" target="_blank" rel="noopener">Open Interactive Heatmap Report &#8599;</a>' : '') +
        '<a class="btn" href="#/game/' + encodeURIComponent(id) + '/export" style="margin-left:auto">Next: Export v1 JSON &rarr;</a>' +
      '</div>' +
    '</div>';
  }

  // Step 5: Export analytics-v1
  const awayOpt = g.away || 'Away';
  const homeOpt = g.home || 'Home';
  const defTeam = appState.setup?.envFile?.teamName || '';
  const v1Rows = (g.files.v1Files || []).map((f) =>
    '<tr><td><code>' + esc(f.filename) + '</code></td><td>' + esc(f.team) + '</td><td>' + f.verifiedCount + ' / ' + f.goalCount + ' verified</td>' +
    '<td><a class="btn sm accent" href="/api/games/' + encodeURIComponent(id) + '/v1/' + encodeURIComponent(f.filename) + '">Download JSON</a></td></tr>'
  ).join('');

  const matchNotice = g.leagueGameNum
    ? '<div class="notice ok">Matched in <code>games.json</code>: <strong>Game #' + g.leagueGameNum + '</strong>' + (g.season ? ' (Season ' + g.season + ')' : '') + ' — <strong>' + esc(awayOpt) + '</strong> @ <strong>' + esc(homeOpt) + '</strong>.</div>'
    : '<div class="notice warn">Not matched automatically in <code>games.json</code> (ttsGameId ' + esc(g.ttsGameId || 'none') + ' / blackbearId ' + esc(g.blackbearId || 'none') + '). Enter a <strong>Game # override</strong> below before exporting.</div>';

  return '<div class="card">' +
    '<h3>Step 5: Export Schema-Validated analytics-v1 JSON</h3>' +
    '<div class="sub" style="margin-bottom:12px">Validates against <code>analytics-v1.schema.json</code> and names the file <code>&lt;num&gt;-&lt;slug&gt;.json</code> for the league site repo.</div>' +
    matchNotice +
    (!g.files.analyticsJson ? '<div class="notice warn">No <code>' + esc(id) + '.analytics.json</code> found yet. Tag shot pins in <a href="#/game/' + encodeURIComponent(id) + '/analytics">Step 4</a> first, or click Export in the Validator UI.</div>' : '') +
    '<div class="grid-2">' +
      '<div class="field"><label>League Game # Override (optional)</label><input id="expGameNum" type="number" min="1" placeholder="' + (g.leagueGameNum ? ('Auto #' + g.leagueGameNum) : 'Required if unmatched') + '" /></div>' +
      '<div class="field"><label>Submitting Team / League</label><select id="expTeam">' +
        '<option value="' + esc(awayOpt) + '"' + (defTeam === awayOpt ? ' selected' : '') + '>Team: ' + esc(awayOpt) + '</option>' +
        '<option value="' + esc(homeOpt) + '"' + (defTeam === homeOpt ? ' selected' : '') + '>Team: ' + esc(homeOpt) + '</option>' +
        '<option value="league">League (official)</option>' +
      '</select></div>' +
      '<div class="field"><label>YouTube URL (optional)</label><input id="expYoutubeUrl" type="text" value="' + esc(g.youtubeUrl || '') + '" placeholder="https://www.youtube.com/watch?v=..." /></div>' +
      '<div class="field" style="display:flex;align-items:flex-end"><label class="chk"><input type="checkbox" id="expVerified" checked /> Mark goals verified: true</label></div>' +
    '</div>' +
    '<div class="row-flex" style="justify-content:space-between;margin-top:6px">' +
      '<a class="btn" href="#/game/' + encodeURIComponent(id) + '/analytics">&larr; Back to Goal Analytics</a>' +
      '<button type="button" class="primary" onclick="runExportV1Step(\\'' + esc(id) + '\\')" ' + (!g.files.analyticsJson ? 'disabled' : '') + '>Validate &amp; Export v1 JSON</button>' +
    '</div>' +
    '<div id="exportResultHost" style="margin-top:12px"></div>' +
    (v1Rows ? '<h3 style="margin-top:18px">Exported Files in downloads/</h3><table><thead><tr><th>File</th><th>Submitted By</th><th>Goals</th><th></th></tr></thead><tbody>' + v1Rows + '</tbody></table>' : '') +
  '</div>';
}

function formatSecClient(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + p(m) + ':' + p(r) : p(m) + ':' + p(r);
}

window.seekPreviewPlayer = function(ts) {
  const vid = document.getElementById('uploadPreviewVid');
  if (!vid) return;
  const parts = String(ts || '').split(':').map(Number);
  const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts.length === 2 ? parts[0] * 60 + parts[1] : 0;
  vid.currentTime = Math.max(0, sec);
  vid.play().catch(() => {});
};

window.runDownloadStep = async function(id) {
  try {
    showGlobalAlert('');
    const target = document.getElementById('dlUrlInput').value.trim() || id;
    const headed = document.getElementById('chkDlHeaded').checked;
    const d = await apiPost('/api/games/download', { target, headed });
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    updateLiveJobDom(d.job);
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runAnalyzeStep = async function(id) {
  try {
    showGlobalAlert('');
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/analyze', {
      transitionSec: Number(document.getElementById('procTransition').value),
      endBlurSec: Number(document.getElementById('procEndBlur').value),
      postGameSec: Number(document.getElementById('procPostGame').value),
      chapterLeadSec: Number(document.getElementById('procChapLead').value),
      forceFallback: document.getElementById('chkForceFallback').checked,
    });
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runRenderStep = async function(id) {
  try {
    showGlobalAlert('');
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/render', {
      upscale: document.getElementById('selUpscale').value || null,
      transitionSec: Number(document.getElementById('procTransition').value),
      endBlurSec: Number(document.getElementById('procEndBlur').value),
      chapterLeadSec: Number(document.getElementById('procChapLead').value),
    });
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.saveChaptersOnly = async function(id) {
  try {
    showGlobalAlert('');
    const text = document.getElementById('ytChaptersText').value;
    await apiPost('/api/games/' + encodeURIComponent(id) + '/chapters', { chaptersText: text });
    delete gameDetailsCache[id];
    showGlobalAlert('Saved chapters to ' + id + '.chapters.txt', 'ok');
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runUploadStep = async function(id) {
  try {
    showGlobalAlert('');
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/upload', {
      title: document.getElementById('ytTitle').value.trim(),
      privacy: document.getElementById('ytPrivacy').value,
      extraDescription: document.getElementById('ytExtraDesc').value.trim(),
      chaptersText: document.getElementById('ytChaptersText').value,
    });
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runExportV1Step = async function(id) {
  const host = document.getElementById('exportResultHost');
  try {
    showGlobalAlert('');
    const rawNum = document.getElementById('expGameNum').value.trim();
    const res = await apiPost('/api/games/' + encodeURIComponent(id) + '/export-v1', {
      gameNum: rawNum ? Number(rawNum) : null,
      submittedByTeam: document.getElementById('expTeam').value,
      youtubeUrl: document.getElementById('expYoutubeUrl').value.trim(),
      forceVerified: document.getElementById('expVerified').checked,
    });
    delete gameDetailsCache[id];
    await fetchState();
    const warnHtml = res.warnings && res.warnings.length ? ('<div class="sub" style="margin-top:4px">Warnings: ' + esc(res.warnings.join(' | ')) + '</div>') : '';
    const hostAfter = document.getElementById('exportResultHost');
    if (hostAfter) {
      hostAfter.innerHTML = '<div class="notice ok">' +
        '<div><strong>Exported <code>' + esc(res.filename) + '</code></strong> (' + (res.data?.goals?.length || 0) + ' goals)</div>' +
        '<div style="margin-top:4px">Site repo path: <code>' + esc(res.repoDest) + '</code></div>' +
        warnHtml +
        '<div style="margin-top:10px"><a class="btn sm primary" href="/api/games/' + encodeURIComponent(id) + '/v1/' + encodeURIComponent(res.filename) + '">Download ' + esc(res.filename) + '</a></div>' +
      '</div>';
    }
  } catch (err) {
    if (host) host.innerHTML = '<div class="notice err">' + esc(err.message) + '</div>';
    else showGlobalAlert(err.message, 'err');
  }
};

async function renderGameWizard(id, step) {
  const view = document.getElementById('mainView');
  let detail = gameDetailsCache[id];
  if (!detail) {
    view.innerHTML = '<div class="card"><div class="sub">Loading game #' + esc(id) + '...</div></div>';
    try {
      detail = await fetchGameDetail(id);
    } catch (err) {
      view.innerHTML = '<div class="notice err">Could not load game ' + esc(id) + ': ' + esc(err.message) + ' <a href="#/">Back to Dashboard</a></div>';
      return;
    }
  }

  const g = detail.summary;
  const activeStep = ['download', 'process', 'upload', 'analytics', 'export'].includes(step) ? step : stepToTab(g.nextStep);
  activeStepTab = activeStep;
  const stepDefs = [
    { key: 'download', n: 1, label: 'Download', done: g.steps.download },
    { key: 'process', n: 2, label: 'Process & Cut', done: g.steps.render },
    { key: 'upload', n: 3, label: 'Upload', done: g.steps.upload },
    { key: 'analytics', n: 4, label: 'Goal Analytics', done: g.steps.analytics },
    { key: 'export', n: 5, label: 'Export v1', done: g.steps.export },
  ];

  const stepperHtml = '<div class="stepper">' + stepDefs.map((s) =>
    '<a class="step-tab' + (s.key === activeStep ? ' active' : '') + (s.done ? ' done' : '') + '" href="#/game/' + encodeURIComponent(id) + '/' + s.key + '" style="text-decoration:none">' +
      '<span class="step-num">' + (s.done ? '&#10003;' : s.n) + '</span>' +
      '<span>' + esc(s.label) + '</span>' +
    '</a>'
  ).join('') + '</div>';

  const jobHtml = renderJobCardHtml(findJobForGame(id));

  view.innerHTML = '<div class="row-flex" style="justify-content:space-between;margin-bottom:12px">' +
      '<div class="row-flex" style="gap:10px">' +
        '<a class="btn sm" href="#/">&larr; All Games</a>' +
        '<div><h2 style="margin:0">' + esc(g.teams) + '</h2><div class="sub">' + [g.date, 'Watch #' + g.id, g.ttsGameId ? 'TTS #' + g.ttsGameId : ''].filter(Boolean).join(' · ') + '</div></div>' +
      '</div>' +
      (g.leagueGameNum ? '<span class="pill ok">League #' + g.leagueGameNum + (g.season ? ' (S' + g.season + ')' : '') + '</span>' : '') +
    '</div>' +
    stepperHtml +
    '<div id="wizardJobHost">' + jobHtml + '</div>' +
    renderGameStepBody(detail, activeStep);
}

function renderSetup() {
  const s = appState.setup || {};
  const deps = s.dependencies || {};
  const depRows = [
    { name: 'Node.js', ok: true, detail: s.nodeVersion },
    { name: 'ffmpeg', ok: deps.ffmpeg?.ok, detail: deps.ffmpeg?.path || 'Install: winget install Gyan.FFmpeg' },
    { name: 'ffprobe', ok: deps.ffprobe?.ok, detail: deps.ffprobe?.path || 'Included with FFmpeg' },
    { name: 'yt-dlp', ok: deps.ytDlp?.ok, detail: deps.ytDlp?.path || 'Install: winget install yt-dlp.yt-dlp' },
    { name: 'Playwright Chromium', ok: deps.chromium?.ok, detail: deps.chromium?.path || 'Run: npx playwright install chromium' },
  ].map((d) =>
    '<tr><td><strong>' + esc(d.name) + '</strong></td><td><span class="pill ' + (d.ok ? 'ok' : 'err') + '">' + (d.ok ? 'OK' : 'MISSING') + '</span></td><td class="sub">' + esc(d.detail) + '</td></tr>'
  ).join('');

  const curTeam = s.envFile?.teamName || '';
  const teamOpts = ['<option value="">(none selected)</option>'].concat(
    (appState.teams || []).map((t) => '<option value="' + esc(t) + '"' + (t === curTeam ? ' selected' : '') + '>' + esc(t) + '</option>')
  ).join('');

  const providerDefs = [
    { key: 'google_ai_studio', label: 'Google AI Studio (Gemini)', hint: 'AIza...' },
    { key: 'openrouter', label: 'OpenRouter', hint: 'sk-or-...' },
    { key: 'z.ai', label: 'Z.ai (GLM)', hint: 'API key' },
  ];
  const aiMap = {};
  for (const p of (s.aiConfig?.providers || [])) aiMap[p.provider] = p;
  const aiRows = providerDefs.map((pd) => {
    const cur = aiMap[pd.key];
    return '<tr>' +
      '<td><strong>' + esc(pd.label) + '</strong><div class="sub">' + (cur ? ('Current: ' + esc(cur.maskedKey)) : 'Not configured') + '</div></td>' +
      '<td><label class="chk"><input type="checkbox" id="aiEn_' + esc(pd.key) + '"' + (cur ? (cur.enabled ? ' checked' : '') : ' checked') + ' /> Enabled</label></td>' +
      '<td><input type="password" id="aiKey_' + esc(pd.key) + '" placeholder="' + (cur ? 'Leave blank to keep existing key' : pd.hint) + '" /></td>' +
    '</tr>';
  }).join('');

  const busy = Boolean(appState.activeJob && appState.activeJob.status === 'running');
  const setupJob = findJobForSetup();

  document.getElementById('mainView').innerHTML =
    '<div id="setupJobHost">' + renderJobCardHtml(setupJob) + '</div>' +
    '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>League &amp; Team Config (.env)</h3>' +
        '<div class="field"><label>Your Team (default for analytics-v1 exports)</label><select id="setupTeamSel">' + teamOpts + '</select></div>' +
        '<div class="field"><label>League Website URL (SITE_URL)</label><input id="setupSiteUrl" type="text" value="' + esc(s.envFile?.siteUrl || appState.siteUrl || '') + '" placeholder="https://foundry-league-jsa.pages.dev/" /></div>' +
        '<button type="button" class="primary" onclick="saveSetupEnv()">Save .env Config</button>' +
      '</div>' +
      '<div class="card">' +
        '<h3>BlackBear TV &amp; YouTube Logins</h3>' +
        '<div class="row-flex" style="justify-content:space-between;margin-bottom:10px">' +
          '<div><strong>BlackBear TV</strong> <span class="pill ' + (s.blackbearLogin?.ok ? 'ok' : 'warn') + '">' + (s.blackbearLogin?.ok ? 'Signed in' : 'Not logged in') + '</span></div>' +
          '<button type="button" class="accent sm" onclick="startBbLogin()" ' + (busy ? 'disabled' : '') + '>' + (s.blackbearLogin?.ok ? 'Re-login BlackBear' : 'Open BlackBear Login') + '</button>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:space-between;margin-bottom:10px">' +
          '<div><strong>YouTube OAuth</strong> <span class="pill ' + (s.youtubeClient?.ok ? 'ok' : 'warn') + '">Client: ' + (s.youtubeClient?.ok ? 'OK' : 'Missing') + '</span> <span class="pill ' + (s.youtubeToken?.ok ? 'ok' : 'warn') + '">Token: ' + (s.youtubeToken?.ok ? 'OK' : 'Missing') + '</span></div>' +
          '<button type="button" class="accent sm" onclick="startYtAuth()" ' + (!s.youtubeClient?.ok || busy ? 'disabled' : '') + '>' + (s.youtubeToken?.ok ? 'Re-auth YouTube' : 'Authorize YouTube') + '</button>' +
        '</div>' +
        '<div class="field"><label>Google Desktop OAuth JSON Path (to install .auth/youtube-client.json)</label>' +
          '<div class="row-flex"><input id="ytClientPath" type="text" placeholder="C:\\\\Users\\\\...\\\\client_secret_xxx.json" style="flex:1" /><button type="button" class="sm" onclick="saveYtClientPath()">Install Client JSON</button></div>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="card">' +
      '<h3>AI Vision Providers (.auth/ai.json — optional)</h3>' +
      '<div class="sub" style="margin-bottom:8px">Manual Goal Validator &amp; Cut Review work 100% offline without AI keys.</div>' +
      '<table><thead><tr><th>Provider</th><th>State</th><th>New API Key</th></tr></thead><tbody>' + aiRows + '</tbody></table>' +
      '<div class="row-flex" style="justify-content:flex-end;margin-top:12px"><button type="button" class="primary" onclick="saveSetupAi()">Save AI Keys</button></div>' +
    '</div>' +
    '<div class="card">' +
      '<h3>Installed Dependencies</h3>' +
      '<table><thead><tr><th>Tool</th><th>Status</th><th>Path / Install</th></tr></thead><tbody>' + depRows + '</tbody></table>' +
    '</div>';
}

window.saveSetupEnv = async function() {
  try {
    await apiPost('/api/setup/env', {
      teamName: document.getElementById('setupTeamSel').value,
      siteUrl: document.getElementById('setupSiteUrl').value.trim(),
    });
    await fetchState();
    showGlobalAlert('Saved TEAM_NAME & SITE_URL to .env.', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.saveSetupAi = async function() {
  try {
    const updates = {};
    for (const key of ['google_ai_studio', 'openrouter', 'z.ai']) {
      const apiKey = document.getElementById('aiKey_' + key).value.trim();
      const enabled = document.getElementById('aiEn_' + key).checked;
      updates[key] = Object.assign({ enabled }, apiKey ? { apiKey } : {});
    }
    await apiPost('/api/setup/ai', { providers: updates });
    await fetchState();
    showGlobalAlert('Updated AI providers in .auth/ai.json.', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.saveYtClientPath = async function() {
  try {
    const p = document.getElementById('ytClientPath').value.trim();
    if (!p) { showGlobalAlert('Paste the path to your downloaded Google OAuth JSON.', 'err'); return; }
    await apiPost('/api/setup/youtube-client', { sourcePath: p });
    await fetchState();
    showGlobalAlert('Saved .auth/youtube-client.json! Click "Authorize YouTube" next.', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.startBbLogin = async function() {
  try {
    const d = await apiPost('/api/setup/login', {});
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.startYtAuth = async function() {
  try {
    const d = await apiPost('/api/setup/yt-auth', {});
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

function render() {
  updateTopBar();
  const route = parseRoute();
  if (route.page === 'setup') renderSetup();
  else if (route.page === 'game') renderGameWizard(route.id, route.step);
  else renderDashboard();
}

function connectSse() {
  const es = new EventSource('/api/events');
  es.onopen = () => { sseConnected = true; updateTopBar(); };
  es.onerror = () => { sseConnected = false; updateTopBar(); };
  es.addEventListener('state', (e) => {
    try {
      const data = JSON.parse(e.data);
      appState = Object.assign({}, appState, data);
      updateTopBar();
    } catch {}
  });
  es.addEventListener('job-started', (e) => {
    try {
      appState.activeJob = JSON.parse(e.data);
      updateTopBar();
      updateLiveJobDom(appState.activeJob);
    } catch {}
  });
  es.addEventListener('job-progress', (e) => {
    try {
      const p = JSON.parse(e.data);
      if (appState.activeJob && appState.activeJob.id === p.jobId) {
        appState.activeJob = Object.assign({}, appState.activeJob, p);
        updateTopBar();
        updateLiveJobDom(appState.activeJob);
      }
    } catch {}
  });
  es.addEventListener('job-log', (e) => {
    try {
      const entry = JSON.parse(e.data);
      if (appState.activeJob && appState.activeJob.id === entry.jobId) {
        if (!Array.isArray(appState.activeJob.logs)) appState.activeJob.logs = [];
        appState.activeJob.logs.push(entry.line);
        if (appState.activeJob.logs.length > 400) appState.activeJob.logs.shift();
        updateLiveJobDom(appState.activeJob);
      }
    } catch {}
  });
  es.addEventListener('job-finished', async (e) => {
    try {
      const finished = JSON.parse(e.data);
      appState.activeJob = null;
      appState.recentJobs = [finished].concat((appState.recentJobs || []).filter((j) => j.id !== finished.id)).slice(0, 10);
      if (finished.gameId) delete gameDetailsCache[finished.gameId];
      if (finished.status === 'succeeded') showGlobalAlert(finished.label + ' completed!', 'ok');
      else if (finished.status === 'failed') showGlobalAlert(finished.label + ' failed: ' + (finished.error || 'see logs'), 'err');
      else if (finished.status === 'cancelled') showGlobalAlert(finished.label + ' cancelled.', 'warn');
      await fetchState();
    } catch {}
  });
}

document.getElementById('btnRefreshAll').addEventListener('click', () => {
  Object.keys(gameDetailsCache).forEach((k) => delete gameDetailsCache[k]);
  fetchState().catch((err) => showGlobalAlert(err.message, 'err'));
});
document.getElementById('btnShutdown').addEventListener('click', async () => {
  try { await apiPost('/api/shutdown', {}); } catch {}
  document.getElementById('doneOverlay').style.display = 'grid';
});

window.addEventListener('hashchange', render);
connectSse();
render();
</script>
</body>
</html>`;
}
