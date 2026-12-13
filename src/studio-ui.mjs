export function buildStudioHtml(initialState = {}) {
  const safeJson = JSON.stringify(initialState).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Foundry Hockey Studio</title>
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
    --accent-on: #ffffff;

    --primary-bg: #ededed;
    --primary-hover: #ffffff;
    --primary-text: #141415;

    --ok: #4cc38a;
    --ok-soft: rgba(76, 195, 138, 0.14);
    --warn: #e5a93c;
    --warn-soft: rgba(229, 169, 60, 0.12);
    --err: #e5484d;
    --err-soft: rgba(229, 72, 77, 0.12);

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
    --accent-on: #ffffff;

    --primary-bg: #171717;
    --primary-hover: #2e2e30;
    --primary-text: #ffffff;

    --ok: #16a34a;
    --ok-soft: rgba(22, 163, 74, 0.10);
    --warn: #b45309;
    --warn-soft: rgba(180, 83, 9, 0.10);
    --err: #dc2626;
    --err-soft: rgba(220, 38, 38, 0.10);

    --overlay-bg: rgba(250, 250, 250, 0.94);
  }

  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: var(--font);
    font-size: 14px;
    font-weight: 400;
    line-height: 1.5;
    background: var(--bg);
    color: var(--text);
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { font-family: var(--mono); font-size: 12px; background: var(--raised); padding: 2px 6px; border-radius: 4px; border: 1px solid var(--hairline); }
  .num, .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .topbar {
    border-bottom: 1px solid var(--hairline);
    background: var(--card);
  }
  .topbar-inner {
    max-width: 1440px;
    margin: 0 auto;
    padding: 0 24px;
    min-height: 56px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }
  .brand-mark { color: var(--accent); flex-shrink: 0; }
  .nav-links { display: flex; align-items: center; gap: 4px; }
  .nav-btn {
    display: inline-flex;
    align-items: center;
    height: 32px;
    padding: 0 12px;
    border-radius: 8px;
    font-size: 14px;
    font-weight: 500;
    color: var(--muted);
    text-decoration: none;
    transition: color 150ms var(--ease), background-color 150ms var(--ease);
  }
  .nav-btn:hover { color: var(--text); background: var(--raised); text-decoration: none; }
  .nav-btn.active { color: var(--text); background: var(--raised); }

  .nav-right { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .status-meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px;
    height: 32px;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); display: inline-block; flex-shrink: 0; }
  .dot.off { background: var(--warn); }
  .dot.err { background: var(--err); }

  .wrap { max-width: 1440px; margin: 0 auto; padding: 24px 24px 64px; }
  .section { margin-bottom: 32px; }
  .section:last-child { margin-bottom: 0; }
  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
  }
  h1, h2 { margin: 0; font-size: 20px; font-weight: 500; line-height: 1.25; color: var(--text); }
  h3 { margin: 0 0 8px; font-size: 15px; font-weight: 500; line-height: 1.3; color: var(--text); }
  .sub { font-size: 13px; color: var(--muted); }
  .meta-line { font-family: var(--mono); font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }

  .card {
    background: var(--card);
    border: 1px solid var(--hairline);
    border-radius: 12px;
    padding: 20px;
    margin-bottom: 20px;
    box-shadow: var(--card-shadow);
  }
  .card-flush { padding: 0; overflow: hidden; }
  .row-flex { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; align-items: start; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  @media (max-width: 1024px) { .grid-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 860px) { .grid-2, .grid-3, .grid-4 { grid-template-columns: 1fr; } }

  input, select, textarea {
    width: 100%;
    min-height: 36px;
    background: var(--deep);
    color: var(--text);
    border: 1px solid var(--hairline-strong);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 13px;
    font-family: var(--font);
    transition: border-color 150ms var(--ease), background-color 150ms var(--ease);
  }
  textarea { min-height: 140px; resize: vertical; font-family: var(--mono); font-size: 12px; line-height: 1.5; }
  .field { margin-bottom: 16px; }
  .field label { display: block; font-size: 12px; font-weight: 500; color: var(--text-2); margin-bottom: 4px; }
  label.chk { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-2); cursor: pointer; }
  label.chk input { width: auto; min-height: 0; }

  button, a.btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 36px;
    padding: 0 16px;
    border-radius: 8px;
    background: var(--raised);
    color: var(--text);
    border: 1px solid var(--hairline-strong);
    box-shadow: var(--btn-inset);
    font-family: var(--font);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    text-decoration: none;
    white-space: nowrap;
    transition: color 150ms var(--ease), background-color 150ms var(--ease), border-color 150ms var(--ease), transform 150ms var(--ease);
  }
  button svg, a.btn svg { width: 16px; height: 16px; flex-shrink: 0; color: var(--text-2); }
  button:hover:not(:disabled), a.btn:hover { background: var(--raised-hover); text-decoration: none; }
  button:active:not(:disabled), a.btn:active { transform: scale(0.98); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }

  button.primary, a.btn.primary {
    background: var(--primary-bg);
    border-color: transparent;
    color: var(--primary-text);
    box-shadow: none;
  }
  button.primary svg, a.btn.primary svg { color: var(--primary-text); }
  button.primary:hover:not(:disabled), a.btn.primary:hover { background: var(--primary-hover); }

  button.accent-soft, a.btn.accent-soft {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--accent);
    box-shadow: none;
  }
  button.accent-soft svg, a.btn.accent-soft svg { color: var(--accent); }
  button.accent-soft:hover:not(:disabled), a.btn.accent-soft:hover { border-color: var(--accent); }

  button.danger-quiet {
    background: transparent;
    border-color: var(--hairline-strong);
    color: var(--err);
    box-shadow: none;
  }
  button.danger-quiet:hover:not(:disabled) { background: var(--err-soft); border-color: var(--err); }
  button.sm, a.btn.sm { height: 32px; padding: 0 12px; font-size: 13px; border-radius: 8px; }

  /* Tables & Film-room Game Rows */
  .table-scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    text-align: left;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
    border-bottom: 1px solid var(--hairline);
    padding: 12px 16px;
    white-space: nowrap;
  }
  td {
    padding: 12px 16px;
    border-bottom: 1px solid var(--hairline);
    vertical-align: middle;
  }
  tr:last-child td { border-bottom: none; }
  tbody tr { transition: background-color 150ms var(--ease); }
  .games-table tbody tr:hover { background: var(--raised); }
  .card-inner-table th, .card-inner-table td { padding: 12px 8px; }

  .matchup-title { font-size: 14px; font-weight: 500; color: var(--text); }
  .tape-wrap { display: inline-flex; align-items: center; gap: 8px; }
  .tape { display: inline-flex; align-items: center; gap: 4px; }
  .tape-tick {
    width: 16px;
    height: 4px;
    border-radius: 2px;
    background: var(--hairline-strong);
  }
  .tape-tick.done { background: var(--ok); }
  .tape-tick.next { background: var(--accent); }

  .site-card {
    background: var(--card);
    border: 1px solid var(--hairline);
    border-radius: 12px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    box-shadow: var(--card-shadow);
    transition: border-color 150ms var(--ease);
  }
  .site-card:hover { border-color: var(--hairline-strong); }
  .site-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }

  /* Stepper Rail */
  .stepper {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 8px;
    margin-bottom: 20px;
  }
  @media (max-width: 820px) { .stepper { grid-template-columns: 1fr; } }
  .step-tab {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 44px;
    padding: 0 12px;
    border-radius: 8px;
    background: var(--card);
    border: 1px solid var(--hairline);
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    text-decoration: none;
    transition: background-color 150ms var(--ease), border-color 150ms var(--ease), color 150ms var(--ease);
  }
  .step-tab:hover { background: var(--raised); color: var(--text); text-decoration: none; }
  .step-tab.active {
    background: var(--raised);
    border-color: var(--accent-border);
    color: var(--text);
  }
  .step-num {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    display: inline-grid;
    place-items: center;
    font-family: var(--mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    background: var(--deep);
    border: 1px solid var(--hairline-strong);
    color: var(--muted);
    flex-shrink: 0;
  }
  .step-tab.done .step-num { background: var(--ok-soft); border-color: transparent; color: var(--ok); }
  .step-tab.active .step-num { background: var(--accent-solid); border-color: transparent; color: var(--accent-on); }

  /* Visual Moment #1: Period & Goal Tape Strip */
  .plan-strip-box {
    margin-top: 16px;
    padding: 12px;
    background: var(--deep);
    border: 1px solid var(--hairline);
    border-radius: 8px;
  }
  .plan-strip {
    position: relative;
    height: 28px;
    background: var(--raised);
    border-radius: 4px;
    overflow: hidden;
    border: 1px solid var(--hairline);
  }
  .plan-seg {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--ok-soft);
    border-left: 2px solid var(--ok);
    border-right: 1px solid var(--ok);
    display: flex;
    align-items: center;
    padding-left: 4px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text);
    overflow: hidden;
    white-space: nowrap;
  }
  .plan-goal {
    position: absolute;
    top: 2px;
    bottom: 2px;
    width: 2px;
    background: var(--accent);
  }
  .plan-axis {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  /* Live Job Bar (transform animation only) */
  .progress-wrap {
    background: var(--card);
    border: 1px solid var(--hairline-strong);
    border-radius: 12px;
    padding: 16px 20px;
    margin-bottom: 20px;
  }
  .progress-wrap.ok { border-color: var(--ok); }
  .progress-wrap.err { border-color: var(--err); }
  .progress-wrap.warn { border-color: var(--warn); }
  .progress-track {
    position: relative;
    height: 6px;
    background: var(--deep);
    border-radius: 4px;
    overflow: hidden;
    margin: 12px 0;
    border: 1px solid var(--hairline);
  }
  .progress-fill {
    height: 100%;
    width: 100%;
    background: var(--accent-solid);
    transform-origin: left center;
    transform: scaleX(0);
    transition: transform 240ms var(--ease);
  }
  .progress-fill.indet {
    width: 36%;
    animation: indetMove 1.4s infinite var(--ease);
  }
  @keyframes indetMove {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(300%); }
  }
  pre.log-box {
    background: var(--deep);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 12px;
    max-height: 224px;
    overflow: auto;
    font-size: 12px;
    font-family: var(--mono);
    color: var(--text-2);
    margin: 8px 0 0;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .notice {
    padding: 12px 16px;
    border-radius: 8px;
    font-size: 13px;
    border: 1px solid var(--hairline);
    border-left: 3px solid var(--muted);
    background: var(--card);
    color: var(--text-2);
    margin-bottom: 16px;
  }
  .notice.ok { border-left-color: var(--ok); background: var(--ok-soft); color: var(--text); }
  .notice.warn { border-left-color: var(--warn); background: var(--warn-soft); color: var(--text); }
  .notice.err { border-left-color: var(--err); background: var(--err-soft); color: var(--text); }

  .stat-box { background: var(--card); border: 1px solid var(--hairline); border-radius: 8px; padding: 12px 16px; }
  .stat-k { font-size: 12px; color: var(--muted); }
  .stat-v { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 20px; font-weight: 500; margin-top: 4px; color: var(--text); }

  video.preview { width: 100%; border-radius: 8px; background: #000; display: block; aspect-ratio: 16 / 9; }
  .chap-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .chap-chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    padding: 0 8px;
    border-radius: 6px;
    background: var(--raised);
    border: 1px solid var(--hairline);
    color: var(--text-2);
    font-size: 12px;
    box-shadow: none;
  }
  .chap-chip:hover { color: var(--text); background: var(--raised-hover); }
  .chap-ts { font-family: var(--mono); color: var(--accent); font-variant-numeric: tabular-nums; }

  .status-inline { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-2); }
  .seg-tabs { display: inline-flex; gap: 4px; padding: 3px; border-radius: 8px; background: var(--deep); border: 1px solid var(--hairline-strong); }
  .seg-tab { height: 28px; padding: 0 12px; border-radius: 6px; border: 1px solid transparent; background: transparent; color: var(--muted); font-size: 12px; box-shadow: none; }
  .seg-tab:hover:not(:disabled) { color: var(--text); background: var(--raised); }
  .seg-tab.active { background: var(--raised); border-color: var(--hairline-strong); color: var(--text); }
  .manual-box { background: var(--deep); border: 1px solid var(--hairline-strong); border-radius: 10px; padding: 14px; margin-bottom: 16px; display: flex; flex-direction: column; gap: 12px; }
  .manual-step { display: flex; flex-direction: column; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid var(--hairline); }
  .manual-step:last-child { padding-bottom: 0; border-bottom: none; }
  .manual-step-head { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; color: var(--text); }
  .manual-step-num { width: 20px; height: 20px; border-radius: 5px; display: inline-grid; place-items: center; font-family: var(--mono); font-size: 11px; background: var(--accent-soft); border: 1px solid var(--accent-border); color: var(--accent); flex-shrink: 0; }
  .done-overlay { position: fixed; inset: 0; background: var(--overlay-bg); display: none; place-items: center; text-align: center; z-index: 80; padding: 24px; }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="row-flex" style="gap:20px">
      <div class="brand">
        <svg class="brand-mark" width="22" height="16" viewBox="0 0 22 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <rect x="1" y="1" width="20" height="14" rx="4" />
          <line x1="11" y1="1" x2="11" y2="15" />
          <circle cx="11" cy="8" r="2.5" />
        </svg>
        <span>Foundry Hockey Studio</span>
      </div>
      <nav class="nav-links" aria-label="Primary">
        <a href="#/" class="nav-btn" id="navGames">Games</a>
        <a href="#/setup" class="nav-btn" id="navSetup">Setup</a>
        <a href="/guide/" target="_blank" rel="noopener" class="nav-btn" id="navGuide">Guide</a>
      </nav>
    </div>
    <div class="nav-right">
      <span class="status-meta" id="ssePill"><span class="dot off" id="sseDot"></span> Connecting</span>
      <button type="button" class="sm accent-soft" id="activeJobPill" style="display:none"></button>
      <button type="button" class="sm" id="btnTheme" title="Switch Light / Dark theme"></button>
      <button type="button" class="sm" id="btnRefreshAll" title="Refresh games and status">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
        <span>Refresh</span>
      </button>
      <button type="button" class="sm danger-quiet" id="btnShutdown">Close Studio</button>
    </div>
  </div>
</header>

<main class="wrap">
  <div id="updateBanner"></div>
  <div id="globalAlert"></div>
  <div id="mainView"></div>
</main>

<div class="done-overlay" id="doneOverlay">
  <div>
    <h2>Studio closed</h2>
    <p class="sub" style="margin-top:8px">Server shut down cleanly — you can close this browser tab</p>
  </div>
</div>

<div class="done-overlay" id="updateOverlay">
  <div>
    <h2>Installing update…</h2>
    <p class="sub" style="margin-top:8px" id="updateOverlayMsg">Foundry Hockey Studio will reopen automatically once installation finishes</p>
  </div>
</div>

<script>
const BOOT = ${safeJson};
const TOKEN = BOOT.token || '';
const THEME_KEY = 'foundry-studio-theme';
const ICONS = {
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>',
  arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>',
};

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
  if (btn) btn.innerHTML = theme === 'light' ? (ICONS.moon + '<span>Dark</span>') : (ICONS.sun + '<span>Light</span>');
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
  appVersion: BOOT.appVersion || '',
  packaged: Boolean(BOOT.packaged),
  dataDir: BOOT.dataDir || '',
  downloadsDir: BOOT.downloadsDir || '',
  games: BOOT.games || [],
  availableFromSite: BOOT.availableFromSite || [],
  siteGamesError: BOOT.siteGamesError || '',
  siteUrl: BOOT.siteUrl || '',
  teams: BOOT.teams || [],
  setup: BOOT.setup || null,
  activeJob: BOOT.activeJob || null,
  recentJobs: BOOT.recentJobs || [],
  busy: BOOT.busy || null,
  update: BOOT.update || { status: 'idle', info: null, progress: null, error: '' },
};
const gameDetailsCache = {};
const gameFormState = {};
let activeGameId = null;
let activeStepTab = 'auto';
let sseConnected = false;

function getGameForm(id) {
  if (!gameFormState[id]) {
    gameFormState[id] = { process: {}, upload: {} };
  }
  return gameFormState[id];
}

function snapshotCurrentStepForm() {
  if (!activeGameId) return;
  if (activeStepTab === 'process') {
    const t = document.getElementById('procTransition');
    const b = document.getElementById('procEndBlur');
    const pg = document.getElementById('procPostGame');
    const cl = document.getElementById('procChapLead');
    const fb = document.getElementById('chkForceFallback');
    const up = document.getElementById('selUpscale');
    if (!t && !up) return;
    const proc = getGameForm(activeGameId).process;
    if (t) proc.transitionSec = t.value;
    if (b) proc.endBlurSec = b.value;
    if (pg) proc.postGameSec = pg.value;
    if (cl) proc.chapterLeadSec = cl.value;
    if (fb) proc.forceFallback = fb.checked;
    if (up) proc.upscale = up.value;
  } else if (activeStepTab === 'upload') {
    const titleEl = document.getElementById('ytTitle');
    const privEl = document.getElementById('ytPrivacy');
    const descEl = document.getElementById('ytExtraDesc');
    const chapEl = document.getElementById('ytChaptersText');
    const manualEl = document.getElementById('ytManualUrl');
    if (!titleEl && !privEl && !descEl && !chapEl && !manualEl) return;
    const up = getGameForm(activeGameId).upload;
    if (titleEl) up.title = titleEl.value;
    if (privEl) up.privacy = privEl.value;
    if (descEl) up.extraDescription = descEl.value;
    if (chapEl) up.chaptersText = chapEl.value;
    if (manualEl) up.manualUrl = manualEl.value;
  }
}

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
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('Cannot reach Foundry Hockey Studio (it may have stopped or restarted). Reopen Foundry Hockey Studio and refresh this page.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

async function apiPost(url, payload = {}) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Token': TOKEN },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Cannot reach Foundry Hockey Studio (it may have stopped or restarted). Reopen Foundry Hockey Studio and refresh this page.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function showGlobalAlert(msg, kind = 'ok') {
  const el = document.getElementById('globalAlert');
  if (!msg) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="notice ' + esc(kind) + '" style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span>' + esc(msg) + '</span><button type="button" class="sm" onclick="showGlobalAlert(\\'\\')">Dismiss</button></div>';
}

function isStudioBusy() {
  const j = appState.activeJob;
  const u = appState.update;
  return Boolean(
    (j && (j.status === 'running' || j.status === 'cancelling')) ||
    (u && (u.status === 'downloading' || u.status === 'installing')) ||
    (appState.busy && appState.busy.busy)
  );
}

function updateTopBar() {
  const route = parseRoute();
  document.getElementById('navGames').classList.toggle('active', route.page !== 'setup');
  document.getElementById('navSetup').classList.toggle('active', route.page === 'setup');
  const ssePill = document.getElementById('ssePill');
  ssePill.innerHTML = '<span class="dot' + (sseConnected ? '' : ' off') + '"></span>' + (sseConnected ? 'Live' : 'Reconnecting');
  const jobPill = document.getElementById('activeJobPill');
  const j = appState.activeJob;
  const u = appState.update;
  if (j && j.status === 'running') {
    jobPill.style.display = 'inline-flex';
    const pctStr = Number.isFinite(Number(j.pct)) ? (' ' + Math.round(j.pct) + '%') : '';
    jobPill.textContent = j.label + pctStr;
    jobPill.onclick = () => {
      if (j.gameId) {
        const stepMap = { download: 'download', analyze: 'process', render: 'process', upload: 'upload' };
        goHash('#/game/' + encodeURIComponent(j.gameId) + '/' + (stepMap[j.type] || ''));
      } else {
        goHash('#/setup');
      }
    };
  } else if (u && (u.status === 'downloading' || u.status === 'installing')) {
    jobPill.style.display = 'inline-flex';
    const pctStr = u.progress && Number.isFinite(Number(u.progress.pct)) ? (' ' + Math.round(u.progress.pct) + '%') : '';
    jobPill.textContent = (u.status === 'installing' ? 'Installing update' : 'Downloading update') + pctStr;
    jobPill.onclick = () => goHash('#/setup');
  } else {
    jobPill.style.display = 'none';
  }
  const shutdownBtn = document.getElementById('btnShutdown');
  if (shutdownBtn) {
    const busy = isStudioBusy();
    shutdownBtn.disabled = busy;
    shutdownBtn.title = busy ? 'Wait for the current task or update to finish before closing Studio' : '';
  }
}

function nextStepLabel(step) {
  switch (step) {
    case 'download': return 'Download';
    case 'process': return 'Process & cut';
    case 'upload': return 'Upload';
    case 'analytics': return 'Goal stats';
    case 'export': return 'Export v1';
    case 'done': return 'Open';
    default: return 'Open';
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
  const dotCls = job.status === 'failed' ? 'err' : (isRun || job.status === 'cancelled') ? 'off' : '';
  const statusTag = job.status === 'running'
    ? (pct !== null ? Math.round(pct) + '%' : 'Running')
    : job.status === 'succeeded' ? 'Complete'
    : job.status === 'failed' ? 'Failed'
    : job.status === 'cancelled' ? 'Cancelled'
    : job.status;
  const scale = ((pct ?? (job.status === 'succeeded' ? 100 : 0)) / 100).toFixed(3);
  const isIndet = isRun && pct === null;
  const barHtml = isIndet
    ? '<div class="progress-track"><div class="progress-fill indet" id="jobFill_' + esc(job.id) + '"></div></div>'
    : '<div class="progress-track"><div class="progress-fill" id="jobFill_' + esc(job.id) + '" style="transform:scaleX(' + scale + ')"></div></div>';
  const actions = [];
  if (isRun && job.allowStdin) {
    actions.push('<button type="button" class="sm primary" onclick="sendJobEnter(\\'' + esc(job.id) + '\\')">Signed in — save session</button>');
  }
  if (isRun) {
    actions.push('<button type="button" class="sm danger-quiet" onclick="cancelJob(\\'' + esc(job.id) + '\\')">Cancel</button>');
  }
  const logsText = (job.logs || []).slice(-60).join('\\n');
  return '<div class="progress-wrap ' + cls + '" id="jobBox_' + esc(job.id) + '" data-status="' + esc(job.status) + '">' +
    '<div class="row-flex" style="justify-content:space-between">' +
      '<div class="row-flex" style="gap:8px">' +
        '<span class="dot ' + dotCls + '"></span>' +
        '<span style="font-weight:500">' + esc(job.label) + '</span>' +
        '<span class="meta-line" id="jobStatus_' + esc(job.id) + '">' + esc(statusTag) + (job.phase ? (' · ' + esc(job.phase)) : '') + '</span>' +
      '</div>' +
      '<div class="row-flex" style="gap:8px">' + actions.join('') + '</div>' +
    '</div>' +
    barHtml +
    '<div class="sub" id="jobDetail_' + esc(job.id) + '">' + esc(job.error || job.detail || '') + '</div>' +
    '<details id="jobDetails_' + esc(job.id) + '"' + (isRun || job.status === 'failed' ? ' open' : '') + ' style="margin-top:8px;' + (logsText ? '' : 'display:none') + '"><summary class="sub" style="cursor:pointer">Console output</summary><pre class="log-box" id="jobLogPre_' + esc(job.id) + '">' + esc(logsText) + '</pre></details>' +
  '</div>';
}

function updateLiveJobDom(job) {
  if (!job) return;
  const route = parseRoute();
  let host = null;
  if (route.page === 'game' && route.id === job.gameId) {
    host = document.getElementById('wizardJobHost');
  } else if (route.page === 'setup' && (job.type === 'login' || job.type === 'yt-auth')) {
    host = document.getElementById('setupJobHost');
  }
  if (!host) return;

  const existing = document.getElementById('jobBox_' + job.id);
  if (!existing || existing.getAttribute('data-status') !== job.status) {
    host.innerHTML = renderJobCardHtml(job);
    const freshPre = document.getElementById('jobLogPre_' + job.id);
    if (freshPre) freshPre.scrollTop = freshPre.scrollHeight;
    return;
  }

  const isRun = job.status === 'running' || job.status === 'cancelling';
  const pct = Number.isFinite(Number(job.pct)) ? Math.max(0, Math.min(100, Number(job.pct))) : null;
  const statusTag = job.status === 'running'
    ? (pct !== null ? Math.round(pct) + '%' : 'Running')
    : job.status === 'succeeded' ? 'Complete'
    : job.status === 'failed' ? 'Failed'
    : job.status === 'cancelled' ? 'Cancelled'
    : job.status;
  const statusEl = document.getElementById('jobStatus_' + job.id);
  if (statusEl) {
    statusEl.textContent = statusTag + (job.phase ? (' · ' + job.phase) : '');
  }
  const detailEl = document.getElementById('jobDetail_' + job.id);
  if (detailEl) {
    detailEl.textContent = job.error || job.detail || '';
  }
  const fillEl = document.getElementById('jobFill_' + job.id);
  if (fillEl) {
    if (isRun && pct === null) {
      fillEl.classList.add('indet');
      fillEl.style.transform = '';
    } else {
      fillEl.classList.remove('indet');
      const scale = ((pct ?? (job.status === 'succeeded' ? 100 : 0)) / 100).toFixed(3);
      fillEl.style.transform = 'scaleX(' + scale + ')';
    }
  }
  const logsText = (job.logs || []).slice(-60).join('\\n');
  const detailsEl = document.getElementById('jobDetails_' + job.id);
  const preEl = document.getElementById('jobLogPre_' + job.id);
  if (detailsEl && preEl && logsText) {
    detailsEl.style.display = '';
    if (preEl.textContent !== logsText) {
      const stick = preEl.scrollHeight - preEl.scrollTop - preEl.clientHeight < 48;
      preEl.textContent = logsText;
      if (stick) requestAnimationFrame(() => { preEl.scrollTop = preEl.scrollHeight; });
    }
  }
}

window.cancelJob = async function(jobId) {
  try {
    await apiPost('/api/jobs/' + encodeURIComponent(jobId) + '/cancel', {});
    showGlobalAlert('Cancellation requested', 'warn');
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

function renderUpdateBanner() {
  const host = document.getElementById('updateBanner');
  if (!host) return;
  const u = appState.update || {};
  const info = u.info;
  if (u.status === 'downloading' || u.status === 'installing') {
    const pct = u.progress && Number.isFinite(Number(u.progress.pct)) ? Math.max(0, Math.min(100, Number(u.progress.pct))) : null;
    const scale = ((pct ?? 0) / 100).toFixed(3);
    const label = u.status === 'installing'
      ? 'Launching installer for v' + (info?.latestVersion || '') + '…'
      : 'Downloading update v' + (info?.latestVersion || '') + (pct !== null ? (' (' + Math.round(pct) + '%)') : '…');
    host.innerHTML =
      '<div class="progress-wrap">' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<span style="font-weight:500">' + esc(label) + '</span>' +
          '<span class="meta-line">Please keep Studio open until download finishes</span>' +
        '</div>' +
        (pct === null
          ? '<div class="progress-track"><div class="progress-fill indet"></div></div>'
          : '<div class="progress-track"><div class="progress-fill" style="transform:scaleX(' + scale + ')"></div></div>') +
      '</div>';
    return;
  }
  if (info && info.available) {
    const busy = isStudioBusy();
    const actionHtml = info.canAutoInstall
      ? '<button type="button" class="sm primary" onclick="installAppUpdate()" ' + (busy ? 'disabled' : '') + '>Install Update &amp; Restart</button>'
      : '<a class="btn sm primary" href="' + esc(info.releaseUrl || '#') + '" target="_blank" rel="noopener">Download Update' + ICONS.external + '</a>';
    host.innerHTML =
      '<div class="notice ok" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
        '<div><strong>Update available: v' + esc(info.latestVersion) + '</strong> <span class="meta-line">(you have v' + esc(info.currentVersion || appState.appVersion || '') + ')</span></div>' +
        '<div class="row-flex" style="gap:8px">' +
          (info.releaseUrl ? ('<a class="btn sm" href="' + esc(info.releaseUrl) + '" target="_blank" rel="noopener">Release notes</a>') : '') +
          actionHtml +
        '</div>' +
      '</div>';
    return;
  }
  host.innerHTML = '';
}

window.checkAppUpdates = async function() {
  try {
    const u = await apiPost('/api/updates/check', {});
    appState.update = u;
    renderUpdateBanner();
    if (parseRoute().page === 'setup') renderSetup();
    if (u.info?.available) {
      showGlobalAlert('Update v' + u.info.latestVersion + ' is available!', 'ok');
    } else if (u.error) {
      showGlobalAlert('Update check failed: ' + u.error, 'warn');
    } else {
      showGlobalAlert('You are up to date (v' + (appState.appVersion || u.info?.currentVersion || '') + ')', 'ok');
    }
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.installAppUpdate = async function() {
  try {
    showGlobalAlert('');
    appState.update = Object.assign({}, appState.update, { status: 'downloading', progress: { pct: 0 } });
    appState.busy = { busy: true, kind: 'update', label: 'Downloading update' };
    updateTopBar();
    renderUpdateBanner();
    render();
    const res = await apiPost('/api/updates/install', {});
    if (res && res.installing) {
      const msg = document.getElementById('updateOverlayMsg');
      if (msg && res.version) {
        msg.textContent = 'Updating to v' + res.version + ' — Studio will reopen automatically in a few seconds';
      }
      document.getElementById('updateOverlay').style.display = 'grid';
    }
  } catch (err) {
    appState.update = Object.assign({}, appState.update, { status: 'error', progress: null, error: err.message });
    appState.busy = { busy: false, kind: null, label: 'Ready' };
    showGlobalAlert('Update failed: ' + err.message, 'err');
    await fetchState().catch(() => {
      updateTopBar();
      renderUpdateBanner();
      render();
    });
  }
};

window.openAppFolder = async function(target) {
  try {
    await apiPost('/api/setup/open-folder', { target: target || 'downloads' });
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.dismissQuickStart = function() {
  try { sessionStorage.setItem('foundry-quickstart-dismissed', '1'); } catch {}
  renderDashboard();
};

window.saveQuickStartTeam = async function() {
  try {
    const sel = document.getElementById('quickStartTeamSel');
    await apiPost('/api/setup/env', { teamName: sel ? sel.value : '' });
    await fetchState();
    showGlobalAlert('Saved your team in .env', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.startQuickBbLogin = async function() {
  try {
    const d = await apiPost('/api/setup/login', {});
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    goHash('#/setup');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

async function fetchState() {
  const s = await apiGet('/api/state');
  appState = Object.assign({}, appState, s);
  updateTopBar();
  renderUpdateBanner();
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
    showGlobalAlert('Refreshed games.json from league site', 'ok');
  } catch (err) {
    showGlobalAlert('Refresh failed: ' + err.message, 'err');
  }
};

function renderDashboard() {
  const games = appState.games || [];
  const siteAvail = appState.availableFromSite || [];

  const localListHtml = games.length === 0
    ? '<div class="card"><div class="sub">No local games in <code>downloads/</code> yet — paste a BlackBear TV URL above or pick a recent game below</div></div>'
    : '<div class="card card-flush"><div class="table-scroll"><table class="games-table">' +
        '<thead><tr><th>Matchup</th><th>League</th><th>Pipeline</th><th>Output</th><th style="text-align:right">Next</th></tr></thead>' +
        '<tbody>' +
        games.map((g) => {
          const stages = [
            { ok: g.steps.download, name: 'Download' },
            { ok: g.steps.analyze, name: 'Plan' },
            { ok: g.steps.render, name: 'Render' },
            { ok: g.steps.upload, name: 'YouTube' },
            { ok: g.steps.analytics, name: 'Analytics' },
            { ok: g.steps.export, name: 'Export v1' },
          ];
          let foundNext = false;
          const ticks = stages.map((st) => {
            let cls = '';
            if (st.ok) cls = ' done';
            else if (!foundNext) { cls = ' next'; foundNext = true; }
            return '<span class="tape-tick' + cls + '" title="' + esc(st.name + (st.ok ? ': done' : '')) + '"></span>';
          }).join('');
          const doneCount = stages.filter((st) => st.ok).length;
          const targetTab = stepToTab(g.nextStep);
          const leagueMeta = g.leagueGameNum
            ? ('#' + g.leagueGameNum + (g.season ? ' · S' + g.season : ''))
            : 'Unmatched';
          const outParts = [];
          if (g.counts.planGoals) outParts.push(g.counts.planGoals + ' goals');
          if (g.files.v1Files?.length) outParts.push(g.files.v1Files.map((f) => f.filename).join(', '));
          return '<tr>' +
            '<td>' +
              '<div class="matchup-title"><a href="#/game/' + encodeURIComponent(g.id) + '/' + esc(targetTab) + '" style="color:var(--text)">' + esc(g.teams) + '</a></div>' +
              '<div class="meta-line">' + [g.date, 'Watch ' + g.id, g.ttsGameId ? 'TTS ' + g.ttsGameId : ''].filter(Boolean).join(' · ') + '</div>' +
            '</td>' +
            '<td class="mono" style="white-space:nowrap;color:' + (g.leagueGameNum ? 'var(--text-2)' : 'var(--muted)') + '">' + esc(leagueMeta) + '</td>' +
            '<td><div class="tape-wrap"><div class="tape">' + ticks + '</div><span class="meta-line">' + doneCount + '/6</span></div></td>' +
            '<td class="meta-line">' + esc(outParts.join(' · ') || '—') + '</td>' +
            '<td style="text-align:right"><a class="btn sm" href="#/game/' + encodeURIComponent(g.id) + '/' + esc(targetTab) + '">' + esc(nextStepLabel(g.nextStep)) + ICONS.arrowRight + '</a></td>' +
          '</tr>';
        }).join('') +
        '</tbody></table></div></div>';

  const quickBusy = isStudioBusy();

  const siteListHtml = appState.siteGamesError
    ? '<div class="notice warn">Could not load <code>games.json</code> (' + esc(appState.siteGamesError) + ') — offline mode still works <button type="button" class="sm" style="margin-left:8px" onclick="refreshSiteGames()">Retry</button></div>'
    : siteAvail.length === 0
    ? '<div class="card"><div class="sub">No additional recent games with BlackBear TV links found in <code>games.json</code></div></div>'
    : '<div class="grid-3">' + siteAvail.slice(0, 6).map((sg) =>
        '<div class="site-card">' +
          '<div class="site-head">' +
            '<div><div class="matchup-title">' + esc(sg.away) + ' @ ' + esc(sg.home) + '</div><div class="meta-line">' + esc(sg.date) + ' · Watch ' + sg.blackbearId + '</div></div>' +
            '<span class="meta-line">#' + sg.num + '</span>' +
          '</div>' +
          '<div class="row-flex" style="justify-content:flex-end;margin-top:auto">' +
            '<button type="button" class="sm" onclick="startQuickDownload(\\'' + esc(sg.watchUrl) + '\\', false)" ' + (quickBusy ? 'disabled' : '') + '>' + ICONS.download + '<span>Download</span></button>' +
          '</div>' +
        '</div>'
      ).join('') + '</div>';

  const setup = appState.setup || {};
  const needsTeam = !setup.envFile?.teamName;
  const needsBb = !setup.blackbearLogin?.ok;
  let quickDismissed = false;
  try { quickDismissed = sessionStorage.getItem('foundry-quickstart-dismissed') === '1'; } catch {}
  const quickTeamOpts = ['<option value="">(choose your team)</option>'].concat(
    (appState.teams || []).map((t) => '<option value="' + esc(t) + '"' + (t === (setup.envFile?.teamName || '') ? ' selected' : '') + '>' + esc(t) + '</option>')
  ).join('');

  const bbWarning = (setup && (needsTeam || needsBb) && !quickDismissed)
    ? '<section class="section"><div class="card">' +
        '<div class="section-head" style="margin-bottom:10px">' +
          '<div><h2>Welcome — 2 quick steps to get started</h2><div class="sub">Complete once, then download and edit any game in one click</div></div>' +
          '<button type="button" class="sm" onclick="dismissQuickStart()">Dismiss</button>' +
        '</div>' +
        '<div class="grid-2">' +
          '<div class="stat-box">' +
            '<div class="row-flex" style="justify-content:space-between;margin-bottom:8px"><strong>1. Pick your team</strong><span class="status-inline"><span class="dot ' + (needsTeam ? 'off' : '') + '"></span>' + (needsTeam ? 'Optional' : esc(setup.envFile.teamName)) + '</span></div>' +
            '<div class="row-flex" style="gap:8px"><select id="quickStartTeamSel" style="flex:1">' + quickTeamOpts + '</select><button type="button" class="sm primary" onclick="saveQuickStartTeam()">Save</button></div>' +
          '</div>' +
          '<div class="stat-box">' +
            '<div class="row-flex" style="justify-content:space-between;margin-bottom:8px"><strong>2. Sign in to BlackBear TV</strong><span class="status-inline"><span class="dot ' + (needsBb ? 'off' : '') + '"></span>' + (needsBb ? 'Required' : 'Signed in') + '</span></div>' +
            '<div class="row-flex" style="justify-content:space-between;gap:8px"><span class="sub">Saves your session locally so Studio can fetch game streams</span><button type="button" class="sm ' + (needsBb ? 'primary' : '') + '" onclick="startQuickBbLogin()" ' + (quickBusy ? 'disabled' : '') + '>' + (needsBb ? 'Sign in now' : 'Re-login') + '</button></div>' +
          '</div>' +
        '</div>' +
      '</div></section>'
    : (setup && needsBb)
      ? '<div class="notice warn" style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span>BlackBear TV session not saved — sign in once before downloading</span><a class="btn sm" href="#/setup">Open setup' + ICONS.arrowRight + '</a></div>'
      : '';

  document.getElementById('mainView').innerHTML = bbWarning +
    '<section class="section">' +
      '<div class="card">' +
        '<div class="section-head" style="margin-bottom:8px"><h2>Add a game</h2><span class="sub">BlackBear TV watch URL or numeric ID</span></div>' +
        '<div class="row-flex">' +
          '<input id="newGameInput" type="text" placeholder="BlackBear TV URL or Watch ID" style="flex:1;min-width:260px" />' +
          '<label class="chk"><input type="checkbox" id="chkNewHeaded" /> Show browser</label>' +
          '<button type="button" class="primary" id="btnStartNewDl" ' + (quickBusy ? 'disabled' : '') + '>' + ICONS.download + '<span>Download game</span></button>' +
        '</div>' +
      '</div>' +
    '</section>' +
    '<section class="section">' +
      '<div class="section-head"><h2>Your local games</h2><span class="meta-line">' + games.length + ' in downloads/</span></div>' +
      localListHtml +
    '</section>' +
    '<section class="section">' +
      '<div class="section-head"><div><h2>Ready on league site</h2><div class="sub">Recent season games in <code>games.json</code> not yet downloaded</div></div><button type="button" class="sm" onclick="refreshSiteGames()">Refresh games.json</button></div>' +
      siteListHtml +
    '</section>';

  document.getElementById('btnStartNewDl').addEventListener('click', () => {
    const val = document.getElementById('newGameInput').value.trim();
    const headed = document.getElementById('chkNewHeaded').checked;
    if (!val) { showGlobalAlert('Enter a BlackBear TV URL or Watch ID', 'err'); return; }
    startQuickDownload(val, headed);
  });
}

function renderPlanTimelineStrip(plan) {
  const segs = Array.isArray(plan?.segments) ? plan.segments : [];
  if (segs.length === 0) return '';
  const maxSegEnd = segs.reduce((mx, s) => Math.max(mx, Number(s.end) || 0), 1);
  const dur = Math.max(Number(plan.duration) || maxSegEnd, maxSegEnd, 1);
  const segEls = segs.map((s, i) => {
    const leftPct = Math.max(0, Math.min(100, (Number(s.start) / dur) * 100));
    const widthPct = Math.max(0.5, Math.min(100 - leftPct, ((Number(s.end) - Number(s.start)) / dur) * 100));
    return '<div class="plan-seg" style="left:' + leftPct.toFixed(2) + '%;width:' + widthPct.toFixed(2) + '%" title="Period ' + (i + 1) + ': ' + esc(formatSecClient(s.start)) + '–' + esc(formatSecClient(s.end)) + '">P' + (i + 1) + '</div>';
  }).join('');
  const goalEls = (plan.goals || []).map((g) => {
    const leftPct = Math.max(0, Math.min(100, ((Number(g.rawTime) || 0) / dur) * 100));
    return '<div class="plan-goal" style="left:' + leftPct.toFixed(2) + '%" title="' + esc((g.team || 'Goal') + ' (' + (g.score || '') + ') @ ' + formatSecClient(g.rawTime)) + '"></div>';
  }).join('');
  const hornsLen = Array.isArray(plan.audioCues?.horns) ? plan.audioCues.horns.length : 0;
  const whistlesLen = Array.isArray(plan.audioCues?.whistles) ? plan.audioCues.whistles.length : 0;
  const cuesText = (hornsLen || whistlesLen)
    ? ' · ' + hornsLen + ' horn' + (hornsLen === 1 ? '' : 's') + ', ' + whistlesLen + ' whistle' + (whistlesLen === 1 ? '' : 's')
    : '';
  return '<div class="plan-strip-box">' +
    '<div class="plan-strip">' + segEls + goalEls + '</div>' +
    '<div class="plan-axis"><span>00:00</span><span>' + (plan.goals?.length || 0) + ' goal markers · ' + segs.length + ' periods' + esc(cuesText) + '</span><span>' + esc(formatSecClient(dur)) + '</span></div>' +
  '</div>';
}

function renderGameStepBody(detail, step) {
  const g = detail.summary;
  const plan = detail.plan;
  const meta = detail.meta || {};
  const id = g.id;
  const busy = isStudioBusy();

  if (step === 'download') {
    const summaryRows = (meta.scoringSummary || []).map((s, i) =>
      '<tr><td class="mono">' + (i + 1) + '</td><td class="mono">P' + esc(s.period || '?') + '</td><td>' + esc(s.team || '') + '</td><td>' + esc((s.jersey ? '#' + s.jersey + ' ' : '') + (s.scorer || 'Unknown')) + '</td></tr>'
    ).join('');
    return '<div class="card">' +
      '<h3>Download raw game video</h3>' +
      '<div class="sub" style="margin-bottom:16px">Sniffs the HLS stream from BlackBear TV, skips pre-roll ads, and saves <code>downloads/' + esc(id) + '.mp4</code></div>' +
      '<div class="row-flex" style="margin-bottom:16px">' +
        '<input id="dlUrlInput" type="text" value="' + esc(meta.watchUrl || ('https://blackbearsports.tv/watch/' + id)) + '" style="flex:1;min-width:260px" />' +
        '<label class="chk"><input type="checkbox" id="chkDlHeaded" /> Show browser (--headed)</label>' +
        '<button type="button" class="' + (g.files.raw.exists ? '' : 'primary') + '" onclick="runDownloadStep(\\'' + esc(id) + '\\')" ' + (busy ? 'disabled' : '') + '>' + ICONS.download + '<span>' + (g.files.raw.exists ? 'Re-download raw video' : 'Start download') + '</span></button>' +
      '</div>' +
      '<div class="grid-3">' +
        '<div class="stat-box"><div class="stat-k">Raw video</div><div class="stat-v">' + (g.files.raw.exists ? (g.files.raw.sizeMb + ' MB') : 'Not downloaded') + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Game metadata</div><div class="stat-v">' + (g.files.meta ? esc(g.date || 'Detected') : 'Pending') + '</div><div class="sub" style="margin-top:4px">' + esc(meta.location || '—') + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Scorecard goals</div><div class="stat-v">' + ((meta.scoringSummary || []).length || 0) + '</div></div>' +
      '</div>' +
      (summaryRows ? '<details style="margin-top:16px"><summary class="sub" style="cursor:pointer">Official scoring summary</summary><table class="card-inner-table" style="margin-top:8px"><thead><tr><th>#</th><th>Period</th><th>Team</th><th>Scorer</th></tr></thead><tbody>' + summaryRows + '</tbody></table></details>' : '') +
      '<div class="row-flex" style="justify-content:flex-end;margin-top:20px">' +
        (g.files.raw.exists ? '<a class="btn primary" href="#/game/' + encodeURIComponent(id) + '/process"><span>Next: Process &amp; cut</span>' + ICONS.arrowRight + '</a>' : '') +
      '</div>' +
    '</div>';
  }

  if (step === 'process') {
    const formProc = getGameForm(id).process;
    const transitionVal = formProc.transitionSec ?? plan?.transitionSec ?? 1;
    const endBlurVal = formProc.endBlurSec ?? plan?.endBlurSec ?? 1.5;
    const postGameVal = formProc.postGameSec ?? 60;
    const chapLeadVal = formProc.chapterLeadSec ?? plan?.chapterLeadSec ?? 5;
    const forceFallbackChecked = Boolean(formProc.forceFallback);
    const upscaleVal = formProc.upscale ?? plan?.upscale ?? '';
    const upscaleOpts = [
      { value: '', label: 'Original resolution (fastest)' },
      { value: '1080p', label: 'Upscale 1080p' },
      { value: '1440p', label: 'Upscale 1440p (recommended for 720p)' },
      { value: '4k', label: 'Upscale 4K' },
    ].map((o) => '<option value="' + o.value + '"' + (o.value === upscaleVal ? ' selected' : '') + '>' + o.label + '</option>').join('');
    const segRows = (plan?.segments || []).map((s, i) =>
      '<tr><td>Period ' + (i + 1) + '</td><td class="mono">' + esc(formatSecClient(s.start)) + '</td><td class="mono">' + esc(formatSecClient(s.end)) + '</td><td class="mono">' + esc(formatSecClient(Math.max(0, s.end - s.start))) + '</td></tr>'
    ).join('');
    return '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>Analyze periods and goals</h3>' +
        '<div class="sub" style="margin-bottom:16px">Detects period cuts and goal whistles into <code>' + esc(id) + '.plan.json</code></div>' +
        '<div class="grid-2">' +
          '<div class="field"><label for="procTransition">Crossfade (sec)</label><input id="procTransition" type="number" step="0.5" min="0" value="' + esc(transitionVal) + '" /></div>' +
          '<div class="field"><label for="procEndBlur">End blur (sec)</label><input id="procEndBlur" type="number" step="0.5" min="0" value="' + esc(endBlurVal) + '" /></div>' +
          '<div class="field"><label for="procPostGame">Handshake trim (sec)</label><input id="procPostGame" type="number" step="5" min="0" value="' + esc(postGameVal) + '" /></div>' +
          '<div class="field"><label for="procChapLead">Chapter lead (sec)</label><input id="procChapLead" type="number" step="1" min="0" value="' + esc(chapLeadVal) + '" /></div>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<label class="chk"><input type="checkbox" id="chkForceFallback"' + (forceFallbackChecked ? ' checked' : '') + ' /> No-scoreboard fallback (audio / optional AI)</label>' +
          '<button type="button" class="' + (plan ? '' : 'primary') + '" onclick="runAnalyzeStep(\\'' + esc(id) + '\\')" ' + (!g.files.raw.exists || busy ? 'disabled' : '') + '>' + (plan ? 'Re-analyze video' : 'Analyze video') + '</button>' +
        '</div>' +
        renderPlanTimelineStrip(plan) +
        (segRows
          ? '<table class="card-inner-table" style="margin-top:12px"><thead><tr><th>Segment</th><th>Start</th><th>End</th><th>Length</th></tr></thead><tbody>' + segRows + '</tbody></table>'
          : '<div class="notice" style="margin-top:16px;margin-bottom:0">Run Analyze video to detect period cut points</div>') +
      '</div>' +
      '<div class="card">' +
        '<h3>Review cuts and render</h3>' +
        '<div class="sub" style="margin-bottom:16px">Inspect period boundaries in the scrubber before rendering <code>' + esc(id) + '.edited.mp4</code></div>' +
        '<div style="margin-bottom:16px">' +
          '<a class="btn accent-soft" href="/game/' + encodeURIComponent(id) + '/review-cuts" style="' + (!g.files.raw.exists || !plan ? 'pointer-events:none;opacity:0.45' : '') + '">' + ICONS.sliders + '<span>Open cut &amp; goal review</span>' + ICONS.arrowRight + '</a>' +
        '</div>' +
        '<div class="field"><label for="selUpscale">Render resolution</label><select id="selUpscale">' + upscaleOpts + '</select></div>' +
        '<div class="row-flex" style="justify-content:space-between">' +
          '<span class="meta-line">' + (g.files.edited.exists ? ('Edited ready · ' + g.files.edited.sizeMb + ' MB') : 'Not rendered yet') + '</span>' +
          '<button type="button" class="' + (plan && !g.files.edited.exists ? 'primary' : '') + '" onclick="runRenderStep(\\'' + esc(id) + '\\')" ' + (!g.files.raw.exists || !plan || busy ? 'disabled' : '') + '>' + (g.files.edited.exists ? 'Re-render edited video' : 'Render edited video') + '</button>' +
        '</div>' +
        '<div class="row-flex" style="justify-content:flex-end;gap:8px;margin-top:24px;padding-top:16px;border-top:1px solid var(--hairline)">' +
          (plan ? '<a class="btn sm" href="#/game/' + encodeURIComponent(id) + '/analytics"><span>Skip to goal analytics</span>' + ICONS.arrowRight + '</a>' : '') +
          (g.files.edited.exists ? '<a class="btn primary sm" href="#/game/' + encodeURIComponent(id) + '/upload"><span>Next: Upload</span>' + ICONS.arrowRight + '</a>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  if (step === 'upload') {
    const vidKind = g.files.edited.exists ? 'edited' : g.files.raw.exists ? 'raw' : '';
    const ytAuthOk = Boolean(appState.setup?.youtubeClient?.ok && appState.setup?.youtubeToken?.ok);
    const chaps = detail.chapters || [];
    const chapButtons = chaps.map((c) =>
      '<button type="button" class="chap-chip" onclick="seekPreviewPlayer(\\'' + esc(c.time) + '\\')"><span class="chap-ts">' + esc(c.time) + '</span><span>' + esc(c.label) + '</span></button>'
    ).join('');
    const formUp = getGameForm(id).upload;
    const uploadMode = formUp.mode || (ytAuthOk ? 'api' : 'manual');
    const savedUp = detail.uploadSettings || {};
    const titleVal = formUp.title ?? (savedUp.title || detail.suggestedTitle || '');
    const privacyVal = formUp.privacy ?? savedUp.privacy ?? 'unlisted';
    const extraDescVal = formUp.extraDescription ?? savedUp.extraDescription ?? '';
    const chaptersVal = formUp.chaptersText ?? detail.chaptersText ?? '';
    const manualUrlVal = formUp.manualUrl ?? g.youtubeUrl ?? '';
    const relVideoFile = vidKind === 'edited' ? ('downloads/' + id + '.edited.mp4') : vidKind === 'raw' ? ('downloads/' + id + '.mp4') : '';
    const privacyOpts = [
      { value: 'unlisted', label: 'unlisted (recommended for review)' },
      { value: 'public', label: 'public' },
      { value: 'private', label: 'private' },
    ].map((o) => '<option value="' + o.value + '"' + (o.value === privacyVal ? ' selected' : '') + '>' + o.label + '</option>').join('');

    const modeSwitcherHtml =
      '<div class="row-flex" style="justify-content:space-between;margin-bottom:14px">' +
        '<h3 style="margin:0">Upload to YouTube</h3>' +
        '<div class="seg-tabs">' +
          '<button type="button" class="seg-tab' + (uploadMode === 'manual' ? ' active' : '') + '" onclick="setUploadMode(\\'' + esc(id) + '\\', \\'manual\\')">Upload in browser</button>' +
          '<button type="button" class="seg-tab' + (uploadMode === 'api' ? ' active' : '') + '" onclick="setUploadMode(\\'' + esc(id) + '\\', \\'api\\')">API upload</button>' +
        '</div>' +
      '</div>';

    const savedUrlBannerHtml = g.youtubeUrl
      ? '<div class="notice ok" style="display:flex;justify-content:space-between;align-items:center;gap:12px">' +
          '<span>YouTube URL saved: <a href="' + esc(g.youtubeUrl) + '" target="_blank" rel="noopener">' + esc(g.youtubeUrl) + '</a></span>' +
          '<button type="button" class="sm" onclick="clearManualYoutubeUrl(\\'' + esc(id) + '\\')">Clear</button>' +
        '</div>'
      : '';

    const manualBoxHtml =
      '<div class="manual-box">' +
        '<div class="manual-step">' +
          '<div class="manual-step-head"><span class="manual-step-num">1</span><span>Open YouTube &amp; select your video file</span></div>' +
          '<div class="sub">' + (relVideoFile ? ('File: <code>' + esc(relVideoFile) + '</code>') : 'Render or download the game video first.') + '</div>' +
          '<div class="row-flex" style="gap:8px">' +
            '<a class="btn primary sm" href="https://www.youtube.com/upload" target="_blank" rel="noopener"><span>Open YouTube Upload</span>' + ICONS.external + '</a>' +
            '<button type="button" class="sm" onclick="revealUploadVideo(\\'' + esc(id) + '\\')" ' + (!vidKind ? 'disabled' : '') + '>' + ICONS.folder + '<span>Show in folder</span></button>' +
            '<button type="button" class="sm" onclick="copyUploadVideoPath(\\'' + esc(id) + '\\', this)" ' + (!vidKind ? 'disabled' : '') + '>' + ICONS.copy + '<span>Copy file path</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="manual-step">' +
          '<div class="manual-step-head"><span class="manual-step-num">2</span><span>Copy title &amp; full description</span></div>' +
          '<div class="sub">Description combines Description note above + Chapters text. Set visibility to <code>' + esc(privacyVal) + '</code> in YouTube Studio.</div>' +
          '<div class="row-flex" style="gap:8px">' +
            '<button type="button" class="sm" onclick="copyUploadTitle(this)">' + ICONS.copy + '<span>Copy title</span></button>' +
            '<button type="button" class="sm" onclick="copyUploadDescription(this)">' + ICONS.copy + '<span>Copy description</span></button>' +
            '<button type="button" class="sm" onclick="saveChaptersOnly(\\'' + esc(id) + '\\')">Save draft</button>' +
          '</div>' +
        '</div>' +
        '<div class="manual-step">' +
          '<div class="manual-step-head"><span class="manual-step-num">3</span><span>Save your YouTube URL</span></div>' +
          '<div class="sub">YouTube Studio shows the <code>youtu.be/...</code> video link as soon as uploading starts. Paste it here so Goal Analytics links straight to each goal.</div>' +
          '<div class="row-flex" style="gap:8px">' +
            '<input id="ytManualUrl" type="text" value="' + esc(manualUrlVal) + '" placeholder="https://youtu.be/... or https://www.youtube.com/watch?v=..." style="flex:1;min-width:220px" />' +
            '<button type="button" class="primary sm" onclick="saveManualYoutubeUrl(\\'' + esc(id) + '\\')">Save URL</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    const apiControlsHtml =
      (!ytAuthOk
        ? '<div class="notice warn" style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span>YouTube OAuth not authorized — <a href="#/setup">configure in Setup</a> or upload in browser without setup.</span><button type="button" class="sm" onclick="setUploadMode(\\'' + esc(id) + '\\', \\'manual\\')">Use browser upload</button></div>'
        : '') +
      '<div class="row-flex" style="justify-content:space-between">' +
        '<button type="button" onclick="saveChaptersOnly(\\'' + esc(id) + '\\')">Save chapters</button>' +
        '<button type="button" class="primary" onclick="runUploadStep(\\'' + esc(id) + '\\')" ' + (!vidKind || !ytAuthOk || busy ? 'disabled' : '') + '>' + (g.youtubeUrl ? 'Upload new copy' : 'Upload to YouTube') + '</button>' +
      '</div>';

    return '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>Video preview (' + (vidKind === 'edited' ? 'edited' : vidKind === 'raw' ? 'raw' : 'missing') + ')</h3>' +
        (vidKind
          ? '<video class="preview" id="uploadPreviewVid" controls preload="metadata" src="/api/games/' + encodeURIComponent(id) + '/video?kind=' + vidKind + '"></video>' +
            (chapButtons ? '<div class="sub" style="margin-top:12px">Click a chapter timestamp to seek</div><div class="chap-list">' + chapButtons + '</div>' : '')
          : '<div class="notice warn">No video file found on disk — complete Step 1 or Step 2 first</div>') +
      '</div>' +
      '<div class="card">' +
        modeSwitcherHtml +
        savedUrlBannerHtml +
        '<div class="field"><label for="ytTitle">YouTube title</label><input id="ytTitle" type="text" value="' + esc(titleVal) + '" /></div>' +
        '<div class="field"><label for="ytPrivacy">Privacy</label><select id="ytPrivacy">' + privacyOpts + '</select></div>' +
        '<div class="field"><label for="ytExtraDesc">Description note (above chapters)</label><input id="ytExtraDesc" type="text" value="' + esc(extraDescVal) + '" placeholder="Optional note above timestamps" /></div>' +
        '<div class="field"><label for="ytChaptersText">YouTube chapters (.chapters.txt)</label><textarea id="ytChaptersText" rows="7">' + esc(chaptersVal) + '</textarea></div>' +
        (uploadMode === 'manual' ? manualBoxHtml : apiControlsHtml) +
        '<div class="row-flex" style="justify-content:flex-end;margin-top:20px;padding-top:16px;border-top:1px solid var(--hairline)">' +
          '<a class="btn sm ' + (g.youtubeUrl ? 'primary' : '') + '" href="#/game/' + encodeURIComponent(id) + '/analytics"><span>Next: Goal analytics</span>' + ICONS.arrowRight + '</a>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  if (step === 'analytics') {
    const canOpenValidator = Boolean(plan && (g.files.raw.exists || g.files.edited.exists));
    const aiProviders = (appState.setup?.aiConfig?.providers || []).filter((p) => p.enabled && p.hasKey);
    return '<div class="card">' +
      '<h3>Goal analytics and shot map</h3>' +
      '<div class="sub" style="margin-bottom:16px">Click the rink board to plot shots &amp; pass origins, assign assists, and export analytics (AI assist optional)</div>' +
      '<div class="grid-4" style="margin-bottom:20px">' +
        '<div class="stat-box"><div class="stat-k">Plan goals</div><div class="stat-v">' + g.counts.planGoals + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Annotated frames</div><div class="stat-v">' + g.counts.annotatedGoals + ' / ' + g.counts.planGoals + '</div></div>' +
        '<div class="stat-box"><div class="stat-k">Saved goals</div><div class="stat-v">' + g.counts.analyzedGoals + ' (' + g.counts.verifiedGoals + ' verified)</div></div>' +
        '<div class="stat-box"><div class="stat-k">AI mode</div><div class="stat-v" style="font-size:15px">' + (aiProviders.length > 0 ? esc(aiProviders.map((p) => p.provider).join(', ')) : 'Board-first (offline)') + '</div></div>' +
      '</div>' +
      (!canOpenValidator ? '<div class="notice warn">Download the video and run Analyze in Step 2 before opening Goal Validator</div>' : '') +
      '<div class="row-flex" style="gap:12px">' +
        '<a class="btn primary" href="/game/' + encodeURIComponent(id) + '/analytics/" style="' + (canOpenValidator ? '' : 'pointer-events:none;opacity:0.45') + '"><span>Open goal validator</span>' + ICONS.arrowRight + '</a>' +
        (g.files.analyticsHtml ? '<a class="btn" href="/game/' + encodeURIComponent(id) + '/report" target="_blank" rel="noopener"><span>Open heatmap report</span>' + ICONS.external + '</a>' : '') +
        '<a class="btn sm" href="#/game/' + encodeURIComponent(id) + '/export" style="margin-left:auto"><span>Next: Export v1</span>' + ICONS.arrowRight + '</a>' +
      '</div>' +
    '</div>';
  }

  // Step 5: Export analytics-v1
  const awayOpt = g.away || 'Away';
  const homeOpt = g.home || 'Home';
  const defTeam = appState.setup?.envFile?.teamName || '';
  const v1Rows = (g.files.v1Files || []).map((f) =>
    '<tr><td class="mono">' + esc(f.filename) + '</td><td>' + esc(f.team) + '</td><td class="mono">' + f.verifiedCount + ' / ' + f.goalCount + ' verified</td>' +
    '<td style="text-align:right"><a class="btn sm" href="/api/games/' + encodeURIComponent(id) + '/v1/' + encodeURIComponent(f.filename) + '">' + ICONS.download + '<span>Download JSON</span></a></td></tr>'
  ).join('');

  const matchNotice = g.leagueGameNum
    ? '<div class="notice ok">Matched in <code>games.json</code>: Game #' + g.leagueGameNum + (g.season ? ' (Season ' + g.season + ')' : '') + ' · ' + esc(awayOpt) + ' @ ' + esc(homeOpt) + '</div>'
    : '<div class="notice warn">Unmatched in <code>games.json</code> (TTS ' + esc(g.ttsGameId || 'none') + ' / BlackBear ' + esc(g.blackbearId || 'none') + ') — enter a Game # override below</div>';

  return '<div class="card">' +
    '<h3>Export analytics-v1 JSON</h3>' +
    '<div class="sub" style="margin-bottom:16px">Validates against <code>analytics-v1.schema.json</code> and writes <code>&lt;num&gt;-&lt;slug&gt;.json</code> for the league repository</div>' +
    matchNotice +
    (!g.files.analyticsJson ? '<div class="notice warn">No <code>' + esc(id) + '.analytics.json</code> found — tag shot pins in <a href="#/game/' + encodeURIComponent(id) + '/analytics">Step 4</a> first</div>' : '') +
    '<div class="grid-2">' +
      '<div class="field"><label for="expGameNum">League game # override (optional)</label><input id="expGameNum" type="number" min="1" placeholder="' + (g.leagueGameNum ? ('Auto #' + g.leagueGameNum) : 'Required if unmatched') + '" /></div>' +
      '<div class="field"><label for="expTeam">Submitting team or league</label><select id="expTeam">' +
        '<option value="' + esc(awayOpt) + '"' + (defTeam === awayOpt ? ' selected' : '') + '>Team: ' + esc(awayOpt) + '</option>' +
        '<option value="' + esc(homeOpt) + '"' + (defTeam === homeOpt ? ' selected' : '') + '>Team: ' + esc(homeOpt) + '</option>' +
        '<option value="league">League (official)</option>' +
      '</select></div>' +
      '<div class="field"><label for="expYoutubeUrl">YouTube URL (optional)</label><input id="expYoutubeUrl" type="text" value="' + esc(g.youtubeUrl || '') + '" placeholder="https://www.youtube.com/watch?v=..." /></div>' +
      '<div class="field" style="display:flex;align-items:flex-end"><label class="chk"><input type="checkbox" id="expVerified" checked /> Mark goals verified: true</label></div>' +
    '</div>' +
    '<div class="row-flex" style="justify-content:space-between;margin-top:8px">' +
      '<a class="btn sm" href="#/game/' + encodeURIComponent(id) + '/analytics">' + ICONS.arrowLeft + '<span>Back to goal analytics</span></a>' +
      '<button type="button" class="primary" onclick="runExportV1Step(\\'' + esc(id) + '\\')" ' + (!g.files.analyticsJson ? 'disabled' : '') + '>Validate &amp; export v1 JSON</button>' +
    '</div>' +
    '<div id="exportResultHost" style="margin-top:16px"></div>' +
    (v1Rows ? '<h3 style="margin-top:24px">Exported files in downloads/</h3><table class="card-inner-table"><thead><tr><th>File</th><th>Submitted by</th><th>Goals</th><th></th></tr></thead><tbody>' + v1Rows + '</tbody></table>' : '') +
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
    const proc = getGameForm(id).process;
    proc.transitionSec = document.getElementById('procTransition').value;
    proc.endBlurSec = document.getElementById('procEndBlur').value;
    proc.postGameSec = document.getElementById('procPostGame').value;
    proc.chapterLeadSec = document.getElementById('procChapLead').value;
    proc.forceFallback = document.getElementById('chkForceFallback').checked;
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/analyze', {
      transitionSec: Number(proc.transitionSec),
      endBlurSec: Number(proc.endBlurSec),
      postGameSec: Number(proc.postGameSec),
      chapterLeadSec: Number(proc.chapterLeadSec),
      forceFallback: proc.forceFallback,
    });
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runRenderStep = async function(id) {
  try {
    showGlobalAlert('');
    const proc = getGameForm(id).process;
    proc.upscale = document.getElementById('selUpscale').value;
    proc.transitionSec = document.getElementById('procTransition').value;
    proc.endBlurSec = document.getElementById('procEndBlur').value;
    proc.chapterLeadSec = document.getElementById('procChapLead').value;
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/render', {
      upscale: proc.upscale || null,
      transitionSec: Number(proc.transitionSec),
      endBlurSec: Number(proc.endBlurSec),
      chapterLeadSec: Number(proc.chapterLeadSec),
    });
    delete getGameForm(id).upload.chaptersText;
    if (d.plan && gameDetailsCache[id]) {
      gameDetailsCache[id].plan = d.plan;
    }
    if (d.job) appState.activeJob = d.job;
    updateTopBar();
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

function buildCombinedUploadDescription() {
  const parts = [];
  const note = String(document.getElementById('ytExtraDesc')?.value || '').trim();
  const chapters = String(document.getElementById('ytChaptersText')?.value || '').trim();
  if (note) parts.push(note);
  if (chapters) parts.push(chapters);
  return parts.join('\\n\\n');
}

async function copyTextToClipboard(text, btnEl) {
  const value = String(text ?? '');
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
    } else if (document.createElement && document.body) {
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
      const prevHtml = btnEl.innerHTML;
      btnEl.textContent = 'Copied!';
      setTimeout(() => { btnEl.innerHTML = prevHtml; }, 1400);
    }
  } catch (err) {
    showGlobalAlert('Could not copy to clipboard: ' + (err && err.message ? err.message : String(err)), 'err');
  }
}

window.setUploadMode = function(id, mode) {
  snapshotCurrentStepForm();
  getGameForm(id).upload.mode = mode === 'manual' ? 'manual' : 'api';
  render();
};

window.copyUploadTitle = function(btn) {
  copyTextToClipboard(document.getElementById('ytTitle')?.value || '', btn);
};

window.copyUploadDescription = function(btn) {
  copyTextToClipboard(buildCombinedUploadDescription(), btn);
};

window.copyUploadVideoPath = function(id, btn) {
  const detail = gameDetailsCache[id];
  const filePath = detail?.uploadVideoPath || '';
  if (!filePath) {
    showGlobalAlert('No video file path available on disk', 'err');
    return;
  }
  copyTextToClipboard(filePath, btn);
};

window.revealUploadVideo = async function(id) {
  try {
    showGlobalAlert('');
    await apiPost('/api/games/' + encodeURIComponent(id) + '/reveal-video', {});
  } catch (err) {
    showGlobalAlert('Could not open folder: ' + err.message, 'err');
  }
};

window.saveManualYoutubeUrl = async function(id) {
  try {
    showGlobalAlert('');
    snapshotCurrentStepForm();
    const up = getGameForm(id).upload;
    const rawUrl = String(document.getElementById('ytManualUrl')?.value ?? up.manualUrl ?? '').trim();
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/youtube-url', {
      youtubeUrl: rawUrl,
      title: String(document.getElementById('ytTitle')?.value ?? up.title ?? '').trim(),
      privacy: document.getElementById('ytPrivacy')?.value ?? up.privacy ?? 'unlisted',
      extraDescription: String(document.getElementById('ytExtraDesc')?.value ?? up.extraDescription ?? '').trim(),
      chaptersText: document.getElementById('ytChaptersText')?.value ?? up.chaptersText ?? '',
    });
    up.manualUrl = d.youtubeUrl || rawUrl;
    delete gameDetailsCache[id];
    await fetchState();
    showGlobalAlert('Saved YouTube URL: ' + (d.youtubeUrl || rawUrl), 'ok');
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  }
};

window.clearManualYoutubeUrl = async function(id) {
  try {
    showGlobalAlert('');
    snapshotCurrentStepForm();
    await apiPost('/api/games/' + encodeURIComponent(id) + '/youtube-url', { clear: true });
    if (gameFormState[id]?.upload) {
      gameFormState[id].upload.manualUrl = '';
    }
    delete gameDetailsCache[id];
    await fetchState();
    showGlobalAlert('Cleared saved YouTube URL', 'ok');
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  }
};

window.saveChaptersOnly = async function(id) {
  try {
    showGlobalAlert('');
    snapshotCurrentStepForm();
    const up = getGameForm(id).upload;
    const text = document.getElementById('ytChaptersText').value;
    const title = String(document.getElementById('ytTitle')?.value ?? up.title ?? '').trim();
    const privacy = document.getElementById('ytPrivacy')?.value ?? up.privacy ?? 'unlisted';
    const extraDescription = String(document.getElementById('ytExtraDesc')?.value ?? up.extraDescription ?? '').trim();
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/chapters', {
      chaptersText: text,
      title,
      privacy,
      extraDescription,
    });
    up.chaptersText = text;
    if (gameDetailsCache[id]) {
      gameDetailsCache[id].chaptersText = text;
      gameDetailsCache[id].chapters = d.chapters || [];
      if (d.uploadSettings) gameDetailsCache[id].uploadSettings = d.uploadSettings;
    }
    showGlobalAlert('Saved upload draft and ' + id + '.chapters.txt', 'ok');
    render();
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.runUploadStep = async function(id) {
  try {
    showGlobalAlert('');
    const up = getGameForm(id).upload;
    up.title = document.getElementById('ytTitle').value;
    up.privacy = document.getElementById('ytPrivacy').value;
    up.extraDescription = document.getElementById('ytExtraDesc').value;
    up.chaptersText = document.getElementById('ytChaptersText').value;
    const d = await apiPost('/api/games/' + encodeURIComponent(id) + '/upload', {
      title: up.title.trim(),
      privacy: up.privacy,
      extraDescription: up.extraDescription.trim(),
      chaptersText: up.chaptersText,
    });
    if (gameDetailsCache[id]) {
      if (d.uploadSettings) gameDetailsCache[id].uploadSettings = d.uploadSettings;
      if (typeof d.chaptersText === 'string') gameDetailsCache[id].chaptersText = d.chaptersText;
      if (Array.isArray(d.chapters)) gameDetailsCache[id].chapters = d.chapters;
    }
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
        '<div>Exported <code>' + esc(res.filename) + '</code> (' + (res.data?.goals?.length || 0) + ' goals)</div>' +
        '<div style="margin-top:4px">Site repo path: <code>' + esc(res.repoDest) + '</code></div>' +
        warnHtml +
        '<div style="margin-top:12px"><a class="btn sm primary" href="/api/games/' + encodeURIComponent(id) + '/v1/' + encodeURIComponent(res.filename) + '">' + ICONS.download + '<span>Download ' + esc(res.filename) + '</span></a></div>' +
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
    activeGameId = null;
    view.innerHTML = '<div class="card"><div class="sub">Loading game ' + esc(id) + '...</div></div>';
    try {
      detail = await fetchGameDetail(id);
    } catch (err) {
      view.innerHTML = '<div class="notice err">Could not load game ' + esc(id) + ': ' + esc(err.message) + ' <a href="#/">Back to dashboard</a></div>';
      return;
    }
  }

  const g = detail.summary;
  const activeStep = ['download', 'process', 'upload', 'analytics', 'export'].includes(step) ? step : stepToTab(g.nextStep);
  activeGameId = id;
  activeStepTab = activeStep;
  const stepDefs = [
    { key: 'download', n: 1, label: 'Download', done: g.steps.download },
    { key: 'process', n: 2, label: 'Process & cut', done: g.steps.render },
    { key: 'upload', n: 3, label: 'Upload', done: g.steps.upload },
    { key: 'analytics', n: 4, label: 'Goal analytics', done: g.steps.analytics },
    { key: 'export', n: 5, label: 'Export v1', done: g.steps.export },
  ];

  const stepperHtml = '<div class="stepper">' + stepDefs.map((s) =>
    '<a class="step-tab' + (s.key === activeStep ? ' active' : '') + (s.done ? ' done' : '') + '" href="#/game/' + encodeURIComponent(id) + '/' + s.key + '">' +
      '<span class="step-num">' + (s.done ? ICONS.check : s.n) + '</span>' +
      '<span>' + esc(s.label) + '</span>' +
    '</a>'
  ).join('') + '</div>';

  const jobHtml = renderJobCardHtml(findJobForGame(id));

  view.innerHTML = '<div class="row-flex" style="justify-content:space-between;margin-bottom:16px">' +
      '<div class="row-flex" style="gap:16px">' +
        '<a class="btn sm" href="#/">' + ICONS.arrowLeft + '<span>All games</span></a>' +
        '<div><h1 style="font-size:20px">' + esc(g.teams) + '</h1><div class="meta-line">' + [g.date, 'Watch ' + g.id, g.ttsGameId ? 'TTS ' + g.ttsGameId : ''].filter(Boolean).join(' · ') + '</div></div>' +
      '</div>' +
      (g.leagueGameNum ? '<span class="meta-line">League #' + g.leagueGameNum + (g.season ? ' · S' + g.season : '') + '</span>' : '') +
    '</div>' +
    stepperHtml +
    '<div id="wizardJobHost">' + jobHtml + '</div>' +
    renderGameStepBody(detail, activeStep);
}

function renderSetup() {
  const s = appState.setup || {};
  const deps = s.dependencies || {};
  const hints = s.installHints || {};
  const isMac = s.platform === 'darwin';
  const ytClientPlaceholder = isMac ? '~/Downloads/client_secret_xxx.json' : 'C:\\\\Users\\\\...\\\\client_secret_xxx.json';
  const ffmpegDetail = deps.ffmpeg?.ok
    ? deps.ffmpeg.path + ' (drawtext supported)'
    : deps.ffmpeg?.path && deps.ffmpeg?.hasDrawtext === false
      ? deps.ffmpeg.path + ' — missing drawtext filter; install: ' + (hints.ffmpeg || 'brew install ffmpeg-full')
      : 'Install: ' + (hints.ffmpeg || 'winget install Gyan.FFmpeg');
  const ffmpegStatusLabel = deps.ffmpeg?.ok
    ? 'Installed'
    : deps.ffmpeg?.path && deps.ffmpeg?.hasDrawtext === false
      ? 'Missing drawtext'
      : 'Missing';
  const depRows = [
    { name: 'Node.js', ok: true, detail: s.nodeVersion },
    { name: 'ffmpeg', ok: deps.ffmpeg?.ok, statusLabel: ffmpegStatusLabel, detail: ffmpegDetail },
    { name: 'ffprobe', ok: deps.ffprobe?.ok, detail: deps.ffprobe?.path || 'Included with FFmpeg' },
    { name: 'yt-dlp', ok: deps.ytDlp?.ok, detail: deps.ytDlp?.path || ('Install: ' + (hints.ytDlp || 'winget install yt-dlp.yt-dlp')) },
    { name: deps.chromium?.label || 'Browser', ok: deps.chromium?.ok, detail: deps.chromium?.path || 'Install Microsoft Edge / Chrome or run: npx playwright install chromium' },
  ].map((d) =>
    '<tr><td style="font-weight:500">' + esc(d.name) + '</td><td><span class="status-inline"><span class="dot ' + (d.ok ? '' : 'err') + '"></span>' + esc(d.statusLabel || (d.ok ? 'Installed' : 'Missing')) + '</span></td><td class="meta-line">' + esc(d.detail) + '</td></tr>'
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
      '<td><div style="font-weight:500">' + esc(pd.label) + '</div><div class="meta-line">' + (cur ? ('Current: ' + esc(cur.maskedKey)) : 'Not configured') + '</div></td>' +
      '<td><label class="chk"><input type="checkbox" id="aiEn_' + esc(pd.key) + '"' + (cur ? (cur.enabled ? ' checked' : '') : ' checked') + ' /> Enabled</label></td>' +
      '<td><input type="password" id="aiKey_' + esc(pd.key) + '" placeholder="' + (cur ? 'Leave blank to keep existing key' : pd.hint) + '" /></td>' +
    '</tr>';
  }).join('');

  const busy = isStudioBusy();
  const setupJob = findJobForSetup();
  const u = appState.update || {};
  const uInfo = u.info || {};
  const aiConfiguredCount = (s.aiConfig?.providers || []).filter((p) => p.hasKey).length;
  const hasYtAny = Boolean(s.youtubeClient?.ok || s.youtubeToken?.ok);
  const appVer = appState.appVersion || s.appVersion || '0.2.0';
  const modeLabel = (appState.packaged || s.packaged) ? 'Windows Desktop App' : 'Source / CLI';
  const dataPathDisplay = appState.dataDir || s.dataDir || s.rootDir || '';
  const videosPathDisplay = appState.downloadsDir || s.envFile?.resolvedVideosDir || '';
  const defaultVideosPlaceholder = s.envFile?.defaultVideosDir || '';
  const configuredVideosDir = s.envFile?.videosDir || '';
  const updateSummary = u.status === 'checking'
    ? 'Checking for updates…'
    : uInfo.available
      ? ('Update v' + esc(uInfo.latestVersion) + ' available')
      : uInfo.ok
        ? 'Up to date'
        : (u.error ? ('Last check failed: ' + esc(u.error)) : 'Not checked yet');

  document.getElementById('mainView').innerHTML =
    '<div class="section-head"><h1>Setup and settings</h1><span class="sub">Environment, credentials, updates, and local dependencies</span></div>' +
    '<div id="setupJobHost">' + renderJobCardHtml(setupJob) + '</div>' +
    '<div class="card">' +
      '<div class="row-flex" style="justify-content:space-between;flex-wrap:wrap;gap:12px">' +
        '<div>' +
          '<h3 style="margin-bottom:4px">App &amp; updates</h3>' +
          '<div class="meta-line">Version v' + esc(appVer) + ' · ' + esc(modeLabel) + ' · ' + updateSummary + '</div>' +
          (videosPathDisplay ? ('<div class="meta-line" style="margin-top:4px">Videos folder: <code>' + esc(videosPathDisplay) + '</code></div>') : '') +
          (dataPathDisplay ? ('<div class="meta-line" style="margin-top:4px">Data folder: <code>' + esc(dataPathDisplay) + '</code></div>') : '') +
        '</div>' +
        '<div class="row-flex" style="gap:8px">' +
          '<button type="button" class="sm" onclick="openAppFolder(\\'downloads\\')">' + ICONS.folder + '<span>Open Videos Folder</span></button>' +
          '<button type="button" class="sm" onclick="checkAppUpdates()" ' + ((u.status === 'checking' || busy) ? 'disabled' : '') + '>Check for Updates</button>' +
          (uInfo.available && uInfo.canAutoInstall ? ('<button type="button" class="sm primary" onclick="installAppUpdate()" ' + (busy ? 'disabled' : '') + '>Install v' + esc(uInfo.latestVersion) + '</button>') : '') +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="grid-2">' +
      '<div class="card">' +
        '<h3>General &amp; folders (.env)</h3>' +
        '<div class="field"><label for="setupTeamSel">Your team (default for exports)</label><select id="setupTeamSel">' + teamOpts + '</select></div>' +
        '<div class="field"><label for="setupSiteUrl">League website URL (SITE_URL)</label><input id="setupSiteUrl" type="text" value="' + esc(s.envFile?.siteUrl || appState.siteUrl || '') + '" placeholder="https://foundry-league-jsa.pages.dev/" /></div>' +
        '<div class="field"><label for="setupVideosDir">Videos folder (VIDEOS_DIR)</label>' +
          '<div class="row-flex" style="gap:8px">' +
            '<input id="setupVideosDir" type="text" value="' + esc(configuredVideosDir) + '" placeholder="' + esc(defaultVideosPlaceholder) + '" style="flex:1" />' +
            '<button type="button" id="pickVideosFolderBtn" class="sm" onclick="pickVideosFolder()" ' + ((busy || pickingVideosFolder) ? 'disabled' : '') + '>' + (pickingVideosFolder ? 'Opening…' : 'Browse…') + '</button>' +
            '<button type="button" class="sm" onclick="resetVideosFolderInput()" ' + (busy ? 'disabled' : '') + '>Reset</button>' +
          '</div>' +
          '<div class="sub" style="margin-top:6px">Where downloaded, edited, and exported game videos are stored. Leave blank for the default folder. Existing files are not moved automatically.</div>' +
        '</div>' +
        '<button type="button" class="primary" onclick="saveSetupEnv()" ' + (busy ? 'disabled' : '') + '>Save .env config</button>' +
      '</div>' +
      '<div class="card">' +
        '<h3>BlackBear TV &amp; YouTube logins</h3>' +
        '<div class="row-flex" style="justify-content:space-between;margin-bottom:16px">' +
          '<div class="row-flex" style="gap:8px"><span style="font-weight:500">BlackBear TV</span><span class="status-inline"><span class="dot ' + (s.blackbearLogin?.ok ? '' : 'off') + '"></span>' + (s.blackbearLogin?.ok ? 'Signed in' : 'Not logged in') + '</span></div>' +
          '<button type="button" class="sm" onclick="startBbLogin()" ' + (busy ? 'disabled' : '') + '>' + (s.blackbearLogin?.ok ? 'Re-login BlackBear' : 'Open BlackBear login') + '</button>' +
        '</div>' +
        '<details' + (hasYtAny ? ' open' : '') + '>' +
          '<summary style="cursor:pointer;font-size:13px;font-weight:500;color:var(--text-2);margin-bottom:10px">Optional: Automatic API upload (Google Cloud OAuth)</summary>' +
          '<div class="row-flex" style="justify-content:space-between;margin-bottom:6px">' +
            '<div class="row-flex" style="gap:12px"><span style="font-weight:500">YouTube OAuth</span><span class="meta-line">Client: ' + (s.youtubeClient?.ok ? 'OK' : 'Missing') + ' · Token: ' + (s.youtubeToken?.ok ? 'OK' : 'Missing') + '</span></div>' +
            '<button type="button" class="sm" onclick="startYtAuth()" ' + (!s.youtubeClient?.ok || busy ? 'disabled' : '') + '>' + (s.youtubeToken?.ok ? 'Re-auth YouTube' : 'Authorize YouTube') + '</button>' +
          '</div>' +
          '<div class="sub" style="margin-bottom:14px">Only needed for direct API uploads. Uploading manually via browser in Step 3 works with zero Google Cloud setup.</div>' +
          '<div class="field" style="margin-bottom:0"><label for="ytClientPath">Google Desktop OAuth JSON path (.auth/youtube-client.json)</label>' +
            '<div class="row-flex" style="gap:8px"><input id="ytClientPath" type="text" placeholder="' + ytClientPlaceholder + '" style="flex:1" /><button type="button" class="sm" onclick="saveYtClientPath()">Install JSON</button></div>' +
          '</div>' +
        '</details>' +
      '</div>' +
    '</div>' +
    '<div class="card">' +
      '<details' + (aiConfiguredCount > 0 ? ' open' : '') + '>' +
        '<summary style="cursor:pointer;font-size:14px;font-weight:600;color:var(--text)">AI vision providers (.auth/ai.json — optional)</summary>' +
        '<div class="sub" style="margin:8px 0 12px">Manual Goal Validator and Cut Review work completely offline without AI keys</div>' +
        '<table class="card-inner-table"><thead><tr><th>Provider</th><th>State</th><th>New API key</th></tr></thead><tbody>' + aiRows + '</tbody></table>' +
        '<div class="row-flex" style="justify-content:flex-end;margin-top:16px"><button type="button" class="primary" onclick="saveSetupAi()">Save AI keys</button></div>' +
      '</details>' +
    '</div>' +
    '<div class="card">' +
      '<h3>Installed dependencies</h3>' +
      '<table class="card-inner-table"><thead><tr><th>Tool</th><th>Status</th><th>Path or install command</th></tr></thead><tbody>' + depRows + '</tbody></table>' +
    '</div>';
}

let pickingVideosFolder = false;

window.pickVideosFolder = async function() {
  if (pickingVideosFolder) return;
  pickingVideosFolder = true;
  const btn = document.getElementById('pickVideosFolderBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Opening…';
  }
  try {
    const res = await apiPost('/api/setup/pick-folder', {});
    if (!res.canceled && res.path) {
      const el = document.getElementById('setupVideosDir');
      if (el) el.value = res.path;
    }
  } catch (err) {
    showGlobalAlert(err.message, 'err');
  } finally {
    pickingVideosFolder = false;
    const b = document.getElementById('pickVideosFolderBtn');
    if (b) {
      b.disabled = isStudioBusy();
      b.textContent = 'Browse…';
    }
  }
};

window.resetVideosFolderInput = function() {
  const el = document.getElementById('setupVideosDir');
  if (el) el.value = '';
};

window.saveSetupEnv = async function() {
  try {
    await apiPost('/api/setup/env', {
      teamName: document.getElementById('setupTeamSel').value,
      siteUrl: document.getElementById('setupSiteUrl').value.trim(),
      videosDir: document.getElementById('setupVideosDir').value.trim(),
    });
    await fetchState();
    renderSetup();
    showGlobalAlert('Saved settings to .env', 'ok');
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
    showGlobalAlert('Updated AI providers in .auth/ai.json', 'ok');
  } catch (err) { showGlobalAlert(err.message, 'err'); }
};

window.saveYtClientPath = async function() {
  try {
    const p = document.getElementById('ytClientPath').value.trim();
    if (!p) { showGlobalAlert('Paste the path to your downloaded Google OAuth JSON', 'err'); return; }
    await apiPost('/api/setup/youtube-client', { sourcePath: p });
    await fetchState();
    showGlobalAlert('Saved .auth/youtube-client.json — authorize YouTube next', 'ok');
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
  snapshotCurrentStepForm();
  updateTopBar();
  renderUpdateBanner();
  const route = parseRoute();
  if (route.page === 'setup') {
    activeGameId = null;
    renderSetup();
  } else if (route.page === 'game') {
    renderGameWizard(route.id, route.step);
  } else {
    activeGameId = null;
    renderDashboard();
  }
}

function connectSse() {
  const es = new EventSource('/api/events');
  es.onopen = () => { sseConnected = true; updateTopBar(); };
  es.onerror = () => { sseConnected = false; updateTopBar(); };
  es.addEventListener('state', (e) => {
    try {
      const wasBusy = isStudioBusy();
      const data = JSON.parse(e.data);
      appState = Object.assign({}, appState, data);
      updateTopBar();
      renderUpdateBanner();
      if (isStudioBusy() !== wasBusy) {
        render();
      }
    } catch {}
  });
  es.addEventListener('update-progress', (e) => {
    try {
      const p = JSON.parse(e.data);
      appState.update = Object.assign({}, appState.update, {
        status: p.status || 'downloading',
        progress: p,
      });
      updateTopBar();
      renderUpdateBanner();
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
      if (appState.busy && appState.busy.kind === 'job') {
        appState.busy = { busy: false, kind: null, label: 'Ready' };
      }
      updateTopBar();
      appState.recentJobs = [finished].concat((appState.recentJobs || []).filter((j) => j.id !== finished.id)).slice(0, 10);
      if (finished.gameId) {
        const isChapterProducer = finished.type === 'analyze' || finished.type === 'render';
        const prevChaptersText = gameDetailsCache[finished.gameId]?.chaptersText;
        delete gameDetailsCache[finished.gameId];
        if (isChapterProducer) {
          snapshotCurrentStepForm();
          let chaptersChanged = false;
          if (typeof prevChaptersText === 'string') {
            try {
              const fresh = await fetchGameDetail(finished.gameId);
              chaptersChanged = fresh.chaptersText !== prevChaptersText;
            } catch {}
          } else {
            chaptersChanged = finished.status === 'succeeded' || finished.type === 'render';
          }
          if (chaptersChanged) {
            if (gameFormState[finished.gameId]?.upload) {
              delete gameFormState[finished.gameId].upload.chaptersText;
            }
            if (activeGameId === finished.gameId && activeStepTab === 'upload') {
              activeGameId = null;
            }
          }
        }
      }
      if (finished.status === 'succeeded') showGlobalAlert(finished.label + ' completed', 'ok');
      else if (finished.status === 'failed') showGlobalAlert(finished.label + ' failed: ' + (finished.error || 'see logs'), 'err');
      else if (finished.status === 'cancelled') showGlobalAlert(finished.label + ' cancelled', 'warn');
      await fetchState();
    } catch {}
  });
}

document.getElementById('btnRefreshAll').addEventListener('click', () => {
  activeGameId = null;
  Object.keys(gameDetailsCache).forEach((k) => delete gameDetailsCache[k]);
  Object.keys(gameFormState).forEach((k) => delete gameFormState[k]);
  fetchState().catch((err) => showGlobalAlert(err.message, 'err'));
});
document.getElementById('btnShutdown').addEventListener('click', async () => {
  if (isStudioBusy()) return;
  try {
    await apiPost('/api/shutdown', {});
    document.getElementById('doneOverlay').style.display = 'grid';
  } catch (err) {
    showGlobalAlert(err.message || 'Could not close Studio right now.', 'err');
    fetchState().catch(() => {});
  }
});

window.addEventListener('hashchange', render);
connectSse();
render();
</script>
</body>
</html>`;
}
